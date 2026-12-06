import { afterEach, describe, expect, jest, test } from '@jest/globals';
import { EventEmitter } from 'events';
import * as fs from 'fs';
import * as path from 'path';
import { csvToJson } from '../csv-to-json';
import { jsonToCsv } from '../json-to-csv';
import type { WorkerTaskMessage } from '../src/workers/parser-worker';
import {
  parallelCsvToJson,
  parallelJsonToCsv,
  planConcurrency,
  splitCsvIntoChunks,
  type ParallelizeOptions
} from '../src/workers/parallelize';

type Progress = { processed: number; total: number; percentage: number };
const describeIfBuilt = fs.existsSync(path.join(__dirname, '..', 'dist', '_worker.cjs.js')) ? describe : describe.skip;

afterEach(() => jest.restoreAllMocks());

describe('Node async orchestration controls', () => {
  test.each([
    { concurrency: NaN }, { concurrency: Infinity }, { concurrency: -1 }, { concurrency: 1.5 },
    { concurrency: '2' }, { concurrency: null },
    { chunkSize: 0 }, { chunkSize: -1 }, { chunkSize: NaN }, { chunkSize: Infinity }, { chunkSize: 1.5 },
    { chunkSize: '2' }, { chunkSize: null }, { onProgress: null }, { onProgress: 1 }, { useWorkers: 'yes' }
  ])('validates controls before disabled-worker/threshold fallback: %j', async (invalid) => {
    const controls = { useWorkers: false, ...invalid } as unknown as ParallelizeOptions;
    const sync = jest.fn(() => 'unexpected');
    expect(() => planConcurrency(0, 'jsonRows', controls)).toThrow(expect.objectContaining({ code: 'CONFIGURATION_ERROR' }));
    await expect(parallelJsonToCsv([], {}, controls, sync)).rejects.toMatchObject({ code: 'CONFIGURATION_ERROR' });
    await expect(parallelCsvToJson('', {}, controls, sync)).rejects.toMatchObject({ code: 'CONFIGURATION_ERROR' });
    expect(sync).not.toHaveBeenCalled();
  });

  test.each([
    { useWorkers: false, concurrency: 2 },
    { concurrency: 1 },
    { concurrency: 2 }
  ])('reports one terminal row/byte event after fallback succeeds: %j', async (controls) => {
    const rows = [{ a: 'A' }, { b: 'B' }];
    const csv = 'id,note\r\n1,"caf\u00e9\nline"\r\n2,\ud83d\ude80';
    const events: Progress[] = [];
    const onProgress = (event: Progress) => {
      events.push(event);
    };
    expect(await parallelJsonToCsv(rows, {}, { ...controls, onProgress }, input => jsonToCsv(input)))
      .toBe(jsonToCsv(rows));
    expect(events).toEqual([{ processed: 2, total: 2, percentage: 100 }]);
    events.length = 0;
    expect(await parallelCsvToJson(csv, {}, { ...controls, onProgress }, input => csvToJson(input)))
      .toEqual(csvToJson(csv));
    const bytes = Buffer.byteLength(csv, 'utf8');
    expect(bytes).toBeGreaterThan(csv.length);
    expect(events).toEqual([{ processed: bytes, total: bytes, percentage: 100 }]);
  });

  test('awaits asynchronous fallback before terminal progress and awaits the callback', async () => {
    const order: string[] = [];
    const result = await parallelJsonToCsv([{ a: 'A' }], {}, {
      useWorkers: false,
      onProgress: async () => {
        await Promise.resolve();
        order.push('progress');
      }
    }, async () => {
      await Promise.resolve();
      order.push('converted');
      return 'result';
    });
    expect(result).toBe('result');
    expect(order).toEqual(['converted', 'progress']);
  });

  test('empty successful inputs report terminal 100 without division by zero', async () => {
    const onProgress = jest.fn<(_event: Progress) => void>();
    expect(await parallelJsonToCsv([], {}, { onProgress }, input => jsonToCsv(input))).toBe('');
    expect(await parallelCsvToJson('', {}, { onProgress }, input => csvToJson(input))).toEqual([]);
    expect(onProgress.mock.calls).toEqual([
      [{ processed: 0, total: 0, percentage: 100 }],
      [{ processed: 0, total: 0, percentage: 100 }]
    ]);
  });

  test('failed fallback never claims terminal progress', async () => {
    const onProgress = jest.fn<(_event: Progress) => void>();
    const failure = new Error('conversion failed');
    await expect(parallelJsonToCsv([], {}, { onProgress }, () => {
      throw failure;
    })).rejects.toBe(failure);
    await expect(parallelCsvToJson('', {}, { onProgress }, async () => {
      throw failure;
    })).rejects.toBe(failure);
    expect(onProgress).not.toHaveBeenCalled();
  });

  test('does not claim completion for a lazy CSV iterator that has not been consumed', async () => {
    const sync = jest.fn(() => csvToJson('id\n1', { fastPathMode: 'stream' }));
    const onProgress = jest.fn<(_event: Progress) => void>();
    await expect(parallelCsvToJson('id\n1', { fastPathMode: 'stream' }, {
      useWorkers: false, onProgress
    }, sync)).rejects.toMatchObject({ code: 'CONFIGURATION_ERROR' });
    expect(sync).not.toHaveBeenCalled();
    expect(onProgress).not.toHaveBeenCalled();
  });

  test('fallback callback exceptions reject without rerunning conversion', async () => {
    const failure = new Error('progress failed');
    const sync = jest.fn(() => 'result');
    const onProgress = jest.fn(() => {
      throw failure;
    });
    await expect(parallelJsonToCsv([], {}, { onProgress }, sync)).rejects.toBe(failure);
    expect(sync).toHaveBeenCalledTimes(1);
    expect(onProgress).toHaveBeenCalledTimes(1);
  });

  test.each([
    { useWorkers: false, concurrency: 2 },
    { concurrency: 1 },
    { concurrency: 2 }
  ])('explicit chunkSize is rejected when fallback cannot honor it: %j', async (controls) => {
    const sync = jest.fn(() => 'unexpected');
    const onProgress = jest.fn<(_event: Progress) => void>();
    await expect(parallelJsonToCsv([{ a: 'A' }], {}, {
      ...controls, chunkSize: 1, onProgress
    }, sync)).rejects.toMatchObject({ code: 'CONFIGURATION_ERROR' });
    await expect(parallelCsvToJson('a\nA', {}, {
      ...controls, chunkSize: 1, onProgress
    }, sync)).rejects.toMatchObject({ code: 'CONFIGURATION_ERROR' });
    expect(sync).not.toHaveBeenCalled();
    expect(onProgress).not.toHaveBeenCalled();
  });

  test.each([{ schema: {} }, { strict: true }, { maxRows: 2 }, { hooks: {} }, { transform: () => ({}) }, { cache: {} }, { onError: 'skip' }])(
    'preserves global CSV diagnostics or explicitly rejects chunking: %j', async (options) => {
      const csv = 'id,note\n1,"first\nline"\n2,next\n3,last';
      const events: Progress[] = [];
      const sync = jest.fn(() => [{ marker: 'global' }]);
      const controls = { concurrency: 2, csvThresholdBytes: 1, onProgress: (event: Progress) => {
        events.push(event);
      } };
      await expect(parallelCsvToJson(csv, options, controls, sync)).resolves.toEqual([{ marker: 'global' }]);
      expect(sync).toHaveBeenCalledWith(csv, options);
      expect(events).toEqual([{ processed: Buffer.byteLength(csv), total: Buffer.byteLength(csv), percentage: 100 }]);
      sync.mockClear();
      await expect(parallelCsvToJson(csv, options, { ...controls, chunkSize: 4 }, sync))
        .rejects.toMatchObject({ code: 'CONFIGURATION_ERROR' });
      expect(sync).not.toHaveBeenCalled();
    }
  );

  test('CSV byte targets never split a multibyte character, CRLF or quoted multiline record', () => {
    const csv = 'id,note\r\n1,"\u00e9\ud83d\ude80\r\nquoted ""text"""\r\n2,\u00e9\r\n3,done';
    const chunks = splitCsvIntoChunks(csv, 2, true, 6);
    expect(chunks.length).toBe(3);
    expect(chunks[0]).toBe('id,note\r\n1,"\u00e9\ud83d\ude80\r\nquoted ""text"""\r\n');
    expect(chunks.map((chunk, idx) => idx === 0 ? chunk : chunk.slice('id,note\r\n'.length)).join('')).toBe(csv);
  });

  test('delimiter autodetection stays global rather than being rerun on independent chunks', async () => {
    const csv = 'id,note\n1,one\n2,two\n3,three';
    const sync = jest.fn(() => csvToJson(csv));
    await expect(parallelCsvToJson(csv, {}, { concurrency: 2, csvThresholdBytes: 1 }, sync)).resolves.toEqual(csvToJson(csv));
    expect(sync).toHaveBeenCalledTimes(1);
    sync.mockClear();
    await expect(parallelCsvToJson(csv, {}, { concurrency: 2, csvThresholdBytes: 1, chunkSize: 4 }, sync))
      .rejects.toMatchObject({ code: 'CONFIGURATION_ERROR' });
    expect(sync).not.toHaveBeenCalled();
  });
});

