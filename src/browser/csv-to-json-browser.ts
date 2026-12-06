// Браузерная версия CSV to JSON конвертера
// Адаптирована для работы в браузере без Node.js API

import {
  ValidationError,
  ParsingError,
  LimitError,
  ConfigurationError,
  safeExecute
} from './errors-browser';

import type { CsvToJsonOptions } from '../types';
import { createValueNormalizer } from '../core/value-normalizer';

/**
 * Валидация опций парсинга
 * @private
 */
function validateCsvOptions(options: CsvToJsonOptions): boolean {
  // Validate options
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new ConfigurationError('Options must be an object');
  }
  
  // Validate delimiter
  if (options?.delimiter !== undefined && typeof options.delimiter !== 'string') {
    throw new ConfigurationError('Delimiter must be a string');
  }
  
  if (options?.delimiter !== undefined && options.delimiter.length !== 1) {
    throw new ConfigurationError('Delimiter must be a single character');
  }
  
  // Validate autoDetect
  if (options?.autoDetect !== undefined && typeof options.autoDetect !== 'boolean') {
    throw new ConfigurationError('autoDetect must be a boolean');
  }

  if (options?.strict !== undefined && typeof options.strict !== 'boolean') {
    throw new ConfigurationError('strict must be a boolean');
  }
  
  // Validate candidates
  if (options?.candidates && !Array.isArray(options.candidates)) {
    throw new ConfigurationError('candidates must be an array');
  }
  if (options.candidates && (!options.candidates.length
    || options.candidates.some(candidate => typeof candidate !== 'string' || candidate.length !== 1))) {
    throw new ConfigurationError('Each candidate must be a single character string');
  }
  
  // Validate maxRows
  if (options?.maxRows !== undefined && (typeof options.maxRows !== 'number' || Number.isNaN(options.maxRows) || options.maxRows <= 0)) {
    throw new ConfigurationError('maxRows must be a positive number');
  }

  if (options?.warnExtraFields !== undefined && typeof options.warnExtraFields !== 'boolean') {
    throw new ConfigurationError('warnExtraFields must be a boolean');
  }
  
  if (options?.repairRowShifts !== undefined && typeof options.repairRowShifts !== 'boolean') {
    throw new ConfigurationError('repairRowShifts must be a boolean');
  }
  
  if (options?.normalizeQuotes !== undefined && typeof options.normalizeQuotes !== 'boolean') {
    throw new ConfigurationError('normalizeQuotes must be a boolean');
  }

  for (const key of ['hasHeaders', 'trim', 'parseNumbers', 'parseBooleans', 'useFastPath', 'useCache', 'rfc4180Compliant', 'preventCsvInjection'] as const) {
    if (options[key] !== undefined && typeof options[key] !== 'boolean') {
      throw new ConfigurationError(`${key} must be a boolean`);
    }
  }
  if (options.renameMap !== undefined && (!options.renameMap || typeof options.renameMap !== 'object'
    || Array.isArray(options.renameMap) || Object.values(options.renameMap).some(value => typeof value !== 'string'))) {
    throw new ConfigurationError('renameMap must be an object mapping headers to strings');
  }
  if (options.schema !== undefined && options.schema !== null) {
    throw new ConfigurationError('schema is not supported by the browser CSV parser');
  }
  if (options.fastPathMode !== undefined && options.fastPathMode !== 'objects') {
    throw new ConfigurationError('The browser CSV parser only supports fastPathMode: "objects"');
  }
  for (const key of ['repairRowShifts', 'normalizeQuotes', 'useCache', 'preventCsvInjection'] as const) {
    if (options[key] === true) {
      throw new ConfigurationError(`${key} is not supported by the browser CSV parser`);
    }
  }
  if (options.cache !== undefined || options.rfc4180Compliant === false) {
    throw new ConfigurationError(options.cache !== undefined
      ? 'cache is not supported by the browser CSV parser'
      : 'The browser CSV parser only supports rfc4180Compliant: true');
  }
  if (options.onError !== undefined && !['throw', 'skip', 'warn'].includes(options.onError)) {
    throw new ConfigurationError('onError must be "skip", "warn", or "throw"');
  }
  for (const key of ['transform', 'errorHandler'] as const) {
    if (options[key] !== undefined && typeof options[key] !== 'function') {
      throw new ConfigurationError(`${key} must be a function`);
    }
  }
  for (const key of ['memoryLimit', 'memoryWarningThreshold'] as const) {
    if (options[key] !== undefined && (typeof options[key] !== 'number' || Number.isNaN(options[key]) || options[key] <= 0)) {
      throw new ConfigurationError(`${key} must be a positive number or Infinity`);
    }
  }
  if (options.hooks !== undefined) {
    if (!options.hooks || typeof options.hooks !== 'object' || Array.isArray(options.hooks)) {
      throw new ConfigurationError('hooks must be an object');
    }
    for (const key of Object.keys(options.hooks) as Array<keyof NonNullable<CsvToJsonOptions['hooks']>>) {
      if (!['beforeConvert', 'perRow', 'afterConvert', 'onError'].includes(key)) {
        throw new ConfigurationError(`hooks.${key} is not supported by the browser CSV parser`);
      }
      if (typeof options.hooks[key] !== 'function') {
        throw new ConfigurationError(`hooks.${key} must be a function`);
      }
    }
  }
  
  return true;
}

