import { createCsvInspection } from './inspect-csv';
import type { CsvImportOptions, CsvImportReport } from './inspect-csv';

export type CsvImportChunk = string | Uint8Array;
export type CsvImportSource = Blob | ReadableStream<CsvImportChunk> | AsyncIterable<CsvImportChunk>;

export interface CsvImportProgress {
  /** Bytes pulled from a binary source; zero for a text-chunk source. */
  bytesRead: number;
  /** Decoded UTF-16 code units delivered to the inspector. */
  charactersRead: number;
  recordsRead: number;
  /** Present for a Blob/File, absent when the source has no known byte size. */
  totalBytes?: number;
  /** Inspection finished, including a deliberate stop on a report limit. */
  done: boolean;
}

export interface CsvImportStreamOptions extends CsvImportOptions {
  signal?: AbortSignal;
  /** Awaited after each pulled chunk and once after successful completion. */
  onProgress?: (_progress: CsvImportProgress) => void | Promise<void>;
  /** Blob read size and maximum binary decoding slice (1..1048576, default 65536). */
  chunkSize?: number;
}

function abortReason(signal: AbortSignal): unknown {
  if (signal.reason !== undefined) {
    return signal.reason;
  }
  const error = new Error('CSV inspection aborted');
  error.name = 'AbortError';
  return error;
}

function byteChunk(value: unknown): value is Uint8Array {
  return ArrayBuffer.isView(value) && Object.prototype.toString.call(value) === '[object Uint8Array]';
}

/**
 * Incremental UTF-8 inspection with bounded retained preview/diagnostics. The
 * source controls its own chunk allocation; Blob/File reads are bounded here.
 */
