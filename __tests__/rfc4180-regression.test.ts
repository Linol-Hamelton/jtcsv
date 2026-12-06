/**
 * RFC 4180 regressions found by driving the published package as a consumer.
 *
 * Three defects, all one family: the parser split records on newlines before
 * it understood quotes, and two "repair" layers existed to hide the damage by
 * deleting the data that broke them.
 *
 *   1. `csvToJson` threw "Unclosed quotes" on a valid record holding both an
 *      escaped quote and a newline — each feature worked on its own.
 *   2. `repairRowShifts` and `normalizeQuotes`, both on by default, then
 *      corrupted correctly parsed values: the normaliser collapsed every
 *      doubled quote and deleted any quote adjacent to a newline, so a round
 *      trip lost characters.
 *   3. The streaming transform kept the tail of `buffer.split` on a newline as
 *      the incomplete line, so a quoted newline straddling a chunk was cut in
 *      half and neither half parsed.
 *
 * Round-trip identity catches all three at once: whatever `jsonToCsv` writes,
 * `csvToJson` must read back unchanged.
 */
import { describe, test, expect } from '@jest/globals';
import { csvToJson, csvToJsonIterator, csvToJsonAsync, jsonToCsv, createCsvToJsonStream } from '../index';

const QUOTE = String.fromCharCode(34);
const LF = String.fromCharCode(10);
const CR = String.fromCharCode(13);

/** Values that exercise the quoting rules in the spec. */
const TRICKY: Record<string, string> = {
  'plain text': 'hello',
  'contains the delimiter': 'a,b',
  'contains a quote': 'he said ' + QUOTE + 'hi' + QUOTE,
  'contains a newline': 'line1' + LF + 'line2',
  'contains quoted CRLF': 'line1' + CR + LF + 'line2',
  'contains quoted CR': 'line1' + CR + 'line2',
  'quote next to a newline': 'a ' + QUOTE + 'q' + QUOTE + LF + 'b',
  'delimiter, quote and newline together': 'a,b ' + QUOTE + 'q' + QUOTE + LF + 'line2',
  'wrapped in quotes': QUOTE + 'wrapped' + QUOTE,
  'doubled quotes inside': 'a ' + QUOTE + QUOTE + 'b' + QUOTE + QUOTE + ' c',
  'a single quote character': QUOTE,
  'unicode and emoji': 'Москва 🚀 naïve'
};

describe('round-trip identity', () => {
  test.each(Object.entries(TRICKY))('%s survives json -> csv -> json', (_label, value) => {
    expect(csvToJson(jsonToCsv([{ v: value }]))[0].v).toBe(value);
  });

  test('a whole row of tricky values survives together', () => {
    const row = {
      id: '1',
      note: 'a,b ' + QUOTE + 'q' + QUOTE + LF + 'line2',
      tag: QUOTE + 'quoted' + QUOTE,
      plain: 'ok'
    };
    expect(csvToJson(jsonToCsv([row]))).toEqual([row]);
  });

  test('trailing whitespace is trimmed by default, kept with trim:false', () => {
    const padded = 'value   ';
    expect(csvToJson(jsonToCsv([{ v: padded }]))[0].v).toBe('value');
    expect(csvToJson(jsonToCsv([{ v: padded }]), { trim: false })[0].v).toBe(padded);
  });

  test('serialising twice is stable', () => {
    const once = jsonToCsv([{ v: 'a ' + QUOTE + 'q' + QUOTE + LF + 'b' }]);
    expect(jsonToCsv(csvToJson(once))).toBe(once);
  });
});

describe('parser accepts hand-written RFC 4180', () => {
  const header = 'x' + CR + LF;

  test('escaped quote', () => {
    const csv = header + QUOTE + 'he said ' + QUOTE + QUOTE + 'hi' + QUOTE + QUOTE + QUOTE;
    expect(csvToJson(csv)[0].x).toBe('he said ' + QUOTE + 'hi' + QUOTE);
  });

  test('embedded newline', () => {
    expect(csvToJson(header + QUOTE + 'l1' + LF + 'l2' + QUOTE)[0].x).toBe('l1' + LF + 'l2');
  });

  test.each([false, true])('quoted CR/LF content is preserved in batch and iterator with fastPath=%s', async useFastPath => {
    const csv = 'id,note\r\n001,"a\r\nb\rc\nd"\r\n002,"  padded\r\nvalue  "\r\n';
    const options = { delimiter: ',', trim: false, useFastPath };
    const expected = [{ id: '001', note: 'a\r\nb\rc\nd' }, { id: '002', note: '  padded\r\nvalue  ' }];
    expect(csvToJson(csv, options)).toEqual(expected);
    expect(Array.from(csvToJsonIterator(csv, options))).toEqual(expected);
    expect(await csvToJsonAsync(csv, options)).toEqual(expected);
    expect(csvToJson(csv, { ...options, strict: true })).toEqual(expected);
  });

  test('escaped quote and newline together — this used to throw', () => {
    const csv = header + QUOTE + 'a ' + QUOTE + QUOTE + 'q' + QUOTE + QUOTE + LF + 'b' + QUOTE;
    expect(csvToJson(csv)[0].x).toBe('a ' + QUOTE + 'q' + QUOTE + LF + 'b');
  });

  test('a value that is only a quote', () => {
    expect(csvToJson(header + QUOTE.repeat(4))[0].x).toBe(QUOTE);
  });

  test('a quoted newline does not start a new record', () => {
    const csv = 'a,b' + CR + LF + QUOTE + 'l1' + LF + 'l2' + QUOTE + ',2';
    expect(csvToJson(csv)).toEqual([{ a: 'l1' + LF + 'l2', b: '2' }]);
  });

  test('the standard parser reads a value that is quoted throughout', () => {
    // v / """q""\n""w"""  — the field opens, holds two escaped quotes, a
    // newline, two more escaped quotes, and closes.
    const csv = 'v' + CR + LF + QUOTE.repeat(3) + 'q' + QUOTE.repeat(2) + LF +
                QUOTE.repeat(2) + 'w' + QUOTE.repeat(3);
    expect(csvToJson(csv, { useFastPath: false })[0].v)
      .toBe(QUOTE + 'q' + QUOTE + LF + QUOTE + 'w' + QUOTE);
  });

  // csvToJson now routes any input containing a doubled quote to the standard
  // parser, because the fast path's quote-parity heuristic is unsound there.
  test('fast path agrees with the standard parser on quoted-throughout values', () => {
    const csv = 'v' + CR + LF + QUOTE.repeat(3) + 'q' + QUOTE.repeat(2) + LF +
                QUOTE.repeat(2) + 'w' + QUOTE.repeat(3);
    expect(csvToJson(csv, { useFastPath: true })).toEqual(csvToJson(csv, { useFastPath: false }));
  });
});

