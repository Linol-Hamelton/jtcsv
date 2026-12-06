import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFile } from 'child_process';
const { verify, sourceFingerprint, artifactFingerprint } = require('../scripts/verify-build-artifacts');

describe('read-only publish verification', () => {
  let directory: string;
  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'jtcsv-fingerprint-'));
    for (const dir of ['src', 'bin', 'dist', 'scripts']) fs.mkdirSync(path.join(directory, dir));
    fs.writeFileSync(path.join(directory, 'package.json'), '{}');
    fs.writeFileSync(path.join(directory, 'rollup.config.mjs'), 'export default []');
    fs.writeFileSync(path.join(directory, 'scripts/verify-build-artifacts.js'), '');
    fs.writeFileSync(path.join(directory, 'scripts/sync-cli-version.js'), '');
    fs.writeFileSync(path.join(directory, 'scripts/prepare-hooks.js'), '');
    fs.writeFileSync(path.join(directory, 'src/parser.ts'), 'export const id=1;');
    fs.writeFileSync(path.join(directory, 'bin/cli.ts'), 'export const cli=1;');
    fs.writeFileSync(path.join(directory, 'dist/index.mjs'), 'export const id=1;');
    fs.writeFileSync(path.join(directory, 'dist/.jtcsv-build.json'), JSON.stringify({
      version: 1, source: sourceFingerprint(directory), artifacts: artifactFingerprint(directory)
    }));
  });
  afterEach(() => { fs.rmSync(directory, { recursive: true, force: true }); });

  test('parallel callers perform no writes and verify the same immutable output', async () => {
    const before = fs.readFileSync(path.join(directory, 'dist/.jtcsv-build.json'), 'utf8');
    const verifier = require.resolve('../scripts/verify-build-artifacts');
    await Promise.all(Array.from({ length: 5 }, () => new Promise<void>((resolve, reject) => {
      execFile(process.execPath, ['-e', 'require(process.argv[1]).verify(process.argv[2])', verifier, directory],
        { timeout: 10000, windowsHide: true }, error => error ? reject(error) : resolve());
    })));
    expect(fs.readFileSync(path.join(directory, 'dist/.jtcsv-build.json'), 'utf8')).toBe(before);
    expect(fs.readdirSync(path.join(directory, 'dist'))).toHaveLength(2);
  });

  test.each(['src/parser.ts', 'bin/cli.ts', 'package.json', 'rollup.config.mjs'])('rejects stale input %s', file => {
    fs.appendFileSync(path.join(directory, file), ' ');
    expect(() => verify(directory)).toThrow(/Sources\/manifests changed/);
  });

  test('rejects changed or missing outputs without rebuilding them', () => {
    fs.appendFileSync(path.join(directory, 'dist/index.mjs'), ' ');
    expect(() => verify(directory)).toThrow(/Built files changed/);
    fs.unlinkSync(path.join(directory, 'dist/index.mjs'));
    expect(() => verify(directory)).toThrow(/Built files changed|Missing dist artifacts/);
  });

  test('rejects missing stamp before packaging', () => {
    fs.unlinkSync(path.join(directory, 'dist/.jtcsv-build.json'));
    expect(() => verify(directory)).toThrow(/Missing build fingerprint/);
  });

  test.each(['src', 'dist'])('rejects linked %s content instead of silently omitting it from hashes', parent => {
    const target = fs.mkdtempSync(path.join(os.tmpdir(), 'jtcsv-linked-'));
    try {
      fs.writeFileSync(path.join(target, 'hidden.ts'), 'export const untracked = 1;');
      fs.symlinkSync(target, path.join(directory, parent, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
      expect(() => verify(directory)).toThrow(/Linked build input or artifact/);
    } finally { fs.rmSync(target, { recursive: true, force: true }); }
  });
});
