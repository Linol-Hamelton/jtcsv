# jtcsv-codemod

[jscodeshift](https://github.com/facebook/jscodeshift) transforms that
migrate existing CSV-handling code to [jtcsv](https://www.npmjs.com/package/jtcsv).

```bash
npx jtcsv-codemod papaparse "src/**/*.{js,ts,tsx}"
npx jtcsv-codemod csvtojson "src/**/*.{js,ts,tsx}"
```

## Available transforms

| Transform   | From          | What it rewrites                                                                |
|-------------|---------------|----------------------------------------------------------------------------------|
| `papaparse` | `papaparse`   | supported direct calls and imports; unsafe files preserved with a review TODO   |
| `csvtojson` | `csvtojson`   | direct static `fromString`/`fromFile` Promise flows; unsafe files preserved     |

More transforms (`csv-parser`) are planned — open an issue or PR with a
code sample if you'd like one.

## papaparse → jtcsv

### Imports

```diff
- import Papa from 'papaparse';
+ import { csvToJson } from 'jtcsv';
```

```diff
- const Papa = require('papaparse');
+ const { jsonToCsv } = require('jtcsv');
```

Only the helpers used by supported calls are imported. Existing identifiers,
including names in nested scopes, are avoided with fresh import/binding aliases.

### Supported calls

Parsing requires an explicit static `header: true` and immediate `.data` access:

```diff
- const rows = Papa.parse(csv, { header: true, dynamicTyping: false }).data;
+ const rows = csvToJson(csv, { hasHeaders: true, parseNumbers: false, trim: false });
```

`trim: false` preserves Papa's whitespace behavior rather than adopting jtcsv's
trimming default. Headerless Papa rows are arrays, not jtcsv's generated-key
objects. Bare `Papa.parse(...)` returns a result envelope, not a row array.
Neither shape is silently rewritten.

```diff
- Papa.unparse(rows, { delimiter: ';' })
+ jsonToCsv(rows, { delimiter: ';' })
```

```diff
- Papa.unparse(rows, { header: false })
+ jsonToCsv(rows, { includeHeaders: false })
```

| Papa option       | jtcsv option       | Accepted static values                         |
|-------------------|--------------------|------------------------------------------------|
| `header` (parse)  | `hasHeaders`       | `true` only; required                           |
| `header` (unparse)| `includeHeaders`   | `true` or `false`                               |
| `dynamicTyping`   | `parseNumbers`     | parse only, `false` only                        |
| `delimiter`       | `delimiter`        | one literal character, not quote, CR or LF      |

`Papa.unparse(rows)` without options also converts. Inputs must be CSV strings
for parsing and arrays of row objects for serialization; the transform cannot
infer runtime input types. This is a migration starting point, not complete API
equivalence. Review malformed CSV handling, blank rows, field counts, delimiter
autodetection, serialization of values and jtcsv's default CSV-injection protection
against application fixtures before deploying. Generated imports target Node's
`jtcsv` entry; browser applications must review the `jtcsv/browser` entry manually.

### Skipped files

If **any** Papa call or reference is unsupported, the **entire file** is preserved
byte-for-byte except for one leading review comment. No options are dropped, no
calls are partially migrated, and the original Papa import remains available:

```js
// TODO(jtcsv-codemod): skipped file; unsupported or non-static option: complete. Original Papa import and calls preserved.
import Papa from 'papaparse';
Papa.parse(csv, { header: true, complete: onComplete });
```

Repeated runs do not add another skip comment. A script's hashbang stays first.

Skipped cases include callbacks and worker/download flows; `newline`, `quoteChar`,
`escapeChar`, `comments`, `skipEmptyLines` and every unrecognized option; options
variables, computed keys, spreads, methods and getters; and dynamic option values.
`dynamicTyping: true`, field maps and functions are skipped because `parseNumbers`
does not reproduce Papa's boolean/date typing. Missing or false parse headers,
result envelopes, aliases, named/namespace imports, destructured requires and
other Papa members also require manual migration. Only one default import or
direct `const Papa = require('papaparse')` binding per file is supported.

For `step`/`complete`, manually select Node Transform streams or the relevant
browser/async API, preserving callback error handling and completion semantics.

## csvtojson → jtcsv

### Imports

```diff
- import csv from 'csvtojson';
+ import { csvToJsonAsync } from 'jtcsv';
```

```diff
- const csv = require('csvtojson');
+ const { csvToJsonAsync } = require('jtcsv');
```

Only the used helpers (`csvToJsonAsync`, `readCsvAsJson`) are imported, with fresh
aliases when existing identifiers would conflict. A single default import or
direct unshadowed require binding is supported.

### Calls

```diff
- const rows = await csv().fromString(s);
+ const rows = await csvToJsonAsync(s);
```

```diff
- const rows = await csv().fromFile('a.csv');
+ const rows = await readCsvAsJson('a.csv');
```

The async function is intentional: `csvToJson` returns an array and would break
existing `.then(...)` chains. Normal `.then`, `.catch` and `.finally` call tails
remain in place:

```diff
- csv().fromString(s).then(consume).catch(handleError).finally(cleanup);
+ csvToJsonAsync(s).then(consume).catch(handleError).finally(cleanup);
```

### Supported static options

```diff
- csv({ noheader: false, checkType: false, delimiter: ';', trim: false }).fromString(s);
+ csvToJsonAsync(s, { hasHeaders: true, parseNumbers: false, parseBooleans: false, delimiter: ';', trim: false });
```

| csvtojson option | jtcsv option                    | Accepted static values                    |
|------------------|---------------------------------|-------------------------------------------|
| `noheader`       | `hasHeaders: true`              | `false` only                              |
| `checkType`      | `parseNumbers`, `parseBooleans` | `false` only; both emitted as `false`      |
| `delimiter`      | `delimiter`                     | one character, not quote, CR or LF        |
| `trim`           | `trim`                          | `true` or `false`                         |

Options can be omitted or supplied as one static object literal. `fromString`
and `fromFile` each require exactly one argument. Defaults retain headers, trim
whitespace and leave values as strings. `noheader: true` and `checkType: true`
are not translated because generated headers and coercion rules differ.

### Skipped files and manual review

Any unsupported csvtojson reference preserves the **whole file**, including the
original import and every call, with one idempotent leading
`// TODO(jtcsv-codemod): skipped file; ...` comment. No options or callbacks are
dropped. This includes mixed supported/unsupported files, unknown options,
dynamic option values, options variables, computed keys, spreads, methods,
getters, extra arguments, aliases, shadowed bindings and unsupported imports.

Streams, `.subscribe(...)`, event chains and preprocessing hooks are never
rewritten. Converting async row callbacks to `.on('data', ...)` would discard
backpressure and completion semantics, so select a streaming API and migrate
these flows manually, preserving options and error handling.

This is not full csvtojson equivalence. Review blank/empty records, empty input,
malformed rows, nested field names, duplicate headers, delimiter autodetection,
errors and file-reading behavior with application fixtures. Generated helpers
target the Node `jtcsv` entry. The transform does not infer runtime input types
or reproduce csvtojson's complete converter/event API.

## CLI flags

The CLI is a thin wrapper around `jscodeshift`. Anything after `--`
is passed straight through:

```bash
# dry-run (no writes, prints diff)
npx jtcsv-codemod papaparse src/ -- --dry --print

# only .ts and .tsx files
npx jtcsv-codemod papaparse src/ -- --extensions=ts,tsx
```

## Limitations

- Unsupported Papa patterns preserve the whole file with a review TODO; callbacks
  are never stripped to manufacture a synchronous migration.
- Web Workers (`Papa.parse(file, { worker: true })`) require deciding
  between `jtcsv/web-workers` and Node `worker_threads`; we don't guess.
- Comment placement varies slightly by jscodeshift version; review the
  diff before committing.

## Contributing

Source: `transforms/papaparse-to-jtcsv.js`.
Tests: `__tests__/papaparse-to-jtcsv.test.js` (jscodeshift's
`applyTransform` helper).

PRs welcome.
