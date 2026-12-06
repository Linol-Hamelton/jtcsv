# Public Benchmarks

## Correctness Before Ranking

The December2026 baseline revision replaces the earlier comparison that mixed
compact arrays, objects and different automatic type-conversion policies. Those
older rankings are not evidence of equivalent work and must not be used in
product claims.

The competitive runner is `scripts/bench-vs-competitors.js`, built artifacts
first. It compares jtcsv, Papa Parse, csv-parse and fast-csv with an explicit
common output contract. Every timed result must match deterministic expected
records; missing dependencies, parser errors and wrong output fail the run.
Compact-array mode is not compared with object output as if the work were equal.

Every timed adapter includes the same full-cell empty-string-to-null projection.
All other cells remain strings, including leading-zero identifiers, large numeric
identifiers, `false` and the literal `null`. This is parse/collection plus an
equivalent projection, not an isolated tokenizer microbenchmark. Trimming and
automatic numeric/boolean coercion are disabled for all competitors.

Fixtures cover plain records, quoted/multiline Unicode data, and wider records
with identifier/empty-value cases. They are synthetic, representative regression
inputs, not claimed to be customer data or a market-wide sample.

## Reproduce A Run

```bash
npm run build
npm run benchmark:vs:quick
```

Use the full `npm run benchmark:vs` profile for larger datasets. Record the
exact Node version, architecture, parser versions, fixture shape, byte size,
iterations and whether GC is exposed. Do not mix results across different
methodology revisions or compare typing/repair/validation-enabled input with
unvalidated string parsing.

For a reproducible medium-size baseline without changing environment variables:

```bash
node scripts/bench-vs-competitors.js --rows=100000 --iterations=3
```

The recorded pre-optimization local run on6December2026 uses15 cases, Node24.20.0/Windowsx64,
and the AMD Ryzen95950X. Detailed local values and caveats are in `audit.md`;
the generated report also records the source/output build fingerprints. This
baseline is not a published npm-release claim: package versions have not yet
been increased, and local build hashes distinguish the modified5.0.0 source.

The runner emits the chart-compatible `benchmarks/results.json` and a detailed
`benchmarks/comparison.json` report. The competitive workflow uploads both;
chart publication is separate from measurement and is not proof of correctness.
These are local/generated artifacts, not checked-in universal performance claims.

## Interpret Memory Correctly

Each parser/fixture is isolated in a child process. Reported process peak RSS
includes the Node runtime, loaded parser, generated input, warmup and retained
results. It is not exact per-call allocation or a guaranteed memory ceiling.
Retained heap and whole-process peak RSS answer different questions; do not
subtract a sample and call the difference total parser memory.

Elapsed timing includes the documented equivalent output work. Correctness
checks run outside its measurement. Repeat on the deployment hardware before
optimizing; a faster local median does not establish a universal winner.

The pre-optimization measured fastPath profile helps plain and wide-empty fixtures, while the
quoted-multiline workload does not benefit and Papa Parse is faster in that
run. Its escaped quotes intentionally select JTCSV's safe standard fallback.
Do not label the profile as proof that the optimized engine ran for every input,
or change option/validation defaults just to make its timing smaller.

## Verify An Optimization Against A Preserved Build

Before changing the parser, preserve its completed `dist` directory with its
`.jtcsv-build.json` in a separate parent directory. Do not copy a partial build
or change its files. After building the changed source, run:

```bash
node scripts/bench-parser-change.js --baseline-dist=/absolute/path/to/baseline/dist --rows=100000 --iterations=5
```

The baseline directory must be named `dist` and differ from the current one.
The paired runner checks both artifact fingerprints, current-source freshness,
complete expected values/hashes and process metadata. It executes baseline then
current in fresh sequential GC-enabled children for each fixture/fastPath flag,
and refuses results if either build changes during the run. The report is
`benchmarks/parser-change.json` with raw samples, medians, hashes and memory.
Preserved baseline source is unavailable to this runner: its source hash is
recorded, not independently verified. Keep the corresponding revision/patchset
and machine conditions if results will be published.

The final6December2026 slice-based record/tokenizer run uses five samples and
100k rows. Quoted-multiline standard median moved255.36→164.35ms (35.64%)
and peak whole-process RSS312.91→302.44MiB on that run. Other profiles and caveats
are recorded in `audit.md`. Fixed baseline/current order can retain machine
drift; repeat/reverse order when a small difference matters. No global memory
reduction is claimed: the wide-empty process peak increased slightly in this run.
The plain fastPath profile changed despite its hot path being largely unchanged;
its varying medians across runs are a reminder of GC/warmup/machine noise, not
evidence that every profile benefits from the standard-parser optimization.

Correctness review rejected an initial faster version whose returned substring
retained unrelated input. The accepted version detaches field storage, and a
forced-GC regression keeps only a20-character field while releasing a2MiB later
payload, both within the same record and in a later record. The copy strategy is
verified on Node18/V8 10.2 and Node24/V8 13.6; ECMAScript does not specify backing
storage or flattening, so retain these runtime memory regressions as engines change.
Seeded historical-oracle tests cover escaped quotes, legacy escaping,
unusual delimiters, physical error locations and Unicode whitespace. Correct
memory ownership and data fidelity take precedence over a faster microbenchmark.

## Other Gates

`verify:import:load` separately tests the bounded streaming inspector, retained
previews and cancellation cleanup under a fixed Node heap. It is not a
head-to-head parser speed comparison. `verify:browser:real` separately tests
real browser/UI/worker behavior; Node timings do not predict UI responsiveness.

The older `benchmark.ts` remains historical tooling with a different methodology.
Do not combine its numbers or January tables with the revised comparison.
