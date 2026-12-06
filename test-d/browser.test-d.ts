import { expectType, expectAssignable, expectError } from 'tsd';
import type * as browserJson from 'jtcsv-browser-json';
import type * as browserCsv from 'jtcsv-browser-csv';
import type * as browser from 'jtcsv/browser';

declare const jsonToCsv: typeof browserJson.jsonToCsv;
declare const preprocessData: typeof browserJson.preprocessData;
declare const deepUnwrap: typeof browserJson.deepUnwrap;

declare const csvToJson: typeof browserCsv.csvToJson;
declare const csvToJsonIterator: typeof browserCsv.csvToJsonIterator;
declare const autoDetectDelimiter: typeof browserCsv.autoDetectDelimiter;

expectType<string>(jsonToCsv([{ id: 1 }]));
expectType<any[]>(preprocessData([{ id: 1 }]));
expectType<any>(deepUnwrap({ a: 1 }));

expectType<any[]>(csvToJson('a,b\n1,2'));
expectType<AsyncGenerator<any, void, unknown>>(csvToJsonIterator('a,b\n1,2'));
expectType<string>(autoDetectDelimiter('a,b\n1,2'));

// Exercise the published browser entry point, not just internal browser stubs.
declare const browserApi: typeof browser;
const strictOptions: browser.CsvToJsonOptions = {
  strict: true,
  hasHeaders: true,
  delimiter: ',',
  trim: false
};
expectType<any[]>(browserApi.csvToJson('id\n1', strictOptions));
expectType<Promise<any[]>>(browserApi.csvToJsonAsync('id\n1', strictOptions));
expectType<ReadableStream<any>>(browserApi.csvToJsonStream('id\n1', strictOptions));
expectType<string>(browserApi.autoDetectDelimiter('a,b\n1,2', [',', ';']));
expectAssignable<browser.JsonToCsvOptions>({ delimiter: ',', normalizeQuotes: false });
expectType<any[]>(browserApi.default.parse('id\n1', strictOptions));
expectType<Promise<any[]>>(browserApi.default.parseAsync('id\n1', strictOptions));
expectType<string>(browserApi.default.unparse([{ id: 1 }]));
expectType<Promise<string>>(browserApi.default.unparseAsync([{ id: 1 }]));
const workerOptions: browser.WorkerPoolOptions = {
  workerScript: new URL('https://example.test/assets/csv-parser.worker.js'),
  workerCount: 2,
  startupTimeout: 10000,
  taskTimeout: 30000,
  maxWorkers: 8,
  cacheMaxEntries: 50,
  cacheMaxBytes: 16777216,
  cacheTtl: 300000
};
expectType<browser.WorkerPool>(browserApi.createWorkerPool(workerOptions));
expectType<Promise<browser.WorkerPool>>(browserApi.createWorkerPoolLazy(workerOptions));
expectType<void>(browserApi.createWorkerPool(workerOptions).terminate());
expectType<Promise<any[]>>(browserApi.parseCSVWithWorker('id\n1', { ...strictOptions, ...workerOptions }, progress => {
  expectType<browser.WorkerProgress>(progress);
  expectType<number>(progress.percentage);
  expectType<number>(progress.speed);
}));
expectType<Promise<any[]>>(browserApi.parseCSVWithWorkerLazy('id\n1', { workerScript: '/assets/csv-parser.worker.js' }));
expectType<Promise<any[]>>(browserApi.parseCSVWithWorkerLazy('id\n1', { taskTimeout: 5000 }, percentage => {
  expectType<number>(percentage);
}));
expectError(browserApi.csvToJson('id\n1', { strict: 'true' }));
expectError(browserApi.csvToJsonAsync('id\n1', { strict: 'true' }));
expectError(browserApi.parseCSVWithWorker('id\n1', { workerScript: 42 }));
expectError(browserApi.createWorkerPool({ workerCount: '2' }));
expectError(browserApi.createWorkerPool({ startupTimeout: '10000' }));
expectError(browserApi.createWorkerPool({ unsupportedOption: true }));
expectError(browserApi.createWorkerPoolLazy({ taskTimeout: '30000' }));
expectError(browserApi.parseCSVWithWorker('id\n1', { cacheMaxEntries: '50' }));
expectError(browserApi.parseCSVWithWorker('id\n1', {}, (percentage: number) => {}));
expectError(browserApi.autoDetectDelimiter('id\n1', { candidates: [','] }));