describeIfBuilt('Node async actual worker chunk contracts', () => {
  test.each([{}, { includeHeaders: false }, { rfc4180Compliant: false }])(
    'honors JSON row chunkSize and byte parity: %j', async (options) => {
      const rows = Array.from({ length: 7 }, (_, id) => ({ id, note: `"row,${id}"\nsecond` }));
      const events: Progress[] = [];
      const sync = jest.fn(() => jsonToCsv(rows, options));
      expect(await parallelJsonToCsv(rows, options, {
        concurrency: 2, jsonRowThreshold: 1, chunkSize: 2,
        onProgress: event => {
          events.push(event);
        }
      }, sync)).toBe(jsonToCsv(rows, options));
      expect(sync).not.toHaveBeenCalled();
      expect(events).toHaveLength(4);
      let completed = 0;
      for (const event of events) {
        expect(event.processed - completed).toBeGreaterThan(0);
        expect(event.processed - completed).toBeLessThanOrEqual(2);
        expect(event.percentage).toBe(event.processed / 7 * 100);
        expect(event.total).toBe(7);
        completed = event.processed;
      }
      expect(events[events.length - 1]).toEqual({ processed: 7, total: 7, percentage: 100 });
    }
  );

  test('reports UTF-8 bytes once per completed CSV chunk without repeated-header inflation', async () => {
    const csv = 'id,note\r\n1,"caf\u00e9\nquoted ""text"""\r\n2,\ud83d\ude80\r\n3,last';
    const options = { delimiter: ',', parseNumbers: true };
    const events: Progress[] = [];
    const sync = jest.fn(() => csvToJson(csv, options));
    expect(await parallelCsvToJson(csv, options, {
      concurrency: 2, csvThresholdBytes: 1, chunkSize: 5,
      onProgress: event => {
        events.push(event);
      }
    }, sync)).toEqual(csvToJson(csv, options));
    expect(sync).not.toHaveBeenCalled();
    expect(events).toHaveLength(3);
    const total = Buffer.byteLength(csv);
    let completed = 0;
    for (const event of events) {
      expect(event.processed).toBeGreaterThan(completed);
      expect(event.processed).toBeLessThanOrEqual(total);
      expect(event.total).toBe(total);
      expect(event.percentage).toBe(event.processed / total * 100);
      completed = event.processed;
    }
    expect(events[events.length - 1]).toEqual({ processed: total, total, percentage: 100 });
  });

  test.each([false, true])('callback rejection is never swallowed or retried (async: %s)', async (asynchronous) => {
    const failure = new Error('observer rejected progress');
    const onProgress = jest.fn(() => {
      if (asynchronous) {
        return Promise.reject(failure);
      }
      throw failure;
    });
    const sync = jest.fn(() => 'unexpected fallback');
    await expect(parallelJsonToCsv([{ a: 'A' }, { a: 'B' }, { a: 'C' }], {}, {
      concurrency: 2, jsonRowThreshold: 1, chunkSize: 1, onProgress
    }, sync)).rejects.toBe(failure);
    expect(sync).not.toHaveBeenCalled();
    expect(onProgress).toHaveBeenCalledTimes(1);
  });

  test('CSV callback exceptions also reject without fallback or another notification', async () => {
    const failure = new Error('CSV observer failed');
    const sync = jest.fn(() => []);
    const onProgress = jest.fn(() => {
      throw failure;
    });
    await expect(parallelCsvToJson('id,note\n1,"one\nline"\n2,two\n3,three', { delimiter: ',' }, {
      concurrency: 2, csvThresholdBytes: 1, chunkSize: 4, onProgress
    }, sync)).rejects.toBe(failure);
    expect(sync).not.toHaveBeenCalled();
    expect(onProgress).toHaveBeenCalledTimes(1);
  });
});

