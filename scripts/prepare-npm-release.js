#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
/* eslint-disable no-control-regex -- reject control characters in output paths */
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { npmCommand, run } = require('./verify-installed-packages');
const { verify: verifyBuild } = require('./verify-build-artifacts');
const { verify: verifyBackport } = require('./verify-excel-backport');
const { exactVersion, verifyIntegrity, tarManifest } = require('./verify-release');

const ROOT = path.resolve(__dirname, '..');
const PACKAGES = ['jtcsv', 'jtcsv-codemod', 'jtcsv-exceljs', 'jtcsv-excel', 'jtcsv-react', 'jtcsv-vue'];
const FIELDS = ['dependencies', 'optionalDependencies', 'peerDependencies'];
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const hash = (bytes, algorithm = 'sha256') => createHash(algorithm).update(bytes).digest('hex');
const releaseFiles = name => ['LICENSE', 'CHANGELOG.md', 'README.md', ...(name === 'jtcsv-exceljs' ? ['upstream.json', 'backport.json'] : [])];

function isWithin(parent, child) {
  const relative = path.relative(parent, child);
  return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`));
}

function localPath(value) {
  assert(typeof value === 'string' && value.trim() && !/^[/\\]{2}|^[a-z]+:\/\//i.test(value) &&
    !/[\x00-\x1f\x7f]/.test(value), 'Expected a local filesystem path, not a network folder or URL');
  return value;
}

function parseArgs(args, root = ROOT) {
  let output = path.join(root, 'artifacts', 'npm-release');
  let tag = 'latest';
  const seen = new Set();
  for (const arg of args) {
    const match = /^--(output|tag)=(.+)$/.exec(arg);
    assert(match && match[0] === arg && !seen.has(match[1]), 'Usage: prepare-npm-release.js [--output=<local-path>] [--tag=latest]');
    seen.add(match[1]);
    if (match[1] === 'output') {
      output = path.resolve(root, localPath(match[2]));
    } else {
      tag = match[2];
    }
  }
  assert.equal(tag, 'latest', 'Only stable releases with --tag=latest are supported');
  return { output, tag };
}

function stableVersion(version) {
  exactVersion(version);
  assert(!/[+-]/.test(version), `Only stable x.y.z release versions are supported: ${version}`);
  return version.split('.').map(Number);
}

// Deliberately not a general semver implementation: all other ranges fail closed.
function compatible(version, range) {
  const actual = stableVersion(version);
  assert(typeof range === 'string' && /^(?:\^)?\d+\.\d+\.\d+$/.test(range),
    `Unsupported internal dependency range ${range}; use exact x.y.z or ^x.y.z`);
  const lower = stableVersion(range.replace(/^\^/, ''));
  if (!range.startsWith('^')) {
    return version === range;
  }
  const firstDifference = actual.findIndex((value, index) => value !== lower[index]);
  const boundary = lower[0] > 0 ? 0 : lower[1] > 0 ? 1 : 2;
  return (firstDifference === -1 || actual[firstDifference] > lower[firstDifference]) &&
    actual.slice(0, boundary + 1).every((value, index) => value === lower[index]);
}

function releaseOrder(manifests) {
  assert.equal(manifests.length, PACKAGES.length, 'Expected exactly six public package manifests');
  const byName = new Map(manifests.map(manifest => [manifest.name, manifest]));
  assert(byName.size === PACKAGES.length && PACKAGES.every(name => byName.has(name)), 'Incorrect or duplicate public package names');
  const dependencies = new Map();
  for (const name of PACKAGES) {
    const manifest = byName.get(name);
    assert(!manifest.private, `${name}: release package must be public`);
    assert.equal(manifest.license, 'MIT', `${name}: expected the reviewed MIT license`);
    stableVersion(manifest.version);
    if (['jtcsv-excel', 'jtcsv-react', 'jtcsv-vue'].includes(name)) {
      assert(Object.hasOwn(manifest.peerDependencies || {}, 'jtcsv'), `${name}: missing jtcsv peer dependency`);
    }
    const internal = new Set();
    for (const field of FIELDS) {
      for (const [dependency, range] of Object.entries(manifest[field] || {})) {
        if (dependency !== 'jtcsv' && !dependency.startsWith('jtcsv-')) {
          continue;
        }
        assert(byName.has(dependency), `${name}: missing internal release package ${dependency}`);
        assert(compatible(byName.get(dependency).version, range), `${name}: ${dependency}@${range} excludes the staged release`);
        internal.add(dependency);
      }
    }
    dependencies.set(name, internal);
  }
  assert.equal(byName.get('jtcsv-excel').dependencies?.['jtcsv-exceljs'], byName.get('jtcsv-exceljs').version,
    'jtcsv-excel must depend on the exact staged jtcsv-exceljs version');
  const ordered = [];
  const done = new Set();
  while (ordered.length < PACKAGES.length) {
    const next = PACKAGES.find(name => !done.has(name) && [...dependencies.get(name)].every(dependency => done.has(dependency)));
    assert(next, 'Internal runtime/peer dependency cycle in release packages');
    done.add(next);
    ordered.push(byName.get(next));
  }
  return ordered;
}

function inspectTarball(directory, metadata, manifest) {
  assert.equal(metadata.filename, `${manifest.name}-${manifest.version}.tgz`, 'npm pack returned an unexpected tarball path');
  const file = path.join(directory, metadata.filename);
  const stat = fs.lstatSync(file);
  assert(stat.isFile() && !stat.isSymbolicLink() && isWithin(fs.realpathSync(directory), fs.realpathSync(file)), 'Tarball escapes staging directory');
  assert(stat.size > 0 && stat.size <= 32 * 1024 * 1024, 'Tarball exceeds compressed byte limit or is empty');
  assert.equal(stat.size, metadata.size, 'npm pack size does not match tarball bytes');
  assert.equal(typeof metadata.shasum, 'string', 'npm pack did not report shasum');
  const bytes = fs.readFileSync(file);
  verifyIntegrity(bytes, metadata);
  const contents = tarManifest(bytes);
  for (const field of ['name', 'version', 'license', 'main', 'module', 'types', 'typings', 'browser', 'exports', 'imports',
    'bin', 'type', 'publishConfig', ...FIELDS, 'engines', 'peerDependenciesMeta']) {
    assert.deepEqual(contents.packageJson[field], manifest[field], `Packed package.json ${field} differs from source manifest`);
  }
  assert.equal(contents.packageJson.license, 'MIT', `${manifest.name}: expected the reviewed MIT license`);
  for (const file of releaseFiles(manifest.name)) {
    assert(contents.files.get(file)?.size > 0, `${manifest.name}: missing or empty required release file ${file}`);
  }
  assert(Array.isArray(metadata.files) && metadata.files.length === contents.files.size, 'npm pack file inventory differs from tarball');
  const seen = new Set();
  for (const entry of metadata.files) {
    assert(!seen.has(entry.path) && contents.files.has(entry.path), 'npm pack file inventory contains duplicate or unexpected paths');
    assert.equal(entry.size, contents.files.get(entry.path).size, `npm pack file size differs: ${entry.path}`);
    seen.add(entry.path);
  }
  return { name: manifest.name, version: manifest.version, file: metadata.filename, bytes: bytes.length,
    integrity: `sha512-${createHash('sha512').update(bytes).digest('base64')}`, shasum: hash(bytes, 'sha1'), sha256: hash(bytes),
    files: [...contents.files].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([name, value]) => ({ path: name, ...value })) };
}

function pack(args, directory) {
  try {
    const invocation = npmCommand(args);
    return run(invocation.command, invocation.args, directory, 'npm pack', 180000);
  } catch {
    // The shared runner includes stderr in errors; never expose npm config/tokens.
    throw new Error('npm pack failed; inspect local npm logs without sharing credentials');
  }
}

function gitState(root) {
  try {
    const commit = run('git', ['rev-parse', 'HEAD'], root, 'git commit identity', 10000).trim();
    assert(/^[a-f0-9]{40,64}$/.test(commit), 'Invalid git commit');
    return { commit, dirty: Boolean(run('git', ['--no-optional-locks', 'status', '--porcelain', '--untracked-files=normal'], root, 'git dirty status', 10000).trim()) };
  } catch {
    return { commit: null, dirty: null };
  }
}

function destination(root, output) {
  localPath(output);
  const parent = fs.realpathSync(path.dirname(output));
  localPath(parent);
  assert(fs.statSync(parent).isDirectory(), 'Output parent must already be a directory');
  const resolved = path.join(parent, path.basename(output));
  assert(!fs.lstatSync(resolved, { throwIfNoEntry: false }), 'Output destination already exists; choose a new release folder');
  if (isWithin(root, resolved)) {
    const relative = path.relative(root, resolved).replace(/\\/g, '/');
    assert(!/^(?:\.git|node_modules)(?:\/|$)/.test(relative), 'Output cannot be inside git metadata or node_modules');
    if (fs.existsSync(path.join(root, '.git'))) {
      assert.equal(run('git', ['--no-optional-locks', '--literal-pathspecs', 'ls-files', '-z', '--', relative], root, 'check tracked output', 10000), '', 'Output contains tracked repository paths');
    }
  }
  return resolved;
}

function sorted(value) {
  if (Array.isArray(value)) {
    return value.map(sorted);
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, sorted(value[key])]));
  }
  return value;
}

function main(args = process.argv.slice(2), options = {}) {
  const root = fs.realpathSync(localPath(options.root || ROOT));
  localPath(root);
  const parsed = parseArgs(args, root);
  const output = destination(root, parsed.output);
  const directory = name => name === 'jtcsv' ? root : path.join(root, 'packages', name);
  const manifests = releaseOrder(PACKAGES.map(name => readJson(path.join(directory(name), 'package.json'))));
  const checkBuild = options.verifyBuild || verifyBuild;
  const checkBackport = options.verifyBackport || verifyBackport;
  const npm = options.runNpm || pack;
  checkBuild(root);
  checkBackport(directory('jtcsv-exceljs'));
  const build = readJson(path.join(root, 'dist/.jtcsv-build.json'));
  const documents = new Map(manifests.map(manifest => [manifest.name, new Map(releaseFiles(manifest.name)
    .map(file => [file, hash(fs.readFileSync(path.join(directory(manifest.name), file)))]))]));
  const git = gitState(root);
  const scratch = fs.mkdtempSync(path.join(path.dirname(output), '.jtcsv-npm-release-'));
  try {
    const packages = [];
    for (const manifest of manifests) {
      const result = JSON.parse(npm(['pack', '--ignore-scripts', '--json', '--workspaces=false', '--global=false',
        '--dry-run=false', '--offline', '--update-notifier=false', '--cache', path.join(scratch, '.npm-cache'),
        '--pack-destination', scratch], directory(manifest.name)));
      assert(Array.isArray(result) && result.length === 1, `${manifest.name}: npm pack must return one tarball`);
      const entry = inspectTarball(scratch, result[0], manifest);
      packages.push({ ...entry, directory: path.relative(root, directory(manifest.name)).replace(/\\/g, '/') || '.',
        license: manifest.license, engines: manifest.engines || {}, peerDependenciesMeta: manifest.peerDependenciesMeta || {},
        ...Object.fromEntries(FIELDS.map(field => [field, manifest[field] || {}])),
        warnings: manifest.engines?.node ? [] : ['No Node engine requirement is declared.'] });
    }
    checkBuild(root);
    checkBackport(directory('jtcsv-exceljs'));
    assert.deepEqual(readJson(path.join(root, 'dist/.jtcsv-build.json')), build, 'Build fingerprint changed during packing');
    for (const [index, entry] of packages.entries()) {
      const verified = inspectTarball(scratch, { ...entry, filename: entry.file, size: entry.bytes }, manifests[index]);
      assert.equal(verified.sha256, entry.sha256, 'Staged tarball changed during packing');
      for (const [file, expected] of documents.get(entry.name)) {
        assert.equal(hash(fs.readFileSync(path.join(directory(entry.name), file))), expected, `${entry.name}: source release file changed during packing: ${file}`);
        assert.equal(verified.files.find(value => value.path === file).sha256, expected, `${entry.name}: packed release file differs from source: ${file}`);
      }
    }
    fs.rmSync(path.join(scratch, '.npm-cache'), { recursive: true, force: true });
    assert.equal(JSON.stringify(fs.readdirSync(scratch).sort()), JSON.stringify(packages.map(entry => entry.file).sort()), 'Unexpected files in staging directory');
    const plan = sorted({ schemaVersion: 1, tag: parsed.tag, git, build, nodeVersion: process.version,
      publishOrder: packages.map(entry => entry.name), packages,
      readiness: { localArtifactsVerified: true, buildFingerprintVerified: true, backportVerified: true,
        registryVersions: 'not checked', authentication: 'not checked', maintainerAuthorization: 'not checked', published: false },
      warnings: ['Local preparation only: registry version availability, ownership, authentication, 2FA and provenance are not verified.',
        ...(git.dirty === true ? ['Dirty worktree: the commit alone does not identify these artifacts.'] : []),
        ...(git.dirty === null ? ['Git identity/status could not be read.'] : [])],
      operatorChecklist: ['Run all documented release/test/audit gates before publishing; preparation does not run them.',
        'Check every exact version is unpublished and verify registry, maintainer rights, authentication, 2FA and provenance policy.',
        'Recheck the recorded tarball hashes before publishing; execute publishCommands in order only with separate authorization.'],
      publishCommands: packages.map(entry => ({ cwd: output, command: 'npm',
        args: ['publish', `./${entry.file}`, '--ignore-scripts', '--tag', parsed.tag, '--access', 'public'] })) });
    fs.writeFileSync(path.join(scratch, 'release-plan.json'), JSON.stringify(plan, null, 2) + '\n', { flag: 'wx' });
    assert(!fs.lstatSync(output, { throwIfNoEntry: false }), 'Output destination already exists; refusing to overwrite it');
    fs.renameSync(scratch, output);
    const summary = { output, manifest: path.join(output, 'release-plan.json'), publishOrder: plan.publishOrder, published: false };
    (options.log || console.log)(JSON.stringify(summary, null, 2));
    return plan;
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(`[npm-release] ${error.message}`);
    process.exitCode = 1;
  }
}

module.exports = { PACKAGES, parseArgs, compatible, releaseOrder, inspectTarball, destination, main };
