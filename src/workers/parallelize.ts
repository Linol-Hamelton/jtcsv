/**
 * Worker-thread parallelization orchestrator.
 *
 * Closes the seven `// TODO: Implement worker thread support` markers in
 * csv-to-json.ts, json-to-csv.ts, json-save.ts, stream-csv-to-json.ts,
 * stream-json-to-csv.ts. Strategy:
 *
 *  - opt-in via `options.concurrency`: 1 (default) = sync; N>1 = N workers;
 *    0 = `os.availableParallelism()` workers.
 *  - threshold: only spawn workers when the work is big enough to amortize
 *    spawn overhead (~10-20ms per worker). 256 KB CSV / 5000 JSON rows.
 *  - browser builds: silent sync fallback (worker_threads unavailable).
 *  - the rollup config emits `dist/_worker.cjs.js` from
 *    `src/workers/parser-worker.ts`. We resolve it via the package metadata.
 */

import * as path from 'path';
import * as fs from 'fs';
import { ConfigurationError } from '../../errors';
import type { WorkerTaskMessage, WorkerTaskResult } from './parser-worker';

export type ConcurrencyOption = number | undefined;

export interface ParallelizeOptions {
  /** False disables workers without disabling option validation or progress. */
  useWorkers?: boolean;
  /** 1 = sync (default); N>1 = N workers; 0 = auto (CPU count). */
  concurrency?: ConcurrencyOption;
  /** JSON rows, or target UTF-8 CSV body bytes rounded up to a record boundary. */
  chunkSize?: number;
  /** Completed JSON rows or original UTF-8 CSV bytes, including the header once. */
  onProgress?: (_progress: { processed: number; total: number; percentage: number }) => void | Promise<void>;
  /** Override CSV byte threshold below which we always go sync. */
  csvThresholdBytes?: number;
  /** Override JSON row threshold below which we always go sync. */
  jsonRowThreshold?: number;
}

// Thresholds below which we skip workers and run sync. Worker spawn +
// postMessage round-trip costs ~30-80ms on typical hardware; data
// serialization across the thread boundary adds more for big result sets.
// Empirically (on Node 22, 4 cores), workers only beat sync once the
// payload is large enough that parsing time exceeds that overhead. We
// pick conservative defaults — useWorkers is mainly about freeing the
// main event loop for concurrent requests, not single-call speed.
const DEFAULT_CSV_THRESHOLD = 1024 * 1024;
const DEFAULT_JSON_THRESHOLD = 20000;

export function validateParallelOptions(opts: ParallelizeOptions): void {
  if (opts.useWorkers !== undefined && typeof opts.useWorkers !== 'boolean') {
    throw new ConfigurationError('useWorkers must be a boolean');
  }
  if (opts.concurrency !== undefined && (!Number.isInteger(opts.concurrency)
    || !Number.isFinite(opts.concurrency) || opts.concurrency < 0)) {
    throw new ConfigurationError('workerCount must be a finite non-negative integer (0 selects auto)');
  }
  if (opts.chunkSize !== undefined && (!Number.isInteger(opts.chunkSize)
    || !Number.isFinite(opts.chunkSize) || opts.chunkSize <= 0)) {
    throw new ConfigurationError('chunkSize must be a finite positive integer');
  }
  if (opts.onProgress !== undefined && typeof opts.onProgress !== 'function') {
    throw new ConfigurationError('onProgress must be a function');
  }
}

function createProgress(total: number, opts: ParallelizeOptions) {
  let processed = 0;
  let stopped = false;
  let reported = false;
  let callbackFailed = false;
  let callbackError: unknown;
  let pending = Promise.resolve();
  return {
    get callbackFailed() {
      return callbackFailed;
    },
    get callbackError() {
      return callbackError;
    },
    stop() {
      stopped = true;
    },
    async report(completed: number, terminal = false) {
      pending = pending.then(async () => {
        if (stopped && !terminal) {
          return;
        }
        if (terminal && reported && processed === total) {
          return;
        }
        processed = terminal ? total : Math.min(total, processed + completed);
        try {
          await opts.onProgress?.({ processed, total, percentage: total === 0 ? 100 : processed / total * 100 });
          reported = true;
        } catch (error) {
          callbackFailed = true;
          callbackError = error;
          stopped = true;
          throw error;
        }
      });
      return pending;
    }
  };
}

async function runFallback<R>(
  opts: ParallelizeOptions,
  progress: ReturnType<typeof createProgress>,
  task: () => R | Promise<R>
): Promise<R> {
  if (opts.chunkSize !== undefined) {
    throw new ConfigurationError('chunkSize requires worker execution with supported input and options');
  }
  const result = await task();
  await progress.report(0, true);
  return result;
}

/* ------------------------------------------------------------------------- */
/* Capability detection                                                      */
/* ------------------------------------------------------------------------- */

