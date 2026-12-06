import { describe, expect, test } from '@jest/globals';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { ModuleKind, ScriptTarget, transpileModule } from 'typescript';
import { createCsvInspection, inspectCsv } from '../src/import/inspect-csv';
import type { CsvImportOptions, CsvImportReport } from '../src/import/inspect-csv';

const fixtures: { name: string; csv: string; options?: CsvImportOptions }[] = [
  { name: 'empty input', csv: '' },
  { name: 'BOM and empty physical lines', csv: '\uFEFF\r\n\n\r' },
  { name: 'header without newline', csv: ' id , name ' },
  { name: 'BOM, embedded BOM and CRLF', csv: '\uFEFFid,note\r\n1,"\uFEFFx"', options: { trim: false } },
  { name: 'escaped quote pairs', csv: 'id,note\n001,"one, two ""quoted"""\n002,\'=SUM(1)' },
  { name: 'multiline cells and physical lines', csv: '\r\nid,note\r\n1,"one\r\ntwo"\r\n\r\n2,end\r\n' },
  { name: 'bare CR and LF inside quoted cells', csv: 'id,note\r1,"a\rb\nc"\r\n2,end' },
  { name: 'empty cells and final delimiter', csv: 'a,b,c\n1,"",' },
  { name: 'blank versus quoted-empty and whitespace rows', csv: 'id\n\n""\n  \n\nlast\n' },
  { name: 'semicolon delimiter', csv: 'id;note\n1;"a;b"', options: { delimiter: ';' } },
  { name: 'tab delimiter', csv: 'id\tnote\n1\t"a\tb"', options: { delimiter: '\t' } },
  { name: 'astral characters split into UTF-16 units', csv: 'id,note\n1,"\uD83D\uDE00\uD83C\uDF0D"' },
  { name: 'duplicate effective headers', csv: 'id, id \n1,2\n3,4' },
  { name: 'renamed collisions', csv: 'id,name\n1,A', options: { renameMap: { id: 'name' } } },
  { name: 'empty effective headers', csv: 'id,name\n1,A', options: { renameMap: { name: '' } } },
  { name: 'missing canonical required names', csv: 'id\n1\n2', options: { renameMap: { id: 'ID' }, requiredColumns: ['id', 'false'] } },
  { name: 'special own keys', csv: '__proto__,constructor,toString,false\n1,2,3,4', options: { requiredColumns: ['__proto__', 'false'] } },
  { name: 'recoverable field widths', csv: 'id,name\n1,A,extra\n2\n3,C' },
  { name: 'first physical diagnostic context', csv: 'id,name\n1\n2,private\n3,"a\nb",extra' },
  { name: 'preview window retains invalid records', csv: 'id,name\n1\n2,B\n3,C', options: { previewRows: 1 } },
  { name: 'zero preview', csv: 'id,name\n1\n2,B', options: { previewRows: 0 } },
  { name: 'exact maxRows and trailing blanks', csv: 'id\n1\n2\n\r\n', options: { maxRows: 2 } },
  { name: 'maxRows before malformed quote', csv: 'id\n1\n\r\n"unterminated', options: { maxRows: 1 } },
  { name: 'maxRows context before quoted physical newline', csv: 'id\n1\n"a\r\nb', options: { maxRows: 1 } },
  { name: 'maxRows context capped at 160', csv: `id\n1\n${'x'.repeat(180)}"`, options: { maxRows: 1, maxFieldLength: 2 } },
  { name: 'invalid rows also count toward maxRows', csv: 'id,name\n1\n2,B\n3,C', options: { maxRows: 2 } },
  { name: 'error budget reached at EOF', csv: 'id,name\n1', options: { maxErrors: 1 } },
  { name: 'error budget followed only by blanks', csv: 'id,name\n1\r\n\n\r', options: { maxErrors: 1 } },
  { name: 'error budget followed by malformed row', csv: 'id,name\n1\n\n"unclosed', options: { maxErrors: 1 } },
  { name: 'header error budget with data', csv: 'id,id\n1,2', options: { maxErrors: 1 } },
  { name: 'header error budget with only blanks', csv: 'id,id\r\n\r\n', options: { maxErrors: 1 } },
  { name: 'required-column error budget', csv: 'id\n1', options: { requiredColumns: ['missing'], maxErrors: 1 } },
  { name: 'fatal unclosed data quote', csv: 'id,note\n1,ok\n2,"one\ntwo\n3,no' },
  { name: 'fatal unclosed header quote', csv: 'id,"name\n1,A\n2,B' },
  { name: 'fatal quote in unquoted field', csv: 'id\na"b\ngood' },
  { name: 'fatal text after quote', csv: 'id\n"a"b\ngood' },
  { name: 'fatal whitespace after quote', csv: 'id\n"a" \ngood' },
  { name: 'field quota with escaped quotes', csv: 'id\n"a""b"', options: { maxFieldLength: 2 } },
  { name: 'field quota with quoted CRLF', csv: 'id\n"a\r\nb"', options: { maxFieldLength: 2 } },
  { name: 'field quota header failure', csv: 'longheader\nx', options: { maxFieldLength: 3 } },
  { name: 'field quota context capped at 160', csv: `id\n${'x'.repeat(180)}\ngood`, options: { maxFieldLength: 2 } },
  { name: 'record quota with delimiters', csv: 'a,b\n1,2,3', options: { maxRecordLength: 3 } },
  { name: 'record quota with escaped quote pair', csv: 'id\n"a""b"', options: { maxRecordLength: 3 } },
  { name: 'record quota with quoted CRLF', csv: 'id\n"a\r\nb"', options: { maxRecordLength: 3 } },
  { name: 'record quota excludes terminator CRLF', csv: 'a,b\r\n1,2\r\n', options: { maxRecordLength: 3 } },
  { name: 'coercion keeps raw apostrophes IDs and rounded decimals', csv: 'a,b,c,d,e\n001,true,0.10000000000000001,\'5,-0', options: { parseNumbers: true, parseBooleans: true } }
];

