---
layout: home

hero:
  name: jtcsv
  text: CSV and JSON, checked before use.
  tagline: Bounded import previews, streaming inspection, Node and browser APIs. No mandatory third-party runtime dependencies in core.
  actions:
    - theme: brand
      text: Get started
      link: /GETTING_STARTED
    - theme: alt
      text: Import diagnostics
      link: /api/csv#inspectcsv-csv-options
    - theme: alt
      text: View on GitHub
      link: https://github.com/Linol-Hamelton/jtcsv

features:
  - title: Check CSV before importing
    details: >
      `inspectCsv` and `inspectCsvStream` report duplicate headers, missing or
      extra fields, required effective columns and raw preview cells with stable
      diagnostics. The preview is bounded, not the full imported dataset.
  - title: Real incremental inspection
    details: >
      Read File/Blob, Web Streams or Node input incrementally with UTF-8 across
      chunk boundaries, awaited progress, cancellation and explicit cleanup.
  - title: Spreadsheet-safe exports
    details: >
      CSV writers neutralize recognized formula prefixes by default. Parsing
      untrusted input is separate from application authorization and validation.
  - title: Node and browser surfaces
    details: >
      Sync/async conversion, Node Transform streams, worker helpers, NDJSON/TSV,
      CLI and checked import entries. Unsupported options fail explicitly instead
      of silently changing behavior.
  - title: Measured, not assumed
    details: >
      Benchmark fixtures validate complete equivalent output before timing.
      Compare gzip with gzip, include transitive modules and measure on your
      deployment hardware. No universal "fastest" claim.
  - title: Release assurance
    details: >
      Installed-tarball checks, external TypeScript consumers, real Chromium,
      Firefox and WebKit, bounded load tests and production dependency audits
      are release gates. They are not proof of the absence of unknown defects.
---

::: warning Upgrading to 6.0
Core **6.0.0** was published on 7 December 2026. Check the
[npm package](https://www.npmjs.com/package/jtcsv) and
[changelog](https://github.com/Linol-Hamelton/jtcsv/blob/main/CHANGELOG.md)
before upgrading. The 6.0 major includes migration-relevant option and type changes.
:::

## Start with the data contract

**Проверено на Node 22, 24 и 26** (tested on Node.js 22, 24 and 26).
The minimum remains Node 18.17.0. Node 18.17 and 20 stay in CI as legacy
compatibility checks; the current LTS checks cover 22, 24 and 26.

```js
import { inspectCsv } from 'jtcsv/import';

const report = inspectCsv(csvText, {
  requiredColumns: ['id', 'name'],
  previewRows: 20
});

if (!report.valid) {
  console.log(report.errors, report.meta.complete);
}
```

`report.data` is a bounded preview of valid rows, not a complete import. See
[CSV import options](/api/csv#inspectcsv-csv-options) for limits and error codes.

For incremental files and streams:

```js
import { inspectCsvStream } from 'jtcsv/import/stream';

const report = await inspectCsvStream(file, {
  requiredColumns: ['id'],
  signal: abortController.signal,
  onProgress: ({ bytesRead, done }) => updateProgress(bytesRead, done)
});
```

[Get started](/GETTING_STARTED) · [API reference](/API_INTRO) ·
[Benchmarks and limitations](/BENCHMARKS)
