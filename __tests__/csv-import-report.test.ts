import { describe, expect, test } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { ModuleKind, ScriptTarget, transpileModule } from 'typescript';
import { inspectCsv } from '../src/import/inspect-csv';
import type { CsvImportOptions, CsvImportReport } from '../src/import/inspect-csv';

describe('inspectCsv bounded import report', () => {
  test('returns an invalid but fully inspected report for empty input', () => {
    const report = inspectCsv('');
    expect(report).toEqual({
      valid: false, data: [], preview: [],
      errors: [{ code: 'EMPTY_INPUT', message: 'CSV has no header record', line: 1,
        column: 1, rowIndex: 0, context: '' }],
      meta: { delimiter: ',', headers: [], originalHeaders: [], recordsRead: 0,
        validRows: 0, invalidRows: 0, previewTruncated: false, errorsTruncated: false, complete: true }
    });
  });

  test('treats a BOM and blank lines alone as empty input', () => {
    expect(inspectCsv('\uFEFF\r\n\n\r').errors[0].code).toBe('EMPTY_INPUT');
  });

  test('accepts a header-only document and retains raw header whitespace', () => {
    const report = inspectCsv(' id , name ');
    expect(report.valid).toBe(true);
    expect(report.meta.originalHeaders).toEqual([' id ', ' name ']);
    expect(report.meta.headers).toEqual(['id', 'name']);
    expect(report.meta.recordsRead).toBe(0);
    expect(report.data).toEqual([]);
  });

  test('uses comma without delimiter guessing or coercion by default', () => {
    const report = inspectCsv('id;enabled\n001;true');
    expect(report.data).toEqual([{ 'id;enabled': '001;true' }]);
    expect(report.meta.delimiter).toBe(',');
  });

  test('honors explicit semicolon and tab delimiters', () => {
    for (const delimiter of [';', '\t']) {
      const report = inspectCsv(`id${delimiter}name\n1${delimiter}"A${delimiter}B"`, { delimiter });
      expect(report.data).toEqual([{ id: '1', name: `A${delimiter}B` }]);
    }
  });

  test('decodes quotes without stripping spreadsheet apostrophes', () => {
    const report = inspectCsv('id,note\n001,"one, two ""quoted"""\n002,\'=SUM(1)');
    expect(report.data).toEqual([{ id: '001', note: 'one, two "quoted"' }, { id: '002', note: "'=SUM(1)" }]);
    expect(report.preview[1].raw).toEqual(['002', "'=SUM(1)"]);
  });

  test('handles no final newline, trailing empty cells and quoted empty cells', () => {
    const report = inspectCsv('a,b,c\n1,"",');
    expect(report.valid).toBe(true);
    expect(report.preview[0].raw).toEqual(['1', '', '']);
    expect(report.data).toEqual([{ a: '1', b: '', c: '' }]);
  });

  test('removes only the initial BOM, leaving embedded BOM cell contents intact', () => {
    const report = inspectCsv('\uFEFFid,note\r\n1,"\uFEFFx"', { trim: false });
    expect(report.meta.originalHeaders).toEqual(['id', 'note']);
    expect(report.preview[0].raw).toEqual(['1', '\uFEFFx']);
  });

  test('preserves CRLF and multiline cells while tracking physical start lines', () => {
    const report = inspectCsv('\r\nid,note\r\n1,"one\r\ntwo"\r\n\r\n2,end\r\n');
    expect(report.preview).toEqual([
      { raw: ['1', 'one\r\ntwo'], line: 3, rowIndex: 1, valid: true, data: { id: '1', note: 'one\r\ntwo' } },
      { raw: ['2', 'end'], line: 6, rowIndex: 2, valid: true, data: { id: '2', note: 'end' } }
    ]);
  });

  test('counts CR, LF and CRLF as physical newlines, not logical quoted rows', () => {
    for (const newline of ['\n', '\r', '\r\n']) {
      const report = inspectCsv(['', 'id,note', '1,"a', 'b"', '', '2'].join(newline));
      expect(report.errors[0]).toMatchObject({ code: 'FIELD_COUNT_MISMATCH', line: 6, rowIndex: 2, column: 2 });
      expect(report.meta.recordsRead).toBe(2);
    }
  });

  test('skips empty physical records but retains quoted empty and whitespace records', () => {
    const report = inspectCsv('id\n\n""\n  \n\nlast\n');
    expect(report.preview.map(row => row.raw)).toEqual([[''], ['  '], ['last']]);
    expect(report.preview.map(row => row.line)).toEqual([3, 4, 6]);
    expect(report.data).toEqual([{ id: '' }, { id: '' }, { id: 'last' }]);
  });

  test('trims mapped values without changing decoded raw values', () => {
    const report = inspectCsv(' id , note \n 001 ,"  a  "');
    expect(report.meta.originalHeaders).toEqual([' id ', ' note ']);
    expect(report.preview[0].raw).toEqual([' 001 ', '  a  ']);
    expect(report.data).toEqual([{ id: '001', note: 'a' }]);
  });

  test('trim false preserves distinct headers and whitespace values', () => {
    const report = inspectCsv('id, id \n1, 2 ', { trim: false });
    expect(report.valid).toBe(true);
    expect(report.data).toEqual([{ id: '1', ' id ': ' 2 ' }]);
  });

  test('applies own rename entries after trim and checks required canonical names', () => {
    const report = inspectCsv(' id ,name\n1,A', { renameMap: { id: 'ID' }, requiredColumns: ['ID', 'name'] });
    expect(report.valid).toBe(true);
    expect(report.meta.headers).toEqual(['ID', 'name']);
    expect(report.data).toEqual([{ ID: '1', name: 'A' }]);
  });

  test('does not match required original names after canonical renaming', () => {
    const report = inspectCsv('id\n1\n2', { renameMap: { id: 'ID' }, requiredColumns: ['id'] });
    expect(report.errors[0]).toMatchObject({ code: 'MISSING_REQUIRED_COLUMN', rowIndex: 0, expected: 'id' });
    expect(report.data).toEqual([]);
    expect(report.preview.map(row => [row.raw, row.valid, row.data])).toEqual([[['1'], false, undefined], [['2'], false, undefined]]);
    expect(report.meta.invalidRows).toBe(2);
    expect(report.meta.complete).toBe(true);
  });

  test('rejects duplicate effective headers while preserving all duplicate cells', () => {
    const report = inspectCsv('id, id \n1,2\n3,4');
    expect(report.errors[0]).toMatchObject({ code: 'DUPLICATE_HEADER', line: 1, column: 2, rowIndex: 0, actual: 'id' });
    expect(report.meta.originalHeaders).toEqual(['id', ' id ']);
    expect(report.meta.headers).toEqual(['id', 'id']);
    expect(report.preview.map(row => row.raw)).toEqual([['1', '2'], ['3', '4']]);
    expect(report.data).toEqual([]);
  });

  test('detects collisions between renamed and unchanged headers', () => {
    const report = inspectCsv('id,name\n1,A', { renameMap: { id: 'name' } });
    expect(report.errors.map(issue => issue.code)).toEqual(['DUPLICATE_HEADER']);
    expect(report.data).toEqual([]);
  });

  test('detects collisions between two renamed headers', () => {
    const report = inspectCsv('id,name\n1,A', { renameMap: { id: 'value', name: 'value' } });
    expect(report.meta.headers).toEqual(['value', 'value']);
    expect(report.errors[0].code).toBe('DUPLICATE_HEADER');
  });

  test('reports empty original and empty renamed effective headers', () => {
    for (const [csv, options] of [['id, \n1,2', {}], ['id,name\n1,2', { renameMap: { name: '' } }]] as const) {
      const report = inspectCsv(csv, options);
      expect(report.errors[0]).toMatchObject({ code: 'EMPTY_HEADER', column: 2 });
      expect(report.data).toEqual([]);
      expect(report.preview[0].raw).toEqual(['1', '2']);
    }
  });

  test('supports special property names as enumerable own data on plain objects', () => {
    const report = inspectCsv('__proto__,constructor,toString\nhello,world,text');
    const row = report.data[0];
    expect(report.valid).toBe(true);
    expect(Object.getPrototypeOf(row)).toBe(Object.prototype);
    expect(Object.keys(row)).toEqual(['__proto__', 'constructor', 'toString']);
    expect(JSON.stringify(row)).toBe('{"__proto__":"hello","constructor":"world","toString":"text"}');
  });

  test('uses own special rename keys and supports a null-prototype rename map', () => {
    const renameMap = Object.create(null) as Record<string, string>;
    renameMap.__proto__ = 'ID';
    renameMap.name = '__proto__';
    const report = inspectCsv('__proto__,name\n1,A', { renameMap, requiredColumns: ['ID', '__proto__'] });
    expect(report.meta.headers).toEqual(['ID', '__proto__']);
    expect(JSON.stringify(report.data[0])).toBe('{"ID":"1","__proto__":"A"}');
    expect(Object.getPrototypeOf(report.data[0])).toBe(Object.prototype);
  });

  test('reports extra and missing fields with numeric expected and actual counts, then recovers', () => {
    const report = inspectCsv('id,name\n1,A,extra\n2\n3,C');
    expect(report.errors).toMatchObject([
      { code: 'FIELD_COUNT_MISMATCH', line: 2, column: 3, rowIndex: 1, expected: 2, actual: 3 },
      { code: 'FIELD_COUNT_MISMATCH', line: 3, column: 2, rowIndex: 2, expected: 2, actual: 1 }
    ]);
    expect(report.preview.map(row => row.raw)).toEqual([['1', 'A', 'extra'], ['2'], ['3', 'C']]);
    expect(report.data).toEqual([{ id: '3', name: 'C' }]);
    expect(report.meta).toMatchObject({ recordsRead: 3, validRows: 1, invalidRows: 2, complete: true });
    expect(report.valid).toBe(false);
  });

  test('keeps scanning and counting valid rows after the preview window fills', () => {
    const report = inspectCsv('id\n1\n2\n3', { previewRows: 1 });
    expect(report.data).toEqual([{ id: '1' }]);
    expect(report.preview).toHaveLength(1);
    expect(report.data[0]).toBe(report.preview[0].data);
    expect(report.meta).toMatchObject({ recordsRead: 3, validRows: 3, previewTruncated: true, complete: true });
    expect(report.valid).toBe(true);
  });

  test('does not refill preview with later valid rows when its retained records are invalid', () => {
    const report = inspectCsv('id,name\n1\n2,B\n3,C', { previewRows: 1 });
    expect(report.data).toEqual([]);
    expect(report.preview).toEqual([{ raw: ['1'], line: 2, rowIndex: 1, valid: false }]);
    expect(report.meta.validRows).toBe(2);
  });

  test('previewRows zero performs inspection without retaining data or raw records', () => {
    const report = inspectCsv('id,name\n1\n2,B', { previewRows: 0 });
    expect(report.preview).toEqual([]);
    expect(report.data).toEqual([]);
    expect(report.meta).toMatchObject({ recordsRead: 2, validRows: 1, invalidRows: 1, previewTruncated: true, complete: true });
    expect(inspectCsv('id', { previewRows: 0 }).meta.previewTruncated).toBe(false);
  });

  test('defaults to at most twenty preview records', () => {
    const report = inspectCsv(`id\n${Array.from({ length: 25 }, (_, index) => index).join('\n')}`);
    expect(report.preview).toHaveLength(20);
    expect(report.data).toHaveLength(20);
    expect(report.meta.validRows).toBe(25);
  });

  test('marks preview truncation only when data records are omitted', () => {
    expect(inspectCsv('id\n1\n2\n\n', { previewRows: 2 }).meta.previewTruncated).toBe(false);
    expect(inspectCsv('id\n1\n2\n3', { previewRows: 2 }).meta.previewTruncated).toBe(true);
  });

  test('accepts exact maxRows boundary and ignores trailing blank lines', () => {
    const report = inspectCsv('id\n1\n2\n\r\n', { maxRows: 2 });
    expect(report.valid).toBe(true);
    expect(report.meta).toMatchObject({ recordsRead: 2, complete: true, previewTruncated: false });
  });

  test('stops at maxRows without parsing the extra malformed record', () => {
    const report = inspectCsv('id\n1\n\n"unterminated', { maxRows: 1 });
    expect(report.errors).toMatchObject([{ code: 'MAX_ROWS_EXCEEDED', line: 4, rowIndex: 2, expected: 1, actual: 2 }]);
    expect(report.data).toEqual([{ id: '1' }]);
    expect(report.meta).toMatchObject({ recordsRead: 1, validRows: 1, complete: false, previewTruncated: true });
  });

  test('counts invalid as well as valid data records against maxRows', () => {
    const report = inspectCsv('id,name\n1\n2,B\n3,C', { maxRows: 2 });
    expect(report.errors.map(issue => issue.code)).toEqual(['FIELD_COUNT_MISMATCH', 'MAX_ROWS_EXCEEDED']);
    expect(report.meta).toMatchObject({ recordsRead: 2, validRows: 1, invalidRows: 1 });
  });

  test('enforces the default one-hundred-thousand-record boundary', () => {
    const report = inspectCsv(`id\n${'x\n'.repeat(100001)}`, { previewRows: 0 });
    expect(report.meta.recordsRead).toBe(100000);
    expect(report.errors[0].code).toBe('MAX_ROWS_EXCEEDED');
    expect(report.data).toEqual([]);
  });

  test('stops immediately on reaching the error budget rather than inspecting remaining rows', () => {
    const report = inspectCsv(`id,name\n1\n2\n${'3\n'.repeat(10000)}"unclosed`, { maxErrors: 2 });
    expect(report.errors).toHaveLength(2);
    expect(report.meta).toMatchObject({ recordsRead: 2, invalidRows: 2, complete: false, errorsTruncated: true });
    expect(report.preview).toHaveLength(2);
  });

  test('uses a conservative errorsTruncated flag even if the error budget is reached at EOF', () => {
    const report = inspectCsv('id,name\n1', { maxErrors: 1 });
    expect(report.meta).toMatchObject({ recordsRead: 1, complete: false, errorsTruncated: true, previewTruncated: false });
  });

  test('bounds header diagnostics and never constructs data when the header error budget stops inspection', () => {
    const report = inspectCsv(`${'id,'.repeat(10000)}id\n${'x,'.repeat(10000)}x`, { maxErrors: 3 });
    expect(report.errors).toHaveLength(3);
    expect(report.meta).toMatchObject({ recordsRead: 0, complete: false, errorsTruncated: true, previewTruncated: true });
    expect(report.data).toEqual([]);
    expect(report.preview).toEqual([]);
  });

  test('reports unclosed quotes as fatal without returning the partial record', () => {
    const report = inspectCsv('id,note\n1,ok\n2,"one\ntwo\n3,no');
    expect(report.errors[0]).toMatchObject({ code: 'UNCLOSED_QUOTE', line: 3, column: 2, rowIndex: 2 });
    expect(report.data).toEqual([{ id: '1', note: 'ok' }]);
    expect(report.meta).toMatchObject({ recordsRead: 1, validRows: 1, invalidRows: 0, complete: false, previewTruncated: true });
  });

  test('rejects quotes inside unquoted fields and text or whitespace after a closing quote', () => {
    for (const row of ['a"b', '"a"b', '"a" ']) {
      const report = inspectCsv(`id\n${row}\ngood`);
      expect(report.errors[0]).toMatchObject({ code: 'INVALID_QUOTE', line: 2, column: 1, rowIndex: 1 });
      expect(report.meta.recordsRead).toBe(0);
      expect(report.meta.complete).toBe(false);
      expect(report.preview).toEqual([]);
    }
  });

  test('does not resynchronize a malformed header or create ambiguous mapped data', () => {
    const report = inspectCsv('id,"name\n1,A\n2,B');
    expect(report.errors[0]).toMatchObject({ code: 'UNCLOSED_QUOTE', rowIndex: 0, line: 1, column: 2 });
    expect(report.meta.originalHeaders).toEqual([]);
    expect(report.data).toEqual([]);
    expect(report.meta.complete).toBe(false);
  });

  test('checks decoded field length exactly and stops on a longer field', () => {
    expect(inspectCsv('id\n"a""b"', { maxFieldLength: 3 }).valid).toBe(true);
    const report = inspectCsv('id\nabcd\ngood', { maxFieldLength: 3 });
    expect(report.errors[0]).toMatchObject({ code: 'MAX_FIELD_LENGTH_EXCEEDED', line: 2,
      rowIndex: 1, column: 1, expected: 3, actual: 4 });
    expect(report.meta.recordsRead).toBe(0);
    expect(report.meta.complete).toBe(false);
  });

  test('checks source record length including quote syntax and delimiters but not terminators', () => {
    expect(inspectCsv('a,b\r\n1,2\r\n', { maxRecordLength: 3 }).valid).toBe(true);
    const report = inspectCsv('id\n"abc"\nokay', { maxRecordLength: 4 });
    expect(report.errors[0]).toMatchObject({ code: 'MAX_RECORD_LENGTH_EXCEEDED', line: 2,
      rowIndex: 1, expected: 4, actual: 5 });
    expect(report.meta.complete).toBe(false);
  });

  test('applies length limits to headers and multiline/escaped fields with no unbounded fatal context', () => {
    expect(inspectCsv('longheader\nx', { maxFieldLength: 3 }).errors[0])
      .toMatchObject({ code: 'MAX_FIELD_LENGTH_EXCEEDED', rowIndex: 0 });
    expect(inspectCsv('id\n"a\r\nb"', { maxFieldLength: 3 }).errors[0])
      .toMatchObject({ code: 'MAX_FIELD_LENGTH_EXCEEDED', actual: 4 });
    const report = inspectCsv(`id\n${'x'.repeat(1000000)}`, { maxFieldLength: 2 });
    expect(report.errors[0].context.length).toBeLessThanOrEqual(160);
    expect(JSON.stringify(report.errors[0]).length).toBeLessThan(500);
    expect(report.preview).toEqual([]);
  });

  test('bounds structural and header diagnostic payloads without altering retained raw cells', () => {
    const cell = 'x'.repeat(500);
    const structural = inspectCsv(`id\n${cell},extra`);
    expect(structural.errors[0].context.length).toBe(160);
    expect(structural.preview[0].raw[0]).toBe(cell);
    const headers = inspectCsv(`${cell},${cell}`);
    expect(String(headers.errors[0].actual).length).toBe(160);
    expect(headers.meta.originalHeaders).toEqual([cell, cell]);
  });

  test('diagnostic context does not copy following records or later multiline physical lines', () => {
    const report = inspectCsv('id,name\n1\n2,private\n3,"a\nb",extra');
    expect(report.errors.map(issue => issue.context)).toEqual(['1', '3,"a']);
    expect(report.preview[2].raw).toEqual(['3', 'a\nb', 'extra']);
  });

  test('coerces booleans only when enabled while leaving raw cells unchanged', () => {
    const csv = 'a,b,c,d\ntrue,FALSE,1,yes';
    expect(inspectCsv(csv).data).toEqual([{ a: 'true', b: 'FALSE', c: '1', d: 'yes' }]);
    const report = inspectCsv(csv, { parseBooleans: true });
    expect(report.data).toEqual([{ a: true, b: false, c: '1', d: 'yes' }]);
    expect(report.preview[0].raw).toEqual(['true', 'FALSE', '1', 'yes']);
  });

  test('converts only finite decimal values with safe round-trip precision and no leading-zero IDs', () => {
    const values = ['42', '-2', '+3', '.5', '1.', '1.25', '1e3', '-2.5e-2', '0.10', '-0',
      '001', '+001', '-001', '9007199254740993', '1e999', '1e-999', '0.10000000000000001',
      '0x10', 'Infinity', 'NaN', ' 4 ', "'5", ''];
    const report = inspectCsv(`value\n${values.map(value => `"${value}"`).join('\n')}`, { parseNumbers: true, previewRows: 100 });
    expect(report.data.map(row => row.value)).toEqual([42, -2, 3, 0.5, 1, 1.25, 1000, -0.025, 0.1, -0,
      '001', '+001', '-001', '9007199254740993', '1e999', '1e-999', '0.10000000000000001',
      '0x10', 'Infinity', 'NaN', 4, "'5", '']);
    expect(report.preview.map(row => row.raw[0])).toEqual(values);
  });

  test('combined opt-in coercions do not throw on numeric or boolean values and respect trim false', () => {
    const report = inspectCsv('id,enabled,note\n12,true,hello\n13,FALSE,world', { parseNumbers: true, parseBooleans: true });
    expect(report.data).toEqual([{ id: 12, enabled: true, note: 'hello' }, { id: 13, enabled: false, note: 'world' }]);
    expect(inspectCsv('id\n 1 ', { trim: false, parseNumbers: true }).data).toEqual([{ id: ' 1 ' }]);
  });

  test('rejects invalid input, unknown options and wrong option types before reading empty input', () => {
    for (const csv of [null, undefined, 1, [], {}]) {
      expect(() => inspectCsv(csv as unknown as string)).toThrow(TypeError);
    }
    for (const options of [null, [], 1, { previewRow: 2 }, { signal: {} }, { async: true },
      { trim: 'true' }, { parseNumbers: 1 }, { parseBooleans: null },
      { delimiter: '' }, { delimiter: ',;' }, { delimiter: '"' }, { delimiter: '\n' }, { delimiter: '\r' }]) {
      expect(() => inspectCsv('', options as CsvImportOptions)).toThrow(TypeError);
    }
    expect(() => inspectCsv('', { [Symbol('unknown')]: true } as CsvImportOptions)).toThrow(TypeError);
  });

  test('validates finite integer limits and bounded preview/error capacities', () => {
    for (const key of ['maxRows', 'maxErrors', 'maxFieldLength', 'maxRecordLength']) {
      for (const value of [0, -1, 1.5, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1, '2', null]) {
        expect(() => inspectCsv('', { [key]: value } as CsvImportOptions)).toThrow(RangeError);
      }
    }
    for (const value of [-1, 0.5, Infinity, NaN, 1001]) {
      expect(() => inspectCsv('', { previewRows: value })).toThrow(RangeError);
    }
    expect(() => inspectCsv('', { maxErrors: 1001 })).toThrow(RangeError);
    expect(inspectCsv('id\n1', { previewRows: 1000, maxErrors: 1000 }).valid).toBe(true);
  });

  test('validates required names and rename records without accepting prototype-derived mappings', () => {
    for (const requiredColumns of ['id', [1], [''], [' '], ['id', 'id'], new Array(1)]) {
      expect(() => inspectCsv('', { requiredColumns } as CsvImportOptions)).toThrow(TypeError);
    }
    for (const renameMap of [null, [], 'x', { id: 1 }, new Date(), Object.create({ id: 'ID' })]) {
      expect(() => inspectCsv('', { renameMap } as CsvImportOptions)).toThrow(TypeError);
    }
    const inherited = Object.create({ trim: false, maxRows: 0 }) as CsvImportOptions;
    expect(inspectCsv(' id \n 1 ', inherited).data).toEqual([{ id: '1' }]);
  });

  test('runs standalone in a browser-like context without Node globals or imports', () => {
    const source = readFileSync(`${__dirname}/../src/import/inspect-csv.ts`, 'utf8');
    const javascript = transpileModule(source, { compilerOptions: { module: ModuleKind.CommonJS, target: ScriptTarget.ES2022 } }).outputText;
    const exports: { inspectCsv?: (csv: string) => CsvImportReport } = {};
    runInNewContext(javascript, { exports }, { timeout: 1000 });
    const report = exports.inspectCsv!('id\n1');
    expect(report.data).toEqual([{ id: '1' }]);
    expect(report.valid).toBe(true);
  });
});
