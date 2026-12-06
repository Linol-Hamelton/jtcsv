import { expectType, expectError, expectAssignable, expectNotAssignable } from 'tsd';
import { checkType } from 'jtcsv/schema';
import { inspectCsv, type CsvImportReport } from 'jtcsv';
import { inspectCsv as inspectCsvUniversal } from '../dist/types/src/entry-import';
import { inspectCsvStream } from 'jtcsv';
import { inspectCsvStream as inspectCsvStreamUniversal } from '../dist/types/src/entry-import-stream';

expectType<boolean>(checkType(1, 'integer'));
expectError(checkType(1, { type: 'integer' }));
expectType<CsvImportReport>(inspectCsv('id\n001', { requiredColumns: ['id'], previewRows: 10 }));
expectType<CsvImportReport>(inspectCsvUniversal('id\n1', { maxErrors: 10 }));
expectError(inspectCsvUniversal('id\n1', { maxErrors: 'unlimited' }));
expectType<Promise<CsvImportReport>>(inspectCsvStream(new Blob(['id\n1'])));
expectType<Promise<CsvImportReport>>(inspectCsvStreamUniversal(new ReadableStream<Uint8Array>(), { chunkSize: 16 }));
expectError(inspectCsvStreamUniversal('id\n1'));
import type * as api from 'jtcsv';
import type { Transform } from 'stream';

declare const csvToJson: typeof api.csvToJson;
declare const jsonToCsv: typeof api.jsonToCsv;
declare const csvToJsonAsync: typeof api.csvToJsonAsync;
declare const jsonToCsvAsync: typeof api.jsonToCsvAsync;
declare const saveAsCsvAsync: typeof api.saveAsCsvAsync;
declare const saveAsJsonAsync: typeof api.saveAsJsonAsync;
declare const streamJsonToCsv: typeof api.streamJsonToCsv;
declare const streamJsonToCsvAsync: typeof api.streamJsonToCsvAsync;
declare const streamCsvToJson: typeof api.streamCsvToJson;
declare const streamCsvToJsonAsync: typeof api.streamCsvToJsonAsync;
declare const preprocessData: typeof api.preprocessData;
declare const deepUnwrap: typeof api.deepUnwrap;
declare const createZodValidationHook: typeof api.createZodValidationHook;
declare const createYupValidationHook: typeof api.createYupValidationHook;
declare const createValidatedParser: typeof api.createValidatedParser;
declare const detectEncoding: typeof api.detectEncoding;
declare const convertToUtf8: typeof api.convertToUtf8;
declare const autoDetectAndConvert: typeof api.autoDetectAndConvert;
declare const csvToJsonWithEncoding: typeof api.csvToJsonWithEncoding;
declare const createJsonToCsvStream: typeof api.createJsonToCsvStream;
declare const createCsvToJsonStream: typeof api.createCsvToJsonStream;
declare const autoDetectDelimiter: typeof api.autoDetectDelimiter;
declare const saveAsCsv: typeof api.saveAsCsv;
declare const saveAsJson: typeof api.saveAsJson;
declare const saveAsTsv: typeof api.saveAsTsv;
declare const validateFilePath: typeof api.validateFilePath;
declare const createJsonToTsvStream: typeof api.createJsonToTsvStream;
declare const createTsvToJsonStream: typeof api.createTsvToJsonStream;
declare const createNdjsonToCsvStream: typeof api.createNdjsonToCsvStream;
declare const createCsvToNdjsonStream: typeof api.createCsvToNdjsonStream;
declare const parseNdjsonStream: typeof api.parseNdjsonStream;
declare const readCsvAsJson: typeof api.readCsvAsJson;
declare const readCsvAsJsonSync: typeof api.readCsvAsJsonSync;
declare const csvToJsonIterator: typeof api.csvToJsonIterator;
declare const ValidationError: typeof api.ValidationError;
declare const JtcsvError: typeof api.JtcsvError;

