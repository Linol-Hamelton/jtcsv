import { ValidationError, ConfigurationError, JTCSVError } from '../errors-browser';

// currentScript is only available while a classic script executes. ESM users
// should supply workerScript; the document-relative default remains compatible.
const DEFAULT_WORKER_BASE = typeof document !== 'undefined'
  ? (document.currentScript as HTMLScriptElement | null)?.src || document.baseURI
  : (typeof self !== 'undefined' && self.location ? self.location.href : '');

export interface WorkerPoolOptions {
  workerScript?: string | URL;
  workerCount?: number;
  maxWorkers?: number;
  maxQueueSize?: number;
  autoScale?: boolean;
  idleTimeout?: number;
  startupTimeout?: number;
  taskTimeout?: number;
  cacheMaxEntries?: number;
  cacheMaxBytes?: number;
  cacheTtl?: number;
}

export interface WorkerProgress {
  processed: number;
  total: number;
  percentage: number;
  speed: number;
}

type WorkerWithMeta = Worker & {
  status: 'starting' | 'initializing' | 'idle' | 'busy';
  lastUsed: number;
  taskId: string | null;
  startupTimer?: ReturnType<typeof setTimeout>;
};

type Task = {
  id: string;
  method: string;
  args: any[];
  options: any;
  transferList: ArrayBuffer[];
  onProgress: ((_progress: WorkerProgress) => unknown) | null;
  resolve: (_value: unknown) => void;
  reject: (_error: Error) => void;
  timer?: ReturnType<typeof setTimeout>;
  settled: boolean;
};

function workerError(reason: string, message: string): ConfigurationError {
  return new ConfigurationError(message, { reason });
}

function positiveInteger(name: string, value: number, allowZero = false): void {
  if (!Number.isSafeInteger(value) || value < (allowZero ? 0 : 1) ||
      (name.endsWith('Timeout') && value > 2147483647)) {
    throw workerError('WORKER_INVALID_OPTIONS', `${name} must be a finite ${allowZero ? 'non-negative' : 'positive'} integer`);
  }
}

// Use a restricted structured-clone surface, including cyclic containers. In
// particular, getters, custom instances and symbol properties cannot disappear
// silently in transit. Buffers retain transfer ownership semantics.
function clonePayload(value: any, seen = new Map<any, any>(), poolOptions = false): any {
  if (typeof value === 'function' || typeof value === 'symbol') {
    throw workerError('WORKER_NON_CLONEABLE', 'Worker arguments/options must be cloneable; callbacks belong in onProgress');
  }
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (seen.has(value)) {
    return seen.get(value);
  }
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value) ||
      (typeof SharedArrayBuffer !== 'undefined' && value instanceof SharedArrayBuffer) ||
      (typeof Blob !== 'undefined' && value instanceof Blob)) {
    if (Reflect.ownKeys(value).some(key =>
      !ArrayBuffer.isView(value) || typeof key !== 'string' || !/^\d+$/.test(key))) {
      throw workerError('WORKER_NON_CLONEABLE', 'Worker buffers cannot contain custom properties');
    }
    return value;
  }
  if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype &&
      Object.getPrototypeOf(value) !== null && Object.keys(value).length > 0) {
    throw workerError('WORKER_NON_CLONEABLE', 'Worker arguments/options cannot contain custom properties on built-in objects');
  }
  if (value instanceof Date) {
    return new Date(value.getTime());
  }
  if (value instanceof RegExp) {
    return new RegExp(value.source, value.flags);
  }
  if (value instanceof Map || value instanceof Set) {
    const copy = value instanceof Map ? new Map() : new Set();
    seen.set(value, copy);
    if (value instanceof Map) {
      value.forEach((v, k) => (copy as Map<any, any>).set(clonePayload(k, seen), clonePayload(v, seen)));
    } else {
      value.forEach(v => (copy as Set<any>).add(clonePayload(v, seen)));
    }
    return copy;
  }
  const prototype = Object.getPrototypeOf(value);
  if (!Array.isArray(value) && prototype !== Object.prototype && prototype !== null) {
    throw workerError('WORKER_NON_CLONEABLE', 'Worker arguments/options must use plain cloneable objects');
  }
  const copy = Array.isArray(value) ? new Array(value.length) : Object.create(prototype);
  seen.set(value, copy);
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
    if (Array.isArray(value) && key === 'length') {
      continue;
    }
    if (!descriptor.enumerable || typeof key === 'symbol' || descriptor.get || descriptor.set) {
      throw workerError('WORKER_NON_CLONEABLE', 'Worker arguments/options cannot contain hidden properties, accessors or symbol properties');
    }
    Object.defineProperty(copy, key, {
      value: poolOptions && key === 'workerScript' && descriptor.value instanceof URL
        ? descriptor.value.href : clonePayload(descriptor.value, seen),
      enumerable: true, writable: true, configurable: true
    });
  }
  return copy;
}

