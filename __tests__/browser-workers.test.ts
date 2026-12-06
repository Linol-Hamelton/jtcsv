/** @jest-environment jsdom */
import { afterEach, describe, expect, jest, test } from '@jest/globals';

class WorkerStub {
  static instances: WorkerStub[] = [];
  static autoReady = true;
  static autoInitialize = true;
  static autoRespond = true;
  static constructorFailureAt = -1;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror = null;
  onmessageerror = null;
  terminated = false;
  messages: any[] = [];

  constructor(public url: string, public options: WorkerOptions) {
    if (WorkerStub.instances.length === WorkerStub.constructorFailureAt) {
      throw new Error('startup failed');
    }
    WorkerStub.instances.push(this);
    if (WorkerStub.autoReady) {
      queueMicrotask(() => this.emit({ type: 'READY' }));
    }
  }

  emit(data: unknown): void { this.onmessage?.({ data }); }

  postMessage(message: any): void {
    this.messages.push(message);
    if (message.type === 'INIT') {
      if (WorkerStub.autoInitialize) {
        queueMicrotask(() => this.emit({ type: 'INITIALIZED' }));
      }
    } else if (WorkerStub.autoRespond) {
      queueMicrotask(() => this.emit({ type: 'RESULT', taskId: message.taskId, data: [{ id: '1' }] }));
    }
  }

  terminate(): void {
    this.terminated = true;
  }
}

const pools: Array<{ terminate: () => void }> = [];

function loadWorkers(scriptUrl?: string): typeof import('../src/browser/workers/worker-pool') {
  jest.resetModules();
  Object.defineProperty(globalThis, 'Worker', { configurable: true, value: WorkerStub });
  const script = scriptUrl ? document.createElement('script') : null;
  if (script) {
    script.src = scriptUrl!;
  }
  jest.spyOn(document, 'currentScript', 'get').mockReturnValue(script);
  const mod = require('../src/browser/workers/worker-pool');
  return { ...mod, createWorkerPool: (options) => {
    const pool = mod.createWorkerPool(options);
    pools.push(pool);
    return pool;
  } };
}

const originalWorker = Object.getOwnPropertyDescriptor(globalThis, 'Worker');

afterEach(() => {
  pools.splice(0).forEach(pool => pool.terminate());
  jest.useRealTimers();
  jest.restoreAllMocks();
  WorkerStub.instances = [];
  WorkerStub.autoReady = true;
  WorkerStub.autoInitialize = true;
  WorkerStub.autoRespond = true;
  WorkerStub.constructorFailureAt = -1;
  if (originalWorker) {
    Object.defineProperty(globalThis, 'Worker', originalWorker);
  } else {
    Reflect.deleteProperty(globalThis, 'Worker');
  }
});

