import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { csvToJson, jsonToCsv, jsonToCsvAsync } from 'jtcsv';
import { csvToJson as browserParse } from 'jtcsv/browser';
import { createWorkerPool } from 'jtcsv/browser/workers';
import { inspectCsv } from 'jtcsv/import';
import { inspectCsvStream } from 'jtcsv/import/stream';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { useCsvParse } from 'jtcsv-react';
import { createJtcsvPlugin } from 'jtcsv-vue';
import Excel from 'jtcsv-excel';
import ExcelEngine from 'jtcsv-exceljs';
import transforms from 'jtcsv-codemod';

const require = createRequire(import.meta.url);
const rows = [{ id: '1', note: 'a,b' }];
assert.deepEqual(csvToJson(jsonToCsv(rows, { delimiter: ',' }), { delimiter: ',' }), rows);
assert.deepEqual(browserParse(await jsonToCsvAsync(rows, { delimiter: ',', useWorkers: false }), { delimiter: ',' }), rows);
assert.equal(typeof createWorkerPool, 'function');
assert.equal(inspectCsv('id,name\n001,A', { requiredColumns: ['id'] }).valid, true);
assert.equal((await inspectCsvStream(new Blob(['id\n001']), { chunkSize: 1 })).data[0].id, '001');
assert.equal(typeof useCsvParse, 'function');
assert.equal(typeof createJtcsvPlugin, 'function');
assert.equal(typeof Excel.toExcel, 'function');
assert.equal(Excel.ExcelJS, ExcelEngine);
assert.equal(typeof transforms['papaparse-to-jtcsv'], 'function');
function Probe() {
  assert.deepEqual(useCsvParse('id,note\n1,"a,b"', { delimiter: ',' }).data, rows);
  return React.createElement('span', null, 'installed ESM React');
}
assert.match(renderToStaticMarkup(React.createElement(Probe)), /installed ESM React/);
const workbook = await Excel.toExcel(rows, null, { returnBuffer: true });
assert.deepEqual(await Excel.fromExcel(workbook), rows);

// Every declared import/require/default export is resolved by package name.
// CLI and standalone worker are executed in the CJS fixture, never imported
// as modules where they would start a process or require a worker global.
const manifest = require('jtcsv/package.json');
for (const [subpath, conditions] of Object.entries(manifest.exports)) {
  const name = subpath === '.' ? 'jtcsv' : `jtcsv/${subpath.slice(2)}`;
  if (name === 'jtcsv/cli' || name.endsWith('.worker.js')) continue;
  if (name.endsWith('/package.json')) { require(name); continue; }
  const loaded = await import(name);
  assert(Object.keys(loaded).length > 0, `${name}: empty ESM namespace`);
  if (conditions.require) assert(Object.keys(require(name)).length > 0, `${name}: empty CJS namespace`);
}

// The legacy module field and browser UMD are also part of the artifact contract.
const packageDir = path.dirname(require.resolve('jtcsv/package.json'));
assert.equal(typeof (await import(pathToFileURL(path.join(packageDir, manifest.module)).href)).jsonToCsv, 'function');
const vm = await import('node:vm');
const context = { TextDecoder, performance };
vm.runInNewContext(fs.readFileSync(path.join(packageDir, manifest.browser), 'utf8'), context, { timeout: 10000 });
assert.equal(typeof context.jtcsv?.csvToJson, 'function');
console.log('[packages] installed ESM: all module exports, integrations and browser UMD passed');