// Basic return types
expectType<string>(jsonToCsv([{ id: 1 }]));
expectType<string>(autoDetectDelimiter('a,b\n1,2'));
expectType<string>(autoDetectDelimiter('a,b\n1,2', { candidates: [','], useCache: false }));

// Published options accept supported parsing and serialization features.
const parseOptions: api.CsvToJsonOptions = {
  strict: true,
  rfc4180Compliant: false,
  warnExtraFields: true,
  schema: { id: { type: 'number' } },
  preventCsvInjection: true,
  useCache: false,
  transform: row => row,
  hooks: {
    beforeConvert(csv, options) {
      expectType<string>(csv);
      expectType<api.CsvToJsonOptions>(options);
      return csv;
    },
    perRow(row, index, context) {
      expectType<Record<string, any>>(row);
      expectType<number>(index);
      expectAssignable<{ options: api.CsvToJsonOptions } | undefined>(context);
      return row;
    },
    afterConvert: rows => rows,
    onError(error, csv, options) {
      expectType<Error>(error);
      expectType<string>(csv);
      expectType<api.CsvToJsonOptions>(options);
    }
  }
};
expectType<Record<string, any>[]>(csvToJson('id\n1', parseOptions));

const serializeOptions: api.JsonToCsvOptions = {
  flatten: true,
  flattenSeparator: '_',
  flattenMaxDepth: 4,
  arrayHandling: 'expand',
  normalizeQuotes: false
};
expectType<string>(jsonToCsv([{ user: { id: 1 } }], serializeOptions));
expectType<Record<string, any>[]>(preprocessData([{ user: { id: 1 } }], serializeOptions));
expectType<any>(deepUnwrap({ ids: [1, 2] }, { maxDepth: 3, preserveArrays: true }));

// Newly declared async entry points preserve worker-option callback types.
const asyncParseOptions: api.AsyncCsvToJsonOptions & { fastPathMode: 'objects' } = {
  ...parseOptions,
  fastPathMode: 'objects',
  useWorkers: true,
  workerCount: 2,
  chunkSize: 1024,
  onProgress(progress) {
    expectType<number>(progress.processed);
    expectType<number>(progress.total);
    expectType<number>(progress.percentage);
  }
};
const asyncSerializeOptions: api.AsyncJsonToCsvOptions = {
  ...serializeOptions,
  useWorkers: false,
  workerCount: 0
};
expectType<Promise<any[]>>(csvToJsonAsync('id\n1', asyncParseOptions));
expectType<Promise<string>>(jsonToCsvAsync([{ id: 1 }], asyncSerializeOptions));
expectType<Promise<void>>(saveAsCsvAsync([{ id: 1 }], 'out.csv', serializeOptions));
expectType<Promise<void>>(saveAsJsonAsync({ id: 1 }, 'out.json', { prettyPrint: true, useWorkers: false }));
expectType<Promise<string>>(streamJsonToCsv([{ id: 1 }], { addBOM: false }));
expectType<Promise<string>>(streamJsonToCsvAsync([{ id: 1 }], {
  useWorkers: false,
  onProgress: async progress => {
    expectType<number>(progress.processed);
  }
}));
expectType<Promise<any[]>>(streamCsvToJson('id\n1', { strict: true }));
expectType<Promise<any[]>>(streamCsvToJsonAsync('id\n1', { strict: true, onProgress: async () => {} }));

// Runtime-exported validation adapters and encoding helpers are importable.
expectAssignable<(row: any, index: number, context: any) => any>(createZodValidationHook({}));
expectAssignable<(row: any, index: number, context: any) => any>(createYupValidationHook({}));
expectType<Promise<any[]>>(createValidatedParser({})('id\n1', parseOptions));
expectType<string>(detectEncoding(Buffer.from('id\n1')));
expectType<string>(convertToUtf8(Buffer.from('id\n1'), 'utf8'));
expectType<{ encoding: string; text: string }>(autoDetectAndConvert(Buffer.from('id\n1')));
expectType<Promise<any[]>>(csvToJsonWithEncoding(Buffer.from('id\n1'), { strict: true }));
expectType<Promise<any[]>>(csvToJsonWithEncoding(Buffer.from('id\n1'), { fastPathMode: 'compact' }));

