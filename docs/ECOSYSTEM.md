---
title: Ecosystem
description: All the packages, codemods, framework adapters, and integrations that ship with jtcsv.
---

# jtcsv Ecosystem

jtcsv is a CSV/JSON toolkit with a dependency-light core and separately versioned
optional packages for Excel, migration codemods, React/Vue adapters, server
integrations and a terminal UI. The documentation describes the prepared 6.0
release; check npm before installing an unpublished candidate.

## Distinguishing pillars

- Checked import diagnostics and capped previews before accepting a file.
- Incremental File/Blob/Web Stream/AsyncIterable inspection with cancellation.
- CSV-injection protection on writers by default (recognized `=`, `+`, `-`, `@` prefixes).
- Universal and tree-shakable subpaths, including `/import` and `/import/stream`.
- CSV, NDJSON and TSV in one package instead of three dependencies.
- TypeScript source plus maintained root/browser declarations and external consumer checks.
- No mandatory third-party runtime dependencies in core conversion; the CLI
  `tinyglobby` optional dependency installs by default unless omitted.
- Local 6.0 release gates cover installed tarballs, real browsers, bounded load,
  production audit and source/artifact provenance. Registry signatures and build
  provenance are still separate claims.
- Conservative migration codemod: only reviewed syntax is rewritten; unsupported
  options/callbacks preserve the original file with a TODO.

## Prepared public packages

These are the versions prepared in the local source and npm tarballs. They are
**not yet published**, and exact registry availability must be verified first.
The currently published core baseline is 5.0.0.

| Package | Prepared | Role |
|---|---|---|
| `jtcsv` | 6.0.0 | Core conversion, CLI, browser entries and import inspection |
| `jtcsv-codemod` | 0.3.0 | Reviewed Papa Parse / csvtojson migrations |
| `jtcsv-exceljs` | 4.4.0 | Source-provenanced MIT Node ExcelJS security backport |
| `jtcsv-excel` | 4.0.0 | Excel integration using the exact backport dependency |
| `jtcsv-react` | 2.0.0 | React helpers + headless checked import |
| `jtcsv-vue` | 2.0.0 | Vue helpers + headless checked import (Vue ≥3.5.42) |

`jtcsv-excel` uses `jtcsv-exceljs` directly. A separate application `require('exceljs')`
is not constructor-identical; use `JtcsvExcel.ExcelJS` for the raw module. The
engine preserves Node workbook/CSV/streaming APIs but does not ship stale browser
bundles. First publication is dependency-ordered: publish and verify core and
engine before the adapters.

Private `@jtcsv/*` workspaces are not public release targets. The `@jtcsv` npm
scope is unavailable to this project; all public siblings are unscoped `jtcsv-*`.


## Planned packages

| Current name | Target name | Status | What it does |
|---|---|---|---|
| @jtcsv/validator | jtcsv-validator | private, Phase 5 W13 | Zod-like schema validation over CSV/JSON pipelines |
| @jtcsv/tui | jtcsv-tui | private, Phase 5 W14 | Terminal UI for interactive CSV inspection (blessed) |
| @jtcsv/express-middleware | jtcsv-express | private, Phase 5 W13 | Express middleware for CSV/JSON request bodies |
| @jtcsv/fastify | jtcsv-fastify | private, Phase 5 W13 | Fastify plugin (peer fastify-plugin ^4 \|\| ^5) |
| @jtcsv/hono | jtcsv-hono | private, Phase 5 W14 | Hono middleware (peer hono ^4) |
| @jtcsv/nestjs | jtcsv-nestjs | private, Phase 5 W14 | NestJS module (peer @nestjs/common+core ^9 \|\| ^10 \|\| ^11, rxjs ^7) |
| @jtcsv/nextjs | jtcsv-nextjs | private, Phase 5 W14 | Next.js App Router + Pages API routes + React hooks |

Note: the `@jtcsv` npm scope is squatted by an unrelated user; all sibling
packages ship unscoped. See [Ecosystem renames](/ECOSYSTEM_RENAMES) for the
rename plan.

## Framework recipes

