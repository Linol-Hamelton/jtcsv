'use strict';

const assert = require('node:assert/strict');
const {test} = require('node:test');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {Readable, Writable, PassThrough} = require('node:stream');
const {once} = require('node:events');
const JSZip = require('jszip');
const createArchive = require('../security/zip-archive');

function sink(options = {}) {
  const chunks = [];
  const output = new Writable({
    highWaterMark: 1024,
    write(chunk, encoding, callback) {
      chunks.push(Buffer.from(chunk));
      if (options.delay) setTimeout(callback, options.delay);
      else callback();
    },
    final(callback) {
      if (options.final) options.final(callback);
      else callback();
    },
  });
  output.bytes = () => Buffer.concat(chunks);
  return output;
}

async function contents(archive, output) {
  await archive.finalize();
  return JSZip.loadAsync(output.bytes(), {checkCRC32: true});
}

function centralEntries(buffer) {
  const result = [];
  let offset = buffer.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  while (offset >= 0 && buffer.readUInt32LE(offset) === 0x02014b50) {
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    result.push({
      name: buffer.toString('utf8', offset + 46, offset + 46 + nameLength),
      method: buffer.readUInt16LE(offset + 10),
      time: buffer.readUInt16LE(offset + 12),
      date: buffer.readUInt16LE(offset + 14),
      mode: buffer.readUInt32LE(offset + 38) >>> 16,
      extra: buffer.subarray(offset + 46 + nameLength, offset + 46 + nameLength + extraLength),
    });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return result;
}

test('factory, append order, path normalization, UTF-8, base64 images and comments', async () => {
  assert.equal(createArchive.createArchive, createArchive);
  const archive = createArchive('zip', {comment: 'archive \u2603', zlib: {level: 9}});
  const output = sink();
  assert.equal(archive.pipe(output), output);
  const image = Buffer.from([137, 80, 78, 71, 0, 255, 13, 10]);
  assert.equal(archive.append('<rels/>', {name: '/_rels/.rels'}), archive);
  archive.append(Buffer.from('hello \u2603'), {name: '\\xl\\text.xml', prefix: '/prefix/'});
  archive.append(image.toString('base64'), {name: 'xl/media/image1.png', base64: true});
  archive.append(Readable.from(['one', 'two']), {name: 'stream.txt', comment: 'entry \u2603'});
  archive.append('', {name: 'empty/'});
  const zip = await contents(archive, output);
  assert.equal(zip.comment, 'archive \u2603');
  assert.equal(await zip.file('_rels/.rels').async('string'), '<rels/>');
  assert.equal(await zip.file('prefix/xl/text.xml').async('string'), 'hello \u2603');
  assert.deepEqual(await zip.file('xl/media/image1.png').async('nodebuffer'), image);
  assert.equal(await zip.file('stream.txt').async('string'), 'onetwo');
  assert.equal(zip.file('stream.txt').comment, 'entry \u2603');
  assert.equal(zip.files['empty/'].dir, true);
  assert.deepEqual(centralEntries(output.bytes()).map(entry => entry.name), [
    '_rels/.rels', 'prefix/xl/text.xml', 'xl/media/image1.png', 'stream.txt', 'empty/',
  ]);
});

test('duplicate names remain permitted, matching Archiver ZIP semantics', async () => {
  const archive = createArchive('zip');
  const output = sink();
  archive.pipe(output);
  archive.append('first', {name: 'same.txt'});
  archive.append('second', {name: '/same.txt'});
  const zip = await contents(archive, output);
  assert.equal(await zip.file('same.txt').async('string'), 'second');
  assert.deepEqual(centralEntries(output.bytes()).map(entry => entry.name), ['same.txt', 'same.txt']);
});

test('level zero, store defaults and per-entry overrides choose the correct method', async () => {
  for (const options of [{zlib: {level: 0}}, {store: true}, {level: 0}]) {
    const archive = createArchive('zip', options);
    const output = sink();
    archive.pipe(output);
    archive.append('abc'.repeat(100), {name: 'default.txt'});
    archive.append('abc'.repeat(100), {name: 'override.txt', store: false});
    archive.append('abc'.repeat(100), {name: 'stored.txt', store: true});
    await contents(archive, output);
    assert.deepEqual(centralEntries(output.bytes()).map(entry => entry.method), [
      0, options.store ? 8 : 0, 0,
    ]);
  }
  for (const level of [-1, 1, 6, 9]) {
    const archive = createArchive('zip', {zlib: {level}});
    const output = sink();
    archive.pipe(output);
    archive.append('abc'.repeat(100), {name: 'deflated.txt'});
    archive.append('abc', {name: 'stored.txt', store: true});
    await contents(archive, output);
    assert.deepEqual(centralEntries(output.bytes()).map(entry => entry.method), [8, 0]);
  }
});

test('small forceZip64 archives include ZIP64 end records and extract correctly', async () => {
  const archive = createArchive('zip', {forceZip64: true});
  const output = sink();
  archive.pipe(output);
  archive.append('zip64', {name: 'small.txt'});
  const zip = await contents(archive, output);
  assert.equal(await zip.file('small.txt').async('string'), 'zip64');
  assert.ok(output.bytes().includes(Buffer.from([0x50, 0x4b, 0x06, 0x06])));
  assert.ok(output.bytes().includes(Buffer.from([0x50, 0x4b, 0x06, 0x07])));
});

test('date, mode, UTC/local time and forceDosTimestamp metadata are honored', async () => {
  const date = new Date('2024-06-07T08:09:10Z');
  for (const forceLocalTime of [false, true]) {
    const archive = createArchive('zip', {forceLocalTime, forceDosTimestamp: false});
    const output = sink();
    archive.pipe(output);
    archive.append('metadata', {name: 'metadata.txt', date, mode: 0o640});
    archive.append('dos', {name: 'dos.txt', date: date.toISOString(), forceDosTimestamp: true});
    const zip = await contents(archive, output);
    assert.equal(zip.file('metadata.txt').unixPermissions & 0o777, 0o640);
    const [entry, dos] = centralEntries(output.bytes());
    const hours = forceLocalTime ? date.getHours() : date.getUTCHours();
    const minutes = forceLocalTime ? date.getMinutes() : date.getUTCMinutes();
    assert.equal(entry.time, (hours << 11) | (minutes << 5) | 5);
    assert.equal(entry.extra.readUInt16LE(0), 0x5455);
    assert.equal(entry.extra.readUInt32LE(5), date.getTime() / 1000);
    assert.equal(dos.extra.length, 0);
  }
});

test('finalize and archive finish wait for destination final, not readable or yazl finish', async () => {
  let release;
  const ready = new Promise(resolve => { release = resolve; });
  let completeFinal;
  const output = sink({final(callback) { completeFinal = callback; release(); }});
  const archive = createArchive('zip');
  archive.pipe(output);
  archive.append('contents', {name: 'file.txt'});
  let resolved = false;
  let finished = false;
  archive.on('finish', () => { finished = true; });
  const completion = archive.finalize().then(() => { resolved = true; });
  await ready;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(resolved, false);
  assert.equal(finished, false);
  assert.equal(output.writableFinished, false);
  completeFinal();
  await completion;
  assert.equal(output.writableFinished, true);
  assert.equal(finished, true);
  assert.equal(archive.finalize(), archive.finalize());
});

test('finalize without a pipe waits until output is actually consumed', async () => {
  const archive = createArchive('zip', {highWaterMark: 1024});
  archive.append('contents', {name: 'file.txt'});
  let finished = false;
  const completion = archive.finalize().then(() => { finished = true; });
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(finished, false);
  const chunks = [];
  for await (const chunk of archive.outputStream) chunks.push(chunk);
  await completion;
  const zip = await JSZip.loadAsync(Buffer.concat(chunks));
  assert.equal(await zip.file('file.txt').async('string'), 'contents');
});

test('individual stream watermarks apply without changing Node stream defaults', async () => {
  const archive = createArchive('zip', {readableHighWaterMark: 512, writableHighWaterMark: 2048});
  assert.equal(archive.outputStream.readableHighWaterMark, 512);
  assert.equal(archive.outputStream.writableHighWaterMark, 2048);
  const output = sink();
  archive.pipe(output);
  await archive.finalize();
  assert.equal((await JSZip.loadAsync(output.bytes())).file(/./).length, 0);
});

test('slow writable backpressure bounds source production and preserves order', async () => {
  const chunkSize = 16 * 1024;
  let reads = 0;
  let release;
  const stalled = new Promise(resolve => { release = resolve; });
  let firstWrite;
  const blocked = new Promise(resolve => { firstWrite = resolve; });
  const chunks = [];
  let first = true;
  const output = new Writable({highWaterMark: 1024, write(chunk, encoding, callback) {
    chunks.push(Buffer.from(chunk));
    if (first) {
      first = false;
      firstWrite();
      stalled.then(() => callback());
    } else setImmediate(callback);
  }});
  const source = new Readable({highWaterMark: chunkSize, read() {
    if (reads === 2048) return this.push(null);
    reads++;
    this.push(Buffer.alloc(chunkSize, reads % 255));
  }});
  const archive = createArchive('zip', {store: true, highWaterMark: 1024});
  archive.pipe(output);
  archive.append(source, {name: 'large.bin'});
  archive.append('last', {name: 'last.txt'});
  const completion = archive.finalize();
  await blocked;
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.ok(reads < 128, `unexpected eager input consumption: ${reads} chunks`);
  release();
  await completion;
  const bytes = Buffer.concat(chunks);
  const zip = await JSZip.loadAsync(bytes, {checkCRC32: true});
  assert.equal((await zip.file('large.bin').async('nodebuffer')).length, 2048 * chunkSize);
  assert.deepEqual(centralEntries(bytes).map(entry => entry.name), ['large.bin', 'last.txt']);
});

test('files are opened lazily, maintain append order and use stat metadata', async t => {
  const directory = await fsp.mkdtemp(path.join(os.tmpdir(), 'jtcsv-zip-'));
  t.after(() => fsp.rm(directory, {recursive: true, force: true}));
  const filename = path.join(directory, 'image.bin');
  await fsp.writeFile(filename, Buffer.from([0, 1, 255, 2]));
  const date = new Date('2024-01-02T03:04:06Z');
  await fsp.utimes(filename, date, date);
  const archive = createArchive('zip', {statConcurrency: 2});
  const output = sink();
  const blocker = new PassThrough();
  archive.pipe(output);
  archive.append(blocker, {name: 'first.txt'});
  let opens = 0;
  let active = 0;
  let maxActive = 0;
  const original = fs.createReadStream;
  fs.createReadStream = function(...args) {
    opens++;
    const stream = original.apply(this, args);
    active++;
    maxActive = Math.max(active, maxActive);
    stream.once('close', () => { active--; });
    return stream;
  };
  t.after(() => { fs.createReadStream = original; });
  for (let i = 0; i < 20; i++) archive.file(filename, {name: `image${i}.bin`});
  archive.append('last', {name: 'last.txt'});
  const completion = archive.finalize();
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(opens, 0);
  blocker.end('first');
  await completion;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(opens, 20);
  assert.ok(maxActive <= 2, `file descriptors were not bounded: ${maxActive}`);
  assert.equal(active, 0);
  const zip = await JSZip.loadAsync(output.bytes(), {checkCRC32: true});
  assert.deepEqual(await zip.file('image0.bin').async('nodebuffer'), Buffer.from([0, 1, 255, 2]));
  assert.equal(centralEntries(output.bytes())[0].name, 'first.txt');
  assert.equal(centralEntries(output.bytes()).at(-1).name, 'last.txt');
});

test('StreamBuf custom pipe protocol supports buffered and live inputs and output', async () => {
  const StreamBuf = require('../lib/utils/stream-buf');
  const archive = createArchive('zip');
  const output = new StreamBuf();
  archive.pipe(output);
  const buffered = new StreamBuf({bufSize: 64, batch: true});
  buffered.write('buffered');
  archive.append(buffered, {name: 'buffered.txt'});
  const live = new StreamBuf({bufSize: 64, batch: true});
  archive.append(live, {name: 'live.txt'});
  const started = once(buffered, 'finish');
  await started;
  await new Promise(resolve => setImmediate(resolve));
  live.write('live');
  live.end();
  await archive.finalize();
  const zip = await JSZip.loadAsync(output.toBuffer(), {checkCRC32: true});
  assert.equal(await zip.file('buffered.txt').async('string'), 'buffered');
  assert.equal(await zip.file('live.txt').async('string'), 'live');
  assert.equal(archive._inputs.size, 0);
  assert.equal(archive._bridges.size, 0);
  assert.equal(archive._transforms.size, 0);
  assert.equal(buffered.pipes.length, 0);
  assert.equal(live.pipes.length, 0);
});

test('paused and corked StreamBuf finished before lazy activation flushes once', {timeout: 3000}, async () => {
  const StreamBuf = require('../lib/utils/stream-buf');
  for (const corked of [false, true]) {
    const archive = createArchive('zip');
    const source = new StreamBuf({bufSize: 64, batch: true});
    const output = sink();
    archive.pipe(output);
    archive.append('first', {name: 'first.txt'});
    archive.append(source, {name: 'sheet.xml'});
    source.pause();
    if (corked) source.cork();
    let finishes = 0;
    source.on('finish', () => { finishes++; });
    source.write('<sheet>one</sheet>');
    source.end();
    archive.append('last', {name: 'last.txt'});
    const zip = await contents(archive, output);
    assert.equal(await zip.file('sheet.xml').async('string'), '<sheet>one</sheet>');
    assert.equal(finishes, 1);
    assert.equal(source.buffers.length, 0);
    assert.equal(source.pipes.length, 0);
    assert.deepEqual(centralEntries(output.bytes()).map(entry => entry.name), ['first.txt', 'sheet.xml', 'last.txt']);
  }
});

test('raw WorkbookWriter commits buffered, manually committed and live worksheets', {timeout: 5000}, async () => {
  const ExcelJS = require('..');
  for (const manuallyCommit of [false, true]) {
    const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({useSharedStrings: true, useStyles: true});
    const sheet = workbook.addWorksheet('a');
    sheet.addRow([1, 'first']).commit();
    if (manuallyCommit) sheet.commit();
    const result = await workbook.commit();
    assert.equal(result, workbook);
    const restored = new ExcelJS.Workbook();
    await restored.xlsx.load(workbook.stream.toBuffer());
    assert.equal(restored.getWorksheet('a').getCell('A1').value, 1);
    assert.equal(restored.getWorksheet('a').getCell('B1').value, 'first');
  }
  const output = sink({delay: 1});
  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({stream: output});
  const sheet = workbook.addWorksheet('live');
  sheet.addRow(['before']).commit();
  await new Promise(resolve => setImmediate(resolve));
  sheet.addRow(['after']).commit();
  await workbook.commit();
  assert.equal(output.writableFinished, true);
  const restored = new ExcelJS.Workbook();
  await restored.xlsx.load(output.bytes());
  assert.equal(restored.getWorksheet('live').getCell('A1').value, 'before');
  assert.equal(restored.getWorksheet('live').getCell('A2').value, 'after');
});

test('queued and active input errors reject archive, destroy destination and release streams', async () => {
  for (const queued of [false, true]) {
    const archive = createArchive('zip');
    const output = sink();
    const blocker = new PassThrough();
    const source = new PassThrough();
    const failure = new Error(queued ? 'queued input failed' : 'active input failed');
    const archiveErrors = [];
    const outputErrors = [];
    archive.on('error', error => archiveErrors.push(error));
    output.on('error', error => outputErrors.push(error));
    archive.pipe(output);
    if (queued) archive.append(blocker, {name: 'blocker'});
    archive.append(source, {name: 'broken'});
    const completion = archive.finalize();
    if (!queued) await new Promise(resolve => setImmediate(resolve));
    source.destroy(failure);
    await assert.rejects(completion, error => error === failure);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(archive.error, failure);
    assert.deepEqual(archiveErrors, [failure]);
    assert.deepEqual(outputErrors, [failure]);
    assert.equal(output.destroyed, true);
    if (queued) assert.equal(blocker.destroyed, true);
  }
});

test('early source errors before error listeners are retained without unhandled rejections', async () => {
  const archive = createArchive('zip');
  const source = new PassThrough();
  archive.append(source, {name: 'broken'});
  const failure = new Error('early failure');
  source.emit('error', failure);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(archive.error, failure);
  await assert.rejects(archive.finalize(), error => error === failure);
  const output = sink();
  const outputError = once(output, 'error');
  archive.pipe(output);
  assert.equal((await outputError)[0], failure);
});

test('missing files and lazy file-open errors are fatal and observed', async t => {
  const directory = await fsp.mkdtemp(path.join(os.tmpdir(), 'jtcsv-zip-error-'));
  t.after(() => fsp.rm(directory, {recursive: true, force: true}));
  const archive = createArchive('zip');
  archive.file(path.join(directory, 'missing.png'), {name: 'missing.png'});
  await assert.rejects(archive.finalize(), {code: 'ENOENT'});
  const filename = path.join(directory, 'removed.png');
  await fsp.writeFile(filename, 'data');
  const other = createArchive('zip');
  const blocker = new PassThrough();
  other.append(blocker, {name: 'blocker'});
  other.file(filename, {name: 'removed.png', stats: await fsp.stat(filename)});
  const output = sink();
  other.pipe(output);
  const completion = other.finalize();
  await fsp.unlink(filename);
  blocker.end('ready');
  await assert.rejects(completion, {code: 'ENOENT'});
});

test('destination failure and premature close reject finalization and destroy inputs', async () => {
  for (const close of [false, true]) {
    const archive = createArchive('zip');
    const source = new PassThrough();
    const output = sink();
    archive.pipe(output);
    archive.append(source, {name: 'source'});
    const completion = archive.finalize();
    if (close) output.destroy();
    else output.destroy(Object.assign(new Error('disk full'), {code: 'ENOSPC'}));
    await assert.rejects(completion, {code: close ? 'ERR_STREAM_PREMATURE_CLOSE' : 'ENOSPC'});
    assert.equal(source.destroyed, true);
  }
});

test('abort releases queued and active sources, rejects finalize and is idempotent', async () => {
  const archive = createArchive('zip');
  const first = new PassThrough();
  const second = new PassThrough();
  const output = sink();
  archive.pipe(output);
  archive.append(first, {name: 'first'});
  archive.append(second, {name: 'second'});
  const completion = archive.finalize();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(archive.abort(), archive);
  assert.equal(archive.abort(), archive);
  await assert.rejects(completion, {code: 'ABORTED'});
  assert.equal(first.destroyed, true);
  assert.equal(second.destroyed, true);
  assert.equal(output.destroyed, true);
});

test('abort and stream failures close every internal transform and release legacy buffers', {timeout: 5000}, async t => {
  const zlib = require('node:zlib');
  const StreamBuf = require('../lib/utils/stream-buf');
  const descriptor = Object.getOwnPropertyDescriptor(zlib, 'DeflateRaw');
  const compressors = [];
  Object.defineProperty(zlib, 'DeflateRaw', {
    ...descriptor,
    value: class TrackedDeflateRaw extends descriptor.value {
      constructor(options) {
        super(options);
        compressors.push(this);
      }
    },
  });
  t.after(() => Object.defineProperty(zlib, 'DeflateRaw', descriptor));
  for (const legacy of [false, true]) {
    for (const failureType of ['abort', 'destination', 'input']) {
      const archive = createArchive('zip');
      const output = sink();
      const source = legacy ? new StreamBuf({bufSize: 64 * 1024, batch: true}) : new PassThrough();
      if (legacy) {
        source.pause();
        source.cork();
      }
      const archiveErrors = [];
      const outputErrors = [];
      archive.on('error', error => archiveErrors.push(error));
      output.on('error', error => outputErrors.push(error));
      archive.pipe(output);
      archive.append(source, {name: 'active.bin'});
      const queued = new StreamBuf({bufSize: 64 * 1024, batch: true});
      queued.pause();
      queued.write(Buffer.alloc(280 * 1024, 2));
      archive.append(queued, {name: 'queued.bin'});
      const completion = archive.finalize();
      await new Promise(resolve => setImmediate(resolve));
      source.write(Buffer.alloc(280 * 1024, 1));
      const internal = [...archive._transforms];
      const compressor = compressors.at(-1);
      assert.equal(internal.length, 4, 'pinned yazl CRC/counter/compressor/counter chain');
      assert.ok(internal.includes(compressor));
      assert.ok(compressor._handle, 'native zlib handle must exist before failure');
      for (const transform of internal) assert.equal(Object.hasOwn(transform, 'pipe'), false);
      if (legacy) assert.ok(source.buffers.length > 0);
      const failure = Object.assign(new Error(`cleanup ${failureType}`), {code: 'ENOSPC'});
      if (failureType === 'abort') archive.abort();
      else if (failureType === 'destination') output.destroy(failure);
      else source.emit('error', failure);
      await assert.rejects(completion, error => failureType === 'abort' ? error.code === 'ABORTED' : error === failure);
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(archiveErrors.length, 1);
      assert.deepEqual(outputErrors, archiveErrors);
      assert.equal(archive.error, archiveErrors[0]);
      assert.equal(compressor.destroyed, true);
      assert.equal(compressor.closed, true);
      assert.equal(compressor._handle, null);
      for (const transform of internal) {
        assert.equal(transform.destroyed, true);
        assert.equal(transform.closed, true);
      }
      assert.equal(archive._inputs.size, 0);
      assert.equal(archive._bridges.size, 0);
      assert.equal(archive._transforms.size, 0);
      assert.equal(output.destroyed, true);
      assert.equal(queued.buffers.length, 0);
      assert.equal(queued.pipes.length, 0);
      if (legacy) {
        assert.equal(source.buffers.length, 0);
        assert.equal(source.pipes.length, 0);
      } else assert.equal(source.destroyed, true);
    }
  }
});

test('internal compressor errors preserve the first failure without duplicate emissions', async () => {
  const archive = createArchive('zip');
  const source = new PassThrough();
  const output = sink();
  const errors = [];
  archive.on('error', error => errors.push(error));
  archive.pipe(output);
  archive.append(source, {name: 'active.bin'});
  const completion = archive.finalize();
  await new Promise(resolve => setImmediate(resolve));
  const compressor = [...archive._transforms].find(stream => stream.constructor.name === 'DeflateRaw');
  assert.ok(compressor);
  const failure = new Error('compression failed');
  compressor.destroy(failure);
  await assert.rejects(completion, error => error === failure);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(errors, [failure]);
  assert.equal(archive.error, failure);
  assert.equal(compressor._handle, null);
  assert.equal(source.destroyed, true);
  assert.equal(archive._transforms.size, 0);
});

test('unsupported or invalid meaningful archive options fail explicitly', () => {
  for (const options of [
    {zlib: {strategy: 1}}, {zlib: {memLevel: 8}}, {zlib: {level: 10}},
    {zlib: {level: NaN}}, {forceZip64: 'true'}, {store: 1},
    {statConcurrency: 0}, {highWaterMark: -1}, {namePrependSlash: true},
    {encryption: true}, {comment: Buffer.from([0x50, 0x4b, 0x05, 0x06])},
    {comment: 'x'.repeat(65536)}, {objectMode: true},
  ]) assert.throws(() => createArchive('zip', options), {code: 'ZIP_INVALID_OPTION'});
  assert.throws(() => createArchive('tar'), /unsupported archive format/);
});

test('unsafe paths and unsupported entry options cannot produce ambiguous ZIP entries', async () => {
  for (const options of [
    {name: '../secret'}, {name: 'a/../secret'}, {name: 'a\\..\\secret'},
    {name: 'C:\\secret'}, {name: 'ok', prefix: '../bad'}, {name: 'bad\0name'},
    {name: '/'}, {name: 'ok', type: 'symlink'}, {name: 'ok', encryption: true},
    {name: 'ok', mode: -1}, {name: 'ok', date: 'not a date'},
    {name: 'ok', base64: 'true'}, {name: 'ok', namePrependSlash: true},
    {name: 'ok', comment: 'x'.repeat(65536)},
  ]) {
    const archive = createArchive('zip');
    archive.append('data', options);
    await assert.rejects(archive.finalize(), {code: 'ZIP_INVALID_OPTION'});
  }
});

test('automatic ZIP64 supports 65535 entries (opt-in stress)', {skip: process.env.JTCSV_ZIP_STRESS !== '1'}, async () => {
  const archive = createArchive('zip', {store: true});
  const output = sink();
  archive.pipe(output);
  for (let i = 0; i < 65535; i++) archive.append('', {name: `${i}.txt`});
  await archive.finalize();
  assert.ok(output.bytes().includes(Buffer.from([0x50, 0x4b, 0x06, 0x06])));
  assert.equal(centralEntries(output.bytes()).length, 65535);
});
