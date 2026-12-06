# API Decision Tree

Use this guide to pick the right CSV -> JSON API depending on where your data lives and how big it is.

## Mermaid decision tree
```mermaid
flowchart TD
  A[I need to convert data] --> B{What format do you have?}
  B -->|CSV| C{Where is the CSV?}
  B -->|JSON| J{How big is it?}
  J -->|Small or medium| J1[jsonToCsv(data, options)]
  J -->|Large or streaming| J2[createJsonToCsvStream(options)]
  C -->|CSV string in memory| C1[csvToJson(csv, options)]
  C -->|Node file path| D{File size?}
  C -->|Browser File or Blob, need validation| C3[inspectCsvStream(file, options)]
  C -->|Browser File, need all parsed rows| C2[parseCsvFile / parseCsvFileStream]
  D -->|Small or known| D1[readCsvAsJson(filePath, options)]
  D -->|Large or unknown, full rows| D2[createCsvFileToJsonStream(filePath, options)]
  D -->|Large or unknown, checked preview| D3[inspectCsvStream(createReadStream(path), options)]
```

## Quick Decision

1) Do you already have a CSV string in memory?
- Yes -> `csvToJson(csv, options)`
- No -> go to 2

2) Do you have a file path on Node.js?
- Yes -> go to 3
- No (browser File/Blob) -> use `parseCsvFile(file, options)` or `parseCsvFileStream(file, options)`

3) Is the file small enough to load in memory?
- Yes -> `readCsvAsJsonSync(filePath, options)` / `readCsvAsJson(filePath, options)` (aliases: `csvToJsonFileSync`, `csvToJsonFile`)
- No / unknown -> go to 4

4) Do you want streaming output (row-by-row)?
- Yes -> `createCsvToJsonStream(options)` / `createCsvFileToJsonStream(filePath, options)` (aliases: `csvToJsonStream`, `csvFileToJsonStream`)
- No -> `streamCsvToJson(csv, options)` to keep memory bounded

## Common Scenarios

- Small CSV string -> `csvToJson`
- Large CSV string but you want lazy processing -> `csvToJsonIterator`
- Node.js file path -> `readCsvAsJsonSync` / `readCsvAsJson` (aliases: `csvToJsonFileSync`, `csvToJsonFile`)
- Large file (Node.js) -> `createCsvFileToJsonStream` (alias: `csvFileToJsonStream`)
- Browser File/Blob -> `parseCsvFile` (buffered) or `inspectCsvStream` (incremental report)
- Browser + huge CSV -> `inspectCsvStream` for checked preview; workers only move work off the main thread
- Validate a loaded CSV string -> `inspectCsv` (bounded preview, not full import)

## Notes

- `csvToJsonIterator` is lazy over a string, so the CSV is still fully in memory.
- `inspectCsv`/`inspectCsvStream` return a bounded preview and diagnostics; they
  do not return the complete imported dataset.
- Streaming APIs (`createCsvToJsonStream`, `createCsvFileToJsonStream`) keep
  memory bounded by the current record and downstream backpressure.
- Compact arrays (`fastPathMode: 'compact'`) and objects are different output
  contracts; do not compare them as equivalent work.
- For JSON -> CSV, use `jsonToCsv` (string) or `createJsonToCsvStream` (streaming).
