# jtcsv-codemod

## 0.3.0

Prepared locally; not yet published.

- Upgrade jscodeshift to ^17.4.0, removing obsolete glob/temp/rimraf chains.
- Declare Node >=18.17.0 and verify real CLI dry-run, transforms and ESM import.
- Ship only reviewed Papa Parse and csvtojson migrations; inspect TODO markers
  and application behavior manually. A transform is not full API equivalence.
- Validate Papa migrations before changing imports. Unsupported options, callback
  flows, dynamic option objects and unsupported binding patterns preserve the
  entire original file with one idempotent review TODO, including mixed-call files.
- Require static `header: true` and direct `.data` access for parse migrations;
  preserve result envelopes and headerless array rows for manual migration.
- Stop forwarding unsupported dialect options or dropping callbacks. Only static
  headers, single-character delimiters and `dynamicTyping: false` are accepted;
  Papa's full dynamic typing is not equivalent to jtcsv's number parsing.
- Preserve parser whitespace with `trim: false`, map unparse headers separately,
  import only used helpers and avoid binding collisions with fresh aliases.
- Replace option-equivalence promises with explicit migration boundaries and
  regression coverage for skipped calls, imports, callbacks and mixed files.
- Preserve csvtojson Promise flows with `csvToJsonAsync` for direct `fromString`
  calls and `readCsvAsJson` for direct `fromFile` calls, retaining normal
  `.then`/`.catch`/`.finally` tails instead of calling `.then` on a row array.
- Restrict csvtojson options to static single-character delimiters, boolean trim,
  `noheader: false` and `checkType: false`. Unsupported options, streams, events,
  subscriptions and binding patterns preserve the whole original file with a
  review TODO; callbacks, options and async row backpressure are never discarded.
- Add real-runtime Promise and whitespace regression tests for converted code.

## 0.2.0

Previously published package version.
