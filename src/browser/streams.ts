import {
  ValidationError,
  ConfigurationError
} from './errors-browser';
import { csvToJsonIterator } from './csv-to-json-browser';
import { jsonToCsvIterator } from './json-to-csv-browser';

import type { CsvToJsonOptions, JsonToCsvOptions } from '../types';

function isReadableStream(value: any): value is ReadableStream {
  return value && typeof value.getReader === 'function';
}

function isAsyncIterable(value: any): value is AsyncIterable<any> {
  return value && typeof value[Symbol.asyncIterator] === 'function';
}

function isIterable(value: any): value is Iterable<any> {
  return value && typeof value[Symbol.iterator] === 'function';
}

function createReadableStreamFromIterator<T>(iterator: AsyncIterator<T>): ReadableStream<T> {
  return new ReadableStream({
    async pull(controller) {
      try {
        const { value, done } = await iterator.next();
        if (done) {
          controller.close();
          return;
        }
        controller.enqueue(value);
      } catch (error) {
        try {
          await iterator.return?.();
        } catch {
          // Preserve the conversion error if iterator cleanup also fails.
        }
        controller.error(error);
      }
    },
    async cancel() {
      await iterator.return?.();
    }
  });
}

function detectInputFormat(input: any, options: any): 'json' | 'ndjson' | 'csv' | 'unknown' {
  if (options && options.inputFormat) {
    if (!['json', 'ndjson', 'csv'].includes(options.inputFormat)) {
      throw new ConfigurationError('inputFormat must be json, ndjson or csv');
    }
    return options.inputFormat;
  }

  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (trimmed === '') {
      return 'unknown';
    }

    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed) || (parsed && typeof parsed === 'object')) {
        return 'json';
      }
    } catch {
      // Check NDJSON only after trying a complete JSON document.
    }

    // Проверка на NDJSON (каждая строка - валидный JSON)
    if (trimmed.includes('\n')) {
      const lines = trimmed.split('\n').filter(line => line.trim() !== '');
      if (lines.length > 0) {
        try {
          JSON.parse(lines[0]);
          return 'ndjson';
        } catch {
          // Не NDJSON
        }
      }
    }

    // Проверка на CSV
    if (trimmed.includes(',') || trimmed.includes(';') || trimmed.includes('\t')) {
      return 'csv';
    }
  }

  return 'unknown';
}

function jsonRecords(input: any, options: any): Iterable<any> | AsyncIterable<any> {
  const format = detectInputFormat(input, options);
  if (format === 'csv') {
    throw new ValidationError('Input appears to be CSV, not JSON');
  }
  // Strings are iterable too; parse them before the generic iterable branch.
  if (typeof input === 'string') {
    try {
      const parsed = format === 'ndjson'
        ? input.split('\n').filter(line => line.trim() !== '').map(line => JSON.parse(line))
        : JSON.parse(input);
      return Array.isArray(parsed) ? parsed : [parsed];
    } catch (error) {
      throw new ValidationError('Invalid JSON input', { originalError: error as Error });
    }
  }
  if (isReadableStream(input)) {
    return (async function* () {
      const reader = input.getReader();
      let completed = false;
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) {
            completed = true;
            return;
          }
          yield value;
        }
      } finally {
        try {
          if (!completed) {
            await reader.cancel();
          }
        } finally {
          reader.releaseLock();
        }
      }
    })();
  }
  return isAsyncIterable(input) || isIterable(input) ? input : [input];
}

async function* jsonToCsvChunkIterator(input: any, options: JsonToCsvOptions = {}): AsyncGenerator<string> {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new ConfigurationError('Options must be an object');
  }
  // Keep the historical Web Stream LF default; batch/iterator default to CRLF.
  yield* jsonToCsvIterator(jsonRecords(input, options), {
    ...options,
    rfc4180Compliant: options.rfc4180Compliant === undefined ? false : options.rfc4180Compliant
  });
}

async function* jsonToNdjsonChunkIterator(input: any, options: any = {}): AsyncGenerator<string> {
  for await (const value of jsonRecords(input, options)) {
    let jsonStr: string;
    
    if (typeof value === 'string') {
      try {
        // Проверяем, является ли строка валидным JSON
        JSON.parse(value);
        jsonStr = value;
      } catch {
        // Если нет, сериализуем как JSON
        jsonStr = JSON.stringify(value);
      }
    } else {
      jsonStr = JSON.stringify(value);
    }
    
    yield jsonStr + '\n';
  }
}

async function* csvToJsonChunkIterator(input: any, options: CsvToJsonOptions = {}): AsyncGenerator<any> {
  if (typeof input === 'string') {
    // Используем csvToJsonIterator из csv-to-json-browser
    yield* csvToJsonIterator(input, options);
  } else if ((typeof File !== 'undefined' && input instanceof File) ||
    (typeof Blob !== 'undefined' && input instanceof Blob)) {
    yield* csvToJsonIterator(input, options);
  } else if (isReadableStream(input)) {
    const reader = input.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let completed = false;

    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) {
          completed = true;
          break;
        }

        if (typeof value === 'string') {
          buffer += decoder.decode() + value;
        } else {
          buffer += decoder.decode(value, { stream: true });
        }
      }

      // Buffered fallback: parse exactly once so quoting, row limits and
      // physical error locations remain global across every input chunk.
      buffer += decoder.decode();
      yield* csvToJsonIterator(buffer, options);
    } finally {
      try {
        if (!completed) {
          await reader.cancel();
        }
      } finally {
        reader.releaseLock();
      }
    }
  } else {
    throw new ValidationError('Unsupported input type for CSV streaming');
  }
}

export function jsonToCsvStream(input: any, options: JsonToCsvOptions = {}): ReadableStream<string> {
  const iterator = jsonToCsvChunkIterator(input, options);
  return createReadableStreamFromIterator(iterator);
}

export function jsonToNdjsonStream(input: any, options: any = {}): ReadableStream<string> {
  const iterator = jsonToNdjsonChunkIterator(input, options);
  return createReadableStreamFromIterator(iterator);
}

export function csvToJsonStream(input: any, options: CsvToJsonOptions = {}): ReadableStream<any> {
  const iterator = csvToJsonChunkIterator(input, options);
  return createReadableStreamFromIterator(iterator);
}

/**
 * Асинхронная версия jsonToCsvStream
 */
export async function jsonToCsvStreamAsync(input: any, options: JsonToCsvOptions = {}): Promise<ReadableStream<string>> {
  return jsonToCsvStream(input, options);
}

/**
 * Асинхронная версия jsonToNdjsonStream
 */
export async function jsonToNdjsonStreamAsync(input: any, options: any = {}): Promise<ReadableStream<string>> {
  return jsonToNdjsonStream(input, options);
}

/**
 * Асинхронная версия csvToJsonStream
 */
export async function csvToJsonStreamAsync(input: any, options: CsvToJsonOptions = {}): Promise<ReadableStream<any>> {
  return csvToJsonStream(input, options);
}

// Экспорт для Node.js совместимости
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    jsonToCsvStream,
    jsonToCsvStreamAsync,
    jsonToNdjsonStream,
    jsonToNdjsonStreamAsync,
    csvToJsonStream,
    csvToJsonStreamAsync,
    createReadableStreamFromIterator
  };
}
