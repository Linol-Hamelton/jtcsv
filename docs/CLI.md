# JTCSV Command Line Interface

## Install
```bash
npm install -g jtcsv
# or
npx jtcsv --help
```

## Usage
```bash
jtcsv <command> [options] <input> <output>
```

## Commands
### json-to-csv
```bash
jtcsv json-to-csv input.json output.csv
```

### csv-to-json
```bash
jtcsv csv-to-json input.csv output.json
```

### save-json
Save JSON to a file (pretty printing optional).
```bash
jtcsv save-json input.json output.json --pretty
```

### preprocess
Preprocess JSON with deep unwrapping.
```bash
jtcsv preprocess input.json output.json --max-depth=3 --unwrap-arrays
```

### stream
```bash
jtcsv stream json-to-csv input.ndjson output.csv
jtcsv stream csv-to-json input.csv output.json
jtcsv stream file-to-csv input.ndjson output.csv
jtcsv stream file-to-json input.csv output.json
```

The JSON input for streaming must be NDJSON: one object per nonblank physical
line, with consistent top-level keys and scalar/null/array field values. JSON
arrays, pretty multiline JSON and nested object fields are rejected rather than
partially converted. Use ordinary `json-to-csv` for those inputs. Stream commands
reject `-` paths and JavaScript-file `--transform`; JSON streaming also rejects
unsupported `--flatten`, `--normalize-quotes` and `--schema` options. CSV stream
parsing uses the library parser and preserves quoted multiline cells.

### Safe File Outputs

File conversions stage results in an exclusive randomly named sibling file and
rename only after conversion completes. Parser, transform, write and rename
errors preserve an existing destination and clean the temporary file. Same
input/output paths are supported. Standard stdout output is not atomic.

Batch atomicity is per file: successful files can commit even if a different
file fails. The command waits for started jobs and exits nonzero on any failure.
Output collisions with another input or duplicate output basenames are rejected.
Atomic rename is not an `fsync`/power-loss durability guarantee; forced process
termination can leave a temporary file.

### batch
```bash
jtcsv batch json-to-csv "data/*.json" output/
jtcsv batch csv-to-json "data/*.csv" output/
jtcsv batch process "data/*" output/
```
You can also use flags instead of positional args:
```bash
jtcsv batch json-to-csv --pattern="data/*.json" --output-dir="output/"
```
`batch process` converts JSON and CSV files in the same folder. Non-CSV/JSON files are skipped.

### tui
```bash
jtcsv tui
```

### help / version
```bash
jtcsv help
jtcsv --help
jtcsv --version
```

## Options
### Conversion options
- --delimiter=CHAR (default: `,` on write; auto-detected on read)
- --auto-detect / --auto-detect=false
- --candidates=LIST (comma-separated, default: ;,\t,|)
- --no-headers
- --parse-numbers
- --parse-booleans
- --no-trim
- --no-fast-path
- --fast-path-mode=objects|compact
- --rename=JSON
- --template=JSON
- --no-injection-protection
- --no-rfc4180 (writing: LF instead of CRLF; reading: a backslash escapes the next character)
- --max-records=N
- --max-rows=N
- --pretty

### Preprocess options
- --max-depth=N
- --unwrap-arrays
- --stringify-objects

### Streaming options
- --chunk-size=N
- --buffer-size=N
- --add-bom

### Batch options
- --recursive
- --pattern=GLOB
- --output-dir=DIR
- --overwrite
- --parallel=N

### General options
- --silent
- --verbose
- --debug
- --dry-run

### Validation And Transforms
- --schema=JSON
- --transform=JS

Ordinary conversion commands apply schemas/transforms where supported. Streaming
JavaScript-file transforms and JSON-stream schemas are explicitly rejected.
Do not treat an unsupported option as a silently ignored placeholder.

## Examples
```bash
jtcsv csv-to-json data.csv output.json --parse-numbers --auto-detect
jtcsv json-to-csv data.json output.csv --delimiter=,
```
