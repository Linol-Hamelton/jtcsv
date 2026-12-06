import { describe, expect, jest, test } from '@jest/globals';
import { csvToJson, csvToJsonIterator } from '../csv-to-json';
import { ConfigurationError, LimitError, ParsingError } from '../errors';
import {
  csvToJson as browserCsvToJson,
  csvToJsonAsync as browserCsvToJsonAsync,
  csvToJsonIterator as browserCsvToJsonIterator,
  csvToJsonIteratorAsync as browserCsvToJsonIteratorAsync
} from '../src/browser/csv-to-json-browser';
import {
  ConfigurationError as BrowserConfigurationError,
  ParsingError as BrowserParsingError
} from '../src/browser/errors-browser';
import type { CsvToJsonOptions } from '../src/types';
import { createCsvToJsonStream } from '../stream-csv-to-json';

const nodeParsers = [
  { name: 'batch', parse: (csv: string, options: CsvToJsonOptions) => Array.from(csvToJson(csv, options)) },
  { name: 'iterator', parse: (csv: string, options: CsvToJsonOptions) => Array.from(csvToJsonIterator(csv, options)) }
];

const engineOptions: CsvToJsonOptions[] = [
  {},
  ...[true, false].flatMap(useFastPath => (['objects', 'compact', 'stream'] as const)
    .map(fastPathMode => ({ useFastPath, fastPathMode })))
];

const duplicateCases = [
  { csv: 'id,id\n1,2', options: {}, header: 'id' },
  { csv: '"id",id\n1,2', options: {}, header: 'id' },
  { csv: 'id, id \n1,2', options: {}, header: 'id' },
  { csv: 'id,name\n1,2', options: { renameMap: { id: 'value', name: 'value' } }, header: 'value' },
  { csv: 'id,name\n1,2', options: { renameMap: { id: 'name' } }, header: 'name' },
  { csv: ',\n1,2', options: {}, header: '' }
];

async function collectBrowserRows(csv: string, options: CsvToJsonOptions): Promise<any[]> {
  const rows: any[] = [];
  for await (const row of browserCsvToJsonIterator(csv, options)) {
    rows.push(row);
  }
  return rows;
}

