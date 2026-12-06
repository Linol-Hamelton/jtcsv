#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { getEventListeners } = require('node:events');
const { Readable } = require('node:stream');
const { ReadableStream } = require('node:stream/web');

const ROOT = path.resolve(__dirname, '..');
const MIB = 1024 * 1024;
const LIMITS = Object.freeze({
  inputMiB: 32, iterations: 100, quickInputMiB: 4, quickIterations: 10,
  maxInputMiB: 128, maxIterations: 200, chunkBytes: 16 * 1024,
  timeoutMs: 180000, retainedHeapBytes: 100 * MIB, heapDriftBytes: 64 * MIB
});
const WORKLOADS = Object.freeze(['large-stream', 'retained-large-fields', 'abort-soak', 'adversarial-limits']);

function parseArgs(args = []) {
  assert(Array.isArray(args), 'Arguments must be an array');
  const seen = new Set();
  let quick = false;
  let inputMiB;
  let iterations;
  for (const arg of args) {
    assert.equal(typeof arg, 'string', 'Arguments must be strings');
    const key = arg.split('=')[0];
    assert(!seen.has(key), `Duplicate argument: ${key}`);
    seen.add(key);
    if (arg === '--quick') { quick = true; continue; }
    const match = /^(--input-mib|--iterations)=([1-9][0-9]*)$/.exec(arg);
    assert(match, `Unknown or invalid argument: ${arg}. Use --quick, --input-mib=1..128, --iterations=1..200`);
    const value = Number(match[2]);
    const max = match[1] === '--input-mib' ? LIMITS.maxInputMiB : LIMITS.maxIterations;
    assert(Number.isSafeInteger(value) && value <= max, `${match[1]} must be an integer between 1 and ${max}`);
    if (match[1] === '--input-mib') inputMiB = value;
    else iterations = value;
  }
  return Object.freeze({
    inputMiB: inputMiB ?? (quick ? LIMITS.quickInputMiB : LIMITS.inputMiB),
    iterations: iterations ?? (quick ? LIMITS.quickIterations : LIMITS.iterations)
  });
}

function verifyAssets(root = ROOT) {
  const realRoot = fs.realpathSync(root);
  const assets = { inspector: 'dist/import.cjs.js', stream: 'dist/import-stream.cjs.js' };
  const result = { root: realRoot };
  for (const [name, relative] of Object.entries(assets)) {
    const file = path.resolve(realRoot, relative);
    assert(fs.existsSync(file) && fs.statSync(file).isFile(), `Missing built asset: ${relative}; run the build before this gate`);
    const real = fs.realpathSync(file);
    const within = path.relative(realRoot, real);
    assert(!path.isAbsolute(within) && within !== '..' && !within.startsWith(`..${path.sep}`), `Built asset escapes root: ${relative}`);
    result[name] = real;
  }
  return result;
}

function runParent(config, { root = ROOT, execute = execFileSync } = {}) {
  // Revalidate programmatic callers as strictly as the CLI before spawning.
  config = parseArgs([`--input-mib=${config.inputMiB}`, `--iterations=${config.iterations}`]);
  const assets = verifyAssets(root);
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(NODE_OPTIONS|NODE_PATH)$/i.test(key)) delete env[key];
  }
  let output;
  try {
    output = execute(process.execPath, [
      '--max-old-space-size=128', '--expose-gc', path.join(assets.root, 'scripts/verify-import-load.js'), '--child',
      `--input-mib=${config.inputMiB}`, `--iterations=${config.iterations}`
    ], {
      cwd: assets.root, env, shell: false, windowsHide: true,
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: MIB,
      timeout: LIMITS.timeoutMs, killSignal: 'SIGKILL'
    });
  } catch (error) {
    throw new Error(`Import load gate ${error.code === 'ETIMEDOUT' ? `timed out after ${LIMITS.timeoutMs}ms` : `failed (exit ${error.status ?? error.code})`}\n${error.stdout || ''}${error.stderr || ''}`, { cause: error });
  }
  const lines = output.trim().split(/\r?\n/);
  assert.equal(lines.length, WORKLOADS.length, 'Child did not report every workload');
  lines.forEach((line, index) => {
    const metric = JSON.parse(line);
    assert.equal(metric.workload, WORKLOADS[index], 'Unexpected child workload');
    assert.equal(metric.status, 'passed', `Workload did not pass: ${metric.workload}`);
  });
  return `${lines.join('\n')}\n`;
}

