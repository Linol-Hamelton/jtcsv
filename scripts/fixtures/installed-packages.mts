import { csvToJson, jsonToCsvAsync } from 'jtcsv';
import { csvToJson as browserParse } from 'jtcsv/browser';
import { createWorkerPool, parseCSVWithWorker } from 'jtcsv/browser/workers';
import { useCsvParse, useCsvImport as useReactImport, type UseCsvImportReturn as ReactImportReturn } from 'jtcsv-react';
import { createJtcsvPlugin, useCsvImport as useVueImport, type UseCsvImportReturn as VueImportReturn } from 'jtcsv-vue';
import Excel from 'jtcsv-excel';
import ExcelEngine from 'jtcsv-exceljs';
import { checkType } from 'jtcsv/schema';
import { inspectCsv, type CsvImportReport } from 'jtcsv/import';
import { inspectCsvStream, type CsvImportProgress } from 'jtcsv/import/stream';

const csv: string = await jsonToCsvAsync([{ id: 1 }], { delimiter: ',' });
csvToJson(csv, { strict: true });
browserParse(csv, { strict: true });
const pool = createWorkerPool({ workerScript: new URL('https://example.test/worker.js') });
const result: Promise<any> = parseCSVWithWorker(csv, { workerScript: new URL('https://example.test/worker.js') });
const workbook: Promise<string | Buffer> = Excel.toExcel([{ id: 1 }], null);
const rawWorkbook = new ExcelEngine.Workbook();
const streamWriter = new ExcelEngine.stream.xlsx.WorkbookWriter({ zip: { forceZip64: true } });
// Unsupported native-zlib controls must not be promised by the backport types.
// @ts-expect-error yazl exposes compression level, not arbitrary zlib controls
new ExcelEngine.stream.xlsx.WorkbookWriter({ zip: { zlib: { strategy: 1 } } });
const matchesType: boolean = checkType(1, 'integer');
const importReport: CsvImportReport = inspectCsv('id\n001', { requiredColumns: ['id'], previewRows: 10 });
const streamedImport: Promise<CsvImportReport> = inspectCsvStream(new Blob(['id\n001']), {
  signal: new AbortController().signal,
  onProgress: async (progress: CsvImportProgress) => { void progress.bytesRead; }
});
const typedReactImport = (hook: ReactImportReturn) => {
  const status: 'idle' | 'inspecting' | 'complete' | 'cancelled' | 'error' = hook.status;
  const pending: Promise<CsvImportReport | null> = hook.inspect(new Blob(['id\n1']));
  // @ts-expect-error a loaded string must not be accepted as a stream source
  hook.inspect('id\n1');
  return { status, pending };
};
const typedVueImport = (hook: VueImportReturn) => {
  const status: 'idle' | 'inspecting' | 'complete' | 'cancelled' | 'error' = hook.status.value;
  const pending: Promise<CsvImportReport | null> = hook.inspect(new Blob(['id\n1']));
  // @ts-expect-error callbacks must receive a typed progress event, not an arbitrary number
  useVueImport({ onProgress: (value: number) => {} });
  return { status, pending };
};
// @ts-expect-error a loaded string belongs to the synchronous API, not a byte/text stream
inspectCsvStream('id\n1');
// @ts-expect-error preview row limit is numeric, not a string
inspectCsv('id\n1', { previewRows: 'all' });
void [pool, result, workbook, useCsvParse, createJtcsvPlugin, matchesType, rawWorkbook, streamWriter, importReport, streamedImport,
  useReactImport, useVueImport, typedReactImport, typedVueImport];