function isWorkerThreadsAvailable(): boolean {
  // Browser bundles get a `process` shim from rollup but no worker_threads.
  // require() inside try/catch lets us probe without crashing the browser.
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('worker_threads');
    return typeof process !== 'undefined' && !!process.versions?.node;
  } catch {
    return false;
  }
}

function resolveWorkerCount(concurrency: ConcurrencyOption): number {
  if (concurrency === undefined || concurrency === 1) {
    return 1;
  }
  if (concurrency === 0) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const os = require('os') as typeof import('os');
      return Math.max(1, (os.availableParallelism?.() ?? os.cpus().length) - 1);
    } catch {
      return 1;
    }
  }
  return Math.max(1, Math.floor(concurrency));
}

/* ------------------------------------------------------------------------- */
/* Worker-script path resolution                                             */
/* ------------------------------------------------------------------------- */

let cachedWorkerPath: string | null | undefined;

function resolveWorkerScriptPath(): string | null {
  if (cachedWorkerPath !== undefined) {
    return cachedWorkerPath;
  }

  // Try common locations relative to this file's runtime location.
  // After rollup build: dist/_shared/parallelize-*.cjs.js → dist/_worker.cjs.js
  // is one directory up.
  const candidates = [
    path.join(__dirname, '..', '_worker.cjs.js'),       // from dist/_shared/
    path.join(__dirname, '_worker.cjs.js'),             // from dist/
    path.join(__dirname, '..', '..', 'dist', '_worker.cjs.js')
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) {
        cachedWorkerPath = p;
        return p;
      }
    } catch {
      // ignore
    }
  }
  cachedWorkerPath = null;
  return null;
}

/* ------------------------------------------------------------------------- */
/* CSV row-boundary chunking                                                 */
/* ------------------------------------------------------------------------- */

/**
 * Split CSV content into N approximately equal chunks at row boundaries.
 * The first chunk keeps the header; subsequent chunks get the header
 * prepended so each is a self-parsable CSV.
 *
 * Quotes spanning a newline (RFC 4180) would break naive splitting, so we
 * track quote state while scanning for split points.
 */
export function splitCsvIntoChunks(
  csv: string,
  chunkCount: number,
  hasHeaders: boolean,
  chunkSizeBytes?: number
): string[] {
  if (chunkCount <= 1 || csv.length === 0) {
    return [csv];
  }

  // Find header end (first unquoted newline).
  let headerEnd = 0;
  if (hasHeaders) {
    let inQuotes = false;
    for (let i = 0; i < csv.length; i++) {
      const ch = csv[i];
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === '\n' && !inQuotes) {
        headerEnd = i + 1;
        break;
      }
    }
  }

  const header = hasHeaders ? csv.slice(0, headerEnd) : '';
  const body = csv.slice(headerEnd);
  const targetSize = chunkSizeBytes ?? Math.ceil(Buffer.byteLength(body, 'utf8') / chunkCount);

  const chunks: string[] = [];
  let start = 0;
  let inQuotes = false;
  let bytes = 0;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === '"') {
inQuotes = !inQuotes;
}
    const code = body.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < body.length
      && body.charCodeAt(i + 1) >= 0xdc00 && body.charCodeAt(i + 1) <= 0xdfff) {
      bytes += 4;
      i++;
    } else {
      bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : 3;
    }
    if (ch === '\n' && !inQuotes && bytes >= targetSize) {
      chunks.push(header + body.slice(start, i + 1));
      start = i + 1;
      bytes = 0;
    }
  }
  if (start < body.length) {
chunks.push(header + body.slice(start));
}
  return chunks.length === 0 ? [csv] : chunks;
}

/* ------------------------------------------------------------------------- */
/* Worker pool — one Worker per task, terminated on completion               */
/* ------------------------------------------------------------------------- */

type WorkerCtor = typeof import('worker_threads').Worker;

async function runOneWorkerTask(
  WorkerClass: WorkerCtor,
  scriptPath: string,
  message: WorkerTaskMessage
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const worker = new WorkerClass(scriptPath);
    let settled = false;
    const cleanup = () => {
      if (settled) {
        return;
      }
      settled = true;
      worker.terminate().catch(() => { /* ignore */ });
    };
    worker.once('message', (raw: WorkerTaskResult) => {
      cleanup();
      // strictNullChecks is off in the main tsconfig, so discriminated-union
      // narrowing is unreliable; cast to a permissive shape and inspect ok.
      const msg = raw as { ok: boolean; result?: unknown; error?: string; code?: string };
      if (msg.ok) {
        resolve(msg.result);
      } else {
        const err = new Error(msg.error || 'Worker task failed');
        if (msg.code) {
          (err as Error & { code?: string }).code = msg.code;
        }
        reject(err);
      }
    });
    worker.once('error', (err) => {
      cleanup();
      reject(err);
    });
    worker.once('exit', (code) => {
      if (!settled) {
        settled = true;
        reject(new Error(`Worker exited with code ${code} before posting a result`));
      }
    });
    try {
      worker.postMessage(message);
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}

async function runWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  task: (_item: T, _idx: number) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  let failed = false;
  const lanes = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    for (;;) {
      const i = cursor++;
      if (failed || i >= items.length) {
        return;
      }
      try {
        results[i] = await task(items[i], i);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  });
  // Drain active tasks before fallback or rejection, preventing late callbacks
  // and orphaned workers after another lane has failed.
  const completed = await Promise.allSettled(lanes);
  for (const lane of completed) {
    if (lane.status === 'rejected') {
throw lane.reason;
}
  }
  return results;
}