function memory() {
  const { heapUsed, rss, external, arrayBuffers } = process.memoryUsage();
  return { heapUsed, rss, external, arrayBuffers };
}

async function measure(workload, config, run) {
  global.gc();
  const before = memory();
  const peakObserved = { ...before };
  const observe = () => {
    const current = memory();
    for (const key of Object.keys(current)) peakObserved[key] = Math.max(peakObserved[key], current[key]);
  };
  const started = process.hrtime.bigint();
  const cpu = process.cpuUsage();
  const detail = await run(observe);
  global.gc();
  observe();
  const used = process.cpuUsage(cpu);
  console.log(JSON.stringify({
    workload, status: 'passed', node: process.version, config,
    ...detail, memory: { before, after: memory(), peakObserved },
    elapsedMs: Number(process.hrtime.bigint() - started) / 1e6,
    cpuMs: { user: used.user / 1000, system: used.system / 1000 }
  }));
}

function assertValid(report, records, previewRows) {
  assert.equal(report.valid, true);
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.meta.headers, ['id', 'note']);
  assert.deepEqual(report.meta.originalHeaders, ['id', 'note']);
  assert.equal(report.meta.recordsRead, records);
  assert.equal(report.meta.validRows, records);
  assert.equal(report.meta.invalidRows, 0);
  assert.equal(report.meta.complete, true);
  assert.equal(report.meta.errorsTruncated, false);
  assert.equal(report.meta.previewTruncated, records > previewRows);
  assert.equal(report.preview.length, Math.min(records, previewRows));
  assert.equal(report.data.length, Math.min(records, previewRows));
}

