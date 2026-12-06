import { Blob, File } from 'node:buffer';
import {
  jsonToCsv,
  jsonToCsvAsync,
  jsonToCsvIterator
} from '../src/browser/json-to-csv-browser';
import {
  csvToJsonStream,
  jsonToCsvStream,
  jsonToNdjsonStream
} from '../src/browser/streams';
import { csvToJson } from '../src/browser/csv-to-json-browser';
import { ConfigurationError, LimitError } from '../src/browser/errors-browser';
import type { JsonToCsvOptions } from '../src/types';

async function collect<T>(input: AsyncIterable<T> | ReadableStream<T>): Promise<T[]> {
  const rows: T[] = [];
  if ('getReader' in input) {
    const reader = input.getReader();
    try {
      for (;;) {
        const result = await reader.read();
        if (result.done) {
          return rows;
        }
        rows.push(result.value);
      }
    } finally {
      reader.releaseLock();
    }
  }
  for await (const row of input) {
    rows.push(row);
  }
  return rows;
}

const exporters = [
  { name: 'batch', run: async (rows: any[], options: JsonToCsvOptions) => jsonToCsv(rows, options) },
  { name: 'async batch', run: jsonToCsvAsync },
  { name: 'iterator', run: async (rows: any[], options: JsonToCsvOptions) =>
    (await collect(jsonToCsvIterator(rows, options))).join('') },
  { name: 'Web Stream', run: async (rows: any[], options: JsonToCsvOptions) =>
    (await collect(jsonToCsvStream(rows, options))).join('') }
];

function byteStream(text: string, chunkSize = 1): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(text);
  let offset = 0;
  return new ReadableStream({
    pull(controller) {
      if (offset >= bytes.length) {
        controller.close();
        return;
      }
      controller.enqueue(bytes.slice(offset, offset + chunkSize));
      offset += chunkSize;
    }
  });
}