/* ------------------------------------------------------------------------- */
/* Public API                                                                */
/* ------------------------------------------------------------------------- */

/**
 * Decide whether the given input is worth parallelizing.
 * Returns the worker count to use (1 = sync, N>=2 = parallel).
 */
export function planConcurrency(
  inputSize: number,
  itemKind: 'csvBytes' | 'jsonRows',
  opts: ParallelizeOptions
): number {
  validateParallelOptions(opts);
  if (opts.useWorkers === false || !isWorkerThreadsAvailable()) {
    return 1;
  }
  const requested = resolveWorkerCount(opts.concurrency);
  if (requested === 1) {
    return 1;
  }
  const threshold =
    itemKind === 'csvBytes'
      ? (opts.csvThresholdBytes ?? DEFAULT_CSV_THRESHOLD)
      : (opts.jsonRowThreshold ?? DEFAULT_JSON_THRESHOLD);
  if (inputSize < threshold) {
    return 1;
  }
  return Math.min(requested, Math.ceil(inputSize / (opts.chunkSize ?? threshold)));
}

/**
 * Parallel CSV → JSON. Falls back to syncFn when parallelization is not
 * worthwhile or workers are unavailable.
 */
export async function parallelCsvToJson<R = unknown[]>(
  csv: string,
  options: Record<string, unknown> | undefined,
  parallelOpts: ParallelizeOptions,
  syncFn: (_csv: string, _options?: Record<string, unknown>) => R
): Promise<R> {
  validateParallelOptions(parallelOpts);
  const total = typeof csv === 'string' ? Buffer.byteLength(csv, 'utf8') : 0;
  const progress = createProgress(total, parallelOpts);
  const fallback = () => runFallback(parallelOpts, progress, () => syncFn(csv, options));
  if (options?.fastPathMode === 'stream' && parallelOpts.onProgress !== undefined) {
    throw new ConfigurationError('onProgress is not supported with lazy fastPathMode: stream results');
  }
  if (typeof csv !== 'string') {
    return fallback();
  }
  const workers = planConcurrency(total, 'csvBytes', parallelOpts);
  if (!Number.isFinite(workers) || workers < 2) {
    return fallback();
  }
  // Chunk-local limits, hooks and record diagnostics cannot enforce a global
  // import contract. Preserve that contract through the sequential parser.
  if (options?.maxRows !== undefined
    || options?.memoryLimit !== undefined
    || options?.memoryWarningThreshold !== undefined
    || options?.schema !== undefined
    || options?.hooks !== undefined
    || options?.transform !== undefined
    || options?.cache !== undefined
    || (!options?.delimiter && options?.autoDetect !== false)
    || options?.strict
    || options?.hasHeaders === false
    || options?.rfc4180Compliant === false
    || options?.fastPathMode === 'stream'
    || options?.onError !== undefined
    || options?.errorHandler !== undefined) {
    return fallback();
  }
  // The default memory warning/limit also applies globally. A physical line
  // count is a conservative upper bound on records (quoted newlines included).
  let physicalLines = 0;
  for (let i = 0; i < csv.length; i++) {
    if (csv[i] === '\n' && ++physicalLines > 1000000) {
      return fallback();
    }
  }

  const scriptPath = resolveWorkerScriptPath();
  if (!scriptPath) {
    return fallback();
  }

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { Worker } = require('worker_threads') as typeof import('worker_threads');
  const hasHeaders = options?.hasHeaders !== false;
  const chunks = splitCsvIntoChunks(csv, workers, hasHeaders, parallelOpts.chunkSize);
  if (chunks.length === 1) {
    return fallback();
  }

  const chunkBytes = chunks.map(chunk => Buffer.byteLength(chunk, 'utf8'));
  const headerBytes = (chunkBytes.reduce((sum, bytes) => sum + bytes, 0) - total) / (chunks.length - 1);

  try {
    const partials = await runWithConcurrency(chunks, workers, async (chunk, idx) => {
      try {
        const result = await runOneWorkerTask(Worker, scriptPath, { type: 'csvToJson', payload: chunk, options });
        if (!Array.isArray(result)) {
throw new Error('CSV worker returned a non-array result');
}
        await progress.report(chunkBytes[idx] - (idx === 0 ? 0 : headerBytes));
        return result;
      } catch (error) {
        progress.stop();
        throw error;
      }
    });
    // Concatenate row arrays preserving order.
    const merged: unknown[] = [];
    for (const p of partials) {
      if (Array.isArray(p)) {
        for (const row of p) {
merged.push(row);
}
      }
    }
    return merged as R;
  } catch (_error) {
    if (progress.callbackFailed) {
throw progress.callbackError;
}
    progress.stop();
    // Hard fallback to sync on any worker failure — better to be slow than wrong.
    return runFallback(parallelOpts, progress, () => syncFn(csv, options));
  }
}