describe('streaming holds records across chunk boundaries', () => {
  const drain = (stream: any): Promise<any[]> => new Promise((resolve, reject) => {
    const rows: any[] = [];
    stream.on('data', (d: any) => rows.push(typeof d === 'string' ? JSON.parse(d) : d));
    stream.on('end', () => resolve(rows));
    stream.on('error', reject);
  });

  test('a quoted newline split across two writes stays one row', async () => {
    const stream = createCsvToJsonStream();
    const done = drain(stream);
    stream.write('a,b' + LF + QUOTE + 'x');   // the quoted field is left open
    stream.write(LF + 'y' + QUOTE + ',2' + LF);
    stream.end();
    expect(await done).toEqual([{ a: 'x' + LF + 'y', b: '2' }]);
  });

  test('a record fed one character at a time still parses', async () => {
    const csv = 'a,b' + LF + QUOTE + 'multi' + LF + 'line' + QUOTE + ',2' + LF;
    const stream = createCsvToJsonStream();
    const done = drain(stream);
    for (const ch of csv) stream.write(ch);
    stream.end();
    expect(await done).toEqual([{ a: 'multi' + LF + 'line', b: '2' }]);
  });

  test('an escaped quote split across writes stays escaped', async () => {
    const stream = createCsvToJsonStream();
    const done = drain(stream);
    stream.write('a' + LF + QUOTE + 'he said ' + QUOTE);
    stream.write(QUOTE + 'hi' + QUOTE.repeat(3) + LF);
    stream.end();
    expect(await done).toEqual([{ a: 'he said ' + QUOTE + 'hi' + QUOTE }]);
  });

  test('UTF-8 values and BOM survive every byte boundary', async () => {
    const bytes = Buffer.from('\uFEFFname\r\nМосква 🚀 naïve\r\n');
    const stream = createCsvToJsonStream({ delimiter: ',', trim: false });
    const done = drain(stream);
    for (const byte of bytes) stream.write(Buffer.from([byte]));
    stream.end();
    expect(await done).toStrictEqual([{ name: 'Москва 🚀 naïve' }]);
  });

  test.each(['\r\n', '\r', '\n'])('record terminator %j is not field data', async (ending) => {
    const stream = createCsvToJsonStream({ delimiter: ',', trim: false });
    const done = drain(stream);
    for (const char of `id,name${ending}1, A ${ending}`) stream.write(char);
    stream.end();
    expect(await done).toStrictEqual([{ id: '1', name: ' A ' }]);
  });

  test.each([false, true])('headerless final record is emitted with repair=%s', async (repairRowShifts) => {
    const stream = createCsvToJsonStream({ delimiter: ',', hasHeaders: false, repairRowShifts });
    const done = drain(stream);
    stream.end('1,A');
    expect(await done).toStrictEqual([{ column1: '1', column2: 'A' }]);
  });

  test('strict rejects duplicate effective headers before emitting data', async () => {
    const stream = createCsvToJsonStream({ delimiter: ',', strict: true, renameMap: { second: 'first' } });
    const done = drain(stream);
    stream.end('first,second\n1,2');
    await expect(done).rejects.toMatchObject({ code: 'PARSING_ERROR', lineNumber: 1, column: 2 });
  });

  test('strict also rejects a duplicate header without a final newline', async () => {
    const stream = createCsvToJsonStream({ strict: true, delimiter: ',' });
    const done = drain(stream);
    stream.end('id,id');
    await expect(done).rejects.toMatchObject({ code: 'PARSING_ERROR', lineNumber: 1 });
  });

  test('a header-only file after blank lines emits no rows at EOF', async () => {
    const stream = createCsvToJsonStream({ strict: true, delimiter: ',' });
    const done = drain(stream);
    stream.end('\n\nid,name');
    expect(await done).toStrictEqual([]);
  });

  test('strict stream errors count blank and multiline physical lines', async () => {
    const stream = createCsvToJsonStream({ strict: true, delimiter: ',' });
    const done = drain(stream);
    stream.end('\nid,note\n1,"one\ntwo"\n\n2');
    await expect(done).rejects.toMatchObject({ code: 'PARSING_ERROR', lineNumber: 6 });
  });
});
