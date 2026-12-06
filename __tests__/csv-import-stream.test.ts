import { describe, expect, jest, test } from '@jest/globals';
import { Blob as NodeBlob, File as NodeFile } from 'node:buffer';
import { Readable } from 'node:stream';
import { ReadableStream as WebReadableStream } from 'node:stream/web';
import { inspectCsv } from '../src/import/inspect-csv';
import type { CsvImportOptions } from '../src/import/inspect-csv';
import { inspectCsvStream } from '../src/import/inspect-csv-stream';
import type {
  CsvImportChunk, CsvImportProgress, CsvImportSource, CsvImportStreamOptions
} from '../src/import/inspect-csv-stream';

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

async function* chunksOf(chunks: readonly CsvImportChunk[]) {
  yield* chunks;
}

function trackedSource(chunks: readonly unknown[]) {
  let index = 0;
  const next = jest.fn(async (): Promise<IteratorResult<CsvImportChunk>> => index < chunks.length
    ? { done: false, value: chunks[index++] as CsvImportChunk }
    : { done: true, value: undefined });
  const close = jest.fn(async (): Promise<IteratorResult<CsvImportChunk>> => ({ done: true, value: undefined }));
  const acquire = jest.fn(() => ({ next, return: close }));
  return { source: { [Symbol.asyncIterator]: acquire }, next, close, acquire };
}

function trackedWeb(chunks: readonly CsvImportChunk[]) {
  let index = 0;
  const pull = jest.fn((controller: import('node:stream/web').ReadableStreamDefaultController<CsvImportChunk>) => {
    if (index < chunks.length) controller.enqueue(chunks[index++]);
    else controller.close();
  });
  const cancel = jest.fn((_reason?: unknown) => {});
  const stream = new WebReadableStream<CsvImportChunk>({ pull, cancel }, { highWaterMark: 0 });
  return { stream, source: stream as unknown as CsvImportSource, pull, cancel };
}

function outcome(promise: Promise<unknown>) {
  return promise.then(value => ({ status: 'fulfilled' as const, value }), reason => ({ status: 'rejected' as const, reason }));
}

// Bound a broken cancellation test without depending on a producer ever settling.
function promptly<T>(promise: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Inspection did not settle after cancellation')), 1000);
    promise.then(value => { clearTimeout(timer); resolve(value); }, reason => { clearTimeout(timer); reject(reason); });
  });
}