describe.each(nodeParsers)('Node strict CSV: $name', ({ parse }) => {
  test('special property names remain own data keys without inherited renames', () => {
    const [row] = parse('__proto__,constructor,toString\nhello,world,text', { strict: true, delimiter: ',' });
    expect(Object.getPrototypeOf(row)).toBe(Object.prototype);
    expect(Object.keys(row)).toEqual(['__proto__', 'constructor', 'toString']);
    expect(JSON.stringify(row)).toBe('{"__proto__":"hello","constructor":"world","toString":"text"}');
  });
  test.each(duplicateCases)('rejects duplicate effective header $header in $csv', ({ csv, options, header }) => {
    expect(() => parse(csv, { ...options, delimiter: ',', strict: true })).toThrow(ParsingError);
    expect(() => parse(csv, { ...options, delimiter: ',', strict: true })).toThrow(expect.objectContaining({
      code: 'PARSING_ERROR',
      lineNumber: 1,
      column: 2,
      context: csv.split('\n')[0],
      expected: 'unique header names',
      actual: header,
      value: header
    }));
  });

  test.each(['skip', 'warn'] as const)('does not recover duplicate headers with onError=%s', onError => {
    const errorHandler = jest.fn();
    for (const fastPathMode of ['objects', 'compact', 'stream'] as const) {
      expect(() => parse('id,id\n1,2', { delimiter: ',', strict: true, fastPathMode, onError, errorHandler }))
        .toThrow(/Duplicate header/);
    }
    expect(errorHandler).not.toHaveBeenCalled();
  });

  test.each([
    { row: '1,2,3', actual: '3 fields', column: 3 },
    { row: '1', actual: '1 fields', column: 2 }
  ])('reports extra/missing fields in $row', ({ row, actual, column }) => {
    expect(() => parse(`id,name\n${row}`, { delimiter: ',', strict: true })).toThrow(expect.objectContaining({
      code: 'PARSING_ERROR', lineNumber: 2, column, context: row, expected: '2 fields', actual
    }));
  });

  test.each(engineOptions)('validates structure for engine options %j', engine => {
    const options = { ...engine, delimiter: ',', strict: true };
    expect(() => parse('id,id\n1,2', options)).toThrow(/Duplicate header/);
    expect(() => parse('id,name\n1,2,3', options)).toThrow(/Field count mismatch/);
    expect(() => parse('id,name\n1', options)).toThrow(/Field count mismatch/);
    expect(parse('id,name\n1,A', options)).toEqual(engine.fastPathMode === 'compact'
      ? [['1', 'A']]
      : [{ id: '1', name: 'A' }]);
  });

  test.each(['skip', 'warn'] as const)('recovers row mismatches with onError=%s across modes', onError => {
    for (const fastPathMode of ['objects', 'compact', 'stream'] as const) {
      const errorHandler = jest.fn();
      const rows = parse('id,name\n1,A\n2\n3,C,extra\n4,D', {
        delimiter: ',', strict: true, fastPathMode, onError, errorHandler
      });
      expect(rows).toEqual(fastPathMode === 'compact'
        ? [['1', 'A'], ['4', 'D']]
        : [{ id: '1', name: 'A' }, { id: '4', name: 'D' }]);
      expect(errorHandler).toHaveBeenCalledTimes(2);
      expect(errorHandler).toHaveBeenNthCalledWith(1,
        expect.objectContaining({ lineNumber: 3, expected: '2 fields', actual: '1 fields' }), '2', 3);
      expect(errorHandler).toHaveBeenNthCalledWith(2,
        expect.objectContaining({ lineNumber: 4, expected: '2 fields', actual: '3 fields' }), '3,C,extra', 4);
    }
  });

  test('preserves permissive overwrites, extra-field dropping and missing-field padding by default', () => {
    for (const strict of [undefined, false]) {
      expect(parse('id,id\n1,2', { delimiter: ',', strict })).toStrictEqual([{ id: '2' }]);
      expect(parse('id,name\n1,A,extra\n2', { delimiter: ',', strict }))
        .toStrictEqual([{ id: '1', name: 'A' }, { id: '2', name: undefined }]);
    }
  });

  test('preserves distinct untrimmed headers and applies renameMap after trim', () => {
    expect(parse('id, id \n1,2', { delimiter: ',', strict: true, trim: false }))
      .toStrictEqual([{ id: '1', ' id ': '2' }]);
    expect(parse(' id ,name\n1,A', { delimiter: ',', strict: true, renameMap: { id: 'ID' } }))
      .toStrictEqual([{ ID: '1', name: 'A' }]);
  });

  test('preserves every headerless row and validates against its first row width', () => {
    const options = { delimiter: ',', strict: true, hasHeaders: false, renameMap: { column1: 'id' } };
    expect(parse('1,A\n2,B', options)).toStrictEqual([{ id: '1', column2: 'A' }, { id: '2', column2: 'B' }]);
    expect(parse('same,same', options)).toStrictEqual([{ id: 'same', column2: 'same' }]);
    expect(() => parse('1,A\n2', options)).toThrow(expect.objectContaining({
      lineNumber: 2, expected: '2 fields', actual: '1 fields'
    }));
    expect(() => parse('1,A', { ...options, renameMap: { column1: 'column2' } })).toThrow(/Duplicate header/);
  });

  test.each(['\n', '\r\n', '\r'])('reports physical lines after blank and quoted lines with %j endings', newline => {
    const csv = ['', 'id,note', '1,"line one', 'line two"', '', '2'].join(newline);
    expect(() => parse(csv, { delimiter: ',', strict: true })).toThrow(expect.objectContaining({
      lineNumber: 6, column: 2, context: '2', expected: '2 fields', actual: '1 fields'
    }));
    expect(() => parse(`${newline}id,id`, { delimiter: ',', strict: true })).toThrow(expect.objectContaining({
      lineNumber: 2, column: 2
    }));
  });

  test('keeps RFC quoted delimiters, newlines, escaped quotes and empty fields', () => {
    expect(parse('id,note,empty\n1,"one, two ""quoted""\nthree",', { delimiter: ',', strict: true }))
      .toStrictEqual([{ id: '1', note: 'one, two "quoted"\nthree', empty: null }]);
  });

  test.each(['true', 1, null, {}, []])('rejects non-boolean strict=%j even for empty CSV', strict => {
    expect(() => parse('', { strict } as unknown as CsvToJsonOptions)).toThrow(ConfigurationError);
    expect(() => parse('', { strict } as unknown as CsvToJsonOptions)).toThrow('strict must be a boolean');
  });

  test.each([true, false])('maxRows counts data rows, not headers, with strict=%s', strict => {
    const options = { delimiter: ',', strict, useFastPath: false, maxRows: 2 };
    for (const fastPathMode of ['objects', 'compact', 'stream'] as const) {
      const modeOptions = { ...options, fastPathMode };
      expect(parse('id\n1\n2', modeOptions)).toHaveLength(2);
      expect(parse('id', { ...modeOptions, maxRows: 1 })).toEqual([]);
      expect(() => parse('id\n1\n2\n3', modeOptions)).toThrow(LimitError);
      expect(() => parse('id\n1\n2\n3', modeOptions)).toThrow(expect.objectContaining({ limit: 2, actual: 3 }));
      expect(parse('1\n2', { ...modeOptions, hasHeaders: false })).toHaveLength(2);
      expect(() => parse('1\n2\n3', { ...modeOptions, hasHeaders: false })).toThrow(LimitError);
      expect(parse('id,note\n\n1,"one\ntwo"\n2,three\n', modeOptions)).toHaveLength(2);
    }
  });
});

