import type { JsonToCsvOptions, CsvToJsonOptions } from './index';
import type { WorkerPool } from './dist/types/src/browser/workers/worker-pool';
export type { JsonToCsvOptions, CsvToJsonOptions } from './index';
export type { WorkerPool } from './dist/types/src/browser/workers/worker-pool';

export interface ErrorDetails {
  [key: string]: any;
  hint?: string;
  docs?: string;
  context?: any;
}

export interface WorkerPoolOptions {
  /** URL of the published csv-parser.worker.js asset, resolved by the consumer's bundler or copied to its public directory. */
  workerScript?: string | URL;
  /** Initial worker count (default: 4) */
  workerCount?: number;
  /** Maximum queued tasks (default: 100) */
  maxQueueSize?: number;
  /** Automatically scale the pool (default: true) */
  autoScale?: boolean;
  /** Worker idle timeout in milliseconds (default: 60000) */
  idleTimeout?: number;
  /** Worker startup deadline in milliseconds (default: 10000) */
  startupTimeout?: number;
  /** Task deadline in milliseconds, including time queued (default: 30000) */
  taskTimeout?: number;
  /** Maximum workers, including automatic scaling (default: max(workerCount, 8)) */
  maxWorkers?: number;
  /** Maximum cached results per worker (default: 50); 0 disables caching. */
  cacheMaxEntries?: number;
  /** Maximum accounted UTF-16 cache bytes per worker (default: 16777216); 0 disables caching. */
  cacheMaxBytes?: number;
  /** Cached-result lifetime in milliseconds (default: 300000) */
  cacheTtl?: number;
}

export interface WorkerProgress {
  processed: number;
  total: number;
  /** Percentage from 0 to 100. */
  percentage: number;
  /** Records processed per second. */
  speed: number;
}

export class JTCSVError extends Error {
  code: string;
  details: ErrorDetails;
  hint?: string;
  docs?: string;
  context?: any;
  constructor(message: string, code?: string, details?: ErrorDetails);
}

export class ValidationError extends JTCSVError {
  constructor(message: string, details?: ErrorDetails);
}

export class SecurityError extends JTCSVError {
  constructor(message: string, details?: ErrorDetails);
}

export class FileSystemError extends JTCSVError {
  constructor(message: string, originalError?: Error, details?: ErrorDetails);
}

export class ParsingError extends JTCSVError {
  lineNumber?: number;
  constructor(message: string, lineNumber?: number, details?: ErrorDetails);
}

export class LimitError extends JTCSVError {
  limit: any;
  actual: any;
  constructor(message: string, limit: any, actual: any, details?: ErrorDetails);
}

export class ConfigurationError extends JTCSVError {
  constructor(message: string, details?: ErrorDetails);
}

export const ERROR_CODES: {
  JTCSV_ERROR: string;
  VALIDATION_ERROR: string;
  SECURITY_ERROR: string;
  FILE_SYSTEM_ERROR: string;
  PARSING_ERROR: string;
  LIMIT_ERROR: string;
  CONFIGURATION_ERROR: string;
  INVALID_INPUT: string;
  SECURITY_VIOLATION: string;
  FILE_NOT_FOUND: string;
  PARSE_FAILED: string;
  SIZE_LIMIT: string;
  INVALID_CONFIG: string;
  UNKNOWN_ERROR: string;
};

export function jsonToCsv(data: any[], options?: JsonToCsvOptions): string;
export function jsonToCsvAsync(data: any[], options?: JsonToCsvOptions): Promise<string>;
export function preprocessData<T extends Record<string, any>>(data: T[]): Record<string, any>[];
export function deepUnwrap(value: any, depth?: number, maxDepth?: number): any;

export function csvToJson(csv: string, options?: CsvToJsonOptions): any[];
export function csvToJsonAsync(csv: string, options?: CsvToJsonOptions): Promise<any[]>;
export function csvToJsonIterator(
  csv: string | File | Blob,
  options?: CsvToJsonOptions
): AsyncGenerator<any>;

