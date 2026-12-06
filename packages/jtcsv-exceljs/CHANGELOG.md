# jtcsv-exceljs

## 4.4.0

First local stable release candidate of the JTCSV Node security backport;
not an upstream release and not yet published.

- Pin official ExcelJS 4.4.0 source and MIT license; verify all 175 source files,
  immutable inventory and explicit five-file patchset plus ZIP adapter.
- Replace Archiver with yazl 3.3.1, UUID8 with Node crypto and use tmp 0.2.7.
- Preserve raw workbook/CSV/streaming APIs on Node 18.17+ with ZIP64 and rich
  workbook fidelity; do not ship stale browser bundles.
- Fix early error propagation, cancellation/temp-file/native-compression cleanup
  and worksheet metadata/order handling.
- Require matching reviewed source and audited installed artifact checks.
