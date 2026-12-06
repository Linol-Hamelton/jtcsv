#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
// Bundle-size gate. Replaces size-limit which can't handle Node-side
// bundles (it tries to esbuild them as browser code and fails on `fs`).
// Reads dist/*.{esm,umd}.js, measures gzip size, fails if any limit exceeded.

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const ts = require('typescript');

// Limits in bytes (gzipped). Tighten over time as the diet continues.
//
// This table is the single source of truth for the size gate.
// `package.json#size-limit` mirrors it for the optional `npm run size:why`
// report — keep the two in sync when a limit moves here.
const LIMITS = [
  { name: 'jtcsv/import/stream (universal)', file: 'dist/import-stream.mjs', limit: 8 * 1024 },
  { name: 'jtcsv/import (universal)',    file: 'dist/import.mjs', limit: 6 * 1024 },
  { name: 'jtcsv/csv (entry)',           file: 'dist/csv.mjs',     limit:      1024 },
  { name: 'jtcsv/json (entry)',          file: 'dist/json.mjs',    limit:  3 * 1024 },
  { name: 'jtcsv/streams (entry)',       file: 'dist/streams.mjs', limit:      1024 },
  { name: 'jtcsv/ndjson (entry)',        file: 'dist/ndjson.mjs',  limit:  5 * 1024 },
  { name: 'jtcsv/tsv (entry)',           file: 'dist/tsv.mjs',     limit:  4 * 1024 },
  // 3.2.3 added actionable hints + docs links to every error class, taking
  // this entry from ~2.4 KB to 3.7 KB. That is the feature, not a
  // regression — budget raised to 4.5 KB to leave ~20 % headroom.
  { name: 'jtcsv/errors (entry)',        file: 'dist/errors.mjs',  limit:  4.5 * 1024 },
  // Barrel re-exports every entry, so it absorbs the errors growth above
  // and sat 0.2 KB over the old 50 KB budget. 55 KB restores headroom.
  { name: 'jtcsv (full barrel ESM)',     file: 'dist/index.mjs',   limit: 55 * 1024 },
  { name: 'jtcsv/browser ESM',           file: 'dist/jtcsv.mjs',   limit: 20 * 1024 },
  { name: 'jtcsv/browser UMD (CDN)',     file: 'dist/jtcsv.umd.js',   limit: 25 * 1024 }
];

// Real-world `import { csvToJson } from 'jtcsv/csv'` cost = entry + transitive shared chunks.
// Parse syntax: minified re-exports, side-effect imports and sibling modules count too.
function importCost(entryFile) {
  const seen = new Set();
  const queue = [path.resolve(entryFile)];
  let total = 0;
  while (queue.length) {
    const next = queue.shift();
    if (seen.has(next)) {
      continue;
    }
    seen.add(next);
    const code = fs.readFileSync(next, 'utf8');
    total += zlib.gzipSync(code).length;
    const source = ts.createSourceFile(next, code, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);
    for (const statement of source.statements) {
      if ((!ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement))
        || !statement.moduleSpecifier || !ts.isStringLiteral(statement.moduleSpecifier)) {
        continue;
      }
      const specifier = statement.moduleSpecifier.text;
      if (specifier.startsWith('.')) {
        queue.push(path.resolve(path.dirname(next), specifier));
      }
    }
  }
  return { total, files: seen.size };
}

const SUBPATH_IMPORT_LIMITS = [
  { name: "import { csvToJson } from 'jtcsv/csv'",       file: 'dist/csv.mjs',     limit: 30 * 1024 },
  { name: "import { jsonToCsv } from 'jtcsv/json'",      file: 'dist/json.mjs',    limit: 15 * 1024 },
  { name: "import * as s from 'jtcsv/streams'",          file: 'dist/streams.mjs', limit: 35 * 1024 },
  { name: "import * as n from 'jtcsv/ndjson'",           file: 'dist/ndjson.mjs',  limit: 25 * 1024 },
  { name: "import * as t from 'jtcsv/tsv'",              file: 'dist/tsv.mjs',     limit: 40 * 1024 }
];

function main() {
  const fmt = (n) => `${(n / 1024).toFixed(1)} KB`;
  let failed = 0;

  console.log('\n  Entry file gzipped sizes\n');
  for (const { name, file, limit } of LIMITS) {
    if (!fs.existsSync(file)) {
      console.log(`  - ${name.padEnd(34)} \x1b[31mMISSING\x1b[0m  ${file}`);
      failed++;
      continue;
    }
    const gz = zlib.gzipSync(fs.readFileSync(file)).length;
    const ok = gz <= limit;
    const colour = ok ? '\x1b[32m' : '\x1b[31m';
    const mark = ok ? 'OK ' : 'FAIL';
    console.log(`  - ${name.padEnd(34)} ${colour}${mark}\x1b[0m  ${fmt(gz).padStart(8)} / ${fmt(limit).padStart(8)}  ${file}`);
    if (!ok) {
      failed++;
    }
  }

  console.log('\n  Real import cost (entry + transitive _shared chunks)\n');
  for (const { name, file, limit } of SUBPATH_IMPORT_LIMITS) {
    if (!fs.existsSync(file)) {
      console.log(`  - ${name.padEnd(48)} \x1b[31mMISSING\x1b[0m`);
      failed++;
      continue;
    }
    const { total, files } = importCost(file);
    const ok = total <= limit;
    const colour = ok ? '\x1b[32m' : '\x1b[31m';
    const mark = ok ? 'OK ' : 'FAIL';
    console.log(`  - ${name.padEnd(48)} ${colour}${mark}\x1b[0m  ${fmt(total).padStart(8)} / ${fmt(limit).padStart(8)}  (${files} chunk${files === 1 ? '' : 's'})`);
    if (!ok) {
      failed++;
    }
  }

  console.log('');
  if (failed) {
    console.error(`  \x1b[31m${failed} size check${failed === 1 ? '' : 's'} failed\x1b[0m\n`);
    process.exit(1);
  }
  console.log('  \x1b[32mAll size checks passed\x1b[0m\n');
}

if (require.main === module) {
  main();
}
module.exports = { importCost };
