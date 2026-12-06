/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/no-explicit-any */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';

const { PACKAGES, parseArgs, compatible, releaseOrder, inspectTarball, destination, main } = require('../scripts/prepare-npm-release');

function manifests(): any[] {
  return PACKAGES.map((name: string) => ({ name, version: name === 'jtcsv' ? '5.1.0' : name === 'jtcsv-exceljs' ? '4.4.1' : '1.0.1',
    main: 'index.js', license: 'MIT', engines: { node: '>=18.17.0' },
    ...(['jtcsv-excel', 'jtcsv-react', 'jtcsv-vue'].includes(name) ? { peerDependencies: { jtcsv: '^5.0.0' } } : {}),
    ...(name === 'jtcsv-excel' ? { dependencies: { 'jtcsv-exceljs': '4.4.1' } } : {}) }));
}

function documentation(name: string): Array<[string, string]> {
  return [['LICENSE', 'MIT License\n'], ['CHANGELOG.md', '# Changelog\n'], ['README.md', '# Package\n'],
    ...(name === 'jtcsv-exceljs' ? [['upstream.json', '{"files":{}}'], ['backport.json', '{"version":1}']] as Array<[string, string]> : [])];
}

function archive(manifest: any, extra = 'module.exports = {};', omitted: string[] = []) {
  const entries = [['package.json', JSON.stringify(manifest)], ['index.js', extra], ...documentation(manifest.name)]
    .filter(([name]) => !omitted.includes(name));
  const tar = entries.map(([name, value]) => {
    const bytes = Buffer.from(value);
    const header = Buffer.alloc(512);
    const octal = (number: number, start: number, length: number) => header.write(`${number.toString(8).padStart(length - 1, '0')}\0`, start, length, 'ascii');
    header.write(`package/${name}`);
    octal(0o644, 100, 8); octal(0, 108, 8); octal(0, 116, 8);
    octal(bytes.length, 124, 12); octal(0, 136, 12);
    header.fill(32, 148, 156);
    header.write('0', 156); header.write('ustar\0', 257); header.write('00', 263);
    const checksum = header.reduce((sum, byte) => sum + byte, 0);
    header.write(`${checksum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii');
    return Buffer.concat([header, bytes, Buffer.alloc((512 - bytes.length % 512) % 512)]);
  });
  const bytes = gzipSync(Buffer.concat([...tar, Buffer.alloc(1024)]));
  return { bytes, metadata: { name: manifest.name, version: manifest.version, filename: `${manifest.name}-${manifest.version}.tgz`,
    integrity: `sha512-${createHash('sha512').update(bytes).digest('base64')}`, shasum: createHash('sha1').update(bytes).digest('hex'),
    size: bytes.length, files: entries.map(([name, value]) => ({ path: name, size: Buffer.byteLength(value) })) } };
}

describe('pure release planning', () => {
  test('plans exactly six public packages in deterministic runtime/peer dependency order', () => {
    const packages = manifests();
    expect(releaseOrder([...packages].reverse()).map((entry: any) => entry.name)).toEqual(PACKAGES);
    const core = packages.find(entry => entry.name === 'jtcsv');
    core.dependencies = { 'jtcsv-codemod': '^1.0.0' };
    expect(releaseOrder(packages).map((entry: any) => entry.name)).toEqual(['jtcsv-codemod', 'jtcsv', ...PACKAGES.slice(2)]);
  });

  test.each(['dependencies', 'peerDependencies', 'optionalDependencies'])('detects an internal %s cycle', field => {
    const packages = manifests();
    packages[0][field] = { 'jtcsv-vue': '^1.0.0' };
    expect(() => releaseOrder(packages)).toThrow(/cycle/);
  });

  test.each(['jtcsv-excel', 'jtcsv-react', 'jtcsv-vue'])('rejects missing core peer in %s', name => {
    const packages = manifests();
    delete packages.find(entry => entry.name === name).peerDependencies;
    expect(() => releaseOrder(packages)).toThrow(/missing jtcsv peer/);
  });

  test('rejects omitted, duplicate, private, prerelease and missing internal packages', () => {
    expect(() => releaseOrder(manifests().slice(1))).toThrow(/six/);
    const duplicate = manifests(); duplicate[5] = duplicate[0];
    expect(() => releaseOrder(duplicate)).toThrow(/duplicate/);
    const privatePackage = manifests(); privatePackage[1].private = true;
    expect(() => releaseOrder(privatePackage)).toThrow(/public/);
    const prerelease = manifests(); prerelease[2].version = '4.4.0-jtcsv.1';
    expect(() => releaseOrder(prerelease)).toThrow(/stable/);
    const missing = manifests(); missing[0].dependencies = { 'jtcsv-unknown': '1.0.0' };
    expect(() => releaseOrder(missing)).toThrow(/missing internal release/);
  });

  test('rejects out-of-range peers and a non-exact or mismatched Excel engine dependency', () => {
    const packages = manifests(); packages[4].peerDependencies.jtcsv = '^6.0.0';
    expect(() => releaseOrder(packages)).toThrow(/excludes/);
    for (const range of ['^4.4.1', '4.4.0', undefined]) {
      const invalid = manifests(); invalid[3].dependencies['jtcsv-exceljs'] = range;
      expect(() => releaseOrder(invalid)).toThrow();
    }
  });

  test.each([
    ['5.1.0', '^5.0.0', true], ['5.0.0', '^5.0.1', false], ['6.0.0', '^5.0.0', false],
    ['0.2.3', '^0.2.1', true], ['0.3.0', '^0.2.1', false], ['0.0.2', '^0.0.1', false],
    ['1.2.3', '1.2.3', true], ['1.2.4', '1.2.3', false]
  ])('checks supported internal range %s against %s', (version, range, expected) => {
    expect(compatible(version, range)).toBe(expected);
  });

  test.each(['*', '~5.0.0', '>=5', '^5', '^5.0.0 || ^6.0.0', 'workspace:^', 'file:../jtcsv', '05.0.0', '^5.0.0\n'])('fails closed on unsupported internal range %j', range => {
    expect(() => compatible('5.1.0', range)).toThrow();
  });

  test('accepts only known stable-release options and local output paths', () => {
    const root = path.resolve(os.tmpdir());
    expect(parseArgs([], root)).toEqual({ output: path.join(root, 'artifacts/npm-release'), tag: 'latest' });
    expect(parseArgs(['--output=release & (100%)', '--tag=latest'], root).output).toBe(path.join(root, 'release & (100%)'));
    for (const args of [['--publish'], ['--tag=next'], ['--output='], ['--output=a', '--output=b'], ['--tag=latest', '--tag=latest'],
      ['--output=\\\\server\\release'], ['--output=https://example.test/release'], ['--output=bad\npath'], ['--output=trailing\n']]) {
      expect(() => parseArgs(args, root)).toThrow();
    }
  });
});

describe('atomic local release staging (stubbed npm pack, no registry)', () => {
  let root: string;
  let output: string;
  beforeEach(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'jtcsv npm release & (100%) ')));
    fs.mkdirSync(path.join(root, 'dist'));
    fs.mkdirSync(path.join(root, 'artifacts'));
    fs.writeFileSync(path.join(root, 'dist/.jtcsv-build.json'), JSON.stringify({ version: 1, source: 'source', artifacts: 'artifacts' }));
    for (const manifest of manifests()) {
      const directory = manifest.name === 'jtcsv' ? root : path.join(root, 'packages', manifest.name);
      fs.mkdirSync(directory, { recursive: true });
      fs.writeFileSync(path.join(directory, 'package.json'), JSON.stringify(manifest));
      for (const [file, bytes] of documentation(manifest.name)) {
        fs.writeFileSync(path.join(directory, file), bytes);
      }
    }
    output = path.join(root, 'artifacts/npm-release');
  });
  afterEach(() => {
    jest.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });

  function fixture() {
    const records: any[] = [];
    const npm = jest.fn((args: string[], directory: string) => {
      expect(args[0]).toBe('pack');
      expect(args).toEqual(expect.arrayContaining(['--ignore-scripts', '--offline', '--workspaces=false', '--global=false', '--dry-run=false']));
      const scratch = args[args.indexOf('--pack-destination') + 1];
      expect(path.dirname(scratch)).toBe(path.dirname(output));
      expect(fs.existsSync(output)).toBe(false);
      const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'package.json'), 'utf8'));
      const packed = archive(manifest);
      fs.mkdirSync(path.join(scratch, '.npm-cache'), { recursive: true });
      fs.writeFileSync(path.join(scratch, '.npm-cache/log'), 'owned scratch cache');
      fs.writeFileSync(path.join(scratch, packed.metadata.filename), packed.bytes);
      records.push(packed.metadata);
      return JSON.stringify([packed.metadata]);
    });
    return { npm, records, options: { root, runNpm: npm, verifyBuild: jest.fn(), verifyBackport: jest.fn(), log: jest.fn() } };
  }

  test('stages immutable tarballs and a sorted plan; publish commands remain data only', () => {
    const test = fixture();
    const before = fs.readFileSync(path.join(root, 'package.json'));
    const plan = main([], test.options);
    expect(test.npm).toHaveBeenCalledTimes(6);
    expect(test.options.verifyBuild.mock.calls).toEqual([[fs.realpathSync(root)], [fs.realpathSync(root)]]);
    expect(test.options.verifyBackport).toHaveBeenCalledTimes(2);
    expect(fs.readFileSync(path.join(root, 'package.json'))).toEqual(before);
    expect(fs.readdirSync(path.dirname(output))).toEqual(['npm-release']);
    expect(fs.readdirSync(output).sort()).toEqual([...test.records.map(entry => entry.filename), 'release-plan.json'].sort());
    expect(plan.publishOrder).toEqual(PACKAGES);
    expect(plan.readiness).toMatchObject({ published: false, localArtifactsVerified: true, registryVersions: 'not checked', authentication: 'not checked', maintainerAuthorization: 'not checked' });
    expect(plan.operatorChecklist.join(' ')).toMatch(/separate authorization/);
    expect(plan.publishCommands).toEqual(plan.packages.map((entry: any) => ({ cwd: output, command: 'npm',
      args: ['publish', `./${entry.file}`, '--ignore-scripts', '--tag', 'latest', '--access', 'public'] })));
    for (const entry of plan.packages) {
      const bytes = fs.readFileSync(path.join(output, entry.file));
      expect(entry.bytes).toBe(bytes.length);
      expect(entry.sha256).toBe(createHash('sha256').update(bytes).digest('hex'));
      expect(entry.integrity).toBe(`sha512-${createHash('sha512').update(bytes).digest('base64')}`);
      expect(entry.shasum).toBe(createHash('sha1').update(bytes).digest('hex'));
      expect(entry.engines).toEqual({ node: '>=18.17.0' });
      expect(entry.license).toBe('MIT');
      expect(entry.files.map((file: any) => file.path)).toEqual(['index.js', 'package.json', ...documentation(entry.name).map(([name]) => name)].sort());
      expect(Object.keys(entry)).toEqual(Object.keys(entry).sort());
    }
    expect(JSON.parse(fs.readFileSync(path.join(output, 'release-plan.json'), 'utf8'))).toEqual(plan);
    expect(test.options.log).toHaveBeenCalledWith(expect.stringContaining('"published": false'));
  });

  test('refuses existing empty/stale output and never deletes or overwrites it', () => {
    const test = fixture();
    fs.mkdirSync(output);
    expect(() => main([], test.options)).toThrow(/already exists/);
    fs.writeFileSync(path.join(output, 'keep.txt'), 'user artifact');
    expect(() => main([], test.options)).toThrow(/already exists/);
    expect(fs.readFileSync(path.join(output, 'keep.txt'), 'utf8')).toBe('user artifact');
    expect(test.npm).not.toHaveBeenCalled();
    expect(fs.readdirSync(path.dirname(output))).toEqual(['npm-release']);
  });

  test('requires an existing parent and rejects network output without packing', () => {
    const test = fixture();
    expect(() => main(['--output=missing/release'], test.options)).toThrow();
    expect(() => destination(root, '\\\\server\\release')).toThrow(/local filesystem/);
    expect(test.npm).not.toHaveBeenCalled();
    expect(fs.existsSync(path.join(root, 'missing'))).toBe(false);
  });

  test('refuses a linked existing destination without touching its contents', () => {
    const test = fixture();
    const user = path.join(root, 'user-data');
    fs.mkdirSync(user);
    fs.writeFileSync(path.join(user, 'keep.txt'), 'unchanged');
    fs.symlinkSync(user, output, 'junction');
    expect(() => main([], test.options)).toThrow(/already exists/);
    expect(fs.readFileSync(path.join(user, 'keep.txt'), 'utf8')).toBe('unchanged');
    expect(test.npm).not.toHaveBeenCalled();
  });

  test.each(['build', 'backport'])('fails the initial %s gate before creating any staging files', kind => {
    const test = fixture();
    const gate = kind === 'build' ? test.options.verifyBuild : test.options.verifyBackport;
    gate.mockImplementation(() => {
      throw new Error('initial gate failed');
    });
    expect(() => main([], test.options)).toThrow(/initial gate failed/);
    expect(test.npm).not.toHaveBeenCalled();
    expect(fs.readdirSync(path.dirname(output))).toEqual([]);
  });

  test('supports an explicit relative or absolute local destination', () => {
    const test = fixture();
    output = path.join(root, 'artifacts/release & (100%)');
    const plan = main(['--output=artifacts/release & (100%)', '--tag=latest'], test.options);
    expect(plan.publishCommands[0].cwd).toBe(output);
    expect(parseArgs([`--output=${output}`], root).output).toBe(output);
    expect(fs.existsSync(path.join(output, 'release-plan.json'))).toBe(true);
  });

  test('cleans owned scratch tarballs and npm cache after a packing failure', () => {
    const test = fixture();
    test.npm.mockImplementationOnce((args, directory) => {
      const packed = archive(JSON.parse(fs.readFileSync(path.join(directory, 'package.json'), 'utf8')));
      fs.writeFileSync(path.join(args[args.indexOf('--pack-destination') + 1], packed.metadata.filename), packed.bytes);
      throw new Error('simulated pack failure');
    });
    expect(() => main([], test.options)).toThrow(/simulated pack failure/);
    expect(fs.readdirSync(path.dirname(output))).toEqual([]);
  });

  test('rechecks earlier tarballs after all packs instead of trusting their original metadata', () => {
    const test = fixture();
    test.options.verifyBuild.mockImplementationOnce(() => {}).mockImplementationOnce(() => {
      const scratch = test.npm.mock.calls[0][0];
      const directory = scratch[scratch.indexOf('--pack-destination') + 1];
      const file = path.join(directory, test.records[0].filename);
      const bytes = fs.readFileSync(file); bytes[20] ^= 1;
      fs.writeFileSync(file, bytes);
    });
    expect(() => main([], test.options)).toThrow(/SHA-512/);
    expect(fs.readdirSync(path.dirname(output))).toEqual([]);
  });

  test.each(['build', 'backport', 'stamp'])('refuses a changed %s after packing and leaves no release folder', kind => {
    const test = fixture();
    if (kind === 'build') {
      test.options.verifyBuild.mockImplementationOnce(() => {}).mockImplementationOnce(() => {
        throw new Error('stale build');
      });
    }
    if (kind === 'backport') {
      test.options.verifyBackport.mockImplementationOnce(() => {}).mockImplementationOnce(() => {
        throw new Error('changed backport');
      });
    }
    if (kind === 'stamp') {
      test.options.verifyBuild.mockImplementationOnce(() => {}).mockImplementationOnce(() => {
        fs.writeFileSync(path.join(root, 'dist/.jtcsv-build.json'), '{}');
      });
    }
    expect(() => main([], test.options)).toThrow(/stale build|changed backport|fingerprint changed/);
    expect(fs.readdirSync(path.dirname(output))).toEqual([]);
  });

  test('rejects tampered bytes, forged size/inventory, filename traversal and packed identity drift', () => {
    const manifest = manifests()[0];
    const packed = archive(manifest);
    const file = path.join(root, packed.metadata.filename);
    fs.writeFileSync(file, packed.bytes);
    expect(inspectTarball(root, packed.metadata, manifest).name).toBe('jtcsv');
    expect(() => inspectTarball(root, { ...packed.metadata, filename: '../escape.tgz' }, manifest)).toThrow(/unexpected tarball path/);
    expect(() => inspectTarball(root, { ...packed.metadata, size: packed.bytes.length + 1 }, manifest)).toThrow(/size/);
    expect(() => inspectTarball(root, { ...packed.metadata, shasum: '0'.repeat(40) }, manifest)).toThrow(/SHA-1/);
    expect(() => inspectTarball(root, { ...packed.metadata, files: [packed.metadata.files[0], packed.metadata.files[0], ...packed.metadata.files.slice(2)] }, manifest)).toThrow(/duplicate/);
    expect(() => inspectTarball(root, { ...packed.metadata, files: [{ path: '../escape', size: 1 }, ...packed.metadata.files.slice(1)] }, manifest)).toThrow(/unexpected paths/);
    const tampered = Buffer.from(packed.bytes); tampered[20] ^= 1;
    fs.writeFileSync(file, tampered);
    expect(() => inspectTarball(root, packed.metadata, manifest)).toThrow(/SHA-512/);
    const wrong = archive({ ...manifest, peerDependencies: { jtcsv: '^6.0.0' } });
    fs.writeFileSync(file, wrong.bytes);
    expect(() => inspectTarball(root, wrong.metadata, manifest)).toThrow(/peerDependencies differs/);
    for (const field of ['license', 'main', 'module', 'types', 'exports', 'bin', 'publishConfig']) {
      const changed = archive({ ...manifest, [field]: field === 'license' ? 'UNLICENSED' : 'tampered' });
      fs.writeFileSync(file, changed.bytes);
      expect(() => inspectTarball(root, changed.metadata, manifest)).toThrow(new RegExp(`${field} differs`));
    }
  });

  test('requires packed licenses and documentation for all six packages plus engine inventories', () => {
    for (const manifest of manifests()) {
      for (const [required] of documentation(manifest.name)) {
        const packed = archive(manifest, undefined, [required]);
        fs.writeFileSync(path.join(root, packed.metadata.filename), packed.bytes);
        expect(() => inspectTarball(root, packed.metadata, manifest)).toThrow(/missing or empty required release file/);
      }
    }
  });

  test('rejects source documentation changes during packing and removes scratch output', () => {
    const test = fixture();
    test.options.verifyBuild.mockImplementationOnce(() => {}).mockImplementationOnce(() => {
      fs.writeFileSync(path.join(root, 'README.md'), '# Changed after pack\n');
    });
    expect(() => main([], test.options)).toThrow(/source release file changed during packing: README\.md/);
    expect(fs.readdirSync(path.dirname(output))).toEqual([]);
  });

  test('keeps a concurrently created user destination on failure', () => {
    const test = fixture();
    test.options.verifyBuild.mockImplementationOnce(() => {}).mockImplementationOnce(() => {
      fs.mkdirSync(output); fs.writeFileSync(path.join(output, 'user.txt'), 'keep');
    });
    expect(() => main([], test.options)).toThrow(/already exists/);
    expect(fs.readdirSync(path.dirname(output))).toEqual(['npm-release']);
    expect(fs.readFileSync(path.join(output, 'user.txt'), 'utf8')).toBe('keep');
  });

  test('refuses tracked output paths using a read-only literal git pathspec', () => {
    const installed = require('../scripts/verify-installed-packages');
    const run = jest.spyOn(installed, 'run').mockReturnValue('artifacts/npm-release/deleted-but-tracked.txt\0');
    const test = fixture();
    fs.mkdirSync(path.join(root, '.git'));
    jest.doMock('../scripts/verify-installed-packages', () => installed);
    try {
      let isolated: any;
      jest.isolateModules(() => {
        isolated = require('../scripts/prepare-npm-release');
      });
      expect(() => isolated.main([], test.options)).toThrow(/tracked repository paths/);
      expect(run).toHaveBeenCalledWith('git', ['--no-optional-locks', '--literal-pathspecs', 'ls-files', '-z', '--', 'artifacts/npm-release'], fs.realpathSync(root), 'check tracked output', 10000);
      expect(test.npm).not.toHaveBeenCalled();
      expect(fs.readdirSync(path.dirname(output))).toEqual([]);
    } finally {
      jest.dontMock('../scripts/verify-installed-packages');
    }
  });

  test('default npm adapter passes literal arguments to the shared shell-free runner and suppresses error output', () => {
    const installed = require('../scripts/verify-installed-packages');
    const command = jest.spyOn(installed, 'npmCommand').mockImplementation((args: string[]) => ({ command: process.execPath, args: ['npm folder & (literal)/npm-cli.js', ...args] }));
    const run = jest.spyOn(installed, 'run').mockImplementation(() => {
      throw new Error('npm stderr: secret-token');
    });
    const test = fixture();
    let isolated: any;
    jest.doMock('../scripts/verify-installed-packages', () => installed);
    try {
      jest.isolateModules(() => {
        isolated = require('../scripts/prepare-npm-release');
      });
      const { runNpm: _unused, ...options } = test.options;
      expect(() => isolated.main([], options)).toThrow(/^npm pack failed;.*credentials$/);
      expect(command).toHaveBeenCalledTimes(1);
      const call: any = run.mock.calls.find((args: any[]) => args[0] === process.execPath);
      expect(call[1]).toEqual(expect.arrayContaining(['--ignore-scripts', '--workspaces=false', '--pack-destination']));
      expect(call[1][0]).toBe('npm folder & (literal)/npm-cli.js');
      expect(call[4]).toBe(180000);
      expect(fs.readdirSync(path.dirname(output))).toEqual([]);
    } finally {
      jest.dontMock('../scripts/verify-installed-packages');
    }
  });
});
