import { execFileSync } from 'node:child_process';
import { request } from 'node:http';
import * as path from 'node:path';

const root = path.resolve(__dirname, '..');
const runner = path.join(root, 'scripts', 'verify-real-browser.js');
// Requiring the runner must neither launch a browser nor open a listening socket.
// eslint-disable-next-line @typescript-eslint/no-require-imports -- Exercise the exact CommonJS CLI entry without executing main().
const { TEST_NAMES, parseArgs, createStaticServer, runBrowser } = require('../scripts/verify-real-browser.js');

function get(origin: string, pathname: string, method = 'GET'): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const call = request(`${origin}/`, { path: pathname, method }, response => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', chunk => {
        body += chunk; 
      });
      response.on('end', () => resolve({ status: response.statusCode!, body }));
    });
    call.on('error', reject);
    call.end();
  });
}

describe('real-browser release gate runner contract (no browser download)', () => {
  test('inventory is explicit that it executes no tests, regardless of browser installation', () => {
    const report = JSON.parse(execFileSync(process.execPath, [runner, '--list'], { cwd: root, encoding: 'utf8', timeout: 15000 }));
    expect(report).toMatchObject({ mode: 'inventory', executed: false, assertions: 0, selectedBrowsers: ['chromium', 'firefox', 'webkit'] });
    expect(report.tests).toEqual(TEST_NAMES);
    expect(report.tests.length).toBeGreaterThanOrEqual(10);
    expect(report.browsers.map((entry: { browser: string }) => entry.browser)).toEqual(report.selectedBrowsers);
    expect(report).not.toHaveProperty('passed');
  });

  test('explicit browser selection is strict rather than silently skipping requested engines', () => {
    expect(parseArgs(['--browser=firefox,webkit']).browsers).toEqual(['firefox', 'webkit']);
    expect(parseArgs(['--browser=all']).browsers).toEqual(['chromium', 'firefox', 'webkit']);
    for (const arg of ['--browser=', '--browser=chrome', '--browser=chromium,chromium', '--browser=chromium,missing', '--download', '--timeout-ms=NaN']) {
      expect(() => parseArgs([arg])).toThrow();
    }
    expect(() => parseArgs(['--executable-path=relative.exe'])).toThrow(/absolute/);
    expect(() => parseArgs([`--executable-path=${process.execPath}`])).toThrow(/requires --browser=chromium/);
    expect(parseArgs(['--browser=chromium', `--executable-path=${process.execPath}`]).executablePath).toBe(process.execPath);
  });

  test('browser startup failure is a structured failure, never an empty passing run', async () => {
    const failure = new Error('test browser is unavailable');
    const result = await runBrowser({ firefox: { launch: async () => {
      throw failure; 
    } } }, 'firefox', 'http://127.0.0.1:1', { timeoutMs: 1000 });
    expect(result).toMatchObject({ browser: 'firefox', version: null, status: 'failed', passed: 0, assertions: 0, tests: [] });
    expect(result.errors.join('\n')).toContain(failure.message);
    expect(result.durationMs).toBeGreaterThanOrEqual(0);
  });

  test('ephemeral loopback server confines decoded paths, serves modules, and closes sockets', async () => {
    // The test fixture directory is sufficient; this unit test never depends on dist.
    const fixtureDir = path.join(root, 'scripts', 'fixtures');
    const server = await createStaticServer({ distDir: fixtureDir });
    try {
      expect(server.origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
      const page = await get(server.origin, '/');
      expect(page.status).toBe(200);
      expect(page.body).toContain('/fixture.js');
      expect((await get(server.origin, '/fixture.js')).status).toBe(200);
      expect((await get(server.origin, '/dist/browser-import-page.js')).status).toBe(200);
      expect(await get(server.origin, '/fixture.js', 'HEAD')).toEqual({ status: 200, body: '' });
      expect((await get(server.origin, '/fixture.js', 'POST')).status).toBe(405);
      for (const pathname of ['/dist/../package.json', '/dist/%2e%2e/%2e%2e/package.json', '/dist/%2e%2e%5cpackage.json', '/dist/%00.js', '/dist/%']) {
        expect([400, 403, 404]).toContain((await get(server.origin, pathname)).status);
      }
      expect((await get(server.origin, '/package.json')).status).toBe(404);
      expect((await get(server.origin, '/adapters.mjs')).status).toBe(404);
      expect((await get(server.origin, '/dist/missing.js')).status).toBe(404);
    } finally {
      await server.close(); 
    }
    await expect(get(server.origin, '/')).rejects.toThrow();
  });

  test('adapter route serves only the optional in-memory bundle without a build or filesystem write', async () => {
    const adapterBundle = 'export const value = "adapter fixture";';
    const server = await createStaticServer({ distDir: path.join(root, 'scripts', 'fixtures'), adapterBundle });
    try {
      expect(await get(server.origin, '/adapters.mjs')).toEqual({ status: 200, body: adapterBundle });
      expect(await get(server.origin, '/adapters.mjs', 'HEAD')).toEqual({ status: 200, body: '' });
      expect((await get(server.origin, '/adapters.mjs', 'POST')).status).toBe(405);
    } finally {
      await server.close();
    }
    await expect(createStaticServer({ adapterBundle: '' })).rejects.toThrow(/nonempty JavaScript/);
  });
});