describe.each(exporters)('browser JSON options: $name', ({ run }) => {
  test('applies template order, includes absent columns, and preserves later array keys', async () => {
    const csv = await run([{ a: 1 }, { b: 2 }], {
      template: { missing: 'not a default value', b: null },
      renameMap: { b: 'B;name' },
      delimiter: ';',
      rfc4180Compliant: false
    });
    expect(csv.trimEnd()).toBe('missing;"B;name";a\n;;1\n;2;');
  });

  test('quotes renamed headers using the selected delimiter, not a hardcoded comma', async () => {
    const csv = await run([{ x: 'a;b', y: 'a,b' }], {
      delimiter: ';', renameMap: { x: 'X;Y' }, rfc4180Compliant: false
    });
    expect(csv.trimEnd()).toBe('"X;Y";y\n"a;b";a,b');
  });

  test('uses own renameMap properties and supports an empty header', async () => {
    const csv = await run([{ toString: 'value', name: 'n' }], {
      renameMap: { name: '' }, rfc4180Compliant: false
    });
    expect(csv.trimEnd()).toBe('toString,\nvalue,n');
  });

  test('does not fill missing template columns with inherited object properties', async () => {
    const csv = await run([{}], {
      template: JSON.parse('{"toString":null,"__proto__":null}'), rfc4180Compliant: false
    });
    expect(csv.trimEnd()).toBe('toString,__proto__\n,');
  });

  test('preserves browser maxRecords truncation, including column discovery', async () => {
    const csv = await run([{ a: 1 }, { b: 2 }], { maxRecords: 1, rfc4180Compliant: false });
    expect(csv.trimEnd()).toBe('a\n1');
  });

  test('honors includeHeaders and explicit RFC line endings', async () => {
    const csv = await run([{ a: 1 }, { a: 2 }], { includeHeaders: false, rfc4180Compliant: true });
    expect(csv).toMatch(/^1\r\n2(?:\r\n)?$/);
  });

  test('preserves the browser normalizeQuotes=true default and supports opt-out', async () => {
    expect((await run([{ text: '"hello"' }], { rfc4180Compliant: false })).trimEnd()).toBe('text\nhello');
    expect((await run([{ text: '"hello"' }], {
      normalizeQuotes: false, rfc4180Compliant: false
    })).trimEnd()).toBe('text\n"""hello"""');
  });

  test('stringifies arrays by default and supports explicit join', async () => {
    expect((await run([{ tags: [1, 2] }], { rfc4180Compliant: false })).trimEnd())
      .toBe('tags\n"[1,2]"');
    expect((await run([{ tags: [1, 2] }], {
      arrayHandling: 'stringify', rfc4180Compliant: false
    })).trimEnd()).toBe('tags\n"[1,2]"');
    expect((await run([{ tags: [1, 2] }], {
      arrayHandling: 'join', rfc4180Compliant: false
    })).trimEnd()).toBe('tags\n"1, 2"');
  });

  test('enforces memoryLimit before maxRecords truncation with structured error metadata', async () => {
    await expect(run([{ a: 1 }, { a: 2 }], { memoryLimit: 1, maxRecords: 1 })).rejects.toMatchObject({
      name: 'LimitError', code: 'LIMIT_ERROR', limit: 1, actual: 2
    });
    await expect(run([{ a: 1 }, { a: 2 }], { memoryLimit: Infinity })).resolves.toContain('2');
  });

  test('warns only once when memoryWarningThreshold is exceeded', async () => {
    const warning = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await run([{ a: 1 }, { a: 2 }, { a: 3 }], { memoryWarningThreshold: 1 });
      expect(warning).toHaveBeenCalledTimes(1);
      expect(warning.mock.calls[0][0]).toContain('memoryWarningThreshold');
    } finally {
      warning.mockRestore();
    }
  });

  test.each([
    { schema: {} },
    { flatten: true },
    { flattenSeparator: '/' },
    { flattenMaxDepth: 5 },
    { arrayHandling: 'expand' }
  ])('explicitly rejects unsupported options %j, even for empty input', async options => {
    await expect(run([], options as JsonToCsvOptions)).rejects.toBeInstanceOf(ConfigurationError);
  });

  test('accepts inactive/default flattening settings without claiming to flatten', async () => {
    await expect(run([{ a: 1 }], {
      flatten: false, flattenSeparator: '.', flattenMaxDepth: 3
    })).resolves.toContain('1');
  });

  test.each([
    null, [], 'invalid', { delimiter: '' }, { delimiter: ';;' }, { delimiter: '\n' },
    { delimiter: '"' }, { includeHeaders: 'yes' }, { renameMap: [] }, { renameMap: { a: 1 } },
    { template: [] }, { maxRecords: NaN }, { maxRecords: 0 }, { maxRecords: 1.5 },
    { memoryLimit: NaN }, { memoryLimit: 0 }, { memoryWarningThreshold: -1 },
    { normalizeQuotes: 'true' }, { preventCsvInjection: 1 }, { rfc4180Compliant: null }
  ])('rejects invalid option values %j', async options => {
    await expect(run([{ a: 1 }], options as JsonToCsvOptions)).rejects.toBeInstanceOf(ConfigurationError);
  });

  test('neutralizes formulas before CSV quoting in both headers and values', async () => {
    const csv = await run([{ x: '=SUM(1,2)' }], {
      renameMap: { x: '=SUM(3,4)' }, normalizeQuotes: false, rfc4180Compliant: false
    });
    expect(csv.trimEnd()).toBe('"\'=SUM(3,4)"\n"\'=SUM(1,2)"');
    expect((await run([{ x: '=SUM(1,2)' }], {
      preventCsvInjection: false, rfc4180Compliant: false
    })).trimEnd()).toBe('x\n"=SUM(1,2)"');
  });
});