function collectTransferables(value: any, found = new Set<ArrayBuffer>(), seen = new Set<any>()): ArrayBuffer[] {
  if (!value || typeof value !== 'object' || seen.has(value)) {
    return [...found];
  }
  seen.add(value);
  if (value instanceof ArrayBuffer) {
    found.add(value);
  } else if (ArrayBuffer.isView(value)) {
    if (value.buffer instanceof ArrayBuffer) {
      found.add(value.buffer);
    }
  } else if (value instanceof Map) {
    value.forEach((v, k) => { collectTransferables(k, found, seen); collectTransferables(v, found, seen); });
  } else if (value instanceof Set) {
    value.forEach(v => collectTransferables(v, found, seen));
  } else {
    Object.keys(value).forEach(key => collectTransferables(value[key], found, seen));
  }
  return [...found];
}

export class WorkerPool {
  workerScript: string;
  options: Required<Omit<WorkerPoolOptions, 'workerScript'>>;
  workers: WorkerWithMeta[] = [];
  taskQueue: Task[] = [];
  activeTasks = new Map<string, Task>();
  stats = { totalWorkers: 0, activeWorkers: 0, idleWorkers: 0, queueSize: 0, tasksCompleted: 0, tasksFailed: 0 };
  private closedError: Error | null = null;
  private nextTaskId = 0;
  private idleTimer?: ReturnType<typeof setTimeout>;

  constructor(workerScript: string, options: WorkerPoolOptions = {}) {
    if (typeof Worker === 'undefined') {
      throw workerError('WORKER_UNAVAILABLE', 'Web Workers are not available in this environment');
    }
    if (!options || typeof options !== 'object' || Array.isArray(options) || typeof workerScript !== 'string' || workerScript.trim() === '') {
      throw workerError('WORKER_INVALID_OPTIONS', 'Supply a worker script URL and a worker options object');
    }
    this.workerScript = workerScript;
    this.options = {
      workerCount: 4, maxWorkers: Math.max(options.workerCount ?? 4, 8), maxQueueSize: 100,
      autoScale: true, idleTimeout: 60000, startupTimeout: 10000, taskTimeout: 30000,
      cacheMaxEntries: 50, cacheMaxBytes: 16 * 1024 * 1024, cacheTtl: 300000,
      ...options
    };
    const optionNames = ['workerCount', 'maxWorkers', 'maxQueueSize', 'autoScale', 'idleTimeout', 'startupTimeout', 'taskTimeout', 'cacheMaxEntries', 'cacheMaxBytes', 'cacheTtl'];
    for (const [name, value] of Object.entries(this.options)) {
      if (!optionNames.includes(name)) {
        throw workerError('WORKER_INVALID_OPTIONS', `Unsupported worker pool option ${name}`);
      }
      if (name === 'autoScale') {
        if (typeof value !== 'boolean') {
          throw workerError('WORKER_INVALID_OPTIONS', 'autoScale must be a boolean');
        }
      } else {
        positiveInteger(name, value as number, name === 'cacheMaxEntries' || name === 'cacheMaxBytes');
      }
    }
    if (this.options.maxWorkers < this.options.workerCount) {
      throw workerError('WORKER_INVALID_OPTIONS', 'maxWorkers must be at least workerCount');
    }
    try {
      for (let i = 0; i < this.options.workerCount; i++) {
        this.createWorker();
      }
    } catch (error) {
      this.close(error as Error);
      throw error;
    }
  }

