import { describe, expect, jest, test } from '@jest/globals';
import { csvToJson, csvToJsonIterator } from '../csv-to-json';
import { createCsvToJsonStream } from '../stream-csv-to-json';
import { ConfigurationError, ValidationError } from '../errors';
import { TransformHooks } from '../src/core/transform-hooks';
import { createSchemaValidators, createValidationHook, applySchemaValidation } from '../src/utils/schema-validator';
import { csvToJson as browserCsvToJson, csvToJsonAsync as browserCsvToJsonAsync,
  csvToJsonIterator as browserIterator } from '../src/browser/csv-to-json-browser';
import type { CsvToJsonOptions } from '../src/types';

const streamRows = (csv: string, options: CsvToJsonOptions): Promise<any[]> => new Promise((resolve, reject) => {
  const rows: any[] = [];
  const stream = createCsvToJsonStream(options);
  stream.on('data', row => rows.push(row));
  stream.on('error', reject);
  stream.on('end', () => resolve(rows));
  // Exercise normalization and validation for both complete records and flush.
  const midpoint = Math.floor(csv.length / 2);
  stream.write(csv.slice(0, midpoint));
  stream.end(csv.slice(midpoint));
});

const nodePaths = [
  { name: 'batch', parse: async (csv: string, options: CsvToJsonOptions) => Array.from(csvToJson(csv, options)) },
  { name: 'iterator', parse: async (csv: string, options: CsvToJsonOptions) => Array.from(csvToJsonIterator(csv, options)) },
  { name: 'stream', parse: streamRows }
];

const schema = {
  properties: { id: { type: 'integer', minimum: 0 }, active: { type: 'boolean' }, email: { type: 'string', format: 'email' } },
  required: ['id', 'active']
};

describe.each(nodePaths)('CSV schema parity: $name', ({ name, parse }) => {
  test.each([true, false])('validates normalized renamed fields before user transforms; useFastPath=%s', async useFastPath => {
    const seen: any[] = [];
    const rows = await parse(' ID ,active,email\n0,false,USER@EXAMPLE.COM', {
      delimiter: ',', useFastPath, parseNumbers: true, parseBooleans: true,
      renameMap: { ID: 'id' }, schema,
      hooks: { perRow: row => { seen.push({ ...row }); return { ...row, hook: true }; } },
      transform: row => ({ ...row, id: -1 })
    });
    expect(seen).toStrictEqual([{ id: 0, active: false, email: 'user@example.com' }]);
    expect(rows).toStrictEqual([{ id: -1, active: false, email: 'user@example.com', hook: true }]);
  });

  test.each([
    { csv: 'id,active\n,false', field: 'id', value: null },
    { csv: 'id,active\n0,', field: 'active', value: null },
    { csv: 'id,active\n-1,false', field: 'id', value: -1 },
    { csv: 'id,active\n0,not-bool', field: 'active', value: 'not-bool' },
    { csv: 'active\nfalse', field: 'id', value: undefined }
  ])('rejects invalid required field $field in $csv with metadata', async ({ csv, field, value }) => {
    const transform = jest.fn(row => row);
    await expect(parse(csv, { delimiter: ',', parseNumbers: true, parseBooleans: true, schema, transform }))
      .rejects.toMatchObject({ code: 'VALIDATION_ERROR', context: { field, value, lineNumber: 2 } });
    expect(transform).not.toHaveBeenCalled();
  });

  test('supports simple-map required rules and optional null without formatting null', async () => {
    await expect(parse('id,email\n0,', {
      delimiter: ',', parseNumbers: true,
      schema: { id: { type: 'integer', required: true }, email: { type: 'string', format: 'email' } }
    })).resolves.toStrictEqual([{ id: 0, email: null }]);
    await expect(parse('id,email\n,', {
      delimiter: ',', schema: { id: { required: true } }
    })).rejects.toBeInstanceOf(ValidationError);
  });

  test('checks required names even if not defined in properties and ignores inherited values', async () => {
    await expect(parse('id\n0', { delimiter: ',', schema: { properties: {}, required: ['missing'] } }))
      .rejects.toMatchObject({ context: { field: 'missing', column: null } });
    await expect(parse('id\n0', { delimiter: ',', schema: { properties: {}, required: ['toString'] } }))
      .rejects.toMatchObject({ context: { field: 'toString', value: undefined } });
  });

  test.each(['skip', 'warn'] as const)('recovers schema failures with onError=%s and physical line metadata', async onError => {
    const errorHandler = jest.fn();
    const onHookError = jest.fn();
    const rows = await parse('id,note\n0,"one\ntwo"\n-1,invalid\n2,last', {
      delimiter: ',', parseNumbers: true, schema: { id: { type: 'integer', minimum: 0, required: true } },
      onError, errorHandler, hooks: { onError: onHookError }
    });
    expect(rows).toStrictEqual([{ id: 0, note: 'one\ntwo' }, { id: 2, note: 'last' }]);
    expect(errorHandler).toHaveBeenCalledWith(expect.objectContaining({
      code: 'VALIDATION_ERROR', context: { field: 'id', value: -1, lineNumber: 4, column: 1, row: '-1,invalid' }
    }), '-1,invalid', 4);
    expect(onHookError).toHaveBeenCalledTimes(1);
  });

  test.each(['skip', 'warn'] as const)('does not swallow row limits after skipped invalid rows; onError=%s', async onError => {
    await expect(parse('id\n-1\n0\n1', {
      delimiter: ',', parseNumbers: true, schema: { id: { type: 'integer', minimum: 0 } }, maxRows: 2, onError
    })).rejects.toMatchObject({ code: 'LIMIT_ERROR', limit: 2, actual: 3 });
  });

  test('retains the exact header-excluding maxRows boundary', async () => {
    await expect(parse('id\n0\n1', {
      delimiter: ',', parseNumbers: true, maxRows: 2, schema: { id: { type: 'integer' } }
    })).resolves.toHaveLength(2);
  });

  test('validates headerless generated renamed keys', async () => {
    await expect(parse('0,false', {
      delimiter: ',', hasHeaders: false, parseNumbers: true, parseBooleans: true,
      renameMap: { column1: 'id', column2: 'active' }, schema
    })).resolves.toStrictEqual([{ id: 0, active: false }]);
  });

  test.each(['bad', [], 0, false])('rejects invalid schema=%j before parsing', async invalid => {
    await expect(parse('', { schema: invalid } as any)).rejects.toBeInstanceOf(ConfigurationError);
  });

  test('rejects schema with row repair instead of validating at an ambiguous stage', async () => {
    await expect(parse('id\n0', { schema, repairRowShifts: true })).rejects.toBeInstanceOf(ConfigurationError);
  });

  if (name !== 'stream') {
    test.each(['objects', 'compact', 'stream'] as const)('validates all fastPathMode=%s branches', async fastPathMode => {
      for (const useFastPath of [true, false]) {
        const options = { delimiter: ',', useFastPath, fastPathMode, parseNumbers: true, schema: { id: { type: 'integer', minimum: 0 } } };
        await expect(parse('id\n-1', options)).rejects.toBeInstanceOf(ValidationError);
        await expect(parse('id\n0', options)).resolves.toStrictEqual(fastPathMode === 'compact' ? [[0]] : [{ id: 0 }]);
      }
    });

    test('preserves memory limits even when schema errors are skipped', async () => {
      await expect(parse('id\n-1\n0\n1', {
        delimiter: ',', parseNumbers: true, schema: { id: { type: 'integer', minimum: 0 } }, memoryLimit: 2, onError: 'skip'
      })).rejects.toMatchObject({ code: 'LIMIT_ERROR', limit: 2, actual: 3 });
    });
  }
});

