/**
 * TypeScript интерфейсы для проекта jtcsv
 */

// Базовые типы
export type AnyObject = Record<string, any>;
export type AnyArray = any[];

// JSON to CSV интерфейсы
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
  /**
   * Ensure RFC 4180 compliance (default: true).
   *
   * On the way out this picks CRLF line endings. On the way in it selects the
   * tokenizer dialect: the default treats a backslash as ordinary data, the
   * way RFC 4180, Excel, Papa Parse and this library's own browser build do.
   * Set it to false for files written with the MySQL/Postgres convention,
   * where a backslash escapes the character after it.
   */
  rfc4180Compliant?: boolean;
  /** Normalize excessive quotes before CSV export (default: false in Node.js, true in the browser) */
  normalizeQuotes?: boolean;
  /** JSON schema for data validation and formatting */
  schema?: Record<string, any>;
  /** Whether to flatten nested objects into dot notation keys (default: false) */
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

// CSV to JSON интерфейсы
export interface CsvToJsonOptions {
  /** Reject duplicate effective headers and rows with missing or extra fields (default: false). */
  strict?: boolean;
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
  cache?: any; // DelimiterCache type will be imported later
  /** Hooks for custom processing */
  hooks?: {
    beforeConvert?: (csv: string, options: CsvToJsonOptions) => string;
    perRow?: (row: Record<string, any>, index: number, context?: { options: CsvToJsonOptions }) => Record<string, any>;
    afterConvert?: (result: any[], options: CsvToJsonOptions) => any[];
    transformHooks?: import('../core/transform-hooks').TransformHooks;
    onError?: (error: Error, csv: string, options: CsvToJsonOptions) => void;
  };
  /** Prevent CSV injection attacks by escaping formulas (default: true) */
  preventCsvInjection?: boolean;
  /**
   * Ensure RFC 4180 compliance (default: true).
   *
   * On the way out this picks CRLF line endings. On the way in it selects the
   * tokenizer dialect: the default treats a backslash as ordinary data, the
   * way RFC 4180, Excel, Papa Parse and this library's own browser build do.
   * Set it to false for files written with the MySQL/Postgres convention,
   * where a backslash escapes the character after it.
   */
  rfc4180Compliant?: boolean;
  /** Warn about extra fields not in headers (default: false) */
  warnExtraFields?: boolean;
  /** Error recovery strategy for row-level errors (default: 'throw') */
  onError?: 'skip' | 'warn' | 'throw';
  /** Custom error handler for row-level errors */
  errorHandler?: (error: Error, line: string, lineNumber: number) => void;
  /** Warn when row count exceeds this threshold (default: 1000000) */
  memoryWarningThreshold?: number;
  /** Safety limit for in-memory conversion (default: 5000000). Set to Infinity to disable. */
  memoryLimit?: number;
  /** Attempt to repair shifted rows with trailing empty fields (default: false) */
  repairRowShifts?: boolean;
  /** Normalize excessive quotes in parsed fields (default: false) */
  normalizeQuotes?: boolean;
}

// JSON save интерфейсы
export interface SaveAsJsonOptions {
  /** Format JSON with indentation (default: false) */
  prettyPrint?: boolean;
  /** Maximum file size in bytes (default: 10MB = 10485760) */
  maxSize?: number;
}

// Streaming интерфейсы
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

// NDJSON интерфейсы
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

export interface NdjsonToCsvStreamOptions {
  /** Delimiter for CSV output (default: ',') */
  delimiter?: string;
  /** Include headers row (default: true) */
  includeHeaders?: boolean;
  /** Rename column headers { oldKey: newKey } */
  renameMap?: Record<string, string>;
  /** Maximum number of records to process */
  maxRecords?: number;
  /** Prevent CSV injection attacks by escaping formulas (default: true) */
  preventCsvInjection?: boolean;
  /**
   * Ensure RFC 4180 compliance (default: true).
   *
   * On the way out this picks CRLF line endings. On the way in it selects the
   * tokenizer dialect: the default treats a backslash as ordinary data, the
   * way RFC 4180, Excel, Papa Parse and this library's own browser build do.
   * Set it to false for files written with the MySQL/Postgres convention,
   * where a backslash escapes the character after it.
   */
  rfc4180Compliant?: boolean;
  /** JSON schema for validation and formatting */
  schema?: Record<string, any>;
  /** Custom transform function for each row */
  transform?: (row: Record<string, any>) => Record<string, any>;
  /** Add UTF-8 BOM for Excel compatibility (default: true) */
  addBOM?: boolean;
}