  private createWorker(): void {
    let worker: WorkerWithMeta;
    try {
      worker = new Worker(this.workerScript, { type: 'module' }) as WorkerWithMeta;
    } catch (error) {
      throw workerError('WORKER_STARTUP_ERROR', `Could not create worker: ${String(error)}`);
    }
    worker.status = 'starting';
    worker.lastUsed = Date.now();
    worker.taskId = null;
    worker.onmessage = event => this.handleWorkerMessage(worker, event);
    worker.onerror = event => {
      event.preventDefault?.();
      this.close(workerError('WORKER_ERROR', event.message || 'Worker crashed'));
    };
    worker.onmessageerror = () => this.close(workerError('WORKER_MESSAGE_ERROR', 'Could not deserialize a worker message'));
    worker.startupTimer = setTimeout(() => this.close(workerError('WORKER_STARTUP_TIMEOUT', 'Worker did not become ready before startupTimeout')), this.options.startupTimeout);
    this.workers.push(worker);
    this.updateStats();
  }

  private handleWorkerMessage(worker: WorkerWithMeta, event: MessageEvent): void {
    if (this.closedError || !this.workers.includes(worker)) {
      return;
    }
    const data = event.data;
    if (!data || typeof data.type !== 'string') {
      this.close(workerError('WORKER_PROTOCOL_ERROR', 'Invalid worker response'));
      return;
    }
    if (data.type === 'READY' && worker.status === 'starting') {
      worker.status = 'initializing';
      try {
        worker.postMessage({ type: 'INIT', options: {
          cacheMaxEntries: this.options.cacheMaxEntries, cacheMaxBytes: this.options.cacheMaxBytes, cacheTtl: this.options.cacheTtl
        } });
      } catch (error) {
        this.close(workerError('WORKER_STARTUP_ERROR', `Could not initialize worker: ${String(error)}`));
      }
      return;
    }
    if (data.type === 'INITIALIZED' && worker.status === 'initializing') {
      clearTimeout(worker.startupTimer);
      worker.status = 'idle';
      this.processQueue();
      return;
    }
    if (data.type === 'ERROR' && !data.taskId) {
      this.close(workerError('WORKER_STARTUP_ERROR', data.message || 'Worker initialization failed'));
      return;
    }
    const task = worker.taskId ? this.activeTasks.get(worker.taskId) : undefined;
    // Late or duplicate replies must not settle the next task on the same worker.
    if (!task || data.taskId !== task.id) {
      return;
    }
    if (data.type === 'PROGRESS') {
      try {
        const callbackResult = task.onProgress?.({
          processed: data.processed, total: data.total,
          percentage: data.total > 0 ? (data.processed / data.total) * 100 : 100,
          speed: data.speed || 0
        });
        if (callbackResult && typeof (callbackResult as any).then === 'function') {
          Promise.resolve(callbackResult).catch(() => {});
          throw new Error('Async onProgress callbacks are not supported');
        }
      } catch (error) {
        this.close(workerError('WORKER_PROGRESS_ERROR', `onProgress failed: ${String(error)}`));
      }
      return;
    }
    if (data.type === 'RESULT' || data.type === 'ERROR') {
      worker.status = 'idle';
      worker.taskId = null;
      worker.lastUsed = Date.now();
      if (data.type === 'RESULT') {
        this.settle(task, null, data.data);
      } else {
        const error = new JTCSVError(data.message || 'Worker task failed', data.code || 'WORKER_TASK_ERROR', data.details || {});
        error.name = data.name || 'WorkerTaskError';
        this.settle(task, error);
      }
      this.processQueue();
    } else {
      this.close(workerError('WORKER_PROTOCOL_ERROR', `Unexpected worker response: ${data.type}`));
    }
  }

  private settle(task: Task, error: Error | null, result?: unknown): void {
    if (task.settled) {
      return;
    }
    task.settled = true;
    clearTimeout(task.timer);
    this.activeTasks.delete(task.id);
    if (error) {
      this.stats.tasksFailed++;
      task.reject(error);
    } else {
      this.stats.tasksCompleted++;
      task.resolve(result);
    }
  }

