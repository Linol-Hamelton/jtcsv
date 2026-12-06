// This module doubles as deliberately small native-worker failure fixtures.
const workerMode = new URL(import.meta.url).searchParams.get('worker');
if (workerMode) {
  if (workerMode === 'no-globals') {
    Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true });
    Object.defineProperty(globalThis, 'SharedArrayBuffer', { value: undefined, configurable: true });
    await import('/dist/csv-parser.worker.js');
  } else if (workerMode !== 'silent') {
    self.onmessage = event => {
      if (event.data.type === 'INIT') {
        self.postMessage({ type: 'INITIALIZED' });
      } else if (workerMode === 'crash') {
        throw new Error('intentional native worker crash');
      }
    };
    self.postMessage({ type: 'READY' });
  }
} else {
  const inspector = await import('/dist/import.mjs');
  const streamInspector = await import('/dist/import-stream.mjs');
  const browser = await import('/dist/jtcsv.mjs');
  const workers = await import('/dist/jtcsv-workers.mjs');
  const { inspectCsv } = inspector;
  const { inspectCsvStream } = streamInspector;
  const csv = '\uFEFFid,note\r\n001,"caf\u00e9 \uD83D\uDE00\r\n""quoted"", value"\r\n2,end';
  const expected = [{ id: '001', note: 'caf\u00e9 \uD83D\uDE00\r\n"quoted", value' }, { id: '2', note: 'end' }];
  const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
  let assertions = 0;
  function check(condition, message) {
    assertions++;
    if (!condition) {
      throw new Error(message);
    }
  }
  function equal(actual, wanted, message) {
    const normalize = value => {
      if (Array.isArray(value)) {
        return value.map(normalize);
      }
      if (value && typeof value === 'object') {
        return Object.fromEntries(Object.keys(value).sort().map(key => [key, normalize(value[key])]));
      }
      return value;
    };
    check(JSON.stringify(normalize(actual)) === JSON.stringify(normalize(wanted)), `${message}: ${JSON.stringify(actual)} !== ${JSON.stringify(wanted)}`);
  }
  async function rejection(promise) {
    try {
      await promise; 
    } catch (error) {
      return error; 
    }
    throw new Error('Expected rejection, received successful completion');
  }
  function trackedWeb(chunks) {
    const state = { pulls: 0, cancellations: [], closed: false };
    const source = new ReadableStream({
      pull(controller) {
        const index = state.pulls++;
        if (index < chunks.length) {
          controller.enqueue(chunks[index]);
        } else {
          controller.close();
        }
      },
      async cancel(reason) {
        state.cancellations.push(reason);
        await delay(0);
        state.closed = true;
      }
    }, { highWaterMark: 0 });
    return { source, state };
  }
  async function guardWholeReads(source, run) {
    const originalText = Blob.prototype.text;
    const originalSlice = Blob.prototype.slice;
    const slices = [];
    Blob.prototype.text = () => {
      throw new Error('Whole Blob/File .text() is forbidden'); 
    };
    Object.defineProperty(source, 'arrayBuffer', { configurable: true, value() {
      throw new Error('Whole Blob/File .arrayBuffer() is forbidden'); 
    } });
    Object.defineProperty(source, 'stream', { configurable: true, value() {
      throw new Error('Whole Blob/File .stream() is forbidden'); 
    } });
    Object.defineProperty(source, 'slice', { configurable: true, value(start, end, type) {
      slices.push([start, end]);
      return originalSlice.call(this, start, end, type);
    } });
    try {
      return await run(slices); 
    } finally {
      Blob.prototype.text = originalText;
      for (const property of ['arrayBuffer', 'stream', 'slice']) {
        delete source[property];
      }
    }
  }
  async function trackNativeWorkers(run) {
    const NativeWorker = globalThis.Worker;
    const records = [];
    globalThis.Worker = class extends NativeWorker {
      constructor(url, options) {
        super(url, options);
        const record = { worker: this, url: String(url), sent: [], received: [], terminated: 0 };
        records.push(record);
        this.addEventListener('message', event => record.received.push(event.data.type));
        this.postMessage = (...args) => {
          record.sent.push(args[0].type); return NativeWorker.prototype.postMessage.apply(this, args); 
        };
        this.terminate = () => {
          record.terminated++; return NativeWorker.prototype.terminate.call(this); 
        };
      }
    };
    try {
      return await run(records); 
    } finally {
      for (const record of records) {
        if (!record.terminated) {
          record.worker.terminate();
        }
      }
      globalThis.Worker = NativeWorker;
    }
  }
  const poolOptions = { workerCount: 1, maxWorkers: 1, autoScale: false, startupTimeout: 10000, taskTimeout: 15000, cacheMaxEntries: 0 };
  function assertClosed(pool, records) {
    const stats = pool.getStats();
    equal([stats.totalWorkers, stats.activeWorkers, stats.idleWorkers, stats.queueSize], [0, 0, 0, 0], 'Pool must have no live or queued work');
    check(records.length > 0 && records.every(record => record.terminated === 1), 'Every real native worker must be terminated exactly once');
  }

  const tests = {
    async 'browser-exports'() {
      for (const [module, name] of [[inspector, 'inspectCsv'], [streamInspector, 'inspectCsvStream'], [browser, 'csvToJson'], [browser, 'createWorkerPool'], [workers, 'createWorkerPool']]) {
        check(typeof module[name] === 'function', `Missing built browser export ${name}`);
      }
      equal(browser.csvToJson('id,note\r\n1,"one\r\ntwo"\r\n2,"a""b"', { delimiter: ',' }), [{ id: '1', note: 'one\r\ntwo' }, { id: '2', note: 'a"b' }], 'Browser batch parser handles native fixture');
    },
    async 'native-file-blob-utf8'() {
      for (const source of [new File([csv], 'native.csv', { type: 'text/csv' }), new Blob([csv], { type: 'text/csv' })]) {
        await guardWholeReads(source, async slices => {
          const events = [];
          let callbackActive = false;
          const report = await inspectCsvStream(source, { chunkSize: 1, trim: false, onProgress: async event => {
            check(!callbackActive, 'Async progress callbacks must be awaited, not overlap');
            callbackActive = true;
            await Promise.resolve();
            events.push(event);
            callbackActive = false;
          } });
          equal(report, inspectCsv(csv, { trim: false }), 'Byte-split native input has exact sync report parity');
          equal(report.data, expected, 'UTF-8, BOM, escaped quotes, CRLF and multiline cells are exact');
          equal(slices.length, source.size, 'One-byte reads split every multibyte sequence');
          check(slices.every(([start, end]) => end - start === 1), 'Native reads obey configured slice size');
          equal(events.filter(event => event.done).length, 1, 'Completion progress occurs exactly once');
          equal(events.at(-1), { bytesRead: source.size, charactersRead: csv.length, recordsRead: 2, totalBytes: source.size, done: true }, 'Terminal progress is exact');
        });
      }
    },
    async 'bounded-preview-64k'() {
      const source = new File(['id,note\r\n', '001,'.concat('x'.repeat(90), '\r\n').repeat(6000)], 'bounded.csv');
      await guardWholeReads(source, async slices => {
        const report = await inspectCsvStream(source, { previewRows: 2 });
        check(report.valid && report.meta.complete, 'Large native File finishes successfully');
        equal(report.meta.recordsRead, 6000, 'All source records are inspected');
        equal([report.data.length, report.preview.length, report.errors.length], [2, 2, 0], 'Only bounded preview is retained');
        check(report.meta.previewTruncated, 'Truncated preview is reported');
        equal(slices.length, Math.ceil(source.size / 65536), 'Default reads are 64 KiB, not whole-file');
        check(slices.every(([start, end], index) => start === index * 65536 && end - start === 65536), 'Every default Blob slice is bounded');
      });
    },
    async 'malformed-utf8'() {
      for (const invalid of [[0xff], [0xc0, 0xaf], [0xed, 0xa0, 0x80], [0xf4, 0x90, 0x80, 0x80]]) {
        const { source, state } = trackedWeb([new TextEncoder().encode('id\n'), Uint8Array.from(invalid), new TextEncoder().encode('never')]);
        const events = [];
        const error = await rejection(inspectCsvStream(source, { chunkSize: 1, onProgress: event => {
          events.push(event); 
        } }));
        check(error instanceof TypeError, 'Malformed UTF-8 rejects with native TypeError, not replacement characters or a CSV report');
        equal(state.pulls, 2, 'Malformed input never drains the next chunk');
        check(state.cancellations.length === 1 && state.cancellations[0] === error, 'Cancellation preserves the exact decoding error');
        check(state.closed && !source.locked && events.every(event => !event.done), 'Malformed source closes and unlocks without terminal success');
      }
      const tail = await rejection(inspectCsvStream(new Blob([Uint8Array.of(0x69, 0x64, 0x0a, 0xf0, 0x9f, 0x98)])));
      check(tail instanceof TypeError, 'Incomplete UTF-8 at native Blob EOF is rejected');
    },
    async 'max-rows-cleanup'() {
      const { source, state } = trackedWeb(['id\n1\n2\n', 'must not be pulled']);
      const report = await inspectCsvStream(source, { maxRows: 1, onProgress: event => {
        if (event.done) {
          check(state.closed && !source.locked, 'Terminal success follows awaited cancellation and reader release');
        }
      } });
      equal(report, inspectCsv('id\n1\n2\n', { maxRows: 1 }), 'Row-limit report matches exact synchronous contract');
      check(!report.meta.complete && report.errors.some(error => error.code === 'MAX_ROWS_EXCEEDED'), 'maxRows deliberately stops the import');
      equal([state.pulls, state.cancellations.length], [1, 1], 'Row limit cancels once without draining unrelated input');
      check(!source.locked, 'Row limit releases the native reader');
    },
    async 'timer-abort-cleanup'() {
      const controller = new AbortController();
      const reason = new Error('timer-driven browser abort');
      const events = [];
      const cancellations = [];
      let timer;
      const source = new ReadableStream({
        pull(reader) {
          reader.enqueue('id\n1\n'); 
        },
        cancel(error) {
          cancellations.push(error); 
        }
      }, { highWaterMark: 0 });
      try {
        const error = await rejection(inspectCsvStream(source, { signal: controller.signal, onProgress: event => {
          events.push(event);
          if (!timer) {
            timer = setTimeout(() => controller.abort(reason), 0);
          }
        } }));
        check(error === reason, 'Timer abort preserves the exact AbortSignal reason');
        check(cancellations.length === 1 && cancellations[0] === reason, 'Timer abort cancels the real Web Stream once');
        check(!source.locked && events.length > 0 && events.every(event => !event.done), 'Abort releases the reader and never announces completion');
        const count = events.length;
        await delay(20);
        equal(events.length, count, 'Progress stops after cancellation');
      } finally {
        clearTimeout(timer); 
      }
    },
    async 'callback-failure-cleanup'() {
      const { source, state } = trackedWeb(['id\n1\n', 'never']);
      const reason = new Error('async progress callback failed');
      let callbacks = 0;
      const error = await rejection(inspectCsvStream(source, { onProgress: async () => {
        callbacks++;
        await delay(0);
        throw reason;
      } }));
      check(error === reason, 'Async callback failure preserves rejection identity');
      check(state.cancellations.length === 1 && state.cancellations[0] === reason, 'Callback rejection cancels exactly once with the same error');
      equal([callbacks, state.pulls], [1, 1], 'Callback failure never invokes later progress or reads');
      check(state.closed && !source.locked, 'Callback rejection awaits cleanup and releases reader');
    },
    async 'main-ui-responsive-5mb'() {
      const rows = 60000;
      const bytes = new TextEncoder().encode('id,note\r\n' + `001,${'x'.repeat(90)}\r\n`.repeat(rows));
      check(bytes.byteLength > 5 * 1024 * 1024, 'Responsiveness input exceeds 5 MiB');
      // One immediately available chunk requires parser yields, not slow file I/O.
      const source = new ReadableStream({ start(reader) {
        reader.enqueue(bytes); reader.close(); 
      } });
      const button = document.querySelector('#heartbeat');
      const status = document.querySelector('#status');
      let ticks = 0;
      let clicks = 0;
      let parsing = true;
      button.onclick = () => {
        clicks++; button.textContent = String(clicks); 
      };
      const timer = setInterval(() => {
        if (parsing) {
          ticks++; button.click(); status.textContent = `parsing:${ticks}`; 
        }
      }, 0);
      try {
        const report = await inspectCsvStream(source, { previewRows: 1 });
        parsing = false;
        equal(report.meta.recordsRead, rows, 'The entire 5 MiB source was parsed');
        check(report.valid && report.meta.complete && report.data.length === 1, 'Large parse remains valid with bounded preview');
        check(ticks >= 2 && clicks === ticks && status.textContent.startsWith('parsing:'), 'Main-thread timers and DOM click handlers run while parsing, not just afterwards');
        check(!source.locked, 'Completed large parse releases native reader');
        return { inputBytes: bytes.byteLength, rows, timerTicksDuringParse: ticks };
      } finally {
        parsing = false; clearInterval(timer); button.onclick = null; 
      }
    },
    async 'native-worker-protocol-no-globals'() {
      check(!crossOriginIsolated, 'Worker gate deliberately runs without cross-origin isolation');
      const worker = new Worker(new URL('/fixture.js?worker=no-globals', location.href), { type: 'module' });
      const messages = [];
      try {
        const result = await new Promise((resolve, reject) => {
          worker.onerror = event => {
            event.preventDefault(); reject(new Error(event.message)); 
          };
          worker.onmessage = event => {
            const data = event.data;
            messages.push(data.type);
            if (data.type === 'READY') {
              worker.postMessage({ type: 'INIT', options: { cacheMaxEntries: 0 } });
            } else if (data.type === 'INITIALIZED') {
              worker.postMessage({ type: 'EXECUTE', taskId: 'native', method: 'parseCSV', args: [csv, { delimiter: ',', trim: false }] });
            } else if (data.type === 'RESULT') {
              resolve(data.data);
            } else if (data.type === 'ERROR') {
              reject(new Error(data.message));
            }
          };
        });
        equal(messages, ['READY', 'INITIALIZED', 'PROGRESS', 'RESULT'], 'Native worker completes READY/INIT and progress/result protocol');
        equal(result, expected, 'Native worker parses exact UTF-8 multiline data without crypto or SharedArrayBuffer');
      } finally {
        worker.terminate(); 
      }
    },
    async 'worker-pool-parse-progress'() {
      await trackNativeWorkers(async records => {
        const pool = browser.createWorkerPool({ ...poolOptions, workerScript: new URL('/dist/csv-parser.worker.js', location.href) });
        const progress = [];
        try {
          const result = await pool.exec('parseCSV', [csv, { delimiter: ',', trim: false }], {}, event => {
            progress.push(event); 
          });
          equal(result, expected, 'Browser entry pool parses with native Worker(URL)');
          equal(records[0].received, ['READY', 'INITIALIZED', 'PROGRESS', 'RESULT'], 'Pool consumes native startup handshake before parsing');
          equal(records[0].sent, ['INIT', 'EXECUTE'], 'Pool sends initialization before queued execution');
          check(progress.length === 1 && progress[0].processed === 2 && progress[0].percentage === 100, 'Real worker progress reports actual parsed records');
          equal(pool.getStats().tasksCompleted, 1, 'Pool counts settled work');
        } finally {
          pool.terminate(); 
        }
        assertClosed(pool, records);
      });
    },
    async 'worker-error-cleanup'() {
      for (const mode of ['crash', 'callback']) {
        await trackNativeWorkers(async records => {
          const pool = workers.createWorkerPool({ ...poolOptions, workerScript: new URL(mode === 'crash' ? '/fixture.js?worker=crash' : '/dist/csv-parser.worker.js', location.href) });
          try {
            const error = await rejection(pool.exec('parseCSV', ['id\n1\n'], {}, mode === 'callback' ? () => {
              throw new Error('worker progress callback failed'); 
            } : null));
            equal(error.code, 'CONFIGURATION_ERROR', 'Native worker/callback failure has structured configuration error');
            equal(error.details.reason, mode === 'crash' ? 'WORKER_ERROR' : 'WORKER_PROGRESS_ERROR', 'Native worker/callback failure preserves specific reason');
            assertClosed(pool, records);
            equal(pool.getStats().tasksFailed, 1, 'Failed work settles exactly once');
          } finally {
            pool.terminate(); 
          }
        });
      }
    },
    async 'worker-timeout-cleanup'() {
      for (const mode of ['silent', 'stall']) {
        await trackNativeWorkers(async records => {
          const pool = workers.createWorkerPool({ ...poolOptions, workerScript: new URL(`/fixture.js?worker=${mode}`, location.href), startupTimeout: mode === 'silent' ? 500 : 10000, taskTimeout: mode === 'silent' ? 10000 : 2000 });
          try {
            const error = await rejection(pool.exec('parseCSV', ['id\n1\n']));
            equal(error.code, 'CONFIGURATION_ERROR', 'Native timeout has structured configuration error');
            equal(error.details.reason, mode === 'silent' ? 'WORKER_STARTUP_TIMEOUT' : 'WORKER_TASK_TIMEOUT', 'Native startup/task timeout rejects rather than hanging');
            if (mode === 'stall') {
              equal(records[0].received, ['READY', 'INITIALIZED'], 'Task timeout occurs after genuine startup handshake');
            }
            assertClosed(pool, records);
            equal(pool.getStats().tasksFailed, 1, 'Timed-out work settles exactly once');
          } finally {
            pool.terminate(); 
          }
        });
      }
    },
    async 'worker-cancel-queued'() {
      await trackNativeWorkers(async records => {
        const pool = workers.createWorkerPool({ ...poolOptions, workerScript: new URL('/dist/csv-parser.worker.js', location.href) });
        let progress = 0;
        try {
          const first = pool.exec('parseCSV', ['id\n1\n'], {}, () => {
            progress++; pool.terminate(); 
          });
          const second = pool.exec('parseCSV', ['id\n2\n']);
          const settled = await Promise.allSettled([first, second]);
          check(settled.every(result => result.status === 'rejected' && result.reason.code === 'CONFIGURATION_ERROR' && result.reason.details.reason === 'WORKER_TERMINATED'), 'Cancellation settles active and queued native worker promises');
          assertClosed(pool, records);
          equal(pool.getStats().tasksFailed, 2, 'Both canceled tasks settle exactly once');
          await delay(20);
          equal(progress, 1, 'No late progress after native worker termination');
          equal(records[0].sent, ['INIT', 'EXECUTE'], 'Canceled queued work is never sent');
        } finally {
          pool.terminate(); 
        }
      });
    },
    async 'framework-import-adapters'() {
      const { verifyAdapters } = await import('/adapters.mjs');
      const summary = await verifyAdapters();
      check(summary && Array.isArray(summary.cases) && summary.cases.length === 2, 'Framework fixture must complete both native-browser adapter flows');
      equal(summary.cases, [
        'react-native-file-latest-wins-cancel-reset-strictmode-unmount',
        'vue-native-file-latest-wins-cancel-reset-dispose'
      ], 'Actual React and Vue import lifecycle cases must both succeed');
      return summary;
    }
  };
  window.jtcsvBrowserGate = {
    names: Object.keys(tests),
    async run(name) {
      assertions = 0;
      try {
        const details = await tests[name]();
        check(assertions > 0, 'A real-browser case must make assertions');
        return { name, status: 'passed', assertions, ...(details ? { details } : {}) };
      } catch (error) {
        return { name, status: 'failed', assertions, error: `${error.name}: ${error.message}\n${error.stack || ''}` }; 
      }
    }
  };
}