// Preserve shipped interface names/shapes rather than replacing them wholesale.
expectAssignable<api.TsvOptions>({ delimiter: '\t', autoDetect: false, includeHeaders: true, strict: true });
expectAssignable<api.ValidateTsvOptions>({ requireConsistentColumns: true, disallowEmptyFields: false });
declare const tsvValidation: api.TsvValidationResult;
expectType<boolean>(tsvValidation.valid);
expectNotAssignable<{ stats: NonNullable<api.TsvValidationResult['stats']> }>(tsvValidation);
if (tsvValidation.stats) {
  expectType<number>(tsvValidation.stats.totalLines);
}
expectAssignable<api.TsvValidationResult>({ valid: false, error: 'Input must be a non-empty string', details: { inputType: 'string' } });
expectAssignable<api.TsvValidationResult>({ valid: false, error: 'No data found in TSV', details: { lineCount: 0 } });
expectAssignable<api.CsvToJsonStreamOptions>({ strict: true, transform: row => row });
expectAssignable<api.WorkerTask<string>>({ id: '1', data: 'id\n1', type: 'csv' });
expectAssignable<api.WorkerResult<string>>({ id: '1', result: 'id\n1', duration: 0 });

// csvToJson overloads
const rowsDefault = csvToJson('a,b\n1,2');
expectType<Record<string, any>[]>(rowsDefault);

const rowsCompact = csvToJson('a,b\n1,2', { fastPathMode: 'compact' });
expectType<any[][]>(rowsCompact);

const rowsStream = csvToJson('a,b\n1,2', { fastPathMode: 'stream' });
expectType<Generator<Record<string, any> | any[], void, unknown>>(rowsStream);
expectType<IteratorResult<Record<string, any> | any[], void>>(rowsStream.next());

// Iterator
const iterator = csvToJsonIterator('a,b\n1,2');
expectType<Generator<Record<string, any> | any[], void, unknown>>(iterator);
expectType<Array<Record<string, any> | any[]>>([...iterator]);
expectType<Promise<Generator<Record<string, any> | any[], void, unknown>>>(
  csvToJsonAsync('a,b\n1,2', { fastPathMode: 'stream' })
);
declare const dynamicParseMode: api.CsvToJsonOptions['fastPathMode'];
expectType<Promise<any[] | Generator<Record<string, any> | any[], void, unknown>>>(
  csvToJsonAsync('a,b\n1,2', { fastPathMode: dynamicParseMode })
);

// Streams
expectType<Transform>(createJsonToCsvStream());
expectType<Transform>(createCsvToJsonStream());
expectType<Transform>(createJsonToTsvStream());
expectType<Transform>(createTsvToJsonStream());
expectError(createJsonToTsvStream().readable.getReader());
expectError(createTsvToJsonStream().writable.getWriter());

// NDJSON uses Web transforms and an async reader protocol, not Node Transform.
expectType<TransformStream<string, string>>(createNdjsonToCsvStream());
expectType<TransformStream<string, string>>(createCsvToNdjsonStream());
expectError(createNdjsonToCsvStream().pipe(process.stdout));
expectError(createCsvToNdjsonStream().write('id\n1'));
const ndjsonIterator = parseNdjsonStream('1\ntrue\nnull');
expectType<AsyncGenerator<unknown, void, unknown>>(ndjsonIterator);
expectType<Promise<IteratorResult<unknown, void>>>(ndjsonIterator.next());
expectNotAssignable<Iterable<unknown>>(ndjsonIterator);
expectType<AsyncGenerator<unknown, void, unknown>>(parseNdjsonStream(new ReadableStream<Uint8Array>()));
expectType<AsyncGenerator<unknown, void, unknown>>(parseNdjsonStream({
  async read() { return { done: true, value: undefined }; },
  releaseLock() {}
}));
expectError(parseNdjsonStream(new ReadableStream<string>()));
expectError(parseNdjsonStream({ read: () => ({ done: true, value: undefined }) }));

