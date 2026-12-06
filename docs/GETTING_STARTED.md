# Getting Started (5 minutes)

These examples target the prepared **6.0.0** release. The published core was
5.0.0 when this page was built; check npm and the
[6.0 changelog](https://github.com/Linol-Hamelton/jtcsv/blob/main/CHANGELOG.md)
before upgrading. Node 18.17 or newer is required.

## Step 1: Install

```bash
npm install jtcsv
```

This installs the published version. Before 6.0.0 is published, test the new
inspection APIs using the reviewed core tarball, for example from an isolated
consumer: `npm install /absolute/path/to/jtcsv-6.0.0.tgz`. Its location and checked
release plan are recorded in the repository's
[release procedure](https://github.com/Linol-Hamelton/jtcsv/blob/main/RELEASING.md).
Do not expect an unpublished version to resolve from npm or a CDN.

Core conversion has no mandatory third-party runtime dependencies. The CLI's
optional globbing dependency installs by default unless you omit optional deps.

## Step 2: Choose the data contract first

| Task | API |
|---|---|
| Check an uploaded CSV before importing | `inspectCsv` / `inspectCsvStream` |
| Parse a loaded CSV string into complete rows | `csvToJson` |
| Serialize rows to a CSV string | `jsonToCsv` |
| Convert a Node file incrementally | `createCsvFileToJsonStream` |
| Inspect a browser File without loading it all | `inspectCsvStream` |
| Legacy browser whole-file parsing | `parseCsvFile` |

`inspectCsv` returns a **bounded preview**, not the complete imported dataset.
Choose an explicit full parsing/import path after validating the structure.

## Step 3: Copy-paste examples

### 1) Check CSV structure and preview

```javascript
import { inspectCsv } from 'jtcsv/import';

const report = inspectCsv('id,name\n001,Jane\n002', {
  requiredColumns: ['id', 'name'],
  previewRows: 20
});

console.log(report.valid);   // false: the last row has a missing field
console.log(report.errors);  // stable codes with physical line/column
console.log(report.preview); // original decoded cells, including malformed rows
console.log(report.data);    // valid mapped rows within the bounded preview
```

`report.meta.complete` distinguishes a full scan from a stop on a row/error/size
budget. Leading-zero identifiers remain strings unless safe coercion is explicitly
enabled.

### 2) Inspect a File or stream incrementally

```javascript
import { inspectCsvStream } from 'jtcsv/import/stream';

const controller = new AbortController();
const report = await inspectCsvStream(file, { // File/Blob, Web stream or AsyncIterable
  requiredColumns: ['id', 'name'],
  previewRows: 20,
  signal: controller.signal,
  onProgress: async ({ bytesRead, totalBytes, recordsRead, done }) => {
    console.log({ bytesRead, totalBytes, recordsRead, done });
  }
});
```

`controller.abort()` cancels an active inspection. UTF-8, quotes and CRLF are
preserved across chunk boundaries. See
[stream inspection](/api/csv#inspectcsvstream-source-options) for cleanup and
producer limitations.

### 3) CSV string to JSON rows

```javascript
const { csvToJson } = require('jtcsv');

const rows = csvToJson('id,name\n1,Jane\n2,John', {
  delimiter: ',',
  parseNumbers: false
});
console.log(rows);
```

Use `strict: true` when duplicate headers or field-count mismatches must reject
the import instead of following the permissive default.

### 4) JSON rows to CSV

```javascript
const { jsonToCsv } = require('jtcsv');

const csv = jsonToCsv(
  [{ id: 1, name: 'Jane' }, { id: 2, name: 'John' }],
  { delimiter: ',', includeHeaders: true }
);
console.log(csv);
```

CSV writers neutralize recognized spreadsheet formula prefixes by default.
This is export protection, not input sanitization or authorization.

### 5) Large Node file: stream rows

```javascript
const { createCsvFileToJsonStream } = require('jtcsv/streams');

(async () => {
  const stream = await createCsvFileToJsonStream('large.csv', {
    parseNumbers: true,
    hasHeaders: true
  });

  for await (const row of stream) {
    // Respect backpressure and avoid accumulating every row.
    console.log(row);
  }
})();
```

The Node iterator over an already-loaded string is not file streaming. Use the
Transform/file helpers for incremental input, or `jtcsv/import/stream` for a
bounded inspection report.

## Step 4: Common options

- `delimiter`: explicit `,`, `;`, `|` or tab; inspection does not guess from a sample.
- `parseNumbers` / `parseBooleans`: opt in; avoid for identifiers and ambiguous dates.
- `hasHeaders`: applies to full parsing; inspection uses the CSV header contract.
- `strict`: reject duplicate effective headers and missing/extra fields.

Browser applications should import `/browser`, `/import` or `/import/stream`
rather than a Node entry.

## Next steps

- [API decision tree](/API_DECISION_TREE) — choose the correct surface.
- [CSV API](/api/csv) — parsing and checked import options.
- [Streaming guide](/STREAMING_GUIDE) — Node patterns and memory boundaries.
- [Browser workers](/BROWSER_WORKERS) — deployed worker asset and lifecycle.
- [Errors](/ERRORS) — structured recovery and limits.
