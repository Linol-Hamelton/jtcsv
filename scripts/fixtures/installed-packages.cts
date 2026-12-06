import * as core from 'jtcsv';
import * as browser from 'jtcsv/browser';
import * as csv from 'jtcsv/csv';
import * as json from 'jtcsv/json';
import * as streams from 'jtcsv/streams';
import * as ndjson from 'jtcsv/ndjson';
import * as tsv from 'jtcsv/tsv';
import * as errors from 'jtcsv/errors';
import * as schema from 'jtcsv/schema';
import * as plugins from 'jtcsv/plugins';
import { useCsvParse, useCsvUpload, CsvDropZone } from 'jtcsv-react';
import { createJtcsvPlugin, useJtcsvAsync, useCsvUpload as useVueUpload } from 'jtcsv-vue';
import Excel = require('jtcsv-excel');
import * as React from 'react';
import { createSSRApp } from 'vue';

const text: string = core.jsonToCsv([{ id: 1 }], { delimiter: ',' });
const parsed: Promise<unknown> = core.csvToJsonAsync(text, { strict: true, useWorkers: true });
const serialized: Promise<string> = core.jsonToCsvAsync([{ id: 1 }], { delimiter: ',' });
browser.csvToJson(text, { strict: true, parseNumbers: true });
const pool = browser.createWorkerPool({ workerScript: new URL('https://example.test/worker.js') });
const upload: Promise<any[]> = useCsvUpload().handleFiles([]);
const vueUpload: Promise<any[] | null> = useVueUpload().handleFiles([]);
const component: React.ReactElement = React.createElement(CsvDropZone, { onParsed: rows => rows.length });
const parseResult: any[] | null = useCsvParse(text).data;
createSSRApp({}).use(createJtcsvPlugin());
const asyncCsv: Promise<string> = useJtcsvAsync().jsonToCsv([{ id: 1 }]);
const workbook: Promise<string | Buffer> = Excel.toExcel([{ id: 1 }], null, { returnBuffer: true });
const excelRows: Promise<any[]> = Excel.fromExcel(Buffer.from([]));
void [csv.csvToJson, json.jsonToCsv, streams.createCsvToJsonStream, ndjson.jsonToNdjson, tsv.jsonToTsv,
  errors.ParsingError, schema.createSchemaValidators, plugins, parsed, serialized, pool, upload, vueUpload,
  component, parseResult, asyncCsv, workbook, excelRows];