  private disposeWorker(worker: WorkerWithMeta): void {
    clearTimeout(worker.startupTimer);
    worker.onmessage = null;
    worker.onerror = null;
    worker.onmessageerror = null;
    try {
      worker.terminate();
    } catch {
      // Promise settlement must not depend on a host's terminate implementation.
    }
  }

  private close(error: Error): void {
    if (this.closedError) {
      return;
    }
    this.closedError = error;
    clearTimeout(this.idleTimer);
    this.workers.forEach(worker => this.disposeWorker(worker));
    this.workers = [];
    const tasks = [...this.taskQueue, ...this.activeTasks.values()];
    this.taskQueue = [];
    tasks.forEach(task => this.settle(task, error));
    this.activeTasks.clear();
    this.updateStats();
  }

  private processQueue(): void {
    if (this.closedError) {
      return;
    }
    while (this.taskQueue.length > 0) {
      const worker = this.workers.find(candidate => candidate.status === 'idle');
      if (!worker) {
        const starting = this.workers.filter(candidate => candidate.status === 'starting' || candidate.status === 'initializing').length;
        if (this.options.autoScale && starting < this.taskQueue.length && this.workers.length < this.options.maxWorkers) {
          try {
            this.createWorker();
          } catch (error) {
            this.close(error as Error);
          }
        }
        break;
      }
      const task = this.taskQueue.shift()!;
      worker.status = 'busy';
      worker.taskId = task.id;
      this.activeTasks.set(task.id, task);
      try {
        worker.postMessage({ type: 'EXECUTE', taskId: task.id, method: task.method, args: task.args, options: task.options }, task.transferList);
      } catch (error) {
        worker.status = 'idle';
        worker.taskId = null;
        this.settle(task, workerError('WORKER_POST_MESSAGE_ERROR', `Could not send worker task: ${String(error)}`));
      }
    }
    this.updateStats();
    this.scheduleIdleCleanup();
  }

  private scheduleIdleCleanup(): void {
    clearTimeout(this.idleTimer);
    if (this.closedError || this.workers.length <= 1 || this.taskQueue.length > 0) {
      return;
    }
    const idle = this.workers.filter(worker => worker.status === 'idle');
    if (idle.length === 0) return;
    const deadline = Math.min(...idle.map(worker => worker.lastUsed + this.options.idleTimeout));
    this.idleTimer = setTimeout(() => this.cleanupIdleWorkers(), Math.max(1, deadline - Date.now()));
  }

  private updateStats(): void {
    this.stats.totalWorkers = this.workers.length;
    this.stats.activeWorkers = this.workers.filter(worker => worker.status === 'busy').length;
    this.stats.idleWorkers = this.workers.filter(worker => worker.status === 'idle').length;
    this.stats.queueSize = this.taskQueue.length;
  }

  async exec(method: string, args: any[] = [], options: any = {}, onProgress: ((_progress: WorkerProgress) => void) | null = null): Promise<unknown> {
    if (this.closedError) {
      throw this.closedError;
    }
    if (!Array.isArray(args) || !options || typeof options !== 'object' ||
        typeof method !== 'string' || (onProgress !== null && typeof onProgress !== 'function')) {
      throw new ValidationError('Invalid worker task arguments');
    }
    let taskOptions: any;
    let transfer: any;
    let payload: any;
    try {
      ({ transfer, ...taskOptions } = clonePayload(options));
      payload = clonePayload({ args, options: taskOptions });
    } catch (error) {
      if (error instanceof ConfigurationError) { throw error; }
      throw workerError('WORKER_NON_CLONEABLE', `Could not snapshot worker arguments/options: ${String(error)}`);
    }
    const buffers = collectTransferables(payload);
    const transferList = transfer === undefined ? buffers : transfer;
    if (!Array.isArray(transferList) || transferList.some(buffer => !(buffer instanceof ArrayBuffer) || !buffers.includes(buffer)) ||
        new Set(transferList).size !== transferList.length) {
      throw workerError('WORKER_NON_CLONEABLE', 'transfer must contain unique ArrayBuffers present in the task payload');
    }
    if (this.taskQueue.length >= this.options.maxQueueSize) {
      throw workerError('WORKER_QUEUE_FULL', 'Worker task queue is full');
    }
    return new Promise((resolve, reject) => {
      const task: Task = {
        id: `task-${++this.nextTaskId}`, method, args: payload.args, options: payload.options,
        transferList, onProgress, resolve, reject, settled: false
      };
      task.timer = setTimeout(() => this.close(workerError('WORKER_TASK_TIMEOUT', 'Worker task exceeded taskTimeout (including queue wait)')), this.options.taskTimeout);
      this.taskQueue.push(task);
      this.processQueue();
    });
  }

