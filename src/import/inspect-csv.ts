export interface CsvImportOptions {
  delimiter?: string;
  trim?: boolean;
  renameMap?: Record<string, string>;
  requiredColumns?: string[];
  /** Number of source data records retained, including invalid records (0..1000). */
  previewRows?: number;
  /** Inspection stops as soon as this many issues are retained (1..1000). */
  maxErrors?: number;
  maxRows?: number;
  /** Maximum decoded field length, in UTF-16 code units. */
  maxFieldLength?: number;
  /** Maximum source record length, excluding its terminator, in UTF-16 code units. */
  maxRecordLength?: number;
  parseNumbers?: boolean;
  parseBooleans?: boolean;
}

export type CsvImportIssueCode =
  | 'EMPTY_INPUT'
  | 'EMPTY_HEADER'
  | 'DUPLICATE_HEADER'
  | 'MISSING_REQUIRED_COLUMN'
  | 'FIELD_COUNT_MISMATCH'
  | 'UNCLOSED_QUOTE'
  | 'INVALID_QUOTE'
  | 'MAX_ROWS_EXCEEDED'
  | 'MAX_FIELD_LENGTH_EXCEEDED'
  | 'MAX_RECORD_LENGTH_EXCEEDED';

export interface CsvImportIssue {
  code: CsvImportIssueCode;
  message: string;
  /** Physical start line of the record, starting at 1. */
  line: number;
  /** Field index, starting at 1, not a character offset. */
  column: number;
  /** Logical data record index, starting at 1; headers use 0. */
  rowIndex: number;
  context: string;
  expected?: number | string;
  actual?: number | string;
}

export interface CsvImportPreviewRow {
  /** Decoded cells before trimming, renaming or coercion, including duplicate columns. */
  raw: string[];
  line: number;
  rowIndex: number;
  valid: boolean;
  /** Present only for valid rows, shared with the corresponding entry in report.data. */
  data?: Record<string, unknown>;
}

export interface CsvImportReport {
  valid: boolean;
  /** Only valid rows among the first previewRows source records, not the full import. */
  data: Record<string, unknown>[];
  errors: CsvImportIssue[];
  preview: CsvImportPreviewRow[];
  meta: {
    delimiter: string;
    headers: string[];
    originalHeaders: string[];
    /** Fully decoded data records only; excludes headers, blank lines and fatal partial records. */
    recordsRead: number;
    validRows: number;
    invalidRows: number;
    previewTruncated: boolean;
    errorsTruncated: boolean;
    complete: boolean;
  };
}

type Settings = Required<CsvImportOptions>;

const OPTION_KEYS = [
  'delimiter', 'trim', 'renameMap', 'requiredColumns', 'previewRows', 'maxErrors',
  'maxRows', 'maxFieldLength', 'maxRecordLength', 'parseNumbers', 'parseBooleans'
] as const;
const OPTION_NAMES = new Set<string>(OPTION_KEYS);

