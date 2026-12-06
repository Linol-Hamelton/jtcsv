import { Readable, Writable, Transform } from 'stream';
export { inspectCsv } from './dist/types/src/import/inspect-csv';
export { inspectCsvStream } from './dist/types/src/import/inspect-csv-stream';
export type { CsvImportChunk, CsvImportSource, CsvImportProgress, CsvImportStreamOptions } from './dist/types/src/import/inspect-csv-stream';
export type { CsvImportOptions, CsvImportReport, CsvImportIssue, CsvImportIssueCode, CsvImportPreviewRow } from './dist/types/src/import/inspect-csv';
import type { DelimiterCache } from './dist/types/src/core/delimiter-cache';
import type { TransformHooks } from './dist/types/src/core/transform-hooks';
export type { AnyObject, AnyArray, WorkerTask, WorkerResult, WorkerPoolStats } from './dist/types/src/types/index';

  // JSON to CSV interfaces
  export interface JsonToCsvOptions {
    /** CSV delimiter (default: ',') */
    delimiter?: string;
    /** Include headers row (default: true) */
    includeHeaders?: boolean;
    /** Rename column headers { oldKey: newKey } */
    renameMap?: Record<string, string>;
    /** Template for guaranteed column order */
    template?: Record<string, any>;
    /** Maximum number of records to process (optional, no limit by default) */
    maxRecords?: number;
  /** Prevent CSV injection attacks by escaping formulas (default: true) */
  preventCsvInjection?: boolean;
  /** Ensure RFC 4180 compliance (proper quoting, line endings) (default: true) */
  rfc4180Compliant?: boolean;
  /** Normalize excessive quotes before CSV export (default: false in Node.js, true in the browser) */
  normalizeQuotes?: boolean;
  /** JSON schema for data validation and formatting */
  schema?: Record<string, any>;
    /** Flatten nested objects into dot notation keys (default: false) */
    flatten?: boolean;
    /** Separator for flattened keys (default: '.') */
    flattenSeparator?: string;
    /** Maximum flattening depth (default: 3 for batch conversion, 5 for Node.js streams) */
    flattenMaxDepth?: number;
    /** How to handle arrays (default: 'stringify') */
    arrayHandling?: 'stringify' | 'join' | 'expand';
    /** Warn when record count exceeds this threshold (default: 1000000) */
    memoryWarningThreshold?: number;
    /** Safety limit for in-memory conversion (default: 5000000). Set to Infinity to disable. */
    memoryLimit?: number;
  }

  export interface SaveAsCsvOptions extends JsonToCsvOptions {
    /** Validate file path security (default: true) */
    validatePath?: boolean;
  }

  // CSV to JSON interfaces
  export interface CsvToJsonOptions {
    /** CSV delimiter (default: auto-detected) */
    delimiter?: string;
    /** Auto-detect delimiter if not specified (default: true) */
    autoDetect?: boolean;
    /** Candidate delimiters for auto-detection (default: [';', ',', '\t', '|']) */
    candidates?: string[];
    /** Whether CSV has headers row (default: true) */
    hasHeaders?: boolean;
    /** Map for renaming column headers { oldKey: newKey } */
    renameMap?: Record<string, string>;
    /** Trim whitespace from values (default: true) */
    trim?: boolean;
    /** Parse numeric values (default: false) */
    parseNumbers?: boolean;
    /** Parse boolean values (default: false) */
    parseBooleans?: boolean;
    /** Maximum number of rows to process (optional, no limit by default) */
    maxRows?: number;
    /** Enable fast-path parsing (default: true) */
    useFastPath?: boolean;
    /** Fast-path output mode (default: 'objects') */
    fastPathMode?: 'objects' | 'compact' | 'stream';
    /** JSON schema for validation and formatting */
    schema?: Record<string, any>;
    /** Custom transform function for each row */
    transform?: (row: Record<string, any>) => Record<string, any>;
    /** Use delimiter cache for auto-detection (default: true) */
    useCache?: boolean;
    /** Custom delimiter cache instance */
    cache?: DelimiterCache;
    /** Hooks for custom processing */
    hooks?: {
      beforeConvert?: (csv: string, options: CsvToJsonOptions) => string;
      perRow?: (row: Record<string, any>, index: number, context?: { options: CsvToJsonOptions }) => Record<string, any>;
      afterConvert?: (result: any[], options: CsvToJsonOptions) => any[];
      transformHooks?: TransformHooks;
      onError?: (error: Error, csv: string, options: CsvToJsonOptions) => void;
    };
    /** Prevent CSV injection attacks by escaping formulas (default: true) */
    preventCsvInjection?: boolean;
    /** Treat backslashes as ordinary data; false enables legacy backslash escapes (default: true) */
    rfc4180Compliant?: boolean;
    /** Warn about extra fields not in headers (default: false) */
    warnExtraFields?: boolean;
    /** Reject duplicate effective headers and rows with mismatched field counts (default: false) */
    strict?: boolean;
    /** Error recovery strategy for row-level errors (default: 'throw') */
    onError?: 'skip' | 'warn' | 'throw';
    /** Custom error handler for row-level errors */
    errorHandler?: (error: Error, line: string, lineNumber: number) => void;
    /** Attempt to repair shifted rows with trailing empty fields (default: false) */
    repairRowShifts?: boolean;
    /** Normalize excessive quotes in parsed fields (default: false) */
    normalizeQuotes?: boolean;
    /** Warn when row count exceeds this threshold (default: 1000000) */
    memoryWarningThreshold?: number;
    /** Safety limit for in-memory conversion (default: 5000000). Set to Infinity to disable. */
    memoryLimit?: number;
  }

  export interface AsyncJsonToCsvOptions extends JsonToCsvOptions {
    /** Opt in to worker threads for sufficiently large inputs (default: false) */
    useWorkers?: boolean;
    /** Worker count; 0 selects available parallelism minus one, minimum 1 (default: 0) */
    workerCount?: number;
    /** Target rows per worker chunk; requires a supported worker route, otherwise throws ConfigurationError. */
    chunkSize?: number;
    /** Completed input rows, total rows, and percentage (0-100). Fallback emits only terminal progress; callbacks are awaited. */
    onProgress?: (progress: { processed: number; total: number; percentage: number }) => void | Promise<void>;
  }

  export interface AsyncCsvToJsonOptions extends CsvToJsonOptions {
    /** Opt in to worker threads for sufficiently large inputs (default: false) */
    useWorkers?: boolean;
    /** Worker count; 0 selects available parallelism minus one, minimum 1 (default: 0) */
    workerCount?: number;
    /** Target UTF-8 bytes per worker chunk, rounded forward to record boundaries; unsupported fallback routes throw ConfigurationError. */
    chunkSize?: number;
    /** Completed original UTF-8 bytes (including headers), total bytes, and percentage (0-100). Fallback emits only terminal progress. */
    onProgress?: (progress: { processed: number; total: number; percentage: number }) => void | Promise<void>;
  }

  export type PreprocessOptions = Pick<JsonToCsvOptions,
    'flatten' | 'flattenSeparator' | 'flattenMaxDepth' | 'arrayHandling'>;

  export type DeepUnwrapOptions = {
    /** Maximum recursion depth (default: 10) */
    maxDepth?: number;
    /** Preserve arrays instead of converting them to JSON strings (default: false) */
    preserveArrays?: boolean;
  };

  // JSON save interfaces
  export interface SaveAsJsonOptions {
    /** Format JSON with indentation (default: false) */
    prettyPrint?: boolean;
    /** Maximum file size in bytes (default: 10MB = 10485760) */
    maxSize?: number;
  }

  // Streaming interfaces
  export interface JsonToCsvStreamOptions extends JsonToCsvOptions {
    /** Custom transform function for each row */
    transform?: (row: Record<string, any>) => Record<string, any>;
    /** JSON schema for validation and formatting */
    schema?: Record<string, any>;
    /** Add UTF-8 BOM for Excel compatibility (default: false) */
    addBOM?: boolean;
  }

  export interface CsvToJsonStreamOptions extends CsvToJsonOptions {
    /** Custom transform function for each row */
    transform?: (row: Record<string, any>) => Record<string, any>;
    /** JSON schema for validation and formatting */
    schema?: Record<string, any>;
  }

  // NDJSON interfaces
  export interface NdjsonOptions {
    /** Buffer size for streaming (default: 64KB) */
    bufferSize?: number;
    /** Maximum line length (default: 10MB) */
    maxLineLength?: number;
    /** Error handler callback */
    onError?: (error: Error, line: string, lineNumber: number) => void;
    /** JSON stringify replacer function */
    replacer?: (key: string, value: any) => any;
    /** JSON stringify space (indentation) */
    space?: number | string;
    /** Filter function for rows */
    filter?: (obj: Record<string, any>, index: number) => boolean;
    /** Transform function for rows */
    transform?: (obj: Record<string, any>, index: number) => any;
  }

  export interface NdjsonStreamReader {
    read(): Promise<ReadableStreamReadResult<Uint8Array>>;
    releaseLock?(): void;
  }

  export interface NdjsonToCsvStreamOptions {
    /** Delimiter for CSV output (default: ',') */
    delimiter?: string;
    /** Include headers row (default: true) */
    includeHeaders?: boolean;
  }

  export interface CsvToNdjsonStreamOptions {
    /** Delimiter for CSV input (default: ',') */
    delimiter?: string;
    /** Whether CSV has headers (default: true) */
    hasHeaders?: boolean;
  }

  export interface NdjsonStats {
    /** Total lines in NDJSON */
    totalLines: number;
    /** Valid JSON lines */
    validLines: number;
    /** Lines with JSON parsing errors */
    errorLines: number;
    /** Total bytes */
    totalBytes: number;
    /** Success rate percentage */
    successRate: number;
    /** Array of parsing errors */
    errors: Array<{
      line: number;
      error: string;
      content: string;
    }>;
  }

  // TSV interfaces
  export interface TsvOptions extends JsonToCsvOptions, CsvToJsonOptions {
    /** Always use tab as delimiter for TSV */
    delimiter?: '\t';
    /** Disable auto-detection for TSV */
    autoDetect?: false;
  }

  export interface ValidateTsvOptions {
    /** Require consistent column count (default: true) */
    requireConsistentColumns?: boolean;
    /** Disallow empty fields (default: false) */
    disallowEmptyFields?: boolean;
  }

  export interface TsvValidationResult {
    /** Whether TSV is valid */
    valid: boolean;
    /** Error message if invalid */
    error?: string;
    /** Validation statistics; absent when input is empty or contains no data. */
    stats?: {
      /** Total lines */
      totalLines: number;
      /** Total columns in first line */
      totalColumns: number;
      /** Minimum columns across all lines */
      minColumns: number;
      /** Maximum columns across all lines */
      maxColumns: number;
      /** Whether all lines have same column count */
      consistentColumns: boolean;
    };
    /** Array of validation errors */
    errors?: Array<{
      line?: number;
      error: string;
      details?: any;
      fields?: number[];
    }>;
    /** Details returned by an early input-validation failure. */
    details?: { inputType: string } | { lineCount: number };
  }

  // Error classes
  export type ErrorContextValue = Record<string, any> | string | null;

  export interface ErrorMeta {
    hint?: string;
    docs?: string;
    context?: ErrorContextValue;
    originalError?: Error;
  }

  export class JtcsvError extends Error {
    code: string;
    hint?: string;
    docs?: string;
    context?: ErrorContextValue;
    originalError?: Error;
    constructor(message: string, code?: string, meta?: ErrorMeta);
  }

  export class ValidationError extends JtcsvError {
    constructor(message: string, meta?: ErrorMeta);
  }

  export class SecurityError extends JtcsvError {
    constructor(message: string, meta?: ErrorMeta);
  }

  export class FileSystemError extends JtcsvError {
    originalError?: Error;
    constructor(message: string, originalError?: Error | null, meta?: ErrorMeta);
  }

  export class ParsingError extends JtcsvError {
    lineNumber?: number;
    column?: number;
    context?: ErrorContextValue;
    expected?: string | null;
    actual?: string | null;
    originalMessage?: string;
    constructor(
      message: string,
      lineNumber?: number | null,
      column?: number | null,
      context?: string | null,
      expected?: string | null,
      actual?: string | null,
      meta?: ErrorMeta
    );
  }

  export class LimitError extends JtcsvError {
    limit: any;
    actual: any;
    constructor(message: string, limit: any, actual: any, meta?: ErrorMeta);
  }

  export class ConfigurationError extends JtcsvError {
    constructor(message: string, meta?: ErrorMeta);
  }

  export type JtcsvErrorType = JtcsvError;
  export type ValidationErrorType = ValidationError;
  export type SecurityErrorType = SecurityError;
  export type FileSystemErrorType = FileSystemError;
  export type ParsingErrorType = ParsingError;
  export type LimitErrorType = LimitError;
  export type ConfigurationErrorType = ConfigurationError;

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
    STREAM_CREATION_ERROR: string;
    STREAM_PROCESSING_ERROR: string;
  };

  export type ErrorCode = typeof ERROR_CODES[keyof typeof ERROR_CODES];

  // Utility functions
  export function createDetailedErrorMessage(
    baseMessage: string,
    details?: {
      lineNumber?: number;
      column?: number;
      context?: string;
      expected?: string;
      actual?: string;
      suggestion?: string;
      codeSnippet?: string;
      hint?: string;
      docs?: string;
    }
  ): string;

  export class ErrorContext {
    lineNumber(line: number): this;
    column(col: number): this;
    context(ctx: string): this;
    expected(exp: string): this;
    actual(act: string): this;
    suggestion(sugg: string): this;
    codeSnippet(snippet: string): this;
    hint(text: string): this;
    docs(link: string): this;
    buildMessage(baseMessage: string): string;
    throwParsingError(baseMessage: string): never;
    throwValidationError(baseMessage: string): never;
  }

  export function createErrorMessage(type: string, details: string): string;
  export function handleError(error: Error, context?: Record<string, any>): void;
  export function safeExecute<T>(
    fn: () => Promise<T>,
    errorType: string,
    context?: Record<string, any>
  ): Promise<T>;
  export function safeExecute<T>(
    fn: () => T,
    errorType: string,
    context?: Record<string, any>
  ): T;
  export function safeExecuteSync<T>(
    fn: () => T,
    errorType: string,
    context?: Record<string, any>
  ): T;
  export function safeExecuteAsync<T>(
    fn: () => Promise<T>,
    errorType: string,
    context?: Record<string, any>
  ): Promise<T>;

  /**
   * Convert JSON array to CSV string
   * @param data Array of objects to convert
   * @param options Conversion options
   * @returns CSV string
   * @throws {ValidationError} If data is not an array
   * @throws {LimitError} If record limit exceeded
   * @throws {ConfigurationError} If options are invalid
   */
  export function jsonToCsv<T extends Record<string, any>>(
    data: T[], 
    options?: JsonToCsvOptions
  ): string;

  /** Convert JSON to CSV asynchronously, with optional worker threads. */
  export function jsonToCsvAsync<T extends Record<string, any>>(
    data: T[],
    options?: AsyncJsonToCsvOptions
  ): Promise<string>;

  /**
   * Preprocess data by unwrapping nested objects and arrays
   * @param data Input data array
   * @returns Processed data with flattened structure
   */
  export function preprocessData<T extends Record<string, any>>(
    data: T[],
    options?: PreprocessOptions
  ): Record<string, any>[];

  /**
   * Save JSON data as CSV file with security validation
   * @param data Array of objects to convert
   * @param filePath Output file path (must end with .csv)
   * @param options Conversion and security options
   * @returns Promise that resolves when file is saved
   * @throws {ValidationError} If file path is invalid
   * @throws {SecurityError} If directory traversal detected
   * @throws {FileSystemError} If file system operation fails
   */
  export function saveAsCsv<T extends Record<string, any>>(
    data: T[], 
    filePath: string, 
    options?: SaveAsCsvOptions
  ): Promise<void>;

  /** Alias of saveAsCsv. */
  export function saveAsCsvAsync<T extends Record<string, any>>(
    data: T[],
    filePath: string,
    options?: SaveAsCsvOptions
  ): Promise<void>;

  /**
   * Deeply unwrap values (internal utility)
   * @param value Value to unwrap
   * @param depth Current depth
   * @param maxDepth Maximum depth (default: 10)
   * @returns Unwrapped value
   */
  export function deepUnwrap(
    value: any, 
    depth?: number, 
    maxDepth?: number
  ): any;

  export function deepUnwrap(value: any, options: DeepUnwrapOptions): any;

  /**
   * Convert CSV string to JSON array
   * @param csv CSV string to convert
   * @param options Conversion options
   * @returns JSON array
   * @throws {ValidationError} If input is not a string
   * @throws {ParsingError} If CSV parsing fails
   * @throws {LimitError} If row limit exceeded
   */
  export function csvToJson(
    csv: string,
    options: CsvToJsonOptions & { fastPathMode: 'stream' }
  ): Generator<Record<string, any> | any[], void, unknown>;

  export function csvToJson(
    csv: string,
    options: CsvToJsonOptions & { fastPathMode: 'compact' }
  ): any[][];

  export function csvToJson(
    csv: string,
    options?: CsvToJsonOptions
  ): Record<string, any>[];

  /** Convert CSV to JSON asynchronously, with optional worker threads. */
  export function csvToJsonAsync(
    csv: string,
    options: AsyncCsvToJsonOptions & { fastPathMode: 'stream'; chunkSize?: never; onProgress?: never }
  ): Promise<Generator<Record<string, any> | any[], void, unknown>>;

  export function csvToJsonAsync(
    csv: string,
    options?: AsyncCsvToJsonOptions & { fastPathMode?: 'objects' | 'compact' }
  ): Promise<any[]>;

  export function csvToJsonAsync(
    csv: string,
    options: AsyncCsvToJsonOptions & { chunkSize?: never; onProgress?: never }
  ): Promise<any[] | Generator<Record<string, any> | any[], void, unknown>>;

  /**
   * Convert CSV string to JSON rows as a synchronous iterator
   * @param csv CSV string to convert
   * @param options Conversion options
   * @returns Generator yielding rows, also usable with for-await-of
   */
  export function csvToJsonIterator(
    csv: string,
    options?: CsvToJsonOptions
  ): Generator<Record<string, any> | any[], void, unknown>;

  /**
   * Read CSV file and convert it to JSON array
   * @param filePath Path to CSV file
   * @param options Conversion options
   * @returns Promise that resolves to JSON array
   * @throws {ValidationError} If file path is invalid
   * @throws {SecurityError} If directory traversal detected
   * @throws {FileSystemError} If file not found or unreadable
   */
  export function readCsvAsJson(
    filePath: string, 
    options?: CsvToJsonOptions & { validatePath?: boolean }
  ): Promise<Record<string, any>[]>;

  /**
   * Read CSV file and convert it to JSON array (normalized naming alias)
   * @param filePath Path to CSV file
   * @param options Conversion options
   * @returns Promise that resolves to JSON array
   */
  export function csvToJsonFile(
    filePath: string,
    options?: CsvToJsonOptions & { validatePath?: boolean }
  ): Promise<Record<string, any>[]>;

  /**
   * Synchronously read CSV file and convert it to JSON array
   * @param filePath Path to CSV file
   * @param options Conversion options
   * @returns JSON array
   * @throws {ValidationError} If file path is invalid
   * @throws {SecurityError} If directory traversal detected
   * @throws {FileSystemError} If file not found or unreadable
   */
  export function readCsvAsJsonSync(
    filePath: string, 
    options?: CsvToJsonOptions & { validatePath?: boolean }
  ): Record<string, any>[];

  /**
   * Synchronously read CSV file and convert it to JSON array (normalized naming alias)
   * @param filePath Path to CSV file
   * @param options Conversion options
   * @returns JSON array
   */
  export function csvToJsonFileSync(
    filePath: string,
    options?: CsvToJsonOptions & { validatePath?: boolean }
  ): Record<string, any>[];

  /**
   * Auto-detect CSV delimiter from content
   * @param csv CSV content string
   * @param candidates Candidate delimiters to test (default: [';', ',', '\t', '|'])
   * @returns Detected delimiter
   */
  export function autoDetectDelimiter(
    csv: string,
    candidates?: string[]
  ): string;

  export function autoDetectDelimiter(
    csv: string,
    options: { candidates?: string[]; useCache?: boolean; cache?: DelimiterCache }
  ): string;

  /**
   * Save data as JSON file with security validation
   * @param data Data to save as JSON
   * @param filePath Output file path (must end with .json)
   * @param options Save options
   * @returns Promise that resolves to the saved absolute path
   * @throws {ValidationError} If file path is invalid or data cannot be stringified
   * @throws {SecurityError} If directory traversal detected
   * @throws {FileSystemError} If file system operation fails
   * @throws {LimitError} If file size exceeds limit
   */
  export function saveAsJson(
    data: any, 
    filePath: string, 
    options?: SaveAsJsonOptions
  ): Promise<string>;

  /** Save JSON asynchronously; worker and progress options are unsupported. */
  export function saveAsJsonAsync(
    data: any,
    filePath: string,
    options?: SaveAsJsonOptions & {
      useWorkers?: false;
      workerCount?: never;
      chunkSize?: never;
      onProgress?: never;
    }
  ): Promise<void>;

  /**
   * Synchronously save data as JSON file with security validation
   * @param data Data to save as JSON
   * @param filePath Output file path (must end with .json)
   * @param options Save options
   * @returns Path to saved file
   * @throws {ValidationError} If file path is invalid or data cannot be stringified
   * @throws {SecurityError} If directory traversal detected
   * @throws {FileSystemError} If file system operation fails
   * @throws {LimitError} If file size exceeds limit
   */
  export function saveAsJsonSync(
    data: any, 
    filePath: string, 
    options?: SaveAsJsonOptions
  ): string;

  /**
   * Validate file path to prevent path traversal attacks (internal)
   * @param filePath File path to validate
   * @param options Relative-path policy (allowRelative defaults to true)
   * @returns true when the CSV path passes validation; invalid paths throw
   * @throws {ValidationError} If path is invalid
   * @throws {SecurityError} If path traversal detected
   */
  export function validateFilePath(filePath: string, options?: { allowRelative?: boolean }): boolean;

  // Streaming JSON to CSV functions

  /**
   * Creates a transform stream that converts JSON objects to CSV rows
   * @param options Configuration options
   * @returns Transform stream
   */
  export function createJsonToCsvStream(
    options?: JsonToCsvStreamOptions
  ): Transform;

  /**
   * Converts a readable stream of JSON objects to CSV and writes to a writable stream
   * @param inputStream Readable stream of JSON objects
   * @param outputStream Writable stream for CSV output
   * @param options Configuration options
   * @returns Promise that resolves when streaming is complete
   */
  export function streamJsonToCsv(
    inputStream: Readable,
    outputStream: Writable,
    options?: JsonToCsvStreamOptions
  ): Promise<void>;

  export function streamJsonToCsv(
    data: Record<string, any>[] | Record<string, any>,
    options?: JsonToCsvStreamOptions
  ): Promise<string>;

  export function streamJsonToCsvAsync(
    data: Record<string, any>[] | Record<string, any>,
    options?: JsonToCsvStreamOptions & {
      useWorkers?: false;
      workerCount?: never;
      chunkSize?: never;
      /** One terminal progress event after success, measured in input rows. */
      onProgress?: AsyncJsonToCsvOptions['onProgress'];
    }
  ): Promise<string>;

  /**
   * Converts JSON to CSV and saves it to a file using streaming
   * @param inputStream Readable stream of JSON objects
   * @param filePath Path to save the CSV file
   * @param options Configuration options
   * @returns Promise that resolves when file is saved
   */
  export function saveJsonStreamAsCsv(
    inputStream: Readable,
    filePath: string,
    options?: JsonToCsvStreamOptions & { validatePath?: boolean }
  ): Promise<void>;

  /**
   * Creates a readable stream from an array of JSON objects
   * @param data Array of JSON objects
   * @returns Readable stream
   */
  export function createJsonReadableStream(
    data: Record<string, any>[]
  ): Readable;

  /**
   * Creates a writable stream that collects CSV data
   * @returns Writable stream that collects data
   */
  export function createCsvCollectorStream(): Writable;

  // Streaming CSV to JSON functions

  /**
   * Creates a transform stream that converts CSV chunks to JSON objects
   * @param options Configuration options
   * @returns Transform stream
   */
  export function createCsvToJsonStream(
    options?: CsvToJsonStreamOptions
  ): Transform;

  /**
   * Creates a transform stream that converts CSV chunks to JSON objects (normalized naming alias)
   * @param options Configuration options
   * @returns Transform stream
   */
  export function csvToJsonStream(
    options?: CsvToJsonStreamOptions
  ): Transform;

  /**
   * Converts a readable stream of CSV text to JSON objects
   * @param inputStream Readable stream of CSV text
   * @param outputStream Writable stream for JSON objects
   * @param options Configuration options
   * @returns Promise that resolves when streaming is complete
   */
  export function streamCsvToJson(
    inputStream: Readable,
    outputStream: Writable,
    options?: CsvToJsonStreamOptions
  ): Promise<void>;

  export function streamCsvToJson(
    csv: string,
    options?: CsvToJsonStreamOptions
  ): Promise<any[]>;

  export function streamCsvToJsonAsync(
    csv: string,
    options?: CsvToJsonStreamOptions & {
      useWorkers?: false;
      workerCount?: never;
      chunkSize?: never;
      /** One terminal progress event after success, measured in original UTF-8 bytes. */
      onProgress?: AsyncCsvToJsonOptions['onProgress'];
    }
  ): Promise<any[]>;

  /**
   * Reads CSV file and converts it to JSON using streaming
   * @param filePath Path to CSV file
   * @param options Configuration options
   * @returns Readable stream of JSON objects
   */
  export function createCsvFileToJsonStream(
    filePath: string,
    options?: CsvToJsonStreamOptions & { validatePath?: boolean }
  ): Promise<Readable>;

  /**
   * Reads CSV file and converts it to JSON using streaming (normalized naming alias)
   * @param filePath Path to CSV file
   * @param options Configuration options
   * @returns Readable stream of JSON objects
   */
  export function csvFileToJsonStream(
    filePath: string,
    options?: CsvToJsonStreamOptions & { validatePath?: boolean }
  ): Promise<Readable>;

  /**
   * Creates a writable stream that collects JSON objects into an array
   * @returns Writable stream that collects data
   */
  export function createJsonCollectorStream(): Writable;

  // NDJSON format support

  /**
   * Convert JSON array to NDJSON string
   * @param data Array of objects to convert
   * @param options NDJSON options
   * @returns NDJSON string
   */
  export function jsonToNdjson<T extends Record<string, any>>(
    data: T[],
    options?: NdjsonOptions
  ): string;

  /**
   * Convert NDJSON string to JSON array
   * @param ndjsonString NDJSON string
   * @param options NDJSON options
   * @returns JSON array
   */
  export function ndjsonToJson(
    ndjsonString: string,
    options?: NdjsonOptions
  ): Record<string, any>[];

  /**
   * Parse NDJSON stream as async iterator
   * @param input NDJSON text, a Web byte stream, or a reader with an async read() method
   * @param options NDJSON options
   * @returns Async generator of parsed JSON values, including primitives and null
   */
  export function parseNdjsonStream(
    input: ReadableStream<Uint8Array> | NdjsonStreamReader | string,
    options?: NdjsonOptions
  ): AsyncGenerator<unknown, void, unknown>;

  /**
   * Create TransformStream for converting NDJSON to CSV
   * @param options Conversion options
   * @returns TransformStream
   */
  export function createNdjsonToCsvStream(
    options?: NdjsonToCsvStreamOptions
  ): TransformStream<string, string>;

  /**
   * Create TransformStream for converting CSV to NDJSON
   * @param options Conversion options
   * @returns TransformStream
   */
  export function createCsvToNdjsonStream(
    options?: CsvToNdjsonStreamOptions
  ): TransformStream<string, string>;

  /**
   * Get statistics for NDJSON data
   * @param input NDJSON string or ReadableStream
   * @returns Promise with NDJSON statistics
   */
  export function getNdjsonStats(
    input: string | ReadableStream<Uint8Array>
  ): Promise<NdjsonStats>;

  // TSV format support

  /**
   * Convert JSON array to TSV string
   * @param data Array of objects to convert
   * @param options TSV options
   * @returns TSV string
   */
  export function jsonToTsv<T extends Record<string, any>>(
    data: T[],
    options?: TsvOptions
  ): string;

  /**
   * Convert TSV string to JSON array
   * @param tsvString TSV string
   * @param options TSV options
   * @returns JSON array
   */
  export function tsvToJson(
    tsvString: string,
    options?: TsvOptions
  ): Record<string, any>[];

  /**
   * Check if string is likely TSV format
   * @param sample Sample data string
   * @returns True if likely TSV format
   */
  export function isTsv(sample: string): boolean;

  /**
   * Validate TSV string structure
   * @param tsvString TSV string to validate
   * @param options Validation options
   * @returns Validation result
   */
  export function validateTsv(
    tsvString: string,
    options?: ValidateTsvOptions
  ): TsvValidationResult;

  /**
   * Read TSV file and convert to JSON array
   * @param filePath Path to TSV file
   * @param options TSV options
   * @returns Promise with JSON array
   */
  export function readTsvAsJson(
    filePath: string,
    options?: TsvOptions
  ): Promise<Record<string, any>[]>;

  /**
   * Synchronously read TSV file and convert to JSON array
   * @param filePath Path to TSV file
   * @param options TSV options
   * @returns JSON array
   */
  export function readTsvAsJsonSync(
    filePath: string,
    options?: TsvOptions
  ): Record<string, any>[];

  /**
   * Save JSON data as TSV file
   * @param data Array of objects to save
   * @param filePath Output file path
   * @param options TSV options
   * @returns Promise that resolves to the saved absolute path
   */
  export function saveAsTsv<T extends Record<string, any>>(
    data: T[],
    filePath: string,
    options?: TsvOptions
  ): Promise<string>;

  /**
   * Synchronously save JSON data as TSV file
   * @param data Array of objects to save
   * @param filePath Output file path
   * @param options TSV options
   */
  export function saveAsTsvSync<T extends Record<string, any>>(
    data: T[],
    filePath: string,
    options?: TsvOptions
  ): void;

  /**
   * Create a Node.js Transform for converting JSON to TSV
   * @param options TSV options
   * @returns Node.js Transform stream
   */
  export function createJsonToTsvStream(
    options?: TsvOptions
  ): Transform;

  /**
   * Create a Node.js Transform for converting TSV to JSON
   * @param options TSV options
   * @returns Node.js Transform stream
   */
  export function createTsvToJsonStream(
    options?: TsvOptions
  ): Transform;

  // Schema validation adapters and encoding helpers exported by the root entry point.
  export { createZodValidationHook, createYupValidationHook, createValidatedParser } from './dist/types/src/utils/zod-adapter';
  export { detectEncoding, convertToUtf8, autoDetectAndConvert, csvToJsonWithEncoding } from './dist/types/src/utils/encoding-support';

  // Built-in validators
  export function isEmail(value: string): boolean;
  export function isUrl(value: string): boolean;
  export function isDate(value: string | Date): boolean;
  export const validators: {
    isEmail: typeof isEmail;
    isUrl: typeof isUrl;
    isDate: typeof isDate;
  };

  // Batch helpers (Node.js)
  export function createBatchProcessor<T, R>(
    processor: (batch: T[]) => Promise<R[]> | R[],
    options?: { batchSize?: number; parallelism?: number }
  ): (items: T[]) => AsyncGenerator<R>;

  export const asyncIterUtils: {
    mapConcurrent<T, R>(
      iterator: AsyncIterable<T>,
      mapper: (item: T) => Promise<R> | R,
      concurrency?: number
    ): AsyncGenerator<R>;
    batch<T>(iterator: AsyncIterable<T>, size?: number): AsyncGenerator<T[]>;
  };