// IO
expectType<Promise<void>>(saveAsCsv([{ id: 1 }], 'out.csv'));
expectType<Promise<string>>(saveAsJson({ id: 1 }, 'out.json'));
expectNotAssignable<Promise<void>>(saveAsJson({ id: 1 }, 'out.json'));
expectType<Promise<string>>(saveAsTsv([{ id: 1 }], 'out.tsv'));
expectNotAssignable<Promise<void>>(saveAsTsv([{ id: 1 }], 'out.tsv'));
expectType<boolean>(validateFilePath('out.csv'));
expectType<boolean>(validateFilePath('out.csv', { allowRelative: false }));
expectNotAssignable<string>(validateFilePath('out.csv'));
expectType<Promise<Record<string, any>[]>>(readCsvAsJson('in.csv'));
expectType<Promise<Record<string, any>[]>>(readCsvAsJson('in.csv', { strict: true, validatePath: false }));
expectType<Record<string, any>[]>(readCsvAsJsonSync('in.csv'));
expectType<Record<string, any>[]>(readCsvAsJsonSync('in.csv', { validatePath: false }));

// Errors
const err = new ValidationError('bad');
expectType<api.JtcsvError>(err);
expectAssignable<Error>(err);
expectType<typeof JtcsvError>(JtcsvError);
declare const errorAliases: [api.JtcsvErrorType, api.ValidationErrorType, api.SecurityErrorType,
  api.FileSystemErrorType, api.ParsingErrorType, api.LimitErrorType, api.ConfigurationErrorType];
expectType<[api.JtcsvError, api.ValidationError, api.SecurityError, api.FileSystemError,
  api.ParsingError, api.LimitError, api.ConfigurationError]>(errorAliases);

// Misuse
expectError(csvToJson('a,b\n1,2', { fastPathMode: 'invalid' }));
expectError(csvToJson('id\n1', { strict: 'true' }));
expectError(csvToJson('id\n1', { rfc4180Compliant: 'true' }));
expectError(csvToJson('id\n1', { hooks: { beforeConvert: () => 1 } }));
expectError(jsonToCsv([{ id: 1 }], { arrayHandling: 'invalid' }));
expectError(csvToJsonAsync('id\n1', { workerCount: '2' }));
expectError(csvToJsonAsync('id\n1', { fastPathMode: 'stream', onProgress: () => {} }));
expectError(csvToJsonAsync('id\n1', { fastPathMode: 'stream', chunkSize: 1024 }));
expectError(jsonToCsvAsync([{ id: 1 }], { onProgress: (progress: number) => {} }));
expectError(validateFilePath('out.csv', { allowRelative: 'false' }));
expectError(streamJsonToCsvAsync([{ id: 1 }], { useWorkers: true }));
expectError(streamJsonToCsvAsync([{ id: 1 }], { chunkSize: 1 }));
expectError(streamCsvToJsonAsync('id\n1', { workerCount: 2 }));
expectError(streamCsvToJsonAsync('id\n1', { useWorkers: true }));
expectError(saveAsJsonAsync({ id: 1 }, 'out.json', { useWorkers: true }));
expectError(saveAsJsonAsync({ id: 1 }, 'out.json', { onProgress: () => {} }));
expectError(csvToJsonWithEncoding(Buffer.from('id\n1'), { fastPathMode: 'stream' }));
expectError(csvToJsonWithEncoding(Buffer.from('id\n1'), { strict: 'true' }));
