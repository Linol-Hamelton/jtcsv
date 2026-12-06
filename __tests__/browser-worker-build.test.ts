import { describe, expect, test } from '@jest/globals';
import { readFileSync } from 'fs';
import * as path from 'path';
import * as vm from 'vm';
import * as ts from 'typescript';
import { createWorkerPool } from '../src/browser/workers/worker-pool';

function loadWorker(mode: 'source' | 'built' = 'built', limits = {}) {
  const messages: any[] = [];
  const self = { postMessage: (message: unknown) => messages.push(structuredClone(message)) } as any;
  let now = 1000000;
  const context = vm.createContext({
    self, TextDecoder, performance, SharedArrayBuffer: undefined,
    Date: class extends Date { static now() { return now; } },
    ...(mode === 'source' ? {
      require: (name: string) => require(path.join(__dirname, '../src/browser/workers', name)),
      module: { exports: {} }, exports: {}
    } : {})
  });
  const source = mode === 'built'
    ? readFileSync(path.join(__dirname, '../dist/csv-parser.worker.js'), 'utf8')
    : ts.transpileModule(readFileSync(path.join(__dirname, '../src/browser/workers/csv-parser.worker.ts'), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
    }).outputText;
  vm.runInContext(source, context, { timeout: 10000 });
  expect(messages.shift()).toEqual({ type: 'READY' });

  const request = (data: unknown): any => {
    messages.length = 0;
    vm.runInContext(`self.onmessage({data: ${JSON.stringify(data)}})`, context, { timeout: 10000 });
    return messages[messages.length - 1];
  };
  const initialized = request({ type: 'INIT', options: limits });
  expect(initialized).toEqual({ type: 'INITIALIZED' });
  const parse = (csv: string, options = { delimiter: ',' }): any[] => {
    request({ type: 'EXECUTE', taskId: 'regression', method: 'parseCSV', args: [csv, options] });
    const completion = messages.find(message => message.type === 'RESULT' || message.type === 'ERROR');
    expect(completion?.type).toBe('RESULT');
    return completion.data;
  };
  return Object.assign(parse, {
    request,
    stats: () => request({ type: 'GET_STATS', taskId: 'stats' }).data,
    advance: (milliseconds: number) => { now += milliseconds; }
  });
}

describe('published browser worker asset (requires build)', () => {
  test('runs without SharedArrayBuffer or a module loader and preserves multiline fields', () => {
    const parse = loadWorker();
    expect(parse('id,note\n1,"line one\nline two"\n2,"a,b"')).toEqual([
      { id: '1', note: 'line one\nline two' },
      { id: '2', note: 'a,b' }
    ]);
  });

  test('preserves headers and records beyond the old 10,000-line boundary', () => {
    const parse = loadWorker();
    const expected = Array.from({ length: 10005 }, (_, i) => ({
      id: String(i), note: i === 9998 ? 'line one\nline two' : `row ${i}`
    }));
    const csv = 'id,note\n' + expected.map(row => `${row.id},"${row.note}"`).join('\n');
    expect(parse(csv)).toEqual(expected);
  });
});

