# JTCSV Documentation

Welcome to the JTCSV docs hub. These pages describe core **6.0.0**, published
on 7 December 2026 alongside codemod0.3.0, engine4.4.0, Excel4.0.0 and
React/Vue2.0.0. Check each package's changelog before upgrading the adapters.

Tested on Node 22, 24 and 26. The minimum remains Node 18.17.0; CI also retains
Node 18.17 and 20 compatibility checks.

## Getting started
- `../README.md` - project overview and quick start.
- `GETTING_STARTED.md` - 5-minute checked-import and conversion guide.
- `API_DECISION_TREE.md` - pick the right CSV/JSON API.
- `API_CANONICALIZATION.md` - canonical names and alias mapping.

## Core usage
- `HOWTO.md` - usage snippets and examples.
- `recipes/index.md` - practical recipes and workflows.
- `STREAMING_GUIDE.md` - streaming, iterators, and memory guidance.
- `ERRORS.md` - error codes and recovery.
- `TROUBLESHOOTING.md` - common errors and fixes.
- `SCHEMA_VALIDATOR.md` - schema format and usage (`jtcsv/schema`).
- `api/csv.md` - parsing plus `inspectCsv` / `inspectCsvStream` checked previews.

## Interfaces
- `CLI.md` - command line interface.
- `BROWSER.md` - browser API (ESM/CJS/UMD, workers).
- `PLUGINS.md` - plugin system overview.
- `PLUGIN_AUTHORING.md` - author custom plugins.

## Integrations
- `integrations/index.md` - framework integration hub.
- `integrations/express.md` - Express upload API.
- `integrations/fastify.md` - Fastify upload API.
- `integrations/react-hook-form.md` - React Hook Form uploader.
- `integrations/nextjs-app-router.md` - Next.js App Router upload.
- `integrations/drizzle-orm.md` - Drizzle ORM import.
- `integrations/graphql.md` - GraphQL upload.

## Performance & security
- `PERFORMANCE.md` - memory contracts and measurement guidance.
- `BENCHMARKS.md` - reproducible comparison methodology and generated artifacts.
- `../SECURITY.md` - security policy and current release boundaries.

## Reference
- `README_ALL_DOCS.md` - historical full documentation index.
- `TUI-README.md` - terminal UI notes.

## Maintaining this project

- [Build instructions](https://github.com/Linol-Hamelton/jtcsv/blob/main/docs/BUILD_INSTRUCTIONS.md)
- [Testing and gate scopes](https://github.com/Linol-Hamelton/jtcsv/blob/main/docs/TESTING.md)
- [Release procedure](https://github.com/Linol-Hamelton/jtcsv/blob/main/RELEASING.md)
- [Deploy the documentation site](/DEPLOY_SITE)
