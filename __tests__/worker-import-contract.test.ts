import { describe, expect, jest, test } from '@jest/globals';
import { csvToJson, csvToJsonAsync } from '../csv-to-json';
import { parallelCsvToJson } from '../src/workers/parallelize';

describe('worker imports preserve global parser contracts', () => {
  test.each([
    { maxRows: 2 },
    { memoryLimit: 2 },
    { memoryWarningThreshold: 2 },
    { strict: true },
    { schema: { properties: { id: { type: 'string' } } } },
    { hooks: { afterConvert: (rows: unknown[]) => rows.slice(0, 1) } },
    { hasHeaders: false },
    { rfc4180Compliant: false },
    { fastPathMode: 'stream' },
    { onError: 'skip' }
  ])('does not split options requiring global state: %j', async (options) => {
    const csv = 'id,name\n1,A\n2,B\n3,C';
    const sync = jest.fn(() => [{ marker: 'global' }]);
    await expect(parallelCsvToJson(csv, options, { concurrency: 2, csvThresholdBytes: 1 }, sync))
      .resolves.toEqual([{ marker: 'global' }]);
    expect(sync).toHaveBeenCalledWith(csv, options);
  });

  test.each(['maxRows', 'memoryLimit'])('worker flag does not bypass %s on a large input', async (limit) => {
    const csv = 'id,note\n' + Array.from({ length: 20000 }, (_, i) => `${i},${'x'.repeat(65)}`).join('\n');
    expect(csv.length).toBeGreaterThan(1024 * 1024);
    const options = { delimiter: ',', [limit]: 15000 };
    let expected: unknown;
    try {
      csvToJson(csv, options); 
    } catch (error) {
      expected = error; 
    }
    expect(expected).toMatchObject({ code: 'LIMIT_ERROR', limit: 15000, actual: 20000 });
    await expect(csvToJsonAsync(csv, { ...options, useWorkers: true, workerCount: 2 }))
      .rejects.toMatchObject({ code: 'LIMIT_ERROR', limit: 15000, actual: 20000 });
  });

  test('invalid worker counts reject before parsing', async () => {
    const csv = 'id\n1\n2';
    const sync = jest.fn(() => [{ id: '1' }, { id: '2' }]);
    await expect(parallelCsvToJson(csv, {}, { concurrency: NaN, csvThresholdBytes: 1 }, sync))
      .rejects.toMatchObject({ code: 'CONFIGURATION_ERROR' });
    expect(sync).not.toHaveBeenCalled();
  });
});
