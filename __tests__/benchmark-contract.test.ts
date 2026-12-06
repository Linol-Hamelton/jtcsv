/* eslint-disable @typescript-eslint/no-require-imports */
import fs from 'node:fs';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';

const {
  COMPARATOR_REVISION, LIMITS, FIXTURES, PARSERS, parseConfig, median, makeFixture,
  loadParser, normalizeRows, validateResult, measureCandidate, runCase
} = require('../scripts/bench-vs-competitors.js');

describe('competitive benchmark contract (small fixtures only)', () => {
  test('importing helpers has no benchmark or artifact side effects', () => {
    const writes = jest.spyOn(fs, 'writeFileSync');
    jest.isolateModules(() => require('../scripts/bench-vs-competitors.js'));
    expect(writes).not.toHaveBeenCalled();
    writes.mockRestore();
  });

  test('controls are finite, bounded, and quick covers every fixture in at most 30K generated rows', () => {
    expect(parseConfig()).toMatchObject({ iterations: 5, workloads: [10000, 100000, 1000000], child: false });
    const quick = parseConfig([], { BENCH_QUICK: '1', BENCH_ITERS: '3' });
    expect(quick.workloads).toEqual([10000]);
    expect(quick.workloads.reduce((a: number, b: number) => a + b, 0) * FIXTURES.length).toBe(30000);
    expect(parseConfig(['--rows=12', '--iterations=2'], { BENCH_ROWS: '20' })).toMatchObject({ workloads: [12], iterations: 2 });
    expect(parseConfig([], { BENCH_ROWS: '21' }).workloads).toEqual([21]);
    expect(Object.isFrozen(quick.workloads)).toBe(true);
  });

  test.each(['0', '-1', '1.5', 'Infinity', 'NaN', '1e2', '01', '', '9007199254740993'])('rejects invalid numeric control %j', value => {
    expect(() => parseConfig([], { BENCH_ITERS: value })).toThrow();
    expect(() => parseConfig([], { BENCH_ROWS: value })).toThrow();
    expect(() => parseConfig([`--rows=${value}`])).toThrow();
  });

  test.each([
    ['--rows=1000001'], ['--iterations=21'], ['--unknown'], ['--rows'], ['--child=value'],
    ['--rows=1', '--rows=2'], ['--iterations=1', '--iterations=2'], ['--parser=jtcsv'], ['--child'],
    ['--child', '--parser=../../file', '--fixture=plain', '--rows=1'],
    ['--child', '--parser=jtcsv', '--fixture=unknown', '--rows=1']
  ])('rejects invalid CLI %j', (...args: string[]) => {
    expect(() => parseConfig(args)).toThrow();
  });

  test('does not let overrides conceal invalid environment or exceed quick limits', () => {
    expect(() => parseConfig(['--iterations=1'], { BENCH_ITERS: 'bad' })).toThrow();
    expect(() => parseConfig([], { BENCH_QUICK: 'true' })).toThrow();
    expect(() => parseConfig(['--rows=10001'], { BENCH_QUICK: '1' })).toThrow(/Quick mode/);
    expect(() => parseConfig([], { BENCH_ITERS: '21' })).toThrow();
  });

  test('median is numeric, averages the middle pair, and does not mutate samples', () => {
    const samples = [10, 2, 1, 4];
    expect(median(samples)).toBe(3);
    expect(samples).toEqual([10, 2, 1, 4]);
    expect(median([3, 1, 2])).toBe(2);
    expect(() => median([])).toThrow();
    expect(() => median([NaN])).toThrow();
  });

  test.each(FIXTURES)('%s is deterministic and every installed parser returns all expected cells', async (id: string) => {
    const fixture = makeFixture(id, 35);
    expect(makeFixture(id, 35)).toEqual(fixture);
    expect(fixture.csvBytes).toBe(Buffer.byteLength(fixture.csv, 'utf8'));
    expect(fixture.expected).toHaveLength(35);
    for (const parser of PARSERS) {
      const rows = await loadParser(parser.id)(fixture.csv);
      expect(rows).toEqual(fixture.expected);
      expect(validateResult(rows, fixture)).toBe(fixture.expectedHash);
      expect(rows.every((row: Record<string, unknown>) => Object.values(row).every(value => value === null || typeof value === 'string'))).toBe(true);
    }
    if (id === 'quoted-multiline') {
      expect(fixture.csv).toContain('\r\n');
      expect(fixture.csv).toContain('""hello""\n');
      expect(fixture.csv).toContain('""hello""\r\n');
      expect(fixture.csvBytes).toBeGreaterThan(fixture.csv.length);
    }
    if (id === 'wide-empty') {
      expect(fixture.expected[0]).toMatchObject({ postal_code: '00123', balance: '0001.50', active: 'false', null_text: 'null', team: null, display_name: ' Customer 0 ' });
      expect(fixture.columns.length).toBe(16);
    }
  });

  test('canonicalization changes only empty strings and never masks numeric coercion', () => {
    expect(normalizeRows([{ a: '', b: '001', c: 'false', d: 'null', e: ' ', f: null }]))
      .toEqual([{ a: null, b: '001', c: 'false', d: 'null', e: ' ', f: null }]);
    const fixture = makeFixture('plain', 2);
    expect(() => validateResult(normalizeRows(fixture.expected.map((row: Record<string, string>) => ({ ...row, id: Number(row.id) }))), fixture)).toThrow(/Incorrect fields/);
    expect(() => loadParser('missing')).toThrow();
    expect(() => makeFixture('missing', 1)).toThrow();
  });

  test('correctness gate rejects a dropping parser before warmup or any timed sample', async () => {
    const fixture = makeFixture('plain', 3);
    const droppingParser = jest.fn(() => fixture.expected.slice(1));
    await expect(measureCandidate(droppingParser, fixture, 2)).rejects.toThrow(/Incorrect row count/);
    expect(droppingParser).toHaveBeenCalledTimes(1);
    const broken = fixture.expected.map((row: object) => ({ ...row, __parsed_extra: ['lost'] }));
    expect(() => validateResult(broken, fixture)).toThrow(/Incorrect fields/);
  });

  test('checks every timed result rather than just warmup and reports all samples', async () => {
    const fixture = makeFixture('wide-empty', 4);
    let calls = 0;
    await expect(measureCandidate(() => ++calls <= 2 ? fixture.expected : fixture.expected.slice(1), fixture, 1))
      .rejects.toThrow(/Incorrect row count/);
    const metrics = await measureCandidate(loadParser('jtcsv-fast'), fixture, 2);
    expect(metrics.samples).toHaveLength(2);
    expect(metrics.hashes).toEqual([fixture.expectedHash, fixture.expectedHash]);
    expect(metrics.median).toBe(median(metrics.samples));
    expect(metrics.memory.peakRssBytes).toBeGreaterThan(0);
    expect(metrics.retainedResultRows).toBe(4);
  });

  test('parent launches a fresh GC-enabled process with watchdog and bounded JSON output', () => {
    const execute = jest.fn(() => {
      throw { code: 'ETIMEDOUT', stderr: 'watchdog' };
    });
    expect(() => runCase('papaparse', 'plain', 5, 1, execute)).toThrow(/ETIMEDOUT.*watchdog/);
    const [executable, args, options] = execute.mock.calls[0] as unknown as [string, string[], { env: NodeJS.ProcessEnv }];
    expect(executable).toBe(process.execPath);
    expect(args).toContain('--expose-gc');
    expect(args).toContain('--max-old-space-size=4096');
    expect(args.slice(-5)).toEqual(['--child', '--parser=papaparse', '--fixture=plain', '--rows=5', '--iterations=1']);
    expect(options).toMatchObject({ timeout: 120000, maxBuffer: 10 * 1024 * 1024, shell: false, killSignal: 'SIGKILL' });
    expect(Object.keys(options.env).some(key => /^(NODE_OPTIONS|NODE_PATH)$/i.test(key))).toBe(false);
    expect(LIMITS.timeoutMs).toBe(120000);
  });

  test('real child emits only validated JSON with runtime, versions, bytes and memory', () => {
    const result = runCase('csv-parse', 'quoted-multiline', 5, 1);
    expect(result).toMatchObject({ comparatorRevision: COMPARATOR_REVISION, parser: 'csv-parse', rows: 5, columns: 5 });
    expect(result.csvBytes).toBe(makeFixture('quoted-multiline', 5).csvBytes);
    expect(Object.keys(result.runtime.versions).sort()).toEqual(['csv-parse', 'fast-csv', 'jtcsv', 'papaparse']);
    expect(result.runtime).toMatchObject({ node: process.version, arch: process.arch, gcExposed: true });
    expect(result.runtime.distSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(() => runCase('csv-parse', 'quoted-multiline', 5, 1, () => JSON.stringify({ ...result, hashes: ['wrong'] }))).toThrow(/Unvalidated/);
    expect(() => runCase('csv-parse', 'quoted-multiline', 5, 1, () => `noise\n${JSON.stringify(result)}`)).toThrow();
  });

  test('CLI fails unknown arguments before any child or artifact generation', () => {
    const result = spawnSync(process.execPath, [path.resolve(__dirname, '../scripts/bench-vs-competitors.js'), '--rows=NaN'], {
      encoding: 'utf8', timeout: 5000, windowsHide: true
    });
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toMatch(/--rows must be an integer/);
  });
});
