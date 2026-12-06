'use strict';

const assert = require('node:assert/strict');
const {test} = require('node:test');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {createHash, randomBytes} = require('node:crypto');
const {Readable, Writable} = require('node:stream');
const {spawnSync} = require('node:child_process');
const {inflateRawSync} = require('node:zlib');

// Test the Node source entry, never an old prebuilt browser bundle.
const ExcelJS = require('../excel.js');
const enginePath = require.resolve('../excel.js');
const date = new Date('2024-06-15T12:30:00.000Z');
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=',
  'base64'
);

async function temporaryDirectory(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'jtcsv excel compatibility '));
  t.after(() => fs.rm(directory, {recursive: true, force: true, maxRetries: 5, retryDelay: 20}));
  return directory;
}

function deadline(promise, label, milliseconds = 5000) {
  let timer;
  return Promise.race([
    promise,
    new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} did not settle within ${milliseconds}ms`)), milliseconds);
    }),
  ]).finally(() => clearTimeout(timer));
}

// Inspect the central directory independently of the engine's ZIP reader.
function zipEntries(buffer) {
  const end = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(end >= 0, 'ZIP end of central directory exists');
  let offset = buffer.readUInt32LE(end + 16);
  if (offset === 0xffffffff) {
    assert.equal(buffer.readUInt32LE(end - 20), 0x07064b50, 'ZIP64 locator');
    const zip64 = Number(buffer.readBigUInt64LE(end - 12));
    assert.equal(buffer.readUInt32LE(zip64), 0x06064b50, 'ZIP64 end record');
    offset = Number(buffer.readBigUInt64LE(zip64 + 48));
  }
  const entries = new Map();
  while (buffer.readUInt32LE(offset) === 0x02014b50) {
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const name = buffer.toString('utf8', offset + 46, offset + 46 + nameLength);
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const localOffset = buffer.readUInt32LE(offset + 42);
    assert.equal(buffer.readUInt32LE(localOffset), 0x04034b50, `local header for ${name}`);
    const dataOffset = localOffset + 30 + buffer.readUInt16LE(localOffset + 26) + buffer.readUInt16LE(localOffset + 28);
    const compressed = buffer.subarray(dataOffset, dataOffset + compressedSize);
    entries.set(name, {method, data: method === 8 ? inflateRawSync(compressed) : compressed});
    offset += 46 + nameLength + extraLength + commentLength;
  }
  assert.ok(entries.size > 0);
  return entries;
}

function noteText(note) {
  return typeof note === 'string' ? note : note.texts.map(part => part.text).join('');
}

function addDataBar(sheet) {
  sheet.addConditionalFormatting({
    ref: 'B2:B3',
    rules: [{
      type: 'dataBar',
      gradient: false,
      cfvo: [{type: 'min'}, {type: 'max'}],
      color: {argb: 'FF336699'},
    }],
  });
}

async function richWorkbook(Engine, imageFilename) {
  const workbook = new Engine.Workbook();
  workbook.creator = 'JTCSV compatibility';
  workbook.created = new Date('2024-01-01T00:00:00.000Z');
  const sheet = workbook.addWorksheet('Data with spaces');
  sheet.addRow(['name', 'amount', 'date', 'formula', 'link']);
  sheet.addRow(['shared text', 12.5, date, {formula: 'B2*2', result: 25}, {
    text: 'Example', hyperlink: 'https://example.test/a?x=1&y=2', tooltip: 'Open example',
  }]);
  sheet.addRow(['shared text', -3]);
  sheet.getCell('A1').font = {name: 'Arial', bold: true, color: {argb: 'FF123456'}};
  sheet.getCell('B2').numFmt = '#,##0.00';
  sheet.getCell('B2').fill = {type: 'pattern', pattern: 'solid', fgColor: {argb: 'FFFFDD00'}};
  sheet.getCell('B2').border = {bottom: {style: 'thin', color: {argb: 'FF000000'}}};
  sheet.getCell('C2').numFmt = 'yyyy-mm-dd hh:mm:ss';
  sheet.getCell('A2').note = 'Round-trip comment';
  sheet.getCell('F1').value = 'Merged heading';
  sheet.mergeCells('F1:G1');
  sheet.views = [{state: 'frozen', ySplit: 1}];
  sheet.getCell('B2').name = 'Amount';
  addDataBar(sheet);
  await sheet.protect('correct horse', {spinCount: 20, selectLockedCells: false});
  const second = workbook.addWorksheet('Second sheet');
  second.addRow(['second', true, {error: '#N/A'}]);
  const images = [
    {buffer: png, extension: 'png'},
    {base64: `data:image/png;base64,${png.toString('base64')}`, extension: 'png'},
  ];
  if (imageFilename) images.push({filename: imageFilename, extension: 'png'});
  images.forEach((image, index) => {
    const id = workbook.addImage(image);
    sheet.addImage(id, {tl: {col: index, row: 4}, ext: {width: 12, height: 12}});
  });
  return workbook;
}

function assertRichWorkbook(workbook, imageCount) {
  assert.equal(workbook.creator, 'JTCSV compatibility');
  assert.deepEqual(workbook.worksheets.map(sheet => sheet.name), ['Data with spaces', 'Second sheet']);
  const sheet = workbook.getWorksheet('Data with spaces');
  assert.equal(sheet.getCell('A2').value, 'shared text');
  assert.equal(sheet.getCell('A3').value, 'shared text');
  assert.equal(sheet.getCell('A1').font.bold, true);
  assert.equal(sheet.getCell('A1').font.color.argb, 'FF123456');
  assert.equal(sheet.getCell('B2').numFmt, '#,##0.00');
  assert.equal(sheet.getCell('B2').fill.fgColor.argb, 'FFFFDD00');
  assert.equal(sheet.getCell('B2').border.bottom.style, 'thin');
  assert.equal(sheet.getCell('C2').value.toISOString(), date.toISOString());
  assert.equal(sheet.getCell('D2').formula, 'B2*2');
  assert.equal(sheet.getCell('D2').result, 25);
  assert.equal(sheet.getCell('E2').hyperlink, 'https://example.test/a?x=1&y=2');
  assert.equal(noteText(sheet.getCell('A2').note), 'Round-trip comment');
  assert.equal(sheet.getCell('G1').master.address, 'F1');
  assert.equal(sheet.views[0].ySplit, 1);
  assert.deepEqual(workbook.definedNames.getRanges('Amount').ranges, ["'Data with spaces'!$B$2"]);
  assert.equal(sheet.conditionalFormattings[0].rules[0].type, 'dataBar');
  assert.equal(sheet.conditionalFormattings[0].rules[0].gradient, false);
  assert.equal(sheet.sheetProtection.algorithmName, 'SHA-512');
  assert.equal(sheet.sheetProtection.spinCount, 20);
  assert.equal(sheet.getImages().length, imageCount);
  for (let index = 0; index < imageCount; index += 1) {
    assert.deepEqual(workbook.getImage(index).buffer, png);
  }
  assert.equal(workbook.getWorksheet('Second sheet').getCell('B1').value, true);
  assert.deepEqual(workbook.getWorksheet('Second sheet').getCell('C1').value, {error: '#N/A'});
}

test('public Node engine exports retain workbook, CSV and raw streaming APIs', () => {
  assert.equal(typeof ExcelJS.Workbook, 'function');
  assert.equal(typeof ExcelJS.stream.xlsx.WorkbookWriter, 'function');
  assert.equal(typeof ExcelJS.stream.xlsx.WorkbookReader, 'function');
  assert.equal(typeof new ExcelJS.Workbook().csv.read, 'function');
  assert.equal(ExcelJS.ValueType.Date, 4);
  assert.equal(require('../'), ExcelJS);
});

test('normal XLSX buffer and spaced filename round trips preserve rich workbook features', {timeout: 15000}, async t => {
  const directory = await temporaryDirectory(t);
  const imageFilename = path.join(directory, 'source image with spaces.png');
  await fs.writeFile(imageFilename, png);
  const original = await richWorkbook(ExcelJS, imageFilename);
  const buffer = await original.xlsx.writeBuffer();
  assert.ok(Buffer.isBuffer(buffer));
  const loaded = new ExcelJS.Workbook();
  await loaded.xlsx.load(buffer);
  assertRichWorkbook(loaded, 3);
  const filename = path.join(directory, 'normal workbook with spaces.xlsx');
  await original.xlsx.writeFile(filename);
  const fromFile = new ExcelJS.Workbook();
  await fromFile.xlsx.readFile(filename);
  assertRichWorkbook(fromFile, 3);
  const xml = zipEntries(buffer).get('xl/worksheets/sheet1.xml').data.toString();
  assert.match(xml, /x14:cfRule[^>]*id="\{[0-9A-F]{8}-[0-9A-F]{4}-4[0-9A-F]{3}-[89AB][0-9A-F]{3}-[0-9A-F]{12}\}"/i);
});

test('sheet protection uses compatible SHA-512 salt and spin hashing', async () => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Protected');
  await sheet.protect('password', {spinCount: 7});
  const protection = sheet.sheetProtection;
  assert.equal(Buffer.from(protection.saltValue, 'base64').length, 16);
  let hash = createHash('sha512').update(Buffer.from(protection.saltValue, 'base64'))
    .update(Buffer.from('password', 'utf16le')).digest();
  for (let index = 0; index < 7; index += 1) {
    const counter = Buffer.alloc(4);
    counter.writeUInt32LE(index);
    hash = createHash('sha512').update(hash).update(counter).digest();
  }
  assert.equal(protection.hashValue, hash.toString('base64'));
  sheet.unprotect();
  assert.equal(sheet.sheetProtection, null);
});

async function streamingWorkbook(options, imageFilename) {
  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({useSharedStrings: true, useStyles: true, ...options});
  const sheet = workbook.addWorksheet('Stream data');
  sheet.addRow(['name', 'amount', 'date', 'formula', 'link']).commit();
  const row = sheet.addRow(['repeated', 12.5, date, {formula: 'B2*2', result: 25}, {
    text: 'Example', hyperlink: 'https://example.test/stream',
  }]);
  row.getCell(1).note = 'Streaming comment';
  row.getCell(1).font = {bold: true, color: {argb: 'FF123456'}};
  row.getCell(2).numFmt = '0.00';
  row.getCell(3).numFmt = 'yyyy-mm-dd hh:mm:ss';
  workbook.definedNames.add("'Stream data'!$B$2", 'StreamAmount');
  addDataBar(sheet);
  await sheet.protect('stream password', {spinCount: 5});
  const fileImage = workbook.addImage({filename: imageFilename, extension: 'png'});
  sheet.addBackgroundImage(fileImage);
  row.commit();
  sheet.addRow(['repeated', -3]).commit();
  sheet.commit();
  const second = workbook.addWorksheet('Stream second');
  const base64Image = workbook.addImage({base64: `data:image/png;base64,${png.toString('base64')}`, extension: 'png'});
  second.addBackgroundImage(base64Image);
  workbook.addImage({buffer: png, extension: 'png'});
  second.addRow(['repeated', 'second value']).commit();
  // Leave the second worksheet uncommitted to exercise workbook-level commit.
  await deadline(workbook.commit(), 'stream workbook commit');
  return workbook;
}

function assertStreamingWorkbook(workbook) {
  assert.deepEqual(workbook.worksheets.map(sheet => sheet.name), ['Stream data', 'Stream second']);
  const sheet = workbook.getWorksheet('Stream data');
  assert.equal(sheet.getCell('A2').value, 'repeated');
  assert.equal(sheet.getCell('A3').value, 'repeated');
  assert.equal(sheet.getCell('A2').font.bold, true);
  assert.equal(sheet.getCell('B2').numFmt, '0.00');
  assert.equal(sheet.getCell('C2').value.toISOString(), date.toISOString());
  assert.equal(sheet.getCell('D2').result, 25);
  assert.equal(sheet.getCell('E2').hyperlink, 'https://example.test/stream');
  assert.equal(noteText(sheet.getCell('A2').note), 'Streaming comment');
  assert.equal(sheet.sheetProtection.algorithmName, 'SHA-512');
  assert.deepEqual(workbook.definedNames.getRanges('StreamAmount').ranges, ["'Stream data'!$B$2"]);
  assert.equal(sheet.conditionalFormattings[0].rules[0].type, 'dataBar');
  assert.notEqual(sheet.getBackgroundImageId(), undefined);
  assert.notEqual(workbook.getWorksheet('Stream second').getBackgroundImageId(), undefined);
  assert.equal(workbook.media.length, 3);
  workbook.media.forEach(image => assert.deepEqual(image.buffer, png));
}

for (const destination of ['buffer', 'filename', 'stream']) {
  test(`streaming writer ${destination} preserves sheets, strings, styles, comments and all image sources`, {timeout: 15000}, async t => {
    const directory = await temporaryDirectory(t);
    const imageFilename = path.join(directory, 'stream image with spaces.png');
    const filename = path.join(directory, 'stream workbook with spaces.xlsx');
    await fs.writeFile(imageFilename, png);
    const chunks = [];
    const output = new Writable({write(chunk, encoding, callback) { chunks.push(Buffer.from(chunk)); callback(); }});
    const options = destination === 'filename' ? {filename} : destination === 'stream' ? {stream: output} : {};
    const writer = await streamingWorkbook(options, imageFilename);
    const buffer = destination === 'filename' ? await fs.readFile(filename)
      : destination === 'stream' ? Buffer.concat(chunks) : writer.stream.read();
    const entries = zipEntries(buffer);
    assert.ok(entries.has('xl/sharedStrings.xml'));
    assert.ok(entries.has('xl/styles.xml'));
    assert.ok(entries.has('xl/comments1.xml'));
    assert.ok(entries.has('xl/media/image0.png'));
    const loaded = new ExcelJS.Workbook();
    await loaded.xlsx.load(buffer);
    assertStreamingWorkbook(loaded);
  });
}

test('streaming reader consumes normal and streaming writer files through filenames and Readables', {timeout: 15000}, async t => {
  const directory = await temporaryDirectory(t);
  const imageFilename = path.join(directory, 'reader image.png');
  const filename = path.join(directory, 'reader workbook with spaces.xlsx');
  await fs.writeFile(imageFilename, png);
  await streamingWorkbook({filename}, imageFilename);
  const normal = await richWorkbook(ExcelJS);
  const cases = [
    {input: filename, names: ['Stream data', 'Stream second'], first: 'repeated', numFmt: '0.00'},
    {input: Readable.from([await normal.xlsx.writeBuffer()]), names: ['Data with spaces', 'Second sheet'], first: 'shared text', numFmt: '#,##0.00'},
  ];
  for (const item of cases) {
    const reader = new ExcelJS.stream.xlsx.WorkbookReader(item.input, {
      sharedStrings: 'cache', styles: 'cache', hyperlinks: 'cache', worksheets: 'emit',
    });
    const sheets = [];
    for await (const worksheet of reader) {
      const rows = [];
      for await (const row of worksheet) rows.push(row);
      sheets.push({name: worksheet.name, rows});
    }
    assert.deepEqual(sheets.map(sheet => sheet.name), item.names);
    const row = sheets[0].rows.find(value => value.number === 2);
    assert.equal(row.getCell(1).value, item.first);
    assert.equal(row.getCell(2).value, 12.5);
    assert.equal(row.getCell(2).numFmt, item.numFmt);
    assert.equal(row.getCell(3).value.toISOString(), date.toISOString());
    assert.equal(row.getCell(4).result, 25);
  }
});

test('default streaming writer and event-based reader retain inline strings without optional styles', {timeout: 10000}, async () => {
  const writer = new ExcelJS.stream.xlsx.WorkbookWriter();
  writer.addWorksheet('Inline strings').addRow(['inline', 42]).commit();
  await deadline(writer.commit(), 'default streaming commit');
  const buffer = writer.stream.read();
  assert.equal(zipEntries(buffer).has('xl/sharedStrings.xml'), false);
  const reader = new ExcelJS.stream.xlsx.WorkbookReader(Readable.from([buffer]));
  const values = [];
  const names = [];
  reader.on('worksheet', sheet => {
    names.push(sheet.name);
    sheet.on('row', row => values.push(row.values.slice(1)));
  });
  const finished = new Promise((resolve, reject) => {
    reader.once('finished', resolve);
    reader.once('error', reject);
  });
  await deadline(Promise.all([reader.read(), finished]), 'event-based workbook read');
  assert.deepEqual(names, ['Inline strings']);
  assert.deepEqual(values, [['inline', 42]]);
});

test('streaming writer respects slow Writable backpressure and waits for final flush', {timeout: 15000}, async () => {
  const chunks = [];
  let backpressure = 0;
  let writes = 0;
  let finalized = false;
  const output = new Writable({
    highWaterMark: 32,
    write(chunk, encoding, callback) {
      chunks.push(Buffer.from(chunk));
      writes += 1;
      setTimeout(callback, 1);
    },
    final(callback) { setTimeout(() => { finalized = true; callback(); }, 20); },
  });
  const originalWrite = output.write;
  output.write = function(...args) {
    const result = originalWrite.apply(this, args);
    if (!result) backpressure += 1;
    return result;
  };
  const writer = new ExcelJS.stream.xlsx.WorkbookWriter({stream: output});
  const sheet = writer.addWorksheet('Slow destination');
  const values = Array.from({length: 180}, () => randomBytes(256).toString('hex'));
  values.forEach((value, index) => sheet.addRow([index, value]).commit());
  await deadline(writer.commit(), 'slow destination commit', 10000);
  assert.equal(finalized, true);
  assert.ok(writes > 5);
  assert.ok(backpressure > 0, 'the destination actually applied backpressure');
  const loaded = new ExcelJS.Workbook();
  await loaded.xlsx.load(Buffer.concat(chunks));
  assert.equal(loaded.worksheets[0].rowCount, values.length);
  assert.equal(loaded.worksheets[0].getCell(`B${values.length}`).value, values[values.length - 1]);
});

test('live streaming rows remain writable after the archive begins consuming a worksheet', {timeout: 15000}, async () => {
  const writer = new ExcelJS.stream.xlsx.WorkbookWriter({useSharedStrings: true});
  const first = writer.addWorksheet('Live first');
  const second = writer.addWorksheet('Live second');
  // Let the archive attach while the worksheet's opening XML is already buffered.
  await new Promise(resolve => setImmediate(resolve));
  for (let index = 0; index < 220; index += 1) {
    first.addRow([index, `first-${index}-${'payload'.repeat(100)}`]).commit();
    second.addRow([index, `second-${index}`]).commit();
    if (index % 20 === 0) await new Promise(resolve => setImmediate(resolve));
  }
  first.commit();
  second.commit();
  await deadline(writer.commit(), 'live row streaming commit');
  const loaded = new ExcelJS.Workbook();
  await loaded.xlsx.load(writer.stream.read());
  assert.equal(loaded.worksheets[0].rowCount, 220);
  assert.equal(loaded.worksheets[1].rowCount, 220);
  assert.equal(loaded.worksheets[0].getCell('A220').value, 219);
  assert.equal(loaded.worksheets[1].getCell('B220').value, 'second-219');
});

test('forceZip64 emits ZIP64 records even for a small streaming workbook and remains loadable', async () => {
  const writer = new ExcelJS.stream.xlsx.WorkbookWriter({zip: {forceZip64: true}});
  writer.addWorksheet('ZIP64').addRow(['small ZIP64 archive']).commit();
  await deadline(writer.commit(), 'ZIP64 commit');
  const buffer = writer.stream.read();
  assert.ok(buffer.includes(Buffer.from([0x50, 0x4b, 0x06, 0x06])), 'ZIP64 end record');
  assert.ok(buffer.includes(Buffer.from([0x50, 0x4b, 0x06, 0x07])), 'ZIP64 locator');
  assert.ok(zipEntries(buffer).has('xl/workbook.xml'));
  const loaded = new ExcelJS.Workbook();
  await loaded.xlsx.load(buffer);
  assert.equal(loaded.worksheets[0].getCell('A1').value, 'small ZIP64 archive');
});

test('common zlib levels zero and nine retain STORED and DEFLATE ZIP methods', async () => {
  const sizes = [];
  for (const level of [0, 9]) {
    const writer = new ExcelJS.stream.xlsx.WorkbookWriter({zip: {zlib: {level}}});
    const sheet = writer.addWorksheet('Compression');
    for (let index = 0; index < 50; index += 1) sheet.addRow(['compressible '.repeat(60)]).commit();
    await deadline(writer.commit(), `level ${level} commit`);
    const buffer = writer.stream.read();
    const entry = zipEntries(buffer).get('xl/worksheets/sheet1.xml');
    assert.equal(entry.method, level === 0 ? 0 : 8);
    const loaded = new ExcelJS.Workbook();
    await loaded.xlsx.load(buffer);
    assert.equal(loaded.worksheets[0].rowCount, 50);
    sizes.push(buffer.length);
  }
  assert.ok(sizes[1] < sizes[0] / 2, 'level nine actually compresses the workbook');
});

// Isolate error regressions: a hung archive, unhandled event, or open handle cannot hang the suite.
function failureProbe(directory, body, beforeEngine = '') {
  const source = `
    const assert = require('node:assert/strict');
    const {Writable} = require('node:stream');
    const path = require('node:path');
    ${beforeEngine}
    const ExcelJS = require(${JSON.stringify(enginePath)});
    const directory = ${JSON.stringify(directory)};
    const deadline = ${deadline.toString()};
    (async () => { ${body} })().catch(error => { console.error(error); process.exitCode = 1; });
  `;
  const result = spawnSync(process.execPath, ['-e', source], {encoding: 'utf8', timeout: 10000, windowsHide: true});
  assert.ifError(result.error);
  assert.equal(result.signal, null, result.stderr);
  assert.equal(result.status, 0, `child stdout: ${result.stdout}\nchild stderr: ${result.stderr}`);
}

test('extended conditional formatting obtains UUIDs from built-in crypto', {timeout: 12000}, () => {
  failureProbe('', `
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('UUID');
    sheet.addRow([1]);
    sheet.addConditionalFormatting({ref: 'A1', rules: [{
      type: 'dataBar', gradient: false,
      cfvo: [{type: 'min'}, {type: 'max'}], color: {argb: 'FF336699'}
    }]});
    await deadline(workbook.xlsx.writeBuffer(), 'conditional formatting UUID');
    assert.ok(uuidCalls > 0, 'conditional formatting must invoke crypto.randomUUID');
  `, `
    const crypto = require('node:crypto');
    const originalUUID = crypto.randomUUID;
    let uuidCalls = 0;
    crypto.randomUUID = (...args) => { uuidCalls += 1; return originalUUID(...args); };
  `);
});

const failures = {
  'destination write callback fails': `
    const expected = Object.assign(new Error('destination full'), {code: 'ENOSPC'});
    const stream = new Writable({write(chunk, encoding, callback) { callback(expected); }});
    const writer = new ExcelJS.stream.xlsx.WorkbookWriter({stream});
    writer.addWorksheet('Error').addRow(['row']).commit();
    await assert.rejects(deadline(writer.commit(), 'failed destination', 2500), error => error === expected);
  `,
  'destination fails before commit begins': `
    const expected = Object.assign(new Error('early destination failure'), {code: 'EIO'});
    const stream = new Writable({write(chunk, encoding, callback) { callback(); }});
    const writer = new ExcelJS.stream.xlsx.WorkbookWriter({stream});
    writer.addWorksheet('Error').addRow(['row']).commit();
    stream.destroy(expected);
    await new Promise(resolve => setImmediate(resolve));
    await assert.rejects(deadline(writer.commit(), 'early destination', 2500), error => error === expected);
  `,
  'destination filename parent does not exist': `
    const writer = new ExcelJS.stream.xlsx.WorkbookWriter({filename: path.join(directory, 'missing parent', 'output with spaces.xlsx')});
    writer.addWorksheet('Error').addRow(['row']).commit();
    await new Promise(resolve => setImmediate(resolve));
    await assert.rejects(deadline(writer.commit(), 'missing output directory', 2500), {code: 'ENOENT'});
  `,
  'source media filename does not exist': `
    const writer = new ExcelJS.stream.xlsx.WorkbookWriter();
    const sheet = writer.addWorksheet('Error');
    const id = writer.addImage({filename: path.join(directory, 'missing image with spaces.png'), extension: 'png'});
    sheet.addBackgroundImage(id);
    sheet.addRow(['row']).commit();
    await assert.rejects(deadline(writer.commit(), 'missing image source', 2500), {code: 'ENOENT'});
  `,
  'destination closes without finishing': `
    const stream = new Writable({write(chunk, encoding, callback) { callback(); }});
    const writer = new ExcelJS.stream.xlsx.WorkbookWriter({stream});
    writer.addWorksheet('Error').addRow(['row']).commit();
    stream.destroy();
    await new Promise(resolve => setImmediate(resolve));
    await assert.rejects(deadline(writer.commit(), 'premature output close', 2500), /closed|premature|destroyed/i);
  `,
};

for (const [name, body] of Object.entries(failures)) {
  test(`streaming commit rejects within a deadline when ${name}`, {timeout: 12000}, async t => {
    failureProbe(await temporaryDirectory(t), body);
  });
}

test('CSV read/write APIs preserve custom delimiters, dates, quoting and mapping', {timeout: 10000}, async t => {
  const directory = await temporaryDirectory(t);
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('CSV data');
  sheet.addRow(['name', 'when', 'amount', 'text']);
  sheet.addRow(['a;b', date, 12.5, 'He said "hello"\nsecond line']);
  const options = {sheetName: 'CSV data', dateFormat: 'YYYY-MM-DD', dateUTC: true,
    formatterOptions: {delimiter: ';', rowDelimiter: '\r\n'}};
  const buffer = await workbook.csv.writeBuffer(options);
  assert.equal(buffer.toString(), 'name;when;amount;text\r\n"a;b";2024-06-15;12.5;"He said ""hello""\nsecond line"');
  const filename = path.join(directory, 'CSV file with spaces.csv');
  await workbook.csv.writeFile(filename, options);
  assert.deepEqual(await fs.readFile(filename), buffer);
  const loaded = new ExcelJS.Workbook();
  const readOptions = {sheetName: 'Parsed CSV', dateFormats: ['YYYY-MM-DD'], parserOptions: {delimiter: ';'}};
  const parsed = await loaded.csv.read(Readable.from([buffer]), readOptions);
  assert.equal(parsed.getCell('A2').value, 'a;b');
  assert.equal(parsed.getCell('B2').value.getTime(), new Date(2024, 5, 15).getTime());
  assert.equal(parsed.getCell('C2').value, 12.5);
  assert.equal(parsed.getCell('D2').value, 'He said "hello"\nsecond line');
  const fromFile = await new ExcelJS.Workbook().csv.readFile(filename, readOptions);
  assert.equal(fromFile.getCell('D2').value, parsed.getCell('D2').value);
  const mapped = await new ExcelJS.Workbook().csv.read(Readable.from(['001;true\n']), {
    parserOptions: {delimiter: ';'}, map: (value, index) => index === 0 ? value : value === 'true',
  });
  assert.equal(mapped.getCell('A1').value, '001');
  assert.equal(mapped.getCell('B1').value, true);
});

test('public jtcsv-excel consumer retains the same raw engine and conversion APIs', {timeout: 15000}, async t => {
  const consumer = require('../../jtcsv-excel');
  assert.equal(consumer.ExcelJS, ExcelJS, 'the consumer must use the backported engine, not official exceljs');
  const directory = await temporaryDirectory(t);
  const records = [{name: 'quoted, "value"', amount: 12.5, when: date}];
  const buffer = await consumer.toExcel(records, null, {sheetName: 'Consumer'});
  assert.deepEqual(await consumer.fromExcel(buffer), records);
  const filename = path.join(directory, 'consumer workbook with spaces.xlsx');
  assert.equal(await consumer.toExcel(records, filename), filename);
  assert.deepEqual(await consumer.fromExcel(filename), records);
  const metadata = await consumer.getExcelMetadata(buffer);
  assert.equal(metadata.worksheets[0].name, 'Consumer');
  const csvBuffer = await consumer.csvToExcel('name,amount\r\n"a,b",12.5', null, {
    csvOptions: {delimiter: ',', parseNumbers: true},
  });
  assert.deepEqual(await consumer.fromExcel(csvBuffer), [{name: 'a,b', amount: 12.5}]);
  assert.equal(await consumer.excelToCsv(csvBuffer, {csvOptions: {delimiter: ','}}), 'name,amount\r\n"a,b",12.5');
  const multiple = await consumer.createMultiSheetExcel({First: [{name: 'first'}], Second: [{name: 'second'}]}, null);
  const sheets = await consumer.readMultipleSheets(multiple);
  assert.deepEqual(Object.keys(sheets), ['First', 'Second']);
  assert.equal(sheets.First.rowCount, 2);
  assert.equal(sheets.Second.rowCount, 2);
  const template = await consumer.createTemplate(['name', 'amount']);
  const loaded = new ExcelJS.Workbook();
  await loaded.xlsx.load(template);
  assert.equal(loaded.worksheets[0].getCell('A1').font.bold, true);
  const formatted = await consumer.exportWithFormatting(records, {
    numberFormat: '0.000',
    rules: {amount: [{condition: value => value > 10, style: {font: {bold: true}}}]},
    addFilters: true,
  }, null);
  const formattedWorkbook = new ExcelJS.Workbook();
  await formattedWorkbook.xlsx.load(formatted);
  assert.equal(formattedWorkbook.worksheets[0].getCell('B2').numFmt, '0.000');
  assert.equal(formattedWorkbook.worksheets[0].getCell('B2').font.bold, true);
  const plugin = consumer.createJtcsvPlugin();
  assert.equal(plugin.name, 'jtcsv-excel');
  assert.deepEqual(await plugin.hooks['before:parse'](buffer, {options: {format: 'excel'}}), records);
});

let baseline;
try {
  if (process.env.JTCSV_EXCELJS_BASELINE) baseline = require(process.env.JTCSV_EXCELJS_BASELINE);
  else if (require('exceljs/package.json').version === '4.4.0') baseline = require('exceljs/excel.js');
} catch (error) {
  if (error.code !== 'MODULE_NOT_FOUND' && error.code !== 'ERR_PACKAGE_PATH_NOT_EXPORTED') throw error;
}

test('optional original ExcelJS 4.4.0 source baseline cross-loads rich workbooks both ways', {
  skip: !baseline && 'original exceljs 4.4.0 is not installed as a development baseline',
  timeout: 15000,
}, async () => {
  const original = await richWorkbook(baseline);
  const backport = new ExcelJS.Workbook();
  await backport.xlsx.load(await original.xlsx.writeBuffer());
  assertRichWorkbook(backport, 2);
  const source = await richWorkbook(ExcelJS);
  const official = new baseline.Workbook();
  await official.xlsx.load(await source.xlsx.writeBuffer());
  assertRichWorkbook(official, 2);
});