/**
 * Автоматическое определение разделителя.
 *
 * Часть публичного API `jtcsv/browser` (см. browser.d.ts) — ранее
 * значилась только в CommonJS-блоке `module.exports` внизу файла, из-за
 * чего ESM-сборка её не видела.
 */
export function autoDetectDelimiter(text: string, candidates: string[] = [',', ';', '\t', '|']): string {
  if (!text || typeof text !== 'string') {
    return ',';
  }
  
  const firstLine = text.split('\n')[0];
  if (!firstLine) {
    return ',';
  }
  
  let bestCandidate = ',';
  let bestCount = 0;
  
  for (const candidate of candidates) {
    const count = (firstLine.match(new RegExp(candidate.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length;
    if (count > bestCount) {
      bestCount = count;
      bestCandidate = candidate;
    }
  }
  
  return bestCandidate;
}

/**
 * Токенизатор CSV по RFC 4180: режет текст на записи из «сырых» полей.
 *
 * Раньше здесь было `text.split('\n')` + `line.split(delimiter)` — без
 * какого-либо понятия о кавычках. Поле, содержащее разделитель, перевод
 * строки или экранированную кавычку, молча разрывалось на части, и ошибку
 * никто не поднимал. Целый слой эвристик (`repairShiftedRows`,
 * `normalizeQuotesInField`, плюс жёстко зашитое правило про user-agent и
 * hex-цвет под конкретную фикстуру) существовал только чтобы это
 * замаскировать — корректная токенизация делает их ненужными.
 *
 * Внутри закавыченного поля разделитель, CR, LF и `""` (литеральная
 * кавычка) — это данные. Пустые записи пропускаются, как в Node-парсере.
 *
 * @throws ParsingError если закавыченное поле не закрыто.
 */
function tokenizeCsv(text: string, delimiter: string, locations?: { lineNumber: number; context: string }[]): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let field = '';
  let inQuotes = false;
  let lineNumber = 1;
  let recordLineNumber = 1;
  let recordStart = 0;
  // Запись считается начатой, только когда реально что-то появилось —
  // символ, кавычка или разделитель. Благодаря этому пустые строки
  // схлопываются сами собой.
  let started = false;

  const endRecord = (end: number): void => {
    if (!started) {
      return;
    }
    record.push(field);
    records.push(record);
    locations?.push({ lineNumber: recordLineNumber, context: text.slice(recordStart, end).substring(0, 100) });
    record = [];
    field = '';
    started = false;
  };

  for (let i = 0; i < text.length; i++) {
    const char = text[i];

    if (char === '\n' || (char === '\r' && text[i + 1] !== '\n')) {
      lineNumber++;
    }

    if (inQuotes) {
      if (char !== '"') {
        field += char;
      } else if (text[i + 1] === '"') {
        // "" внутри кавычек — это одна литеральная кавычка.
        field += '"';
        i++;
      } else {
        inQuotes = false;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
      started = true;
    } else if (char === delimiter) {
      record.push(field);
      field = '';
      started = true;
    } else if (char === '\n') {
      endRecord(i);
      recordLineNumber = lineNumber;
      recordStart = i + 1;
    } else if (char === '\r') {
      // И CRLF, и одиночный CR завершают запись.
      endRecord(i);
      if (text[i + 1] === '\n') {
        i++;
        lineNumber++;
      }
      recordLineNumber = lineNumber;
      recordStart = i + 1;
    } else {
      field += char;
      started = true;
    }
  }

  if (inQuotes) {
    throw new ParsingError('Unclosed quotes in CSV', recordLineNumber, {
      context: text.slice(recordStart, recordStart + 100)
    });
  }

  endRecord(text.length);
  return records;
}

/**
 * Приводит одно токенизированное поле к тому же значению, что выдаёт
 * Node-парсер: пробелы по краям срезаются, пустое поле (закавыченное или
 * нет) становится `null`, а числовые строки конвертируются только при
 * включённом `parseNumbers`.
 *
 * Раньше браузерный парсер безусловно приводил и числа, и булевы значения,
 * полностью игнорируя `parseNumbers`, — один и тот же CSV давал разные
 * типы в Node и в браузере.
 */
// Field coercion lives in src/core/value-normalizer so that both runtimes
// apply the same rule. The local version here ignored `trim`, never
// implemented `parseBooleans`, matched a narrower set of numbers, and left the
// preventCsvInjection apostrophe in place, so the browser disagreed with Node
// on six kinds of value.

/**
 * Собирает объекты строк из токенизированных записей по тем же правилам
 * формы, что и Node: поля сверх количества заголовков отбрасываются, а
 * заголовки, которым в короткой записи не хватило поля, попадают в объект
 * со значением undefined.
 */
function recordsToRows(
  records: string[][],
  options: CsvToJsonOptions,
  locations?: { lineNumber: number; context: string }[]
): Record<string, any>[] {
  if (records.length === 0) {
    return [];
  }

  const hasHeaders = options.hasHeaders !== false;
  const renameMap = options.renameMap || {};
  const headers = (hasHeaders
    ? records[0].map((header) => options.trim !== false ? header.trim() : header)
    : records[0].map((_, index) => `column${index + 1}`)
  ).map((header) => Object.prototype.hasOwnProperty.call(renameMap, header) ? renameMap[header] || header : header);
  const dataRecords = hasHeaders ? records.slice(1) : records;
  const parseNumbers = options.parseNumbers === true;

  if (options.strict) {
    const seen = new Set<string>();
    for (let i = 0; i < headers.length; i++) {
      const header = headers[i];
      if (seen.has(header)) {
        throw new ParsingError(`Duplicate header name ${JSON.stringify(header)}`, locations?.[0].lineNumber ?? 1, {
          column: i + 1,
          context: locations?.[0].context,
          expected: 'unique header names',
          actual: header,
          value: header,
          hint: 'Header names must be unique after trimming and applying renameMap.'
        });
      }
      seen.add(header);
    }
  }

  if (options.maxRows !== undefined && dataRecords.length > options.maxRows) {
    throw new LimitError(
      `CSV size exceeds maximum limit of ${options.maxRows} rows`,
      options.maxRows,
      dataRecords.length
    );
  }
  const memoryLimit = options.memoryLimit ?? 5000000;
  if (dataRecords.length > memoryLimit) {
    throw new LimitError(`CSV size exceeds memory safety limit of ${memoryLimit} rows`, memoryLimit, dataRecords.length);
  }
  if (dataRecords.length > (options.memoryWarningThreshold ?? 1000000)) {
    console.warn('[jtcsv] Large in-memory CSV parse; use a streaming parser for large files.');
  }

  const normalizeValue = createValueNormalizer(
    options.trim !== false,
    parseNumbers,
    options.parseBooleans === true
  );

  const rows: Record<string, any>[] = [];
  for (let index = 0; index < dataRecords.length; index++) {
    const record = dataRecords[index];
    const location = locations?.[hasHeaders ? index + 1 : index];
    const lineNumber = location?.lineNumber ?? (hasHeaders ? index + 2 : index + 1);
    try {
    if (options.strict && record.length !== headers.length) {
      throw new ParsingError('Field count mismatch', lineNumber, {
        column: Math.min(record.length, headers.length) + 1,
        context: location?.context,
        expected: `${headers.length} fields`,
        actual: `${record.length} fields`,
        hint: 'Every data row must have the same number of fields as the header or first headerless row.'
      });
    }
    if (options.warnExtraFields && record.length > headers.length) {
      console.warn(`[jtcsv] Line ${lineNumber}: ${record.length - headers.length} extra fields ignored`);
    }
    const row: Record<string, any> = {};
    for (let i = 0; i < headers.length; i++) {
      // A header with no field in this record still gets its key, holding
      // undefined — the shape Node produces. Omitting the key instead made the
      // two runtimes return different shapes for the same short row, and
      // Jest's toEqual ignores undefined properties, so the parity suite could
      // not see the difference.
      const header = headers[i];
      const value = normalizeValue(record[i]);
      if (header === '__proto__') {
        Object.defineProperty(row, header, { value, enumerable: true, configurable: true, writable: true });
      } else {
        row[header] = value;
      }
    }
    let outputRow = options.hooks?.perRow ? options.hooks.perRow(row, rows.length, { options }) : row;
    if (outputRow && typeof outputRow.then === 'function') {
      throw new ConfigurationError('hooks.perRow must return synchronously');
    }
    if (options.transform) {
      outputRow = options.transform(outputRow);
    }
    if (outputRow && typeof outputRow.then === 'function') {
      throw new ConfigurationError('transform must return synchronously');
    }
    if (!outputRow || typeof outputRow !== 'object' || Array.isArray(outputRow)) {
      throw new ValidationError('Row transforms must return an object synchronously', { lineNumber, context: location?.context });
    }
    rows.push(outputRow);
    } catch (error) {
      if (error instanceof LimitError || error instanceof ConfigurationError) {
        throw error;
      }
      options.errorHandler?.(error as Error, location?.context ?? record.join(options.delimiter || ','), lineNumber);
      options.hooks?.onError?.(error as Error, location?.context ?? '', options);
      if (options.onError === 'warn') {
        console.warn(`[jtcsv] Line ${lineNumber}: ${(error as Error).message}`);
      } else if (options.onError !== 'skip') {
        throw error;
      }
    }
  }

  return rows;
}

/**
 * Парсинг CSV строки в массив объектов
 * 
 * @param csvText - CSV текст для парсинга
 * @param options - Опции парсинга
 * @returns Массив объектов
 */
export function csvToJson(csvText: string, options: CsvToJsonOptions = {}): any[] {
  return safeExecute(() => {
    validateCsvOptions(options);
    
    if (typeof csvText !== 'string') {
      throw new ValidationError('CSV text must be a string');
    }
    
    let processedCsv = csvText.replace(/^\uFEFF/, '');
    if (options.hooks?.beforeConvert) {
      processedCsv = options.hooks.beforeConvert(processedCsv, options);
      if (typeof processedCsv !== 'string') {
        throw new ConfigurationError('hooks.beforeConvert must return a CSV string synchronously');
      }
    }
    
    // Определение разделителя
    const delimiter = options.delimiter || 
      (options.autoDetect !== false ? autoDetectDelimiter(processedCsv, options.candidates) : ',');
    
    const locations: { lineNumber: number; context: string }[] = [];
    const rows = processedCsv.trim() === '' ? [] : recordsToRows(tokenizeCsv(processedCsv, delimiter, locations), options, locations);
    const result = options.hooks?.afterConvert ? options.hooks.afterConvert(rows, options) : rows;
    if (!Array.isArray(result)) {
      throw new ConfigurationError('hooks.afterConvert must return an array synchronously');
    }
    return result;
  });
}

/**
 * Асинхронная версия csvToJson
 */
export async function csvToJsonAsync(csvText: string, options: CsvToJsonOptions = {}): Promise<any[]> {
  return csvToJson(csvText, options);
}

/**
 * Создает итератор для потокового парсинга CSV
 * 
 * @param input - CSV текст, File или Blob
 * @param options - Опции парсинга
 * @returns AsyncGenerator
 */
export async function* csvToJsonIterator(input: string | File | Blob, options: CsvToJsonOptions = {}): AsyncGenerator<any> {
  validateCsvOptions(options);
  
  let csvText: string;
  
  if (typeof input === 'string') {
    csvText = input;
  } else if ((typeof File !== 'undefined' && input instanceof File) || (typeof Blob !== 'undefined' && input instanceof Blob)) {
    csvText = await input.text();
  } else {
    throw new ValidationError('Input must be string, File or Blob');
  }
  
  for (const row of csvToJson(csvText, options)) {
    yield row;
  }

}

/**
 * Асинхронная версия csvToJsonIterator (псевдоним)
 */
export const csvToJsonIteratorAsync = csvToJsonIterator;

/**
 * Парсинг CSV с обработкой ошибок
 * 
 * @param csvText - CSV текст
 * @param options - Опции парсинга
 * @returns Результат парсинга или null при ошибке
 */
export function parseCsvSafe(csvText: string, options: CsvToJsonOptions = {}): any[] | null {
  try {
    return csvToJson(csvText, options);
  } catch (error) {
    console.error('CSV parsing error:', error);
    return null;
  }
}

/**
 * Асинхронная версия parseCsvSafe
 */
export async function parseCsvSafeAsync(csvText: string, options: CsvToJsonOptions = {}): Promise<any[] | null> {
  try {
    return await csvToJsonAsync(csvText, options);
  } catch (error) {
    console.error('CSV parsing error:', error);
    return null;
  }
}

// Экспорт для Node.js совместимости
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    csvToJson,
    csvToJsonAsync,
    csvToJsonIterator,
    csvToJsonIteratorAsync,
    parseCsvSafe,
    parseCsvSafeAsync,
    autoDetectDelimiter
  };
}
