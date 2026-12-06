#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { FIXTURES, LIMITS, makeFixture, normalizeRows, measureCandidate, median } = require('./bench-vs-competitors');
const { verify, artifactFingerprint } = require('./verify-build-artifacts');
const ROOT = path.resolve(__dirname, '..');
const CURRENT = path.join(ROOT, 'dist');
const HASH = /^[a-f0-9]{64}$/;

function parseConfig(args = []) {
  const flags = new Map();
  for (const arg of args) {
    assert.equal(typeof arg, 'string', 'Arguments must be strings');
    const match = /^(--baseline-dist|--rows|--iterations|--child|--stage|--fixture|--fast)(?:=(.*))?$/.exec(arg);
    assert(match && !flags.has(match[1]), `Unknown or duplicate argument: ${arg}`);
    assert(match[1] === '--child' ? match[2] === undefined : !!match[2], `Invalid argument: ${arg}`);
    flags.set(match[1], match[2]);
  }
  assert(flags.has('--baseline-dist'), '--baseline-dist is required');
  const baselineDist = path.resolve(flags.get('--baseline-dist'));
  assert.equal(path.basename(baselineDist), 'dist', 'Baseline directory must be named dist');
  assert.notEqual(baselineDist, CURRENT, 'Baseline must differ from current dist');
  const integer = (name, fallback, max) => {
    const value = flags.get(name) ?? String(fallback);
    assert(/^[1-9][0-9]*$/.test(value) && Number.isSafeInteger(Number(value)) && Number(value) <= max,
      `${name} must be an integer between 1 and ${max}`);
    return Number(value);
  };
  const child = flags.has('--child');
  const stage = flags.get('--stage');
  const fixture = flags.get('--fixture');
  const fast = flags.get('--fast');
  assert(child ? ['baseline', 'current'].includes(stage) && FIXTURES.includes(fixture) && ['true', 'false'].includes(fast) :
    !['--stage', '--fixture', '--fast'].some(key => flags.has(key)), 'Invalid internal child controls');
  return { baselineDist, rows: integer('--rows', 100000, LIMITS.rows), iterations: integer('--iterations', 5, LIMITS.iterations),
    child, stage, fixture, useFastPath: fast === 'true' };
}

function readBuild(dist, sourceVerified = false) {
  assert.equal(path.basename(dist), 'dist', 'Build directory must be named dist');
  if (!sourceVerified) {
    assert.notEqual(dist, CURRENT, 'Baseline must differ from current dist');
    if (fs.existsSync(CURRENT)) {
      assert.notEqual(fs.realpathSync(dist), fs.realpathSync(CURRENT), 'Baseline must differ from current dist');
    }
  }
  if (sourceVerified) {
    verify(ROOT);
  }
  const stamp = JSON.parse(fs.readFileSync(path.join(dist, '.jtcsv-build.json'), 'utf8'));
  assert(stamp.version === 1 && HASH.test(stamp.source) && HASH.test(stamp.artifacts), 'Invalid build stamp');
  assert.equal(artifactFingerprint(path.dirname(dist)), stamp.artifacts, 'Build artifact fingerprint mismatch');
  const distSha256 = createHash('sha256').update(fs.readFileSync(path.join(dist, 'index.cjs.js'))).digest('hex');
  return { dist, distSha256, buildSourceSha256: stamp.source, buildArtifactsSha256: stamp.artifacts, sourceVerified,
    declaredVersion: sourceVerified ? require('../package.json').version : null };
}

function loadParser(dist, useFastPath) {
  const { csvToJson } = require(path.join(dist, 'index.cjs.js'));
  assert.equal(typeof csvToJson, 'function', 'Build must export csvToJson');
  return async csv => normalizeRows(await csvToJson(csv, {
    delimiter: ',', autoDetect: false, hasHeaders: true, trim: false, parseNumbers: false, parseBooleans: false,
    normalizeQuotes: false, repairRowShifts: false, useFastPath, fastPathMode: 'objects'
  }));
}

async function runChild(config) {
  assert.equal(typeof global.gc, 'function', 'Child requires --expose-gc');
  const build = readBuild(config.stage === 'baseline' ? config.baselineDist : CURRENT, config.stage === 'current');
  const fixture = makeFixture(config.fixture, config.rows);
  const metrics = await measureCandidate(loadParser(build.dist, config.useFastPath), fixture, config.iterations);
  return { stage: config.stage, fixture: fixture.id, useFastPath: config.useFastPath, rows: fixture.rows,
    columns: fixture.columns.length, csvBytes: fixture.csvBytes, expectedHash: fixture.expectedHash, build,
    runtime: { node: process.version, v8: process.versions.v8, platform: process.platform, arch: process.arch,
      cpu: os.cpus()[0]?.model, execPath: process.execPath, execArgv: process.execArgv, gcExposed: true }, ...metrics };
}