describe('browser worker asset URL', () => {
  test('lazy progress adapter does not hide rejected async observers', async () => {
    loadWorkers();
    WorkerStub.autoRespond = false;
    const { parseCSVWithWorkerLazy } = require('../src/browser/index');
    const result = parseCSVWithWorkerLazy('id\n1', { workerScript: '/worker.js' }, async () => {});
    const rejection = expect(result).rejects.toMatchObject({
      code: 'CONFIGURATION_ERROR', details: { reason: 'WORKER_PROGRESS_ERROR' }
    });
    for (let i = 0; i < 10 && !WorkerStub.instances[0]?.messages.some(message => message.type === 'EXECUTE'); i++) {
      await Promise.resolve();
    }
    const worker = WorkerStub.instances[0];
    const task = worker.messages.find(message => message.type === 'EXECUTE');
    expect(task).toBeDefined();
    worker.emit({ type: 'PROGRESS', taskId: task.taskId, processed: 1, total: 1 });
    await rejection;
    expect(worker.terminated).toBe(true);
  });

  test('honors an explicit workerScript rather than the application document path', () => {
    const { createWorkerPool } = loadWorkers();
    const pool = createWorkerPool({ workerScript: '/assets/csv-parser.worker.js', workerCount: 1 });
    expect(WorkerStub.instances[0].url).toBe('/assets/csv-parser.worker.js');
    expect(WorkerStub.instances[0].options).toEqual({ type: 'module' });
    expect(pool.options.workerScript).toBeUndefined();
    pool.terminate();
  });

  test('accepts a URL object for an emitted asset', () => {
    const { createWorkerPool } = loadWorkers();
    const url = new URL('/assets/csv-parser.worker.js', document.baseURI);
    const pool = createWorkerPool({ workerScript: url, workerCount: 1 });
    expect(WorkerStub.instances[0].url).toBe(url.href);
    pool.terminate();
  });

  test('captures the classic script directory before currentScript becomes null', () => {
    const { createWorkerPool } = loadWorkers('https://cdn.example.test/jtcsv/dist/jtcsv.umd.js');
    jest.restoreAllMocks();
    const pool = createWorkerPool({ workerCount: 1 });
    expect(WorkerStub.instances[0].url).toBe('https://cdn.example.test/jtcsv/dist/csv-parser.worker.js');
    pool.terminate();
  });

  test('preserves the document-relative default when no script URL is available', () => {
    const { createWorkerPool } = loadWorkers();
    const pool = createWorkerPool({ workerCount: 1 });
    expect(WorkerStub.instances[0].url).toBe(new URL('./csv-parser.worker.js', document.baseURI).href);
    pool.terminate();
  });

  test.each(['', '   ', null, 123])('rejects invalid workerScript %p before creating workers', (workerScript) => {
    const { createWorkerPool } = loadWorkers();
    expect(() => createWorkerPool({ workerScript } as any)).toThrow(/workerScript/);
    expect(WorkerStub.instances).toHaveLength(0);
  });

  test('the parsing helper applies its explicit URL and strips it from parser options', async () => {
    const { parseCSVWithWorker } = loadWorkers();
    await expect(parseCSVWithWorker('id\n1', {
      workerScript: '/assets/csv-parser.worker.js', delimiter: ','
    })).resolves.toEqual([{ id: '1' }]);

    expect(WorkerStub.instances.every(worker => worker.url === '/assets/csv-parser.worker.js')).toBe(true);
    expect(WorkerStub.instances[0].messages.find(message => message.type === 'EXECUTE').args[1]).toEqual({ delimiter: ',' });
    expect(WorkerStub.instances.every(worker => worker.terminated)).toBe(true);
  });

  test('the parsing helper does not reuse an explicitly configured pool for another URL', async () => {
    const { parseCSVWithWorker } = loadWorkers();
    await parseCSVWithWorker('id\n1', { workerScript: '/first.worker.js' });
    const firstCount = WorkerStub.instances.length;
    await parseCSVWithWorker('id\n1', { workerScript: '/second.worker.js' });
    expect(WorkerStub.instances.slice(firstCount).every(worker => worker.url === '/second.worker.js')).toBe(true);
  });
});

async function flush(): Promise<void> {
  for (let i = 0; i < 4; i++) { await Promise.resolve(); }
}

