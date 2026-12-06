/* eslint-disable @typescript-eslint/no-require-imports -- Standalone CommonJS example. */
// Node.js CommonJS: use an installed jtcsv package or this repository's build.
// These string APIs keep the input and result in memory; use streams for files.
const assert = require('node:assert/strict');
const { csvToJson, jsonToCsv } = require('jtcsv');

const csv = `id,name
1,Jane
2,John`;
const rows = csvToJson(csv, { delimiter: ',', parseNumbers: true });
assert.deepEqual(rows, [{ id: 1, name: 'Jane' }, { id: 2, name: 'John' }]);
console.log(rows);

const backToCsv = jsonToCsv(rows, { delimiter: ',', includeHeaders: true });
assert.deepEqual(csvToJson(backToCsv, { delimiter: ',', parseNumbers: true }), rows);
console.log(backToCsv);
console.log('ok');
