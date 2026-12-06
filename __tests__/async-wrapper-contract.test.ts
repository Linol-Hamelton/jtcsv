import { afterAll, beforeAll, describe, expect, test } from '@jest/globals';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { saveAsJsonAsync } from '../json-save';
import { createJsonToCsvStream, streamJsonToCsv, streamJsonToCsvAsync } from '../stream-json-to-csv';
import { saveAsTsv, validateTsv } from '../index';

describe('async convenience helper contracts', () => {
  let directory: string;
  beforeAll(() => { directory = fs.mkdtempSync(path.join(os.tmpdir(), 'jtcsv-async-contract-')); });
  afterAll(() => { fs.rmSync(directory, { recursive: true, force: true }); });

  test.each([{ useWorkers: true }, { workerCount: 2 }, { chunkSize: 10 }, { onProgress: () => {} }])(
    'JSON file helper rejects unsupported options before writing: %j', async (options) => {
      const output = path.join(directory, 'protected.json');
      fs.writeFileSync(output, 'keep');
      await expect(saveAsJsonAsync({ id: 1 }, output, options)).rejects.toMatchObject({ code: 'CONFIGURATION_ERROR' });
      expect(fs.readFileSync(output, 'utf8')).toBe('keep');
    });

  test('JSON file helper still supports ordinary options and disabled workers', async () => {
    const output = path.join(directory, 'normal.json');
    await expect(saveAsJsonAsync({ id: 1 }, output, { prettyPrint: true, useWorkers: false })).resolves.toBeUndefined();
    expect(JSON.parse(fs.readFileSync(output, 'utf8'))).toEqual({ id: 1 });
  });

  test.each([{ useWorkers: true }, { workerCount: 1 }, { chunkSize: 2 }])(
    'stream helper rejects worker options rather than changing output: %j', async (options) => {
      await expect(streamJsonToCsvAsync([{ id: 1 }], options)).rejects.toMatchObject({ code: 'CONFIGURATION_ERROR' });
    });

  test('stream helper preserves bytes and reports completion exactly once', async () => {
    const data = [{ note: 'one\ntwo' }, { note: 'three' }];
    const events: unknown[] = [];
    const options = { addBOM: true, rfc4180Compliant: false };
    const expected = await streamJsonToCsv(data, options);
    await expect(streamJsonToCsvAsync(data, { ...options, onProgress: progress => events.push(progress) })).resolves.toBe(expected);
    expect(events).toEqual([{ processed: 2, total: 2, percentage: 100 }]);
  });

  test('progress errors are not swallowed or replayed', async () => {
    let calls = 0;
    await expect(streamJsonToCsvAsync([{ id: 1 }], { onProgress: () => { calls++; throw new Error('progress failed'); } }))
      .rejects.toThrow('progress failed');
    expect(calls).toBe(1);
  });

  test('stream columns cannot silently discard later fields', async () => {
    const data = [{ a: 'A' }, { b: 'B' }];
    await expect(streamJsonToCsv(data)).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(streamJsonToCsv(data, { template: { a: '', b: '' } })).resolves.toBe('a,b\nA,\n,B\n');
  });

  test('unsupported stream options are rejected, not silently approximated', () => {
    expect(() => createJsonToCsvStream({ arrayHandling: 'expand' })).toThrow(/batch jsonToCsv/);
    expect(() => createJsonToCsvStream({ memoryLimit: 100 })).toThrow(/maxRecords/);
  });

  test('root TSV save is bound to the parser and returns its real path', async () => {
    const output = path.join(directory, 'saved.tsv');
    await expect(saveAsTsv([{ id: 1 }], output)).resolves.toBe(path.resolve(output));
    expect(fs.readFileSync(output, 'utf8')).toContain('id');
    expect(() => validateTsv('id\n1', { maxRows: 1 } as any)).toThrow(/Unsupported TSV/);
  });
});
