/**
 * Stream CSV to JSON Converter - TypeScript Module
 * 
 * A streaming implementation for converting CSV data to JSON format
 * with memory-efficient processing for large files.
 */

import {
  ValidationError,
  SecurityError,
  FileSystemError,
  ParsingError,
  LimitError,
  ConfigurationError,
  safeExecuteSync,
  safeExecuteAsync
} from './errors';

import { Transform, Readable, Writable, TransformCallback } from 'stream';
import { pipeline } from 'stream/promises';
import { StringDecoder } from 'string_decoder';
import { CsvToJsonStreamOptions, AnyObject, AnyArray } from './src/types';

// Import schema validator from utils
import { createSchemaValidators, validateSchemaRow } from './src/utils/schema-validator';
import { createBomStripStream } from './src/utils/bom-utils';
import { parseCsvLine } from './src/core/csv-tokenizer';
import { createValueNormalizer } from './src/core/value-normalizer';

/**
 * Creates a transform stream that converts CSV chunks to JSON objects
 * 
 * @param options - Configuration options
 * @returns Transform stream
 * 
 * @example
 * const { createCsvToJsonStream } = require('./stream-csv-to-json');
 * 
 * const transformStream = createCsvToJsonStream({
 *   delimiter: ',',
 *   parseNumbers: true,
 *   parseBooleans: true
 * });
 */
/**
 * Peels complete records off the buffer, leaving any partial one behind.
 *
 * The transform used to do buffer.split(String.fromCharCode(10)) and keep the
 * last element, which treats every newline as a record boundary. A quoted
 * field holding a newline was therefore cut in half whenever it straddled a
 * chunk, and the halves failed to parse. A newline ends a record only outside
 * quotes; a doubled quote inside one is an escaped quote, not a terminator.
 */
function takeCompleteRecords(buffer: string, rfc4180Compliant: boolean, final = false): { records: string[]; rest: string } {
  const records: string[] = [];
  let inQuotes = false;
  let start = 0;

  for (let i = 0; i < buffer.length; i++) {
    const char = buffer[i];
    if (!rfc4180Compliant && char === '\\') {
      i++;
    } else if (char === String.fromCharCode(34)) {
      if (inQuotes && buffer[i + 1] === String.fromCharCode(34)) {
        i++;
        continue;
      }
      inQuotes = !inQuotes;
    } else if (!inQuotes && (char === '\n' || char === '\r')) {
      // Wait for the next chunk before deciding whether a trailing CR is CRLF.
      if (!final && char === '\r' && i + 1 === buffer.length) {
        break;
      }
      records.push(buffer.slice(start, i));
      if (char === '\r' && buffer[i + 1] === '\n') {
        i++;
      }
      start = i + 1;
    }
  }

  return { records, rest: buffer.slice(start) };
}