async function largeStream(inspectCsvStream, config, observe) {
  const header = 'id,note\r\n';
  const note = `caf\u00e9 \uD83D\uDE00, "quoted"\r\nline ${'x'.repeat(48)}`;
  const suffix = `,"${note.replace(/"/g, '""')}"\r\n`;
  const rowBytes = 8 + Buffer.byteLength(suffix);
  const records = Math.floor((config.inputMiB * MIB - Buffer.byteLength(header)) / rowBytes);
  const expectedBytes = Buffer.byteLength(header) + records * rowBytes;
  const expectedCharacters = header.length + records * (8 + suffix.length);
  const maxRows = Math.max(200000, records + 1);
  const produced = { records: 0, bytes: 0, characters: 0, chunks: 0, closed: 0 };
  async function* source() {
    let chunk = Buffer.allocUnsafe(LIMITS.chunkBytes);
    let used = 0;
    try {
      for (let index = -1; index < records; index++) {
        const text = index < 0 ? header : `${String(index).padStart(8, '0')}${suffix}`;
        const row = Buffer.from(text);
        produced.bytes += row.length;
        produced.characters += text.length;
        if (index >= 0) produced.records++;
        let offset = 0;
        while (offset < row.length) {
          const count = Math.min(row.length - offset, chunk.length - used);
          row.copy(chunk, used, offset, offset + count);
          used += count;
          offset += count;
          if (used === chunk.length) {
            produced.chunks++;
            yield chunk;
            chunk = Buffer.allocUnsafe(LIMITS.chunkBytes);
            used = 0;
          }
        }
      }
      if (used) { produced.chunks++; yield chunk.subarray(0, used); }
    } finally { produced.closed++; }
  }
  let progress;
  let terminal = 0;
  const report = await inspectCsvStream(source(), {
    previewRows: 0, maxRows,
    onProgress(event) {
      if (progress) {
        assert(event.bytesRead >= progress.bytesRead);
        assert(event.charactersRead >= progress.charactersRead);
        assert(event.recordsRead >= progress.recordsRead);
      }
      progress = event;
      if (event.done) terminal++;
      if (produced.chunks % 64 === 0 || event.done) observe();
    }
  });
  assertValid(report, records, 0);
  assert.equal(produced.closed, 1);
  assert.equal(produced.records, records);
  assert.equal(produced.bytes, expectedBytes);
  assert.equal(produced.characters, expectedCharacters);
  assert.deepEqual(progress, { bytesRead: expectedBytes, charactersRead: expectedCharacters, recordsRead: records, done: true });
  assert.equal(terminal, 1);
  assert(JSON.stringify(report).length < 1024, 'Zero-preview report retained unexpected input');
  // Small replay checks raw Unicode/quoting without retaining the large import.
  const lastId = String(records - 1).padStart(8, '0');
  const last = await inspectCsvStream((async function* () {
    const bytes = Buffer.from(`${header}${lastId}${suffix}`);
    for (let offset = 0; offset < bytes.length; offset++) yield bytes.subarray(offset, offset + 1);
  })(), { trim: false, previewRows: 1 });
  assertValid(last, 1, 1);
  assert.deepEqual(last.preview[0].raw, [lastId, note]);
  assert.deepEqual(last.data[0], { id: lastId, note });
  return { bytes: expectedBytes, characters: expectedCharacters, records, maxRows, chunks: produced.chunks,
    sourceChunkBytes: LIMITS.chunkBytes, scannerChunkBytes: 65536, retainedRows: report.data.length };
}

async function retainedFields(inspectCsv, inspectCsvStream, observe) {
  const field = ` ${'x'.repeat(MIB - 2)} `;
  const fieldBytes = Buffer.from(field);
  const csv = `id,note\n${Array.from({ length: 20 }, (_, index) => `${index},${field}`).join('\n')}`;
  const options = { trim: false, previewRows: 20, maxRows: 20, maxFieldLength: MIB, maxRecordLength: MIB + 16 };
  const synchronous = inspectCsv(csv, options);
  observe();
  const streaming = await inspectCsvStream((async function* () {
    yield Buffer.from('id,note\n');
    for (let index = 0; index < 20; index++) {
      yield Buffer.from(`${index},`);
      for (let offset = 0; offset < fieldBytes.length; offset += LIMITS.chunkBytes) {
        yield fieldBytes.subarray(offset, offset + LIMITS.chunkBytes);
      }
      if (index < 19) yield Buffer.from('\n');
    }
  })(), { ...options, onProgress(event) { if (event.done) observe(); } });
  for (const report of [synchronous, streaming]) {
    assertValid(report, 20, 20);
    for (let index = 0; index < 20; index++) {
      assert.deepEqual(report.preview[index].raw, [String(index), field]);
      assert.equal(report.data[index].note, field);
      assert.equal(report.preview[index].data, report.data[index]);
    }
  }
  global.gc();
  const retainedHeapBytes = process.memoryUsage().heapUsed;
  observe();
  assert(retainedHeapBytes < LIMITS.retainedHeapBytes, `Both retained reports exceed 100 MiB heap: ${retainedHeapBytes}`);
  // Keep the input and both complete reports live across the retained-heap sample.
  assert.equal(synchronous.preview[19].raw[1], streaming.preview[19].raw[1]);
  assert.equal(csv.length, Buffer.byteLength(csv));
  return { bytes: Buffer.byteLength(csv) * 2, records: 40, retainedReports: 2, retainedRows: 40,
    fieldBytes: MIB, retainedHeapBytes, retainedHeapLimitBytes: LIMITS.retainedHeapBytes };
}