function settingsFor(options: CsvImportOptions): Settings {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CsvImportOptions must be an object');
  }
  for (const key of Reflect.ownKeys(options)) {
    if (typeof key !== 'string' || !OPTION_NAMES.has(key)) {
      throw new TypeError('Unknown CsvImportOptions key');
    }
  }
  const settings: Settings = {
    delimiter: ',', trim: true, renameMap: {}, requiredColumns: [], previewRows: 20,
    maxErrors: 100, maxRows: 100000, maxFieldLength: 1024 * 1024,
    maxRecordLength: 4 * 1024 * 1024, parseNumbers: false, parseBooleans: false
  };
  for (const key of OPTION_KEYS) {
    if (Object.prototype.hasOwnProperty.call(options, key) && options[key] !== undefined) {
      Object.defineProperty(settings, key, { value: options[key], enumerable: true, writable: true });
    }
  }
  if (typeof settings.delimiter !== 'string' || settings.delimiter.length !== 1 ||
      settings.delimiter === '"' || settings.delimiter === '\r' || settings.delimiter === '\n' ||
      settings.delimiter === '\uFEFF' || settings.delimiter === '\0' ||
      (settings.delimiter.charCodeAt(0) >= 0xD800 && settings.delimiter.charCodeAt(0) <= 0xDFFF)) {
    throw new TypeError('delimiter must be one non-quote, non-newline character');
  }
  for (const key of ['trim', 'parseNumbers', 'parseBooleans'] as const) {
    if (typeof settings[key] !== 'boolean') {
      throw new TypeError(`${key} must be a boolean`);
    }
  }
  for (const key of ['previewRows', 'maxErrors', 'maxRows', 'maxFieldLength', 'maxRecordLength'] as const) {
    const min = key === 'previewRows' ? 0 : 1;
    const max = key === 'previewRows' || key === 'maxErrors' ? 1000 : Number.MAX_SAFE_INTEGER;
    if (!Number.isSafeInteger(settings[key]) || settings[key] < min || settings[key] > max) {
      throw new RangeError(`${key} must be an integer between ${min} and ${max}`);
    }
  }
  const required = settings.requiredColumns;
  if (!Array.isArray(required)) {
    throw new TypeError('requiredColumns must be an array');
  }
  const seen = new Set<string>();
  for (const name of required) {
    if (typeof name !== 'string' || name.trim().length === 0 || seen.has(name)) {
      throw new TypeError('requiredColumns must contain unique nonempty strings');
    }
    seen.add(name);
  }
  const renames = settings.renameMap;
  if (renames === null || typeof renames !== 'object' || Array.isArray(renames) ||
      (Object.getPrototypeOf(renames) !== Object.prototype && Object.getPrototypeOf(renames) !== null)) {
    throw new TypeError('renameMap must be a record of strings');
  }
  for (const key of Reflect.ownKeys(renames)) {
    if (typeof key !== 'string' || typeof renames[key] !== 'string') {
      throw new TypeError('renameMap must contain string values and string keys');
    }
  }
  return settings;
}

function isDigit(char: string): boolean {
  return char >= '0' && char <= '9';
}

/** Canonical decimal digits/exponent, used to reject rounding and underflow. */
function decimalIdentity(value: string): string | undefined {
  let index = value[0] === '+' || value[0] === '-' ? 1 : 0;
  const negative = value[0] === '-';
  const integerStart = index;
  while (index < value.length && isDigit(value[index])) {
    index++;
  }
  if (index - integerStart > 1 && value[integerStart] === '0') {
    return undefined;
  }
  let digits = value.slice(integerStart, index);
  let fractional = 0;
  if (value[index] === '.') {
    const fractionStart = ++index;
    while (index < value.length && isDigit(value[index])) {
      index++;
    }
    fractional = index - fractionStart;
    digits += value.slice(fractionStart, index);
  }
  if (digits.length === 0) {
    return undefined;
  }
  let exponent = 0;
  if (value[index] === 'e' || value[index] === 'E') {
    index++;
    const exponentStart = index;
    if (value[index] === '+' || value[index] === '-') {
      index++;
    }
    const digitStart = index;
    while (index < value.length && isDigit(value[index])) {
      index++;
    }
    if (index === digitStart) {
      return undefined;
    }
    exponent = Number(value.slice(exponentStart, index));
    if (!Number.isSafeInteger(exponent)) {
      return undefined;
    }
  }
  if (index !== value.length) {
    return undefined;
  }
  exponent -= fractional;
  let first = 0;
  let last = digits.length;
  while (first < last && digits[first] === '0') {
    first++;
  }
  if (first === last) {
    return negative ? '-0' : '0';
  }
  while (last > first && digits[last - 1] === '0') {
    last--;
    exponent++;
  }
  return `${negative ? '-' : ''}${digits.slice(first, last)}e${exponent}`;
}

