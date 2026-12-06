/**
 * Encoding detection and conversion utilities.
 * 
 * Provides basic auto‑detection of UTF‑8, UTF‑16LE, UTF‑16BE with BOM,
 * and fallback to a default encoding.
 * 
 * @example
 * import { detectEncoding, convertToUtf8 } from './encoding-support';
 * 
 * const buffer = fs.readFileSync('data.csv');
 * const encoding = detectEncoding(buffer, { fallback: 'utf8' });
 * const utf8Text = convertToUtf8(buffer, encoding);
 */

import { ConfigurationError, ValidationError } from '../errors';
import { csvToJson } from '../../csv-to-json';
import type { CsvToJsonOptions } from '../types';

export interface DetectEncodingOptions {
  fallback?: 'utf8' | 'utf16le' | 'utf16be' | string;
}

export interface AutoDetectAndConvertOptions {
  fallback?: string;
}

export interface CsvToJsonWithEncodingOptions extends Omit<CsvToJsonOptions, 'fastPathMode'> {
  encoding?: 'auto' | 'utf8' | 'utf16le' | 'utf16be' | string;
  fallbackEncoding?: string;
  fastPathMode?: 'objects' | 'compact';
}

/**
 * Detects encoding from buffer based on BOM.
 * 
 * @param buffer - Input buffer
 * @param options - Detection options
 * @param options.fallback - Fallback encoding if detection fails (default: 'utf8')
 * @returns Detected encoding: 'utf8', 'utf16le', 'utf16be', or fallback
 */
export function detectEncoding(buffer: Buffer, options: DetectEncodingOptions = {}): string {
  const { fallback = 'utf8' } = options;
  
  if (!Buffer.isBuffer(buffer)) {
    throw new ValidationError('Input must be a Buffer');
  }
  
  // Check BOM
  if (buffer.length >= 3 && buffer[0] === 0xEF && buffer[1] === 0xBB && buffer[2] === 0xBF) {
    return 'utf8';
  }
  if (buffer.length >= 2 && buffer[0] === 0xFE && buffer[1] === 0xFF) {
    return 'utf16be';
  }
  if (buffer.length >= 2 && buffer[0] === 0xFF && buffer[1] === 0xFE) {
    return 'utf16le';
  }
  
  // No BOM detected, use fallback
  return fallback;
}

/**
 * Converts buffer to UTF‑8 string using detected encoding.
 * Strips BOM if present.
 * 
 * @param buffer - Input buffer
 * @param encoding - Source encoding ('utf8', 'utf16le', 'utf16be')
 * @returns UTF‑8 string without BOM
 */
export function convertToUtf8(buffer: Buffer, encoding: string = 'utf8'): string {
  if (!Buffer.isBuffer(buffer)) {
    throw new ValidationError('Input must be a Buffer');
  }
  if (typeof encoding !== 'string') {
    throw new ConfigurationError('encoding must be a supported encoding name');
  }
  const normalized = encoding.toLowerCase().replace(/[-_]/g, '');
  const sourceEncoding = normalized === 'utf16be' ? 'utf16be'
    : normalized === 'utf16le' || normalized === 'ucs2' ? 'utf16le'
      : normalized === 'utf8' ? 'utf8' : encoding.toLowerCase();
  if (sourceEncoding !== 'utf16be' && !Buffer.isEncoding(sourceEncoding)) {
    throw new ConfigurationError(`Unsupported encoding: ${encoding}`);
  }
  
  let offset = 0;
  
  // Skip BOM
  if (sourceEncoding === 'utf8' && buffer.length >= 3 && buffer[0] === 0xEF && buffer[1] === 0xBB && buffer[2] === 0xBF) {
    offset = 3;
  } else if (sourceEncoding === 'utf16be' && buffer.length >= 2 && buffer[0] === 0xFE && buffer[1] === 0xFF) {
    offset = 2;
  } else if (sourceEncoding === 'utf16le' && buffer.length >= 2 && buffer[0] === 0xFF && buffer[1] === 0xFE) {
    offset = 2;
  }
  
  const slice = buffer.subarray(offset);
  if ((sourceEncoding === 'utf16le' || sourceEncoding === 'utf16be') && slice.length % 2 !== 0) {
    throw new ValidationError('UTF-16 input must contain complete two-byte code units');
  }
  if (sourceEncoding === 'utf16be') {
    return Buffer.from(slice).swap16().toString('utf16le');
  }
  return slice.toString(sourceEncoding as BufferEncoding);
}

/**
 * Auto‑detects encoding and converts buffer to UTF‑8 string.
 * 
 * @param buffer - Input buffer
 * @param options - Options
 * @param options.fallback - Fallback encoding (default: 'utf8')
 * @returns Detected encoding and converted text
 */
export function autoDetectAndConvert(
  buffer: Buffer, 
  options: AutoDetectAndConvertOptions = {}
): { encoding: string; text: string } {
  const encoding = detectEncoding(buffer, options);
  const text = convertToUtf8(buffer, encoding);
  return { encoding, text };
}

/**
 * Creates a wrapper around csvToJson that accepts Buffer or string with encoding detection.
 * 
 * @param input - CSV as Buffer or string
 * @param parseOptions - Options for csvToJson
 * @param parseOptions.encoding - Explicit encoding (default: 'auto')
 * @param parseOptions.fallbackEncoding - Fallback if auto detection fails (default: 'utf8')
 * @returns Promise with parsed JSON data
 */
export async function csvToJsonWithEncoding(
  input: Buffer | string,
  parseOptions: CsvToJsonWithEncodingOptions = {}
): Promise<any[]> {
  if (!parseOptions || typeof parseOptions !== 'object' || Array.isArray(parseOptions)) {
    throw new ConfigurationError('Options must be an object');
  }
  const { encoding = 'auto', fallbackEncoding = 'utf8', ...restOptions } = parseOptions;
  if (typeof encoding !== 'string' || typeof fallbackEncoding !== 'string') {
    throw new ConfigurationError('encoding and fallbackEncoding must be strings');
  }
  if ((restOptions as CsvToJsonOptions).fastPathMode === 'stream') {
    throw new ConfigurationError('csvToJsonWithEncoding returns an array; use csvToJsonIterator for stream mode');
  }
  // Validate names even for already-decoded strings rather than ignoring typos.
  convertToUtf8(Buffer.alloc(0), encoding === 'auto' ? fallbackEncoding : encoding);
  
  let text: string;
  if (Buffer.isBuffer(input)) {
    if (encoding === 'auto') {
      const detected = autoDetectAndConvert(input, { fallback: fallbackEncoding });
      text = detected.text;
    } else {
      text = convertToUtf8(input, encoding);
    }
  } else if (typeof input === 'string') {
    text = input;
  } else {
    throw new ValidationError('Input must be a Buffer or string');
  }
  
  return csvToJson(text, restOptions) as any[];
}

/**
 * Async version of csvToJsonWithEncoding
 */
export async function csvToJsonWithEncodingAsync(
  input: Buffer | string,
  parseOptions: CsvToJsonWithEncodingOptions = {}
): Promise<any[]> {
  return csvToJsonWithEncoding(input, parseOptions);
}

export default {
  detectEncoding,
  convertToUtf8,
  autoDetectAndConvert,
  csvToJsonWithEncoding,
  csvToJsonWithEncodingAsync
};