  getStats() {
    return { ...this.stats };
  }

  cleanupIdleWorkers(): void {
    for (const worker of [...this.workers]) {
      if (this.workers.length > 1 && worker.status === 'idle' && Date.now() - worker.lastUsed >= this.options.idleTimeout) {
        this.disposeWorker(worker);
        this.workers.splice(this.workers.indexOf(worker), 1);
      }
    }
    this.updateStats();
    this.scheduleIdleCleanup();
  }

  terminate(): void {
    this.close(workerError('WORKER_TERMINATED', 'Worker pool was terminated'));
  }
}

export function createWorkerPool(options: WorkerPoolOptions = {}): WorkerPool {
  if (typeof Worker === 'undefined') {
    throw workerError('WORKER_UNAVAILABLE', 'Web Workers are not available in this environment');
  }
  if (!options || typeof options !== 'object') {
    throw workerError('WORKER_INVALID_OPTIONS', 'Worker pool options must be an object');
  }
  const { workerScript: configuredScript, ...poolOptions } = options;
  if (configuredScript !== undefined &&
      !((typeof configuredScript === 'string' && configuredScript.trim() !== '') || configuredScript instanceof URL)) {
    throw new ConfigurationError('workerScript must be a non-empty URL string or URL');
  }
  let workerScript: string;
  try {
    workerScript = configuredScript !== undefined ? String(configuredScript) : new URL('./csv-parser.worker.js', DEFAULT_WORKER_BASE).href;
  } catch {
    throw workerError('WORKER_INVALID_OPTIONS', 'Supply workerScript when no browser base URL is available');
  }
  return new WorkerPool(workerScript, poolOptions);
}

export async function parseCSVWithWorker(
  csvInput: string | File | ArrayBuffer | ArrayBufferView,
  options: any = {},
  onProgress: ((_progress: WorkerProgress) => void) | null = null,
): Promise<unknown> {
  if (!options || typeof options !== 'object') {
    throw workerError('WORKER_INVALID_OPTIONS', 'Worker options must be an object');
  }
  const {
    workerScript, workerCount = 1, maxWorkers, maxQueueSize, autoScale, idleTimeout, startupTimeout, taskTimeout,
    cacheMaxEntries, cacheMaxBytes, cacheTtl, ...parseOptions
  } = clonePayload(options, new Map(), true);
  // Validate before allocating workers or reading/transferring the input.
  clonePayload(parseOptions);
  let csvPayload: string | ArrayBuffer | ArrayBufferView;
  if (typeof File !== 'undefined' && csvInput instanceof File) {
    csvPayload = await readFileAsArrayBuffer(csvInput);
  } else if (typeof csvInput === 'string' || csvInput instanceof ArrayBuffer || ArrayBuffer.isView(csvInput)) {
    csvPayload = csvInput;
  } else {
    throw new ValidationError('Input must be a CSV string, File, or ArrayBuffer');
  }
  const poolOptions: WorkerPoolOptions = { workerScript, workerCount, maxWorkers, maxQueueSize, autoScale, idleTimeout, startupTimeout, taskTimeout, cacheMaxEntries, cacheMaxBytes, cacheTtl };
  for (const key of Object.keys(poolOptions) as Array<keyof WorkerPoolOptions>) {
    if (poolOptions[key] === undefined) { delete poolOptions[key]; }
  }
  const pool = createWorkerPool(poolOptions);
  try {
    return await pool.exec('parseCSV', [csvPayload, parseOptions], {}, onProgress);
  } finally {
    pool.terminate();
  }
}

async function readFileAsArrayBuffer(file: File): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(new ValidationError('Could not read CSV file'));
    reader.onabort = () => reject(new ValidationError('CSV file read was aborted'));
    reader.readAsArrayBuffer(file);
  });
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { WorkerPool, createWorkerPool, parseCSVWithWorker };
}