function mappedValue(raw: string, options: Settings): unknown {
  const value = options.trim ? raw.trim() : raw;
  if (options.parseBooleans) {
    const lower = value.toLowerCase();
    if (lower === 'true') {
      return true;
    }
    if (lower === 'false') {
      return false;
    }
  }
  if (options.parseNumbers && value.length > 0) {
    const identity = decimalIdentity(value);
    if (identity !== undefined) {
      const number = Number(value);
      if (Number.isFinite(number) && (!Number.isInteger(number) || Number.isSafeInteger(number)) &&
          (Object.is(number, -0) ? '-0' : decimalIdentity(String(number))) === identity) {
        return number;
      }
    }
  }
  return value;
}

/**
 * @internal Text scanner shared by synchronous inspection and input adapters.
 * A stop may await at most 160 context characters or a first nonblank peek:
 * blank-only tails must reach EOF to preserve exact truncation flags.
 */
export function createCsvInspection(options: CsvImportOptions = {}): {
  write(_chunk: string): void;
  end(): CsvImportReport;
  getReport(): CsvImportReport;
  readonly isStopped: boolean;
} {
  const settings = settingsFor(options);
  const report: CsvImportReport = {
    valid: false, data: [], errors: [], preview: [],
    meta: { delimiter: settings.delimiter, headers: [], originalHeaders: [], recordsRead: 0,
      validRows: 0, invalidRows: 0, previewTruncated: false, errorsTruncated: false, complete: true }
  };
  const meta = report.meta;
  const addIssue = (issue: CsvImportIssue): boolean => {
    report.errors.push(issue);
    if (report.errors.length === settings.maxErrors) {
      meta.errorsTruncated = true;
      meta.complete = false;
      return false;
    }
    return true;
  };
  let hasHeader = false;
  let headersValid = true;
  let stopped = false;
  let ended = false;
  let firstCharacter = true;
  let skipLf = false;
  let line = 1;
  let recordLine = 1;
  let recordLength = 0;
  let active = false;
  let raw: string[] = [];
  let fieldLength = 0;
  let fieldParts: string[] = [];
  let fieldBlocks: string[] = [];
  let state: 'start' | 'unquoted' | 'quoted' | 'afterQuote' = 'start';
  let mode: 'scan' | 'maxRows' | 'peek' | 'context' = 'scan';
  let pending = '';
  let context = '';
  let contextDone = false;
  let contextIssue: CsvImportIssue | undefined;

  const takeField = (): string => {
    if (fieldParts.length > 0) {
      fieldBlocks.push(fieldParts.join(''));
    }
    const value = fieldBlocks.join('');
    fieldLength = 0;
    fieldParts = [];
    fieldBlocks = [];
    return value;
  };
  const capture = (char: string): void => {
    if (!contextDone) {
      if (char === '\r' || char === '\n') {
        contextDone = true;
      } else {
        context += char;
        contextDone = context.length === 160;
      }
      if (contextIssue) {
        contextIssue.context = context;
      }
    }
    if (mode === 'context' && contextDone) {
      stopped = true;
    }
  };
  const fail = (code: CsvImportIssueCode, message: string, expected?: number, actual?: number): void => {
    contextIssue = { code, message, line: recordLine, column: raw.length + 1,
      rowIndex: hasHeader ? meta.recordsRead + 1 : 0, context, expected, actual };
    addIssue(contextIssue);
    meta.complete = false;
    if (hasHeader) {
      meta.previewTruncated = true;
    }
    // Discard the partial record; only its bounded first physical line remains.
    raw = [];
    fieldLength = 0;
    fieldParts = [];
    fieldBlocks = [];
    active = false;
    mode = 'context';
    stopped = contextDone;
  };
  const peekAfterBudget = (): void => {
    // The error budget stops parsing, but a nonblank peek determines truncation.
    mode = 'peek';
    stopped = meta.previewTruncated;
  };
  const finishRecord = (): void => {
    raw.push(takeField());
    const cells = raw;
    raw = [];
    active = false;
    state = 'start';
    if (!hasHeader) {
      hasHeader = true;
      meta.originalHeaders = cells;
      meta.headers = cells.map(raw => {
        const name = settings.trim ? raw.trim() : raw;
        return Object.prototype.hasOwnProperty.call(settings.renameMap, name) ? settings.renameMap[name] : name;
      });
      const seen = new Set<string>();
      for (let index = 0; index < meta.headers.length; index++) {
        const name = meta.headers[index];
        if (name.length === 0 || seen.has(name)) {
          headersValid = false;
          if (!addIssue({ code: name.length === 0 ? 'EMPTY_HEADER' : 'DUPLICATE_HEADER',
            message: name.length === 0 ? 'Effective header is empty' : 'Effective header is duplicated',
            line: recordLine, column: index + 1, rowIndex: 0, context,
            actual: name.slice(0, 160) })) {
            break;
          }
        }
        seen.add(name);
      }
      if (meta.complete) {
        for (const name of settings.requiredColumns) {
          if (!seen.has(name)) {
            headersValid = false;
            if (!addIssue({ code: 'MISSING_REQUIRED_COLUMN', message: 'Required canonical column is missing',
              line: recordLine, column: 1, rowIndex: 0, context,
              expected: name.slice(0, 160) })) {
              break;
            }
          }
        }
      }
      if (!meta.complete) {
        peekAfterBudget();
      }
      return;
    }
    meta.recordsRead++;
    const rowIndex = meta.recordsRead;
    const widthValid = cells.length === meta.headers.length;
    const valid = headersValid && widthValid;
    if (valid) {
      meta.validRows++;
    } else {
      meta.invalidRows++;
    }
    if (report.preview.length < settings.previewRows) {
      const preview: CsvImportPreviewRow = { raw: cells, line: recordLine, rowIndex, valid };
      if (valid) {
        const data: Record<string, unknown> = {};
        for (let index = 0; index < meta.headers.length; index++) {
          Object.defineProperty(data, meta.headers[index], {
            value: mappedValue(cells[index], settings), enumerable: true, configurable: true, writable: true
          });
        }
        preview.data = data;
        report.data.push(data);
      }
      report.preview.push(preview);
    } else {
      meta.previewTruncated = true;
    }
    if (!widthValid && !addIssue({ code: 'FIELD_COUNT_MISMATCH', message: 'Field count does not match headers',
      line: recordLine, column: Math.min(cells.length, meta.headers.length) + 1, rowIndex,
      context, expected: meta.headers.length, actual: cells.length })) {
      peekAfterBudget();
      return;
    }
    if (meta.recordsRead === settings.maxRows) {
      mode = 'maxRows';
    }
  };
  const consume = (char: string, next?: string): number => {
    if (firstCharacter) {
      firstCharacter = false;
      if (char === '\uFEFF') {
        return 1;
      }
    }
    if (skipLf) {
      skipLf = false;
      if (char === '\n') {
        return 1;
      }
    }
    const newline = char === '\r' || char === '\n';
    if (mode === 'context') {
      capture(char);
      return 1;
    }
    if (!active) {
      if (newline) {
        line++;
        skipLf = char === '\r';
        return 1;
      }
      if (mode === 'peek') {
        meta.previewTruncated = true;
        stopped = true;
        return 1;
      }
      recordLine = line;
      recordLength = 0;
      context = '';
      contextDone = false;
      if (mode === 'maxRows') {
        contextIssue = { code: 'MAX_ROWS_EXCEEDED', message: 'Additional data remains after maxRows',
          line, column: 1, rowIndex: meta.recordsRead + 1, context: '',
          expected: settings.maxRows, actual: settings.maxRows + 1 };
        addIssue(contextIssue);
        meta.complete = false;
        meta.previewTruncated = true;
        mode = 'context';
        capture(char);
        return 1;
      }
      active = true;
    }
    capture(char);
    if (state !== 'quoted' && newline) {
      finishRecord();
      line++;
      skipLf = char === '\r';
      return 1;
    }
    let consumed = 1;
    let decoded = '';
    if (state === 'quoted') {
      if (char === '"') {
        if (next === '"') {
          decoded = '"';
          consumed = 2;
        } else {
          state = 'afterQuote';
        }
      } else {
        consumed = char === '\r' && next === '\n' ? 2 : 1;
        decoded = consumed === 2 ? '\r\n' : char;
        if (newline) {
          line++;
        }
      }
    } else if (char === settings.delimiter) {
      if (recordLength + 1 > settings.maxRecordLength) {
        fail('MAX_RECORD_LENGTH_EXCEEDED', 'Record length exceeds maxRecordLength',
          settings.maxRecordLength, recordLength + 1);
        return 1;
      }
      raw.push(takeField());
      state = 'start';
    } else if (state === 'afterQuote') {
      fail('INVALID_QUOTE', 'Only a delimiter or record end may follow a closing quote');
      return 1;
    } else if (char === '"') {
      if (state !== 'start') {
        fail('INVALID_QUOTE', 'A quote may only open a field at its start');
        return 1;
      }
      state = 'quoted';
    } else {
      state = 'unquoted';
      decoded = char;
    }
    if (consumed === 2) {
      capture(next!);
    }
    if (recordLength + consumed > settings.maxRecordLength) {
      fail('MAX_RECORD_LENGTH_EXCEEDED', 'Record length exceeds maxRecordLength',
        settings.maxRecordLength, recordLength + consumed);
      return consumed;
    }
    if (fieldLength + decoded.length > settings.maxFieldLength) {
      fail('MAX_FIELD_LENGTH_EXCEEDED', 'Decoded field length exceeds maxFieldLength',
        settings.maxFieldLength, fieldLength + decoded.length);
      return consumed;
    }
    recordLength += consumed;
    if (decoded.length > 0) {
      fieldLength += decoded.length;
      fieldParts.push(decoded);
      // Flat blocks avoid retaining one string rope node per source character.
      if (fieldParts.length === 4096) {
        fieldBlocks.push(fieldParts.join(''));
        fieldParts = [];
      }
    }
    return consumed;
  };
  return {
    write(chunk: string): void {
      if (ended) {
        throw new TypeError('Cannot write after CSV inspection has ended');
      }
      if (typeof chunk !== 'string') {
        throw new TypeError('chunk must be a string');
      }
      let position = 0;
      if (pending && chunk.length > 0 && !stopped) {
        position = consume(pending, chunk[0]) - 1;
        pending = '';
      }
      while (position < chunk.length && !stopped) {
        const char = chunk[position];
        // A quoted escape or CRLF is one quota check, even across chunks.
        if (mode === 'scan' && state === 'quoted' && (char === '"' || char === '\r') &&
            position + 1 === chunk.length) {
          pending = char;
          break;
        }
        position += consume(char, chunk[position + 1]);
      }
    },
    end(): CsvImportReport {
      if (!ended) {
        if (pending && !stopped) {
          consume(pending);
          pending = '';
        }
        if (!stopped && mode === 'scan' && active) {
          if (state === 'quoted') {
            fail('UNCLOSED_QUOTE', 'Quoted field is not closed');
          } else {
            finishRecord();
          }
        }
        if (!hasHeader && report.errors.length === 0) {
          addIssue({ code: 'EMPTY_INPUT', message: 'CSV has no header record', line: 1,
            column: 1, rowIndex: 0, context: '' });
        }
        ended = true;
        stopped = true;
        report.valid = report.errors.length === 0 && meta.complete;
      }
      return report;
    },
    getReport(): CsvImportReport {
      return report;
    },
    get isStopped(): boolean {
      return stopped;
    }
  };
}

/**
 * Synchronous inspection of an already loaded string. Syntax/length failures
 * omit the partial record and stop; only field-count mismatches recover.
 * Invalid input/options throw TypeError/RangeError, not CSV report issues.
 */
export function inspectCsv(csv: string, options: CsvImportOptions = {}): CsvImportReport {
  if (typeof csv !== 'string') {
    throw new TypeError('csv must be a string');
  }
  const inspection = createCsvInspection(options);
  inspection.write(csv);
  return inspection.end();
}