Copy-paste examples (not published as packages) live under
`examples/frameworks/` for: Angular, Nuxt, Remix, Svelte, SvelteKit, tRPC,
Vue. If one deserves a published wrapper, open an issue.

| Framework | Doc | Summary |
|---|---|---|
| Express | [/integrations/express](/integrations/express) | CSV uploads via Busboy + createCsvToJsonStream |
| Fastify | [/integrations/fastify](/integrations/fastify) | CSV uploads via @fastify/multipart + createCsvToJsonStream |
| React Hook Form | [/integrations/react-hook-form](/integrations/react-hook-form) | Import CSV into a form using parseCsvFile from jtcsv/browser |
| Next.js App Router | [/integrations/nextjs-app-router](/integrations/nextjs-app-router) | Parse CSV uploads in an App Router POST route via csvToJson |
| Drizzle ORM | [/integrations/drizzle-orm](/integrations/drizzle-orm) | Import CSV into Postgres via csvToJson + Drizzle (pg) |
| GraphQL | [/integrations/graphql](/integrations/graphql) | Accept CSV uploads via Apollo Server + graphql-upload |

## Command-line binaries

| Binary | Provided by | Purpose |
|---|---|---|
| `jtcsv` | `jtcsv` | Convert / stream / inspect CSV ↔ JSON / NDJSON / TSV from the shell. |
| `jtcsv-codemod` | `jtcsv-codemod` | Run jscodeshift transforms to rewrite papaparse / csvtojson sources to jtcsv. |
| `jtcsv-tui` | (planned) | Terminal UI for interactive CSV inspection (blessed + blessed-contrib). |

## Plugin host

`jtcsv/plugins` is a Node-only subpath providing the plugin manager.
Plugins are first-class user code — the host calls registered hooks but does
NOT sandbox them; treat plugin paths like `require()` — never
untrusted-string-derived. See [Plugin authoring](/PLUGIN_AUTHORING) and
[Plugins overview](/PLUGINS).

## Browser bundle

`jtcsv/browser` is a browser-safe ESM/CJS/UMD surface (currently about 20 KB gzip
for the full ESM browser bundle), separate from the smaller subpath entries.
Browser worker pool helpers live at `jtcsv/browser/workers` and require a publicly
deployed worker asset (see [Browser Workers](/BROWSER_WORKERS)). Run `npm run size`
for exact current costs; they are not competitor comparisons.


## Codemods

The `jtcsv-codemod` package ships jscodeshift transforms that rewrite
imports + call sites from the most common alternatives to jtcsv:

```bash
# papaparse → jtcsv
npx jtcsv-codemod papaparse 'src/**/*.{js,ts,tsx}'

# csvtojson → jtcsv
npx jtcsv-codemod csvtojson 'src/**/*.{js,ts,tsx}'
```

Both transforms handle imports, option renames, and call-site rewrites.
Lossy conversions (event-emitter style `.on('json')`, csvtojson's
`preFileLine`, papaparse's `step`) are surfaced as inline TODO comments
instead of being silently dropped.

## Security & provenance

Published 5.0.0 had registry signatures but no confirmed `dist.attestations`
build provenance when checked in December 2026. The prepared release is verified
locally by exact tarball hashes and installed-package/audit gates. Before claiming
provenance, verify the actual registry metadata and attestation cryptography.
`npm audit signatures` verifies registry signatures and any available attestations;
a registry signature alone does not prove the build came from GitHub Actions.
Supply-chain controls: no mandatory third-party runtime dependencies in core,
OpenSSF Scorecard configured, GitHub Actions SHA-pinned, Dependabot configured.
See [Threat Model](/THREAT_MODEL) for STRIDE + ADRs.


## What's NOT in the ecosystem

- Excel formulas (xlsx is round-trip only; pivot tables / chart objects are out of scope).
- HTML table parsing (use jsdom + jtcsv yourself).
- AWS S3 / GCS adapters (use the cloud SDK stream into createCsvToJsonStream — that's the recipe).
- Real-time tail / fs.watch wrappers — out of scope; pipe `tail -f` into the CLI instead.

## Contributing

Want to ship an adapter / plugin / codemod? See
[docs/PLUGIN_AUTHORING.md](/PLUGIN_AUTHORING) and open a discussion on
GitHub.