function listenerProfile(source) {
  return Object.fromEntries(source.eventNames().map(name => [String(name), source.listenerCount(name)]).sort());
}

function activeTimers() {
  return process.getActiveResourcesInfo().filter(name => name === 'Timeout' || name === 'Immediate').length;
}

async function abortSoak(inspectCsv, inspectCsvStream, config, observe) {
  const payload = Buffer.from('id,note\n1,caf\u00e9\n');
  // Node's native async iterator retains its own terminal listeners on destroyed
  // streams. Compare with that runtime baseline, not an incorrect zero rule.
  const native = Readable.from([payload], { objectMode: false });
  const iterator = native[Symbol.asyncIterator]();
  await iterator.next();
  await iterator.return();
  await new Promise(setImmediate);
  const nativeListeners = listenerProfile(native);
  const expected = inspectCsv(payload.toString());
  const newStats = () => ({ operations: 0, aborts: 0, bytes: 0, records: 0,
    webCancels: 0, nodeDestroys: 0, generatorReturns: 0, completedReports: 0, signalListeners: 0 });
  async function round(index, stats) {
    for (const kind of ['web', 'node', 'generator']) {
      const controller = new AbortController();
      const reason = new Error(`gate abort ${kind} ${index}`);
      const immediate = kind !== 'generator' && index % 2 === 0;
      let cleanup = 0;
      let last;
      let source;
      if (kind === 'web') {
        source = new ReadableStream({
          pull(stream) { if (!immediate) stream.enqueue(payload); },
          cancel(error) { assert.equal(error, reason); cleanup++; }
        }, { highWaterMark: 0 });
      } else if (kind === 'node') {
        source = new Readable({
          highWaterMark: payload.length,
          read() { if (!immediate) this.push(payload); },
          destroy(error, done) { cleanup++; done(error); }
        });
      } else {
        source = (async function* () {
          try { while (true) yield payload; }
          finally { cleanup++; }
        })();
      }
      const pending = inspectCsvStream(source, {
        signal: controller.signal, previewRows: 0,
        onProgress(event) {
          assert.equal(event.done, false, 'Abort announced successful completion');
          last = event;
          controller.abort(reason);
        }
      });
      if (immediate) controller.abort(reason);
      await assert.rejects(pending, error => error === reason);
      await new Promise(setImmediate);
      assert.equal(cleanup, 1, `${kind} must clean up exactly once`);
      const signalListeners = getEventListeners(controller.signal, 'abort').length;
      assert.equal(signalListeners, 0, 'Abort listeners survived finalization');
      stats.signalListeners += signalListeners;
      if (kind === 'web') { assert.equal(source.locked, false); stats.webCancels++; }
      if (kind === 'node') {
        assert.equal(source.destroyed, true);
        assert.equal(source.closed, true);
        assert.deepEqual(listenerProfile(source), immediate ? {} : nativeListeners);
        stats.nodeDestroys++;
      }
      if (kind === 'generator') stats.generatorReturns++;
      stats.operations++;
      stats.aborts++;
      stats.bytes += last?.bytesRead ?? 0;
      stats.records += last?.recordsRead ?? 0;
    }
    const completed = await inspectCsvStream((async function* () { yield payload; })());
    assert.deepEqual(completed, expected, 'Repeated reports changed after aborts');
    stats.bytes += payload.length;
    stats.records += completed.meta.recordsRead;
    stats.completedReports++;
    stats.operations++;
  }
  const warmupRounds = 5;
  for (let index = 0; index < warmupRounds; index++) await round(index, newStats());
  await new Promise(setImmediate);
  global.gc();
  const baselineHeapBytes = process.memoryUsage().heapUsed;
  const baselineTimers = activeTimers();
  const stats = newStats();
  for (let index = 0; index < config.iterations; index++) {
    await round(index, stats);
    if (index % 10 === 0) observe();
  }
  let reads = 0;
  let returned = 0;
  let fired = 0;
  let terminal = 0;
  const controller = new AbortController();
  const reason = new Error('timer interrupts immediately available producer');
  const timerStarted = process.hrtime.bigint();
  const timer = setTimeout(() => { fired++; controller.abort(reason); }, 0);
  try {
    await assert.rejects(inspectCsvStream({
      [Symbol.asyncIterator]: () => ({
        async next() {
          assert(++reads <= 8192, 'Immediate producer starved the abort timer');
          return { done: false, value: '' };
        },
        async return() { returned++; return { done: true, value: undefined }; }
      })
    }, { signal: controller.signal, onProgress(event) { if (event.done) terminal++; } }), error => error === reason);
  } finally { clearTimeout(timer); }
  await new Promise(setImmediate);
  assert.equal(fired, 1);
  assert.equal(returned, 1);
  assert.equal(terminal, 0);
  assert.equal(getEventListeners(controller.signal, 'abort').length, 0);
  const timerAbortElapsedMs = Number(process.hrtime.bigint() - timerStarted) / 1e6;
  // Aborting a raced scheduler yield can precede its already-queued one-shot
  // timeout. Drain one timers turn, never sleep or poll for eventual cleanup.
  const timersBeforeDrain = activeTimers();
  assert(timersBeforeDrain <= baselineTimers + 1, 'More than one scheduler yield survived abort');
  await new Promise(resolve => setTimeout(resolve, 0));
  const timersAfter = activeTimers();
  assert(timersAfter <= baselineTimers, `Timers leaked: ${baselineTimers} -> ${timersAfter}`);
  global.gc();
  const reclaimedHeapBytes = process.memoryUsage().heapUsed;
  const heapDriftBytes = reclaimedHeapBytes - baselineHeapBytes;
  assert(heapDriftBytes < LIMITS.heapDriftBytes, `Reclaimed heap drift exceeded 64 MiB: ${heapDriftBytes}`);
  return { ...stats, warmupRounds, timerProducerReads: reads, timerAborts: fired, timerReturns: returned,
    timerAbortElapsedMs, baselineTimers, timersBeforeDrain, timersAfter, nativeNodeListeners: nativeListeners,
    baselineHeapBytes, reclaimedHeapBytes, heapDriftBytes, heapDriftLimitBytes: LIMITS.heapDriftBytes };
}

