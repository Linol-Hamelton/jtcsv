/**
 * Worker-thread concurrency tests.
 *
 * Exercises csvToJsonAsync / jsonToCsvAsync with `useWorkers: true`. The
 * worker_threads runtime needs the compiled `dist/_worker.cjs.js`, so
 * these tests require `npm run build` to have run first. The setup hook
 * skips the suite gracefully if the worker bundle is missing — useful
 * for first-time clones where build hasn't happened yet.
 */
import { describe, test, expect, beforeAll, jest } from '@jest/globals';
import * as fs from 'fs';
import * as path from 'path';
import { jsonToCsv, jsonToCsvAsync } from '../json-to-csv';
import type { JsonToCsvOptions } from '../src/types';
import {
  parallelJsonToCsv,
  splitCsvIntoChunks,
  planConcurrency,
  type ParallelizeOptions
} from '../src/workers/parallelize';

const WORKER_BUILD = path.join(__dirname, '..', 'dist', '_worker.cjs.js');
const HAVE_WORKER_BUILD = fs.existsSync(WORKER_BUILD);

const describeIfBuilt = HAVE_WORKER_BUILD ? describe : describe.skip;

describe('splitCsvIntoChunks', () => {
  test('returns single chunk when count <= 1', () => {
    expect(splitCsvIntoChunks('a,b\n1,2\n3,4', 1, true)).toEqual(['a,b\n1,2\n3,4']);
  });

  test('preserves header on every chunk', () => {
    const csv = 'id,name\n1,a\n2,b\n3,c\n4,d\n5,e\n6,f';
    const chunks = splitCsvIntoChunks(csv, 3, true);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) {
      expect(c.startsWith('id,name\n')).toBe(true);
    }
  });

  test('quoted newlines do NOT cause a split', () => {
    // The "value with\nnewline" row should not be split mid-cell.
    const csv = 'id,note\n1,plain\n2,"value with\nnewline"\n3,trailing';
    const chunks = splitCsvIntoChunks(csv, 4, true);
    // Re-join everything (minus duplicated headers) and confirm the quoted
    // newline survives intact.
    const allRows: string[] = [];
    for (let i = 0; i < chunks.length; i++) {
      const body = i === 0 ? chunks[i] : chunks[i].replace(/^id,note\n/, '');
      allRows.push(body);
    }
    const reconstructed = allRows.join('');
    expect(reconstructed).toContain('"value with\nnewline"');
  });

  test('empty input returns empty chunk array', () => {
    expect(splitCsvIntoChunks('', 4, true)).toEqual(['']);
  });
});

describe('planConcurrency', () => {
  test('returns 1 when concurrency is undefined or 1', () => {
    const big = 10 * 1024 * 1024;
    expect(planConcurrency(big, 'csvBytes', {})).toBe(1);
    expect(planConcurrency(big, 'csvBytes', { concurrency: 1 })).toBe(1);
  });

  test('returns 1 when input below threshold', () => {
    const small = 100; // 100 bytes
    expect(planConcurrency(small, 'csvBytes', { concurrency: 4 })).toBe(1);
  });

  test('returns N when input is large enough for N chunks', () => {
    const huge = 10 * 1024 * 1024; // 10 MB
    const opts: ParallelizeOptions = { concurrency: 4, csvThresholdBytes: 1024 * 1024 };
    expect(planConcurrency(huge, 'csvBytes', opts)).toBe(4);
  });

  test('caps workers at chunks-available', () => {
    const just = 2 * 1024 * 1024; // 2 MB
    const opts: ParallelizeOptions = { concurrency: 8, csvThresholdBytes: 1024 * 1024 };
    // 2 MB / 1 MB threshold = 2 chunks fit, even though 8 workers requested.
    expect(planConcurrency(just, 'csvBytes', opts)).toBe(2);
  });
});

describeIfBuilt('csvToJsonAsync via worker_threads (requires built dist)', () => {
  let main: typeof import('../index');

  beforeAll(() => {
    // Force require from built dist so the worker resolution works.
    const distPath = path.join(__dirname, '..', 'dist', 'index.cjs.js');
    delete require.cache[distPath];
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    main = require(distPath) as typeof import('../index');
  });

  test('useWorkers:false returns the same result as csvToJson', async () => {
    const rows = Array.from({ length: 100 }, (_, i) => ({ id: i, name: `n${i}` }));
    const csv = main.jsonToCsv(rows, { delimiter: ',' });
    const sync = main.csvToJson(csv, { delimiter: ',', parseNumbers: true });
    const out = await main.csvToJsonAsync(csv, { delimiter: ',', parseNumbers: true });
    expect(out).toEqual(sync);
  });

  test('useWorkers:true matches sync output on a >1MB payload', async () => {
    const rows = Array.from({ length: 30000 }, (_, i) => ({
      id: i, name: `name-${i}-padding-padding`, email: `user${i}@example.com`, score: i * 1.5
    }));
    const csv = main.jsonToCsv(rows, { delimiter: ',' });
    expect(csv.length).toBeGreaterThan(1024 * 1024);
    const sync = main.csvToJson(csv, { delimiter: ',', parseNumbers: true });
    const par = await main.csvToJsonAsync(csv, {
      delimiter: ',', parseNumbers: true,
      useWorkers: true, workerCount: 2
    });
    expect(par.length).toBe(sync.length);
    expect(par[0]).toEqual(sync[0]);
    expect(par[par.length - 1]).toEqual(sync[sync.length - 1]);
  }, 30000);

  test('useWorkers:true on small payload silently falls back to sync', async () => {
    const csv = 'id,name\n1,a\n2,b\n3,c';
    const out = await main.csvToJsonAsync(csv, {
      delimiter: ',', parseNumbers: true,
      useWorkers: true, workerCount: 4
    });
    expect(out).toEqual([{ id: 1, name: 'a' }, { id: 2, name: 'b' }, { id: 3, name: 'c' }]);
  });
});

