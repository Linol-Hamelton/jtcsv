import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

const { LIMITS, WORKLOADS, parseArgs, verifyAssets, runParent } = require('../scripts/verify-import-load.js');

describe('built import load gate control plane (no load workloads)', () => {
  let temp: string;
  const script = path.resolve(__dirname, '../scripts/verify-import-load.js');
  beforeEach(() => { temp = fs.mkdtempSync(path.join(os.tmpdir(), 'jtcsv import load ')); });
  afterEach(() => { fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3 }); });

  function file(name: string, value = '') {
    const target = path.join(temp, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, value);
    return target;
  }

  function assets() {
    file('dist/import.cjs.js', 'exports.inspectCsv = () => {};');
    file('dist/import-stream.cjs.js', 'exports.inspectCsvStream = () => {};');
  }

  const output = () => WORKLOADS.map((workload: string) => JSON.stringify({ workload, status: 'passed' })).join('\n');

  test('defaults exercise full load, with order-independent bounded overrides', () => {
    expect(parseArgs()).toEqual({ inputMiB: 32, iterations: 100 });
    expect(parseArgs(['--quick'])).toEqual({ inputMiB: 4, iterations: 10 });
    expect(parseArgs(['--input-mib=128', '--iterations=200'])).toEqual({ inputMiB: 128, iterations: 200 });
    expect(parseArgs(['--input-mib=32', '--quick', '--iterations=50'])).toEqual({ inputMiB: 32, iterations: 50 });
    expect(parseArgs(['--quick', '--input-mib=1', '--iterations=1'])).toEqual({ inputMiB: 1, iterations: 1 });
    expect(Object.isFrozen(parseArgs())).toBe(true);
    expect(LIMITS).toMatchObject({ chunkBytes: 16384, timeoutMs: 180000, retainedHeapBytes: 100 * 1024 * 1024, heapDriftBytes: 64 * 1024 * 1024 });
  });

  test.each([
    ['--unknown'], ['--quick=true'], ['--input-mib'], ['--input-mib=0'], ['--input-mib=129'],
    ['--input-mib=1.5'], ['--input-mib=-1'], ['--input-mib=Infinity'], ['--input-mib=1e2'],
    ['--input-mib=9007199254740993'], ['--iterations=0'], ['--iterations=201'], ['--iterations=NaN'],
    ['--iterations=01'], ['--quick', '--quick'], ['--input-mib=1', '--input-mib=2'],
    ['--iterations=1', '--iterations=2'], ['--child'], ['--root=elsewhere']
  ])('rejects invalid CLI configuration %j', (...args: string[]) => {
    expect(() => parseArgs(args)).toThrow();
  });

  test('requires both exact built assets and never resolves TypeScript source', () => {
    file('src/import/inspect-csv.ts');
    file('src/import/inspect-csv-stream.ts');
    expect(() => verifyAssets(temp)).toThrow(/Missing built asset: dist\/import.cjs.js/);
    file('dist/import.cjs.js');
    expect(() => verifyAssets(temp)).toThrow(/Missing built asset: dist\/import-stream.cjs.js/);
    file('dist/import-stream.cjs.js');
    const found = verifyAssets(temp);
    expect(found).toEqual({
      root: fs.realpathSync(temp), inspector: fs.realpathSync(path.join(temp, 'dist/import.cjs.js')),
      stream: fs.realpathSync(path.join(temp, 'dist/import-stream.cjs.js'))
    });
  });

  test('rejects directories and junctions that send assets outside the root', () => {
    fs.mkdirSync(path.join(temp, 'dist/import.cjs.js'), { recursive: true });
    expect(() => verifyAssets(temp)).toThrow(/Missing built asset/);
    fs.rmSync(path.join(temp, 'dist'), { recursive: true });
    const outside = path.join(temp, 'outside');
    const root = path.join(temp, 'root');
    file('outside/import.cjs.js');
    file('outside/import-stream.cjs.js');
    fs.mkdirSync(root);
    fs.symlinkSync(outside, path.join(root, 'dist'), 'junction');
    expect(() => verifyAssets(root)).toThrow(/Built asset escapes root/);
  });

  test('parent enforces the heap, GC, watchdog, safe argv, and sanitized environment', () => {
    assets();
    const execute = jest.fn(() => output());
    expect(runParent(parseArgs(['--input-mib=32', '--iterations=50']), { root: temp, execute })).toBe(`${output()}\n`);
    expect(execute).toHaveBeenCalledTimes(1);
    const [executable, args, options] = execute.mock.calls[0] as unknown as [string, string[], { env: NodeJS.ProcessEnv }];
    expect(executable).toBe(process.execPath);
    expect(args).toEqual([
      '--max-old-space-size=128', '--expose-gc', path.join(fs.realpathSync(temp), 'scripts/verify-import-load.js'),
      '--child', '--input-mib=32', '--iterations=50'
    ]);
    expect(options).toMatchObject({
      cwd: fs.realpathSync(temp), encoding: 'utf8', shell: false, windowsHide: true,
      timeout: 180000, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe']
    });
    expect(Object.keys(options.env).some(key => /^(NODE_OPTIONS|NODE_PATH)$/i.test(key))).toBe(false);
  });

  test('bad controls or missing assets fail before starting a child', () => {
    const execute = jest.fn();
    expect(() => runParent({ inputMiB: 129, iterations: 1 }, { root: temp, execute })).toThrow(/between 1 and 128/);
    expect(() => runParent(parseArgs(), { root: temp, execute })).toThrow(/Missing built asset/);
    expect(execute).not.toHaveBeenCalled();
  });

  test.each([
    ['', /every workload/],
    [JSON.stringify({ workload: 'large-stream', status: 'passed' }), /every workload/],
    [Array(4).fill(JSON.stringify({ workload: 'wrong', status: 'passed' })).join('\n'), /Unexpected child workload/],
    [WORKLOADS.map((workload: string) => JSON.stringify({ workload, status: 'failed' })).join('\n'), /did not pass/],
    ['not json\nnot json\nnot json\nnot json', /JSON|Unexpected token/]
  ])('fails closed on incomplete or invalid child output', (stdout, expected) => {
    assets();
    expect(() => runParent(parseArgs(), { root: temp, execute: () => stdout })).toThrow(expected);
  });

  test.each([
    [{ code: 'ETIMEDOUT', stdout: 'partial metrics', stderr: 'watchdog' }, /timed out after 180000ms/],
    [{ status: 1, stdout: '', stderr: 'assertion failed' }, /failed \(exit 1\)/],
    [{ status: null, code: 'ENOMEM', stderr: 'heap exhausted' }, /failed \(exit ENOMEM\)/]
  ])('surfaces subprocess failure context', (failure, expected) => {
    assets();
    expect(() => runParent(parseArgs(), { root: temp, execute: () => { throw failure; } })).toThrow(expected);
    expect(() => runParent(parseArgs(), { root: temp, execute: () => { throw failure; } })).toThrow(failure.stderr);
  });

  test('actual CLI rejects unknown arguments without running any workload', () => {
    const result = spawnSync(process.execPath, [script, '--iterations=201'], { encoding: 'utf8', timeout: 5000, windowsHide: true });
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toMatch(/--iterations must be an integer between 1 and 200/);
  });

  test('actual CLI fails for missing dist even when source fixtures exist', () => {
    const copied = file('scripts/verify-import-load.js', fs.readFileSync(script, 'utf8'));
    file('src/import/inspect-csv.ts');
    const result = spawnSync(process.execPath, [copied, '--quick'], { encoding: 'utf8', timeout: 5000, windowsHide: true });
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toMatch(/Missing built asset: dist\/import.cjs.js/);
  });

  test.each(['inspector', 'stream'])('child requires the actual built %s export, without compiling source', missing => {
    const copied = file('scripts/verify-import-load.js', fs.readFileSync(script, 'utf8'));
    file('dist/import.cjs.js', missing === 'inspector' ? 'module.exports = {};' : 'exports.inspectCsv = () => {};');
    file('dist/import-stream.cjs.js', missing === 'stream' ? 'module.exports = {};' : 'exports.inspectCsvStream = () => {};');
    file('src/import/inspect-csv.ts', 'throw new Error("must not compile source");');
    const result = spawnSync(process.execPath, ['--max-old-space-size=128', '--expose-gc', copied, '--child', '--quick'], {
      encoding: 'utf8', timeout: 5000, windowsHide: true
    });
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toMatch(missing === 'inspector' ? /Built sync inspector export missing/ : /Built stream inspector export missing/);
    expect(result.stderr).not.toContain('must not compile source');
  });

  test('internal child mode cannot silently run without constrained heap and exposed GC', () => {
    expect(() => execFileSync(process.execPath, [script, '--child', '--quick'], {
      encoding: 'utf8', timeout: 5000, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']
    })).toThrow(/Child requires --max-old-space-size=128 --expose-gc/);
  });
});