export function parseCsvFile(file: File, options?: CsvToJsonOptions): Promise<any[]>;
export function parseCsvFileAsync(file: File, options?: CsvToJsonOptions): Promise<any[]>;
export function parseCsvFileStream(file: File, options?: CsvToJsonOptions): AsyncIterator<any>;

export function jsonToCsvStream(
  input: any[] | Iterable<any> | AsyncIterable<any> | ReadableStream,
  options?: JsonToCsvOptions
): ReadableStream<string>;
export function jsonToNdjsonStream(
  input: any[] | Iterable<any> | AsyncIterable<any> | ReadableStream,
  options?: any
): ReadableStream<string>;
export function csvToJsonStream(
  input: string | File | Blob | ReadableStream,
  options?: CsvToJsonOptions
): ReadableStream<any>;

export function autoDetectDelimiter(csv: string, candidates?: string[]): string;
export function autoDetectDelimiterAsync(csv: string): Promise<string>;

export function downloadAsCsv(
  data: any[],
  filename?: string,
  options?: JsonToCsvOptions
): void;
export function downloadAsCsvAsync(
  data: any[],
  filename?: string,
  options?: JsonToCsvOptions
): Promise<void>;

export function createWorkerPool(options?: WorkerPoolOptions): WorkerPool;
/** Parse with a per-call worker pool; onProgress is synchronous and receives the full progress envelope. */
export function parseCSVWithWorker(
  csvInput: string | File | ArrayBuffer | ArrayBufferView,
  options?: CsvToJsonOptions & WorkerPoolOptions,
  onProgress?: (progress: WorkerProgress) => void
): Promise<any[]>;
export function createWorkerPoolLazy(options?: WorkerPoolOptions): Promise<WorkerPool>;
/** Lazy helper; onProgress receives only the percentage, unlike parseCSVWithWorker. */
export function parseCSVWithWorkerLazy(
  csvInput: string | File | ArrayBuffer | ArrayBufferView,
  options?: CsvToJsonOptions & WorkerPoolOptions,
  onProgress?: (progress: number) => void
): Promise<any[]>;

declare const jtcsv: {
  jsonToCsv: typeof jsonToCsv;
  preprocessData: typeof preprocessData;
  downloadAsCsv: typeof downloadAsCsv;
  deepUnwrap: typeof deepUnwrap;
  csvToJson: typeof csvToJson;
  csvToJsonIterator: typeof csvToJsonIterator;
  parseCsvFile: typeof parseCsvFile;
  parseCsvFileStream: typeof parseCsvFileStream;
  jsonToCsvStream: typeof jsonToCsvStream;
  jsonToNdjsonStream: typeof jsonToNdjsonStream;
  csvToJsonStream: typeof csvToJsonStream;
  autoDetectDelimiter: typeof autoDetectDelimiter;
  createWorkerPool: typeof createWorkerPool;
  parseCSVWithWorker: typeof parseCSVWithWorker;
  createWorkerPoolLazy: typeof createWorkerPoolLazy;
  parseCSVWithWorkerLazy: typeof parseCSVWithWorkerLazy;
  jsonToCsvAsync: typeof jsonToCsvAsync;
  csvToJsonAsync: typeof csvToJsonAsync;
  parseCsvFileAsync: typeof parseCsvFileAsync;
  autoDetectDelimiterAsync: typeof autoDetectDelimiterAsync;
  downloadAsCsvAsync: typeof downloadAsCsvAsync;
  parse: typeof csvToJson;
  unparse: typeof jsonToCsv;
  parseAsync: typeof csvToJsonAsync;
  unparseAsync: typeof jsonToCsvAsync;
  ValidationError: typeof ValidationError;
  SecurityError: typeof SecurityError;
  FileSystemError: typeof FileSystemError;
  ParsingError: typeof ParsingError;
  LimitError: typeof LimitError;
  ConfigurationError: typeof ConfigurationError;
  ERROR_CODES: typeof ERROR_CODES;
  version: string;
};

export default jtcsv;
