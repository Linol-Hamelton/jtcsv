/* eslint-disable @typescript-eslint/no-require-imports */
import fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
const { parseConfig, readBuild, loadParser, runCase } = require('../scripts/bench-parser-change');
const { makeFixture, validateResult } = require('../scripts/bench-vs-competitors');
const { artifactFingerprint } = require('../scripts/verify-build-artifacts');
const baseline = path.resolve('snapshot/dist');
const args = [`--baseline-dist=${baseline}`, '--rows=3', '--iterations=2'];

describe('paired parser benchmark (no performance children)', () => {
  test('defaults and bounded controls are explicit; importing has no writes', () => {
    expect(parseConfig([args[0]])).toMatchObject({ baselineDist: baseline, rows: 100000, iterations: 5, child: false });
    const writes = jest.spyOn(fs, 'writeFileSync');
    jest.isolateModules(() => require('../scripts/bench-parser-change'));
    expect(writes).not.toHaveBeenCalled();
    writes.mockRestore();
  });

  test.each([[], ['--unknown'], ['--rows=3'], [...args, '--rows=4'], [...args, '--iterations=1'],
    [...args, args[0]], [...args, '--fixtures=plain'], [...args, '--child'], [...args, '--child=false'],
    [...args, '--fast=true'], ['--baseline-dist='], ['--baseline-dist=other'], ['--baseline-dist=dist'],
    [...args, '--stage=current'], [...args, '--child', '--stage=unknown', '--fixture=plain', '--fast=true']])('rejects invalid CLI %j', (...input: string[]) => {
    expect(() => parseConfig(input)).toThrow();
  });

  test.each(['0', '-1', '1.5', 'Infinity', 'NaN', '1e2', '01', '', '9007199254740993'])('rejects invalid numbers %j', value => {
    expect(() => parseConfig([args[0], `--rows=${value}`])).toThrow();
    expect(() => parseConfig([args[0], `--iterations=${value}`])).toThrow();
  });

  test('rejects excessive controls and accepts complete child controls', () => {
    expect(() => parseConfig([args[0], '--rows=1000001'])).toThrow();
    expect(() => parseConfig([args[0], '--iterations=21'])).toThrow();
    expect(parseConfig([...args, '--child', '--stage=current', '--fixture=plain', '--fast=false'])).toMatchObject({ child: true, useFastPath: false });
  });

  test('baseline fingerprint is checked without claiming source verification or changing artifacts', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'jtcsv-pair-'));
    const dist = path.join(root, 'dist');
    try {
      fs.mkdirSync(dist);
      fs.writeFileSync(path.join(dist, 'index.cjs.js'), 'module.exports = {};');
      const stamp = { version: 1, source: 'a'.repeat(64), artifacts: artifactFingerprint(root) };
      fs.writeFileSync(path.join(dist, '.jtcsv-build.json'), JSON.stringify(stamp));
      expect(readBuild(dist)).toMatchObject({ sourceVerified: false, declaredVersion: null, buildSourceSha256: stamp.source, buildArtifactsSha256: stamp.artifacts });
      expect(fs.readdirSync(dist).sort()).toEqual(['.jtcsv-build.json', 'index.cjs.js']);
      fs.appendFileSync(path.join(dist, 'index.cjs.js'), '\n');
      expect(() => readBuild(dist)).toThrow(/fingerprint mismatch/);
      expect(() => readBuild(path.resolve('dist'))).toThrow(/differ from current/);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  function fake() {
    const fixture = makeFixture('plain', 3);
    const build = { dist: baseline };
    const result = { stage: 'baseline', fixture: 'plain', useFastPath: false, rows: 3, retainedResultRows: 3,
      columns: fixture.columns.length, csvBytes: fixture.csvBytes, expectedHash: fixture.expectedHash, build,
      samples: [2, 4], median: 3, min: 2, max: 4, hashes: [fixture.expectedHash, fixture.expectedHash],
      runtime: { node: process.version, v8: process.versions.v8, platform: process.platform, arch: process.arch,
        execPath: process.execPath, execArgv: ['--expose-gc', '--max-old-space-size=4096'], gcExposed: true },
      memory: { before: { heapUsedBytes: 10, rssBytes: 20 }, after: { heapUsedBytes: 15, rssBytes: 25 }, heapUsedDeltaBytes: 5, peakRssBytes: 30 } };
    return { fixture, build, result };
  }

  test('launches safely without a shell and strips inherited Node injection controls', () => {
    const { fixture, build, result } = fake();
    const config = parseConfig([`--baseline-dist=${path.resolve('snapshot; echo injected/dist')}`, '--rows=3', '--iterations=2']);
    const execute = jest.fn(() => JSON.stringify(result));
    const saved = { NODE_OPTIONS: process.env.NODE_OPTIONS, NODE_PATH: process.env.NODE_PATH };
    process.env.NODE_OPTIONS = '--trace-warnings'; process.env.NODE_PATH = 'injected';
    try {
      expect(runCase(config, 'baseline', fixture, false, build, execute).memory.peakRssMiB).toBe(30 / 1048576);
      const [executable, childArgs, options] = execute.mock.calls[0] as unknown as [string, string[], { env: NodeJS.ProcessEnv }];
      expect(executable).toBe(process.execPath);
      expect(childArgs).toContain(`--baseline-dist=${config.baselineDist}`);
      expect(options).toMatchObject({ shell: false, timeout: 120000, maxBuffer: 10485760, killSignal: 'SIGKILL' });
      expect(Object.keys(options.env).some(key => /^(NODE_OPTIONS|NODE_PATH)$/i.test(key))).toBe(false);
    } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = value;
        }
      }
    }
  });

  test.each(['hash', 'expectedHash', 'count', 'memory', 'delta', 'peak', 'samples', 'median', 'runtime', 'build'])('rejects fake child %s', invalid => {
    const { fixture, build, result } = fake();
    const corrupt: Record<string, () => void> = {
      hash: () => {
        result.hashes[0] = 'wrong'; 
      },
      expectedHash: () => {
        result.expectedHash = 'b'.repeat(64); 
      },
      count: () => {
        result.retainedResultRows--; 
      },
      memory: () => {
        result.memory.before.rssBytes = -1; 
      },
      delta: () => {
        result.memory.heapUsedDeltaBytes = 99; 
      },
      peak: () => {
        result.memory.peakRssBytes = 1; 
      },
      samples: () => {
        result.samples = [1]; 
      },
      median: () => {
        result.median = 99; 
      },
      runtime: () => {
        result.runtime.node = 'other'; 
      },
      build: () => {
        result.build = { dist: 'other' }; 
      }
    };
    corrupt[invalid]();
    expect(() => runCase(parseConfig(args), 'baseline', fixture, false, build, () => JSON.stringify(result))).toThrow();
  });

  test('child errors retain watchdog context', () => {
    const { fixture, build } = fake();
    expect(() => runCase(parseConfig(args), 'baseline', fixture, false, build, () => {
      throw { code: 'ETIMEDOUT', stderr: 'watchdog' };
    })).toThrow(/ETIMEDOUT.*watchdog/);
  });

  test('tiny quoted fixture exercises the source adapter with identical options, without timing or a build dependency', async () => {
    const fixture = makeFixture('quoted-multiline', 3);
    const parser = jest.fn(require('../csv-to-json').csvToJson);
    const entry = path.join(baseline, 'index.cjs.js');
    jest.doMock(entry, () => ({ csvToJson: parser }), { virtual: true });
    try {
      for (const fast of [false, true]) {
        expect(validateResult(await loadParser(baseline, fast)(fixture.csv), fixture)).toBe(fixture.expectedHash);
        expect(parser).toHaveBeenLastCalledWith(fixture.csv, {
          delimiter: ',', autoDetect: false, hasHeaders: true, trim: false, parseNumbers: false, parseBooleans: false,
          normalizeQuotes: false, repairRowShifts: false, useFastPath: fast, fastPathMode: 'objects'
        });
      }
    } finally {
      jest.dontMock(entry);
    }
  });
});
