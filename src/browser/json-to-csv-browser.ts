// Браузерная версия JSON to CSV конвертера
// Адаптирована для работы в браузере без Node.js API

import {
  ValidationError,
  ConfigurationError,
  LimitError,
  safeExecute
} from './errors-browser';

import type { JsonToCsvOptions } from '../types';

/**
 * Валидация входных данных и опций
 * @private
 */
function validateInput(data: any[], options: JsonToCsvOptions): boolean {
  // Validate data
  if (!Array.isArray(data)) {
    throw new ValidationError('Input data must be an array');
  }
  
  // Validate options
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new ConfigurationError('Options must be an object');
  }
  
  // Validate delimiter
  if (options.delimiter !== undefined && typeof options.delimiter !== 'string') {
    throw new ConfigurationError('Delimiter must be a string');
  }
  
  if (options.delimiter !== undefined && (options.delimiter.length !== 1 || /["\r\n]/.test(options.delimiter))) {
    throw new ConfigurationError('Delimiter must be a single character');
  }
  
  // Validate renameMap
  for (const name of ['renameMap', 'template'] as const) {
    const value = options[name];
    if (value !== undefined && (!value || typeof value !== 'object' || Array.isArray(value))) {
      throw new ConfigurationError(`${name} must be an object`);
    }
  }
  if (options.renameMap && Object.values(options.renameMap).some(value => typeof value !== 'string')) {
    throw new ConfigurationError('renameMap values must be strings');
  }
  
  // Validate maxRecords
  if (options && options.maxRecords !== undefined) {
    if (options.maxRecords !== Infinity && (!Number.isSafeInteger(options.maxRecords) || options.maxRecords <= 0)) {
      throw new ConfigurationError('maxRecords must be a positive safe integer or Infinity');
    }
  }
  
  // Validate preventCsvInjection
  if (options?.preventCsvInjection !== undefined && typeof options.preventCsvInjection !== 'boolean') {
    throw new ConfigurationError('preventCsvInjection must be a boolean');
  }
  
  // Validate rfc4180Compliant
  if (options?.rfc4180Compliant !== undefined && typeof options.rfc4180Compliant !== 'boolean') {
    throw new ConfigurationError('rfc4180Compliant must be a boolean');
  }

  if (options?.normalizeQuotes !== undefined && typeof options.normalizeQuotes !== 'boolean') {
    throw new ConfigurationError('normalizeQuotes must be a boolean');
  }

  if (options.includeHeaders !== undefined && typeof options.includeHeaders !== 'boolean') {
    throw new ConfigurationError('includeHeaders must be a boolean');
  }
  for (const name of ['memoryLimit', 'memoryWarningThreshold'] as const) {
    const value = options[name];
    if (value !== undefined && (typeof value !== 'number' || Number.isNaN(value) || value <= 0)) {
      throw new ConfigurationError(`${name} must be a positive number or Infinity`);
    }
  }
  const unsupportedDefaults = {
    flatten: false,
    flattenSeparator: '.',
    flattenMaxDepth: 3
  };
  for (const name of Object.keys(unsupportedDefaults) as (keyof typeof unsupportedDefaults)[]) {
    if (options[name] !== undefined && options[name] !== unsupportedDefaults[name]) {
      throw new ConfigurationError(`${name} is not supported in browser JSON to CSV conversion`);
    }
  }
  if (options.schema !== undefined && options.schema !== null) {
    throw new ConfigurationError('schema is not supported in browser JSON to CSV conversion');
  }
  if (options.arrayHandling !== undefined && options.arrayHandling !== 'stringify' && options.arrayHandling !== 'join') {
    throw new ConfigurationError('arrayHandling must be stringify or join in browser JSON to CSV conversion');
  }
  
  return true;
}

/**
 * Экранирование CSV значений для предотвращения инъекций
 * @private
 */
function escapeCsvValue(value: any, preventInjection: boolean, delimiter: string): string {
  if (value === null || value === undefined) {
    return '';
  }
  
  let str = String(value);
  const isPotentialFormula = (input: string): boolean => {
    let idx = 0;
    while (idx < input.length) {
      const code = input.charCodeAt(idx);
      if (code === 32 || code === 9 || code === 10 || code === 13 || code === 0xfeff) {
        idx++;
        continue;
      }
      break;
    }
    if (idx < input.length && (input[idx] === '"' || input[idx] === "'")) {
      idx++;
      while (idx < input.length) {
        const code = input.charCodeAt(idx);
        if (code === 32 || code === 9) {
          idx++;
          continue;
        }
        break;
      }
    }
    if (idx >= input.length) {
      return false;
    }
    const char = input[idx];
    return char === '=' || char === '+' || char === '-' || char === '@';
  };
  
  // Экранирование формул для предотвращения CSV инъекций
  if (preventInjection && isPotentialFormula(str)) {
    str = "'" + str;
  }
  
  // Экранирование кавычек и переносов строк
  if (str.includes('"') || str.includes('\n') || str.includes('\r') || str.includes(delimiter)) {
    return '"' + str.replace(/"/g, '""') + '"';
  }
  
  return str;
}

function normalizeQuotesInField(value: string): string {
  // Не нормализуем кавычки в JSON-строках - это ломает структуру JSON
  // Проверяем, выглядит ли значение как JSON (объект или массив)
  if ((value.startsWith('{') && value.endsWith('}')) ||
      (value.startsWith('[') && value.endsWith(']'))) {
    return value; // Возвращаем как есть для JSON
  }
  
  let normalized = value.replace(/"{2,}/g, '"');
  // Убираем правило, которое ломает JSON: не заменяем "," на ","
  // normalized = normalized.replace(/"\s*,\s*"/g, ',');
  normalized = normalized.replace(/"\n/g, '\n').replace(/\n"/g, '\n');
  if (normalized.length >= 2 && normalized.startsWith('"') && normalized.endsWith('"')) {
    normalized = normalized.slice(1, -1);
  }
  return normalized;
}

function normalizePhoneValue(value: string): string {
  const trimmed = value.trim();
  if (trimmed === '') {
    return trimmed;
  }
  return trimmed.replace(/["'\\]/g, '');
}

function normalizeValueForCsv(value: any, key: string | undefined, normalizeQuotes: boolean): any {
  if (!normalizeQuotes || typeof value !== 'string') {
    return value;
  }
  const base = normalizeQuotesInField(value);
  if (!key) {
    return base;
  }
  const phoneKeys = new Set(['phone', 'phonenumber', 'phone_number', 'tel', 'telephone']);
  if (phoneKeys.has(String(key).toLowerCase())) {
    return normalizePhoneValue(base);
  }
  return base;
}

/**
 * Извлечение всех уникальных ключей из массива объектов
 * @private
 */
function extractAllKeys(data: any[], template: Record<string, any> = {}): string[] {
  const keys = new Set<string>(Object.keys(template));
  
  for (const item of data) {
    if (item && typeof item === 'object') {
      Object.keys(item).forEach(key => keys.add(key));
    }
  }
  
  return Array.from(keys);
}

function serializeRow(item: any, keys: string[], options: JsonToCsvOptions): string {
  const delimiter = options.delimiter || ',';
  return keys.map(key => {
    let value = item != null && Object.prototype.hasOwnProperty.call(item, key) ? item[key] : undefined;
    if (Array.isArray(value)) {
      value = options.arrayHandling === 'join' ? value.join(', ') : JSON.stringify(value);
    }
    const normalized = normalizeValueForCsv(value, key, options.normalizeQuotes !== false);
    return escapeCsvValue(normalized, options.preventCsvInjection !== false, delimiter);
  }).join(delimiter);
}

function serializeHeaders(keys: string[], options: JsonToCsvOptions): string {
  return keys.map(key => {
    const header = options.renameMap && Object.prototype.hasOwnProperty.call(options.renameMap, key)
      ? options.renameMap[key] : key;
    return escapeCsvValue(header, options.preventCsvInjection !== false, options.delimiter || ',');
  }).join(options.delimiter || ',');
}

function checkMemoryLimit(count: number, options: JsonToCsvOptions): void {
  const limit = options.memoryLimit ?? 5000000;
  if (count > limit) {
    throw new LimitError(`Data size exceeds memory safety limit of ${limit} records`, limit, count);
  }
}

function warnMemorySize(count: number, options: JsonToCsvOptions): void {
  console.warn(`Warning: Large browser JSON to CSV conversion detected (${count} records). ` +
    `memoryWarningThreshold is ${options.memoryWarningThreshold ?? 1000000}.`);
}

/**
 * Конвертация массива объектов в CSV строку
 * 
 * @param data - Массив объектов для конвертации
 * @param options - Опции конвертации
 * @returns CSV строка
 */
export function jsonToCsv(data: any[], options: JsonToCsvOptions = {}): string {
  return safeExecute(() => {
    validateInput(data, options);
    
    if (data.length === 0) {
      return '';
    }
    
    // Настройки по умолчанию
    const includeHeaders = options.includeHeaders !== false;
    const rfc4180Compliant = options.rfc4180Compliant !== false;

    checkMemoryLimit(data.length, options);
    if (data.length > (options.memoryWarningThreshold ?? 1000000)) {
      warnMemorySize(data.length, options);
    }

    // Browser compatibility: maxRecords truncates; Node.js batch conversion throws instead.
    const limitedData = data.slice(0, options.maxRecords ?? data.length);
    
    // Извлечение всех ключей
    const allKeys = extractAllKeys(limitedData, options.template);
    
    // Создание CSV строки
    const lines: string[] = [];
    
    // Заголовки
    if (includeHeaders) {
      lines.push(serializeHeaders(allKeys, options));
    }
    
    // Данные
    for (const item of limitedData) {
      lines.push(serializeRow(item, allKeys, options));
    }
    
    // RFC 4180 compliance: CRLF line endings
    if (rfc4180Compliant) {
      return lines.join('\r\n');
    }
    
    return lines.join('\n');
  });
}

/**
 * Асинхронная версия jsonToCsv
 */
export async function jsonToCsvAsync(data: any[], options: JsonToCsvOptions = {}): Promise<string> {
  return jsonToCsv(data, options);
}

/**
 * Создает итератор для потоковой конвертации JSON в CSV
 * 
 * @param data - Массив объектов или async итератор
 * @param options - Опции конвертации
 * @returns AsyncIterator с CSV чанками
 */
export async function* jsonToCsvIterator(data: any[] | Iterable<any> | AsyncIterable<any>, options: JsonToCsvOptions = {}): AsyncGenerator<string> {
  validateInput(Array.isArray(data) ? data : [], options);
  const newline = options.rfc4180Compliant !== false ? '\r\n' : '\n';
  let keys: string[] | undefined;
  let rows = data;
  let warned = false;

  if (Array.isArray(data)) {
    checkMemoryLimit(data.length, options);
    if (data.length > (options.memoryWarningThreshold ?? 1000000)) {
      warnMemorySize(data.length, options);
      warned = true;
    }
    rows = data.slice(0, options.maxRecords ?? data.length);
    keys = extractAllKeys(rows as any[], options.template);
  } else if (!data || typeof data === 'string' ||
    (typeof (data as AsyncIterable<any>)[Symbol.asyncIterator] !== 'function' &&
      typeof (data as Iterable<any>)[Symbol.iterator] !== 'function')) {
    throw new ValidationError('Input data must be an array or iterable of records');
  }

  let count = 0;
  let keySet: Set<string> | undefined;
  for await (const item of rows) {
    count++;
    checkMemoryLimit(count, options);
    if (!warned && count > (options.memoryWarningThreshold ?? 1000000)) {
      warnMemorySize(count, options);
      warned = true;
    }
    if (count === 1) {
      keys = keys ?? extractAllKeys([item], options.template);
      keySet = new Set(keys);
      if (options.includeHeaders !== false) {
        yield serializeHeaders(keys, options) + newline;
      }
    } else if (!Array.isArray(data) && item && typeof item === 'object') {
      const extraKeys = Object.keys(item).filter(key => !keySet!.has(key));
      if (extraKeys.length > 0) {
        throw new ConfigurationError(`Iterable record contains columns outside the fixed schema: ${extraKeys.join(', ')}. ` +
          'Use an array for global column discovery or declare columns with template.');
      }
    }
    yield serializeRow(item, keys!, options) + newline;
    if (count >= (options.maxRecords ?? Infinity)) {
      return;
    }
  }
}

/**
 * Асинхронная версия jsonToCsvIterator (псевдоним)
 */
export const jsonToCsvIteratorAsync = jsonToCsvIterator;

/**
 * Безопасная конвертация с обработкой ошибок
 * 
 * @param data - Массив объектов
 * @param options - Опции конвертации
 * @returns CSV строка или null при ошибке
 */
export function jsonToCsvSafe(data: any[], options: JsonToCsvOptions = {}): string | null {
  try {
    return jsonToCsv(data, options);
  } catch (error) {
    console.error('JSON to CSV conversion error:', error);
    return null;
  }
}

/**
 * Асинхронная версия jsonToCsvSafe
 */
export async function jsonToCsvSafeAsync(data: any[], options: JsonToCsvOptions = {}): Promise<string | null> {
  try {
    return await jsonToCsvAsync(data, options);
  } catch (error) {
    console.error('JSON to CSV conversion error:', error);
    return null;
  }
}

// Экспорт для Node.js совместимости
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    jsonToCsv,
    jsonToCsvAsync,
    jsonToCsvIterator,
    jsonToCsvIteratorAsync,
    jsonToCsvSafe,
    jsonToCsvSafeAsync
  };
}