describeIfBuilt('Node async worker failure isolation', () => {
  test('serializes asynchronous observers despite out-of-order chunk completions', async () => {
    const starts: number[] = [];
    const finishes: number[] = [];
    let active = 0;
    let maxActive = 0;
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    jest.spyOn(require('worker_threads'), 'Worker').mockImplementation(() => {
      const worker = new EventEmitter() as EventEmitter & { postMessage: (_message: WorkerTaskMessage) => void; terminate: () => Promise<number> };
      worker.terminate = async () => 0;
      worker.postMessage = message => {
        const id = (message.payload as { id: number }[])[0].id;
        setTimeout(() => worker.emit('message', { ok: true, result: id === 0 ? 'id\r\n0' : String(id) }), id === 0 ? 20 : 0);
      };
      return worker;
    });
    const rows = [{ id: 0 }, { id: 1 }, { id: 2 }];
    const sync = jest.fn(() => 'unexpected');
    expect(await parallelJsonToCsv(rows, {}, {
      concurrency: 2, jsonRowThreshold: 1, chunkSize: 1,
      onProgress: async event => {
        starts.push(event.processed);
        maxActive = Math.max(maxActive, ++active);
        await new Promise(resolve => setTimeout(resolve, 5));
        active--;
        finishes.push(event.processed);
      }
    }, sync)).toBe(jsonToCsv(rows));
    expect(sync).not.toHaveBeenCalled();
    expect(maxActive).toBe(1);
    expect(starts).toEqual([1, 2, 3]);
    expect(finishes).toEqual(starts);
  });

  test('worker failure stops late callbacks and reports only terminal fallback success', async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    jest.spyOn(require('worker_threads'), 'Worker').mockImplementation(() => {
      const worker = new EventEmitter() as EventEmitter & { postMessage: (_message: WorkerTaskMessage) => void; terminate: () => Promise<number> };
      worker.terminate = async () => 0;
      worker.postMessage = message => {
        if ((message.payload as { id: number }[])[0].id === 0) {
          queueMicrotask(() => worker.emit('error', new Error('worker failed')));
        } else {
          setTimeout(() => worker.emit('message', { ok: true, result: 'late result' }), 10);
        }
      };
      return worker;
    });
    const rows = [{ id: 0 }, { id: 1 }];
    const sync = jest.fn(() => jsonToCsv(rows));
    const onProgress = jest.fn<(_event: Progress) => void>();
    await expect(parallelJsonToCsv(rows, {}, {
      concurrency: 2, jsonRowThreshold: 1, onProgress
    }, sync)).resolves.toBe(jsonToCsv(rows));
    expect(sync).toHaveBeenCalledTimes(1);
    expect(onProgress.mock.calls).toEqual([[{ processed: 2, total: 2, percentage: 100 }]]);
  });

  test('partial completion followed by worker failure never restarts progress or duplicates terminal 100', async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    jest.spyOn(require('worker_threads'), 'Worker').mockImplementation(() => {
      const worker = new EventEmitter() as EventEmitter & { postMessage: (_message: WorkerTaskMessage) => void; terminate: () => Promise<number> };
      worker.terminate = async () => 0;
      worker.postMessage = message => {
        const id = (message.payload as { id: number }[])[0].id;
        if (id === 0) {
          queueMicrotask(() => worker.emit('message', { ok: true, result: 'id\r\n0' }));
        } else {
          setTimeout(() => worker.emit('error', new Error('second chunk failed')), 10);
        }
      };
      return worker;
    });
    const rows = [{ id: 0 }, { id: 1 }];
    const sync = jest.fn(() => jsonToCsv(rows));
    const events: Progress[] = [];
    await expect(parallelJsonToCsv(rows, {}, {
      concurrency: 2, jsonRowThreshold: 1,
      onProgress: event => {
        events.push(event);
      }
    }, sync)).resolves.toBe(jsonToCsv(rows));
    expect(sync).toHaveBeenCalledTimes(1);
    expect(events).toEqual([
      { processed: 1, total: 2, percentage: 50 },
      { processed: 2, total: 2, percentage: 100 }
    ]);
  });
});
