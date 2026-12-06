#!/usr/bin/env node
/**
 * Post-build check for the browser bundles.
 *
 * Two jobs:
 *
 *  1. Every expected artifact exists. The list used to name a
 *     `jtcsv-core.*` / `jtcsv-full.*` split that rollup stopped emitting
 *     when the browser build was consolidated onto `jtcsv.*`, so this
 *     script failed on artifacts that were never going to appear.
 *
 *  2. The bundle actually works. The file-existence check alone passed
 *     happily while `jtcsv/browser` could not parse a quoted field,
 *     dropped the `options` argument of every stream helper, and shipped
 *     an `autoDetectDelimiter` that ESM consumers could not import. The
 *     smoke tests below exercise exactly those paths against the built
 *     artifact, which is the only place bundling mistakes show up.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { pathToFileURL } = require('url');

const root = path.resolve(__dirname, '..');
const dist = path.join(root, 'dist');

const REQUIRED_ARTIFACTS = [
  'jtcsv.umd.js',
  'jtcsv.mjs',
  'jtcsv.cjs.js',
  'jtcsv-workers.umd.js',
  'jtcsv-workers.mjs',
  'csv-parser.worker.js',
  'import.cjs.js',
  'import.mjs',
  'import-stream.cjs.js',
  'import-stream.mjs'
];

const missing = REQUIRED_ARTIFACTS.filter((file) => !fs.existsSync(path.join(dist, file)));
if (missing.length > 0) {
  console.error('Missing build artifacts:', missing);
  process.exit(1);
}

const workersEsm = fs.readFileSync(path.join(dist, 'jtcsv-workers.mjs'), 'utf8');
if (!workersEsm.includes('WorkerPool') && !workersEsm.includes('worker')) {
  console.error('Workers bundle does not appear to include worker exports.');
  process.exit(1);
}

// --- smoke tests against the built browser bundle ------------------------

const browser = require(path.join(dist, 'jtcsv.cjs.js'));
const universalExports = {};
vm.runInNewContext(fs.readFileSync(path.join(dist, 'import.cjs.js'), 'utf8'), {
  exports: universalExports
}, { timeout: 1000 });
const importReport = universalExports.inspectCsv('id,name\n001,A\n2', { requiredColumns: ['id', 'name'] });
if (importReport.valid || importReport.errors[0]?.code !== 'FIELD_COUNT_MISMATCH'
  || importReport.preview[0]?.raw[0] !== '001') {
  throw new Error('Universal import report failed without Node/DOM globals');
}
const failures = [];

function check(name, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    failures.push(`${name}\n      expected: ${e}\n      actual:   ${a}`);
  }
}

for (const name of ['csvToJson', 'jsonToCsv', 'jsonToCsvStream', 'csvToJsonStream', 'createWorkerPool', 'autoDetectDelimiter']) {
  if (typeof browser[name] !== 'function') {
    failures.push(`${name} is not exported from the browser bundle (got ${typeof browser[name]})`);
  }
}

if (failures.length === 0) {
  // Quoted fields must survive: delimiter, newline and escaped quote.
  check('quoted delimiter', browser.csvToJson('a,b\n"x,y",2'), [{ a: 'x,y', b: '2' }]);
  check('escaped quote', browser.csvToJson('a,b\n"he said ""hi""",2'), [
    { a: 'he said "hi"', b: '2' }
  ]);

  // Values stay strings unless asked otherwise — parity with the Node parser.
  check('no implicit coercion', browser.csvToJson('a,b\n1,2'), [{ a: '1', b: '2' }]);
  check('parseNumbers honoured', browser.csvToJson('a,b\n1,2', { parseNumbers: true }), [
    { a: 1, b: 2 }
  ]);

  // The delimiter helper has to be reachable, not just declared in a .d.ts.
  check('autoDetectDelimiter', browser.autoDetectDelimiter('a;b\n1;2'), ';');

  // Stream helpers must forward their second argument.
  const streamed = browser.csvToJsonStream('a,b\n1,2', { delimiter: '|' });
  if (!streamed || typeof streamed.getReader !== 'function') {
    failures.push('csvToJsonStream did not return a ReadableStream');
  }
}

async function verifyWorkerAndStream() {
  const universalStream = {};
  vm.runInNewContext(fs.readFileSync(path.join(dist, 'import-stream.cjs.js'), 'utf8'), {
    exports: universalStream, TextDecoder, setTimeout, clearTimeout
  }, { timeout: 1000 });
  const report = await universalStream.inspectCsvStream((async function* () {
    const bytes = new TextEncoder().encode('id,note\r\n001,"café\r\n😀"');
    for (const byte of bytes) yield new Uint8Array([byte]);
  })());
  check('universal incremental UTF-8 inspection without Node/DOM', report.data, [{ id: '001', note: 'café\r\n😀' }]);
  const packageJson = require(path.join(root, 'package.json'));
  check('published worker asset subpath', packageJson.exports['./browser/csv-parser.worker.js'], './dist/csv-parser.worker.js');
  check('published worker host subpath', packageJson.exports['./browser/workers']?.import, './dist/jtcsv-workers.mjs');

  const workers = await import(pathToFileURL(path.join(dist, 'jtcsv-workers.mjs')).href);
  for (const name of ['createWorkerPool', 'parseCSVWithWorker']) {
    check(`worker host export ${name}`, typeof workers[name], 'function');
  }

  // Execute the self-contained asset without Node module loading or SAB.
  // Normal browser workers must not require cross-origin isolation to parse.
  const messages = [];
  const workerSelf = { postMessage: (message) => messages.push(message) };
  vm.runInNewContext(fs.readFileSync(path.join(dist, 'csv-parser.worker.js'), 'utf8'), {
    self: workerSelf,
    TextDecoder,
    performance,
    SharedArrayBuffer: undefined
  }, { filename: 'csv-parser.worker.js', timeout: 10000 });
  check('worker readiness', messages.shift()?.type, 'READY');
  workerSelf.onmessage({ data: { type: 'INIT', options: { cacheMaxEntries: 1, cacheMaxBytes: 1048576, cacheTtl: 10000 } } });
  check('worker initialization', messages.shift()?.type, 'INITIALIZED');
  workerSelf.onmessage({ data: {
    type: 'EXECUTE', taskId: 'smoke', method: 'parseCSV',
    args: ['id,note\n1,"line one\nline two"\n2,"a,b"', { delimiter: ',' }]
  } });
  const result = messages.find(message => message.type === 'RESULT' || message.type === 'ERROR');
  check('worker parses quoted records without SharedArrayBuffer', result?.data, [
    { id: '1', note: 'line one\nline two' },
    { id: '2', note: 'a,b' }
  ]);
  if (result?.type === 'ERROR') {
    failures.push(`worker execution failed: ${result.message}`);
  }
  workerSelf.onmessage({ data: { type: 'EXECUTE', method: 'getStats', taskId: 'cache-stats' } });
  const cacheStats = messages.find(message => message.taskId === 'cache-stats');
  check('worker cache bound configured', cacheStats?.data?.cacheMaxEntries, 1);
  check('worker parse cached', cacheStats?.data?.cacheSize, 1);
  workerSelf.onmessage({ data: { type: 'EXECUTE', method: 'clearCache', taskId: 'cache-clear' } });
  workerSelf.onmessage({ data: { type: 'EXECUTE', method: 'getStats', taskId: 'cleared-stats' } });
  check('worker cache cleared', messages.find(message => message.taskId === 'cleared-stats')?.data?.cacheBytes, 0);

  if (typeof browser.jsonToCsvStream === 'function') {
    const reader = browser.jsonToCsvStream([{ cell: '=SUM(1,2)' }]).getReader();
    let csv = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }
      csv += value;
    }
    check('stream neutralizes formulas before CSV quoting', csv, 'cell\n"\'=SUM(1,2)"\n');
  }
}

verifyWorkerAndStream().catch((error) => {
  failures.push(error.stack || String(error));
}).then(() => {
  if (failures.length > 0) {
    console.error('Browser bundle smoke tests failed:\n');
    for (const failure of failures) {
      console.error(`  - ${failure}`);
    }
    process.exitCode = 1;
    return;
  }

  console.log(`Browser build verified — ${REQUIRED_ARTIFACTS.length} artifacts, smoke tests passed.`);
});
