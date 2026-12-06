'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');
const { Worker } = require('node:worker_threads');
const { once } = require('node:events');
const core = require('jtcsv');
const csv = 'id,note\n1,"one\ntwo"\n2,"a,b"';
const rows = [{ id: '1', note: 'one\ntwo' }, { id: '2', note: 'a,b' }];

function cli(name, args) {
  const manifest = require(`${name}/package.json`);
  const directory = path.dirname(require.resolve(`${name}/package.json`));
  if (name === 'jtcsv') assert.equal(require.resolve('jtcsv/cli'), path.join(directory, manifest.bin[name]), 'CLI export and bin must point to the same executable');
  assert.match(fs.readFileSync(path.join(directory, manifest.bin[name]), 'utf8'), /^#!.*\bnode\b/, `${name}: missing Node bin shebang`);
  assert(fs.existsSync(path.join(__dirname, 'node_modules/.bin', `${name}${process.platform === 'win32' ? '.cmd' : ''}`)), `${name}: npm did not install a bin shim`);
  return execFileSync(process.execPath, [path.join(directory, manifest.bin[name]), ...args], {
    cwd: __dirname, encoding: 'utf8', shell: false, timeout: 60000,
    maxBuffer: 4 * 1024 * 1024, windowsHide: true
  });
}

async function main() {
  assert.deepEqual(core.csvToJson(csv, { delimiter: ',' }), rows);
  assert.deepEqual(core.csvToJson(core.jsonToCsv(rows, { delimiter: ',' }), { delimiter: ',' }), rows);
  assert.deepEqual(core.csvToJson('id,note\r\n001,"a\r\nb\rc\nd"\r\n', {
    delimiter: ',', trim: false
  }), [{ id: '001', note: 'a\r\nb\rc\nd' }]);
  const iteratorCsv = 'id,note\r\n001,"say ""hello""\r\nnext"\r\n002,"trailing ""quote"""';
  const iteratorRows = [{ id: '001', note: 'say "hello"\r\nnext' }, { id: '002', note: 'trailing "quote"' }];
  for (const useFastPath of [true, false]) {
    assert.deepEqual(Array.from(core.csvToJsonIterator(iteratorCsv, { delimiter: ',', trim: false, useFastPath })), iteratorRows);
  }
  const { inspectCsv } = require('jtcsv/import');
  assert.equal(typeof core.inspectCsv, 'function');
  const report = inspectCsv('id,name\n001,A\n2\n3,C,extra', { requiredColumns: ['id', 'name'] });
  assert.equal(report.valid, false);
  assert.equal(report.errors.filter(issue => issue.code === 'FIELD_COUNT_MISMATCH').length, 2);
  assert.deepEqual(report.data, [{ id: '001', name: 'A' }]);
  assert.deepEqual(report.preview[2].raw, ['3', 'C', 'extra']);
  assert.deepEqual(core.inspectCsv('id\n1'), inspectCsv('id\n1'));
  const { inspectCsvStream } = require('jtcsv/import/stream');
  const streamedReport = await inspectCsvStream(require('node:stream').Readable.from([
    Buffer.from('id,note\r'), Buffer.from('\n001,"one\ntwo"\r\n002')
  ]));
  assert.deepEqual(streamedReport, inspectCsv('id,note\r\n001,"one\ntwo"\r\n002'));
  assert.deepEqual(await core.inspectCsvStream(new Blob(['id\n001'])), inspectCsv('id\n001'));
  const controller = new AbortController();
  controller.abort(new Error('stop inspection'));
  await assert.rejects(inspectCsvStream(new Blob(['id\n1']), { signal: controller.signal }), /stop inspection/);
  assert.throws(() => core.csvToJson('id\ninvalid', {
    schema: { id: { type: 'integer', required: true } }, parseNumbers: true
  }), { code: 'VALIDATION_ERROR' });
  const schemaApi = require('jtcsv/schema');
  assert.equal(schemaApi.checkType(1, 'integer'), true);
  assert.equal(schemaApi.applySchemaValidation([null], { id: { type: 'integer', required: true } }).valid, false);
  assert.equal((await schemaApi.applySchemaValidationAsync(Array.from({ length: 1001 }, () => ({ id: 1 })), {
    id: { type: 'integer', required: true }
  })).data.length, 1001);
  assert.deepEqual(await core.csvToJsonWithEncoding(Buffer.from('id\n1', 'utf16le').swap16(), {
    encoding: 'utf16be', parseNumbers: true
  }), [{ id: 1 }]);
  const progress = [];
  await core.jsonToCsvAsync([{ id: 1 }], { onProgress: async event => { progress.push(event); } });
  assert.deepEqual(progress, [{ processed: 1, total: 1, percentage: 100 }]);
  await assert.rejects(core.jsonToCsvAsync([{ id: 1 }], { chunkSize: 1 }), { code: 'CONFIGURATION_ERROR' });
  for (const name of ['jtcsv', 'jtcsv-codemod', 'jtcsv-excel', 'jtcsv-react', 'jtcsv-vue']) {
    const manifest = require(`${name}/package.json`);
    const directory = path.dirname(require.resolve(`${name}/package.json`));
    const legacy = require(path.join(directory, manifest.main));
    const resolved = require(name);
    for (const symbol of Object.keys(resolved)) assert.equal(typeof legacy[symbol], typeof resolved[symbol], `${name}: legacy main export ${symbol} differs`);
    if (name === 'jtcsv') assert.deepEqual(legacy.csvToJson(csv, { delimiter: ',' }), rows);
  }
  const targets = {
    'jtcsv/csv': 'csvToJson', 'jtcsv/json': 'jsonToCsv',
    'jtcsv/streams': 'createCsvToJsonStream', 'jtcsv/ndjson': 'jsonToNdjson',
    'jtcsv/tsv': 'jsonToTsv', 'jtcsv/errors': 'ParsingError',
    'jtcsv/browser': 'csvToJson', 'jtcsv/schema': 'createSchemaValidators',
    'jtcsv/plugins': 'PluginManager'
  };
  for (const [name, symbol] of Object.entries(targets)) {
    assert.equal(typeof require(name)[symbol], 'function', `${name}.${symbol}`);
  }
  const browser = require('jtcsv/browser');
  assert.deepEqual(browser.csvToJson(csv, { delimiter: ',' }), rows);
  const streamRows = [];
  const stream = core.createCsvToJsonStream({ delimiter: ',' });
  stream.on('data', row => streamRows.push(row));
  const ended = once(stream, 'end');
  stream.end(csv);
  await ended;
  assert.deepEqual(streamRows, rows);
  assert.deepEqual(require('jtcsv/csv').csvToJson(csv, { delimiter: ',' }), rows);
  assert.equal(require('jtcsv/ndjson').jsonToNdjson([{ id: 1 }]).trim(), '{"id":1}');
  assert.match(require('jtcsv/tsv').jsonToTsv([{ a: 'x', b: 'y' }]), /a\tb/);
  assert.deepEqual(core.csvToJson(await core.jsonToCsvAsync(rows, { delimiter: ',', useWorkers: false }), { delimiter: ',' }), rows);

  // Exercise the real packaged worker_threads asset directly, not a sync fallback.
  const coreDir = path.dirname(require.resolve('jtcsv/package.json'));
  const worker = new Worker(path.join(coreDir, 'dist/_worker.cjs.js'));
  try {
    const message = once(worker, 'message', { signal: AbortSignal.timeout(15000) });
    worker.postMessage({ type: 'jsonToCsv', payload: [{ id: 1 }], options: { delimiter: ',' } });
    const [result] = await message;
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(typeof result.result, 'string', JSON.stringify(result));
    assert.deepEqual(core.csvToJson(result.result, { delimiter: ',' }), [{ id: '1' }]);
  } finally { await worker.terminate(); }

  const messages = [];
  const self = { postMessage: value => messages.push(value) };
  const context = vm.createContext({ self, TextDecoder, performance, SharedArrayBuffer: undefined });
  vm.runInContext(fs.readFileSync(require.resolve('jtcsv/browser/csv-parser.worker.js'), 'utf8'), context, { timeout: 10000 });
  assert.equal(messages.shift().type, 'READY');
  vm.runInContext("self.onmessage({data:{type:'INIT',options:{cacheMaxEntries:2,cacheMaxBytes:1048576,cacheTtl:10000}}})", context, { timeout: 10000 });
  assert.equal(messages.shift().type, 'INITIALIZED');
  vm.runInContext(`self.onmessage({data:{type:'EXECUTE',taskId:'installed',method:'parseCSV',args:[${JSON.stringify(csv)},{delimiter:','}]}})`, context, { timeout: 10000 });
  const parsed = messages.find(message => message.type === 'RESULT' || message.type === 'ERROR');
  assert.equal(parsed?.type, 'RESULT', JSON.stringify(messages));
  assert.deepEqual(JSON.parse(JSON.stringify(parsed.data)), rows);

  // Drive the installed browser host through a Worker adapter backed by the
  // exact installed worker asset. No fake parse result can hide host/protocol
  // drift, and every sandbox execution has a finite VM deadline.
  const asset = fs.readFileSync(require.resolve('jtcsv/browser/csv-parser.worker.js'), 'utf8');
  const adapters = [];
  global.Worker = class InstalledWorker {
    constructor(url) {
      assert.equal(String(url), require.resolve('jtcsv/browser/csv-parser.worker.js'));
      this.terminated = false;
      adapters.push(this);
      const workerSelf = { postMessage: value => queueMicrotask(() => {
        if (!this.terminated) this.onmessage?.({ data: value });
      }) };
      this.context = vm.createContext({ self: workerSelf, TextDecoder, performance, SharedArrayBuffer: undefined });
      vm.runInContext(asset, this.context, { timeout: 10000 });
    }
    postMessage(data) {
      this.context.message = data;
      vm.runInContext('self.onmessage({data:message})', this.context, { timeout: 10000 });
      delete this.context.message;
    }
    terminate() { this.terminated = true; }
  };
  const { parseCSVWithWorker } = await import('jtcsv/browser/workers');
  let deadline;
  try {
    const result = await Promise.race([
      parseCSVWithWorker(csv, { delimiter: ',', workerScript: require.resolve('jtcsv/browser/csv-parser.worker.js') }),
      new Promise((_resolve, reject) => { deadline = setTimeout(() => reject(new Error('Installed browser worker host did not settle')), 15000); })
    ]);
    assert.deepEqual(JSON.parse(JSON.stringify(result)), rows);
    assert(adapters.length > 0);
    assert(adapters.every(adapter => adapter.terminated), 'browser helper must terminate its workers');
  } finally {
    clearTimeout(deadline);
    adapters.forEach(adapter => adapter.terminate());
    delete global.Worker;
  }

  assert.match(cli('jtcsv', ['--help']), /jtcsv/i);
  assert.match(cli('jtcsv', ['--version']), new RegExp(require('jtcsv/package.json').version.replace(/\./g, '\\.')));
  assert.equal(browser.version, require('jtcsv/package.json').version);
  fs.writeFileSync('input with spaces.csv', csv);
  cli('jtcsv', ['stream', 'csv-to-json', 'input with spaces.csv', 'output with spaces.json', '--delimiter=,']);
  assert.deepEqual(JSON.parse(fs.readFileSync('output with spaces.json', 'utf8')), rows);

  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const react = require('jtcsv-react');
  let upload;
  let reactImport;
  function Probe() {
    const parsed = react.useCsvParse(csv, { delimiter: ',' });
    assert.equal(parsed.error, null);
    assert.deepEqual(parsed.data, rows);
    upload = react.useCsvUpload({ parseOptions: { delimiter: ',' } });
    reactImport = react.useCsvImport({ requiredColumns: ['id', 'note'], previewRows: 10 });
    assert.equal(reactImport.status, 'idle');
    assert.equal(reactImport.isInspecting, false);
    assert.equal(typeof reactImport.cancel, 'function');
    assert.equal(typeof react.useCsvDownload().downloadCsv, 'function');
    return React.createElement(react.CsvDropZone);
  }
  assert.match(renderToStaticMarkup(React.createElement(Probe)), /jtcsv-react-file-input/);
  global.File = require('node:buffer').File;
  const file = new File([csv], 'uploaded.csv', { type: 'text/csv' });
  assert.deepEqual(await upload.handleFiles([file]), rows);
  const inspectedReact = await reactImport.inspect(file);
  assert.equal(inspectedReact.valid, true);
  assert.deepEqual(inspectedReact.data, rows);
  reactImport.reset();

  const Vue = require('vue');
  const integration = require('jtcsv-vue');
  const { renderToString } = require('vue/server-renderer');
  let instance;
  const app = Vue.createSSRApp({
    setup() {
      instance = integration.useJtcsv();
      assert.deepEqual(instance.csvToJson(csv, { delimiter: ',' }), rows);
      assert.equal(typeof integration.useJtcsvAsync().csvToJson, 'function');
      return () => Vue.h('div', 'installed vue');
    }
  });
  app.use(integration.createJtcsvPlugin());
  assert.match(await renderToString(app), /installed vue/);
  assert.deepEqual(await instance.csvToJsonAsync(csv, { delimiter: ',' }), rows);
  const vueUpload = integration.useCsvUpload({ parseOptions: { delimiter: ',' } });
  assert.deepEqual(await vueUpload.handleFiles([file]), rows);
  assert.equal(vueUpload.isParsing.value, false);
  const importScope = Vue.effectScope();
  const vueImport = importScope.run(() => integration.useCsvImport({ requiredColumns: ['id', 'note'], previewRows: 10 }));
  assert.equal(vueImport.status.value, 'idle');
  const inspectedVue = await vueImport.inspect(file);
  assert.equal(inspectedVue.valid, true);
  assert.deepEqual(inspectedVue.data, rows);
  assert.equal(vueImport.status.value, 'complete');
  vueImport.reset();
  assert.equal(vueImport.report.value, null);
  assert.equal(vueImport.status.value, 'idle');
  importScope.stop();

  const Excel = require('jtcsv-excel');
  const ExcelEngine = require('jtcsv-exceljs');
  assert.equal(Excel.ExcelJS, ExcelEngine);
  assert.equal(typeof ExcelEngine.stream.xlsx.WorkbookWriter, 'function');
  assert.equal(typeof ExcelEngine.stream.xlsx.WorkbookReader, 'function');
  const excelRows = [{ id: 1, note: 'a,b' }, { id: 2, note: 'one\ntwo' }];
  const workbook = await Excel.toExcel(excelRows, null, { returnBuffer: true });
  assert(Buffer.isBuffer(workbook));
  assert.deepEqual(await Excel.fromExcel(workbook), excelRows);
  const streamed = new ExcelEngine.stream.xlsx.WorkbookWriter({ useSharedStrings: true, useStyles: true, zip: { forceZip64: true } });
  streamed.addWorksheet('streamed').addRow(['id', 'value']).commit();
  await streamed.commit();
  const streamedBytes = streamed.stream.read();
  assert(streamedBytes.includes(Buffer.from([0x50, 0x4b, 0x06, 0x06])), 'ZIP64 end record missing');
  const loadedStreamed = new ExcelEngine.Workbook();
  await loadedStreamed.xlsx.load(streamedBytes);
  assert.equal(loadedStreamed.getWorksheet('streamed').getCell('A1').value, 'id');
  const fromCsv = await Excel.csvToExcel(csv, null, { csvOptions: { delimiter: ',' }, excelOptions: { returnBuffer: true } });
  assert.deepEqual(await Excel.fromExcel(fromCsv), rows);
  assert.deepEqual(core.csvToJson(await Excel.excelToCsv(fromCsv, { csvOptions: { delimiter: ',' } }), { delimiter: ',' }), rows);

  assert.equal(typeof require('jtcsv-codemod')['papaparse-to-jtcsv'], 'function');
  const source = "import Papa from 'papaparse';\nconst rows = Papa.parse('id\\n1', { header: true }).data;\n";
  const sourceFile = path.join(__dirname, 'codemod input with spaces.js');
  fs.writeFileSync(sourceFile, source);
  const transformed = cli('jtcsv-codemod', ['papaparse', sourceFile, '--dry', '--print', '--run-in-band']);
  assert.match(transformed, /from 'jtcsv'/);
  assert.match(transformed, /csvToJson\(/);
  assert.doesNotMatch(transformed, /Papa\.parse/);
  assert.equal(fs.readFileSync(sourceFile, 'utf8'), source, 'codemod --dry must not write');
  console.log('[packages] installed CJS: core/subpaths, Node/browser workers, CLI, React/Vue, Excel, codemod passed');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