describe('inspectCsvStream incremental import contract', () => {
  test('matches the complete synchronous report at every string split boundary', async () => {
    const fixtures = [
      '\uFEFF id ,note,enabled\r\n001,"one, two ""quoted""\r\nnext",true\r\n2,end,FALSE',
      '\r\nid,name\r\n1\r\n2,B,extra\r\n3,C\r\n',
      'id, id \n1,2\n3,4',
      'id,note\n1,ok\n2,"one\ntwo',
      'id\na"b\nprivate',
      ''
    ];
    const options: CsvImportOptions = { parseNumbers: true, parseBooleans: true, previewRows: 2 };
    for (const csv of fixtures) {
      const expected = inspectCsv(csv, options);
      for (let split = 0; split <= csv.length; split++) {
        expect(await inspectCsvStream(chunksOf([csv.slice(0, split), csv.slice(split)]), options)).toEqual(expected);
      }
    }
  });

  test('handles one-code-unit text chunks, empty chunks, split surrogate pairs and split CRLF quotes', async () => {
    const csv = '\uFEFFid,note\r\n1,"\uD83D\uDE00\r\n""quoted"""\r\n2,\uFEFFend';
    const chunks: string[] = [''];
    for (let index = 0; index < csv.length; index++) chunks.push(csv[index], '');
    expect(await inspectCsvStream(chunksOf(chunks), { trim: false, chunkSize: 1 }))
      .toEqual(inspectCsv(csv, { trim: false }));
  });

  test('preserves sync option, quota and diagnostic context parity across text chunks', async () => {
    const fixtures: [string, CsvImportOptions][] = [
      [' id ;enabled\r\n 12 ;true\r\n13;FALSE', { delimiter: ';', renameMap: { id: 'ID' }, requiredColumns: ['ID'], parseNumbers: true, parseBooleans: true }],
      ['id,name\n1\n2,B\n3,C', { previewRows: 1, maxErrors: 1 }],
      ['id\n1\n\r\n"unterminated', { maxRows: 1 }],
      ['id\n"a"b and later context\nprivate', {}],
      ['id\n"a""b"', { maxFieldLength: 2 }],
      ['a,b\n1,2\r\n', { maxRecordLength: 3 }],
      ['id\n1\n2\n', { previewRows: 0 }]
    ];
    for (const [csv, options] of fixtures) {
      expect(await inspectCsvStream(chunksOf(csv.split('')), options)).toEqual(inspectCsv(csv, options));
    }
  });

  test('decodes real UTF-8 bytes one at a time, retaining embedded BOM and emoji', async () => {
    const csv = '\uFEFFid,note\r\n1,"caf\u00E9 \uD83D\uDE00\r\n""quoted"""\r\n2,\uFEFFend';
    const bytes = Buffer.from(csv, 'utf8');
    const chunks = Array.from(bytes, value => Uint8Array.of(value));
    expect(await inspectCsvStream(chunksOf(chunks), { trim: false, chunkSize: 1 }))
      .toEqual(inspectCsv(csv, { trim: false }));
  });

  test('matches sync at every UTF-8 byte split, including BOM and four-byte characters', async () => {
    const csv = '\uFEFFid,note\r\n1,"\uD83D\uDE00,\u00E9"\r\n2,"a""b"';
    const bytes = Buffer.from(csv);
    for (let split = 0; split <= bytes.length; split++) {
      expect(await inspectCsvStream(chunksOf([bytes.subarray(0, split), bytes.subarray(split)])))
        .toEqual(inspectCsv(csv));
    }
  });

  test('accepts Node Readable async iteration and only decodes Uint8Array view bytes', async () => {
    const csv = 'id,note\r\n1,\uD83D\uDE00\r\n2,caf\u00E9';
    const wrapped = Buffer.from(`ignored${csv}ignored`);
    const bytes = new Uint8Array(wrapped.buffer, wrapped.byteOffset + 7, Buffer.byteLength(csv));
    const source = Readable.from([bytes.subarray(0, 15), Buffer.from(bytes.subarray(15))]);
    expect(await inspectCsvStream(source)).toEqual(inspectCsv(csv));
    expect(source.readableEnded).toBe(true);
  });

  test('reads native Blob and File only through bounded slices, never whole-file convenience methods', async () => {
    const csv = '\uFEFFid,note\r\n1,\uD83D\uDE00\r\n2,caf\u00E9';
    for (const blob of [new NodeBlob([csv]), new NodeFile([csv], 'import.csv', { type: 'text/csv' })]) {
      const wholeText = jest.spyOn(blob, 'text').mockRejectedValue(new Error('whole .text() forbidden'));
      const wholeBytes = jest.spyOn(blob, 'arrayBuffer').mockRejectedValue(new Error('whole .arrayBuffer() forbidden'));
      const stream = jest.spyOn(blob, 'stream').mockImplementation(() => { throw new Error('Blob stream forbidden'); });
      const slices: ReturnType<typeof jest.spyOn>[] = [];
      const slice = jest.spyOn(blob, 'slice').mockImplementation((start, end, type) => {
        const part = NodeBlob.prototype.slice.call(blob, start, end, type);
        slices.push(jest.spyOn(part, 'arrayBuffer'));
        return part;
      });
      const progress: CsvImportProgress[] = [];
      expect(await inspectCsvStream(blob as unknown as CsvImportSource, {
        chunkSize: 3, onProgress: event => { progress.push(event); }
      })).toEqual(inspectCsv(csv));
      expect(wholeText).not.toHaveBeenCalled();
      expect(wholeBytes).not.toHaveBeenCalled();
      expect(stream).not.toHaveBeenCalled();
      expect(slice).toHaveBeenCalledTimes(Math.ceil(blob.size / 3));
      expect(slice.mock.calls.map(([start, end]) => [start, end]))
        .toEqual(Array.from({ length: Math.ceil(blob.size / 3) }, (_, index) => [index * 3, index * 3 + 3]));
      expect(slices.every(read => read.mock.calls.length === 1)).toBe(true);
      expect(progress.every(event => event.totalBytes === blob.size)).toBe(true);
      expect(progress[progress.length - 1]).toMatchObject({ bytesRead: blob.size, done: true });
    }
  });

  test('uses 64 KiB Blob reads by default and accepts both inclusive chunkSize endpoints', async () => {
    const blob = new NodeBlob(['id\n', 'x\n'.repeat(32768)]);
    const slice = jest.spyOn(blob, 'slice');
    const report = await inspectCsvStream(blob as unknown as CsvImportSource, { previewRows: 0 });
    expect(report.meta.recordsRead).toBe(32768);
    expect(slice.mock.calls.map(([start, end]) => [start, end])).toEqual([[0, 65536], [65536, 131072]]);
    for (const chunkSize of [1, 1048576]) {
      expect(await inspectCsvStream(new NodeBlob(['id\n1']) as unknown as CsvImportSource, { chunkSize }))
        .toEqual(inspectCsv('id\n1'));
    }
  });

  test('rejects unsupported sources and invalid iterator acquisition', async () => {
    for (const source of [null, undefined, 'id\n1', {}, ['id\n1'], new Uint8Array([1]),
      { [Symbol.asyncIterator]: () => null }, { [Symbol.asyncIterator]: () => ({}) }]) {
      await expect(inspectCsvStream(source as unknown as CsvImportSource)).rejects.toBeInstanceOf(TypeError);
    }
  });

  test('rejects unknown chunk values and requests iterable cleanup exactly once', async () => {
    for (const chunk of [null, undefined, 1, {}, new ArrayBuffer(2), new DataView(new ArrayBuffer(2)), new Uint16Array([1])]) {
      const source = trackedSource(['id\n', chunk, 'must not read']);
      await expect(inspectCsvStream(source.source)).rejects.toBeInstanceOf(TypeError);
      expect(source.next).toHaveBeenCalledTimes(2);
      expect(source.close).toHaveBeenCalledTimes(1);
    }
  });

  test('rejects mixed text/binary kinds, including an empty byte chunk establishing binary kind', async () => {
    for (const chunks of [[Buffer.from('id\n'), '1'], ['id\n', Uint8Array.of(49)], [new Uint8Array(), 'id\n1']]) {
      const source = trackedSource(chunks);
      await expect(inspectCsvStream(source.source)).rejects.toThrow(/mix/i);
      expect(source.close).toHaveBeenCalledTimes(1);
    }
    expect(await inspectCsvStream(chunksOf([new Uint8Array(), Buffer.from('id\n1'), new Uint8Array()])))
      .toEqual(inspectCsv('id\n1'));
  });

  test('validates stream and CSV options before acquiring or pulling a source', async () => {
    const invalid: [unknown, typeof TypeError | typeof RangeError][] = [
      [null, TypeError], [[], TypeError], [1, TypeError],
      [{ previewRow: 2 }, TypeError], [{ onProgress: true }, TypeError], [{ signal: {} }, TypeError],
      [{ signal: null }, TypeError], [{ trim: 'true' }, TypeError], [{ delimiter: ',;' }, TypeError],
      [{ previewRows: -1 }, RangeError], [{ maxErrors: 0 }, RangeError],
      [{ [Symbol('unknown')]: true }, TypeError],
      [Object.defineProperty({}, 'unknown', { value: true }), TypeError],
      [Object.defineProperty({}, 'trim', { value: 'true' }), TypeError],
      [Object.defineProperty({}, Symbol('unknown'), { value: true }), TypeError]
    ];
    for (const chunkSize of [0, -1, 1.5, 1048577, Infinity, NaN, '3', null]) invalid.push([{ chunkSize }, RangeError]);
    for (const [options, error] of invalid) {
      const source = trackedSource(['id\n1']);
      await expect(inspectCsvStream(source.source, options as CsvImportStreamOptions)).rejects.toBeInstanceOf(error);
      expect(source.acquire).not.toHaveBeenCalled();
      expect(source.next).not.toHaveBeenCalled();
    }
  });

  test('treats malformed UTF-8 as a rejected source failure rather than a CSV issue report', async () => {
    for (const invalid of [[0xFF], [0xC0, 0xAF], [0xED, 0xA0, 0x80], [0xF4, 0x90, 0x80, 0x80]]) {
      const source = trackedSource([Buffer.from('id\n'), Uint8Array.from(invalid), Buffer.from('\nnever')]);
      await expect(inspectCsvStream(source.source, { chunkSize: 1 })).rejects.toMatchObject({ name: 'TypeError' });
      expect(source.next).toHaveBeenCalledTimes(2);
      expect(source.close).toHaveBeenCalledTimes(1);
    }
  });

  test('flushes the UTF-8 decoder at EOF and rejects an incomplete multibyte tail', async () => {
    const source = trackedSource([Buffer.from('id\n'), Uint8Array.of(0xF0, 0x9F, 0x98)]);
    const onProgress = jest.fn((_event: CsvImportProgress) => {});
    await expect(inspectCsvStream(source.source, { onProgress })).rejects.toMatchObject({ name: 'TypeError' });
    expect(source.next).toHaveBeenCalledTimes(3);
    expect(source.close).not.toHaveBeenCalled();
    expect(onProgress.mock.calls.every(([event]) => !event.done)).toBe(true);
  });

  test('resolves CSV syntax failures as sync-equivalent reports and cancels an unread Web source once', async () => {
    const csv = 'id\na"b has bounded context\nnever';
    const source = trackedWeb([csv, 'do not pull']);
    expect(await inspectCsvStream(source.source)).toEqual(inspectCsv(csv));
    expect(source.cancel).toHaveBeenCalledTimes(1);
    expect(source.pull).toHaveBeenCalledTimes(1);
    expect(source.stream.locked).toBe(false);
    expect(await inspectCsvStream(chunksOf(['id\n"unterminated'])))
      .toEqual(inspectCsv('id\n"unterminated'));
  });

  test('rejects an already-aborted signal without acquiring a reader, iterator or Blob slice', async () => {
    const controller = new AbortController();
    const reason = { stop: 'before acquisition' };
    controller.abort(reason);
    const iterable = trackedSource(['id\n1']);
    const web = trackedWeb(['id\n1']);
    const getReader = jest.spyOn(web.stream, 'getReader');
    const blob = new NodeBlob(['id\n1']);
    const slice = jest.spyOn(blob, 'slice');
    const onProgress = jest.fn((_event: CsvImportProgress) => {});
    for (const source of [iterable.source, web.source, blob as unknown as CsvImportSource]) {
      await expect(inspectCsvStream(source, { signal: controller.signal, onProgress })).rejects.toBe(reason);
    }
    expect(iterable.acquire).not.toHaveBeenCalled();
    expect(getReader).not.toHaveBeenCalled();
    expect(web.pull).not.toHaveBeenCalled();
    expect(slice).not.toHaveBeenCalled();
    expect(onProgress).not.toHaveBeenCalled();
  });

  test('aborts a pending Web read immediately, preserving cancellation reason and releasing its lock', async () => {
    const controller = new AbortController();
    const entered = deferred();
    const cancellation = deferred();
    const cancel = jest.fn((_reason: unknown) => cancellation.promise);
    const stream = new WebReadableStream<CsvImportChunk>({ pull() { entered.resolve(); }, cancel }, { highWaterMark: 0 });
    const reason = new Error('pending read aborted');
    const result = outcome(inspectCsvStream(stream as unknown as CsvImportSource, { signal: controller.signal }));
    await entered.promise;
    controller.abort(reason);
    try {
      expect(await promptly(result)).toEqual({ status: 'rejected', reason });
      expect(cancel).toHaveBeenCalledTimes(1);
      expect(cancel).toHaveBeenCalledWith(reason);
      expect(stream.locked).toBe(false);
    } finally { cancellation.resolve(); }
  });

  test('aborts while a progress callback is pending without waiting for or replaying that callback', async () => {
    const controller = new AbortController();
    const entered = deferred();
    const callback = deferred();
    const source = trackedWeb(['id\n', '1\n']);
    const onProgress = jest.fn(() => { entered.resolve(); return callback.promise; });
    const reason = { stop: 'callback blocked' };
    const result = outcome(inspectCsvStream(source.source, { signal: controller.signal, onProgress }));
    await entered.promise;
    controller.abort(reason);
    try {
      expect(await promptly(result)).toEqual({ status: 'rejected', reason });
      expect(source.cancel).toHaveBeenCalledTimes(1);
      expect(source.cancel).toHaveBeenCalledWith(reason);
      expect(source.pull).toHaveBeenCalledTimes(1);
      expect(source.stream.locked).toBe(false);
      expect(onProgress).toHaveBeenCalledTimes(1);
    } finally { callback.reject(new Error('late callback rejection must remain observed')); }
  });

  test('requests return on a stubborn async producer but does not await its uninterruptible work on abort', async () => {
    const controller = new AbortController();
    const entered = deferred();
    const pending = deferred<IteratorResult<CsvImportChunk>>();
    const closing = deferred<IteratorResult<CsvImportChunk>>();
    const next = jest.fn(() => { entered.resolve(); return pending.promise; });
    const close = jest.fn(() => closing.promise);
    const source = { [Symbol.asyncIterator]: () => ({ next, return: close }) };
    const reason = new Error('producer cannot be forced to finish');
    const result = outcome(inspectCsvStream(source, { signal: controller.signal }));
    await entered.promise;
    controller.abort(reason);
    try {
      expect(await promptly(result)).toEqual({ status: 'rejected', reason });
      expect(next).toHaveBeenCalledTimes(1);
      expect(close).toHaveBeenCalledTimes(1);
    } finally {
      pending.resolve({ done: true, value: undefined });
      closing.reject(new Error('late return rejection must remain observed'));
    }
  });

  test('does not cancel normal Web EOF and releases the reader after one terminal progress event', async () => {
    const source = trackedWeb(['id\n', '1\n']);
    const onProgress = jest.fn((_event: CsvImportProgress) => {});
    expect(await inspectCsvStream(source.source, { onProgress })).toEqual(inspectCsv('id\n1\n'));
    expect(source.cancel).not.toHaveBeenCalled();
    expect(source.stream.locked).toBe(false);
    expect(onProgress.mock.calls.map(([event]) => event.done)).toEqual([false, false, true]);
  });

  test('does not call iterable return after normal EOF, including an empty source', async () => {
    for (const chunks of [[], ['id\n1']]) {
      const source = trackedSource(chunks);
      expect(await inspectCsvStream(source.source)).toEqual(inspectCsv(chunks.join('')));
      expect(source.next).toHaveBeenCalledTimes(chunks.length + 1);
      expect(source.close).not.toHaveBeenCalled();
    }
  });

  test('closes an iterable once at maxErrors without draining following records', async () => {
    let reads = 0;
    const next = jest.fn(async (): Promise<IteratorResult<CsvImportChunk>> => {
      reads++;
      if (reads > 5) throw new Error('error quota must not drain the source');
      return { done: false, value: reads === 1 ? 'id,name\n' : `${reads}\n` };
    });
    const close = jest.fn(async (): Promise<IteratorResult<CsvImportChunk>> => ({ done: true, value: undefined }));
    const report = await inspectCsvStream({ [Symbol.asyncIterator]: () => ({ next, return: close }) }, { maxErrors: 2 });
    expect(report.errors.map(issue => issue.code)).toEqual(['FIELD_COUNT_MISMATCH', 'FIELD_COUNT_MISMATCH']);
    expect(report.meta).toMatchObject({ recordsRead: 2, invalidRows: 2, complete: false, errorsTruncated: true });
    expect(reads).toBeLessThanOrEqual(4);
    expect(close).toHaveBeenCalledTimes(1);
  });

  test('cancels a Web source once on row/error quotas and never requests unrelated later chunks', async () => {
    const fixtures: [string, CsvImportOptions][] = [
      ['id\n1\n2\n', { maxRows: 1 }],
      ['id,name\n1\n2,B\n', { maxErrors: 1 }]
    ];
    for (const [csv, options] of fixtures) {
      const source = trackedWeb([csv, 'never read', 'nor this']);
      const onProgress = jest.fn((_event: CsvImportProgress) => {});
      expect(await inspectCsvStream(source.source, { ...options, onProgress })).toEqual(inspectCsv(csv, options));
      expect(source.pull).toHaveBeenCalledTimes(1);
      expect(source.cancel).toHaveBeenCalledTimes(1);
      expect(source.stream.locked).toBe(false);
      expect(onProgress.mock.calls.filter(([event]) => event.done)).toHaveLength(1);
    }
  });

  test('reports monotonic byte/UTF-16/record progress and exactly one terminal event', async () => {
    const csv = '\uFEFFid,note\r\n1,\uD83D\uDE00\r\n2,caf\u00E9';
    const bytes = Buffer.from(csv);
    const chunks = Array.from(bytes, value => Uint8Array.of(value));
    const events: CsvImportProgress[] = [];
    await inspectCsvStream(chunksOf(chunks), { onProgress: event => { events.push(event); } });
    expect(events).toHaveLength(bytes.length + 1);
    for (let index = 0; index < events.length; index++) {
      const event = events[index];
      expect(event.bytesRead).toBe(Math.min(index + 1, bytes.length));
      expect(event).not.toHaveProperty('totalBytes');
      if (index > 0) {
        expect(event.charactersRead).toBeGreaterThanOrEqual(events[index - 1].charactersRead);
        expect(event.recordsRead).toBeGreaterThanOrEqual(events[index - 1].recordsRead);
      }
    }
    expect(events.filter(event => event.done)).toHaveLength(1);
    expect(events[events.length - 1]).toEqual({ bytesRead: bytes.length, charactersRead: csv.length, recordsRead: 2, done: true });
  });

  test('counts text progress in UTF-16 units with zero bytes and no invented totalBytes', async () => {
    const events: CsvImportProgress[] = [];
    const csv = 'id\n\uD83D\uDE00\n';
    await inspectCsvStream(chunksOf(['id\n', '\uD83D', '\uDE00\n']), { onProgress: event => { events.push(event); } });
    expect(events.map(event => event.charactersRead)).toEqual([3, 4, csv.length, csv.length]);
    expect(events.every(event => event.bytesRead === 0 && !('totalBytes' in event))).toBe(true);
    expect(events[events.length - 1]).toMatchObject({ recordsRead: 1, done: true });
  });

  test('awaits each callback before the next iterator pull, with no hidden source preload', async () => {
    const entered = deferred();
    const gate = deferred();
    let blocked = false;
    let index = 0;
    const chunks = ['id\n', '1\n', '2\n'];
    const next = jest.fn(async (): Promise<IteratorResult<CsvImportChunk>> => {
      if (blocked) throw new Error('next() called before progress callback released backpressure');
      return index < chunks.length ? { done: false, value: chunks[index++] } : { done: true, value: undefined };
    });
    const onProgress = jest.fn(async (_event: CsvImportProgress) => {
      if (index === 1) {
        blocked = true;
        entered.resolve();
        await gate.promise;
        blocked = false;
      }
    });
    const inspection = inspectCsvStream({ [Symbol.asyncIterator]: () => ({ next }) }, { onProgress });
    const result = outcome(inspection);
    await entered.promise;
    await Promise.resolve();
    expect(next).toHaveBeenCalledTimes(1);
    gate.resolve();
    expect(await result).toEqual({ status: 'fulfilled', value: inspectCsv(chunks.join('')) });
    expect(onProgress).toHaveBeenCalledTimes(4);
  });

  test('does not resolve before the terminal async progress callback finishes', async () => {
    const entered = deferred();
    const gate = deferred();
    let settled = false;
    const onProgress = jest.fn(async (event: CsvImportProgress) => {
      if (event.done) { entered.resolve(); await gate.promise; }
    });
    const inspection = inspectCsvStream(chunksOf(['id\n1']), { onProgress });
    void inspection.then(() => { settled = true; });
    await entered.promise;
    expect(settled).toBe(false);
    expect(onProgress.mock.calls.map(([event]) => event.done)).toEqual([false, true]);
    gate.resolve();
    expect(await inspection).toEqual(inspectCsv('id\n1'));
    expect(settled).toBe(true);
  });

  test('awaits Blob progress before another bounded slice and stops Blob reads at the row quota', async () => {
    const blob = new NodeBlob(['id\n1\n2\n', 'x\n'.repeat(100)]);
    const slice = jest.spyOn(blob, 'slice');
    const entered = deferred();
    const gate = deferred();
    const onProgress = jest.fn(async (_event: CsvImportProgress) => {
      if (onProgress.mock.calls.length === 1) { entered.resolve(); await gate.promise; }
    });
    const result = outcome(inspectCsvStream(blob as unknown as CsvImportSource, { chunkSize: 8, onProgress }));
    await entered.promise;
    await Promise.resolve();
    expect(slice).toHaveBeenCalledTimes(1);
    gate.resolve();
    expect(await result).toEqual({ status: 'fulfilled', value: inspectCsv('id\n1\n2\n' + 'x\n'.repeat(100)) });
    expect(slice).toHaveBeenCalledTimes(Math.ceil(blob.size / 8));
    slice.mockClear();
    const report = await inspectCsvStream(blob as unknown as CsvImportSource, { chunkSize: 8, maxRows: 1 });
    expect(report).toEqual(inspectCsv('id\n1\n2\n', { maxRows: 1 }));
    expect(slice).toHaveBeenCalledTimes(1);
  });

  test('never retries throwing or rejecting progress callbacks and preserves their exact rejection values', async () => {
    for (const reason of [new Error('callback failed'), { code: 'callback' }, undefined]) {
      for (const asynchronous of [false, true]) {
        const source = trackedSource(['id\n', 'must not read']);
        source.close.mockRejectedValue(new Error('cleanup must not replace the callback failure'));
        const onProgress = jest.fn(() => {
          if (asynchronous) return Promise.reject(reason);
          throw reason;
        });
        expect(await outcome(inspectCsvStream(source.source, { onProgress }))).toEqual({ status: 'rejected', reason });
        expect(onProgress).toHaveBeenCalledTimes(1);
        expect(source.next).toHaveBeenCalledTimes(1);
        expect(source.close).toHaveBeenCalledTimes(1);
      }
    }
  });

  test('cancels and unlocks a Web reader on callback failure, even when the callback throws undefined', async () => {
    for (const reason of [new Error('callback failure'), undefined]) {
      const source = trackedWeb(['id\n', 'must not read']);
      source.cancel.mockImplementation(() => { throw new Error('cancel must not replace the callback failure'); });
      const onProgress = jest.fn(() => { throw reason; });
      expect(await outcome(inspectCsvStream(source.source, { onProgress }))).toEqual({ status: 'rejected', reason });
      expect(source.cancel).toHaveBeenCalledTimes(1);
      expect(source.cancel).toHaveBeenCalledWith(reason);
      expect(source.pull).toHaveBeenCalledTimes(1);
      expect(source.stream.locked).toBe(false);
      expect(onProgress).toHaveBeenCalledTimes(1);
    }
  });

  test('does not replay a failed terminal callback or close an already-exhausted source', async () => {
    const reason = new Error('terminal callback failed');
    const source = trackedSource(['id\n1']);
    const onProgress = jest.fn((event: CsvImportProgress) => event.done ? Promise.reject(reason) : undefined);
    await expect(inspectCsvStream(source.source, { onProgress })).rejects.toBe(reason);
    expect(onProgress.mock.calls.map(([event]) => event.done)).toEqual([false, true]);
    expect(source.close).not.toHaveBeenCalled();
    expect(source.next).toHaveBeenCalledTimes(2);
  });

  test('preserves producer failure when iterable return also fails, without reporting terminal success', async () => {
    const reason = new Error('producer failure');
    const next = jest.fn(async (): Promise<IteratorResult<CsvImportChunk>> => { throw reason; });
    const close = jest.fn(async (): Promise<IteratorResult<CsvImportChunk>> => { throw new Error('cleanup failure'); });
    const onProgress = jest.fn((_event: CsvImportProgress) => {});
    await expect(inspectCsvStream({ [Symbol.asyncIterator]: () => ({ next, return: close }) }, { onProgress })).rejects.toBe(reason);
    expect(next).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    expect(onProgress).not.toHaveBeenCalled();
  });

  test('releases an errored real Web reader and preserves the original read error', async () => {
    const reason = new Error('Web source failure');
    const cancel = jest.fn((_reason?: unknown) => {});
    const stream = new WebReadableStream<CsvImportChunk>({ pull(controller) { controller.error(reason); }, cancel }, { highWaterMark: 0 });
    await expect(inspectCsvStream(stream as unknown as CsvImportSource)).rejects.toBe(reason);
    expect(stream.locked).toBe(false);
    expect(cancel).not.toHaveBeenCalled();
  });

  test('inspects 20,000 generated records without retaining rows when previewRows is zero', async () => {
    let produced = 0;
    let finished = false;
    async function* rows() {
      try {
        yield 'id,note\n';
        for (let index = 0; index < 20000; index++) {
          produced++;
          yield `${index},generated row ${index}\n`;
        }
      } finally { finished = true; }
    }
    const report = await inspectCsvStream(rows(), { previewRows: 0 });
    expect(produced).toBe(20000);
    expect(finished).toBe(true);
    expect(report.data).toEqual([]);
    expect(report.preview).toEqual([]);
    expect(report.errors).toEqual([]);
    expect(report.meta).toMatchObject({ recordsRead: 20000, validRows: 20000, invalidRows: 0, previewTruncated: true, complete: true });
    expect(JSON.stringify(report).length).toBeLessThan(1000);
  });

  test('bounds contextual lookahead at a row quota instead of reading an enormous following record', async () => {
    let reads = 0;
    const next = jest.fn(async (): Promise<IteratorResult<CsvImportChunk>> => {
      reads++;
      if (reads > 165) throw new Error('quota lookahead exceeded bounded diagnostic context');
      return { done: false, value: reads === 1 ? 'id\n1\n' : 'z' };
    });
    const close = jest.fn(async (): Promise<IteratorResult<CsvImportChunk>> => ({ done: true, value: undefined }));
    const report = await inspectCsvStream({ [Symbol.asyncIterator]: () => ({ next, return: close }) }, { maxRows: 1 });
    expect(report.errors).toHaveLength(1);
    expect(report.errors[0]).toMatchObject({ code: 'MAX_ROWS_EXCEEDED', line: 3, rowIndex: 2, context: 'z'.repeat(160) });
    expect(report.meta).toMatchObject({ recordsRead: 1, complete: false });
    expect(reads).toBeLessThanOrEqual(162);
    expect(close).toHaveBeenCalledTimes(1);
  });
});
