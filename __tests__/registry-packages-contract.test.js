/* eslint-disable @typescript-eslint/no-require-imports */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseArgs, pinnedPeers, verifyRegistryEntry, verifyRegistryInstallation } = require('../scripts/verify-registry-packages');
const cohort = require('../scripts/fixtures/published-packages.json');

describe('published registry consumer gate', () => {
  const expected = cohort.jtcsv;
  const metadata = {
    name: 'jtcsv', version: expected.version,
    repository: { url: 'git+https://github.com/Linol-Hamelton/jtcsv.git' },
    maintainers: [{ name: 'fomenkoruslan' }],
    dist: { integrity: expected.integrity, tarball: `https://registry.npmjs.org/jtcsv/-/jtcsv-${expected.version}.tgz` }
  };

  test('accepts only the two supported peer profiles', () => {
    expect(parseArgs([])).toBe('workspace');
    expect(parseArgs(['--frameworks=react19-vue35'])).toBe('react19-vue35');
    for (const args of [['--offline'], ['--registry=http://example.test'], ['--frameworks=react19-vue35', '--frameworks=react19-vue35']]) {
      expect(() => parseArgs(args)).toThrow();
    }
  });

  test('pins tooling as well as runtime peers from the lockfile', () => {
    const peers = pinnedPeers(require('../package-lock.json'));
    for (const name of ['react', 'react-dom', 'vue', 'typescript', '@types/node', '@types/react', '@types/react-dom']) {
      expect(peers[name]).toMatch(/^\d+\.\d+\.\d+/);
    }
    expect(() => pinnedPeers({ packages: {} })).toThrow();
  });

  test('accepts reviewed exact metadata', () => {
    expect(() => verifyRegistryEntry(metadata, 'jtcsv', expected)).not.toThrow();
  });

  test.each([
    ['name', { ...metadata, name: 'substitute' }],
    ['version', { ...metadata, version: '6.0.1' }],
    ['repository', { ...metadata, repository: { url: 'https://github.com/other/project.git' } }],
    ['maintainer', { ...metadata, maintainers: [{ name: 'other' }] }],
    ['integrity', { ...metadata, dist: { ...metadata.dist, integrity: 'sha512-substituted' } }],
    ['tarball host', { ...metadata, dist: { ...metadata.dist, tarball: 'https://example.test/jtcsv.tgz' } }],
    ['tarball path', { ...metadata, dist: { ...metadata.dist, tarball: 'https://registry.npmjs.org/other/-/other.tgz' } }]
  ])('rejects changed %s', (_label, changed) => {
    expect(() => verifyRegistryEntry(changed, 'jtcsv', expected)).toThrow();
  });

  let directory;
  let lock;
  const writeLock = () => fs.writeFileSync(path.join(directory, 'package-lock.json'), JSON.stringify(lock));

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'jtcsv-registry-contract-'));
    const packageDir = path.join(directory, 'node_modules/jtcsv');
    fs.mkdirSync(path.join(packageDir, 'dist'), { recursive: true });
    fs.writeFileSync(path.join(packageDir, 'package.json'), JSON.stringify({ name: 'jtcsv', version: expected.version, main: 'index.js' }));
    for (const file of ['index.js', 'dist/_worker.cjs.js', 'dist/csv-parser.worker.js']) {
      fs.writeFileSync(path.join(packageDir, file), '');
    }
    lock = { packages: { 'node_modules/jtcsv': {
      version: expected.version, integrity: expected.integrity, resolved: metadata.dist.tarball
    } } };
    writeLock();
  });

  afterEach(() => fs.rmSync(directory, { recursive: true, force: true }));

  test('accepts an unpacked exact registry installation and concrete assets', () => {
    expect(() => verifyRegistryInstallation(directory, { jtcsv: expected })).not.toThrow();
  });

  test.each([
    ['file dependency', { resolved: 'file:/tmp/jtcsv.tgz' }],
    ['linked package', { link: true }],
    ['wrong version', { version: '5.0.0' }],
    ['changed integrity', { integrity: 'sha512-substituted' }]
  ])('rejects %s in the installed lockfile', (_label, changed) => {
    Object.assign(lock.packages['node_modules/jtcsv'], changed);
    writeLock();
    expect(() => verifyRegistryInstallation(directory, { jtcsv: expected })).toThrow();
  });

  test.each(['node_modules/uuid', 'node_modules/parent/node_modules/jtcsv'])('rejects unsafe dependency location %s', location => {
    lock.packages[location] = { version: '1.0.0' };
    writeLock();
    expect(() => verifyRegistryInstallation(directory, { jtcsv: expected })).toThrow();
  });

  test('rejects missing shipped worker assets', () => {
    fs.unlinkSync(path.join(directory, 'node_modules/jtcsv/dist/_worker.cjs.js'));
    expect(() => verifyRegistryInstallation(directory, { jtcsv: expected })).toThrow();
  });
});
