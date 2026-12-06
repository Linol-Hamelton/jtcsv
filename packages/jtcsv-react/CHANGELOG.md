# jtcsv-react

## 2.0.0

Prepared locally; not yet published.

### Major Changes

- Require jtcsv ^6.0.0 while retaining React/react-dom ^18 || ^19.
- Add typed `useCsvImport`: checked stream preview, diagnostics, progress,
  cancellation/reset, external signals and latest-operation isolation.
- Await completion/error observers and cancel pending callbacks on replacement
  or unmount. Guard synchronous reentry through producer cleanup and StrictMode.
- Suppress stale legacy upload results and support Enter/Space on CsvDropZone.
- Verify TypeScript, actual CommonJS, SSR and mounted native-file workflows in
  Chromium, Firefox and WebKit. Report data remains a bounded preview.

## 1.0.0

### Patch Changes

- Updated dependencies [fca1f99]
- Updated dependencies [cc9d779]
- Updated dependencies [30ce16a]
  - jtcsv@5.0.0

## 0.1.0 (2026-06-15)

Initial release. Public surface: `useCsvUpload`, `useCsvParse`, `useCsvDownload` hooks; `<CsvDropZone>` component; error class re-exports from `jtcsv/browser`.

### Highlights

- React hooks built on top of `jtcsv/browser` — SSR-safe by construction (no
  module-load-time access to `window`).
- Drag-and-drop file upload via `useCsvUpload`, returning `dropzoneProps`
  ready to spread onto any element.
- Memoized synchronous parse via `useCsvParse(text)`.
- `<CsvDropZone>` ships a sensible default UI but accepts `children` for full
  customization.
- Re-exports `ValidationError`, `ParsingError`, `SecurityError`,
  `FileSystemError`, `LimitError`, `ConfigurationError`, and `ERROR_CODES`
  from `jtcsv/browser` so callers don't need a second import.

### Notes

- Authoritative TypeScript source is `src/index.tsx` (not `.ts`) because the
  component uses JSX. The CommonJS hand-mirror lives in `src/index.js` and
  the hand-written types in `src/index.d.ts`, mirroring the post-W9 layout
  used by `jtcsv-excel`.

### Peer dependencies

- `jtcsv ^3.2.0 || ^4.0.0`
- `react ^18 || ^19`
- `react-dom ^18 || ^19` (optional)
