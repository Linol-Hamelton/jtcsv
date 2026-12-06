#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const ROOT = path.resolve(__dirname, '../packages/jtcsv-exceljs');
const PATCHES = {
  'excel.js': 'Declare the supported Node18 runtime; no stale ES5 bundle fallback',
  'index.d.ts': 'Preserve workbook/stream declarations while explicitly typing supported ZIP compression controls',
  'lib/stream/xlsx/workbook-writer.js': 'Use ZIP-only yazl adapter and settle early stream/ZIP failures',
  'lib/stream/xlsx/workbook-reader.js': 'Use modern unzipper native iteration, wait for metadata and close temporary sheet descriptors',
  'lib/xlsx/xform/sheet/cf-ext/cf-rule-ext-xform.js': 'Use Node crypto.randomUUID instead of obsolete uuid8'
};
const ADDITIONS = ['security/zip-archive.js'];

function digest(file) {
  assert(fs.existsSync(file) && fs.statSync(file).isFile(), `Missing reviewed backport file: ${file}`);
  assert(!fs.lstatSync(file).isSymbolicLink(), `Linked backport file: ${file}`);
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function sourceFiles(directory, prefix = '') {
  assert(!fs.lstatSync(directory).isSymbolicLink(), `Linked backport directory: ${directory}`);
  return fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).flatMap(entry => {
    const file = path.join(directory, entry.name);
    const name = prefix + entry.name;
    assert(!entry.isSymbolicLink(), `Linked backport source: ${name}`);
    return entry.isDirectory() ? sourceFiles(file, name + '/') : [name];
  });
}

function inspect(root = ROOT) {
  assert.equal(digest(path.join(root, 'upstream.json')), '3bfdb93fc4ea520cb99b0c6002e9e98a03b12333331f8988ab0524582eaaa8ed', 'Upstream source inventory changed');
  const upstream = JSON.parse(fs.readFileSync(path.join(root, 'upstream.json'), 'utf8'));
  assert.equal(upstream.commit, 'ac96f9a61e9799c7776bd940f05c4a51d7200209');
  assert.equal(upstream.integrity, 'sha512-XctvKaEMaj1Ii9oDOqbW/6e1gXknSY4g/aLCDicOXqBE4M0nRWkUu0PTp++UPNzoFY12BNHMfs/VadKIS6llvg==');
  assert(Object.keys(upstream.files).length === 175, 'Unexpected upstream inventory');
  const patched = {};
  for (const [name, expected] of Object.entries(upstream.files)) {
    const actual = digest(path.join(root, name));
    if (name in PATCHES) {
      assert.notEqual(actual, expected, `Missing intended patch: ${name}`);
      patched[name] = { sha256: actual, upstream: expected, reason: PATCHES[name] };
    } else {
      assert.equal(actual, expected, `Unreviewed upstream change: ${name}`);
    }
  }
  const source = sourceFiles(path.join(root, 'lib'), 'lib/');
  assert.equal(JSON.stringify(source.sort()), JSON.stringify(Object.keys(upstream.files).filter(name => name.startsWith('lib/')).sort()), 'Added/removed upstream source');
  assert(!fs.existsSync(path.join(root, 'dist')), 'Never ship stale upstream compiled bundles');
  const additions = Object.fromEntries(ADDITIONS.map(name => [name, digest(path.join(root, name))]));
  assert.equal(JSON.stringify(sourceFiles(path.join(root, 'security'), 'security/')), JSON.stringify(ADDITIONS), 'Unreviewed security adapter source');
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.equal(manifest.name, 'jtcsv-exceljs');
  for (const name of ['archiver', 'archiver-utils', 'uuid', 'zip-stream', 'elliptic', 'exceljs']) {
    assert(!manifest.dependencies?.[name] && !manifest.peerDependencies?.[name], `Forbidden backport dependency: ${name}`);
  }
  assert.equal(manifest.dependencies.yazl, '3.3.1');
  assert.equal(manifest.dependencies.tmp, '0.2.7');
  return { version: 1, upstreamCommit: upstream.commit, patched, additions, dependencies: manifest.dependencies };
}

function verify(root = ROOT) {
  const actual = inspect(root);
  const reviewed = JSON.parse(fs.readFileSync(path.join(root, 'backport.json'), 'utf8'));
  assert.deepEqual(actual, reviewed, 'Backport source/dependencies changed after patch review; review before recording a new manifest');
  return actual;
}

if (require.main === module) {
  try {
    assert(process.argv.length === 2 || (process.argv.length === 3 && process.argv[2] === '--record'), 'Usage: verify-excel-backport.js [--record]');
    if (process.argv[2] === '--record') {
      fs.writeFileSync(path.join(ROOT, 'backport.json'), JSON.stringify(inspect(), null, 2) + '\n');
      console.log('[excel-backport] recorded explicit patchset and adapter fingerprints');
    } else {
      verify();
      console.log('[excel-backport] 175 upstream files, explicit patchset, adapter and dependency manifest verified');
    }
  } catch (error) {
    console.error(error.message); process.exitCode = 1; 
  }
}
module.exports = { verify, inspect };
