#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const DEST = path.join(ROOT, 'packages/jtcsv-exceljs');
const INTEGRITY = 'sha512-XctvKaEMaj1Ii9oDOqbW/6e1gXknSY4g/aLCDicOXqBE4M0nRWkUu0PTp++UPNzoFY12BNHMfs/VadKIS6llvg==';

function hashes(directory, prefix = '') {
  return fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).flatMap(entry => {
    const name = prefix + entry.name;
    const file = path.join(directory, entry.name);
    assert(!entry.isSymbolicLink(), 'Upstream archive may not contain links');
    return entry.isDirectory() ? hashes(file, name + '/')
      : [[name, createHash('sha256').update(fs.readFileSync(file)).digest('hex')]];
  });
}

async function main() {
  assert(!fs.existsSync(path.join(DEST, 'lib')), 'Already imported: never overwrite reviewed/patched source');
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'jtcsv-exceljs-upstream-'));
  try {
    const response = await fetch('https://registry.npmjs.org/exceljs/-/exceljs-4.4.0.tgz', { signal: AbortSignal.timeout(60000) });
    assert(response.ok, `Upstream download failed: ${response.status}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.equal('sha512-' + createHash('sha512').update(bytes).digest('base64'), INTEGRITY, 'Upstream integrity mismatch');
    const tarball = path.join(temporary, 'upstream.tgz');
    fs.writeFileSync(tarball, bytes);
    fs.mkdirSync(DEST, { recursive: true });
    execFileSync(process.platform === 'win32' ? 'tar.exe' : 'tar', [
      '-xzf', tarball, '-C', DEST, '--strip-components=1',
      'package/lib', 'package/excel.js', 'package/index.d.ts', 'package/LICENSE'
    ], { timeout: 60000 });
    const files = Object.fromEntries(['lib', 'excel.js', 'index.d.ts', 'LICENSE'].flatMap(name => {
      const file = path.join(DEST, name);
      return fs.statSync(file).isDirectory() ? hashes(file, name + '/')
        : [[name, createHash('sha256').update(fs.readFileSync(file)).digest('hex')]];
    }));
    fs.writeFileSync(path.join(DEST, 'upstream.json'), JSON.stringify({
      name: 'exceljs', version: '4.4.0', license: 'MIT',
      repository: 'https://github.com/exceljs/exceljs',
      commit: 'ac96f9a61e9799c7776bd940f05c4a51d7200209',
      tarball: 'https://registry.npmjs.org/exceljs/-/exceljs-4.4.0.tgz', integrity: INTEGRITY,
      omitted: ['dist', 'bundled browser polyfills', 'upstream dev/test tooling'], files
    }, null, 2) + '\n');
    console.log(`Imported ${Object.keys(files).length} verified upstream files; no compiled bundles`);
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true }); 
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error(error); process.exitCode = 1; 
  });
}