async function adversarial(inspectCsvStream, observe) {
  let totalBytes = 0;
  let totalRecords = 0;
  async function inspectBounded(next, options, maxReads) {
    let reads = 0;
    let closed = 0;
    const source = {
      [Symbol.asyncIterator]: () => ({
        async next() {
          assert(++reads <= maxReads, 'Limit drained the adversarial source');
          const value = next(reads);
          totalBytes += value.byteLength;
          return { done: false, value };
        },
        async return() { closed++; return { done: true, value: undefined }; }
      })
    };
    const report = await inspectCsvStream(source, options);
    assert.equal(closed, 1);
    totalRecords += report.meta.recordsRead;
    return { report, reads };
  }
  const errors = await inspectBounded(read => Buffer.from(read === 1 ? 'id,note\n' : `${read}\n`),
    { previewRows: 0, maxErrors: 3 }, 4);
  assert.equal(errors.reads, 4);
  assert.equal(errors.report.valid, false);
  assert.equal(errors.report.meta.recordsRead, 3);
  assert.equal(errors.report.meta.invalidRows, 3);
  assert.equal(errors.report.meta.errorsTruncated, true);
  assert.equal(errors.report.meta.complete, false);
  assert.deepEqual(errors.report.errors.map(issue => issue.code), Array(3).fill('FIELD_COUNT_MISMATCH'));
  const block = Buffer.alloc(LIMITS.chunkBytes, 120);
  const field = await inspectBounded(read => read === 1 ? Buffer.from('id\n') : block,
    { previewRows: 0, maxFieldLength: 1024, maxRecordLength: 2048 }, 2);
  assert.equal(field.report.valid, false);
  assert.equal(field.report.errors[0].code, 'MAX_FIELD_LENGTH_EXCEEDED');
  assert.equal(field.report.errors[0].actual, 1025);
  assert.equal(field.report.errors[0].context.length, 160);
  assert.equal(field.report.meta.recordsRead, 0);
  assert.equal(field.report.meta.complete, false);
  assert.deepEqual(field.report.preview, []);
  assert.deepEqual(field.report.data, []);
  // A huge configured quota must not preallocate its capacity. Never allocate a
  // multi-gigabyte field merely to exercise that configuration.
  const hugeQuota = await inspectCsvStream((async function* () { yield Buffer.from('id\nsmall\n'); })(),
    { maxFieldLength: 2 ** 31, maxRecordLength: 2 ** 31 });
  assert.equal(hugeQuota.valid, true);
  assert.equal(hugeQuota.meta.complete, true);
  assert.equal(hugeQuota.meta.recordsRead, 1);
  assert.deepEqual(hugeQuota.preview[0].raw, ['small']);
  assert.equal(hugeQuota.data[0].id, 'small');
  totalBytes += 9;
  totalRecords++;
  let invalidReads = 0;
  let invalidClosed = 0;
  let invalidTerminal = 0;
  await assert.rejects(inspectCsvStream({
    [Symbol.asyncIterator]: () => ({
      async next() {
        assert(++invalidReads <= 2, 'Invalid UTF-8 source was drained');
        const value = invalidReads === 1 ? Buffer.from('id\n') : Uint8Array.of(0xF0, 0x28, 0x8C, 0x28);
        totalBytes += value.byteLength;
        return { done: false, value };
      },
      async return() { invalidClosed++; return { done: true, value: undefined }; }
    })
  }, { onProgress(event) { if (event.done) invalidTerminal++; } }), { name: 'TypeError' });
  assert.equal(invalidReads, 2);
  assert.equal(invalidClosed, 1);
  assert.equal(invalidTerminal, 0);
  observe();
  return { bytes: totalBytes, records: totalRecords, maxErrorsReads: errors.reads,
    maxFieldReads: field.reads, allocatedFieldBlockBytes: block.length, configuredHugeFieldLimit: 2 ** 31,
    invalidUtf8Reads: invalidReads, sourceClosures: 3 };
}