describe('Browser strict CSV', () => {
  test('special header names remain enumerable data without changing prototypes', async () => {
    const csv = '__proto__,constructor,toString\nhello,world,text';
    const [row] = browserCsvToJson(csv, { strict: true, delimiter: ',' });
    expect(Object.getPrototypeOf(row)).toBe(Object.prototype);
    expect(JSON.stringify(row)).toBe('{"__proto__":"hello","constructor":"world","toString":"text"}');
    const stream = createCsvToJsonStream({ strict: true, delimiter: ',' });
    stream.end(csv);
    const rows = [];
    for await (const parsed of stream) rows.push(parsed);
    expect(rows).toStrictEqual([row]);
  });
  test.each(duplicateCases)('rejects duplicate effective header $header in $csv', ({ csv, options, header }) => {
    expect(() => browserCsvToJson(csv, { ...options, delimiter: ',', strict: true })).toThrow(BrowserParsingError);
    expect(() => browserCsvToJson(csv, { ...options, delimiter: ',', strict: true })).toThrow(expect.objectContaining({
      code: 'PARSING_ERROR',
      details: expect.objectContaining({
        lineNumber: 1, column: 2, context: csv.split('\n')[0], expected: 'unique header names', actual: header
      })
    }));
  });

  test.each(engineOptions)('validates structure for engine options %j', engine => {
    if (engine.fastPathMode && engine.fastPathMode !== 'objects') {
      expect(() => browserCsvToJson('id,id\n1,2', { ...engine, delimiter: ',', strict: true }))
        .toThrow(BrowserConfigurationError);
      return;
    }
    const options = { ...engine, delimiter: ',', strict: true };
    expect(() => browserCsvToJson('id,id\n1,2', options)).toThrow(/Duplicate header/);
    expect(() => browserCsvToJson('id,name\n1,2,3', options)).toThrow(expect.objectContaining({
      details: expect.objectContaining({ lineNumber: 2, column: 3, context: '1,2,3', expected: '2 fields', actual: '3 fields' })
    }));
    expect(() => browserCsvToJson('id,name\n1', options)).toThrow(expect.objectContaining({
      details: expect.objectContaining({ lineNumber: 2, column: 2, context: '1', expected: '2 fields', actual: '1 fields' })
    }));
  });

  test('does not suppress duplicate header errors with onError=skip', () => {
    expect(() => browserCsvToJson('id,id', { delimiter: ',', strict: true, onError: 'skip' })).toThrow(/Duplicate header/);
  });

  test.each([undefined, false, true])('honors headerless, renameMap and untrimmed headers with strict=%s', strict => {
    expect(browserCsvToJson('1,A\n2,B', {
      delimiter: ',', strict, hasHeaders: false, renameMap: { column1: 'id' }
    })).toStrictEqual([{ id: '1', column2: 'A' }, { id: '2', column2: 'B' }]);
    expect(browserCsvToJson(' id ,name\n 1 , A ', {
      delimiter: ',', strict, trim: false, renameMap: { ' id ': 'ID' }
    })).toStrictEqual([{ ID: ' 1 ', name: ' A ' }]);
  });

  test('validates headerless width and collisions, not repeated first-row data', () => {
    const options = { delimiter: ',', strict: true, hasHeaders: false };
    expect(browserCsvToJson('same,same', options)).toStrictEqual([{ column1: 'same', column2: 'same' }]);
    expect(() => browserCsvToJson('1,A\n2', options)).toThrow(expect.objectContaining({
      details: expect.objectContaining({ lineNumber: 2, expected: '2 fields', actual: '1 fields' })
    }));
    expect(() => browserCsvToJson('1,A', { ...options, renameMap: { column1: 'column2' } })).toThrow(/Duplicate header/);
  });

  test('retains the permissive default for duplicate headers and short or long rows', () => {
    for (const strict of [undefined, false]) {
      expect(browserCsvToJson('id,id\n1,2', { delimiter: ',', strict })).toStrictEqual([{ id: '2' }]);
      expect(browserCsvToJson('id,name\n1,A,extra\n2', { delimiter: ',', strict }))
        .toStrictEqual([{ id: '1', name: 'A' }, { id: '2', name: undefined }]);
    }
  });

  test.each(['\n', '\r\n', '\r'])('reports physical line numbers across %j records and quoted newlines', newline => {
    const csv = ['', 'id,note', '1,"one', 'two"', '', '2'].join(newline);
    expect(() => browserCsvToJson(csv, { delimiter: ',', strict: true })).toThrow(expect.objectContaining({
      details: expect.objectContaining({ lineNumber: 6, column: 2, context: '2' })
    }));
    expect(() => browserCsvToJson(`${newline}id,id`, { delimiter: ',', strict: true })).toThrow(expect.objectContaining({
      details: expect.objectContaining({ lineNumber: 2, column: 2 })
    }));
  });

  test('retains quoted delimiters, newlines, escaped quotes and empty fields', () => {
    expect(browserCsvToJson('id,note,empty\n1,"one, two ""quoted""\nthree",', { delimiter: ',', strict: true }))
      .toStrictEqual([{ id: '1', note: 'one, two "quoted"\nthree', empty: null }]);
  });

  test.each(['true', 1, null, {}, []])('rejects non-boolean strict=%j', strict => {
    expect(() => browserCsvToJson('', { strict } as unknown as CsvToJsonOptions)).toThrow(BrowserConfigurationError);
  });

  test.each([true, false])('maxRows counts exact data boundary with strict=%s', strict => {
    const options = { delimiter: ',', strict, maxRows: 2 };
    expect(browserCsvToJson('id\n1\n2', options)).toHaveLength(2);
    expect(browserCsvToJson('id', { ...options, maxRows: 1 })).toEqual([]);
    expect(() => browserCsvToJson('id\n1\n2\n3', options))
      .toThrow(expect.objectContaining({ code: 'LIMIT_ERROR', limit: 2, actual: 3 }));
    expect(browserCsvToJson('1\n2', { ...options, hasHeaders: false })).toHaveLength(2);
    expect(() => browserCsvToJson('1\n2\n3', { ...options, hasHeaders: false })).toThrow(/maximum limit/);
  });

  test('async and iterator exports inherit strict validation and renamed headerless rows', async () => {
    for (const parse of [browserCsvToJsonAsync, collectBrowserRows]) {
      await expect(parse('id,id\n1,2', { delimiter: ',', strict: true })).rejects.toBeInstanceOf(BrowserParsingError);
      await expect(parse('id,name\n1', { delimiter: ',', strict: true })).rejects.toMatchObject({
        details: { lineNumber: 2, expected: '2 fields', actual: '1 fields' }
      });
      await expect(parse('1,A', {
        delimiter: ',', strict: true, hasHeaders: false, renameMap: { column1: 'ID' }
      })).resolves.toStrictEqual([{ ID: '1', column2: 'A' }]);
      await expect(parse('', { strict: 'yes' } as unknown as CsvToJsonOptions)).rejects.toBeInstanceOf(BrowserConfigurationError);
    }
    expect(browserCsvToJsonIteratorAsync).toBe(browserCsvToJsonIterator);
  });
});
