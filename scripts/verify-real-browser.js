#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports -- This standalone Node CLI is CommonJS, matching the package scripts. */
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { performance: nodePerformance } = require('node:perf_hooks');

const ROOT = path.resolve(__dirname, '..');
const FIXTURE = path.join(__dirname, 'fixtures', 'browser-import-page.js');
const ENGINES = ['chromium', 'firefox', 'webkit'];
const REQUIRED_ASSETS = ['import.mjs', 'import-stream.mjs', 'jtcsv.mjs', 'jtcsv-workers.mjs', 'csv-parser.worker.js'];
const TEST_NAMES = [
  'browser-exports', 'native-file-blob-utf8', 'bounded-preview-64k',
  'malformed-utf8', 'max-rows-cleanup', 'timer-abort-cleanup',
  'callback-failure-cleanup', 'main-ui-responsive-5mb',
  'native-worker-protocol-no-globals', 'worker-pool-parse-progress',
  'worker-error-cleanup', 'worker-timeout-cleanup', 'worker-cancel-queued',
  'framework-import-adapters'
];

function parseArgs(args) {
  const options = { browsers: [...ENGINES], list: false, executablePath: undefined, timeoutMs: 30000 };
  for (const arg of args) {
    if (arg === '--list') {
      options.list = true;
    } else if (arg.startsWith('--browser=')) {
      const selected = arg.slice('--browser='.length).split(',');
      if (selected.length === 1 && selected[0] === 'all') {
        options.browsers = [...ENGINES];
      } else {
        if (selected.some(name => !ENGINES.includes(name)) || new Set(selected).size !== selected.length) {
          throw new Error('--browser must be all or unique chromium,firefox,webkit names');
        }
        options.browsers = selected;
      }
    } else if (arg.startsWith('--executable-path=')) {
      options.executablePath = arg.slice('--executable-path='.length);
      if (!path.isAbsolute(options.executablePath)) {
        throw new Error('--executable-path must be absolute');
      }
    } else if (arg.startsWith('--timeout-ms=')) {
      options.timeoutMs = Number(arg.slice('--timeout-ms='.length));
      if (!Number.isSafeInteger(options.timeoutMs) || options.timeoutMs < 1000 || options.timeoutMs > 300000) {
        throw new Error('--timeout-ms must be an integer from 1000 to 300000');
      }
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (options.executablePath && (options.browsers.length !== 1 || options.browsers[0] !== 'chromium')) {
    throw new Error('--executable-path requires --browser=chromium; Firefox/WebKit need Playwright builds');
  }
  return options;
}

function findPlaywright() {
  for (const name of ['playwright', '@playwright/test', 'playwright-core']) {
    try {
      return { name, api: require(name) }; 
    } catch (error) {
      if (error.code !== 'MODULE_NOT_FOUND' || !error.message.includes(`'${name}'`)) {
        throw error;
      }
    }
  }
  return null;
}

function within(promise, milliseconds, label) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} timed out after ${milliseconds}ms`)), milliseconds); 
    })
  ]).finally(() => clearTimeout(timer));
}

function confined(root, file) {
  const relative = path.relative(root, file);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

async function createStaticServer({ distDir = path.join(ROOT, 'dist'), fixturePath = FIXTURE, adapterBundle } = {}) {
  if (adapterBundle !== undefined && (typeof adapterBundle !== 'string' || adapterBundle.length === 0)) {
    throw new TypeError('adapterBundle must be nonempty JavaScript source');
  }
  const realDist = await fs.promises.realpath(distDir);
  const sockets = new Set();
  const server = http.createServer((request, response) => {
    void (async () => {
      response.setHeader('Cache-Control', 'no-store');
      response.setHeader('X-Content-Type-Options', 'nosniff');
      if (!['GET', 'HEAD'].includes(request.method)) {
        response.writeHead(405, { Allow: 'GET, HEAD' }).end();
        return;
      }
      let pathname;
      try {
        pathname = decodeURIComponent(request.url.split('?')[0]); 
      } catch {
        response.writeHead(400).end(); return; 
      }
      if (pathname.includes('\\') || pathname.includes('\0')) {
        response.writeHead(403).end(); return; 
      }
      if (pathname === '/') {
        response.setHeader('Content-Type', 'text/html; charset=utf-8');
        response.end(request.method === 'HEAD' ? undefined : '<!doctype html><meta charset="utf-8"><title>JTCSV browser gate</title><link rel="icon" href="data:,"><button id="heartbeat" type="button">0</button><output id="status">ready</output><script type="module" src="/fixture.js"></script>');
        return;
      }
      if (pathname === '/adapters.mjs') {
        if (adapterBundle === undefined) {
          response.writeHead(404).end();
          return;
        }
        response.setHeader('Content-Type', 'text/javascript; charset=utf-8');
        response.setHeader('Content-Length', Buffer.byteLength(adapterBundle));
        response.end(request.method === 'HEAD' ? undefined : adapterBundle);
        return;
      }
      let filename;
      if (pathname === '/fixture.js') {
        filename = fixturePath;
      } else if (pathname.startsWith('/dist/')) {
        filename = path.resolve(realDist, pathname.slice('/dist/'.length));
        if (!confined(realDist, filename)) {
          response.writeHead(403).end(); return; 
        }
        try {
          filename = await fs.promises.realpath(filename); 
        } catch {
          response.writeHead(404).end(); return; 
        }
        if (!confined(realDist, filename)) {
          response.writeHead(403).end(); return; 
        }
      } else {
        response.writeHead(404).end(); return; 
      }
      if (!['.js', '.mjs'].includes(path.extname(filename))) {
        response.writeHead(404).end(); return; 
      }
      const stat = await fs.promises.stat(filename);
      if (!stat.isFile()) {
        response.writeHead(404).end(); return; 
      }
      response.setHeader('Content-Type', 'text/javascript; charset=utf-8');
      response.setHeader('Content-Length', stat.size);
      if (request.method === 'HEAD') {
        response.end(); return; 
      }
      const stream = fs.createReadStream(filename);
      stream.on('error', () => response.destroy());
      response.on('close', () => stream.destroy());
      stream.pipe(response);
    })().catch(error => {
      if (!response.headersSent) {
        response.writeHead(error.code === 'ENOENT' ? 404 : 500);
      }
      response.end();
    });
  });
  server.on('connection', socket => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
      for (const socket of sockets) {
        socket.destroy();
      }
    })
  };
}

async function runBrowser(api, name, origin, options) {
  const started = nodePerformance.now();
  const result = { browser: name, version: null, status: 'failed', passed: 0, failed: 0, assertions: 0, tests: [], errors: [] };
  const errors = [];
  let browser;
  try {
    browser = await api[name].launch({ headless: true, timeout: options.timeoutMs, ...(options.executablePath ? { executablePath: options.executablePath } : {}) });
    result.version = browser.version();
    const context = await browser.newContext({ serviceWorkers: 'block' });
    await context.route('**/*', route => {
      if (new URL(route.request().url()).origin === origin) {
        return route.continue();
      }
      errors.push(`Unexpected network request: ${route.request().url()}`);
      return route.abort();
    });
    const page = await context.newPage();
    page.on('console', message => {
      if (message.type() === 'error' || message.type() === 'warning') {
        errors.push(`console.${message.type()}: ${message.text()}`);
      } 
    });
    page.on('pageerror', error => errors.push(`pageerror: ${error.stack || error.message}`));
    page.on('requestfailed', request => errors.push(`requestfailed: ${request.url()}: ${request.failure()?.errorText}`));
    page.on('response', response => {
      if (response.status() >= 400) {
        errors.push(`HTTP ${response.status()}: ${response.url()}`);
      } 
    });
    await page.goto(origin, { waitUntil: 'load', timeout: options.timeoutMs });
    await page.waitForFunction(() => Boolean(window.jtcsvBrowserGate), undefined, { timeout: options.timeoutMs });
    assert.deepEqual(await page.evaluate(() => window.jtcsvBrowserGate.names), TEST_NAMES, 'Fixture test inventory differs from the runner');
    for (const testName of TEST_NAMES) {
      const previousErrors = errors.length;
      let test;
      let interrupted = false;
      const testStarted = nodePerformance.now();
      try {
        test = await within(page.evaluate(name => window.jtcsvBrowserGate.run(name), testName), options.timeoutMs, testName);
        assert(test && test.name === testName && ['passed', 'failed'].includes(test.status)
          && Number.isSafeInteger(test.assertions) && test.assertions >= 0
          && (test.status !== 'passed' || test.assertions > 0), 'Fixture returned an invalid/empty test result');
        if (errors.length > previousErrors) {
          throw new Error(errors.slice(previousErrors).join('\n'));
        }
      } catch (error) {
        interrupted = true;
        test = { name: testName, status: 'failed', assertions: test?.assertions || 0, error: error.stack || String(error) };
      }
      test.durationMs = Math.round(nodePerformance.now() - testStarted);
      result.tests.push(test);
      result.assertions += test.assertions;
      result[test.status === 'passed' ? 'passed' : 'failed']++;
      // Do not run another case alongside a timed-out page evaluation.
      if (interrupted) {
        break;
      }
    }
    if (!result.failed && !errors.length && result.passed === TEST_NAMES.length) {
      result.status = 'passed';
    }
  } catch (error) {
    result.errors.push(error.stack || String(error)); 
  } finally {
    if (browser) {
      try {
        await within(browser.close(), 10000, `${name} browser close`); 
      } catch (error) {
        result.status = 'failed'; result.errors.push(error.stack || String(error)); 
      }
    }
    result.errors.push(...errors);
    if (result.errors.length) {
      result.status = 'failed';
    }
    result.durationMs = Math.round(nodePerformance.now() - started);
  }
  return result;
}

async function main(args = process.argv.slice(2)) {
  const started = nodePerformance.now();
  const options = parseArgs(args);
  const installed = findPlaywright();
  const missingAssets = REQUIRED_ASSETS.filter(file => !fs.existsSync(path.join(ROOT, 'dist', file)));
  if (options.list) {
    return {
      mode: 'inventory', executed: false, assertions: 0, tests: TEST_NAMES,
      selectedBrowsers: options.browsers, playwright: installed?.name || null,
      missingAssets, browsers: options.browsers.map(name => {
        const executable = name === 'chromium' && options.executablePath ? options.executablePath : installed?.api[name].executablePath();
        return { browser: name, executable: executable || null, available: Boolean(executable && fs.existsSync(executable)) };
      })
    };
  }
  if (missingAssets.length) {
    throw new Error(`Missing built assets: ${missingAssets.join(', ')}. Run npm run build first.`);
  }
  if (!installed) {
    throw new Error('Playwright is not installed. Install the project dev dependencies; this gate never installs or downloads packages/browsers.');
  }
  const { buildAdapterFixture } = await import('./browser-adapter-fixture.mjs');
  const adapterBundle = await within(buildAdapterFixture(), options.timeoutMs, 'Adapter fixture bundle');
  const server = await createStaticServer({ adapterBundle });
  const results = [];
  try {
    for (const name of options.browsers) {
      results.push(await runBrowser(installed.api, name, server.origin, options));
    }
  } finally {
    await server.close(); 
  }
  return {
    mode: 'real-browser', status: results.every(result => result.status === 'passed') ? 'passed' : 'failed',
    browserCount: results.length, passed: results.reduce((sum, result) => sum + result.passed, 0),
    failed: results.reduce((sum, result) => sum + result.failed, 0), assertions: results.reduce((sum, result) => sum + result.assertions, 0),
    durationMs: Math.round(nodePerformance.now() - started), browsers: results
  };
}

module.exports = { TEST_NAMES, REQUIRED_ASSETS, parseArgs, createStaticServer, runBrowser, main };

if (require.main === module) {
  // A wedged browser transport must not keep release automation alive forever.
  const watchdog = setTimeout(() => {
    console.log(JSON.stringify({ mode: 'real-browser', status: 'failed', error: 'Browser gate exceeded its 10 minute process deadline' }));
    process.exit(1);
  }, 600000);
  main().catch(error => ({ mode: 'real-browser', status: 'failed', error: error.stack || String(error) })).then(result => {
    clearTimeout(watchdog);
    const exitCode = result.status === 'failed' ? 1 : 0;
    // Cleanup has already been awaited. Bound a wedged browser transport even
    // if its close promise timed out, while allowing stdout to finish flushing.
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`, () => process.exit(exitCode));
  });
}