async function main(args = process.argv.slice(2), options) {
  const child = args[0] === '--child';
  const config = parseArgs(child ? args.slice(1) : args);
  assert(Number(process.versions.node.split('.')[0]) >= 18, 'Import load gate requires Node.js 18+');
  if (!child) return runParent(config, options);
  assert(process.execArgv.includes('--max-old-space-size=128') && typeof global.gc === 'function',
    'Child requires --max-old-space-size=128 --expose-gc; invoke the parent script');
  const assets = verifyAssets();
  const { inspectCsv } = require(assets.inspector);
  const { inspectCsvStream } = require(assets.stream);
  assert.equal(typeof inspectCsv, 'function', 'Built sync inspector export missing');
  assert.equal(typeof inspectCsvStream, 'function', 'Built stream inspector export missing');
  await measure(WORKLOADS[0], config, observe => largeStream(inspectCsvStream, config, observe));
  await measure(WORKLOADS[1], config, observe => retainedFields(inspectCsv, inspectCsvStream, observe));
  await measure(WORKLOADS[2], config, observe => abortSoak(inspectCsv, inspectCsvStream, config, observe));
  await measure(WORKLOADS[3], config, observe => adversarial(inspectCsvStream, observe));
}

module.exports = { LIMITS, WORKLOADS, parseArgs, verifyAssets, runParent, main };

if (require.main === module) {
  main().then(output => { if (output) process.stdout.write(output); }).catch(error => {
    console.error(error.stack || error);
    process.exitCode = 1;
  });
}