describe('Schema validator contract', () => {
  test('simple required accepts false/zero but rejects null, undefined and empty strings', () => {
    const validator = createSchemaValidators({ value: { required: true } }).value;
    for (const value of [false, 0]) expect(validator.validate(value)).toBe(true);
    for (const value of [null, undefined, '']) expect(validator.validate(value)).toBe(false);
  });

  test('nested required fields and array items are validated', () => {
    const validator = createSchemaValidators({ value: {
      type: 'object', properties: { items: { type: 'array', items: { type: 'integer' } } }, required: ['items']
    } }).value;
    expect(validator.validate({ items: [0, 1] })).toBe(true);
    expect(validator.validate({})).toBe(false);
    expect(validator.validate({ items: [0, 'bad'] })).toBe(false);
  });

  test('union types, finite numbers, repeated regex and date-time work', () => {
    const v = createSchemaValidators({
      union: { type: ['boolean', 'integer'] }, number: { type: 'number' },
      code: { type: 'string', pattern: /^a$/g }, date: { type: 'string', format: 'date-time' }
    });
    expect(v.union.validate(false)).toBe(true);
    expect(v.union.validate(0)).toBe(true);
    expect(v.union.validate('bad')).toBe(false);
    expect(v.number.validate(NaN)).toBe(false);
    expect(v.number.validate(Infinity)).toBe(false);
    expect(v.code.validate('a')).toBe(true);
    expect(v.code.validate('a')).toBe(true);
    expect(v.date.validate('not a date')).toBe(false);
    expect(v.date.validate('2020-01-01T00:00:00Z')).toBe(true);
  });

  test('validation hooks use the same schema rules without swallowing errors', () => {
    const hook = createValidationHook({ properties: { id: { type: 'integer' } }, required: ['id'] });
    expect(() => hook({ id: null }, 0, {})).toThrow(ValidationError);
    expect(hook({ id: 0 }, 0, {})).toEqual({ id: 0 });
    expect(applySchemaValidation([{ id: 0 }, { id: null }], { id: { required: true } })).toMatchObject({
      valid: false, data: [{ id: 0 }], summary: { totalRows: 2, validRows: 1, errorCount: 1 }
    });
  });

  test.each([
    { properties: [] }, { properties: null }, { properties: {}, required: 'id' },
    { id: null }, { id: { type: 'unknown' } }, { id: { format: 'unknown' } },
    { id: { type: 'string', pattern: '[' } }, { id: { unsupportedRule: true } }
  ])('rejects malformed or unsupported schema %j', invalid => {
    expect(() => createSchemaValidators(invalid as any)).toThrow(ConfigurationError);
  });
});