function runCase(config, stage, fixture, useFastPath, build, execute = execFileSync) {
  const args = ['--child', `--baseline-dist=${config.baselineDist}`, `--stage=${stage}`, `--fixture=${fixture.id}`,
    `--fast=${useFastPath}`, `--rows=${config.rows}`, `--iterations=${config.iterations}`];
  parseConfig(args);
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(NODE_OPTIONS|NODE_PATH)$/i.test(key)) {
      delete env[key];
    }
  }
  let stdout;
  try {
    stdout = execute(process.execPath, ['--expose-gc', '--max-old-space-size=4096', __filename, ...args], {
      cwd: ROOT, env, shell: false, windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
      timeout: LIMITS.timeoutMs, killSignal: 'SIGKILL', maxBuffer: LIMITS.maxBuffer
    });
  } catch (error) {
    throw new Error(`${stage}/${fixture.id}/${useFastPath} failed (${error.code || error.status}): ${error.stderr || error.message}`, { cause: error });
  }
  const result = JSON.parse(stdout);
  for (const [key, value] of Object.entries({ stage, fixture: fixture.id, useFastPath, rows: fixture.rows,
    retainedResultRows: fixture.rows, columns: fixture.columns.length, csvBytes: fixture.csvBytes, expectedHash: fixture.expectedHash, build })) {
    assert.deepEqual(result[key], value, `Invalid child ${key}`);
  }
  assert(result.samples.length === config.iterations && result.samples.every(n => Number.isFinite(n) && n > 0), 'Invalid timing samples');
  assert.equal(result.median, median(result.samples));
  assert.equal(result.min, Math.min(...result.samples));
  assert.equal(result.max, Math.max(...result.samples));
  assert(result.hashes.length === config.iterations && result.hashes.every(hash => hash === fixture.expectedHash), 'Invalid output hashes');
  for (const [key, value] of Object.entries({ node: process.version, v8: process.versions.v8, platform: process.platform,
    arch: process.arch, execPath: process.execPath, gcExposed: true })) {
    assert.equal(result.runtime[key], value, `Invalid runtime ${key}`);
  }
  assert(result.runtime.execArgv.includes('--expose-gc') && result.runtime.execArgv.includes('--max-old-space-size=4096'), 'Invalid child flags');
  const memory = result.memory;
  assert([memory.before.heapUsedBytes, memory.before.rssBytes, memory.after.heapUsedBytes, memory.after.rssBytes, memory.peakRssBytes]
    .every(value => Number.isSafeInteger(value) && value > 0), 'Invalid memory bytes');
  assert.equal(memory.heapUsedDeltaBytes, memory.after.heapUsedBytes - memory.before.heapUsedBytes, 'Invalid heap delta');
  assert(memory.peakRssBytes >= Math.max(memory.before.rssBytes, memory.after.rssBytes), 'Invalid peak RSS');
  memory.peakRssMiB = memory.peakRssBytes / 1024 / 1024;
  return result;
}

async function main(args = process.argv.slice(2)) {
  const config = parseConfig(args);
  if (config.child) {
    return process.stdout.write(`${JSON.stringify(await runChild(config))}\n`);
  }
  const builds = { current: readBuild(CURRENT, true), baseline: readBuild(config.baselineDist) };
  const cases = [];
  const pairs = [];
  for (const id of FIXTURES) {
    const fixture = makeFixture(id, config.rows);
    for (const useFastPath of [false, true]) {
      const baseline = runCase(config, 'baseline', fixture, useFastPath, builds.baseline);
      const current = runCase(config, 'current', fixture, useFastPath, builds.current);
      cases.push(baseline, current);
      const speedupPercent = (1 - current.median / baseline.median) * 100;
      pairs.push({ fixture: id, useFastPath, baselineMedianMs: baseline.median, currentMedianMs: current.median, speedupPercent });
      console.log(`${id} fast=${useFastPath}: ${baseline.median.toFixed(2)} -> ${current.median.toFixed(2)} ms (${speedupPercent.toFixed(2)}%)`);
    }
  }
  // Refuse to publish a report if either artifact changed during the paired run.
  assert.deepEqual(readBuild(CURRENT, true), builds.current);
  assert.deepEqual(readBuild(config.baselineDist), builds.baseline);
  const report = { revision: 1, generatedAt: new Date().toISOString(), config, builds, methodology: {
    timing: 'Fresh sequential child per fixture/useFastPath/stage, baseline then current; correctness gate, one validated warmup, GC before every sample. Parse, row collection and identical empty-to-null scan timed; full-row assertions and SHA-256 excluded.',
    semantics: 'Same core 5.x csvToJson options as bench-vs-competitors: comma, headers, no typing/trimming/repair/quote normalization; object rows with string|null cells. No forced fast mode.',
    provenance: 'Current source and artifacts verified. Baseline artifacts match recorded stamp; baseline source unavailable and NOT verified, source hash only recorded. Baseline package version unknown.',
    memory: 'Bytes and peakRssMiB (bytes/1048576), whole-process RSS including fixture, expected data, validation and retained output; not parser-only allocations. Heap delta is post-GC retained memory, not allocation volume.',
    limitations: 'Synthetic fixtures; fixed baseline/current order may retain machine drift. Speedup percent = (1 - current median / baseline median) * 100; negative means regression.'
  }, cases, pairs };
  fs.mkdirSync(path.join(ROOT, 'benchmarks'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'benchmarks/parser-change.json'), `${JSON.stringify(report, null, 2)}\n`);
  return report;
}

module.exports = { parseConfig, readBuild, loadParser, runChild, runCase, main };
if (require.main === module) {
  main().catch(error => {
    console.error(error); process.exitCode = 1;
  });
}