function fromChunks(chunks: string[], options?: CsvImportOptions): CsvImportReport {
  const inspection = createCsvInspection(options);
  for (const chunk of chunks) {
    inspection.write(chunk);
  }
  return inspection.end();
}

describe('shared incremental CSV inspection', () => {
  test.each(fixtures)('$name matches sync inspection at every UTF-16 split', ({ csv, options }) => {
    const expected = inspectCsv(csv, options);
    for (let split = 0; split <= csv.length; split++) {
      expect(fromChunks([csv.slice(0, split), '', csv.slice(split)], options)).toStrictEqual(expected);
    }
    expect(fromChunks(csv.split(''), options)).toStrictEqual(expected);
  });

  test('preserves escaped quotes and CRLF quota increments across chunk boundaries', () => {
    const field = fromChunks(['id\n"a\r', '\nb"'], { maxFieldLength: 2 });
    expect(field.errors).toStrictEqual([{ code: 'MAX_FIELD_LENGTH_EXCEEDED',
      message: 'Decoded field length exceeds maxFieldLength', line: 2, column: 1,
      rowIndex: 1, context: '"a', expected: 2, actual: 3 }]);
    const record = fromChunks(['id\n"a"', '"b"'], { maxRecordLength: 3 });
    expect(record.errors[0]).toMatchObject({ code: 'MAX_RECORD_LENGTH_EXCEEDED', actual: 4, context: '"a""b"' });
    const valid = fromChunks(['id\r', '\n"a"', '"b"', '\r', '\n']);
    expect(valid.preview).toStrictEqual([{ raw: ['a"b'], line: 2, rowIndex: 1, valid: true, data: { id: 'a"b' } }]);
  });

  test('reports only completed records in live progress and shares retained data objects', () => {
    const inspection = createCsvInspection();
    const live = inspection.getReport();
    inspection.write('id,note\r\n1,"a\r');
    expect(live.meta.recordsRead).toBe(0);
    inspection.write('\nb"\r');
    expect(live.meta).toMatchObject({ recordsRead: 1, validRows: 1, invalidRows: 0 });
    inspection.write('\n2,end');
    expect(live.meta.recordsRead).toBe(1);
    const report = inspection.end();
    expect(report).toBe(live);
    expect(report.meta.recordsRead).toBe(2);
    expect(report.preview[0].data).toBe(report.data[0]);
    expect(report.valid).toBe(true);
  });

  test('maxRows waits through trailing blank lines rather than declaring truncation', () => {
    const inspection = createCsvInspection({ maxRows: 1 });
    inspection.write('id\n1\r');
    for (let index = 0; index < 1000; index++) {
      inspection.write('\n\r');
    }
    expect(inspection.isStopped).toBe(false);
    expect(inspection.getReport().meta).toMatchObject({ recordsRead: 1, complete: true, previewTruncated: false });
    expect(inspection.end().valid).toBe(true);
  });

  test('maxRows reads only the bounded first physical context, never the malformed extra record', () => {
    const inspection = createCsvInspection({ maxRows: 1, maxFieldLength: 2 });
    inspection.write('id\n1\n\r\n"');
    expect(inspection.isStopped).toBe(false);
    expect(inspection.getReport().errors[0]).toMatchObject({ code: 'MAX_ROWS_EXCEEDED', line: 4, context: '"' });
    inspection.write('x'.repeat(159));
    expect(inspection.isStopped).toBe(true);
    const before = JSON.stringify(inspection.getReport());
    inspection.write('"invalid\nmore');
    expect(JSON.stringify(inspection.getReport())).toBe(before);
    expect(inspection.end().errors).toHaveLength(1);
    expect(inspection.end().errors[0].context).toBe(`"${'x'.repeat(159)}`);
  });

  test('fatal diagnostics finish their context before stopping and ignore later text writes', () => {
    const inspection = createCsvInspection({ maxFieldLength: 2, maxErrors: 1 });
    inspection.write('id\nxxx');
    expect(inspection.isStopped).toBe(false);
    expect(inspection.getReport().meta).toMatchObject({ recordsRead: 0, complete: false,
      errorsTruncated: true, previewTruncated: true });
    inspection.write('y'.repeat(157));
    expect(inspection.isStopped).toBe(true);
    const report = inspection.end();
    expect(report.errors[0].context).toBe(`xxx${'y'.repeat(157)}`);
    expect(report.preview).toEqual([]);
    expect(report.valid).toBe(false);
  });

  test('fatal context ends at its first physical newline even if quoted', () => {
    const inspection = createCsvInspection({ maxFieldLength: 2 });
    inspection.write('id\n"abc');
    expect(inspection.isStopped).toBe(false);
    inspection.write('\r');
    expect(inspection.isStopped).toBe(true);
    inspection.write('\nprivate');
    expect(inspection.end().errors[0].context).toBe('"abc');
  });

  test.each(['id,id\n', 'id,name\n1\n'])('error-budget lookahead preserves preview flags for %j', prefix => {
    const exact = createCsvInspection({ maxErrors: 1 });
    exact.write(prefix);
    exact.write('\r\n\n');
    expect(exact.isStopped).toBe(false);
    expect(exact.end().meta).toMatchObject({ previewTruncated: false, errorsTruncated: true, complete: false });
    const extra = createCsvInspection({ maxErrors: 1 });
    extra.write(prefix);
    extra.write('\n\r\n');
    expect(extra.isStopped).toBe(false);
    extra.write('"');
    expect(extra.isStopped).toBe(true);
    expect(extra.end().meta).toMatchObject({ previewTruncated: true, errorsTruncated: true, complete: false });
    expect(extra.end().errors).toHaveLength(1);
  });

  test('stops at the error budget without peeking when preview was already truncated', () => {
    const inspection = createCsvInspection({ previewRows: 0, maxErrors: 1 });
    inspection.write('id,name\n1\n');
    expect(inspection.isStopped).toBe(true);
    inspection.write('"unclosed');
    expect(inspection.end().errors.map(issue => issue.code)).toEqual(['FIELD_COUNT_MISMATCH']);
  });

  test('end is idempotent and all later writes reject rather than changing the report', () => {
    const inspection = createCsvInspection();
    inspection.write('id\n1');
    const report = inspection.end();
    expect(inspection.isStopped).toBe(true);
    expect(inspection.end()).toBe(report);
    expect(inspection.getReport()).toBe(report);
    expect(() => inspection.write('2')).toThrow(TypeError);
    expect(() => inspection.write('')).toThrow(TypeError);
    expect(report.data).toEqual([{ id: '1' }]);
  });

  test('validates options eagerly, including missing-required names that look like false values', () => {
    for (const options of [null, [], { signal: {} }, { onProgress: () => undefined },
      { chunkSize: 1 }, { trim: 'true' }, { requiredColumns: false }, { renameMap: { id: false } }]) {
      expect(() => createCsvInspection(options as unknown as CsvImportOptions)).toThrow(TypeError);
    }
    expect(() => createCsvInspection({ maxRows: 0 })).toThrow(RangeError);
    expect(() => createCsvInspection({ maxErrors: 1001 })).toThrow(RangeError);
    expect(() => createCsvInspection({ [Symbol('unknown')]: false } as CsvImportOptions)).toThrow(TypeError);
    const inspection = createCsvInspection({ requiredColumns: ['false'] });
    inspection.write('id\n1');
    expect(inspection.end().errors).toMatchObject([{ code: 'MISSING_REQUIRED_COLUMN', expected: 'false' }]);
    expect(inspection.end().preview[0]).toMatchObject({ valid: false, raw: ['1'] });
  });

  test('rejects non-text chunks without consuming input', () => {
    const inspection = createCsvInspection();
    expect(() => inspection.write(null as unknown as string)).toThrow(TypeError);
    inspection.write('id\n1');
    expect(inspection.end().valid).toBe(true);
  });

  test('bounds a delimiter-only column vector with the source record quota', () => {
    const inspection = createCsvInspection({ maxRecordLength: 3 });
    inspection.write('id\n,,,');
    inspection.write(','.repeat(100000));
    expect(inspection.isStopped).toBe(true);
    const report = inspection.end();
    expect(report.errors[0]).toMatchObject({ code: 'MAX_RECORD_LENGTH_EXCEEDED', column: 4, expected: 3, actual: 4 });
    expect(report.errors[0].context).toHaveLength(160);
    expect(report.meta.recordsRead).toBe(0);
    expect(report.preview).toEqual([]);
  });

  test('accepts many independent chunks while retaining only the preview window', () => {
    const inspection = createCsvInspection({ previewRows: 2, maxRows: 50000, maxRecordLength: 12 });
    inspection.write('id,note\n');
    for (let index = 0; index < 20000; index++) {
      inspection.write(`${index},value\n`);
    }
    const report = inspection.end();
    expect(report.valid).toBe(true);
    expect(report.meta).toMatchObject({ recordsRead: 20000, validRows: 20000, previewTruncated: true, complete: true });
    expect(report.preview).toHaveLength(2);
    expect(report.data).toEqual([{ id: '0', note: 'value' }, { id: '1', note: 'value' }]);
  });

  test('flat field blocks preserve decoded characters and reset between fields', () => {
    const first = `${'a'.repeat(4095)}"\r\n\uD83D\uDE00${'b'.repeat(4097)}`;
    const second = `${'c'.repeat(4096)}\r\n"`;
    const quote = (value: string): string => `"${value.split('"').join('""')}"`;
    const csv = `first,second,empty\n${quote(first)},${quote(second)},\nsmall,next,`;
    const inspection = createCsvInspection({ trim: false });
    for (let offset = 0; offset < csv.length; offset += 4096) {
      inspection.write(csv.slice(offset, offset + 4096));
    }
    const report = inspection.end();
    expect(report.valid).toBe(true);
    expect(report.preview.map(row => row.raw)).toEqual([[first, second, ''], ['small', 'next', '']]);
    expect(report).toStrictEqual(inspectCsv(csv, { trim: false }));
  });

  test.each([256 * 1024, 1024 * 1024])('twenty retained %i-code-unit raw fields fit a 128 MiB heap', fieldSize => {
    const source = readFileSync(`${__dirname}/../src/import/inspect-csv.ts`, 'utf8');
    const javascript = transpileModule(source, {
      compilerOptions: { module: ModuleKind.CommonJS, target: ScriptTarget.ES2022 }
    }).outputText;
    const result = spawnSync(process.execPath, ['--max-old-space-size=128', '--expose-gc'], {
      input: `${javascript}
        const assert = require('node:assert/strict');
        const text = 'x'.repeat(${fieldSize});
        const csv = 'h\\n' + Array(20).fill(text).join('\\n');
        const report = exports.inspectCsv(csv, { trim: false });
        assert.equal(report.valid, true);
        assert.equal(report.preview.length, 20);
        assert.equal(report.preview[19].raw[0], text);
        const inspection = exports.createCsvInspection({ trim: false });
        inspection.write('h\\n');
        for (let row = 0; row < 20; row++) {
          for (let offset = 0; offset < text.length; offset += 16384) {
            inspection.write(text.slice(offset, offset + 16384));
          }
          inspection.write('\\n');
        }
        const incremental = inspection.end();
        assert.equal(incremental.valid, true);
        assert.equal(incremental.preview.length, 20);
        assert.equal(incremental.preview[19].raw[0], text);
        global.gc();
        assert.ok(process.memoryUsage().heapUsed < 80 * 1024 * 1024);
      `,
      encoding: 'utf8', timeout: 20000, windowsHide: true
    });
    expect(result.error).toBeUndefined();
    expect({ status: result.status, signal: result.signal, stderr: result.stderr }).toEqual({ status: 0, signal: null, stderr: '' });
  }, 30000);
});