describeIfBuilt('jsonToCsvAsync via worker_threads (requires built dist)', () => {
  // Use the source orchestrator with the built worker so stale host bundles
  // cannot hide regressions in worker selection or chunk assembly.
  test('uses workers rather than falling back for supported flat records', async () => {
    const rows = [{ a: 'A', b: 'B' }, { a: 'C', b: 'D' }];
    const sync = jest.fn(() => jsonToCsv(rows));
    expect(await parallelJsonToCsv(rows, undefined, {
      concurrency: 2, jsonRowThreshold: 1
    }, sync)).toBe(jsonToCsv(rows));
    expect(sync).not.toHaveBeenCalled();
  });

  test.each<JsonToCsvOptions>([
    {},
    { includeHeaders: false },
    { rfc4180Compliant: false },
    { includeHeaders: false, rfc4180Compliant: false },
    { normalizeQuotes: true, delimiter: ';', preventCsvInjection: false }
  ])('matches sync bytes for homogeneous rows with %j', async (options) => {
    const rows = Array.from({ length: 40000 }, (_, i) => ({
      id: i,
      name: `name-${i},"quoted"\nsecond line`,
      phone: '"+1\\234"',
      formula: '=1+2',
      empty: i % 2 === 0 ? null : undefined
    }));
    const sync = jsonToCsv(rows, options);
    const par = await jsonToCsvAsync(rows, {
      ...options, useWorkers: true, workerCount: 2
    });
    expect(par).toBe(sync);
  }, 30000);

  test.each([true, false])('keeps global columns for heterogeneous rows (includeHeaders: %s)', async (includeHeaders) => {
    const rows = Array.from({ length: 40000 }, (_, i) => i < 20000 ? { a: 'A' } : { b: 'B' });
    const options = { includeHeaders };
    const sync = jsonToCsv(rows, options);
    expect(sync.startsWith(includeHeaders ? 'a,b\r\nA,' : 'A,')).toBe(true);
    const par = await jsonToCsvAsync(rows, {
      ...options, useWorkers: true, workerCount: 2
    });
    expect(par).toBe(sync);
  }, 30000);

  test('preserves first-seen key order when later records reorder the same keys', async () => {
    const rows = Array.from({ length: 40000 }, (_, i) => i < 20000 ? { a: 'A', b: 'B' } : { b: 'B', a: 'A' });
    expect(await jsonToCsvAsync(rows, { useWorkers: true, workerCount: 2 })).toBe(jsonToCsv(rows));
  }, 30000);

  test.each<JsonToCsvOptions>([
    { template: { missing: '', b: '', a: '' } },
    { template: { missing: '', b: '' }, renameMap: { a: 'First', b: 'Second' }, includeHeaders: false }
  ])('preserves template and rename semantics with %j', async (options) => {
    const rows = Array.from({ length: 40000 }, (_, i) => i < 20000 ? { a: 'A' } : { b: 'B' });
    expect(await jsonToCsvAsync(rows, {
      ...options, useWorkers: true, workerCount: 2
    })).toBe(jsonToCsv(rows, options));
  }, 30000);

  test('preserves duplicate renamed-header configuration errors', async () => {
    const rows = Array.from({ length: 40000 }, (_, i) => i < 20000 ? { a: 'A' } : { b: 'B' });
    const options = { renameMap: { a: 'same', b: 'same' } };
    expect(() => jsonToCsv(rows, options)).toThrow(expect.objectContaining({ code: 'CONFIGURATION_ERROR' }));
    await expect(jsonToCsvAsync(rows, { ...options, useWorkers: true, workerCount: 2 }))
      .rejects.toMatchObject({ code: 'CONFIGURATION_ERROR', message: 'renameMap produces duplicate CSV header "same"' });
  });

  test.each<JsonToCsvOptions>([
    {},
    { flatten: true },
    { flatten: true, flattenSeparator: '_', flattenMaxDepth: 1, arrayHandling: 'join' },
    { flatten: true, arrayHandling: 'expand', template: { 'nested.b': '' }, normalizeQuotes: true }
  ])('preserves preprocessing semantics with %j', async (options) => {
    const rows = Array.from({ length: 40000 }, (_, i) => ({
      nested: i < 20000 ? { a: '"A"' } : { b: 'B' },
      values: ['one', 'two']
    }));
    expect(await jsonToCsvAsync(rows, {
      ...options, useWorkers: true, workerCount: 2
    })).toBe(jsonToCsv(rows, options));
  }, 30000);

  test('preserves empty serialized rows at chunk boundaries', async () => {
    const rows = Array.from({ length: 40000 }, () => ({}));
    expect(await jsonToCsvAsync(rows, {
      includeHeaders: false, useWorkers: true, workerCount: 2
    })).toBe(jsonToCsv(rows, { includeHeaders: false }));
  }, 30000);
});