describe('browser worker lifecycle', () => {
  test('does not dispatch before READY and initialization acknowledgement', async () => {
    const { createWorkerPool } = loadWorkers();
    WorkerStub.autoReady = false;
    WorkerStub.autoInitialize = false;
    const pool = createWorkerPool({ workerCount: 1 });
    const result = pool.exec('parseCSV', ['id\n1']);
    const worker = WorkerStub.instances[0];
    expect(worker.messages).toEqual([]);
    worker.emit({ type: 'READY' });
    expect(worker.messages.map(message => message.type)).toEqual(['INIT']);
    worker.emit({ type: 'INITIALIZED' });
    await expect(result).resolves.toEqual([{ id: '1' }]);
  });

  test.each(['error', 'messageerror', 'startup-error'])('rejects all outstanding tasks on %s and never restarts', async (failure) => {
    const { createWorkerPool } = loadWorkers();
    WorkerStub.autoRespond = false;
    const pool = createWorkerPool({ workerCount: 1, autoScale: false });
    if (failure === 'startup-error') { WorkerStub.autoInitialize = false; }
    const outcomes = Promise.allSettled([pool.exec('parseCSV', ['first']), pool.exec('parseCSV', ['second'])]);
    await flush();
    const worker = WorkerStub.instances[0];
    if (failure === 'error') { worker.onerror({ message: 'crash', preventDefault() {} }); }
    if (failure === 'messageerror') { worker.onmessageerror({}); }
    if (failure === 'startup-error') { worker.emit({ type: 'ERROR', message: 'bad init' }); }
    const results = await outcomes;
    expect(results.every(result => result.status === 'rejected')).toBe(true);
    expect(pool.getStats()).toMatchObject({ totalWorkers: 0, queueSize: 0, activeWorkers: 0, tasksFailed: 2 });
    expect(worker.terminated).toBe(true);
    expect(WorkerStub.instances).toHaveLength(1);
    await expect(pool.exec('parseCSV')).rejects.toMatchObject({ code: 'CONFIGURATION_ERROR' });
  });

  test.each(['startupTimeout', 'taskTimeout'])('%s rejects outstanding work and clears timers', async (timeout) => {
    jest.useFakeTimers();
    const { createWorkerPool } = loadWorkers();
    WorkerStub.autoReady = false;
    const pool = createWorkerPool({ workerCount: 1, autoScale: false, startupTimeout: 100, taskTimeout: 200, [timeout]: 10 });
    const outcome = pool.exec('parseCSV', ['id\n1']).catch(error => error);
    jest.advanceTimersByTime(11);
    expect(await outcome).toMatchObject({ details: { reason: timeout === 'startupTimeout' ? 'WORKER_STARTUP_TIMEOUT' : 'WORKER_TASK_TIMEOUT' } });
    expect(jest.getTimerCount()).toBe(0);
  });

  test('startup deadline includes a missing initialization acknowledgement', async () => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });
    const { createWorkerPool } = loadWorkers();
    WorkerStub.autoInitialize = false;
    const pool = createWorkerPool({ workerCount: 1, startupTimeout: 10 });
    const outcome = pool.exec('parseCSV', ['id\n1']).catch(error => error);
    await flush();
    expect(WorkerStub.instances[0].messages[0].type).toBe('INIT');
    jest.advanceTimersByTime(11);
    expect(await outcome).toMatchObject({ details: { reason: 'WORKER_STARTUP_TIMEOUT' } });
    expect(jest.getTimerCount()).toBe(0);
  });

  test('task deadline also bounds running work after READY', async () => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });
    const { createWorkerPool } = loadWorkers();
    WorkerStub.autoRespond = false;
    const pool = createWorkerPool({ workerCount: 1, taskTimeout: 10 });
    const outcome = pool.exec('parseCSV', ['id\n1']).catch(error => error);
    await flush();
    expect(pool.getStats().activeWorkers).toBe(1);
    jest.advanceTimersByTime(11);
    expect(await outcome).toMatchObject({ details: { reason: 'WORKER_TASK_TIMEOUT' } });
    expect(jest.getTimerCount()).toBe(0);
  });

  test('terminate rejects queued and active tasks exactly once and is idempotent', async () => {
    const { createWorkerPool } = loadWorkers();
    WorkerStub.autoRespond = false;
    const pool = createWorkerPool({ workerCount: 1, autoScale: false });
    const outcomes = Promise.allSettled([pool.exec('parseCSV', ['one']), pool.exec('parseCSV', ['two'])]);
    await flush();
    const lateHandler = WorkerStub.instances[0].onmessage!;
    const id = WorkerStub.instances[0].messages.find(message => message.type === 'EXECUTE').taskId;
    pool.terminate();
    pool.terminate();
    lateHandler({ data: { type: 'RESULT', taskId: id, data: 'late' } });
    const results = await outcomes;
    expect(results.every(result => result.status === 'rejected' && (result.reason as any).details.reason === 'WORKER_TERMINATED')).toBe(true);
    expect(pool.activeTasks.size).toBe(0);
    expect(pool.taskQueue).toHaveLength(0);
    expect(pool.getStats()).toMatchObject({ tasksFailed: 2, tasksCompleted: 0 });
  });

  test('duplicate/stale replies cannot settle another task', async () => {
    const { createWorkerPool } = loadWorkers();
    WorkerStub.autoRespond = false;
    const pool = createWorkerPool({ workerCount: 1, autoScale: false });
    const first = pool.exec('parseCSV', ['one']);
    const second = pool.exec('parseCSV', ['two']);
    await flush();
    const worker = WorkerStub.instances[0];
    const firstId = worker.messages.find(message => message.type === 'EXECUTE').taskId;
    worker.emit({ type: 'RESULT', taskId: firstId, data: 'first' });
    worker.emit({ type: 'RESULT', taskId: firstId, data: 'duplicate' });
    const secondId = worker.messages.filter(message => message.type === 'EXECUTE')[1].taskId;
    expect(pool.getStats().tasksCompleted).toBe(1);
    worker.emit({ type: 'RESULT', taskId: secondId, data: 'second' });
    await expect(first).resolves.toBe('first');
    await expect(second).resolves.toBe('second');
  });

  test('remote task errors retain metadata and allow subsequent queued work', async () => {
    const { createWorkerPool } = loadWorkers();
    WorkerStub.autoRespond = false;
    const pool = createWorkerPool({ workerCount: 1, autoScale: false });
    const first = pool.exec('parseCSV', ['one']).catch(error => error);
    const second = pool.exec('parseCSV', ['two']);
    await flush();
    const worker = WorkerStub.instances[0];
    worker.emit({ type: 'ERROR', taskId: worker.messages.find(message => message.type === 'EXECUTE').taskId,
      code: 'PARSING_ERROR', name: 'ParsingError', message: 'bad CSV', details: { lineNumber: 2 } });
    const messages = worker.messages.filter(message => message.type === 'EXECUTE');
    worker.emit({ type: 'RESULT', taskId: messages[1].taskId, data: [] });
    expect(await first).toMatchObject({ code: 'PARSING_ERROR', name: 'ParsingError', details: { lineNumber: 2 } });
    await expect(second).resolves.toEqual([]);
  });

  test('queue and autoscaling are independently bounded', async () => {
    const { createWorkerPool } = loadWorkers();
    WorkerStub.autoRespond = false;
    const pool = createWorkerPool({ workerCount: 1, maxWorkers: 2, maxQueueSize: 2 });
    await flush();
    const pending = [pool.exec('parseCSV', ['one']), pool.exec('parseCSV', ['two']), pool.exec('parseCSV', ['three'])];
    await flush();
    pending.push(pool.exec('parseCSV', ['four']));
    await expect(pool.exec('parseCSV', ['overflow'])).rejects.toMatchObject({ details: { reason: 'WORKER_QUEUE_FULL' } });
    expect(WorkerStub.instances).toHaveLength(2);
    const outcomes = Promise.allSettled(pending);
    pool.terminate();
    await outcomes;
  });

  test.each([
    { workerCount: 0 }, { workerCount: NaN }, { maxWorkers: 0 }, { workerCount: 2, maxWorkers: 1 },
    { maxQueueSize: 0 }, { taskTimeout: 0 }, { startupTimeout: Infinity }, { taskTimeout: 2147483648 },
    { cacheMaxEntries: -1 }, { cacheMaxBytes: -1 }, { cacheTtl: 0 }, { idleTimeout: 0 }, { autoScale: 'yes' }
  ])('rejects invalid limits %p before creating workers', (options) => {
    const { createWorkerPool } = loadWorkers();
    expect(() => createWorkerPool(options as any)).toThrow();
    expect(WorkerStub.instances).toHaveLength(0);
  });

  test('cleans up partially constructed pools', () => {
    const { createWorkerPool } = loadWorkers();
    WorkerStub.constructorFailureAt = 1;
    expect(() => createWorkerPool({ workerCount: 2 })).toThrow(/startup/);
    expect(WorkerStub.instances[0].terminated).toBe(true);
  });

  test('Worker unavailability is a structured configuration error', () => {
    const { createWorkerPool } = loadWorkers();
    Reflect.deleteProperty(globalThis, 'Worker');
    expect(() => createWorkerPool()).toThrow(expect.objectContaining({ code: 'CONFIGURATION_ERROR', details: { reason: 'WORKER_UNAVAILABLE' } }));
  });

  test.each([
    { transform: () => {} }, { hooks: { onRow: () => {} } }, { nested: [Symbol('bad')] },
    { weak: new WeakMap() }, { nested: { get value() { throw new Error('must not run'); } } }
  ])('rejects non-cloneable options before EXECUTE %p', async (options) => {
    const { createWorkerPool } = loadWorkers();
    const pool = createWorkerPool({ workerCount: 1 });
    await expect(pool.exec('parseCSV', ['id\n1', options])).rejects.toMatchObject({ details: { reason: 'WORKER_NON_CLONEABLE' } });
    expect(WorkerStub.instances[0].messages.some(message => message.type === 'EXECUTE')).toBe(false);
  });

  test('postMessage failure rejects the task and does not strand later requests', async () => {
    const { createWorkerPool } = loadWorkers();
    const pool = createWorkerPool({ workerCount: 1 });
    await flush();
    const worker = WorkerStub.instances[0];
    const original = worker.postMessage.bind(worker);
    worker.postMessage = () => { throw new DOMException('clone failed', 'DataCloneError'); };
    await expect(pool.exec('parseCSV', ['bad'])).rejects.toMatchObject({ details: { reason: 'WORKER_POST_MESSAGE_ERROR' } });
    worker.postMessage = original;
    await expect(pool.exec('parseCSV', ['id\n1'])).resolves.toEqual([{ id: '1' }]);
    expect(pool.activeTasks.size).toBe(0);
  });

  test('queued plain options are snapshotted and buffers are transferred only once', async () => {
    const { createWorkerPool } = loadWorkers();
    WorkerStub.autoReady = false;
    const pool = createWorkerPool({ workerCount: 1 });
    const input = new Uint8Array([1, 2]);
    const options = { delimiter: ',' };
    const result = pool.exec('parseCSV', [[input, input], options]);
    options.delimiter = ';';
    const worker = WorkerStub.instances[0];
    const transfers: any[] = [];
    const original = worker.postMessage.bind(worker);
    worker.postMessage = (message: any, transfer?: any) => { transfers.push(transfer); original(message); };
    worker.emit({ type: 'READY' });
    await expect(result).resolves.toEqual([{ id: '1' }]);
    const sent = worker.messages.find(message => message.type === 'EXECUTE');
    expect(sent.args[1]).toEqual({ delimiter: ',' });
    expect(transfers.find(transfer => Array.isArray(transfer))).toEqual([input.buffer]);
  });

  test('malformed response fails closed instead of leaving task promises pending', async () => {
    const { createWorkerPool } = loadWorkers();
    WorkerStub.autoRespond = false;
    const pool = createWorkerPool({ workerCount: 1 });
    const result = pool.exec('parseCSV', ['id\n1']).catch(error => error);
    await flush();
    WorkerStub.instances[0].emit(null);
    expect(await result).toMatchObject({ details: { reason: 'WORKER_PROTOCOL_ERROR' } });
  });

  test('idle cleanup disposes surplus workers and terminate cancels every timer', async () => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });
    const { createWorkerPool } = loadWorkers();
    const pool = createWorkerPool({ workerCount: 2, idleTimeout: 10 });
    await flush();
    jest.advanceTimersByTime(11);
    pool.cleanupIdleWorkers();
    expect(pool.getStats().totalWorkers).toBe(1);
    expect(WorkerStub.instances.filter(worker => worker.terminated)).toHaveLength(1);
    pool.terminate();
    expect(jest.getTimerCount()).toBe(0);
  });

  test('idleTimeout automatically releases surplus workers without manual cleanup', async () => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });
    const { createWorkerPool } = loadWorkers();
    const pool = createWorkerPool({ workerCount: 2, idleTimeout: 10 });
    await flush();
    jest.advanceTimersByTime(10);
    expect(pool.getStats().totalWorkers).toBe(1);
    expect(WorkerStub.instances.filter(worker => worker.terminated)).toHaveLength(1);
    pool.terminate();
    expect(jest.getTimerCount()).toBe(0);
  });

  test('progress callback throws without leaving active or queued promises hanging', async () => {
    const { createWorkerPool } = loadWorkers();
    WorkerStub.autoRespond = false;
    const pool = createWorkerPool({ workerCount: 1 });
    const result = pool.exec('parseCSV', ['id\n1'], {}, () => { throw new Error('callback'); }).catch(error => error);
    await flush();
    const worker = WorkerStub.instances[0];
    worker.emit({ type: 'PROGRESS', taskId: worker.messages.find(message => message.type === 'EXECUTE').taskId, total: 1, processed: 1 });
    expect(await result).toMatchObject({ details: { reason: 'WORKER_PROGRESS_ERROR' } });
    expect(worker.terminated).toBe(true);
  });

  test('async progress callback rejection is consumed and the task explicitly rejects', async () => {
    const { createWorkerPool } = loadWorkers();
    WorkerStub.autoRespond = false;
    const pool = createWorkerPool({ workerCount: 1 });
    const result = pool.exec('parseCSV', ['id\n1'], {}, async () => { throw new Error('async callback'); }).catch(error => error);
    await flush();
    const worker = WorkerStub.instances[0];
    worker.emit({ type: 'PROGRESS', taskId: worker.messages.find(message => message.type === 'EXECUTE').taskId, total: 1, processed: 1 });
    expect(await result).toMatchObject({ details: { reason: 'WORKER_PROGRESS_ERROR' } });
  });

  test('helper URL objects work and callback options fail before allocating workers', async () => {
    const { parseCSVWithWorker } = loadWorkers();
    await expect(parseCSVWithWorker('id\n1', { transform: () => ({}) })).rejects.toMatchObject({ details: { reason: 'WORKER_NON_CLONEABLE' } });
    expect(WorkerStub.instances).toHaveLength(0);
    await parseCSVWithWorker('id\n1', { workerScript: new URL('/asset.worker.js', document.baseURI) });
    expect(WorkerStub.instances[0].url).toBe(new URL('/asset.worker.js', document.baseURI).href);
    expect(WorkerStub.instances[0].terminated).toBe(true);
  });

  test('convenience calls always clean up on remote rejection and default URL success', async () => {
    const { parseCSVWithWorker } = loadWorkers();
    await parseCSVWithWorker('id\n1');
    expect(WorkerStub.instances.every(worker => worker.terminated)).toBe(true);
    WorkerStub.autoRespond = false;
    const result = parseCSVWithWorker('invalid', { workerScript: '/parser.js' }).catch(error => error);
    await flush();
    const worker = WorkerStub.instances[1];
    worker.emit({ type: 'ERROR', taskId: worker.messages.find(message => message.type === 'EXECUTE').taskId, message: 'bad CSV' });
    expect(await result).toBeInstanceOf(Error);
    expect(worker.terminated).toBe(true);
  });
});
