'use strict';

const assert = require('node:assert/strict');
const {test} = require('node:test');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {Readable, PassThrough} = require('node:stream');
const JSZip = require('jszip');
const tmp = require('tmp');
const unzip = require('unzipper');
const ExcelJS = require('../excel.js');

const readerPath = require.resolve('../lib/stream/xlsx/workbook-reader');
const sheet1 = 'xl/worksheets/sheet1.xml';
const sheet2 = 'xl/worksheets/sheet2.xml';
const metadata = ['xl/_rels/workbook.xml.rels', 'xl/workbook.xml', 'xl/sharedStrings.xml'];
const date = new Date('2024-01-02T00:00:00.000Z');

function deadline(promise, label, milliseconds = 3000) {
  let timer;
  return Promise.race([
    promise,
    new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} did not settle`)), milliseconds);
    }),
  ]).finally(() => clearTimeout(timer));
}

async function workbookBytes(order, {omit = [], replace = {}, compression = 'STORE'} = {}) {
  const workbook = new ExcelJS.Workbook();
  for (const name of ['First', 'Second']) {
    const sheet = workbook.addWorksheet(name);
    sheet.addRow([name, date]);
    sheet.getCell('B1').numFmt = 'mm-dd-yy';
  }
  const original = await JSZip.loadAsync(await workbook.xlsx.writeBuffer());
  const zip = new JSZip();
  const names = [...new Set([...order, ...Object.keys(original.files)])];
  for (const name of names) {
    const entry = original.file(name);
    if (entry && !omit.includes(name)) {
      zip.file(name, replace[name] === undefined ? await entry.async('nodebuffer') : replace[name], {
        createFolders: false,
      });
    }
  }
  return zip.generateAsync({type: 'nodebuffer', compression});
}

async function consume(reader) {
  const sheets = [];
  for await (const sheet of reader) {
    const rows = [];
    for await (const row of sheet) rows.push(row.values.slice(1));
    sheets.push({name: sheet.name, rows});
  }
  return sheets;
}

// Observe real temporary files and handles, not synthetic cleanup callbacks.
function observeResources(t) {
  const observed = {files: [], reads: [], writes: [], zips: [], entries: [], cleanupWhileOpen: []};
  const file = tmp.file;
  const read = fs.createReadStream;
  const write = fs.createWriteStream;
  const parse = unzip.Parse;
  tmp.file = function(options, callback) {
    return file.call(this, options, (error, filename, fd, cleanup) => {
      if (error) return callback(error);
      const item = {path: filename, fd, cleanups: 0, detached: options.detachDescriptor};
      observed.files.push(item);
      return callback(null, filename, fd, next => {
        item.cleanups++;
        for (const stream of [...observed.reads, ...observed.writes]) {
          if (stream.path === filename && !stream.closed) observed.cleanupWhileOpen.push(filename);
        }
        cleanup(next);
      });
    });
  };
  fs.createReadStream = function(...args) {
    const stream = read.apply(this, args);
    observed.reads.push(stream);
    return stream;
  };
  fs.createWriteStream = function(...args) {
    const stream = write.apply(this, args);
    observed.writes.push(stream);
    return stream;
  };
  unzip.Parse = function(...args) {
    const zip = parse.apply(this, args);
    const push = zip.push;
    zip.push = function(entry, ...rest) {
      if (entry) observed.entries.push(entry);
      return push.call(this, entry, ...rest);
    };
    observed.zips.push(zip);
    return zip;
  };
  t.after(async () => {
    tmp.file = file;
    fs.createReadStream = read;
    fs.createWriteStream = write;
    unzip.Parse = parse;
    for (const stream of [...observed.reads, ...observed.writes, ...observed.entries, ...observed.zips]) {
      stream.destroy();
    }
    await Promise.all(observed.files.map(item => fsp.rm(item.path, {force: true})));
  });
  return observed;
}

async function assertReleased(observed, fileCount) {
  assert.equal(observed.files.length, fileCount);
  assert.equal(new Set(observed.files.map(item => item.path)).size, fileCount);
  assert.deepEqual(observed.cleanupWhileOpen, [], 'Windows cleanup must follow close, not finish');
  for (const item of observed.files) {
    assert.equal(item.cleanups, 1, `cleanup called exactly once: ${item.path}`);
    assert.equal(item.detached, true, 'tmp must not retain ownership of an autoClosed descriptor');
    await assert.rejects(fsp.stat(item.path), {code: 'ENOENT'});
  }
  for (const stream of [...observed.reads, ...observed.writes, ...observed.entries, ...observed.zips]) {
    assert.equal(stream.destroyed, true, 'all source, ZIP, entry and temp streams destroyed');
    assert.equal(stream.closed, true, 'all observed handles closed before completion');
  }
  for (const zip of observed.zips) assert.equal(zip.readableLength, 0, 'unread ZIP entry queue released');
}

test('a deferred worksheet cannot be overtaken after metadata becomes available', {timeout: 10000}, async t => {
  const bytes = await workbookBytes([sheet1, ...metadata, 'xl/styles.xml', sheet2]);
  const loaded = new ExcelJS.Workbook();
  await loaded.xlsx.load(bytes);
  assert.deepEqual(loaded.worksheets.map(sheet => sheet.name), ['First', 'Second']);
  const observed = observeResources(t);
  const input = Readable.from([bytes]);
  const sheets = await deadline(consume(new ExcelJS.stream.xlsx.WorkbookReader(input, {styles: 'cache'})), 'ordered read');
  assert.deepEqual(sheets.map(sheet => sheet.name), ['First', 'Second']);
  assert.deepEqual(sheets.map(sheet => sheet.rows[0][0]), ['First', 'Second']);
  assert.equal(input.closed, true);
  await assertReleased(observed, 2);
});

test('cached styles arriving after the worksheet decode dates before emitting rows', {timeout: 10000}, async t => {
  const bytes = await workbookBytes([...metadata, sheet1, 'xl/styles.xml', sheet2]);
  const observed = observeResources(t);
  const sheets = await deadline(consume(new ExcelJS.stream.xlsx.WorkbookReader(Readable.from([bytes]), {
    styles: 'cache',
  })), 'late styles');
  assert.deepEqual(sheets.map(sheet => sheet.rows[0][1].toISOString()), [date.toISOString(), date.toISOString()]);
  await assertReleased(observed, 2);
});

test('an absent styles file uses initialized default styles after deferral', {timeout: 10000}, async t => {
  const bytes = await workbookBytes([...metadata, sheet1, sheet2], {omit: ['xl/styles.xml']});
  const observed = observeResources(t);
  const sheets = await deadline(consume(new ExcelJS.stream.xlsx.WorkbookReader(Readable.from([bytes]), {
    styles: 'cache',
  })), 'absent styles');
  assert.deepEqual(sheets.map(sheet => sheet.name), ['First', 'Second']);
  assert.equal(typeof sheets[0].rows[0][1], 'number');
  await assertReleased(observed, 2);
});

test('outer iterator return closes active reads and removes both deferred worksheet paths', {timeout: 10000}, async t => {
  const bytes = await workbookBytes([sheet1, sheet2, ...metadata]);
  const observed = observeResources(t);
  const input = Readable.from([bytes]);
  const iterator = new ExcelJS.stream.xlsx.WorkbookReader(input)[Symbol.asyncIterator]();
  const first = await deadline(iterator.next(), 'first deferred worksheet');
  assert.equal(first.value.name, 'First');
  assert.equal(observed.files.length, 2);
  assert.equal(observed.reads.length, 1, 'second deferred worksheet has never been opened');
  await deadline(iterator.return(), 'deferred iterator return');
  assert.equal(input.closed, true);
  await assertReleased(observed, 2);
});

test('direct-sheet iterator return releases a live unended network input and ZIP queues', {timeout: 10000}, async t => {
  const bytes = await workbookBytes([...metadata, sheet1, sheet2]);
  const observed = observeResources(t);
  const input = new PassThrough();
  const iterator = new ExcelJS.stream.xlsx.WorkbookReader(input)[Symbol.asyncIterator]();
  const next = iterator.next();
  input.write(bytes.subarray(0, bytes.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]))));
  assert.equal((await deadline(next, 'direct worksheet')).value.name, 'First');
  await deadline(iterator.return(), 'direct iterator return');
  assert.equal(input.destroyed, true);
  assert.equal(input.closed, true);
  assert.equal(input.readableFlowing, false);
  await assertReleased(observed, 0);
});

test('network input errors reject the iterator with the identical Error', {timeout: 10000}, async t => {
  const observed = observeResources(t);
  const expected = Object.assign(new Error('network connection reset'), {code: 'ECONNRESET'});
  const input = new Readable({read() { this.destroy(expected); }});
  await assert.rejects(deadline(consume(new ExcelJS.stream.xlsx.WorkbookReader(input)), 'network error'), error => error === expected);
  assert.equal(input.closed, true);
  await assertReleased(observed, 0);
});

test('event reader forwards the identical input error after cleanup', {timeout: 10000}, async t => {
  const observed = observeResources(t);
  const expected = new Error('network read failed');
  const input = new Readable({read() { this.destroy(expected); }});
  const reader = new ExcelJS.stream.xlsx.WorkbookReader(input);
  const errors = [];
  reader.on('error', error => errors.push(error));
  await deadline(reader.read(), 'event input error');
  assert.deepEqual(errors, [expected]);
  assert.equal(errors[0], expected);
  assert.equal(input.closed, true);
  await assertReleased(observed, 0);
});

test('a missing filename is caught in a child without an unhandled error event', {timeout: 10000}, () => {
  const filename = path.join(os.tmpdir(), `jtcsv-reader-missing-${process.pid}-${Date.now()}.xlsx`);
  const result = spawnSync(process.execPath, ['-e', `
    const assert = require('node:assert/strict');
    const Reader = require(${JSON.stringify(readerPath)});
    (async () => {
      const reader = new Reader(${JSON.stringify(filename)});
      let actual;
      await assert.rejects((async () => { for await (const sheet of reader) {} })(), error => {
        actual = error;
        return error.code === 'ENOENT' && error.path === ${JSON.stringify(filename)};
      });
      assert.equal(reader.stream.errored, actual);
      assert.equal(reader.stream.closed, true);
      const eventReader = new Reader(${JSON.stringify(filename)});
      let emitted;
      eventReader.once('error', error => { emitted = error; });
      await eventReader.read();
      assert.equal(emitted.code, 'ENOENT');
      assert.equal(eventReader.stream.errored, emitted);
      assert.equal(eventReader.stream.closed, true);
      console.log('caught ENOENT');
    })().catch(error => { console.error(error); process.exitCode = 1; });
  `], {encoding: 'utf8', timeout: 5000, windowsHide: true});
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /caught ENOENT/);
  assert.equal(result.stderr, '');
});

test('malformed workbook metadata cleans all earlier deferred files', {timeout: 10000}, async t => {
  const bytes = await workbookBytes([sheet1, sheet2, ...metadata], {
    replace: {'xl/workbook.xml': '<workbook><broken></workbook>'},
  });
  const observed = observeResources(t);
  const input = Readable.from([bytes]);
  await assert.rejects(deadline(consume(new ExcelJS.stream.xlsx.WorkbookReader(input)), 'metadata failure'), /unexpected close tag/i);
  assert.equal(input.closed, true);
  await assertReleased(observed, 2);
});

for (const kind of ['invalid signature', 'truncated entry', 'corrupt DEFLATE']) {
  test(`${kind} rejects without hanging and closes active temporary writes`, {timeout: 10000}, async t => {
    let bytes = await workbookBytes([sheet1, sheet2, ...metadata], {compression: 'DEFLATE'});
    const dataOffset = 30 + bytes.readUInt16LE(26) + bytes.readUInt16LE(28);
    if (kind === 'invalid signature') bytes = Buffer.from('not a zip archive');
    else if (kind === 'truncated entry') bytes = bytes.subarray(0, dataOffset + 5);
    else bytes[dataOffset] = 0x07;
    const observed = observeResources(t);
    const input = kind === 'truncated entry' ? new PassThrough() : Readable.from([bytes]);
    let writing;
    if (kind === 'truncated entry') {
      writing = new Promise(resolve => {
        const write = fs.createWriteStream;
        fs.createWriteStream = function(...args) {
          const stream = write.apply(this, args);
          fs.createWriteStream = write;
          resolve();
          return stream;
        };
      });
    }
    const completion = consume(new ExcelJS.stream.xlsx.WorkbookReader(input));
    if (writing) {
      input.write(bytes);
      await deadline(writing, 'active truncated worksheet write');
      input.end();
    }
    await assert.rejects(deadline(completion, kind), error => {
      assert.match(error.message, /invalid signature|FILE_ENDED|unexpected|invalid|premature|buffer/i);
      return true;
    });
    assert.equal(input.closed, true);
    await assertReleased(observed, kind === 'invalid signature' ? 0 : 1);
  });
}

test('temporary-file generation errors propagate unchanged and release the archive', {timeout: 10000}, async t => {
  const bytes = await workbookBytes([sheet1, sheet2, ...metadata]);
  const observed = observeResources(t);
  const file = tmp.file;
  const expected = Object.assign(new Error('temporary directory full'), {code: 'ENOSPC'});
  tmp.file = (options, callback) => queueMicrotask(() => callback(expected));
  t.after(() => { tmp.file = file; });
  const input = Readable.from([bytes]);
  await assert.rejects(deadline(consume(new ExcelJS.stream.xlsx.WorkbookReader(input)), 'temporary creation'), error => error === expected);
  assert.equal(input.closed, true);
  await assertReleased(observed, 0);
});

test('a destroyed input without an error rejects instead of leaving ZIP iteration pending', {timeout: 10000}, async t => {
  const observed = observeResources(t);
  const input = new PassThrough();
  const completion = consume(new ExcelJS.stream.xlsx.WorkbookReader(input));
  input.destroy();
  await assert.rejects(deadline(completion, 'premature input close'), {code: 'ERR_STREAM_PREMATURE_CLOSE'});
  await assertReleased(observed, 0);
});

test('supported readable-stream inputs can close automatically after normal EOF', {timeout: 10000}, async t => {
  const bytes = await workbookBytes([...metadata, sheet1, sheet2]);
  const observed = observeResources(t);
  const input = require('readable-stream').Readable.from([bytes], {autoDestroy: true});
  const sheets = await deadline(consume(new ExcelJS.stream.xlsx.WorkbookReader(input)), 'readable-stream input');
  assert.deepEqual(sheets.map(sheet => sheet.name), ['First', 'Second']);
  assert.equal(input.destroyed, true);
  await assertReleased(observed, 0);
});

test('breaking nested worksheet iteration closes and cleans every deferred worksheet', {timeout: 10000}, async t => {
  const bytes = await workbookBytes([sheet1, sheet2, ...metadata]);
  const observed = observeResources(t);
  const input = Readable.from([bytes]);
  await deadline((async () => {
    for await (const sheet of new ExcelJS.stream.xlsx.WorkbookReader(input)) {
      for await (const row of sheet) {
        assert.equal(row.getCell('A').value, 'First');
        break;
      }
      break;
    }
  })(), 'nested iterator break');
  assert.equal(input.closed, true);
  await assertReleased(observed, 2);
});

test('failure during pending temporary creation still closes the returned fd and removes its file', {timeout: 10000}, async t => {
  const bytes = await workbookBytes([sheet1, sheet2, ...metadata]);
  const observed = observeResources(t);
  const file = tmp.file;
  const expected = new Error('network failed during temp creation');
  const input = new PassThrough();
  tmp.file = (options, callback) => file(options, (...args) => {
    input.destroy(expected);
    setImmediate(() => callback(...args));
  });
  t.after(() => { tmp.file = file; });
  const completion = consume(new ExcelJS.stream.xlsx.WorkbookReader(input));
  input.write(bytes);
  await assert.rejects(deadline(completion, 'pending temporary creation failure'), error => error === expected);
  assert.equal(observed.writes.length, 0);
  await assertReleased(observed, 1);
  assert.throws(() => fs.fstatSync(observed.files[0].fd), {code: 'EBADF'});
});
