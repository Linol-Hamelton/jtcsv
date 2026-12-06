#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { verify: verifyBuild } = require('./verify-build-artifacts');
const { verify: verifyExcelBackport } = require('./verify-excel-backport');
const { verifyIntegrity, tarManifest } = require('./verify-release');

const ROOT = path.resolve(__dirname, '..');
const PACKAGES = ['jtcsv', 'jtcsv-codemod', 'jtcsv-exceljs', 'jtcsv-excel', 'jtcsv-react', 'jtcsv-vue'];
const PEERS = ['react', 'react-dom', 'vue', 'typescript', '@types/node', '@types/react', '@types/react-dom'];
const REQUIRED_ASSETS = ['dist/_worker.cjs.js', 'dist/csv-parser.worker.js'];

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function isWithin(parent, child) {
  const relative = path.relative(parent, child);
  return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`));
}

function assertFile(packageDir, target, label) {
  assert.equal(typeof target, 'string', `${label}: target must be a string`);
  const file = path.resolve(packageDir, target);
  assert(isWithin(packageDir, file), `${label}: target escapes package: ${target}`);
  assert(fs.existsSync(file) && fs.statSync(file).isFile(), `${label}: missing target ${target}`);
  assert(isWithin(fs.realpathSync(packageDir), fs.realpathSync(file)), `${label}: linked target escapes package: ${target}`);
}

function verifyManifest(packageDir, manifest, requiredAssets = []) {
  const targets = [];
  for (const field of ['main', 'module', 'types', 'typings']) {
    if (manifest[field]) {
      targets.push([field, manifest[field]]);
    }
  }
  if (typeof manifest.browser === 'string') {
    targets.push(['browser', manifest.browser]);
  } else {
    for (const [key, value] of Object.entries(manifest.browser || {})) {
      if (typeof value === 'string' && value.startsWith('.')) {
        targets.push([`browser.${key}`, value]);
      }
    }
  }
  const visit = (value, label) => {
    if (typeof value === 'string') {
      targets.push([label, value]);
    } else if (value !== null && typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) {
        visit(child, `${label}.${key}`);
      }
    }
  };
  visit(manifest.exports, 'exports');
  visit(manifest.imports, 'imports');
  if (typeof manifest.bin === 'string') {
    targets.push(['bin', manifest.bin]);
  } else {
    visit(manifest.bin, 'bin');
  }
  for (const asset of requiredAssets) {
    targets.push(['required asset', asset]);
  }
  for (const [label, target] of targets) {
    // Public packages declare concrete files, never wildcard entrypoints.
    assert(!target.includes('*'), `${manifest.name} ${label}: wildcard targets need an explicit verification probe`);
    assertFile(packageDir, target, `${manifest.name} ${label}`);
  }
  assert(targets.length > 0, `${manifest.name}: no declared entrypoints`);
  return targets.length;
}

function verifyInstallation(consumer, expectedPackages) {
  const modules = path.join(consumer, 'node_modules');
  const lock = readJson(path.join(consumer, 'package-lock.json'));
  // npm must have unpacked tarballs, not satisfied the probes from workspace links.
  for (const [location, entry] of Object.entries(lock.packages || {})) {
    assert(!entry.link, `workspace link in consumer lockfile: ${location}`);
    for (const name of Object.keys(expectedPackages)) {
      assert(!location.endsWith(`/node_modules/${name}`) || location === `node_modules/${name}`, `${name}: nested registry/workspace substitution at ${location}`);
    }
  }
  for (const [name, expected] of Object.entries(expectedPackages)) {
    const dir = path.join(modules, name);
    assert(fs.existsSync(dir), `${name}: not installed`);
    assert(!fs.lstatSync(dir).isSymbolicLink(), `${name}: workspace link instead of installed package`);
    assert(isWithin(fs.realpathSync(modules), fs.realpathSync(dir)), `${name}: resolved outside isolated node_modules`);
    const installed = readJson(path.join(dir, 'package.json'));
    assert.equal(installed.name, name, `${name}: installed wrong package`);
    assert.equal(installed.version, expected.version, `${name}: installed wrong version`);
    const entry = lock.packages?.[`node_modules/${name}`];
    assert(entry && typeof entry.resolved === 'string' && /\.tgz$/.test(entry.resolved), `${name}: lockfile must resolve to a local tarball`);
    assert(entry.resolved.startsWith('file:'), `${name}: registry package substituted for local tarball`);
    if (expected.integrity) {
      assert.equal(entry.integrity, expected.integrity, `${name}: installed tarball integrity differs from npm pack`);
    }
    const count = verifyManifest(dir, installed, name === 'jtcsv' ? REQUIRED_ASSETS : []);
    console.log(`[packages] ${name}@${installed.version}: ${count} declared targets/assets present, no workspace link`);
  }
}

function npmCommand(args, env = process.env) {
  // Execute npm's JS entrypoint with Node. Never shell-quote arguments or run
  // npm.cmd through cmd.exe (spaces, &, %, and parentheses must stay literal).
  const candidates = [
    env.npm_execpath,
    path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js')
  ];
  for (const directory of (env.PATH || env.Path || '').split(path.delimiter).filter(Boolean)) {
    candidates.push(path.join(directory, 'node_modules/npm/bin/npm-cli.js'));
    candidates.push(path.resolve(directory, '../lib/node_modules/npm/bin/npm-cli.js'));
  }
  const cli = candidates.find(file => file && path.basename(file) === 'npm-cli.js' && fs.existsSync(file));
  assert(cli, 'Cannot find npm-cli.js. Run this gate with npm run verify:packages.');
  return { command: process.execPath, args: [cli, ...args] };
}

function cleanEnvironment() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(NODE_PATH|NODE_OPTIONS|npm_config_workspace|npm_config_workspaces|npm_config_prefix|npm_config_global)$/i.test(key)) {
      delete env[key];
    }
  }
  return { ...env, npm_config_ignore_scripts: 'true', npm_config_workspaces: 'false', npm_config_fund: 'false' };
}

function run(command, args, cwd, label, timeout = 180000) {
  try {
    return execFileSync(command, args, {
      cwd, env: cleanEnvironment(), encoding: 'utf8', shell: false,
      timeout, killSignal: 'SIGKILL', maxBuffer: 8 * 1024 * 1024,
      windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']
    });
  } catch (error) {
    const timedOut = error.code === 'ETIMEDOUT';
    throw new Error(`${label}: ${timedOut ? `timed out after ${timeout}ms` : `failed (exit ${error.status ?? error.code})`}\n${error.stdout || ''}${error.stderr || ''}`, { cause: error });
  }
}

function runNpm(args, cwd, label, timeout) {
  const invocation = npmCommand(args);
  return run(invocation.command, invocation.args, cwd, label, timeout);
}

function pinnedPeers(root) {
  const result = {};
  for (const name of PEERS) {
    const source = name.startsWith('react') || name.startsWith('@types/react') ? 'jtcsv-react' : name === 'vue' ? 'jtcsv-vue' : null;
    const candidates = [path.join(root, 'node_modules', name, 'package.json')];
    if (source) {
      candidates.push(path.join(root, 'packages', source, 'node_modules', name, 'package.json'));
    }
    const file = candidates.find(candidate => fs.existsSync(candidate));
    assert(file, `${name}: installed peer/tool missing; install workspace dependencies before verification`);
    const manifest = readJson(file);
    assert.equal(manifest.name, name, `${name}: invalid installed peer manifest`);
    assert(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(manifest.version), `${name}: expected an exact installed version`);
    result[name] = manifest.version;
  }
  return result;
}

function frameworkPeers(profile, base) {
  assert(profile === 'workspace' || profile === 'react19-vue35', 'Unknown framework compatibility profile');
  if (profile === 'workspace') {
    return { ...base };
  }
  // Exercise the other declared React major and the minimum security-patched Vue
  // in an isolated consumer, without replacing workspace dependencies.
  return { ...base, react: '19.3.1', 'react-dom': '19.3.1', vue: '3.5.42',
    '@types/react': '19.3.3', '@types/react-dom': '19.3.0' };
}

function assertAudit(report) {
  assert(!report.error, `Consumer production audit failed: ${JSON.stringify(report.error)}`);
  const vulnerabilities = report.metadata?.vulnerabilities;
  assert(vulnerabilities && Number.isInteger(vulnerabilities.total), 'Consumer production audit returned no vulnerability summary');
  assert.equal(vulnerabilities.total, 0, `Consumer production audit found ${vulnerabilities.total} vulnerabilities: ${JSON.stringify(vulnerabilities)}`);
}

function stagedPackages(releaseDir, manifests, build) {
  assert(typeof releaseDir === 'string' && !/^[/\\]{2}|^[a-z]+:\/\//i.test(releaseDir), 'Release directory must be a local path');
  const directory = fs.realpathSync(releaseDir);
  const planPath = path.join(directory, 'release-plan.json');
  assert(fs.statSync(planPath).size < 10 * 1024 * 1024, 'Release plan is too large');
  const plan = readJson(planPath);
  assert.equal(plan.schemaVersion, 1, 'Unknown release plan format');
  assert.deepEqual(plan.build, build, 'Staged release does not match the current verified build');
  assert(Array.isArray(plan.packages) && plan.packages.length === PACKAGES.length, 'Release must contain exactly six packages');
  const entries = {};
  for (const entry of plan.packages) {
    const manifest = manifests[entry.name];
    assert(manifest && !entries[entry.name], 'Unknown or duplicate staged package');
    assert.equal(entry.version, manifest.version, 'Staged package version differs from source');
    assert.equal(entry.file, `${entry.name}-${entry.version}.tgz`, 'Unsafe staged tarball filename');
    const file = path.join(directory, entry.file);
    assert(!fs.lstatSync(file).isSymbolicLink() && fs.statSync(file).isFile(), 'Staged tarball must be a regular file');
    const size = fs.statSync(file).size;
    assert(size > 0 && size <= 32 * 1024 * 1024 && size === entry.bytes, 'Staged tarball size differs');
    const bytes = fs.readFileSync(file);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), entry.sha256, 'Staged tarball SHA-256 differs');
    verifyIntegrity(bytes, entry);
    const archive = tarManifest(bytes);
    assert.deepEqual(archive.packageJson, manifest, 'Staged package.json differs from current source');
    assert.equal(archive.files.size, entry.files?.length, 'Staged tarball file count differs');
    const seen = new Set();
    for (const expected of entry.files) {
      assert(!seen.has(expected.path), 'Duplicate staged file inventory');
      seen.add(expected.path);
      const { path: filePath, ...descriptor } = expected;
      assert.deepEqual(archive.files.get(filePath), descriptor, 'Staged tarball content inventory differs');
    }
    entries[entry.name] = { file, integrity: entry.integrity, bytes: size, files: archive.files.size };
  }
  return entries;
}

function main(args = process.argv.slice(2)) {
  assert(args.every(arg => ['--audit', '--offline', '--frameworks=react19-vue35'].includes(arg) || arg.startsWith('--release-dir=')), 'Usage: node scripts/verify-installed-packages.js [--offline] [--audit] [--frameworks=react19-vue35] [--release-dir=<local-staging-directory>]');
  const releaseArgs = args.filter(arg => arg.startsWith('--release-dir='));
  assert(releaseArgs.length <= 1 && (!releaseArgs.length || releaseArgs[0].length > '--release-dir='.length), 'Expected one nonempty release directory');
  assert(!(args.includes('--audit') && args.includes('--offline')), '--audit needs the registry; it cannot be combined with --offline');
  verifyBuild(ROOT);
  verifyExcelBackport();
  const sourceManifests = Object.fromEntries(PACKAGES.map(name => [name, readJson(path.join(name === 'jtcsv' ? ROOT : path.join(ROOT, 'packages', name), 'package.json'))]));
  const releaseDir = releaseArgs[0]?.slice('--release-dir='.length);
  const staged = releaseDir ? stagedPackages(releaseDir, sourceManifests, readJson(path.join(ROOT, 'dist/.jtcsv-build.json'))) : null;
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'jtcsv installed packages '));
  try {
    assert(!isWithin(ROOT, temp), 'Consumer must be outside the monorepo');
    const packs = path.join(temp, 'tarballs');
    const consumer = path.join(temp, 'consumer with spaces');
    fs.mkdirSync(packs);
    fs.mkdirSync(consumer);
    const manifests = {};
    const dependencies = {};
    for (const name of PACKAGES) {
      const directory = name === 'jtcsv' ? ROOT : path.join(ROOT, 'packages', name);
      const manifest = { ...sourceManifests[name] };
      assert.equal(manifest.name, name, `${name}: incorrect package manifest`);
      assert(!manifest.private, `${name}: public package unexpectedly private`);
      manifests[name] = manifest;
      // No prepare, prepack, or prepublish recursion. Prebuilt dist is mandatory.
      const packed = staged ? [{ integrity: staged[name].integrity, filename: path.basename(staged[name].file),
        files: new Array(staged[name].files), size: staged[name].bytes }]
        : JSON.parse(runNpm(['pack', '--ignore-scripts', '--json', '--workspaces=false', '--pack-destination', packs], directory, `pack ${name}`));
      assert.equal(packed.length, 1, `${name}: npm pack must produce one tarball`);
      assert(packed[0].integrity, `${name}: npm pack did not report tarball integrity`);
      manifests[name].integrity = packed[0].integrity;
      const archive = staged ? staged[name].file : path.join(packs, packed[0].filename);
      assertFile(staged ? path.dirname(archive) : packs, packed[0].filename, `${name} tarball`);
      dependencies[name] = `file:${archive.replace(/\\/g, '/')}`;
      console.log(`[packages] ${staged ? 'staged' : 'packed'} ${name}: ${packed[0].files.length} files (${packed[0].size} bytes)`);
    }
    const peers = frameworkPeers(args.includes('--frameworks=react19-vue35') ? 'react19-vue35' : 'workspace', pinnedPeers(ROOT));
    // Tooling belongs to devDependencies so --omit=dev audits only the public
    // real packages and their runtime peer/dependency closure, not TypeScript.
    const devDependencies = Object.fromEntries(Object.entries(peers).filter(([name]) => name === 'typescript' || name.startsWith('@types/')));
    Object.assign(dependencies, Object.fromEntries(Object.entries(peers).filter(([name]) => !(name in devDependencies))));
    fs.writeFileSync(path.join(consumer, 'package.json'), JSON.stringify({ name: 'jtcsv-installed-consumer', private: true, version: '0.0.0', dependencies, devDependencies }, null, 2));
    const installFlags = args.includes('--offline') ? ['--offline'] : ['--prefer-offline'];
    console.log(`[packages] installing all ${PACKAGES.length} tarballs together; peers ${JSON.stringify(peers)}`);
    runNpm(['install', '--ignore-scripts', '--no-audit', '--no-fund', '--global=false', '--workspaces=false', '--package-lock=true', '--include=dev', '--include=peer', '--include=optional', '--fetch-retries=1', '--fetch-timeout=30000', ...installFlags], consumer, 'isolated consumer install', 300000);
    verifyInstallation(consumer, manifests);
    verifyExcelBackport(path.join(consumer, 'node_modules/jtcsv-exceljs'));
    const installedLock = readJson(path.join(consumer, 'package-lock.json'));
    for (const location of Object.keys(installedLock.packages)) {
      assert(!/(?:^|\/)node_modules\/(?:exceljs|archiver|archiver-utils|zip-stream|uuid|elliptic)$/.test(location),
        `Forbidden legacy Excel dependency in public consumer: ${location}`);
    }
    if (args.includes('--audit')) {
      console.log('[packages] auditing isolated consumer production dependencies (registry failure is fatal)');
      // Nonzero npm exit (including registry failure) is deliberately fatal.
      const report = JSON.parse(runNpm(['audit', '--omit=dev', '--json', '--workspaces=false', '--fetch-retries=1', '--fetch-timeout=30000'], consumer, 'consumer production audit', 120000));
      assertAudit(report);
      console.log('[packages] consumer production audit: 0 vulnerabilities (registry advisory check, not provenance verification)');
    } else {
      console.log('[packages] production audit not requested; release requires --audit');
    }
    for (const fixture of ['installed-packages.cjs', 'installed-packages.mjs', 'installed-packages.cts', 'installed-packages.mts']) {
      fs.copyFileSync(path.join(__dirname, 'fixtures', fixture), path.join(consumer, fixture));
    }
    for (const fixture of ['installed-packages.cjs', 'installed-packages.mjs']) {
      const output = run(process.execPath, [path.join(consumer, fixture)], consumer, fixture, 120000);
      process.stdout.write(output);
    }
    const tsconfig = {
      compilerOptions: { strict: true, noEmit: true, skipLibCheck: false, target: 'ES2022', module: 'NodeNext', moduleResolution: 'NodeNext', esModuleInterop: true, types: ['node', 'react'], lib: ['ES2022', 'DOM', 'DOM.Iterable'] },
      files: ['installed-packages.cts', 'installed-packages.mts']
    };
    fs.writeFileSync(path.join(consumer, 'tsconfig.json'), JSON.stringify(tsconfig, null, 2));
    run(process.execPath, [path.join(consumer, 'node_modules/typescript/bin/tsc'), '-p', path.join(consumer, 'tsconfig.json')], consumer, 'external installed TypeScript consumer', 120000);
    verifyBuild(ROOT);
    verifyExcelBackport();
    if (releaseDir) {
      stagedPackages(releaseDir, sourceManifests, readJson(path.join(ROOT, 'dist/.jtcsv-build.json')));
    }
    console.log('[packages] CJS/ESM calls, integrations, bins, browser worker VM, and external NodeNext types passed');
  } finally {
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

if (require.main === module) {
  try {
    main(); 
  } catch (error) {
    console.error(`[packages] FAILED: ${error.stack || error}`);
    process.exitCode = 1;
  }
}

module.exports = { main, verifyManifest, verifyInstallation, npmCommand, run, assertAudit, frameworkPeers, stagedPackages };