describe('CSV option support is explicit', () => {
  test('Node iterator buffers whole-result hooks and compact rejects row transforms', () => {
    expect(Array.from(csvToJsonIterator('id\n0', { hooks: { afterConvert: rows => [...rows, { id: '1' }] } })))
      .toEqual([{ id: '0' }, { id: '1' }]);
    const transformHooks = new TransformHooks().afterConvert(rows => [...rows, { id: '2' }]);
    expect(Array.from(csvToJsonIterator('id\n0', { hooks: { transformHooks } }))).toEqual([{ id: '0' }, { id: '2' }]);
    expect(() => csvToJson('id\n0', { fastPathMode: 'compact', transform: row => row })).toThrow(ConfigurationError);
  });

  test.each([
    { hooks: { beforeConvert: text => text } }, { hooks: { afterConvert: rows => rows } },
    { hooks: { transformHooks: new TransformHooks() } }, { memoryLimit: 10 },
    { memoryWarningThreshold: 10 }, { cache: {} }, { useCache: true }, { fastPathMode: 'compact' }
  ])('Node stream explicitly rejects unsupported options %j', options => {
    expect(() => createCsvToJsonStream(options as any)).toThrow(ConfigurationError);
  });

  test.each([
    { schema: {} }, { hooks: { transformHooks: {} } }, { fastPathMode: 'compact' }, { fastPathMode: 'stream' },
    { cache: {} }, { useCache: true }, { repairRowShifts: true }, { normalizeQuotes: true },
    { rfc4180Compliant: false }, { preventCsvInjection: true }
  ])('browser explicitly rejects unsupported options %j even for empty input', options => {
    expect(() => browserCsvToJson('', options as any)).toThrow(expect.objectContaining({ code: 'CONFIGURATION_ERROR' }));
  });

  test('browser hooks and transforms execute once in order, and recovery keeps row metadata', async () => {
    const events: string[] = [];
    const errorHandler = jest.fn();
    const options: CsvToJsonOptions = {
      delimiter: ',', parseNumbers: true, onError: 'skip', errorHandler,
      hooks: {
        beforeConvert: text => { events.push('before'); return text.replace('ID', 'id'); },
        perRow: (row, index) => { events.push(`row:${index}`); if (row.id < 0) throw new Error('negative'); return row; },
        onError: () => { events.push('error'); },
        afterConvert: rows => { events.push('after'); return rows; }
      },
      transform: row => { events.push('transform'); return { ...row, ok: true }; }
    };
    expect(browserCsvToJson('ID\n-1\n0', options)).toStrictEqual([{ id: 0, ok: true }]);
    expect(events).toEqual(['before', 'row:0', 'error', 'row:0', 'transform', 'after']);
    expect(errorHandler).toHaveBeenCalledWith(expect.any(Error), '-1', 2);
    await expect(browserCsvToJsonAsync('ID\n0', options)).resolves.toStrictEqual([{ id: 0, ok: true }]);
    const rows = [];
    for await (const row of browserIterator('ID\n0', options)) rows.push(row);
    expect(rows).toStrictEqual([{ id: 0, ok: true }]);
  });

  test('browser warn recovery reports strict mismatch but limits cannot be skipped', () => {
    const errorHandler = jest.fn();
    expect(browserCsvToJson('id,note\n0\n1,ok', { delimiter: ',', strict: true, onError: 'warn', errorHandler }))
      .toStrictEqual([{ id: '1', note: 'ok' }]);
    expect(errorHandler).toHaveBeenCalledWith(expect.objectContaining({ code: 'PARSING_ERROR' }), '0', 2);
    expect(() => browserCsvToJson('id\n0\n1', { maxRows: 1, onError: 'skip' }))
      .toThrow(expect.objectContaining({ code: 'LIMIT_ERROR' }));
    expect(() => browserCsvToJson('id\n0\n1', { memoryLimit: 1, onError: 'skip' }))
      .toThrow(expect.objectContaining({ code: 'LIMIT_ERROR' }));
  });
});