// TSV интерфейсы
export interface TsvOptions {
  /** Whether TSV has headers row (default: true) */
  hasHeaders?: boolean;
  /** Trim whitespace from values (default: true) */
  trim?: boolean;
  /** Parse numeric values (default: false) */
  parseNumbers?: boolean;
  /** Parse boolean values (default: false) */
  parseBooleans?: boolean;
  /** Maximum number of rows to process */
  maxRows?: number;
  /** JSON schema for validation and formatting */
  schema?: Record<string, any>;
  /** Custom transform function for each row */
  transform?: (row: Record<string, any>) => Record<string, any>;
}

export interface TsvValidationResult {
  valid: boolean;
  stats?: {
    totalLines: number;
    totalColumns: number;
    minColumns: number;
    maxColumns: number;
    consistentColumns: boolean;
  };
  errors?: Array<{ line?: number; error: string; fields?: number[]; details?: unknown }>;
  /** Error message if invalid */
  error?: string;
  details?: Record<string, unknown>;
}

export interface ValidateTsvOptions {
  requireConsistentColumns?: boolean;
  disallowEmptyFields?: boolean;
}

// Worker интерфейсы для многопоточной обработки
export interface WorkerTask<T = any, R = any> {
  id: string;
  data: T;
  type: string;
  options?: Record<string, any>;
}

export interface WorkerResult<R = any> {
  id: string;
  result: R;
  error?: Error;
  duration: number;
}

export interface WorkerPoolStats {
  totalWorkers: number;
  activeWorkers: number;
  idleWorkers: number;
  totalTasks: number;
  completedTasks: number;
  failedTasks: number;
  averageTaskDuration: number;
  memoryUsage?: NodeJS.MemoryUsage;
}

// Асинхронные интерфейсы
export interface AsyncJsonToCsvOptions extends JsonToCsvOptions {
  /** Opt in to worker threads for sufficiently large inputs (default: false) */
  useWorkers?: boolean;
  /** Worker count; 0 selects available parallelism minus one, minimum 1 (default: 0) */
  workerCount?: number;
  /** Target records per worker task; requires a supported parallel batch conversion. */
  chunkSize?: number;
  /** Completed record count; sequential conversion reports a terminal event only. */
  onProgress?: (progress: { processed: number; total: number; percentage: number }) => void | Promise<void>;
}

export interface AsyncCsvToJsonOptions extends CsvToJsonOptions {
  /** Opt in to worker threads for sufficiently large inputs (default: false) */
  useWorkers?: boolean;
  /** Worker count; 0 selects available parallelism minus one, minimum 1 (default: 0) */
  workerCount?: number;
  /** Target UTF-8 bytes per worker task, rounded to CSV record boundaries; requires a supported parallel conversion. */
  chunkSize?: number;
  /** Completed original UTF-8 input bytes; sequential conversion reports a terminal event only. */
  onProgress?: (progress: { processed: number; total: number; percentage: number }) => void | Promise<void>;
}

// Утилитарные типы
export type PreprocessOptions = {
  flatten?: boolean;
  flattenSeparator?: string;
  flattenMaxDepth?: number;
  arrayHandling?: 'stringify' | 'join' | 'expand';
};

export type DeepUnwrapOptions = {
  maxDepth?: number;
  preserveArrays?: boolean;
};

// Экспорт всех интерфейсов
// Примечание: Типы ошибок экспортируются из errors.ts