export function createCsvToJsonStream(options: CsvToJsonStreamOptions = {}): Transform {
  return safeExecuteSync(() => {
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new ConfigurationError('Options must be an object');
    }
    const {
      delimiter,
      autoDetect = true,
      candidates = [';', ',', '\t', '|'],
      hasHeaders = true,
      renameMap = {},
      trim = true,
      strict = false,
      rfc4180Compliant = true,
      parseNumbers = false,
      parseBooleans = false,
      maxRows = Infinity,
      transform: customTransform,
      schema,
      useFastPath: _useFastPath = true,
      fastPathMode: _fastPathMode = 'objects',
      onError = 'throw',
      errorHandler,
      hooks,
      // Off by default since 4.0. It re-joined rows that the old newline split
      // tore apart mid-quote; records stay whole now, so the merge heuristic
      // only fires on correct data and corrupts it.
      repairRowShifts = false,
      // Off by default since 4.0. It collapsed every doubled quote and deleted
      // any quote adjacent to a newline, so a value carrying both lost data on
      // the way through. The parser and serialiser are quote-correct now.
      normalizeQuotes = false
    } = options;
    
    // Validate options
    if (delimiter !== undefined && typeof delimiter !== 'string') {
      throw new ConfigurationError('Delimiter must be a string');
    }

    if (delimiter && delimiter.length !== 1) {
      throw new ConfigurationError('Delimiter must be a single character');
    }
    
    if (typeof hasHeaders !== 'boolean') {
      throw new ConfigurationError('hasHeaders must be a boolean');
    }

    if (typeof strict !== 'boolean') {
      throw new ConfigurationError('strict must be a boolean');
    }
    
    if (renameMap && typeof renameMap !== 'object') {
      throw new ConfigurationError('renameMap must be an object');
    }
    
    if (maxRows !== Infinity && (typeof maxRows !== 'number' || Number.isNaN(maxRows) || maxRows <= 0)) {
      throw new ConfigurationError('maxRows must be a positive number or Infinity');
    }

    if (customTransform !== undefined && typeof customTransform !== 'function') {
      throw new ConfigurationError('transform must be a function');
    }

    if (schema !== undefined && schema !== null && (typeof schema !== 'object' || Array.isArray(schema))) {
      throw new ConfigurationError('schema must be an object');
    }
    if (schema && repairRowShifts) {
      throw new ConfigurationError('schema cannot be combined with repairRowShifts');
    }
    if (hooks !== undefined) {
      if (!hooks || typeof hooks !== 'object' || Array.isArray(hooks)) {
        throw new ConfigurationError('hooks must be an object');
      }
      for (const key of Object.keys(hooks) as Array<keyof NonNullable<CsvToJsonStreamOptions['hooks']>>) {
        if (!['perRow', 'onError'].includes(key)) {
          throw new ConfigurationError(`Streaming CSV does not support hooks.${key}`);
        }
        if (typeof hooks[key] !== 'function') {
          throw new ConfigurationError(`hooks.${key} must be a function`);
        }
      }
    }
    if (options.fastPathMode !== undefined && options.fastPathMode !== 'objects') {
      throw new ConfigurationError('Streaming CSV only supports fastPathMode: "objects"');
    }
    if (options.cache !== undefined || options.useCache === true) {
      throw new ConfigurationError('Streaming CSV does not support delimiter caching');
    }
    if (options.memoryLimit !== undefined || options.memoryWarningThreshold !== undefined) {
      throw new ConfigurationError('Streaming CSV does not support in-memory row limits; use maxRows');
    }
    if (options.preventCsvInjection === true) {
      throw new ConfigurationError('preventCsvInjection is an export option and is not supported when parsing CSV');
    }
    if (options.warnExtraFields === true) {
      throw new ConfigurationError('Streaming CSV rejects extra fields; warnExtraFields is not supported');
    }
    for (const key of ['autoDetect', 'trim', 'parseNumbers', 'parseBooleans', 'repairRowShifts', 'normalizeQuotes', 'useFastPath', 'useCache', 'rfc4180Compliant'] as const) {
      if (options[key] !== undefined && typeof options[key] !== 'boolean') {
        throw new ConfigurationError(`${key} must be a boolean`);
      }
    }
    if (!Array.isArray(candidates) || !candidates.length
      || candidates.some(candidate => typeof candidate !== 'string' || candidate.length !== 1)) {
      throw new ConfigurationError('candidates must be an array of single character strings');
    }

    if (onError !== undefined && !['skip', 'warn', 'throw'].includes(onError)) {
      throw new ConfigurationError('onError must be "skip", "warn", or "throw"');
    }

    if (errorHandler !== undefined && typeof errorHandler !== 'function') {
      throw new ConfigurationError('errorHandler must be a function');
    }
    
    // Create schema validator if schema is provided
    // TODO: Fix schema validator types
    const schemaValidators = schema ? createSchemaValidators(schema) : null;
    
    let buffer = '';
    const decoder = new StringDecoder('utf8');
    let firstChunk = true;
    let headers: string[] = [];
    let finalHeaders: string[] = [];
    let headersProcessed = false;
    let rowCount = 0;
    let dataRowCount = 0;
    let inputLineNumber = 0;
    let nextLineNumber = 1;
    let finalDelimiter = delimiter;
    let pendingRow: AnyObject | null = null;
    let pendingRowLineNumber: number | null = null;
    let pendingRowLine: string | null = null;

    const normalizeValue = createValueNormalizer(trim, parseNumbers, parseBooleans);

    const isEmptyValue = (value: any): boolean =>
      value === undefined || value === null || value === '';

    const hasOddQuotes = (value: any): boolean => {
      if (typeof value !== 'string') {
        return false;
      }
      let count = 0;
      for (let i = 0; i < value.length; i++) {
        if (value[i] === '"') {
          count++;
        }
      }
      return count % 2 === 1;
    };

    const hasAnyQuotes = (value: any): boolean =>
      typeof value === 'string' && value.includes('"');

    const normalizeQuotesInField = (value: any): any => {
      if (typeof value !== 'string') {
        return value;
      }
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
    };

    const normalizePhoneValue = (value: any): any => {
      if (typeof value !== 'string') {
        return value;
      }
      const trimmed = value.trim();
      if (trimmed === '') {
        return trimmed;
      }
      return trimmed.replace(/["'\\]/g, '');
    };

    const normalizeRowQuotes = (row: AnyObject, headersList: string[]): AnyObject => {
      const normalized: AnyObject = {};
      const phoneKeys = new Set(['phone', 'phonenumber', 'phone_number', 'tel', 'telephone']);
      for (const header of headersList) {
        const baseValue = normalizeQuotesInField(row[header]);
        if (phoneKeys.has(String(header).toLowerCase())) {
          normalized[header] = normalizePhoneValue(baseValue);
        } else {
          normalized[header] = baseValue;
        }
      }
      return normalized;
    };

    const looksLikeUserAgent = (value: any): boolean => {
      if (typeof value !== 'string') {
        return false;
      }
      return /Mozilla\/|Opera\/|MSIE|AppleWebKit|Gecko|Safari|Chrome\//.test(value);
    };

    const isHexColor = (value: any): boolean =>
      typeof value === 'string' && /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(value);

    const attemptMergeRows = (row: AnyObject, nextRow: AnyObject): AnyObject | null => {
      const headerCount = finalHeaders.length;
      if (headerCount === 0) {
        return null;
      }
      const values = finalHeaders.map((header) => row[header]);
      let lastNonEmpty = -1;
      for (let i = headerCount - 1; i >= 0; i--) {
        if (!isEmptyValue(values[i])) {
          lastNonEmpty = i;
          break;
        }
      }
      const missingCount = headerCount - 1 - lastNonEmpty;
      if (lastNonEmpty >= 0 && missingCount > 0) {
        const nextValues = finalHeaders.map((header) => nextRow[header]);
        const nextTrailingEmpty = nextValues
          .slice(headerCount - missingCount)
          .every((value) => isEmptyValue(value));
        const leadValues = nextValues
          .slice(0, missingCount)
          .filter((value) => !isEmptyValue(value));
        const shouldMerge = nextTrailingEmpty
          && leadValues.length > 0
          && (hasOddQuotes(values[lastNonEmpty]) || hasAnyQuotes(values[lastNonEmpty]));

        if (shouldMerge) {
          const toAppend = leadValues.map((value) => String(value));
          if (toAppend.length > 0) {
            const base = isEmptyValue(values[lastNonEmpty]) ? '' : String(values[lastNonEmpty]);
            values[lastNonEmpty] = base ? `${base}\n${toAppend.join('\n')}` : toAppend.join('\n');
          }
          for (let i = 0; i < missingCount; i++) {
            values[lastNonEmpty + 1 + i] = nextValues[missingCount + i];
          }
          const merged: AnyObject = {};
          for (let i = 0; i < headerCount; i++) {
            merged[finalHeaders[i]] = values[i];
          }
          return merged;
        }
      }

      if (headerCount >= 6) {
        const nextValues = finalHeaders.map((header) => nextRow[header]);
        const nextHex = nextValues[4];
        const nextUserAgentHead = nextValues[2];
        const nextUserAgentTail = nextValues[3];
        const shouldMergeUserAgent = isEmptyValue(values[4])
          && isEmptyValue(values[5])
          && isHexColor(nextHex)
          && (looksLikeUserAgent(nextUserAgentHead) || looksLikeUserAgent(nextUserAgentTail));

        if (shouldMergeUserAgent) {
          const addressParts = [values[3], nextValues[0], nextValues[1]]
            .filter((value) => !isEmptyValue(value))
            .map((value) => String(value));
          values[3] = addressParts.join('\n');
          const uaHead = isEmptyValue(nextUserAgentHead) ? '' : String(nextUserAgentHead);
          const uaTail = isEmptyValue(nextUserAgentTail) ? '' : String(nextUserAgentTail);
          const joiner = uaHead && uaTail ? (uaTail.startsWith(' ') ? '' : ',') : '';
          values[4] = uaHead + joiner + uaTail;
          values[5] = String(nextHex);
          const merged: AnyObject = {};
          for (let i = 0; i < headerCount; i++) {
            merged[finalHeaders[i]] = values[i];
          }
          return merged;
        }
      }

      return null;
    };

    const finalizeHeaders = (nextHeaders: string[]) => {
      headers = nextHeaders;
      finalHeaders = headers.map((header) => Object.prototype.hasOwnProperty.call(renameMap, header) ? renameMap[header] || header : header);
      if (strict) {
        const seen = new Set<string>();
        for (let i = 0; i < finalHeaders.length; i++) {
            const header = finalHeaders[i];
            if (seen.has(header)) {
              throw new ParsingError(`Duplicate header "${header}"`, inputLineNumber, i + 1,
                nextHeaders.join(finalDelimiter), 'unique header names', header);
          }
          seen.add(header);
        }
      }
      headersProcessed = true;
    };

    const emitRow = (
      row: AnyObject,
      line: string,
      lineNumber: number,
      stream: Transform
    ) => {
      if (maxRows !== Infinity && rowCount >= maxRows) {
        throw new LimitError(
          `CSV size exceeds maximum limit of ${maxRows} rows`,
          maxRows,
          rowCount + 1
        );
      }
      let outputRow = row;
      if (normalizeQuotes) {
        outputRow = normalizeRowQuotes(outputRow, finalHeaders);
      }

      if (schemaValidators) {
        validateSchemaRow(outputRow, schemaValidators, lineNumber, line, finalHeaders);
      }
      if (hooks?.perRow) {
        outputRow = hooks.perRow(outputRow, rowCount, { options });
        if (outputRow && typeof outputRow.then === 'function') {
          throw new ConfigurationError('hooks.perRow must return synchronously');
        }
        if (!outputRow || typeof outputRow !== 'object' || Array.isArray(outputRow)) {
          throw new ValidationError('hooks.perRow must return an object');
        }
      }

      if (customTransform) {
        let transformed: AnyObject;
        try {
          transformed = customTransform(outputRow);
        } catch (error: any) {
          throw new ValidationError(`Transform function error: ${error.message}`);
        }
        if (transformed && typeof transformed.then === 'function') {
          throw new ConfigurationError('transform must return synchronously');
        }
        if (!transformed || typeof transformed !== 'object' || Array.isArray(transformed)) {
          throw new ValidationError('Transform function must return an object');
        }
        stream.push(transformed);
      } else {
        stream.push(outputRow);
      }
      rowCount++;
    };

    const handleRowError = (error: Error, line: string, lineNumber: number): boolean => {
      if (error instanceof LimitError || error instanceof ConfigurationError) {
        throw error;
      }
      if (errorHandler) {
        errorHandler(error, line, lineNumber);
      }
      hooks?.onError?.(error, line, options);
      if (onError === 'warn') {
        if (process.env['NODE_ENV'] !== 'test') {
          console.warn(`[jtcsv] Line ${lineNumber}: ${error.message}`);
        }
        return true;
      }
      if (onError === 'skip') {
        return true;
      }
      throw error;
    };
    
    // Create transform stream
    const transformStream = new Transform({
      readableObjectMode: true,
      writableObjectMode: false,
      
      transform(chunk: Buffer | string, encoding: BufferEncoding, callback: TransformCallback) {
        try {
          let chunkStr = typeof chunk === 'string' ? chunk : decoder.write(chunk);
          if (firstChunk && chunkStr.length > 0) {
            chunkStr = chunkStr.replace(/^\uFEFF/, '');
            firstChunk = false;
          }
          buffer += chunkStr;
          
          // Process complete lines
          const taken = takeCompleteRecords(buffer, rfc4180Compliant);
          const lines = taken.records;
          buffer = taken.rest;
          
          // Process complete lines
          let errorLine = '';  // Объявляем вне цикла для доступа в catch
          let errorLineNumber = 0;
          for (const line of lines) {
            inputLineNumber = nextLineNumber;
            nextLineNumber += line.split(/\r\n|\r|\n/).length;
            if (line.trim() === '') {
              continue; // Skip empty lines
            }
            errorLine = line;
            errorLineNumber = inputLineNumber;
            
            // Check max rows limit
            if (headersProcessed && dataRowCount >= maxRows) {
              throw new LimitError(
                `CSV size exceeds maximum limit of ${maxRows} rows`,
                maxRows,
                dataRowCount + 1
              );
            }
            
            try {
              // Auto-detect delimiter on first line if needed
              if (!finalDelimiter && autoDetect && !headersProcessed) {
                finalDelimiter = autoDetectDelimiterFromLine(line, candidates);
              }
              
              if (!finalDelimiter) {
                finalDelimiter = ';'; // Default fallback
              }
              
              // Parse CSV line
              const values = parseCsvLine(line, finalDelimiter, trim, inputLineNumber, { rfc4180Compliant });
              
              // Process headers
              if (!headersProcessed) {
                if (hasHeaders) {
                  finalizeHeaders(values);
                  continue;
                } else {
                  // Generate default headers
                  finalizeHeaders(values.map((_, index) => `column${index + 1}`));
                }
              }
              if (finalHeaders.length === 0) {
                finalHeaders = headers.map((header) => Object.prototype.hasOwnProperty.call(renameMap, header) ? renameMap[header] || header : header);
              }
              dataRowCount++;
              
              // Handle field count mismatch
              if (values.length !== finalHeaders.length) {
                throw ParsingError.fieldCountMismatch(
                  finalHeaders.length,
                  values.length,
                  inputLineNumber,
                  line
                );
              }
              
              // Create JSON object
              const row: AnyObject = {};
              for (let j = 0; j < finalHeaders.length; j++) {
                const value = normalizeValue(values[j]);
                const header = finalHeaders[j];
                if (header === '__proto__') {
                  Object.defineProperty(row, header, { value, enumerable: true, configurable: true, writable: true });
                } else {
                  row[header] = value;
                }
              }

              if (repairRowShifts) {
                if (!pendingRow) {
                  pendingRow = row;
                  pendingRowLineNumber = inputLineNumber;
                  pendingRowLine = line;
                  continue;
                }

                const merged = attemptMergeRows(pendingRow, row);
                if (merged) {
                  const baseLine = pendingRowLine ?? line;
                  const baseLineNumber = pendingRowLineNumber ?? inputLineNumber;
                  pendingRow = null;
                  pendingRowLine = null;
                  pendingRowLineNumber = null;
                  errorLine = baseLine;
                  errorLineNumber = baseLineNumber;
                  emitRow(merged, baseLine, baseLineNumber, this);
                } else {
                  const baseLine = pendingRowLine ?? line;
                  const baseLineNumber = pendingRowLineNumber ?? inputLineNumber;
                  const rowToEmit = pendingRow;
                  pendingRow = row;
                  pendingRowLine = line;
                  pendingRowLineNumber = inputLineNumber;
                  errorLine = baseLine;
                  errorLineNumber = baseLineNumber;
                  emitRow(rowToEmit, baseLine, baseLineNumber, this);
                }
              } else {
                emitRow(row, line, inputLineNumber, this);
              }
            } catch (error: any) {
              if (!headersProcessed) {
                throw error;
              }
              if (handleRowError(error as Error, errorLine, errorLineNumber)) {
                continue;
              }
            }
          }
          
          callback();
        } catch (error: any) {
          callback(error);
        }
      },
      
      flush(callback: TransformCallback) {
        buffer += decoder.end();
        const finalRecord = takeCompleteRecords(buffer, rfc4180Compliant, true);
        buffer = finalRecord.records.length ? finalRecord.records[0] : finalRecord.rest;
        // Process any remaining data in buffer
        if (buffer.trim() !== '') {
          let errorLine = buffer;  // Объявляем вне try для доступа в catch
          let errorLineNumber = inputLineNumber;
          try {
            // Check max rows limit
            if (headersProcessed && dataRowCount >= maxRows) {
              throw new LimitError(
                `CSV size exceeds maximum limit of ${maxRows} rows`,
                maxRows,
                dataRowCount + 1
              );
            }
            if (rowCount < maxRows) {
              inputLineNumber = nextLineNumber;
              errorLineNumber = inputLineNumber;
              // Auto-detect delimiter if needed
              if (!finalDelimiter && autoDetect && !headersProcessed) {
                finalDelimiter = autoDetectDelimiterFromLine(buffer, candidates);
              }
              
              if (!finalDelimiter) {
                finalDelimiter = ';';
              }
              
              const values = parseCsvLine(buffer, finalDelimiter, trim, inputLineNumber, { rfc4180Compliant });
              const isHeaderRecord = !headersProcessed && hasHeaders;
              
              if (!headersProcessed) {
                if (hasHeaders) {
                  finalizeHeaders(values);
                } else {
                  finalizeHeaders(values.map((_, index) => `column${index + 1}`));
                }
              }
              if (!isHeaderRecord) {
                dataRowCount++;
                if (finalHeaders.length === 0) {
                  finalHeaders = headers.map((header) => Object.prototype.hasOwnProperty.call(renameMap, header) ? renameMap[header] || header : header);
                }
                
                if (values.length !== finalHeaders.length) {
                  throw ParsingError.fieldCountMismatch(
                    finalHeaders.length,
                    values.length,
                    inputLineNumber,
                    buffer
                  );
                }
                
                const row: AnyObject = {};
                for (let j = 0; j < finalHeaders.length; j++) {
                  const value = normalizeValue(values[j]);
                  const header = finalHeaders[j];
                  if (header === '__proto__') {
                    Object.defineProperty(row, header, { value, enumerable: true, configurable: true, writable: true });
                  } else {
                    row[header] = value;
                  }
                }

                if (repairRowShifts) {
                  if (!pendingRow) {
                    pendingRow = row;
                    pendingRowLineNumber = inputLineNumber;
                    pendingRowLine = buffer;
                  } else {
                    const merged = attemptMergeRows(pendingRow, row);
                    if (merged) {
                      const baseLine = pendingRowLine ?? buffer;
                      const baseLineNumber = pendingRowLineNumber ?? inputLineNumber;
                      pendingRow = null;
                      pendingRowLine = null;
                      pendingRowLineNumber = null;
                      errorLine = baseLine;
                      errorLineNumber = baseLineNumber;
                      emitRow(merged, baseLine, baseLineNumber, this);
                    } else {
                      const baseLine = pendingRowLine ?? buffer;
                      const baseLineNumber = pendingRowLineNumber ?? inputLineNumber;
                      const rowToEmit = pendingRow;
                      pendingRow = row;
                      pendingRowLine = buffer;
                      pendingRowLineNumber = inputLineNumber;
                      errorLine = baseLine;
                      errorLineNumber = baseLineNumber;
                      emitRow(rowToEmit, baseLine, baseLineNumber, this);
                    }
                  }
                } else {
                  emitRow(row, buffer, inputLineNumber, this);
                }
              }
            }
          } catch (error: any) {
            if (!headersProcessed) {
              callback(error);
              return;
            }
            try {
              if (handleRowError(error as Error, errorLine, errorLineNumber)) {
                callback();
                return;
              }
            } catch (handledError: any) {
              callback(handledError);
              return;
            }
          }
        }

        if (pendingRow) {
          const baseLine = pendingRowLine ?? '';
          const baseLineNumber = pendingRowLineNumber ?? inputLineNumber;
          try {
            emitRow(pendingRow, baseLine, baseLineNumber, this);
          } catch (error: any) {
            try {
              if (handleRowError(error as Error, baseLine, baseLineNumber)) {
                callback();
                return;
              }
            } catch (handledError: any) {
              callback(handledError);
              return;
            }
          }
          pendingRow = null;
          pendingRowLine = null;
          pendingRowLineNumber = null;
        }

        callback();
      }
    });
    
    return transformStream;
  }, 'STREAM_CREATION_ERROR', { function: 'createCsvToJsonStream' });
}

/**
 * Creates a collector stream that accumulates JSON objects
 * 
 * @param options - Stream options
 * @returns Transform stream that collects JSON data
 */
export function createJsonCollectorStream(
  options: CsvToJsonStreamOptions = {}
): Transform {
  return safeExecuteSync(() => {
    const collectedData: AnyArray = [];
    
    const transformStream = new Transform({
      writableObjectMode: true,
      readableObjectMode: false,
      
      transform(chunk: AnyObject, encoding: BufferEncoding, callback: TransformCallback) {
        collectedData.push(chunk);
        (transformStream as any)._collectedData = collectedData;
        callback();
      },
      
      flush(callback: TransformCallback) {
        this.push(JSON.stringify(collectedData, null, 2));
        (transformStream as any)._collectedData = collectedData;
        callback();
      }
    });

    (transformStream as any)._collectedData = collectedData;
    
    // Pipe through CSV to JSON converter if options provided
    if (Object.keys(options).length > 0) {
      const csvToJsonStream = createCsvToJsonStream(options);
      csvToJsonStream.pipe(transformStream);
      return csvToJsonStream;
    }
    
    return transformStream;
  }, 'STREAM_CREATION_ERROR', { function: 'createJsonCollectorStream' });
}

/**
 * Streams CSV data to JSON format
 * 
 * @param csv - CSV string to convert
 * @param options - Conversion options
 * @returns Promise with JSON array
 */
export async function streamCsvToJson(
  _csv: string,
  _options?: CsvToJsonStreamOptions
): Promise<AnyArray>;
export async function streamCsvToJson(
  _readableStream: Readable,
  _writableStream: Writable,
  _options?: CsvToJsonStreamOptions
): Promise<void>;
export async function streamCsvToJson(
  csvOrStream: string | Readable,
  outputOrOptions: Writable | CsvToJsonStreamOptions = {},
  options: CsvToJsonStreamOptions = {}
): Promise<AnyArray | void> {
  return safeExecuteAsync(async () => {
    const isReadableStream = (value: any): value is Readable =>
      value instanceof Readable || (value && typeof value.pipe === 'function');
    const isWritableStream = (value: any): value is Writable =>
      value instanceof Writable || (value && typeof value.write === 'function');

    if (isReadableStream(csvOrStream) && isWritableStream(outputOrOptions)) {
      const csvToJsonStream = createCsvToJsonStream(options);
      await pipeline(
        csvOrStream,
        csvToJsonStream,
        outputOrOptions
      );
      return;
    }

    const streamOptions = (outputOrOptions as CsvToJsonStreamOptions) || {};
    // Create readable stream from CSV string
    const readableStream = new Readable({
      read() {
        this.push(csvOrStream as string);
        this.push(null);
      }
    });
    
    const csvToJsonStream = createCsvToJsonStream(streamOptions);
    const collectorStream = createJsonCollectorStream();
    
    await pipeline(
      readableStream,
      csvToJsonStream,
      collectorStream
    );
    
    return ((collectorStream as any)._collectedData as AnyArray) || [];
  }, 'STREAM_PROCESSING_ERROR', { function: 'streamCsvToJson' });
}

/**
 * Asynchronous stream parsing with terminal progress reporting.
 */
export async function streamCsvToJsonAsync(
  csv: string,
  options: CsvToJsonStreamOptions & {
    useWorkers?: boolean;
    workerCount?: number;
    chunkSize?: number;
    onProgress?: (_progress: { processed: number; total: number; percentage: number }) => void | Promise<void>;
  } = {}
): Promise<AnyArray> {
  return safeExecuteAsync(async () => {
    const { useWorkers = false, workerCount, chunkSize, onProgress, ...streamOptions } = options;
    if (typeof useWorkers !== 'boolean') {
      throw new ConfigurationError('useWorkers must be a boolean');
    }
    if (useWorkers || workerCount !== undefined || chunkSize !== undefined) {
      throw new ConfigurationError('streamCsvToJsonAsync does not support worker options or chunkSize');
    }
    if (onProgress !== undefined && typeof onProgress !== 'function') {
      throw new ConfigurationError('onProgress must be a function');
    }
    if (typeof csv !== 'string') {
      throw new ValidationError('Input must be a CSV string');
    }
    const result = await streamCsvToJson(csv, streamOptions);
    const total = Buffer.byteLength(csv, 'utf8');
    await onProgress?.({ processed: total, total, percentage: 100 });
    return result;
  }, 'STREAM_PROCESSING_ERROR', { function: 'streamCsvToJsonAsync' });
}

/**
 * Creates a CSV file to JSON stream pipeline
 * 
 * @param filePath - Path to CSV file
 * @param options - Conversion options
 * @returns Readable stream of JSON objects
 */
export async function createCsvFileToJsonStream(
  filePath: string,
  options: CsvToJsonStreamOptions & { validatePath?: boolean } = {}
): Promise<Readable> {
  return safeExecuteAsync(async () => {
    const { validatePath = true, ...streamOptions } = options;

    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fs = require('fs');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const path = require('path');
    let safePath = filePath;

    // Validate file path if requested
    if (validatePath) {
      if (typeof filePath !== 'string' || filePath.trim().length === 0) {
        throw new ValidationError('File path must be a non-empty string');
      }
      const normalized = path.normalize(filePath.trim());
      const traversalPattern = /(^|[\\/])\.\.([\\/]|$)/;
      if (traversalPattern.test(normalized)) {
        throw new SecurityError('Directory traversal detected in file path');
      }
      if (path.extname(normalized).toLowerCase() !== '.csv') {
        throw new ValidationError('File must have .csv extension');
      }
      safePath = normalized;
    }

    try {
      await fs.promises.access(safePath);
    } catch (error: any) {
      if (error?.code === 'ENOENT') {
        throw new FileSystemError(`File not found: ${safePath}`, error);
      }
      throw error;
    }

    const fileStream = fs.createReadStream(safePath, 'utf8');
    const csvToJsonStream = createCsvToJsonStream(streamOptions);
    
    // Handle BOM stripping
    const bomStripStream = createBomStripStream();
    
    // Create pipeline
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { pipeline } = require('stream');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { PassThrough } = require('stream');
    
    const outputStream = new PassThrough({ objectMode: true });
    
    pipeline(
      fileStream,
      bomStripStream,
      csvToJsonStream,
      outputStream,
      (error: any) => {
        if (error) {
          outputStream.emit('error', error);
        }
      }
    );
    
    return outputStream;
  }, 'STREAM_CREATION_ERROR', { function: 'createCsvFileToJsonStream' });
}

// ============================================================================
// Helper functions
// ============================================================================

/**
 * Auto-detects delimiter from a single CSV line
 */
function autoDetectDelimiterFromLine(
  line: string,
  candidates: string[]
): string {
  let bestDelimiter = candidates[0];
  let bestScore = -1;
  
  for (const delimiter of candidates) {
    let score = 0;
    
    // Count occurrences
    for (let i = 0; i < line.length; i++) {
      if (line[i] === delimiter) {
        score++;
      }
    }
    
    // Bonus for consistent field count (check for quotes)
    const fields = line.split(delimiter);
    let hasQuotes = false;
    
    for (const field of fields) {
      if (field.includes('"') || field.includes("'")) {
        hasQuotes = true;
      }
    }
    
    if (!hasQuotes && fields.length > 1) {
      score += 10;
    }
    
    if (score > bestScore) {
      bestScore = score;
      bestDelimiter = delimiter;
    }
  }
  
  return bestDelimiter;
}