describe.each(['source', 'built'] as const)('%s standalone worker cache/runtime', (mode) => {
  test('evicts FIFO deterministically with identical timestamps and reports bounded stats', () => {
    const parse = loadWorker(mode, { cacheMaxEntries: 2 });
    parse('id\n1');
    parse('id\n2');
    parse('id\n1');
    expect(parse.stats()).toMatchObject({ cacheSize: 2, cacheHits: 1, cacheMisses: 2, cacheEvictions: 0 });
    parse('id\n3');
    expect(parse.stats()).toMatchObject({ cacheSize: 2, cacheEvictions: 1 });
    parse('id\n1');
    expect(parse.stats()).toMatchObject({ cacheSize: 2, cacheHits: 1, cacheMisses: 4, cacheEvictions: 2 });
  });

  test('expires entries before lookup, including exact TTL boundary', () => {
    const parse = loadWorker(mode, { cacheTtl: 10 });
    parse('id\n1');
    parse.advance(9);
    parse('id\n1');
    parse.advance(1);
    parse('id\n1');
    expect(parse.stats()).toMatchObject({ cacheSize: 1, cacheHits: 1, cacheMisses: 2, cacheExpirations: 1 });
  });

  test('byte bound evicts entries and skips individually oversized data', () => {
    const parse = loadWorker(mode, { cacheMaxBytes: 120 });
    parse('id\n1');
    parse('id\n2');
    expect(parse.stats().cacheBytes).toBeLessThanOrEqual(120);
    expect(parse.stats().cacheSize).toBeLessThanOrEqual(1);
    parse(`id\n${'x'.repeat(1000)}`);
    expect(parse.stats().cacheBytes).toBeLessThanOrEqual(120);
    expect(parse.stats().cacheSize).toBeLessThanOrEqual(1);
  });

  test.each([{ cacheMaxEntries: 0 }, { cacheMaxBytes: 0 }])('can disable caching %p', (limits) => {
    const parse = loadWorker(mode, limits);
    parse('id\n1');
    parse('id\n1');
    expect(parse.stats()).toMatchObject({ cacheSize: 0, cacheBytes: 0, cacheHits: 0, cacheMisses: 2 });
  });

  test('full CSV and options identity cannot alias old hash collisions or changed coercion', () => {
    const parse = loadWorker(mode);
    expect(parse('id\nAa')).toEqual([{ id: 'Aa' }]);
    expect(parse('id\nBB')).toEqual([{ id: 'BB' }]);
    expect(parse('id\n1', { delimiter: ',', parseNumbers: true } as any)).toEqual([{ id: 1 }]);
    expect(parse('id\n1')).toEqual([{ id: '1' }]);
    expect(parse.stats()).toMatchObject({ cacheHits: 0, cacheMisses: 4, cacheSize: 4 });
  });

  test('invalid options still fail instead of returning a cached permissive result', () => {
    const parse = loadWorker(mode);
    parse('id\n1\n2');
    const response = parse.request({ type: 'EXECUTE', method: 'parseCSV', taskId: 'limited', args: ['id\n1\n2', { maxRows: 1 }] });
    expect(response).toMatchObject({ type: 'ERROR', taskId: 'limited', code: 'LIMIT_ERROR' });
  });

  test('returned result mutation cannot alter cache and stats do not expose CSV contents', () => {
    const parse = loadWorker(mode);
    const first = parse('private\nsecret');
    first[0].private = 'changed';
    expect(parse('private\nsecret')).toEqual([{ private: 'secret' }]);
    expect(JSON.stringify(parse.stats())).not.toContain('secret');
    expect(parse.stats()).not.toHaveProperty('cacheKeys');
  });

  test('supports stats/cache clear through actual pool EXECUTE protocol', () => {
    const parse = loadWorker(mode);
    parse('id\n1');
    expect(parse.request({ type: 'EXECUTE', method: 'getStats', taskId: 'stats' })).toMatchObject({ type: 'RESULT', taskId: 'stats', data: { cacheSize: 1 } });
    expect(parse.request({ type: 'EXECUTE', method: 'clearCache', taskId: 'clear' })).toEqual({ type: 'RESULT', taskId: 'clear', data: null });
    expect(parse.stats()).toMatchObject({ cacheSize: 0, cacheBytes: 0, cacheHits: 0, cacheMisses: 0 });
  });

  test('rejects invalid initialization bounds with a serializable error', () => {
    const parse = loadWorker(mode);
    expect(parse.request({ type: 'INIT', options: { cacheTtl: 0 } })).toMatchObject({ type: 'ERROR', code: 'CONFIGURATION_ERROR' });
    expect(parse.request({ type: 'INIT', options: { cacheMaxEntries: -1 } })).toMatchObject({ type: 'ERROR', code: 'CONFIGURATION_ERROR' });
  });

  test('actual pool initializes the standalone runtime and reads real cache stats', async () => {
    const previousWorker = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
    const instances: any[] = [];
    class VmWorker {
      onmessage: ((_event: { data: unknown }) => void) | null = null;
      onerror = null;
      onmessageerror = null;
      terminated = false;
      runtime = loadWorker(mode);
      constructor() {
        instances.push(this);
        queueMicrotask(() => this.onmessage?.({ data: { type: 'READY' } }));
      }
      postMessage(message: unknown) {
        const response = this.runtime.request(message);
        queueMicrotask(() => this.onmessage?.({ data: response }));
      }
      terminate() { this.terminated = true; }
    }
    Object.defineProperty(globalThis, 'Worker', { configurable: true, value: VmWorker });
    const pool = createWorkerPool({ workerScript: '/csv-parser.worker.js', workerCount: 1, cacheMaxEntries: 1 });
    try {
      await expect(pool.exec('parseCSV', ['id\n1', { delimiter: ',' }])).resolves.toEqual([{ id: '1' }]);
      await pool.exec('parseCSV', ['id\n1', { delimiter: ',' }]);
      await expect(pool.exec('getStats')).resolves.toMatchObject({ cacheHits: 1, cacheMaxEntries: 1, cacheSize: 1 });
      await pool.exec('clearCache');
      await expect(pool.exec('getStats')).resolves.toMatchObject({ cacheHits: 0, cacheBytes: 0, cacheSize: 0 });
    } finally {
      pool.terminate();
      if (previousWorker) { Object.defineProperty(globalThis, 'Worker', previousWorker); }
      else { Reflect.deleteProperty(globalThis, 'Worker'); }
    }
    expect(instances.every(worker => worker.terminated)).toBe(true);
  });
});

describe('browser build verification', () => {
  test('rejects a missing parser worker even when every host bundle exists', () => {
    const errors: unknown[][] = [];
    const exit = new Error('verification exited');
    const source = readFileSync(path.join(__dirname, '../scripts/verify-browser-build.js'), 'utf8');
    expect(() => vm.runInNewContext(source, {
      require: (name: string) => name === 'fs'
        ? { existsSync: (file: string) => path.basename(file) !== 'csv-parser.worker.js' }
        : require(name),
      __dirname: path.join(__dirname, '../scripts'),
      process: { exit: (code: number) => { expect(code).toBe(1); throw exit; } },
      console: { error: (...args: unknown[]) => errors.push(args) }
    })).toThrow(exit);
    expect(errors).toEqual([['Missing build artifacts:', ['csv-parser.worker.js']]]);
  });
});
