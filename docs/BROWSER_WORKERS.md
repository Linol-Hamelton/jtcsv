# Browser API: Web Workers

JTCSV includes a browser worker pool for CSV parsing to keep large workloads off the main thread.

## Separate Node Worker Example

`docs/embeds/workers.js` is an executable **Node worker_threads file-processing
example**, not a browser Web Worker recipe. It uses unique temporary input and
crosses the actual worker threshold; smoke tests verify that workers execute.
Run `node docs/embeds/workers.js` after a build. The browser-specific public API
and required deployed `workerScript` URL are documented below and tested by
`npm run verify:browser:real` in Chromium, Firefox and WebKit.

<<< ./embeds/workers.js

## Exports (jtcsv/browser)

- `createWorkerPool(options)`
- `parseCSVWithWorker(csvInput, options, onProgress)`
- `createWorkerPoolLazy(options)`
- `parseCSVWithWorkerLazy(csvInput, options, onProgress)`

## Basic Usage

```js
import { parseCSVWithWorker } from 'jtcsv/browser';

const rows = await parseCSVWithWorker(fileOrString, {
  workerScript: '/assets/csv-parser.worker.js',
  delimiter: ',',
  parseNumbers: true,
  parseBooleans: true
}, (progress) => {
  // Eager helper passes { processed, total, percentage, speed }.
  console.log('progress', progress.percentage);
});
```

## Worker Pool Options

```js
import { createWorkerPool } from 'jtcsv/browser';

const pool = createWorkerPool({
  workerScript: new URL('/assets/csv-parser.worker.js', window.location.origin),
  workerCount: 4,
  maxQueueSize: 100,
  autoScale: true,
  idleTimeout: 60000
});
```

Available options:
- `workerScript` (string or URL): explicit public URL of the worker asset
- `workerCount` (number, default 4)
- `maxQueueSize` (number, default 100)
- `autoScale` (boolean, default true)
- `idleTimeout` (ms, default 60000)
- `startupTimeout` (ms, default 10000): deadline for worker readiness and initialization
- `taskTimeout` (ms, default 30000): deadline from enqueue, including queue wait
- `maxWorkers` (default `Math.max(workerCount, 8)`): upper autoscaling bound
- `cacheMaxEntries` (default 50): maximum cached parses per worker; 0 disables cache
- `cacheMaxBytes` (default 16 MiB): accounted input/options/result bytes; 0 disables cache
- `cacheTtl` (ms, default 300000): cache-entry lifetime

Counts and deadlines must be finite integers in the documented range. Deadlines
cannot exceed the platform timer limit (2,147,483,647 ms). A startup failure,
crash, unreadable message or deadline closes the pool and rejects queued and
active tasks; it does not retry potentially side-effecting callbacks. Calling
`terminate()` also rejects outstanding tasks and clears timers.

The convenience `parseCSVWithWorker` creates a one-worker pool by default and
terminates it in `finally`, including on failure. Use a persistent explicit
pool for repeated jobs. Parser options sent to workers must be structured-clone
compatible; function hooks/transforms cannot be transferred. Progress observers
are synchronous: async observers are rejected, not silently ignored.

## Inputs Supported

`parseCSVWithWorker` accepts:
- `string` (CSV text)
- `File`
- `ArrayBuffer` / `TypedArray`

## Notes

- Deploy the package's `dist/csv-parser.worker.js` as a public asset and set
  `workerScript` to its URL. The asset is also exposed as
  `jtcsv/browser/csv-parser.worker.js` for resolver/copy workflows. An npm
  installation alone does not make `node_modules` publicly accessible.
- Without an explicit URL, a classic script uses its script directory when
  available; otherwise resolution falls back to `document.baseURI`. ESM
  applications should always supply the explicit deployed URL.
- The optional host extension is imported from `jtcsv/browser/workers`, not
  from a separate unpublished package named `jtcsv-workers`.
- Worker parsing moves work off the main thread; it still buffers the input
  and result. It is not bounded-memory File streaming.
- Use the `Lazy` helpers to load the worker module only when needed.
- `parseCSVWithWorkerLazy` keeps its legacy percentage-number progress callback;
  the eager helper uses the full progress envelope shown above.
- If Web Workers are not supported, `ConfigurationError` has
  `details.reason: 'WORKER_UNAVAILABLE'`. Lifecycle failures use the same
  error family with a specific `details.reason` (startup/task timeout, crash,
  protocol, termination or progress observer failure).
