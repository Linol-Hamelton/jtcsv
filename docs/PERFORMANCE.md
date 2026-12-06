# Performance And Memory

## Measure The Actual Work

The previous January ranking mixed compact arrays, objects and different typing
policies. Its speedup and memory claims are withdrawn. Use the corrected
[benchmark methodology](./BENCHMARKS.md) and generated reports from the exact
build/runtime before making comparisons or changing a hot path.

Record byte size, rows/columns, quoting/multiline/Unicode content, output shape,
coercion/validation settings, warmup/iterations, parser versions and machine/runtime.
Verify complete results before interpreting a timing. A parser that drops data
is not a faster equivalent implementation.

## Pick An API By Its Memory Contract

| API | Input / Result | Important Limit |
|---|---|---|
| `csvToJson` | Loaded string to full result | Input and output remain resident |
| `csvToJsonIterator` | Loaded string to iterator | Does not make file loading incremental; whole-result hooks may buffer |
| Node Transform parser | Incremental input and records | Downstream must respect backpressure and avoid accumulating all rows |
| `inspectCsv` | Loaded string to bounded report | Input is already resident, preview is not the full import |
| `inspectCsvStream` | File/Blob/Web/AsyncIterable to bounded report | One current record, preview/errors and upstream chunk still consume memory |
| Worker conversion | Batch work off the main thread | Input/result transfer and worker startup have overhead; not bounded streaming |

Use record/field/preview/error budgets appropriate to the application. An
arbitrary producer can allocate a giant chunk before passing it to the inspector;
its `chunkSize` option cannot undo that allocation. File/Blob slicing is controlled
by the inspector. Cancellation requires cooperation from external asynchronous I/O.

## Existing Fast Paths

Fast paths are implementation choices, not a promise that every option runs in
parallel or optimized mode. Strict structure, schemas, heterogeneous columns,
global limits and some transforms intentionally select a safe sequential route.
Unsupported explicit chunking is rejected instead of silently ignored.

Keep output contracts identical when comparing fast and standard paths. Compact
arrays avoid some object construction, but an application needing objects must
include that transformation in its end-to-end cost.

Do not add caches, object pooling or another parser implementation solely to
improve a synthetic timing. First establish a bottleneck on representative data,
then run correctness, security, cleanup and supported-option parity checks.

## Reproducible Quality Gates

The December2026 standard-parser optimization copies record/field runs rather
than concatenating every code unit. Returned values are detached from unrelated
input storage; a superficially faster slice-only version failed the retained-heap
review and was not accepted. The paired before/after runner and runtime memory
regressions are described in [BENCHMARKS](./BENCHMARKS.md).

```bash
npm run build
npm run size
npm run verify:import:load
npm run verify:browser:real
```

The load gate executes generated input, retained large previews, adversarial
limits and repeated abort/cleanup under a fixed128MiB Node heap. Its larger
profile is `npm run verify:import:load -- --input-mib=128 --iterations=200`.
This is not a128MiB RSS guarantee: native buffers, runtime and allocator overhead
contribute to RSS, and sampled peaks do not capture every instant.

The real-browser gate runs Chromium, Firefox and WebKit using native files,
streams and workers. A timer must advance during large-file inspection, and
cancelled/disposed framework operations must not publish stale state. This is
distinct from Node throughput and does not certify every mobile device/browser.

## Import Cost And Dependencies

Use dedicated entries instead of the full barrel when appropriate. `npm run size`
includes transitive local modules and gzip costs, not just tiny entry stubs.
Browser applications should use `/browser`, `/import` or `/import/stream` rather
than accidentally pulling a Node entry into their bundle.

Core conversion has no mandatory third-party runtime dependencies. The CLI's
optional globbing dependency installs by default unless omitted. Excel is a
separate package/engine with separate runtime dependencies; browser test tooling
is development-only.

## Interpretation Limits

Current gates provide repeatable regression evidence, not universal performance
superiority, exhaustive customer validation or an hours-long deployment soak.
Validate customer fixtures with consent and repeat measurements on the target
hardware before publishing performance claims or tuning concurrency defaults.