describe('jsonToCsvAsync global option semantics', () => {
  test.each<JsonToCsvOptions>([
    { maxRecords: 30000 },
    { memoryLimit: 30000 },
    { maxRecords: 30000, memoryLimit: 25000 }
  ])('enforces aggregate limits identically with %j', async (options) => {
    const rows = Array.from({ length: 40000 }, () => ({ a: 'A' }));
    const syncError = await jsonToCsvAsync(rows, { ...options, useWorkers: false }).catch(error => error);
    expect(syncError).toMatchObject({ name: 'LimitError', code: 'LIMIT_ERROR', actual: 40000 });
    await expect(jsonToCsvAsync(rows, {
      ...options, useWorkers: true, workerCount: 2
    })).rejects.toMatchObject({
      name: syncError.name,
      code: syncError.code,
      message: syncError.message,
      limit: syncError.limit,
      actual: syncError.actual
    });
  });

  test.each<JsonToCsvOptions>([
    { maxRecords: 40000, memoryLimit: 40000 },
    { memoryLimit: Infinity }
  ])('accepts limits at the boundary or disabled with %j', async (options) => {
    const rows = Array.from({ length: 40000 }, () => ({ a: 'A' }));
    expect(await jsonToCsvAsync(rows, {
      ...options, useWorkers: true, workerCount: 2
    })).toBe(jsonToCsv(rows, options));
  });

  test.each<JsonToCsvOptions>([
    { maxRecords: 0 },
    { memoryLimit: -1 },
    { memoryWarningThreshold: 0 }
  ])('preserves configuration errors with %j', async (options) => {
    const rows = Array.from({ length: 40000 }, () => ({ a: 'A' }));
    await expect(jsonToCsvAsync(rows, {
      ...options, useWorkers: true, workerCount: 2
    })).rejects.toMatchObject({ code: 'CONFIGURATION_ERROR' });
  });

  test('delegates schema processing without changing its input or options', async () => {
    const rows = [{ a: 'A' }, { a: 'B' }];
    const options = { schema: { a: { type: 'string' } } };
    const sync = jest.fn(() => 'schema result');
    expect(await parallelJsonToCsv(rows, options, {
      concurrency: 2, jsonRowThreshold: 1
    }, sync)).toBe('schema result');
    expect(sync).toHaveBeenCalledTimes(1);
    expect(sync).toHaveBeenCalledWith(rows, options);
  });

  test('preserves schema formatting and validation', async () => {
    const options = { schema: { email: { type: 'string', format: 'email' } } };
    const rows = Array.from({ length: 40000 }, () => ({ email: 'U@EXAMPLE.COM' }));
    expect(await jsonToCsvAsync(rows, {
      ...options, useWorkers: true, workerCount: 2
    })).toBe(jsonToCsv(rows, options));
    await expect(jsonToCsvAsync(rows, {
      schema: { email: { type: 'number' } }, useWorkers: true, workerCount: 2
    })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  test('emits one warning for the aggregate size rather than per chunk', async () => {
    const rows = Array.from({ length: 40000 }, () => ({ a: 'A' }));
    const options = { memoryWarningThreshold: 30000 };
    const originalEnv = process.env['NODE_ENV'];
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    process.env['NODE_ENV'] = 'production';
    try {
      const sync = jsonToCsv(rows, options);
      expect(warn).toHaveBeenCalledTimes(1);
      const warning = warn.mock.calls[0][0];
      warn.mockClear();
      expect(await jsonToCsvAsync(rows, {
        ...options, useWorkers: true, workerCount: 2
      })).toBe(sync);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(warning);
    } finally {
      warn.mockRestore();
      if (originalEnv === undefined) {
        delete process.env['NODE_ENV'];
      } else {
        process.env['NODE_ENV'] = originalEnv;
      }
    }
  });

  test('rejects a non-finite worker count instead of silently ignoring it', async () => {
    const rows = Array.from({ length: 40000 }, () => ({ a: 'A' }));
    await expect(jsonToCsvAsync(rows, {
      useWorkers: true, workerCount: NaN
    })).rejects.toMatchObject({ code: 'CONFIGURATION_ERROR' });
  });

  test('checks the default memory limit before dispatching sparse input', async () => {
    const rows = new Array(5000001);
    await expect(jsonToCsvAsync(rows, {
      useWorkers: true, workerCount: 2
    })).rejects.toMatchObject({ code: 'LIMIT_ERROR', limit: 5000000, actual: 5000001 });
  });
});
