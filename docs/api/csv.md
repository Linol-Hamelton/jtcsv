---
title: jtcsv/csv
description: CSV-side public surface — sync, async, iterator, file helpers and checked import inspection.
---

# `jtcsv/csv`

The smallest possible import surface for converting CSV text into JSON rows. The
subpath ships only the parser plus delimiter helpers — streams, NDJSON, TSV and
worker scaffolding tree-shake out. The prepared build measures about 22 KB gzip
including transitive local modules; run `npm run size` for the exact artifact.
Core conversion has no mandatory third-party runtime dependencies. Defaults match
what Excel emits (BOM tolerance, RFC 4180 quoting) so most callers need no options
at all. Pick this entry when your code path is "parse CSV, get rows"; for
structural validation before import, use [`jtcsv/import`](#inspectcsv-csv-options).

```ts
import { csvToJson } from 'jtcsv/csv';

const rows = csvToJson('id,name\n1,Alice\n2,Bob', { parseNumbers: true });
// → [{ id: 1, name: 'Alice' }, { id: 2, name: 'Bob' }]
```

## Parsing

### `csvToJson(csv, options?)`

```ts
function csvToJson(
  csv: string,
  options?: CsvToJsonOptions
): AnyArray;
```

Synchronously parses a CSV string into an array of row objects keyed by the
header row.

**Options** (most-used; full list in [`CsvToJsonOptions`](/API_INTRO)):

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `delimiter` | `string` | auto-detected | Single character separating fields. |
| `autoDetect` | `boolean` | `true` | Auto-detect delimiter from `candidates`. |
| `candidates` | `string[]` | `[';', ',', '\t', '|']` | Candidates considered when auto-detecting. |
| `hasHeaders` | `boolean` | `true` | First row is treated as headers. |
| `trim` | `boolean` | `true` | Trim whitespace from each field. |
| `parseNumbers` | `boolean` | `false` | Convert numeric-looking values to `number`. |
| `parseBooleans` | `boolean` | `false` | Convert `"true"`/`"false"` (case-insensitive) to `boolean`. |
| `rfc4180Compliant` | `boolean` | `true` | Tokenizer dialect. The default treats a backslash as ordinary data, the way RFC 4180, Excel and Papa Parse do. Set it to `false` for files written with the MySQL/Postgres convention, where a backslash escapes the character after it. |
| `preventCsvInjection` | `boolean` | `true` | Serialiser option; the parser does not read it. Reading always removes a leading `'` placed in front of `=`, `+`, `-` or `@`, which is the inverse of what `jsonToCsv` writes, so a formula survives a round trip. |
| `repairRowShifts` | `boolean` | `false` | Re-join rows the old newline split tore apart mid-quote. Off since 4.0: the parser keeps records whole, so the heuristic now fires on correctly parsed data and corrupts any value holding a quote. |
| `normalizeQuotes` | `boolean` | `false` | Collapse excessive embedded quote runs. Off since 4.0: the parser is quote-aware and has nothing left for it to repair. |
| `maxRows` | `number` | unlimited | Hard cap on rows returned. |
| `memoryLimit` | `number` | `5_000_000` | Row-count safety stop; set `Infinity` to disable. |
| `onError` | `'throw' \| 'skip' \| 'warn'` | `'throw'` | Per-row error recovery strategy. |

**Example**

```ts
import { csvToJson } from 'jtcsv/csv';

const csv = 'id,name\n1,Alice\n2,Bob';
const rows = csvToJson(csv, {
  parseNumbers: true,
  parseBooleans: true,
  trim: true,
});

console.log(rows);
// [ { id: 1, name: 'Alice' }, { id: 2, name: 'Bob' } ]
```

**Throws**

- `ValidationError` — `csv` is not a string.
- `ConfigurationError` — invalid option (bad delimiter, non-positive `maxRows`, etc.).
- `ParsingError` — malformed CSV when `onError: 'throw'`.
- `LimitError` — input exceeds `memoryLimit` or `maxRows`.

See also: [`csvToJsonAsync`](#csvtojsonasync-csv-options), [`csvToJsonIterator`](#csvtojsoniterator-csv-options).

---

### `csvToJsonAsync(csv, options?)`

```ts
function csvToJsonAsync(
  csv: string,
  options?: AsyncCsvToJsonOptions
): Promise<AnyArray>;
```

Async wrapper around `csvToJson` that opts into `worker_threads` parallelism
when `useWorkers: true`.

**Options** — every option from `CsvToJsonOptions` plus:

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `useWorkers` | `boolean` | `false` | Enable worker-pool parallelism. |
| `workerCount` | `number` | CPU cores − 1 | Pool size when `useWorkers: true`. |
| `chunkSize` | `number` | auto | Positive integer target UTF-8 body bytes per worker task, rounded to record boundaries; unsupported fallback rejects. |
| `onProgress` | `(p: { processed: number; total: number; percentage: number }) => void` | — | Progress callback. |

Workers are considered above the ~1 MB CSV threshold; below that the sync
path is cheaper. If `worker_threads` is unavailable (browser bundle,
restricted runtime) or a worker errors out, the call silently falls back to
the synchronous parser so callers don't have to special-case environments.
Explicit `chunkSize` requires an eligible parallel conversion and an explicit
delimiter (or `autoDetect: false`); it is not ignored on fallback. Progress
measures original UTF-8 input bytes including the header once. Sequential
conversion reports only terminal completion. Progress callbacks may return an
awaited promise; failures reject without retry. A lazy `fastPathMode: 'stream'`
cannot report completion before iteration and therefore rejects `onProgress`.

**Example**

```ts
import { csvToJsonAsync } from 'jtcsv/csv';

const csv = 'id,name\n1,Alice\n2,Bob';
const rows = await csvToJsonAsync(csv, {
  parseNumbers: true,
  useWorkers: true, // ignored — input is too small, falls back to sync
});

console.log(rows);
// [ { id: 1, name: 'Alice' }, { id: 2, name: 'Bob' } ]
```

**Throws** — same as `csvToJson`; worker failures degrade silently to the sync
path and only re-throw on a parse error in that path.

See also: [`csvToJson`](#csvtojson-csv-options), [`jtcsv/streams`](/api/streams).

---

### `csvToJsonIterator(csv, options?)`

```ts
function csvToJsonIterator(
  csv: string,
  options?: CsvToJsonOptions
): Generator<AnyObject, void, unknown>;
```

Generator that yields one row object at a time. Keeps memory at O(1) in the
caller — only the active row is materialised — so it suits very large strings
where you stream rows into a database or another transform.

Accepts the same options as `csvToJson`. Note that `memoryLimit` /
`memoryWarningThreshold` still apply to the parser's internal buffers, not to
your downstream sink.

**Example**

```ts
import { csvToJsonIterator } from 'jtcsv/csv';

const csv = 'id,name\n1,Alice\n2,Bob';

for (const row of csvToJsonIterator(csv, { parseNumbers: true })) {
  // row is yielded as soon as its line is parsed
  console.log(row);
}
// { id: 1, name: 'Alice' }
// { id: 2, name: 'Bob' }
```

**Throws** — same set as `csvToJson`; the iterator throws lazily on the row
that triggered the error when `onError: 'throw'`.

See also: [`csvToJson`](#csvtojson-csv-options), [`jtcsv/streams`](/api/streams)
for back-pressure-aware Transform streams.

## File I/O

### `readCsvAsJson(filePath, options?)`

```ts
function readCsvAsJson(
  filePath: string,
  options?: CsvToJsonOptions & { validatePath?: boolean }
): Promise<AnyArray>;
```

Reads a UTF-8 CSV file via `fs.promises.readFile` and parses it with
`csvToJson`. `validatePath` (default `true`) gates the file path through the
same path-traversal / null-byte checks used elsewhere in the library.

**Example**

```ts
import { readCsvAsJson } from 'jtcsv/csv';
import { writeFileSync } from 'node:fs';

// Round-trip with the canonical fixture:
writeFileSync('/tmp/people.csv', 'id,name\n1,Alice\n2,Bob');

const rows = await readCsvAsJson('/tmp/people.csv', { parseNumbers: true });
console.log(rows);
// [ { id: 1, name: 'Alice' }, { id: 2, name: 'Bob' } ]
```

**Throws**

- `FileSystemError` — `ENOENT`, `EACCES`, `EISDIR`, or any other fs failure.
- `SecurityError` — `validatePath: true` rejected the path.
- Any error `csvToJson` can throw.

---

### `readCsvAsJsonSync(filePath, options?)`

```ts
function readCsvAsJsonSync(
  filePath: string,
  options?: CsvToJsonOptions & { validatePath?: boolean }
): AnyArray;
```

Blocking sibling of `readCsvAsJson` using `fs.readFileSync`. Same options,
same throw set. Prefer the async variant in any request-handling code path.

**Example**

```ts
import { readCsvAsJsonSync } from 'jtcsv/csv';
import { writeFileSync } from 'node:fs';

writeFileSync('/tmp/people.csv', 'id,name\n1,Alice\n2,Bob');

const rows = readCsvAsJsonSync('/tmp/people.csv', { parseNumbers: true });
console.log(rows);
// [ { id: 1, name: 'Alice' }, { id: 2, name: 'Bob' } ]
```

---

### `autoDetectDelimiter(csv, options?)`

```ts
function autoDetectDelimiter(
  csv: string,
  options?:
    | { candidates?: string[]; useCache?: boolean; cache?: DelimiterCache }
    | string[]
): string;
```

Heuristic that scans the first kilobyte of input and returns the candidate
character that yields the most consistent column count. Defaults to `;` for
empty or whitespace-only input (matching the Excel-locale convention used
elsewhere in the library). Results are memoised through a process-wide
`DelimiterCache` unless `useCache: false` or a custom `cache` is supplied.

Pass either an options object or a bare array of candidate characters as the
second argument.

**Example**

```ts
import { autoDetectDelimiter } from 'jtcsv/csv';

const csv = 'id,name\n1,Alice\n2,Bob';
const delimiter = autoDetectDelimiter(csv);
// → ','

const semi = autoDetectDelimiter('id;name\n1;Alice\n2;Bob', {
  candidates: [';', ',', '\t', '|'],
});
// → ';'
```

**Throws**

- `ConfigurationError` — `candidates` is not an array, or contains non-string
  / multi-character entries.

## inspectCsv(csv, options?)

Use the universal `jtcsv/import` entry in Node or browser applications to inspect
an already-loaded CSV string before import. It is also exported by the Node root
API. It does not change `csvToJson`, require the DOM or start a worker.

```js
import { inspectCsv } from 'jtcsv/import';

const report = inspectCsv(csv, {
  delimiter: ',',
  requiredColumns: ['id', 'name'],
  renameMap: { identifier: 'id' },
  previewRows: 20,
  maxErrors: 100
});
if (!report.valid) {
  console.log(report.errors, report.meta.complete);
}
```

| Option | Default | Contract |
|---|---|---|
| `delimiter` | `,` | Explicit one-character delimiter; no unsafe sample-based guessing |
| `trim` | `true` | Trim effective headers and mapped values, not the retained raw cells |
| `renameMap` | `{}` | Own string mappings applied before duplicate/required checks |
| `requiredColumns` | `[]` | Required effective column names; checks presence, not per-cell business rules |
| `previewRows` | `20` | Integer0..1000; limits retained preview, not validation of remaining records |
| `maxErrors` | `100` | Integer1..1000; stop at budget rather than allocate unbounded errors |
| `maxRows` | `100000` | Positive safe integer; data-record limit, not counting the header |
| `maxFieldLength` | `1048576` | Maximum decoded field length in UTF-16 code units |
| `maxRecordLength` | `4194304` | Maximum source record length, excluding terminator, in UTF-16 code units |
| `parseNumbers` | `false` | Opt-in safe finite numeric conversion; identifiers with leading zeros and unsafe integers remain strings |
| `parseBooleans` | `false` | Opt-in true/false conversion |

`report.preview` retains the first `previewRows` records as decoded string arrays
with physical starting lines and logical data-row indices. It preserves extra
fields, empty cells and duplicate-header positions before object mapping.
`report.data` includes **only valid mapped rows in that preview**, not all scanned
records. A header defect prevents ambiguous mapped objects but does not erase raw
preview cells. Special keys such as `__proto__` remain own data properties.

`meta.recordsRead`, `validRows` and `invalidRows` refer to inspected data records;
`originalHeaders` and `headers` distinguish original and effective names.
`previewTruncated` indicates omitted preview records. `complete` is false when
inspection stopped on a syntax/length/row/error budget. `errorsTruncated` is a
conservative marker: hitting the exact error budget stops immediately, so it is
true even if no additional diagnostics would have appeared at EOF. Top-level
`valid` requires no diagnostics and a complete inspection.

Blank physical records are skipped; a quoted empty record is retained. BOM,
CR/LF/CRLF, multiline fields, escaped double quotes and no final newline are
supported. A malformed quote is fatal, not an invitation to guess the next row
boundary. Diagnostic context is capped at160 characters. Invalid configuration
throws; user-file problems are returned in the report. Unknown option keys are
rejected rather than silently ignored.

This first-stage API is not full JSON Schema validation, a File stream, an
automatic repair tool or a complete import wizard. After inspection, choose an
explicit full parsing/import path with matching delimiter and header policy.

## inspectCsvStream(source, options?)

`jtcsv/import/stream` exports a universal incremental inspector. The Node root
also exports it, but browser applications should use the dedicated entry to
avoid Node dependencies. It shares the same scanner/report contract as
`inspectCsv`; splitting UTF-8, escaped quotes or CRLF across chunks does not
change records, error locations or the bounded preview.

```js
import { inspectCsvStream } from 'jtcsv/import/stream';

const abort = new AbortController();
const report = await inspectCsvStream(file, {
  requiredColumns: ['id'], previewRows: 20, chunkSize: 65536,
  signal: abort.signal,
  onProgress: async ({ bytesRead, totalBytes, recordsRead, done }) => {
    console.log({ bytesRead, totalBytes, recordsRead, done });
  }
});
```

Accepted sources are File/Blob, Web `ReadableStream<string | Uint8Array>`, or
`AsyncIterable<string | Uint8Array>` (including Node Readable/Buffer chunks).
A loaded string belongs to `inspectCsv`. A source must use either text or bytes,
not mix them; ArrayBuffer, DataView and other typed-array chunks reject explicitly.
Bytes are decoded as UTF-8 with fatal malformed/truncated-sequence handling.
Already-decoded string chunks retain their JavaScript content unchanged.

All `CsvImportOptions` remain supported. Additional options:

| Option | Default | Contract |
|---|---|---|
| `signal` | none | AbortSignal; already-aborted calls do not acquire a source |
| `onProgress` | none | Awaited callback; failure rejects without replay or successful terminal event |
| `chunkSize` | `65536` | Integer1..1048576; Blob slice size and maximum text/byte decoding slice |

Progress contains `bytesRead` (bytes pulled;0 for text sources), `charactersRead`
(decoded UTF-16 code units delivered), `recordsRead` and `done`. Blob/File adds
`totalBytes`; unknown-size sources omit it. Bytes/characters can exceed the exact
stopping character within a pulled/decoded chunk. `done:true` means inspection
completed, including deliberate limit stops; `report.meta.complete` separately
indicates whether the whole source was inspected. Progress callbacks run after
each source chunk and once at successful completion, not once per row.

One read is active at a time; async progress provides backpressure. File/Blob
uses slices, not whole-file text/arrayBuffer or a retained array of chunks.
For other producers, `chunkSize` cannot undo a giant allocation made upstream.
Memory includes configured preview/errors, headers/current record and one source
chunk; it is not an absolute heap ceiling. Fields are stored as flat blocks,
avoiding the per-character string-chain amplification in the earlier inspector.
Periodic task yields permit timer/UI-driven cancellation of an immediately
available producer; this does not offload CPU work to a worker.

On an early limit, callback/decode/read failure or abort, Web readers are cancelled
and unlocked, and iterable `return()` is requested. Node Readables are destroyed
when aborting a pending read. Natural EOF does not cancel an already completed
source. Original errors and `signal.reason` take precedence over cleanup errors.
On abort, cleanup requests are observed but a noncooperative producer/cancel hook
is not awaited indefinitely; generic external I/O may continue until it cooperates.
On ordinary success/failure, cleanup promises are awaited unless aborted.

Exact report parity sometimes needs lookahead: fatal errors and row limits keep
at most160 characters of the current physical-line context; an error/row budget
followed only by blank lines needs EOF to confirm there is no further data.
This consumes no unbounded buffer, but an endless blank producer still requires
cancellation. Malformed CSV yields a report, whereas invalid options, source,
UTF-8, I/O, progress and cancellation reject the promise.

## Deprecated aliases

These were the pre-1.x file-helper names. They forward to the canonical
functions and emit a one-shot `DeprecationWarning` the first time they are
called. They remain supported in 5.x until a separately announced major removal.

| Alias | Canonical | Removed in |
| --- | --- | --- |
| `csvToJsonFile` | [`readCsvAsJson`](#readcsvasjson-filepath-options) | Not scheduled |
| `csvToJsonFileSync` | [`readCsvAsJsonSync`](#readcsvasjsonsync-filepath-options) | Not scheduled |

```ts
// Old (warns once):
import { csvToJsonFile } from 'jtcsv/csv';
const rows = await csvToJsonFile('/tmp/people.csv');

// New:
import { readCsvAsJson } from 'jtcsv/csv';
const rows2 = await readCsvAsJson('/tmp/people.csv');
```

## Errors

Every parsing helper throws a member of the `JtcsvError` hierarchy. The
following classes are re-exported from `jtcsv/csv` so callers don't need a
second import; see [`jtcsv/errors`](/api/errors) for the full reference,
including stack-trace shape and recovery patterns.

| Class | `code` | When it fires |
| --- | --- | --- |
| `JtcsvError` | `JTCSV_ERROR` | Base class — catch this to handle any library error. |
| `ValidationError` | `VALIDATION_ERROR` | `csv` is not a string, or input fails schema. |
| `ParsingError` | `PARSING_ERROR` | Row malformed and `onError: 'throw'`. |
| `SecurityError` | `SECURITY_ERROR` | Path traversal, null byte, or formula-injection guard tripped. |
| `FileSystemError` | `FILE_SYSTEM_ERROR` | `readCsvAsJson` / `readCsvAsJsonSync` could not access the file. |
| `LimitError` | `LIMIT_ERROR` | `maxRows`, `memoryLimit`, or per-row size cap exceeded. |
| `ConfigurationError` | `CONFIGURATION_ERROR` | Invalid option type or value. |

```ts
import { csvToJson, ParsingError, LimitError } from 'jtcsv/csv';

try {
  const rows = csvToJson('id,name\n1,Alice\n2,Bob', { maxRows: 1 });
  console.log(rows);
} catch (err) {
  if (err instanceof LimitError) console.warn('truncate input:', err.message);
  else if (err instanceof ParsingError) console.error('bad row:', err.message);
  else throw err;
}
```

## Related

- [`jtcsv/json`](/api/json) — the inverse direction (JSON → CSV).
- [`jtcsv/streams`](/api/streams) — Transform streams for files that do not
  fit in memory.
- [`jtcsv/errors`](/api/errors) — every error class, code, and recovery
  pattern.
- [API decision tree](/API_DECISION_TREE) — pick the right entry point.
- [Migration from papaparse](/MIGRATION_PAPAPARSE) — drop-in replacement guide.
