#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');
const STAMP = 'dist/.jtcsv-build.json';

function files(directory, root, accept) {
  if (!fs.existsSync(directory)) {
    return [];
  }
  assert(!fs.lstatSync(directory).isSymbolicLink(), `Linked build directory is not supported: ${directory}`);
  return fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).flatMap(entry => {
    if (['node_modules', '__tests__', '.git'].includes(entry.name)) {
      return [];
    }
    const file = path.join(directory, entry.name);
    assert(!entry.isSymbolicLink(), `Linked build input or artifact is not supported: ${file}`);
    return entry.isDirectory() ? files(file, root, accept)
      : entry.isFile() && accept(file) ? [path.relative(root, file).replace(/\\/g, '/')] : [];
  });
}

function fingerprint(root, names) {
  const hash = createHash('sha256');
  for (const name of [...new Set(names)].sort()) {
    const value = fs.readFileSync(path.join(root, name));
    hash.update(JSON.stringify([name, value.length]));
    hash.update(value);
  }
  return hash.digest('hex');
}

function sourceFingerprint(root) {
  const names = fs.readdirSync(root, { withFileTypes: true })
    .filter(entry => {
      if (!/\.(?:ts|json)$/.test(entry.name)) {
        return false;
      }
      assert(!entry.isSymbolicLink(), `Linked root build input is not supported: ${entry.name}`);
      return entry.isFile();
    }).map(entry => entry.name);
  names.push('rollup.config.mjs', 'scripts/verify-build-artifacts.js', 'scripts/sync-cli-version.js', 'scripts/prepare-hooks.js');
  if (fs.existsSync(path.join(root, 'scripts/verify-excel-backport.js'))) names.push('scripts/verify-excel-backport.js');
  names.push(...files(path.join(root, 'src'), root, file => /\.ts$/.test(file)));
  names.push(...files(path.join(root, 'bin'), root, file => /\.ts$/.test(file)));
  for (const name of ['jtcsv-codemod', 'jtcsv-excel', 'jtcsv-exceljs', 'jtcsv-react', 'jtcsv-vue']) {
    names.push(...files(path.join(root, 'packages', name), root, file => /\.(?:js|ts|json)$/.test(file)));
  }
  return fingerprint(root, names);
}

function artifactFingerprint(root) {
  const names = files(path.join(root, 'dist'), root, file => path.relative(root, file).replace(/\\/g, '/') !== STAMP);
  assert(names.length > 0, 'Missing dist artifacts. Run npm run build before verification or publishing.');
  return fingerprint(root, names);
}

function verify(root = ROOT) {
  const stampPath = path.join(root, STAMP);
  assert(fs.existsSync(stampPath), 'Missing build fingerprint. Run npm run build before verification or publishing.');
  const stamp = JSON.parse(fs.readFileSync(stampPath, 'utf8'));
  assert.equal(stamp.version, 1, 'Unknown build fingerprint version; rebuild.');
  assert.equal(stamp.source, sourceFingerprint(root), 'Sources/manifests changed after build. Run npm run build.');
  assert.equal(stamp.artifacts, artifactFingerprint(root), 'Built files changed or are missing. Run npm run build.');
}

function main(args = process.argv.slice(2)) {
  assert(args.length === 0 || (args.length === 1 && args[0] === '--record'), 'Usage: verify-build-artifacts.js [--record]');
  if (args[0] === '--record') {
    fs.writeFileSync(path.join(ROOT, STAMP), JSON.stringify({ version: 1, source: sourceFingerprint(ROOT), artifacts: artifactFingerprint(ROOT) }, null, 2));
    console.log('[build] recorded source and artifact fingerprints');
  } else {
    verify();
    console.log('[build] source and artifact fingerprints match; no shared files modified');
  }
}

if (require.main === module) {
  try {
    main(); 
  } catch (error) {
    console.error(`[build] ${error.message}`); process.exitCode = 1; 
  }
}
module.exports = { verify, sourceFingerprint, artifactFingerprint };
