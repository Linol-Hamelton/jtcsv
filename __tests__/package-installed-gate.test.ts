import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const { verifyManifest, verifyInstallation, npmCommand, run, assertAudit, frameworkPeers } = require('../scripts/verify-installed-packages.js');

describe('installed package gate (no registry or installation)', () => {
  let temp: string;
  beforeEach(() => { temp = fs.mkdtempSync(path.join(os.tmpdir(), 'jtcsv package gate ')); });
  afterEach(() => { fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3 }); });

  function file(name: string, value = '') {
    const target = path.join(temp, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, value);
    return target;
  }

  test.each([
    ['main', { main: 'missing.js' }],
    ['export', { exports: { '.': { import: './missing.mjs' } } }],
    ['types', { main: 'index.js', types: 'missing.d.ts' }],
    ['conditional types', { exports: { '.': { types: './missing.d.ts' } } }],
    ['bin', { bin: { sample: 'missing-cli.js' } }]
  ])('fails for missing %s', (_label, fields) => {
    file('index.js');
    expect(() => verifyManifest(temp, { name: 'sample', ...fields })).toThrow(/missing target/);
  });

  test('fails if a non-exported runtime worker asset is missing', () => {
    file('index.js');
    expect(() => verifyManifest(temp, { name: 'jtcsv', main: 'index.js' }, ['dist/_worker.cjs.js'])).toThrow(/required asset.*missing target/);
  });

  test('checks every condition, not only the active Node export', () => {
    file('index.js');
    expect(() => verifyManifest(temp, { name: 'sample', exports: { '.': { require: './index.js', browser: './absent.js' } } })).toThrow(/browser.*missing target/);
  });

  test('accepts complete entrypoint/bin/type declarations', () => {
    file('index.js'); file('index.d.ts'); file('worker.js');
    expect(verifyManifest(temp, { name: 'sample', main: 'index.js', types: 'index.d.ts', exports: { '.': { require: './index.js', types: './index.d.ts' } }, bin: { sample: 'index.js' } }, ['worker.js'])).toBe(6);
  });

  test('rejects fake workspace link in lockfile even when files look installed', () => {
    file('node_modules/sample/package.json', JSON.stringify({ name: 'sample', version: '1.0.0', main: 'index.js' }));
    file('node_modules/sample/index.js');
    file('package-lock.json', JSON.stringify({ packages: { 'node_modules/sample': { link: true, resolved: '../workspace' } } }));
    expect(() => verifyInstallation(temp, { sample: { version: '1.0.0' } })).toThrow(/workspace link/);
  });

  test('rejects actual workspace junction even with a fake tarball lock record', () => {
    const workspace = path.join(temp, 'workspace');
    fs.mkdirSync(workspace);
    fs.mkdirSync(path.join(temp, 'node_modules'));
    fs.symlinkSync(workspace, path.join(temp, 'node_modules/sample'), 'junction');
    file('package-lock.json', JSON.stringify({ packages: { 'node_modules/sample': { resolved: 'file:sample.tgz' } } }));
    expect(() => verifyInstallation(temp, { sample: { version: '1.0.0' } })).toThrow(/workspace link/);
  });

  test('rejects registry substitution for a public local tarball', () => {
    file('node_modules/sample/package.json', JSON.stringify({ name: 'sample', version: '1.0.0', main: 'index.js' }));
    file('node_modules/sample/index.js');
    file('package-lock.json', JSON.stringify({ packages: { 'node_modules/sample': { resolved: 'https://registry.npmjs.org/sample/-/sample-1.0.0.tgz' } } }));
    expect(() => verifyInstallation(temp, { sample: { version: '1.0.0' } })).toThrow(/registry package substituted/);
  });

  test('rejects nested copies that could hide companion/core peer drift', () => {
    file('package-lock.json', JSON.stringify({ packages: { 'node_modules/companion/node_modules/sample': { resolved: 'https://registry.npmjs.org/sample/-/sample-1.0.0.tgz' } } }));
    expect(() => verifyInstallation(temp, { sample: { version: '1.0.0' } })).toThrow(/nested registry\/workspace substitution/);
  });

  test('rejects a different tarball even at the declared package version', () => {
    file('node_modules/sample/package.json', JSON.stringify({ name: 'sample', version: '1.0.0', main: 'index.js' }));
    file('node_modules/sample/index.js');
    file('package-lock.json', JSON.stringify({ packages: { 'node_modules/sample': { resolved: 'file:sample.tgz', integrity: 'sha512-wrong' } } }));
    expect(() => verifyInstallation(temp, { sample: { version: '1.0.0', integrity: 'sha512-expected' } })).toThrow(/tarball integrity differs/);
  });

  test('npm command keeps spaces and metacharacters in argv, without a shell', () => {
    const cli = file('npm folder & (literal)/npm-cli.js');
    const args = ['pack', '--pack-destination', 'C:\\space & name\\100% output'];
    expect(npmCommand(args, { npm_execpath: cli })).toEqual({ command: process.execPath, args: [cli, ...args] });
    const script = file('argv & input.cjs', 'process.stdout.write(JSON.stringify(process.argv.slice(2)))');
    expect(JSON.parse(run(process.execPath, [script, ...args], temp, 'argv probe'))).toEqual(args);
  });

  test('reports timeouts as failure with context', () => {
    const script = file('timeout.cjs', 'setInterval(() => {}, 1000)');
    expect(() => run(process.execPath, [script], temp, 'timeout probe', 100)).toThrow(/timeout probe: timed out after 100ms/);
  });

  test('audit fails closed without a complete zero-vulnerability response', () => {
    expect(() => assertAudit({ error: { code: 'ENETUNREACH' } })).toThrow(/audit failed/i);
    expect(() => assertAudit({})).toThrow(/no vulnerability summary/);
    expect(() => assertAudit({ metadata: { vulnerabilities: { total: 1 } } })).toThrow(/found 1 vulnerabilities/);
    expect(() => assertAudit({ metadata: { vulnerabilities: { total: 0 } } })).not.toThrow();
  });

  test('alternate framework profile is explicit and leaves the workspace pins unchanged', () => {
    const peers = { react: '18.3.1', vue: '3.5.42', typescript: '5.8.3' };
    expect(frameworkPeers('workspace', peers)).toEqual(peers);
    expect(frameworkPeers('react19-vue35', peers)).toMatchObject({ react: '19.3.1', 'react-dom': '19.3.1', vue: '3.5.42', typescript: '5.8.3' });
    expect(peers).toEqual({ react: '18.3.1', vue: '3.5.42', typescript: '5.8.3' });
    expect(() => frameworkPeers('unverified', peers)).toThrow(/Unknown framework compatibility profile/);
    const vue = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../packages/jtcsv-vue/package.json'), 'utf8'));
    expect(vue.peerDependencies.vue).toBe('^3.5.42');
    expect(vue.devDependencies.vue).toBe('^3.5.42');
  });

  test('publishing paths require package tests, type tests, and audited installed verification', () => {
    const scripts = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../package.json'), 'utf8')).scripts;
    for (const name of ['prepublishOnly', 'release:publish', 'release:publish:beta']) {
      expect(scripts[name]).toContain('npm run test:packages');
      expect(scripts[name]).toContain('npm run test:types');
      expect(scripts[name]).toContain('npm run verify:packages -- --audit');
    }
    expect(scripts['verify:packages']).toBe('node scripts/verify-installed-packages.js');
    expect(scripts.prepublishOnly).toContain('npm run verify:build');
    expect(scripts.prepublishOnly).toContain('npm run verify:cli-version');
    expect(scripts.build).toContain('npm run sync:cli-version');
    expect(scripts.prepublishOnly).not.toContain('npm run build');
    expect(scripts.prepublishOnly).not.toContain('npm run sync:cli-version');
    expect(scripts['verify:p1']).toContain('npm run verify:import:load');
    expect(scripts['verify:p1']).toContain('npm run verify:browser:real');
    expect(scripts['verify:p1']).toContain('npm run verify:packages -- --audit --frameworks=react19-vue35');
    expect(scripts['test:packages']).toContain('npm run tsc:packages');
    expect(scripts['tsc:packages']).toContain('--noEmit --strict --project packages/jtcsv-react/tsconfig.json');
    expect(scripts['tsc:packages']).toContain('--noEmit --strict --project packages/jtcsv-vue/tsconfig.json');
    expect(scripts['release:publish']).toContain('npm run verify:p1');
    expect(scripts['release:publish:beta']).toContain('npm run verify:p1');
    expect(scripts['release:publish']).toMatch(/^npm run prerelease:check -- --channel=stable &&/);
    expect(scripts['release:publish:beta']).toMatch(/^npm run prerelease:check -- --channel=next &&/);
    expect(scripts['release:publish:beta']).not.toContain('changeset publish --tag');
    expect(scripts['test:types:built']).not.toContain('tsc:build');
    for (const name of ['jtcsv-codemod', 'jtcsv-excel', 'jtcsv-exceljs', 'jtcsv-react', 'jtcsv-vue']) {
      const manifest = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../packages', name, 'package.json'), 'utf8'));
      expect(manifest.scripts.prepublishOnly).toBe('npm --prefix ../.. run prepublishOnly');
    }
  });
});
