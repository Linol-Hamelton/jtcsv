import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';

const { stagedPackages } = require('../scripts/verify-installed-packages');
const { tarManifest } = require('../scripts/verify-release');
const names = ['jtcsv', 'jtcsv-codemod', 'jtcsv-exceljs', 'jtcsv-excel', 'jtcsv-react', 'jtcsv-vue'];

function tarball(manifest: any) {
  const contents = [['package.json', JSON.stringify(manifest)], ['index.js', 'module.exports = {};']];
  const blocks = contents.map(([name, text]) => {
    const bytes = Buffer.from(text);
    const header = Buffer.alloc(512);
    const octal = (value: number, offset: number, width: number) => header.write(`${value.toString(8).padStart(width - 1, '0')}\0`, offset, width, 'ascii');
    header.write(`package/${name}`);
    octal(0o644, 100, 8); octal(0, 108, 8); octal(0, 116, 8);
    octal(bytes.length, 124, 12); octal(0, 136, 12);
    header.fill(32, 148, 156);
    header.write('0', 156); header.write('ustar\0', 257); header.write('00', 263);
    header.write(`${header.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii');
    return Buffer.concat([header, bytes, Buffer.alloc((512 - bytes.length % 512) % 512)]);
  });
  return gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]));
}

describe('installed consumers use exactly the staged publication files', () => {
  let directory: string;
  let manifests: Record<string, any>;
  let plan: any;
  const build = { version: 1, source: 'source', artifacts: 'artifacts' };
  const writePlan = () => fs.writeFileSync(path.join(directory, 'release-plan.json'), JSON.stringify(plan));
  beforeEach(() => {
    directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'jtcsv staged consumer ')));
    manifests = Object.fromEntries(names.map(name => [name, { name, version: name === 'jtcsv' ? '6.0.0' : '2.0.0', license: 'MIT' }]));
    plan = { schemaVersion: 1, build, packages: names.map(name => {
      const manifest = manifests[name];
      const bytes = tarball(manifest);
      const file = `${name}-${manifest.version}.tgz`;
      fs.writeFileSync(path.join(directory, file), bytes);
      return { name, version: manifest.version, file, bytes: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        integrity: `sha512-${createHash('sha512').update(bytes).digest('base64')}`,
        shasum: createHash('sha1').update(bytes).digest('hex'),
        files: [...tarManifest(bytes).files].map(([filePath, value]: any) => ({ path: filePath, ...value })) };
    }) };
    writePlan();
  });
  afterEach(() => fs.rmSync(directory, { recursive: true, force: true }));

  test('returns all exact archives after checking manifests, bytes and inventories', () => {
    const result = stagedPackages(directory, manifests, build);
    expect(Object.keys(result)).toEqual(names);
    expect(result.jtcsv).toMatchObject({ file: path.join(directory, 'jtcsv-6.0.0.tgz'), files: 2 });
  });

  test.each(['build', 'version', 'path', 'manifest', 'inventory', 'duplicate', 'missing', 'hash', 'integrity'])(
    'rejects changed %s instead of silently repacking', change => {
      if (change === 'build') plan.build.source = 'changed';
      if (change === 'version') plan.packages[0].version = '5.0.0';
      if (change === 'path') plan.packages[0].file = '../escape.tgz';
      if (change === 'manifest') manifests.jtcsv.license = 'different';
      if (change === 'inventory') plan.packages[0].files[0].hash = 'changed';
      if (change === 'duplicate') plan.packages[5] = plan.packages[0];
      if (change === 'missing') plan.packages.pop();
      if (change === 'hash') plan.packages[0].sha256 = '0'.repeat(64);
      if (change === 'integrity') plan.packages[0].integrity = 'sha512-' + Buffer.alloc(64).toString('base64');
      writePlan();
      expect(() => stagedPackages(directory, manifests, { ...build, source: 'source' })).toThrow();
    });

  test('rejects altered archive bytes and never rewrites them', () => {
    const file = path.join(directory, plan.packages[0].file);
    const bytes = fs.readFileSync(file);
    bytes[20] ^= 1;
    fs.writeFileSync(file, bytes);
    expect(() => stagedPackages(directory, manifests, build)).toThrow(/SHA-256/);
    expect(fs.readFileSync(file)).toEqual(bytes);
  });
});
