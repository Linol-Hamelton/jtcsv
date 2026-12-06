# JTCSV ExcelJS Security Backport

`jtcsv-exceljs@4.4.0` is a separately maintained MIT Node security backport of
official ExcelJS 4.4.0, not an upstream ExcelJS release. It is prepared locally
for its first npm publication; name availability does not prove registry access.

```js
const ExcelJS = require('jtcsv-exceljs');
const workbook = new ExcelJS.Workbook();
const sheet = workbook.addWorksheet('Data');
sheet.addRow(['id', 'name']);
sheet.addRow(['001', 'Alice']);
const buffer = await workbook.xlsx.writeBuffer();
```

The engine retains Node >=18.17 workbook, CSV and `ExcelJS.stream.xlsx`
reader/writer APIs. For the adapter, use `require('jtcsv-excel').ExcelJS` to get
this exact module. An independent official `exceljs` import is a different
module; browser `dist/*` bundles and arbitrary native-zlib controls are not shipped.

## Source And Changes

The package includes the original MIT license, `upstream.json` (175 upstream
files, official tarball integrity and source commit) and `backport.json` (five
reviewed modifications, ZIP adapter and exact dependencies). No stale compiled
upstream bundles are copied. Source provenance does not imply a verified npm
build attestation; registry evidence must be checked after publication.

- Replace Archiver's vulnerable ZIP dependency chain with pinned yazl 3.3.1.
- Replace UUID8 with built-in `crypto.randomUUID`.
- Use patched tmp 0.2.7 and bounded/lifecycle-safe reader temporary files.
- Preserve metadata order, queued worksheet order, dates/styles and error objects.
- Observe early destination/source errors and release compression resources on
  failure, cancellation or incomplete iteration.

ZIP options include `forceZip64`, `forceLocalTime`, `forceDosTimestamp`, `store`,
comments, watermarks and `zlib.level`. Unsupported entry/ZIP/zlib options reject
explicitly. ZIP64 beyond 65,535 entries, slow destination backpressure, images,
comments, shared strings and rich XLSX cross-loading have regression coverage.

## Maintenance And Release

Run the repository's `verify:excel-backport` and complete installed-package/audit
gates before a release. Source changes require review before deliberately updating
the backport manifest. Retain the original copyright/license and do not replace
reviewed dependencies merely to produce a zero-count audit.

Workbook protection uses hashing, not XLSX-content encryption. Apply application
input limits and authorization. A clean dependency audit is time-specific and
does not prove the absence of unknown vulnerabilities or certify arbitrary files.

No package was published by the local preparation task. Publication, registry
ownership, provenance, source commit and release tags require explicit approval.
