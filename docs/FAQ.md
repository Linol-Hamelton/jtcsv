# jtcsv FAQ (Frequently Asked Questions)

## Table of Contents

- [General Questions](#general-questions)
- [Installation & Setup](#installation--setup)
- [CSV Parsing](#csv-parsing)
- [JSON to CSV Conversion](#json-to-csv-conversion)
- [Streaming & Large Files](#streaming--large-files)
- [Security](#security)
- [Performance](#performance)
- [TypeScript](#typescript)
- [Browser Usage](#browser-usage)
- [Troubleshooting](#troubleshooting)

---

## General Questions

### What is jtcsv?

jtcsv is a CSV↔JSON toolkit for Node.js and browsers. It provides:
- No mandatory third-party runtime dependencies in core conversion
- Streaming and incremental inspection for large inputs
- CSV injection protection on writers
- Native TypeScript declarations
- NDJSON and TSV formats
- Optional framework, Excel and codemod packages

### How does jtcsv compare to Papa Parse?

The contracts are different rather than one being universally better. JTCSV
offers checked import diagnostics (`inspectCsv`), incremental universal
inspection, CSV/NDJSON/TSV in one package and default-on formula protection for
exports. Papa Parse has a longer production history, its own
step/complete/worker contracts and an opt-in `escapeFormulae` export option.

No fixed bundle or speed winner is claimed here. Compare the same output work,
compression and transitive imports on the target workload; see
[Benchmarks and limitations](/BENCHMARKS) and the
[comparison guide](/COMPARISON). Compact arrays, object rows, automatic typing
and validation perform different work.

### Is jtcsv production-ready?

It is used by external applications, has a release gate over installed tarballs
and dependency audits, and is actively maintained. That is not a guarantee for
every deployment: validate the exact release, supported Node/browser versions,
your dialect/options and required business rules. The current repository has 91
test suites and 2350 passing tests at the time of writing, plus browser and load
gates; this is not "100% coverage" of every possible scenario.

---

## Installation & Setup

### How do I install jtcsv?

```bash
npm install jtcsv
# or
yarn add jtcsv
# or
pnpm add jtcsv
```

### What Node.js versions are supported?

Node.js 18.17.0 and higher. The same minimum applies to the prepared 6.0 release.
Browser support is bounded by the browser worker/stream APIs you use; the
universal `/import` entries have no Node or DOM requirement.

### How do I use jtcsv with ES Modules?

```javascript
// ES Modules
import { csvToJson, jsonToCsv } from 'jtcsv';

// CommonJS
const { csvToJson, jsonToCsv } = require('jtcsv');
```

### How do I use jtcsv in the browser?

```html
<!-- UMD build -->
<script src="node_modules/jtcsv/dist/jtcsv.umd.js"></script>
<script>
  const { csvToJson, jsonToCsv } = jtcsv;
</script>

<!-- ES Module -->
<script type="module">
  import { csvToJson } from 'jtcsv/browser';
</script>
```

---

## CSV Parsing

### How do I parse a CSV string?

```javascript
const { csvToJson } = require('jtcsv');

const csv = `name,age,city
John,30,NYC
Jane,25,LA`;

const data = csvToJson(csv);
// [{ name: 'John', age: '30', city: 'NYC' }, ...]
```

### How do I parse numbers and booleans automatically?

```javascript
const data = csvToJson(csv, {
  parseNumbers: true,   // "30" → 30
  parseBooleans: true   // "true" → true
});
```

### How does delimiter auto-detection work?

jtcsv automatically detects delimiters by analyzing the first few lines:

```javascript
// Auto-detection on the full parser (default)
csvToJson(csv); // Detects , ; \t |

// Specify delimiter explicitly
csvToJson(csv, { delimiter: ';', autoDetect: false });
```

`inspectCsv`/`inspectCsvStream` require an explicit delimiter; they intentionally
do not guess from a sample. This keeps preview diagnostics deterministic.

### How do I handle CSV without headers?

```javascript
const csv = `John,30,NYC
Jane,25,LA`;

const data = csvToJson(csv, { hasHeaders: false });
// [{ column1: 'John', column2: '30', column3: 'NYC' }, ...]
```

For arrays instead of objects, use the documented `fastPathMode: 'compact'`
where supported. The default headerless contract is an object with generated
`columnN` keys.

### How do I rename columns during parsing?

```javascript
const data = csvToJson(csv, {
  renameMap: {
    'Full Name': 'name',  // original header -> output key
    'Years': 'age'
  }
});
```

### How do I limit the number of rows?

```javascript
const data = csvToJson(csv, { maxRows: 100 });
```

---

## JSON to CSV Conversion

### How do I convert JSON to CSV?

```javascript
const { jsonToCsv } = require('jtcsv');

const data = [
  { name: 'John', age: 30 },
  { name: 'Jane', age: 25 }
];

const csv = jsonToCsv(data);
```

### How do I change the delimiter?

```javascript
const csv = jsonToCsv(data, { delimiter: ';' });
// name;age
// John;30
```

### How do I control column order?

```javascript
const csv = jsonToCsv(data, {
  template: { age: 0, name: '' }  // age first, then name
});
```

### How do I rename headers in output?

```javascript
const csv = jsonToCsv(data, {
  renameMap: {
    name: 'Full Name',
    age: 'Years Old'
  }
});
```

### How do I handle nested objects?

jtcsv automatically flattens nested objects:

```javascript
const data = [{ user: { name: 'John', address: { city: 'NYC' } } }];
const csv = jsonToCsv(data);
// user.name,user.address.city
// John,NYC
```

### How do I exclude headers?

```javascript
const csv = jsonToCsv(data, { includeHeaders: false });
```

---

## Streaming & Large Files

### How do I process large CSV files?

Use streaming to avoid loading the entire file in memory:

```javascript
const { createCsvToJsonStream } = require('jtcsv');
const fs = require('fs');

const stream = createCsvToJsonStream();

fs.createReadStream('large.csv')
  .pipe(stream)
  .on('data', (row) => {
    // Process each row
  })
  .on('end', () => {
    console.log('Done');
  });
```

### How do I use async iteration?

```javascript
const { csvToJsonIterator } = require('jtcsv');

for await (const row of csvToJsonIterator(csv)) {
  console.log(row);
}
```

### How do I stream JSON to CSV file?

```javascript
const { streamJsonToCsv, createJsonReadableStream } = require('jtcsv');
const fs = require('fs');

const input = createJsonReadableStream(data);
const output = fs.createWriteStream('output.csv');

await streamJsonToCsv(input, output);
```

### What's the maximum file size jtcsv can handle?

With streaming and a consumer that respects backpressure, memory does not grow
with total file size; it is bounded by the current record/chunk plus downstream
buffers. Returning a full array still holds all rows. `inspectCsvStream` retains
only a bounded preview/error set and the current record, but its input is still an
upstream chunk and arbitrary producers can allocate large chunks. There is no
universal "any file size" or fixed RSS guarantee.

---

## Security

### What is CSV injection and how does jtcsv prevent it?

CSV injection is a **spreadsheet-export** threat: a cell beginning with a formula
prefix can execute when a generated CSV is opened in Excel/Numbers. JTCSV writers
neutralize recognized prefixes (`=`, `+`, `-`, `@`, tab/CR variants) by default.

```javascript
// Export side: enabled by default.
const safeCsv = jsonToCsv(data, { preventCsvInjection: true });
// '=HYPERLINK("http://evil.com") becomes text rather than an active formula.
```

Parsing arbitrary incoming CSV is not sanitization. Validate headers/rows,
authorize access and apply business rules separately. The guard reduces a known
export risk; it is not a guarantee for every spreadsheet application or formula
syntax.

### How does path validation work?

jtcsv prevents path traversal attacks:

```javascript
await saveAsCsv(data, '../../../etc/passwd.csv');
// Throws SecurityError: Path traversal detected
```

### Is jtcsv RFC 4180 compliant?

Yes for the documented dialect. The standard paths handle quoted commas, escaped
double quotes, multiline values and CRLF/CR/LF. The fast path may safely fall back
for quoted input. A backslash is ordinary RFC 4180 data; use
`rfc4180Compliant: false` only for the legacy backslash dialect. Stream/browser
helpers and ragged-row recovery have documented differences; do not assume every
option is identical across every runtime path.

---

## Performance

### How fast is jtcsv?

There is no universal throughput number. Measure the exact release and options
on representative data. The bundled benchmark validates complete equivalent
outputs in isolated processes; see [Benchmarks and limitations](/BENCHMARKS).
Locally measured standard-path parsing improved after slice-based tokenization,
but the benefit depends on dialect and fixture. Quoted multiline may choose the
standard fallback, and memory is a separate property from speed.

### What is the Fast-Path engine?

Fast-Path is an optimized parser for simple CSV without quotes or special characters. It's enabled by default and automatically falls back to standard parsing when needed:

```javascript
csvToJson(csv, { useFastPath: true }); // default
```

### How can I improve performance?

1. **Use streaming** for large files
2. **Disable auto-detection** if you know the delimiter
3. **Use Fast-Path** (enabled by default)
4. **Limit rows** if you only need a sample

```javascript
csvToJson(csv, {
  delimiter: ',',
  autoDetect: false,
  useFastPath: true,
  maxRows: 10000
});
```

---

## TypeScript

### Does jtcsv have TypeScript support?

Yes, jtcsv includes native TypeScript definitions in `index.d.ts`.

### How do I use jtcsv with TypeScript?

```typescript
import {
  csvToJson,
  jsonToCsv,
  CsvToJsonOptions,
  JsonToCsvOptions
} from 'jtcsv';

interface User {
  name: string;
  age: number;
}

const options: CsvToJsonOptions = {
  parseNumbers: true
};

const users = csvToJson(csv, options) as User[];
```

### Are error types available?

Yes:

```typescript
import {
  JtcsvError,
  ValidationError,
  SecurityError,
  ParsingError,
  FileSystemError,
  LimitError,
  ConfigurationError
} from 'jtcsv';

try {
  csvToJson(input);
} catch (error) {
  if (error instanceof ParsingError) {
    console.log(`Line ${error.lineNumber}: ${error.message}`);
  }
}
```

---

## Browser Usage

### Can I use jtcsv in the browser?

Yes, jtcsv works in modern browsers:

```javascript
import { csvToJson, jsonToCsv } from 'jtcsv/browser';
```

### Does jtcsv support Web Workers?

Yes, for heavy processing. JTCSV ships a worker pool and a deployable parser
worker asset. The worker file must be publicly served; ESM applications should
provide its URL explicitly.

```javascript
import { createWorkerPool } from 'jtcsv/browser/workers';

const pool = createWorkerPool({
  workerScript: '/assets/csv-parser.worker.js',
  workerCount: 2
});
const rows = await pool.exec('parseCSV', [csvText]);
pool.terminate();
```

Workers move work off the main thread but still buffer their input/result; this
is not bounded-memory File streaming. See [Browser Workers](/BROWSER_WORKERS).

### How do I download CSV in the browser?

```javascript
import { downloadAsCsv } from 'jtcsv/browser';

downloadAsCsv(data, 'data.csv');
```

For formula-sensitive exports, keep the default writer protection enabled and do
not treat the downloaded CSV as trusted input elsewhere.

---

## Troubleshooting

### "ValidationError: Input must be a string"

You're passing non-string data to `csvToJson`:

```javascript
// Wrong
csvToJson(123);
csvToJson(null);

// Correct
csvToJson('a,b\n1,2');
```

### "ParsingError: Unterminated quoted field"

Your CSV has an unclosed quote:

```csv
name,description
John,"This is a "broken" description
```

Fix by escaping quotes:

```csv
name,description
John,"This is a ""fixed"" description"
```

### Numbers are parsed as strings

Enable number parsing:

```javascript
csvToJson(csv, { parseNumbers: true });
```

### Wrong delimiter detected

Specify delimiter explicitly:

```javascript
csvToJson(csv, { delimiter: ';', autoDetect: false });
```

### Memory issues with large files

Use streaming instead of loading entire file:

```javascript
// Instead of
const data = csvToJson(fs.readFileSync('huge.csv', 'utf8'));

// Use streaming
const stream = createCsvToJsonStream();
fs.createReadStream('huge.csv').pipe(stream);
```

### Excel shows garbled characters

Add BOM for UTF-8:

```javascript
const csv = jsonToCsv(data);
const csvWithBom = '\ufeff' + csv;
fs.writeFileSync('output.csv', csvWithBom, 'utf8');
```

Or use streaming which adds BOM by default:

```javascript
await saveJsonStreamAsCsv(input, 'output.csv', { addBOM: true });
```

---

## Still Have Questions?

- [GitHub Issues](https://github.com/Linol-Hamelton/jtcsv/issues)
- [API Documentation](./api/index.html)
- [Examples](https://github.com/Linol-Hamelton/jtcsv/tree/main/examples)
