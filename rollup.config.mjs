import resolve from '@rollup/plugin-node-resolve';
import commonjs from '@rollup/plugin-commonjs';
import terser from '@rollup/plugin-terser';
import typescript from '@rollup/plugin-typescript';

const isProduction = process.env.NODE_ENV === 'production';

// Optional Node built-ins — worker_threads, os, glob — are loaded lazily via
// require() so they can be probed where they may be absent. Rollup emits those
// calls unchanged, and `require` does not exist in an ES module: every file
// API threw "require is not defined" for ESM consumers while working fine
// under CommonJS. The worker-script resolver reached for __dirname the same
// way. Node-targeted ESM bundles get both back. The browser bundles
// must NOT receive this — they never call require and cannot import node:module.
const NODE_ESM_BANNER = `import { createRequire as __jtcsvCreateRequire } from 'node:module';
import { fileURLToPath as __jtcsvFileURLToPath } from 'node:url';
import { dirname as __jtcsvDirname } from 'node:path';
const require = __jtcsvCreateRequire(import.meta.url);
const __filename = __jtcsvFileURLToPath(import.meta.url);
const __dirname = __jtcsvDirname(__filename);`;

// engines.node >=18.17 + browserslist "supports es6-module" → TS target ES2022
// is good enough; no Babel transpile needed. Removes ~30 babel devDeps.
// `target` arg kept only to switch resolve.browser flag.
const basePlugins = (target = 'browser') => [
  resolve({
    browser: target === 'browser',
    preferBuiltins: false,
    modulesOnly: true,
    extensions: ['.ts', '.js']
  }),
  commonjs({
    ignoreDynamicRequires: true,
    requireReturnsDefault: 'auto'
  }),
  typescript({
    tsconfig: './tsconfig.rollup.json',
    compilerOptions: {
      sourceMap: !isProduction
    },
    // Don't typecheck sub-packages and example-only sources during the
    // main bundle build — they're built (or not) by their own
    // toolchains and pull peer-deps that aren't in the root install.
    exclude: ['plugins/**', 'examples/**', 'packages/**', '**/__tests__/**'],
  }),
  // Node artifacts retain names and behavior, but source comments/formatting
  // need not inflate every installed bundle. Only semantics-preserving local
  // control-flow simplifications are enabled; no unsafe transforms or mangling.
  !isProduction && target === 'node' && terser({
    compress: { defaults: false, conditionals: true, booleans: true, dead_code: true, unused: true, if_return: true },
    mangle: false,
    format: { comments: false },
    ecma: 2022
  }),
  isProduction && terser({
    compress: {
      drop_console: true,
      drop_debugger: true,
      passes: 5,
      pure_funcs: ['console.log', 'console.debug', 'console.info', 'console.warn'],
      dead_code: true,
      unsafe: true,
      unsafe_math: true,
      unsafe_methods: true,
      unsafe_proto: true,
      unsafe_regexp: true
    },
    mangle: {
      properties: {
        regex: /^_/,
        reserved: ['jtcsv', 'ValidationError', 'SecurityError', 'FileSystemError', 'ParsingError', 'LimitError', 'ConfigurationError']
      }
    },
    output: {
      comments: false,
      beautify: false
    },
    ecma: 2022
  })
].filter(Boolean);

