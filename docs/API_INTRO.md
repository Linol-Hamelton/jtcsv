# jtcsv API Documentation

Welcome to the jtcsv API documentation. This library provides CSV↔JSON conversion,
streaming Node/browser surfaces, checked import diagnostics and TypeScript
declarations. The pages describe the prepared 6.0 release; check npm before
assuming an unpublished version is available.

## Quick Links

- [GitHub Repository](https://github.com/Linol-Hamelton/jtcsv)
- [npm Package](https://www.npmjs.com/package/jtcsv)
- [Migration Guide (from PapaParse)](./MIGRATION_PAPAPARSE.md)
- [FAQ](./FAQ.md)

## Installation

```bash
npm install jtcsv
```

## Core Features

### JSON to CSV Conversion
- `jsonToCsv()` - Convert JSON array to CSV string
- `saveAsCsv()` - Save JSON as CSV file
- `createJsonToCsvStream()` - Streaming conversion

### CSV to JSON Conversion
- `csvToJson()` - Convert CSV string to JSON array
- `readCsvAsJson()` - Read CSV file as JSON
- `csvToJsonIterator()` - Sync iterator over an already-loaded string; the string is still in memory
- `createCsvToJsonStream()` - Incremental Node Transform parsing
- `inspectCsv()` - Bounded structural/import report from a loaded string
- `inspectCsvStream()` - Incremental File/Blob/Web Stream/AsyncIterable inspection

### Format Support
- **NDJSON**: `jsonToNdjson()`, `ndjsonToJson()`, `parseNdjsonStream()`
- **TSV**: `jsonToTsv()`, `tsvToJson()`, `validateTsv()`

### Streaming API
Streaming functions use Node backpressure and documented option boundaries:
- `streamJsonToCsv()` - Pipe JSON to CSV
- `streamCsvToJson()` - Pipe CSV to JSON
- `createNdjsonToCsvStream()` - NDJSON to CSV transform stream

Inspection returns a **bounded preview**, not the full imported dataset.

### Security And Limits
- **CSV injection prevention** – CSV writers neutralize recognized spreadsheet
  formula prefixes by default. This is export protection, not input sanitization.
- **File-path validation** – rejects known traversal/UNC/extension patterns; it
  does not authorize users or eliminate filesystem races.
- **RFC 4180 parsing** – quoted commas, escaped quotes, multiline and CR/LF;
  legacy backslash dialect is explicit.
- **Strict structure** – `strict:true` rejects duplicate effective headers and
  missing/extra fields. Permissive row recovery remains the compatibility default.
- **Budgeted diagnostics** – import inspection bounds preview/errors/field/record
  work and reports truncation instead of allocating without limit.
- **Schema validation** – a documented validation subset with bounded caller
  regex execution; not a full JSON Schema implementation or a code sandbox.

## Type Safety

jtcsv provides complete TypeScript definitions:

```typescript
import {
  jsonToCsv,
  csvToJson,
  JsonToCsvOptions,
  CsvToJsonOptions
} from 'jtcsv';

const options: JsonToCsvOptions = {
  delimiter: ',',
  preventCsvInjection: true
};

const csv = jsonToCsv(data, options);
```

## Error Classes

jtcsv provides specialized error classes for better error handling:

- `JtcsvError` - Base error class
- `ValidationError` - Invalid input data
- `SecurityError` - Security violations
- `ParsingError` - CSV/JSON parsing failures
- `FileSystemError` - File operation errors
- `LimitError` - Exceeded limits
- `ConfigurationError` - Invalid options

## Performance

jtcsv is optimized for high performance:
- **625,000 rows/sec** for simple CSV parsing
- **Fast-path engine** for common CSV patterns
- **Delimiter cache** with 3.67x speedup
- **Memory-efficient streaming** for large files

## Complete API Reference

### Core Functions
- `csvToJson()` – Convert CSV string to JSON array
- `jsonToCsv()` – Convert JSON array to CSV string
- `preprocessData()` – Flatten nested objects before conversion
- `deepUnwrap()` – Internal utility for deep unwrapping

### File I/O
- `readCsvAsJson()` – Read CSV file as JSON (async)
- `readCsvAsJsonSync()` – Synchronous file reading
- `saveAsCsv()` – Save JSON data as CSV file
- `saveAsJson()` – Save data as JSON file
- `saveAsJsonSync()` – Synchronous JSON save

### Streaming
- `createCsvToJsonStream()` – Transform stream CSV→JSON
- `createJsonToCsvStream()` – Transform stream JSON→CSV
- `streamCsvToJson()` – Pipe CSV stream to JSON stream
- `streamJsonToCsv()` – Pipe JSON stream to CSV stream
- `createCsvFileToJsonStream()` – Stream CSV file to JSON objects
- `createJsonReadableStream()` – Create readable stream from JSON array
- `createCsvCollectorStream()` – Collect CSV output into buffer
- `createJsonCollectorStream()` – Collect JSON objects into array

### NDJSON Support
- `jsonToNdjson()` – Convert JSON array to NDJSON string
- `ndjsonToJson()` – Parse NDJSON string to JSON array
- `parseNdjsonStream()` – Async iterator over NDJSON stream
- `createNdjsonToCsvStream()` – Transform NDJSON to CSV
- `createCsvToNdjsonStream()` – Transform CSV to NDJSON
- `getNdjsonStats()` – Statistics about NDJSON data

### TSV Support
- `jsonToTsv()` – Convert JSON array to TSV string
- `tsvToJson()` – Parse TSV string to JSON array
- `validateTsv()` – Validate TSV structure
- `isTsv()` – Detect if string is likely TSV
- `readTsvAsJson()` – Read TSV file as JSON
- `readTsvAsJsonSync()` – Synchronous TSV file reading
- `saveAsTsv()` – Save JSON as TSV file
- `saveAsTsvSync()` – Synchronous TSV save
- `createJsonToTsvStream()` – Stream JSON to TSV
- `createTsvToJsonStream()` – Stream TSV to JSON

### Error Handling
- `JtcsvError`, `ValidationError`, `SecurityError`, `ParsingError`, `FileSystemError`, `LimitError`, `ConfigurationError` – Specialized error classes
- `createErrorMessage()` – Create detailed error messages
- `handleError()` – Centralized error handler
- `safeExecute()` – Safe execution wrapper

### Utilities
- `autoDetectDelimiter()` – Auto-detect CSV delimiter
- `validateFilePath()` – Security validation for file paths
- `isEmail()`, `isUrl()`, `isDate()` – Built-in validators
- `createBatchProcessor()` – Batch processing helper
- `asyncIterUtils` – Utilities for async iteration
- `detectEncoding()`, `convertToUtf8()` – Encoding utilities

For complete details, see the [generated API documentation](https://jtcsv.online/api/).

## Browser Support

jtcsv works in browsers with Web Workers support:

```javascript
import { jsonToCsv, csvToJson } from 'jtcsv/browser';
```

See the individual API documentation below for detailed usage information.