export async function inspectCsvStream(input: CsvImportSource, options: CsvImportStreamOptions = {}): Promise<CsvImportReport> {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CsvImportStreamOptions must be an object');
  }
  const own = (key: keyof CsvImportStreamOptions) => Object.prototype.hasOwnProperty.call(options, key);
  const signal = own('signal') ? options.signal : undefined;
  const onProgress = own('onProgress') ? options.onProgress : undefined;
  const chunkSize = own('chunkSize') && options.chunkSize !== undefined ? options.chunkSize : 65536;
  const inspectionOptions: CsvImportOptions = {};
  for (const key of Reflect.ownKeys(options)) {
    if (key !== 'signal' && key !== 'onProgress' && key !== 'chunkSize') {
      Object.defineProperty(inspectionOptions, key, {
        value: Reflect.get(options, key), enumerable: true, configurable: true
      });
    }
  }
  if (!Number.isSafeInteger(chunkSize) || chunkSize < 1 || chunkSize > 1048576) {
    throw new RangeError('chunkSize must be an integer between 1 and 1048576');
  }
  if (onProgress !== undefined && typeof onProgress !== 'function') {
    throw new TypeError('onProgress must be a function');
  }
  if (signal !== undefined && (!signal || typeof signal.aborted !== 'boolean'
    || typeof signal.addEventListener !== 'function' || typeof signal.removeEventListener !== 'function')) {
    throw new TypeError('signal must be an AbortSignal');
  }
  const inspector = createCsvInspection(inspectionOptions);
  if (signal?.aborted) {
    throw abortReason(signal);
  }

  let iterator: AsyncIterator<CsvImportChunk>;
  let reader: ReadableStreamDefaultReader<CsvImportChunk> | undefined;
  let totalBytes: number | undefined;
  if (input && typeof (input as Blob).slice === 'function'
    && typeof (input as Blob).size === 'number' && typeof (input as Blob).arrayBuffer === 'function') {
    const blob = input as Blob;
    if (!Number.isSafeInteger(blob.size) || blob.size < 0) {
      throw new TypeError('Invalid Blob byte size');
    }
    totalBytes = blob.size;
    iterator = (async function* () {
      for (let offset = 0; offset < blob.size; offset += chunkSize) {
        yield new Uint8Array(await blob.slice(offset, offset + chunkSize).arrayBuffer());
      }
    })();
  } else if (input && typeof (input as ReadableStream<CsvImportChunk>).getReader === 'function') {
    reader = (input as ReadableStream<CsvImportChunk>).getReader();
    iterator = { next: async () => {
      const result = await reader!.read();
      return result.done ? { done: true, value: undefined } : { done: false, value: result.value };
    } };
  } else if (input && typeof (input as AsyncIterable<CsvImportChunk>)[Symbol.asyncIterator] === 'function') {
    iterator = (input as AsyncIterable<CsvImportChunk>)[Symbol.asyncIterator]();
    if (!iterator || typeof iterator.next !== 'function') {
      throw new TypeError('Source must return an async iterator');
    }
  } else {
    throw new TypeError('Source must be a Blob, ReadableStream or AsyncIterable of text or Uint8Array chunks');
  }

  let cancellation: Promise<unknown> | undefined;
  let iteratorClosing: Promise<unknown> | undefined;
  const closeIterator = () => {
    if (!iteratorClosing && iterator.return) {
      iteratorClosing = Promise.resolve().then(() => iterator.return!());
      void iteratorClosing.catch(() => {});
    }
    return iteratorClosing;
  };
  const cancel = (reason: unknown) => {
    if (reader && !cancellation) {
      cancellation = Promise.resolve().then(() => reader!.cancel(reason));
      void cancellation.catch(() => {});
    }
  };
  const onAbort = () => {
    const reason = abortReason(signal!);
    cancel(reason);
    if (!reader) {
      // Node Readables need their pending I/O released before iterator.return()
      // can settle. No Node import is required by the universal module.
      const source = input as AsyncIterable<CsvImportChunk> & {
        destroy?: () => unknown;
        on?: (_event: string, _listener: () => void) => unknown;
        once?: (_event: string, _listener: () => void) => unknown;
        removeListener?: (_event: string, _listener: () => void) => unknown;
        closed?: boolean;
      };
      if (typeof source.destroy === 'function') {
        // An immediate abort can precede Node's first iterator.next(), so its
        // internal error listener may not exist when _destroy reports failure.
        const observed = () => {};
        const detach = () => source.removeListener?.('error', observed);
        if (!source.closed && source.on && source.once && source.removeListener) {
          source.on('error', observed);
          source.once('close', detach);
        }
        try {
          source.destroy();
        } catch {
          detach();
          source.removeListener?.('close', detach);
          // Preserve the caller's abort reason if producer cleanup throws.
        }
      }
      closeIterator();
    }
  };
  signal?.addEventListener('abort', onAbort, { once: true });
  if (signal?.aborted) {
    onAbort();
  }

  let sourceEnded = false;
  let failed = false;
  let failure: unknown;
  let bytesRead = 0;
  let charactersRead = 0;
  let kind: 'text' | 'bytes' | undefined;
  let decoder: TextDecoder | undefined;
  let result: CsvImportReport | undefined;
  let lastYield = 0;
  let steps = 0;
  const checkAbort = () => {
    if (signal?.aborted) {
      throw abortReason(signal);
    } 
  };
  const wait = <T>(pending: Promise<T>): Promise<T> => {
    if (!signal) {
      return pending;
    }
    // Do not race every chunk against one never-settled promise: its handlers
    // would retain one allocation per read for the lifetime of a large stream.
    return new Promise<T>((resolve, reject) => {
      const aborted = () => {
        signal.removeEventListener('abort', aborted);
        reject(abortReason(signal));
      };
      signal.addEventListener('abort', aborted, { once: true });
      pending.then(value => {
        signal.removeEventListener('abort', aborted);
        resolve(value);
      }, error => {
        signal.removeEventListener('abort', aborted);
        reject(error);
      });
      if (signal.aborted) {
        aborted();
      }
    });
  };
  const progress = async (done: boolean) => {
    checkAbort();
    if (onProgress) {
      const event: CsvImportProgress = { bytesRead, charactersRead, recordsRead: inspector.getReport().meta.recordsRead, done };
      if (totalBytes !== undefined) {
        event.totalBytes = totalBytes;
      }
      await wait(Promise.resolve().then(() => {
        checkAbort();
        return onProgress(event);
      }));
    }
    checkAbort();
  };
  const yieldIfNeeded = async () => {
    steps++;
    if (charactersRead - lastYield < 65536 && steps < 512) {
      return;
    }
    await wait(new Promise<void>(resolve => setTimeout(resolve, 0)));
    lastYield = charactersRead;
    steps = 0;
    checkAbort();
  };
  try {
    while (!inspector.isStopped) {
      checkAbort();
      const next = await wait(Promise.resolve().then(() => {
        checkAbort();
        return iterator.next();
      }));
      checkAbort();
      if (next.done) {
        sourceEnded = true;
        break;
      }
      const value = next.value;
      if (typeof value === 'string') {
        if (kind === 'bytes') {
          throw new TypeError('Do not mix binary and text chunks in one CSV source');
        }
        kind = 'text';
        for (let offset = 0; offset < value.length && !inspector.isStopped; offset += chunkSize) {
          checkAbort();
          const part = value.slice(offset, offset + chunkSize);
          inspector.write(part);
          charactersRead += part.length;
          await yieldIfNeeded();
        }
      } else if (byteChunk(value)) {
        if (kind === 'text') {
          throw new TypeError('Do not mix text and binary chunks in one CSV source');
        }
        kind = 'bytes';
        bytesRead += value.byteLength;
        decoder ??= new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
        for (let offset = 0; offset < value.byteLength && !inspector.isStopped; offset += chunkSize) {
          checkAbort();
          const text = decoder.decode(value.subarray(offset, offset + chunkSize), { stream: true });
          inspector.write(text);
          charactersRead += text.length;
          await yieldIfNeeded();
        }
      } else {
        throw new TypeError('CSV source chunks must be strings or Uint8Array values');
      }
      await progress(false);
      await yieldIfNeeded();
    }
    checkAbort();
    if (sourceEnded && decoder && !inspector.isStopped) {
      const text = decoder.decode();
      inspector.write(text);
      charactersRead += text.length;
    }
    result = inspector.end();
  } catch (error) {
    failed = true;
    failure = error;
  }
  try {
    if (reader) {
      try {
        if (!sourceEnded) {
          cancel(failure);
        }
        if (cancellation && !signal?.aborted) {
          await wait(cancellation);
        }
      } finally {
        reader.releaseLock();
      }
    } else if (!sourceEnded) {
      // Generic generators cannot be forcibly interrupted while their producer
      // awaits external I/O. Request return, but do not delay an abort on it.
      const closing = closeIterator();
      if (!signal?.aborted) {
        if (closing) {
          await wait(closing);
        }
      }
    }
  } catch (error) {
    if (!failed) {
      failed = true;
      failure = error;
    }
  }
  signal?.removeEventListener('abort', onAbort);
  try {
    if (failed) {
      throw failure;
    }
    // Completion includes fallible source cleanup. Never announce success for
    // a report whose cancellation/iterator return is about to reject.
    await progress(true);
    return result!;
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }
}