describe('browser iterators and stream input contracts', () => {
  test('preserves the existing Web Stream LF and iterator CRLF defaults exactly', async () => {
    expect((await collect(jsonToCsvStream([{ cell: '=SUM(1,2)' }]))).join(''))
      .toBe('cell\n"\'=SUM(1,2)"\n');
    expect((await collect(jsonToCsvIterator([{ a: 1 }]))).join('')).toBe('a\r\n1\r\n');
    expect(jsonToCsv([{ a: 1 }])).toBe('a\r\n1');
  });

  test.each([
    '[{"a":1},{"b":2}]',
    '[\n  {"a":1},\n  {"b":2}\n]',
    '{"a":1}\n{"b":2}\n'
  ])('parses JSON/NDJSON strings before treating them as iterables: %s', async input => {
    expect((await collect(jsonToCsvStream(input))).join('')).toBe('a,b\n1,\n,2\n');
    expect((await collect(jsonToNdjsonStream(input))).join('')).toBe('{"a":1}\n{"b":2}\n');
  });

  test('accepts single JSON objects and rejects malformed JSON', async () => {
    expect((await collect(jsonToCsvStream('{"a":1}'))).join('')).toBe('a\n1\n');
    await expect(collect(jsonToCsvStream('{"a":'))).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  test.each(['sync', 'async'])('rejects later extra keys in real %s iterables instead of dropping data', async kind => {
    function* syncRows() { yield { a: 1 }; yield { b: 2 }; }
    async function* asyncRows() { yield { a: 1 }; yield { b: 2 }; }
    const source = kind === 'sync' ? syncRows() : asyncRows();
    await expect(collect(jsonToCsvStream(source))).rejects.toThrow(/outside the fixed schema: b/);
  });

  test('template declares later iterable columns, preserves order and applies renameMap', async () => {
    async function* rows() { yield { a: 1 }; yield { b: 2 }; }
    const csv = (await collect(jsonToCsvStream(rows(), {
      template: { b: '', a: '' }, renameMap: { b: 'B' }, rfc4180Compliant: true
    }))).join('');
    expect(csv).toBe('B,a\r\n,1\r\n2,\r\n');
  });

  test('truncates a true iterable at maxRecords and awaits source cleanup', async () => {
    const seen: number[] = [];
    let cleaned = false;
    async function* rows() {
      try {
        for (let a = 1; a <= 3; a++) { seen.push(a); yield { a }; }
      } finally {
        await Promise.resolve();
        cleaned = true;
      }
    }
    expect((await collect(jsonToCsvStream(rows(), { maxRecords: 1 }))).join('')).toBe('a\n1\n');
    expect(seen).toEqual([1]);
    expect(cleaned).toBe(true);
  });

  test('enforces memoryLimit on real iterable records', async () => {
    async function* rows() { yield { a: 1 }; yield { a: 2 }; }
    await expect(collect(jsonToCsvStream(rows(), { memoryLimit: 1 }))).rejects.toBeInstanceOf(LimitError);
  });

  test('supports Web record streams without requiring Symbol.asyncIterator', async () => {
    const input = new ReadableStream({
      start(controller) { controller.enqueue({ a: 1 }); controller.close(); }
    });
    Object.defineProperty(input, Symbol.asyncIterator, { value: undefined });
    expect((await collect(jsonToCsvStream(input))).join('')).toBe('a\n1\n');
    expect(input.locked).toBe(false);
  });

  test('cancels and unlocks a Web record stream when maxRecords truncates', async () => {
    const cancel = jest.fn();
    const input = new ReadableStream({
      start(controller) { controller.enqueue({ a: 1 }); controller.enqueue({ a: 2 }); },
      cancel
    });
    expect((await collect(jsonToCsvStream(input, { maxRecords: 1 }))).join('')).toBe('a\n1\n');
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(input.locked).toBe(false);
  });

  test.each(['csv', 'ndjson'])('cancel awaits asynchronous iterator.return cleanup for %s output', async output => {
    let release!: () => void;
    let started!: () => void;
    const enteredCleanup = new Promise<void>(resolve => { started = resolve; });
    const cleanup = new Promise<void>(resolve => { release = resolve; });
    let cleaned = false;
    async function* rows() {
      try {
        yield { a: 1 };
        yield { a: 2 };
      } finally {
        started();
        await cleanup;
        cleaned = true;
      }
    }
    const stream = output === 'csv'
      ? jsonToCsvStream(rows(), { includeHeaders: false }) : jsonToNdjsonStream(rows());
    const reader = stream.getReader();
    await reader.read();
    let cancelled = false;
    const cancellation = reader.cancel().then(() => { cancelled = true; });
    await enteredCleanup;
    expect(cancelled).toBe(false);
    release();
    await cancellation;
    expect(cleaned).toBe(true);
    reader.releaseLock();
  });
});

describe('browser CSV streams use one buffered parser invocation', () => {
  const csv = '\uFEFFid,note\r\n1,"caf\u00e9\r\nsecond ""quoted"" line"\r\n2,"a,b"';

  test.each(['string', 'Blob', 'File', 'bytes'])('preserves quoted multiline fields from %s input', async kind => {
    const input = kind === 'Blob' ? new Blob([csv])
      : kind === 'File' ? new File([csv], 'input.csv')
        : kind === 'bytes' ? byteStream(csv) : csv;
    expect(await collect(csvToJsonStream(input, { delimiter: ',', trim: false, parseNumbers: true })))
      .toEqual(csvToJson(csv, { delimiter: ',', trim: false, parseNumbers: true }));
  });

  test('preserves headerless first row, split CRLF, and an unterminated final record', async () => {
    expect(await collect(csvToJsonStream(byteStream('1,A\r\n2,B'), {
      delimiter: ',', hasHeaders: false, parseNumbers: true
    }))).toEqual([{ column1: 1, column2: 'A' }, { column1: 2, column2: 'B' }]);
  });

  test('passes global row limits to the parser instead of resetting per chunk', async () => {
    await expect(collect(csvToJsonStream(byteStream('a\n1\n2\n3'), { maxRows: 2 })))
      .rejects.toMatchObject({ code: 'LIMIT_ERROR', limit: 2, actual: 3 });
  });

  test('preserves global physical line locations for malformed multiline rows', async () => {
    const invalid = 'a,b\r\n1,"two\r\nlines"\r\n2,ok,extra';
    await expect(collect(csvToJsonStream(byteStream(invalid), { strict: true })))
      .rejects.toMatchObject({ name: 'ParsingError', lineNumber: 4 });
  });

  test('keeps multiline headers and delegates rename/coercion/trim to the parser', async () => {
    const text = '"first\nheader", enabled \n 2 ,true';
    const options = { delimiter: ',', renameMap: { 'first\nheader': 'id' }, parseNumbers: true, parseBooleans: true };
    expect(await collect(csvToJsonStream(byteStream(text), options)))
      .toEqual([{ id: 2, enabled: true }]);
  });

  test('delegates document and row hooks once across all byte chunks', async () => {
    const before = jest.fn((text: string) => text);
    const perRow = jest.fn((row: Record<string, any>) => ({ ...row, seen: true }));
    const after = jest.fn((rows: any[]) => rows);
    expect(await collect(csvToJsonStream(byteStream('a\n1\n2'), {
      hooks: { beforeConvert: before, perRow, afterConvert: after }
    }))).toEqual([{ a: '1', seen: true }, { a: '2', seen: true }]);
    expect(before).toHaveBeenCalledTimes(1);
    expect(perRow).toHaveBeenCalledTimes(2);
    expect(after).toHaveBeenCalledTimes(1);
  });

  test('releases the input reader lock on a parser failure', async () => {
    const input = byteStream('a\n"unclosed');
    await expect(collect(csvToJsonStream(input))).rejects.toMatchObject({ code: 'PARSING_ERROR' });
    expect(input.locked).toBe(false);
  });

  test('accepts string chunks without attempting byte decoding', async () => {
    const input = new ReadableStream<string>({
      start(controller) { controller.enqueue('a\n'); controller.enqueue('1'); controller.close(); }
    });
    expect(await collect(csvToJsonStream(input))).toEqual([{ a: '1' }]);
  });
});