export default [
  // ==================== BROWSER BUNDLE (./browser export) ====================
  // ==================== Р‘Р РђРЈР—Р•Р РќР«Р™ Р‘РђРќР”Р› (COMPAT) ====================
  // UMD
  {
    input: 'src/browser/index.ts',
    output: {
      file: 'dist/jtcsv.umd.js',
      format: 'umd',
      name: 'jtcsv',
      sourcemap: !isProduction,
      globals: {},
      exports: 'named'
    },
    plugins: basePlugins('browser')
  },
  // ESM
  {
    input: 'src/browser/index.ts',
    output: {
      file: 'dist/jtcsv.mjs',
      format: 'es',
      sourcemap: !isProduction,
      exports: 'named'
    },
    plugins: basePlugins('esm')
  },
  // CJS
  {
    input: 'src/browser/index.ts',
    output: {
      file: 'dist/jtcsv.cjs.js',
      format: 'cjs',
      sourcemap: !isProduction,
      exports: 'named'
    },
    plugins: basePlugins('node')
  },

  // ==================== WEB WORKERS EXTENSION ====================
  {
    input: 'src/browser/extensions/workers.ts',
    output: {
      file: 'dist/jtcsv-workers.umd.js',
      format: 'umd',
      name: 'jtcsvWorkers',
      sourcemap: !isProduction,
      globals: {},
      exports: 'named'
    },
    plugins: basePlugins('browser')
  },
  {
    input: 'src/browser/extensions/workers.ts',
    output: {
      file: 'dist/jtcsv-workers.mjs',
      format: 'es',
      sourcemap: !isProduction,
      exports: 'named'
    },
    plugins: basePlugins('esm')
  },

  // Standalone worker: all parser dependencies are bundled, with no host imports.
  {
    input: 'src/browser/workers/csv-parser.worker.ts',
    output: {
      file: 'dist/csv-parser.worker.js',
      format: 'iife',
      sourcemap: !isProduction
    },
    plugins: basePlugins('browser')
  },

  // ==================== CLI ====================
  // bin/jtcsv.ts → dist/bin/jtcsv.js (used by package.json#bin)
  // Note: shebang already at bin/jtcsv.ts:1; rollup preserves it.
  {
    input: 'bin/jtcsv.ts',
    output: {
      file: 'dist/bin/jtcsv.js',
      format: 'cjs',
      sourcemap: !isProduction,
      exports: 'named'
    },
    external: ['fs', 'fs/promises', 'path', 'readline', 'stream', 'stream/promises', 'string_decoder', 'os', 'crypto', 'url', 'util', 'events', 'http', 'https', 'worker_threads', 'vm', 'node:vm'],
    plugins: basePlugins('node')
  },

  // ==================== NODE ENTRY POINTS ====================
  // index.ts → dist/index.cjs.js + dist/index.mjs (full Node API: file IO, streams, NDJSON, TSV)
  // Used by: require('jtcsv') / import 'jtcsv' on Node side.
  {
    input: 'index.ts',
    output: [
      {
        file: 'dist/index.cjs.js',
        format: 'cjs',
        sourcemap: !isProduction,
        exports: 'named'
      },
      {
        file: 'dist/index.mjs',
        format: 'es',
        banner: NODE_ESM_BANNER,
        sourcemap: !isProduction,
        exports: 'named'
      }
    ],
    external: ['fs', 'fs/promises', 'path', 'stream', 'stream/promises', 'string_decoder', 'os', 'crypto', 'url', 'util', 'events', 'worker_threads', 'node:vm'],
    plugins: basePlugins('node')
  },

  // src/index-with-plugins.ts → dist/plugins.{cjs,esm}.js
  {
    input: 'src/index-with-plugins.ts',
    output: [
      {
        file: 'dist/plugins.cjs.js',
        format: 'cjs',
        sourcemap: !isProduction,
        exports: 'named'
      },
      {
        file: 'dist/plugins.mjs',
        format: 'es',
        banner: NODE_ESM_BANNER,
        sourcemap: !isProduction,
        exports: 'named'
      }
    ],
    external: ['fs', 'fs/promises', 'path', 'stream', 'stream/promises', 'string_decoder', 'os', 'crypto', 'url', 'util', 'events', 'worker_threads', 'node:vm'],
    plugins: basePlugins('node')
  },

  // src/workers/parser-worker.ts → dist/_worker.cjs.js
  // Loaded by parallelize.ts into a worker_threads.Worker. CJS-only
  // because Node's worker_threads.Worker accepts a path to a CJS/ESM file.
  {
    input: 'src/workers/parser-worker.ts',
    output: {
      file: 'dist/_worker.cjs.js',
      format: 'cjs',
      sourcemap: !isProduction,
      exports: 'named'
    },
    external: ['fs', 'fs/promises', 'path', 'stream', 'stream/promises', 'string_decoder', 'os', 'crypto', 'url', 'util', 'events', 'worker_threads', 'node:vm'],
    plugins: basePlugins('node')
  },

  // src/utils/schema-validator.ts → dist/schema.{cjs,esm}.js
  {
    input: 'src/utils/schema-validator.ts',
    output: [
      {
        file: 'dist/schema.cjs.js',
        format: 'cjs',
        sourcemap: !isProduction,
        exports: 'named'
      },
      {
        file: 'dist/schema.mjs',
        format: 'es',
        banner: NODE_ESM_BANNER,
        sourcemap: !isProduction,
        exports: 'named'
      }
    ],
    external: ['fs', 'fs/promises', 'path', 'string_decoder', 'node:vm'],
    plugins: basePlugins('node')
  },

  // ==================== SUBPATH EXPORTS ====================
  // Keep diagnostics universal and out of the parser-only browser bundle.
  {
    input: 'src/entry-import-stream.ts',
    output: [
      { file: 'dist/import-stream.mjs', format: 'es', sourcemap: !isProduction },
      { file: 'dist/import-stream.cjs.js', format: 'cjs', exports: 'named', sourcemap: !isProduction }
    ],
    plugins: basePlugins('browser')
  },
  {
    input: 'src/entry-import.ts',
    output: [
      { file: 'dist/import.mjs', format: 'es', sourcemap: !isProduction },
      { file: 'dist/import.cjs.js', format: 'cjs', exports: 'named', sourcemap: !isProduction }
    ],
    plugins: basePlugins('browser')
  },
  // jtcsv/csv, jtcsv/json, jtcsv/streams, jtcsv/ndjson, jtcsv/tsv, jtcsv/errors
  // Multi-entry config so rollup deduplicates shared code into _shared/*.
  // Each entry is a thin barrel — users pay only for what they import.
  {
    input: {
      csv:     'src/entry-csv.ts',
      json:    'src/entry-json.ts',
      streams: 'src/entry-streams.ts',
      ndjson:  'src/entry-ndjson.ts',
      tsv:     'src/entry-tsv.ts',
      errors:  'src/entry-errors.ts',
    },
    output: [
      {
        dir: 'dist',
        format: 'es',
        banner: NODE_ESM_BANNER,
        entryFileNames: '[name].mjs',
        chunkFileNames: '_shared/[name]-[hash].mjs',
        sourcemap: !isProduction,
        exports: 'named'
      },
      {
        dir: 'dist',
        format: 'cjs',
        entryFileNames: '[name].cjs.js',
        chunkFileNames: '_shared/[name]-[hash].cjs.js',
        sourcemap: !isProduction,
        exports: 'named'
      }
    ],
    external: ['fs', 'fs/promises', 'path', 'stream', 'stream/promises', 'string_decoder', 'os', 'crypto', 'url', 'util', 'events', 'worker_threads', 'node:vm'],
    plugins: basePlugins('node')
  }
];
