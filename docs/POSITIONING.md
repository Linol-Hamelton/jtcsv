---
title: Positioning
description: "Where jtcsv fits: safe spreadsheet exports, explicit import validation, and Node/browser conversion."
---

# Positioning — jtcsv

> One source of truth for every public-facing claim made by jtcsv:
> who it's for, who it's not for, how it differs from the
> incumbents. The README hero, the npm description, the comparison
> table, and the marketing-rollout copy all derive from this file.

## In one sentence

> **jtcsv is the modern, TypeScript-native JSON ↔ CSV toolkit
> for Node and browsers that protects you against
> Excel formula injection by default.**

## The locked wedge

**Primary**: reliable spreadsheet export and explicit import validation, with
Node/browser entry points and no mandatory framework wrapper. The December
2026 audit found a real browser-export consumer who chose Papa Parse for
imports because jtcsv silently lost malformed CSV fields. See the
[evidence-backed roadmap](https://github.com/Linol-Hamelton/jtcsv/blob/main/JTCSV_perfection_checklist.md).

Subpath imports control what gets bundled, but do not establish a size win:
the current measured parser import is about 22 KB gzip for jtcsv versus about
9 KB gzip for Papa Parse. The old "half the bytes" claim incorrectly compared
gzip with minified bytes and is withdrawn. Re-measure both with the same tool
and workload before any new comparison. Node subpaths are not a substitute for
`jtcsv/browser` in a browser.

## Supporting evidence stack

In priority order — first three appear in the hero block, the rest
live in the deep-dive page linked from the comparison table.

### 1. Default-safe against CSV injection

`preventCsvInjection: true` is on by default. Cells whose first
non-whitespace character is `=`, `+`, `-`, or `@` (the Excel
formula-injection set, per [OWASP][owasp-csv]) get a leading
apostrophe added on write. Papa Parse has an opt-in `escapeFormulae` option;
csv-parse is a reader, so export protection is not its responsibility.

```js
import { jsonToCsv } from 'jtcsv';
jsonToCsv([{name: '=cmd|"/C calc"!A1'}]);
// → name\n"'=cmd|"/C calc"!A1"\n   (rendered as text in Excel)
```

[owasp-csv]: https://owasp.org/www-community/attacks/CSV_Injection

### 2. Three formats in one — CSV / NDJSON / TSV

A frontend project that imports CSV, exports NDJSON to an
analytics pipeline, and emits TSV to a downstream data-warehouse
spreadsheet adds **one** dependency, not three. Each subpath is
tree-shakable:

| Subpath           | Entry size (gz) | Real import cost (gz) |
| ----------------- | --------------: | --------------------: |
| `jtcsv/csv`       | ~0.6 KB         | ~22.1 KB |
| `jtcsv/json`      | ~2.2 KB         | ~14.9 KB |
| `jtcsv/streams`   | ~0.5 KB         | ~15.5 KB |
| `jtcsv/ndjson`    | ~2.1 KB         | ~2.1 KB |
| `jtcsv/tsv`       | ~3.2 KB         | ~35.1 KB |
| `jtcsv/errors`    | ~2.7 KB         | ~2.7 KB |
| `jtcsv/import`    | ~4.6 KB         | ~4.6 KB |
| `jtcsv/import/stream` | ~6.9 KB     | ~6.9 KB |

(*Real import cost* = entry file + transitive local modules that the entry pulls
in, gzip. Measured by `npm run size` for the prepared build. Consumer bundlers
may tree-shake differently; these are not competitor measurements.)

### 3. Migration codemod

`npx jtcsv-codemod papaparse 'src/**/*.{js,ts,tsx}'` rewrites a reviewed subset
of static Papa Parse calls to jtcsv. Calls with unsupported dialect/callback
options, dynamic option objects or non-`.data` result usage are left unchanged
with one TODO for manual review. It is a migration aid, not proof of behavioral
equivalence; verify generated code against your fixtures.

### 4. TypeScript-native

The source is `.ts`. Generated subpath declarations and maintained root/browser
declarations are shipped in the package. Consumer type tests must verify those
selected declarations, not just compile source. Strict-mode errors are tracked
by `.strict-baseline.json`; quote the latest actual check, not an old test count.

### 5. Core dependency boundary and release verification

Core conversion does not require third-party runtime dependencies. The CLI has
an optional globbing dependency, which npm installs by default unless omitted.
Do not call the entire install dependency-free.

On 7 December 2026, core6.0.0 and all five companion releases were checked:
their downloaded archives match the reviewed local bytes, with two registry
signatures verified per package and no `dist.attestations` provenance metadata.
Registry signatures and build provenance are different claims. Verify each
future release before claiming provenance; see `RELEASING.md`.

## When NOT to use jtcsv

This section is **non-negotiable** in the README comparison table.
The temptation to omit it is the temptation to write a marketing
blurb instead of an honest positioning.

- **You need a decade of battle-tested edge cases.** Use
  [`csv-parse`](https://www.npmjs.com/package/csv-parse). jtcsv is
  created in Jan2026. Its regression history is shorter. Rare encodings (UTF-16
  with BOM in a stream mid-chunk, custom row terminators, IBM-EBCDIC
  input) may bite you in ways csv-parse worked through in 2014.

- **You depend on `Papa.parse(file, { step, complete })` callback
  flow** with browser web-worker parsing. Use
  [`papaparse`](https://www.npmjs.com/package/papaparse). jtcsv's
  Node workers, browser worker pools and universal `inspectCsvStream` have their
  own contracts; they are not a drop-in implementation of Papa callbacks.

- **You're parsing CSV-like-but-not-CSV** — semi-structured logs,
  fixed-width files, line-protocol metrics. Use a parser meant for
  that format. jtcsv is RFC 4180 in spirit; fast-path mode assumes
  no quoted newlines unless the analyzer detects them.

- **You depend on the `@jtcsv/` npm scope** for some downstream
  reason. The scope is unavailable to this project; all sibling
  packages ship unscoped as `jtcsv-*` (e.g. `jtcsv-codemod`).

## Comparison matrix

| Capability                          | jtcsv 6.0 | papaparse 5.x | csv-parse 6.x | fast-csv 5.x |
| ----------------------------------- | ------------ | ------------- | ------------- | ------------ |
| Tree-shakable subpaths              | ✅ including `/import` | ❌ | ❌ | ❌ |
| Bundle (`csvToJson` only)           | ~22 KB gz | ~9 KB gz; do not compare its minified size with gzip | ~25 KB gz | ~7 KB gz |
| Checked import preview/diagnostics  | ✅ bounded reporter | parse errors/callbacks; app validation separate | parse errors; app validation separate | parse errors; app validation separate |
| CSV injection prevention by default | ✅ on writers | opt-in `escapeFormulae` | reader-only | reader-only |
| TypeScript-native source            | ✅ | JS + separate types | partial | partial |
| NDJSON support in same package      | ✅ | ❌ | ❌ | ❌ |
| TSV support in same package         | ✅ | ❌ | ❌ | ❌ |
| Worker threads (Node) opt-in        | ✅ supported routes | ❌ | ❌ | ❌ |
| Web Worker parsing (browser)        | ✅ pool + deployed worker asset | ✅ first-class | ❌ | ❌ |
| Migration codemod                   | ✅ conservative subset | ❌ | ❌ | ❌ |
| Verified build provenance           | not confirmed | verify release | verify release | verify release |
| Streaming parser                    | ✅ | ✅ | ✅ | ✅ |
| Sync parser                         | ✅ | ✅ | sync wrapper | ❌ |
| Age                                 | Created Jan2026 | Established | Established | Established |

**Honest tradeoff**: years 1-12 belong to papaparse and csv-parse.
jtcsv earns trust per-release, not per-decade. The bundle, security,
and ergonomic wins above are real today; the long-tail edge-case
coverage will accumulate.

[^pp]: Only like-for-like gzip measurements belong in a compressed transfer-size
  comparison. The earlier "half the bytes" claim compared JTCSV gzip with Papa
  Parse minified bytes and is withdrawn.

## Voice and tone

- **Numbers over adjectives.** Quote the current measured gzip cost and the
  exact command/build that produced it, not an old number copied across releases.
- **No trash talk.** Papaparse and csv-parse are excellent; the
  comparison table includes a row for what they do better.
- **Plain English.** No "blazing fast," no "next-generation," no
  "AI-powered," no "enterprise-grade." We're a CSV parser.
- **Russian docs welcome but English is canonical.** Migration
  guides and recipe pages may have RU-language siblings; the
  README, comparison table, and POSITIONING are English-first.

## Brand identity (locked Phase 1 Week 3, pending Phase 5 polish)

- **Name pronunciation**: "jay-tee-csv" (J as in JSON, T for
  toolkit). Some users will read it as "jot-csv" — both are fine.
- **Etymology**: J (JSON) ↔ T (toolkit) ↔ CSV.
- **Author identity**: Ruslan Fomenko (npm: `fomenkoruslan`,
  GitHub: `RuslanFomenko`). Repo currently under
  `Linol-Hamelton/jtcsv` — to be reconciled in Phase 5.
- **Logo**: TBD. SVG monogram from a free generator → designer
  iteration in Phase 5 Week 15. The hero block carries a `<picture>`
  tag with light/dark sources from day one; the asset behind that
  tag upgrades over time.
- **Domain**: `jtcsv.online` (GitHub Pages, custom domain configured).
- **Social handle**: not yet established. Do not claim a handle the project does
  not actively use.

## What this positioning explicitly does NOT claim

- "Fastest in the niche." Benchmarks are workload-dependent and may choose a
  safe fallback. Validate equivalent outputs and measure on target hardware.
- "Most features." Competing libraries have broad option surfaces. jtcsv focuses
  on checked import, streaming inspection and practical Node/browser workflows.
- "Production-ready for safety-critical systems." Validate your exact release,
  dialect, options and business rules; tests are evidence, not proof of
  correctness for every input.
  "production-ready for typical CSV workflows with security-first
  defaults." Safety-critical (avionics, medical, financial
  settlement) consumers should treat this paragraph as a yellow flag
  and audit the parser themselves.
- "10/10 OpenSSF Scorecard." The score will land in the 7.5-8.5
  range after Phase 1 → Phase 2 hardening. Brand surface quotes the
  actual number, not aspirational.

---

**Last locked**: 2026-06-12.
**Author**: Ruslan Fomenko.
**Next polish window**: Phase 4 Week 11 (README hero rewrite uses
this file as its source of truth).
