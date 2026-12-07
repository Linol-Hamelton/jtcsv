#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
'use strict';

// Read-only registry consumer gate. Versions/integrities are pinned to an actual
// published cohort, independently of future unpublished workspace version bumps.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { npmCommand, run, verifyManifest, assertAudit, frameworkPeers } = require('./verify-installed-packages');
const { download, exactVersion, publicUrl, verifyRegistrySignatures } = require('./verify-release');
const cohort = require('./fixtures/published-packages.json');

const ROOT = path.resolve(__dirname, '..');
const REGISTRY = 'https://registry.npmjs.org/';
const PEERS = ['react', 'react-dom', 'vue', 'typescript', '@types/node', '@types/react', '@types/react-dom'];
const FIXTURES = ['installed-packages.cjs', 'installed-packages.mjs', 'installed-packages.cts', 'installed-packages.mts'];

function parseArgs(args) {
  assert(args.length === 0 || (args.length === 1 && args[0] === '--frameworks=react19-vue35'),
    'Usage: verify-registry-packages.js [--frameworks=react19-vue35]');
  return args.length ? 'react19-vue35' : 'workspace';
}

function pinnedPeers(lock) {
  return Object.fromEntries(PEERS.map(name => {
    const version = lock.packages?.[`node_modules/${name}`]?.version;
    exactVersion(version);
    return [name, version];
  }));
}

function verifyRegistryEntry(metadata, name, expected) {
  assert(metadata && !Array.isArray(metadata), 'Missing exact registry metadata');
  assert.equal(metadata.name, name, 'Registry package name mismatch');
  assert.equal(metadata.version, expected.version, 'Registry package version mismatch');
  assert.equal(metadata.repository?.url, 'git+https://github.com/Linol-Hamelton/jtcsv.git', 'Registry repository mismatch');
  assert(metadata.maintainers?.some(person => person.name === 'fomenkoruslan'), 'Expected registry maintainer missing');
  assert.equal(metadata.dist?.integrity, expected.integrity, 'Published integrity differs from the reviewed cohort');
  assert.equal(publicUrl(metadata.dist.tarball).pathname, `/${name}/-/${name}-${expected.version}.tgz`, 'Registry tarball path mismatch');
}

function verifyRegistryInstallation(consumer, expected = cohort) {
  const lock = JSON.parse(fs.readFileSync(path.join(consumer, 'package-lock.json'), 'utf8'));
  for (const [location, entry] of Object.entries(lock.packages)) {
    assert(!entry.link, `Workspace link in registry consumer: ${location}`);
    assert(!/(?:^|\/)node_modules\/(?:exceljs|archiver|archiver-utils|zip-stream|uuid|elliptic)$/.test(location),
      `Forbidden legacy Excel dependency: ${location}`);
    for (const name of Object.keys(expected)) {
      assert(!location.endsWith(`/node_modules/${name}`) || location === `node_modules/${name}`, `Nested package substitution: ${name}`);
    }
  }
  for (const [name, entry] of Object.entries(expected)) {
    const installed = lock.packages[`node_modules/${name}`];
    assert(installed, `${name}: missing registry installation`);
    assert.equal(installed.version, entry.version, `${name}: installed wrong version`);
    assert.equal(installed.integrity, entry.integrity, `${name}: installed integrity differs`);
    assert.equal(installed.resolved, `${REGISTRY}${name}/-/${name}-${entry.version}.tgz`, `${name}: expected an actual public registry tarball`);
    const directory = path.join(consumer, 'node_modules', name);
    assert(!fs.lstatSync(directory).isSymbolicLink(), `${name}: linked installation`);
    const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'package.json'), 'utf8'));
    assert.equal(manifest.name, name);
    assert.equal(manifest.version, entry.version);
    const assets = name === 'jtcsv' ? ['dist/_worker.cjs.js', 'dist/csv-parser.worker.js'] : [];
    verifyManifest(directory, manifest, assets);
  }
}

async function main(args = process.argv.slice(2)) {
  const profile = parseArgs(args);
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
  const peers = frameworkPeers(profile, pinnedPeers(lock));
  const getJson = async url => JSON.parse((await download(url, { maxBytes: 1024 * 1024 })).toString('utf8'));
  const keys = await getJson(`${REGISTRY}-/npm/v1/keys`);
  for (const [name, expected] of Object.entries(cohort)) {
    const metadata = await getJson(`${REGISTRY}${name}/${expected.version}`);
    verifyRegistryEntry(metadata, name, expected);
    const signatures = verifyRegistrySignatures(metadata, keys);
    console.log(`[registry] ${name}@${expected.version}: pinned integrity and ${signatures} registry signatures verified`);
  }
  const parent = fs.realpathSync(os.tmpdir());
  const relative = path.relative(ROOT, parent);
  assert(path.isAbsolute(relative) || relative === '..' || relative.startsWith(`..${path.sep}`), 'Consumer must be outside the repository');
  const consumer = fs.mkdtempSync(path.join(parent, 'jtcsv-registry-consumer-'));
  assert.equal(path.dirname(consumer), parent);
  const npm = (argv, label) => {
    const invocation = npmCommand(argv);
    return run(invocation.command, invocation.args, consumer, label, 300000);
  };
  try {
    const dependencies = Object.fromEntries(Object.entries(cohort).map(([name, entry]) => [name, entry.version]));
    const devDependencies = {};
    for (const [name, version] of Object.entries(peers)) {
      (name === 'typescript' || name.startsWith('@types/') ? devDependencies : dependencies)[name] = version;
    }
    fs.writeFileSync(path.join(consumer, 'package.json'), JSON.stringify({
      name: 'jtcsv-published-consumer', version: '1.0.0', private: true, dependencies, devDependencies
    }));
    npm(['install', '--ignore-scripts', '--no-audit', '--no-fund', '--global=false', '--workspaces=false',
      '--include=dev', '--include=peer', '--include=optional', `--registry=${REGISTRY}`, '--fetch-retries=1', '--fetch-timeout=30000'], 'Install published packages');
    verifyRegistryInstallation(consumer);
    const audit = JSON.parse(npm(['audit', '--omit=dev', '--json', `--registry=${REGISTRY}`, '--fetch-retries=1', '--fetch-timeout=30000'], 'Published consumer production audit'));
    assertAudit(audit);
    for (const fixture of FIXTURES) {
      fs.copyFileSync(path.join(__dirname, 'fixtures', fixture), path.join(consumer, fixture));
    }
    for (const fixture of FIXTURES.slice(0, 2)) {
      process.stdout.write(run(process.execPath, [path.join(consumer, fixture)], consumer, fixture, 120000));
    }
    fs.writeFileSync(path.join(consumer, 'tsconfig.json'), JSON.stringify({
      compilerOptions: { strict: true, noEmit: true, skipLibCheck: false, target: 'ES2022', module: 'NodeNext',
        moduleResolution: 'NodeNext', esModuleInterop: true, types: ['node', 'react'], lib: ['ES2022', 'DOM', 'DOM.Iterable'] },
      files: FIXTURES.slice(2)
    }));
    run(process.execPath, [path.join(consumer, 'node_modules/typescript/bin/tsc'), '-p', path.join(consumer, 'tsconfig.json')], consumer, 'Published strict NodeNext types', 120000);
    console.log(JSON.stringify({ node: process.version, profile, status: 'passed', packages: dependencies,
      productionVulnerabilities: audit.metadata.vulnerabilities.total, externalTypes: 'passed' }));
  } finally {
    fs.rmSync(consumer, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error(`[registry] FAILED: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { parseArgs, pinnedPeers, verifyRegistryEntry, verifyRegistryInstallation, main };
