<p align="center">
  <img src="https://raw.githubusercontent.com/Linol-Hamelton/jtcsv/main/docs/public/logo-wordmark.svg" alt="jtcsv" width="360" />
</p>

# jtcsv — JSON ↔ CSV toolkit for Node.js and browser

[![npm version](https://img.shields.io/npm/v/jtcsv)](https://www.npmjs.com/package/jtcsv)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Core Dependencies](https://img.shields.io/badge/core-no%20mandatory%20third--party%20runtime%20deps-brightgreen.svg)](https://www.npmjs.com/package/jtcsv)
[![Measured Sizes](https://img.shields.io/badge/bundles-measured-blue.svg)](#subpath-imports-tree-shaking)
[![Checked Benchmarks](https://img.shields.io/badge/benchmarks-checked%20outputs-blue.svg)](https://github.com/Linol-Hamelton/jtcsv/blob/main/docs/BENCHMARKS.md)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/Linol-Hamelton/jtcsv/badge)](https://scorecard.dev/viewer/?uri=github.com/Linol-Hamelton/jtcsv)
[![TypeScript strict](https://img.shields.io/badge/TypeScript-strict%20clean-3178c6.svg)](https://github.com/Linol-Hamelton/jtcsv/blob/main/.strict-baseline.json)
[![Coverage](https://img.shields.io/badge/coverage-scope%20documented-blue.svg)](https://github.com/Linol-Hamelton/jtcsv/blob/main/audit.md)

**JSON ↔ CSV in Node and the browser, checked import diagnostics and incremental inspection. No mandatory third-party runtime dependencies in core.**

Documentation: **https://jtcsv.online** · npm: **https://www.npmjs.com/package/jtcsv**

This source is prepared for **6.0.0**, not yet published. Read the

[6.0 upgrade notes](CHANGELOG.md#600) before upgrading from 5.x. Registry badges
show published versions; they do not prove this local candidate is available.

```bash
npm install jtcsv
```

This installs the published release. To try the prepared 6.0 APIs before npm
publication, install the reviewed `jtcsv-6.0.0.tgz` from the staged release directory
in an isolated project. See [RELEASING.md](RELEASING.md) for exact artifacts and checks.

```js
import { csvToJson, jsonToCsv } from 'jtcsv';

const csv  = jsonToCsv([{ id: 1, name: 'Alice' }, { id: 2, name: 'Bob' }]);
const rows = csvToJson(csv, { parseNumbers: true });
// rows: [{ id: 1, name: 'Alice' }, { id: 2, name: 'Bob' }]
```

That's a minimal conversion example. Read on for streaming, NDJSON/TSV,
worker threads, framework adapters, and the full subpath layout.

## Why jtcsv

- Check a CSV before accepting it: required effective columns, raw preview and
  bounded diagnostics without silently overwriting duplicate headers.
- Inspect File/Blob, Web Stream or Node input incrementally with cancellation,
  awaited progress and bounded retained preview. The preview is not a full import.
- Convert and export through Node/browser APIs, Node Transform streams, optional
  workers, NDJSON/TSV and a CLI with transactional file output.
- Spreadsheet formula protection is enabled on CSV writers. Parsing input is not
  a sanitizer or application authorization boundary.
- Use typed React/Vue workflows that cancel obsolete work and suppress stale
  results after replacement or disposal.

No universal speed or bundle-size superiority is claimed. Competitor benchmarks
validate equivalent outputs and isolate processes; quoted data and enabled
validation can choose different paths. See [methodology and limitations](docs/BENCHMARKS.md)
and run `npm run benchmark:vs` on the intended deployment hardware. Compare gzip
with gzip and include transitive modules before making a transfer-size claim.

## Subpath imports (tree-shaking)

Pay only for what you import. Each subpath has its own `package.json#exports`
entry point, so bundlers ship just the code you use.

| Import path           | Use case                              | Cost (gz, with deps) |
|-----------------------|---------------------------------------|---------------------:|
| `jtcsv/csv`           | CSV → JSON parse                      | ~22.1 KB             |
| `jtcsv/json`          | JSON → CSV serialize                  | ~14.9 KB             |
| `jtcsv/streams`       | Node Transform stream helpers         | ~15.5 KB             |
| `jtcsv/ndjson`        | NDJSON parse + emit                   | ~2.1 KB              |
| `jtcsv/tsv`           | TSV parse + emit (uses CSV core)      | ~35.1 KB             |
| `jtcsv/errors`        | error classes only                    | ~2.7 KB              |
| `jtcsv/import`        | Universal checked CSV preview         | ~4.6 KB              |
| `jtcsv/import/stream` | Universal incremental inspection      | ~6.9 KB              |
| `jtcsv` (full barrel) | Node toolkit                          | ~39.3 KB             |
| `jtcsv/browser`       | browser-safe full bundle              | ~20.0 KB ESM / ~20.7 KB UMD |
| `jtcsv/plugins`       | plugin manager                        | — (Node-only)        |
| `jtcsv/schema`        | schema validator                      | — (Node-only)        |

Approximate local candidate measurements; run `npm run size` for exact current
artifacts. These are standalone gzip import costs, not consumer-specific
tree-shaken bundles. Node `/csv` is not a browser-safe entry.

```js
// Smallest possible import — just what you need.
import { csvToJson } from 'jtcsv/csv';
import { jsonToCsv } from 'jtcsv/json';
import { createCsvToJsonStream } from 'jtcsv/streams';
```

## Quick recipes

The local Excel adapter now uses the separately maintained `jtcsv-exceljs`
security backport. It retains Node18 workbook/CSV/streaming classes while
removing the legacy Archiver/UUID dependency chain. Use
`require('jtcsv-excel').ExcelJS` for the raw engine; an independent official
`exceljs` import is not the same module. This Node-only engine and its first
release are not yet published. See [release assurance](./RELEASING.md) and
the adapter README for compatibility and source-provenance details.

### Parse a file (Node)
```js
import { readCsvAsJson } from 'jtcsv/csv';
const rows = await readCsvAsJson('./data.csv', { parseNumbers: true });
```

### Validate CSV structure before importing
```js
import { csvToJson } from 'jtcsv/browser'; // or 'jtcsv' in Node

const rows = csvToJson(csv, { delimiter: ',', strict: true });
```

`strict: true` rejects duplicate effective headers (including rename collisions)
and records with missing or extra fields instead of silently overwriting or
discarding values. Errors have `code: 'PARSING_ERROR'` and `lineNumber`;
field-count errors include `expected` / `actual` in Node and in browser
`error.details`. Strict errors identify the starting physical line of the
offending CSV record. The default remains permissive for compatibility.
This checks structure, not application-specific required columns or business rules.

### Inspect an import before accepting it
```js
// Same standalone entry in Node and browsers. No DOM, Node built-ins or worker required.
import { inspectCsv } from 'jtcsv/import';

const report = inspectCsv('id,name\n001,Alice\n002\n003,Carol,extra', {
  requiredColumns: ['id', 'name'],
  previewRows: 20,
  maxErrors: 100
});

console.log(report.valid);      // false: missing/extra fields reported, not discarded
console.log(report.errors);     // stable codes, physical line and column
console.log(report.preview);    // original decoded cells, including malformed row widths
console.log(report.data);       // valid mapped rows within the bounded preview only
console.log(report.meta);       // counts, headers and completeness/truncation flags
```

Inspection does not silently overwrite duplicate headers or guess how to repair
broken quotes. `renameMap` applies before required-column checks. Syntax errors
stop safely; ordinary field-count errors can be collected up to `maxErrors`.
The input is an already-loaded string, not a streaming File API. Preview and
diagnostic storage are bounded; inspect `meta.complete` before trusting the
result. `data` is a preview, **not the full import**, even when inspection scans
the whole string. Default values remain strings: leading-zero identifiers,
large integers and spreadsheet-protection apostrophes are not normalized away.
See [CSV import report options](./docs/api/csv.md#inspectcsv-csv-options) for limits.

### Inspect a file or stream incrementally
```js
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
// controller.abort() cancels an active inspection.
```

In Node, pass `createReadStream(path)` from `node:fs`. This API reads UTF-8 bytes
incrementally, handles split characters/quotes/CRLF, and does not call `file.text()`
or retain the full input. File/Blob slices default to64 KiB; the producer controls
its own chunk allocation for arbitrary streams. Retained memory depends on one
record, the configured preview and diagnostics, plus the source's pending chunk.
`onProgress` is awaited before pulling another chunk. Aborts, source failures,
invalid UTF-8 and callback failures reject; malformed CSV is returned as a report.
Generic asynchronous producers must cooperate with cancellation; a pending
external operation cannot be forcibly interrupted by an async iterator.

The returned `data` is still **a bounded preview, not the complete imported
dataset**. This additive API does not change older browser helpers that buffer
their whole input. See [stream inspection](./docs/api/csv.md#inspectcsvstream-source-options)
for cleanup and progress semantics.

### Stream a 1 GB file (Node)
```js
import { createReadStream } from 'fs';
import { pipeline } from 'stream/promises';
import { createCsvToJsonStream } from 'jtcsv/streams';

await pipeline(
  createReadStream('./big.csv'),
  createCsvToJsonStream({ parseNumbers: true }),
  async function* (rows) {
    for await (const row of rows) yield row;  // your per-row logic
  },
);
```

### Async iterator (lazy parse)
```js
import { csvToJsonIterator } from 'jtcsv/csv';

for await (const row of csvToJsonIterator(csv, { fastPathMode: 'compact' })) {
  console.log(row);
}
```

### Worker threads (opt-in, Node)
```js
import { csvToJsonAsync } from 'jtcsv';

// Parses across N worker threads when the input is large enough
// to amortize spawn overhead (~1 MB CSV / 20 K JSON rows). Sync fallback
// otherwise. workerCount: 0 = os.availableParallelism().
const rows = await csvToJsonAsync(bigCsv, {
  parseNumbers: true,
  useWorkers: true,
  workerCount: 4,
});
```

Async batch options are validated even below the worker threshold.
`onProgress` reports completed JSON records or original CSV UTF-8 bytes;
sequential fallback reports one completion event after success. Observers may
return a promise and are awaited. `chunkSize` controls worker task size only
and rejects with `ConfigurationError` when the selected conversion cannot
honor it; CSV chunk sizing requires an explicit delimiter or `autoDetect: false`.
Lazy generator output cannot use completion progress. `stream*Async` keeps
the streaming serializer/parser contract and
rejects worker options; use the batch async API for worker parallelism.

### Runtime Option Contracts

Supported non-default options are applied, not silently discarded. Unsupported
known modes below throw `ConfigurationError`. This is not a promise that every
option is meaningful on every API, or that arbitrary misspelled JavaScript keys
are checked. See the TypeScript declarations for each entry point.

| Option / behavior | Node batch / iterator | Node Transform streams | Browser batch / iterator / Web Streams |
|---|---|---|---|
| `strict`, header rename, number/boolean parsing | Supported | Supported | Supported |
| `schema` | Validates normalized, renamed fields before row transforms | Supported | Rejected; use explicit application validation |
| Row `transform`, `hooks.perRow`, row error recovery | Supported | Supported | Supported by CSV parsing |
| Whole-input hooks | Supported; iterator buffers when whole-result hooks require it | Rejected | Supported by buffered CSV parsing |
| Parser `fastPathMode` | Objects, compact, generator output | Objects only | Objects only |
| Delimiter cache | Supported | Explicit cache settings rejected | Explicit cache settings rejected |
| Legacy backslash dialect / quote repair | Supported with documented restrictions | Legacy dialect supported | Unsupported non-default modes rejected |
| JSON `template` / `renameMap` | Supported | First-row schema plus template | Supported |
| JSON `flatten` / array expansion | Supported | Flatten supported; `expand` rejected | Flatten and `expand` rejected |
| JSON fields appearing in later records | Global union of columns | Rejected unless template already declares them | Array: union; true iterable: rejected unless template declares them |
| `maxRows` / `maxRecords` | Hard limit errors | Hard limit errors | CSV: hard limit; JSON: existing truncation behavior retained |
| In-memory safety limits | Supported | Rejected; use record limits instead | Supported; input CSV still buffered |
| JSON quote normalization default | `false` | `false` | `true`; set `false` for lossless quoting |
| JSON output line endings | CRLF by default | LF, including trailing record terminator | Batch/iterator CRLF; Web Stream LF unless explicitly configured |

Older browser File/CSV Web Stream helpers currently buffer input before parsing;
moving parsing to a worker does not make it bounded-memory streaming. Node
iterators accept an already-loaded string; use Node Transform streams for
incremental file input, or `jtcsv/import/stream` for incremental import inspection.

### Browser
```html
<script src="https://cdn.jsdelivr.net/npm/jtcsv/dist/jtcsv.umd.js"></script>
<script>
  const csv = jtcsv.jsonToCsv([{ a: 1 }]);
</script>
```
or as ESM module:
```js
import { csvToJson, parseCsvFile } from 'jtcsv/browser';
```

### CLI
```bash
npx jtcsv csv-to-json data.csv --output data.json
npx jtcsv json-to-csv data.json --delimiter ";" --output out.csv
npx jtcsv csv-to-ndjson large.csv output.ndjson --stream
npx jtcsv --help
```

## Migrating to jtcsv

```bash
# Automated codemod — rewrites imports + Papa.parse / Papa.unparse calls.
npx jtcsv-codemod papaparse "src/**/*.{js,ts,tsx}"
```
See [`jtcsv-codemod`](packages/jtcsv-codemod/) and the manual
migration guides in `docs/MIGRATION_PAPAPARSE.md` and
`docs/MIGRATION_CSVTOJSON.md`.

## Companion packages

Published and installable today:

| Package | | |
|---------|---|---|
| [`jtcsv-react`](https://www.npmjs.com/package/jtcsv-react) | React hooks + components | `npm i jtcsv-react` |
| [`jtcsv-vue`](https://www.npmjs.com/package/jtcsv-vue)     | Vue composables          | `npm i jtcsv-vue`   |
| [`jtcsv-excel`](https://www.npmjs.com/package/jtcsv-excel) | XLSX import / export     | `npm i jtcsv-excel` |
| [`jtcsv-codemod`](https://www.npmjs.com/package/jtcsv-codemod) | papaparse / csvtojson migration | `npx jtcsv-codemod` |

The names are unscoped on purpose: the `@jtcsv` npm scope belongs to an
unrelated account, so the whole sibling ecosystem ships as `jtcsv-*`.

Current local adapter development adds the headless `useCsvImport` workflow to
both React and Vue: checked preview/diagnostics, progress, cancel/reset, latest
operation wins and unmount cleanup. The prepared React/Vue2.0.0 releases require
core6.0.0 and are not yet published. See the [React recipe](packages/jtcsv-react/README.md#checked-csv-import)
and [Vue recipe](packages/jtcsv-vue/README.md#usecsvimportoptions).
The Vue adapter now requires Vue3.5.42 or newer in the 3.x line for its patched
server renderer; older Vue3.3/3.4 are not a security-supported configuration.

### P1 Assurance

`npm run verify:p1` verifies built artifacts, bounded-memory import/load/abort
workloads and actual Chromium, Firefox and WebKit workflows. Install development
dependencies and pinned browser binaries before running it:

```bash
node node_modules/playwright/cli.js install chromium firefox webkit
npm run build
npm run verify:p1
```

The browser gate checks native File/Blob UTF-8, chunk limits, malformed input,
timer cancellation, UI timer responsiveness, real workers and mounted React/Vue
import lifecycles. Missing browsers, console warnings/errors and failed assertions
are failures, not silent skips. Playwright is a development-only dependency;
this tooling does not change the core runtime dependency boundary.

The load gate runs built code under a 128 MiB Node heap with generated input,
retained previews and repeated cancellation cleanup. The larger bounded profile is
`npm run verify:import:load -- --input-mib=128 --iterations=200`.
It reports measured memory/CPU/time, not universal throughput claims or an RSS
ceiling. CI and explicit stable/beta release commands include the new gates.

### Server adapters — in development, not yet on npm

These live in this repo and are covered by tests, but are **not
published**, so `npm install` will not resolve them. Track progress in
[`docs/ECOSYSTEM_RENAMES.md`](docs/ECOSYSTEM_RENAMES.md).

| Planned package  | Framework                                    | Source                                          |
|------------------|----------------------------------------------|-------------------------------------------------|
| `jtcsv-express`  | Express ^4 \|\| ^5                           | [`plugins/express-middleware/`](plugins/express-middleware/) |
| `jtcsv-fastify`  | Fastify ^4 \|\| ^5                           | [`plugins/fastify-plugin/`](plugins/fastify-plugin/) |
| `jtcsv-nextjs`   | Next.js ^13 \|\| ^14 \|\| ^15                | [`plugins/nextjs-api/`](plugins/nextjs-api/)    |
| `jtcsv-hono`     | Hono ^4                                      | [`plugins/hono/`](plugins/hono/)                |
| `jtcsv-nestjs`   | NestJS ^9 \|\| ^10 \|\| ^11                  | [`plugins/nestjs/`](plugins/nestjs/)            |

Angular, Svelte, SvelteKit, Nuxt, Remix and tRPC stay as copy-paste
recipes in [`examples/frameworks/`](examples/frameworks/) — open an issue
if any deserves a published wrapper.

## Documentation

| Topic                        | Doc                                |
|------------------------------|------------------------------------|
| 5-minute getting started     | [docs/GETTING_STARTED.md](docs/GETTING_STARTED.md) |
| Decision tree (which API?)   | [docs/API_DECISION_TREE.md](docs/API_DECISION_TREE.md) |
| Canonical names + aliases    | [docs/API_CANONICALIZATION.md](docs/API_CANONICALIZATION.md) |
| Errors reference             | [docs/ERRORS.md](docs/ERRORS.md)   |
| Troubleshooting              | [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md) |
| 10 practical recipes         | [docs/recipes/index.md](docs/recipes/index.md) |
| Schema validator             | [docs/SCHEMA_VALIDATOR.md](docs/SCHEMA_VALIDATOR.md) |
| Browser API + Web Workers    | [docs/BROWSER.md](docs/BROWSER.md), [docs/BROWSER_WORKERS.md](docs/BROWSER_WORKERS.md) |
| CLI usage                    | [docs/CLI.md](docs/CLI.md)         |
| Plugin system                | [docs/PLUGINS.md](docs/PLUGINS.md), [docs/PLUGIN_AUTHORING.md](docs/PLUGIN_AUTHORING.md) |
| Public benchmarks            | [docs/BENCHMARKS.md](docs/BENCHMARKS.md) |
| Migration from papaparse     | [docs/MIGRATION_PAPAPARSE.md](docs/MIGRATION_PAPAPARSE.md) |
| Framework integrations       | [docs/integrations/](docs/integrations/) |

## Status

The current published npm release is 5.0.0 (4 September 2026). This source and
the documentation site describe the prepared **6.0.0** candidate, which has not
been published. Development prioritizes checked imports, lossless conversion and
reliable package delivery. The evidence and roadmap are tracked in
[`JTCSV_perfection_checklist.md`](JTCSV_perfection_checklist.md); release
readiness and remaining external conditions are in
[`audit.md`](audit.md) and [`RELEASING.md`](RELEASING.md). No aspirational
adoption or performance numbers are quoted in this README.


## Development

```bash
npm ci
npm run build                  # rollup + tsc declarations; required by built-artifact tests
npm test                       # full suite
npm run benchmark:vs:quick     # head-to-head bench (10 K only)
npm run size                   # bundle-size gate
npm run tsc:check              # typecheck (non-strict)
npm run tsc:check-strict:count # strict ratchet (regression gate)
```

Release versions are prepared locally; publishing is a separate authorized step.
See [RELEASING.md](RELEASING.md) for the six-package dependency order, quality
gates and npm trusted-publisher requirements. Changesets manages later intents,
but no automatic publication follows an ordinary push:

```bash
npm run build
npm run prepublishOnly
npm run verify:p1
npm run release:prepare  # local tarballs and ordered release-plan.json; never publishes
```

Linux validation (Docker):
```bash
docker run --rm -v /path/to/jtcsv:/work -w /work node:20 bash -lc "npm ci && npm test"
```

## License

MIT. See [`LICENSE`](LICENSE).