/**
 * Parallel JSON → CSV for flat records sharing one ordered column schema.
 * Delegate global validation and preprocessing to syncFn when chunk-local
 * serialization cannot preserve its semantics.
 */
export async function parallelJsonToCsv<R = string>(
  data: unknown[],
  options: Record<string, unknown> | undefined,
  parallelOpts: ParallelizeOptions,
  syncFn: (_data: unknown[], _options?: Record<string, unknown>) => R
): Promise<R> {
  validateParallelOptions(parallelOpts);
  const progress = createProgress(Array.isArray(data) ? data.length : 0, parallelOpts);
  const fallback = () => runFallback(parallelOpts, progress, () => syncFn(data, options));
  if (!Array.isArray(data)) {
    return fallback();
  }
  const workers = planConcurrency(data.length, 'jsonRows', parallelOpts);
  if (!Number.isFinite(workers) || workers < 2) {
    return fallback();
  }

  // Limits and warnings apply to the entire input, not individual chunks.
  // Keep their validation, error metadata and defaults in the sync serializer.
  if (options?.maxRecords !== undefined
    || options?.memoryLimit !== undefined
    || options?.memoryWarningThreshold !== undefined
    || data.length > 1000000
    || options?.schema !== undefined
    || options?.flatten
    || options?.template !== undefined
    || options?.renameMap !== undefined) {
    return fallback();
  }

  // Workers infer columns independently. Only split records whose keys and
  // order are identical; complex values/accessors/prototypes may change during
  // preprocessing or structured cloning and need the original input instead.
  let keys: string[] | undefined;
  for (const row of data) {
    if (!row || typeof row !== 'object') {
      return fallback();
    }
    const prototype = Object.getPrototypeOf(row);
    if (prototype !== Object.prototype && prototype !== null) {
      return fallback();
    }
    const rowKeys = Object.keys(row);
    const previousKeys = keys;
    if (previousKeys && (rowKeys.length !== previousKeys.length || rowKeys.some((key, i) => key !== previousKeys[i]))) {
      return fallback();
    }
    keys = rowKeys;
    for (const key of rowKeys) {
      const property = Object.getOwnPropertyDescriptor(row, key);
      if (key === '__proto__' || !property || !('value' in property)) {
        return fallback();
      }
      const value = property.value;
      if ((value !== null && typeof value === 'object')
        || typeof value === 'function'
        || typeof value === 'symbol') {
        return fallback();
      }
    }
  }

  const scriptPath = resolveWorkerScriptPath();
  if (!scriptPath) {
    return fallback();
  }

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { Worker } = require('worker_threads') as typeof import('worker_threads');

  const includeHeaders = options?.includeHeaders === undefined ? true : options.includeHeaders;
  const lineEnding = options?.rfc4180Compliant === false ? '\n' : '\r\n';
  const chunkSize = parallelOpts.chunkSize ?? Math.ceil(data.length / workers);
  const chunks: unknown[][] = [];
  for (let i = 0; i < data.length; i += chunkSize) {
    chunks.push(data.slice(i, i + chunkSize));
  }

  // First chunk gets headers; rest are headerless to avoid duplication.
  try {
    const partials = await runWithConcurrency(chunks, workers, async (chunk, idx) => {
      try {
        const result = await runOneWorkerTask(Worker, scriptPath, {
          type: 'jsonToCsv',
          payload: chunk,
          options: { ...options, includeHeaders: idx === 0 ? includeHeaders : false }
        });
        if (typeof result !== 'string') {
throw new Error('JSON worker returned a non-string result');
}
        await progress.report(chunk.length);
        return result;
      } catch (error) {
        progress.stop();
        throw error;
      }
    });
    return partials.filter((p) => typeof p === 'string').join(lineEnding) as unknown as R;
  } catch (_error) {
    if (progress.callbackFailed) {
throw progress.callbackError;
}
    progress.stop();
    return runFallback(parallelOpts, progress, () => syncFn(data, options));
  }
}
