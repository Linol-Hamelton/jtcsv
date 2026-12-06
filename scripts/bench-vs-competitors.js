#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports */
'use strict';

// Run against an existing build. BENCH_QUICK=1 selects 10K rows per fixture;
// --rows=1000 overrides sizes for smoke runs. BENCH_ITERS (or --iterations) is 1..20.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { verify: verifyBuild } = require('./verify-build-artifacts');

const ROOT = path.resolve(__dirname, '..');
const COMPARATOR_REVISION = 2;
const LIMITS = Object.freeze({ rows: 1_000_000, iterations: 20, timeoutMs: 120_000, maxBuffer: 10 * 1024 * 1024 });
const FIXTURES = Object.freeze(['plain', 'quoted-multiline', 'wide-empty']);
const PARSERS = Object.freeze([
  { id: 'jtcsv', label: 'jtcsv' }, { id: 'jtcsv-fast', label: 'jtcsv (fastPath)' },
  { id: 'papaparse', label: 'papaparse' }, { id: 'csv-parse', label: 'csv-parse' },
  { id: 'fast-csv', label: 'fast-csv' }
].map(Object.freeze));

function integer(value, name, max) {
  assert(/^[1-9][0-9]*$/.test(String(value)), `${name} must be an integer between 1 and ${max}`);
  const number = Number(value);
  assert(Number.isSafeInteger(number) && number <= max, `${name} must be an integer between 1 and ${max}`);
  return number;
}

function parseConfig(args = [], env = {}) {
  const flags = new Map();
  for (const arg of args) {
    assert.equal(typeof arg, 'string', 'Arguments must be strings');
    const match = /^(--child|--rows|--iterations|--parser|--fixture)(?:=(.*))?$/.exec(arg);
    assert(match && !flags.has(match[1]), `Unknown or duplicate argument: ${arg}`);
    assert(match[1] === '--child' ? match[2] === undefined : match[2] !== undefined, `Invalid argument: ${arg}`);
    flags.set(match[1], match[2]);
  }
  const child = flags.has('--child');
  const parser = flags.get('--parser');
  const fixture = flags.get('--fixture');
  assert(child ? PARSERS.some(p => p.id === parser) && FIXTURES.includes(fixture) && flags.has('--rows') :
    !flags.has('--parser') && !flags.has('--fixture'), 'Internal child requires a known parser, fixture and explicit rows');
  assert(env.BENCH_QUICK === undefined || /^(0|1)$/.test(env.BENCH_QUICK), 'BENCH_QUICK must be 0 or 1');
  // Validate environment controls even when a CLI override is supplied.
  const envIterations = env.BENCH_ITERS === undefined ? 5 : integer(env.BENCH_ITERS, 'BENCH_ITERS', LIMITS.iterations);
  const envRows = env.BENCH_ROWS === undefined ? undefined : integer(env.BENCH_ROWS, 'BENCH_ROWS', LIMITS.rows);
  const iterations = flags.has('--iterations') ? integer(flags.get('--iterations'), '--iterations', LIMITS.iterations) : envIterations;
  const rows = flags.has('--rows') ? integer(flags.get('--rows'), '--rows', LIMITS.rows) : envRows;
  const workloads = rows === undefined ? (env.BENCH_QUICK === '1' ? [10_000] : [10_000, 100_000, 1_000_000]) : [rows];
  assert(env.BENCH_QUICK !== '1' || workloads.every(n => n <= 10_000), 'Quick mode is limited to 10000 rows per fixture');
  return Object.freeze({ child, parser, fixture, iterations, workloads: Object.freeze(workloads) });
}

function median(values) {
  assert(values.length > 0 && values.every(Number.isFinite), 'Median requires finite samples');
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function hashRows(rows) {
  const hash = createHash('sha256');
  for (const row of rows) {
    hash.update(JSON.stringify(row)).update('\n');
  }
  return hash.digest('hex');
}

function makeFixture(id, count) {
  assert(FIXTURES.includes(id), `Unknown fixture: ${id}`);
  count = integer(count, 'rows', LIMITS.rows);
  const columns = id === 'plain' ? ['id', 'name', 'email', 'tag', 'score', 'active'] :
    id === 'quoted-multiline' ? ['id', 'name', 'note', 'city', 'active'] :
      ['account_id', 'external_id', 'postal_code', 'balance', 'active', 'null_text', 'display_name', 'email',
        'region', 'team', 'phone', 'address2', 'comment', 'archived_at', 'custom_1', 'custom_2'];
  const eol = id === 'plain' ? '\n' : '\r\n';
  const escape = value => /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
  const parts = [columns.join(',')];
  const expected = [];
  for (let i = 0; i < count; i++) {
    const values = id === 'plain' ? [String(i), `name-${i}`, `user${i}@example.com`, `tag${i % 50}`, (i * 1.5).toFixed(2), String(i % 2 === 0)] :
      id === 'quoted-multiline' ? [String(i).padStart(8, '0'), `Zo\u00eb, ${i}`, `say "hello"${i % 2 ? '\n' : '\r\n'}line ${i}`, 'Montr\u00e9al \u6771\u4eac \uD83D\uDE00', 'false'] :
        [`acct_${String(i).padStart(10, '0')}`, `900719925474099${i % 10}`, '00123', '0001.50', 'false', 'null',
          ` Customer ${i} `, `user${i}@example.com`, i % 2 ? 'EU' : '', '', '', '', i % 3 ? '' : ' retained ', '', '', ''];
    expected.push(Object.fromEntries(columns.map((key, index) => [key, values[index] === '' ? null : values[index]])));
    parts.push(values.map(escape).join(','));
    if (i % 31 === 0) {
      parts.push('');
    }
  }
  const csv = parts.join(eol) + eol;
  return { id, rows: count, columns, csv, csvBytes: Buffer.byteLength(csv, 'utf8'), expected, expectedHash: hashRows(expected) };
}

// All adapters pay for this same full-cell scan inside the timed interval.
// No value is stringified/coerced: unexpected output types still fail validation.
function normalizeRows(rows) {
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      if (row[key] === '') {
        row[key] = null;
      }
    }
  }
  return rows;
}

function loadParser(id) {
  assert(PARSERS.some(p => p.id === id), `Unknown parser: ${id}`);
  let parse;
  if (id === 'jtcsv' || id === 'jtcsv-fast') {
    const { csvToJson } = require('../dist/index.cjs.js');
    parse = csv => csvToJson(csv, {
      delimiter: ',', autoDetect: false, hasHeaders: true, trim: false, parseNumbers: false, parseBooleans: false,
      normalizeQuotes: false, repairRowShifts: false, useFastPath: id === 'jtcsv-fast', fastPathMode: 'objects'
    });
  } else if (id === 'papaparse') {
    const papa = require('papaparse');
    parse = csv => {
      const result = papa.parse(csv, { delimiter: ',', header: true, dynamicTyping: false, skipEmptyLines: true });
      assert.deepEqual(result.errors, [], 'Papa Parse reported errors');
      return result.data;
    };
  } else if (id === 'csv-parse') {
    const { parse: csvParseSync } = require('csv-parse/sync');
    parse = csv => csvParseSync(csv, { delimiter: ',', columns: true, cast: false, trim: false, skip_empty_lines: true });
  } else {
    const fastCsv = require('@fast-csv/parse');
    parse = csv => new Promise((resolve, reject) => {
      const rows = [];
      fastCsv.parseString(csv, { delimiter: ',', headers: true, ignoreEmpty: true, trim: false })
        .on('data', row => rows.push(row)).on('error', reject).on('data-invalid', () => reject(new Error('Invalid fast-csv row')))
        .on('end', () => resolve(rows));
    });
  }
  return async csv => normalizeRows(await parse(csv));
}

function validateResult(rows, fixture) {
  assert(Array.isArray(rows), 'Parser must return object rows');
  assert.equal(rows.length, fixture.expected.length, 'Incorrect row count');
  for (let i = 0; i < rows.length; i++) {
    assert.deepEqual(rows[i], fixture.expected[i], `Incorrect fields at row ${i}`);
  }
  const hash = hashRows(rows);
  assert.equal(hash, fixture.expectedHash, 'Incorrect output hash');
  return hash;
}

async function measureCandidate(parse, fixture, iterations) {
  iterations = integer(iterations, 'iterations', LIMITS.iterations);
  validateResult(await parse(fixture.csv), fixture); // Correctness gate before warmup.
  validateResult(await parse(fixture.csv), fixture); // One separately validated warmup.
  const memory = () => ({ heapUsedBytes: process.memoryUsage().heapUsed, rssBytes: process.memoryUsage().rss });
  if (global.gc) {
    global.gc();
  }
  const before = memory();
  const samples = [];
  const hashes = [];
  let result;
  for (let i = 0; i < iterations; i++) {
    result = null;
    if (global.gc) {
      global.gc();
    }
    const start = process.hrtime.bigint();
    result = await parse(fixture.csv);
    samples.push(Number(process.hrtime.bigint() - start) / 1e6);
    hashes.push(validateResult(result, fixture)); // Assertion/hash are never timed.
  }
  if (global.gc) {
    global.gc();
  }
  const after = memory();
  return {
    median: median(samples), min: Math.min(...samples), max: Math.max(...samples), samples, hashes,
    retainedResultRows: result.length,
    memory: { before, after, heapUsedDeltaBytes: after.heapUsedBytes - before.heapUsedBytes, peakRssBytes: process.resourceUsage().maxRSS * 1024 }
  };
}

function packageVersions() {
  const versions = { jtcsv: require('../package.json').version };
  for (const [label, name, entry] of [['papaparse', 'papaparse', 'papaparse'], ['csv-parse', 'csv-parse', 'csv-parse/sync'], ['fast-csv', '@fast-csv/parse', '@fast-csv/parse']]) {
    let directory = path.dirname(require.resolve(entry));
    for (;;) {
      const manifest = path.join(directory, 'package.json');
      if (fs.existsSync(manifest) && JSON.parse(fs.readFileSync(manifest, 'utf8')).name === name) {
        versions[label] = JSON.parse(fs.readFileSync(manifest, 'utf8')).version;
        break;
      }
      const parent = path.dirname(directory);
      assert.notEqual(parent, directory, `Missing package metadata: ${name}`);
      directory = parent;
    }
  }
  return versions;
}

async function runChild(config) {
  assert(typeof global.gc === 'function', 'Child requires --expose-gc');
  const parse = loadParser(config.parser);
  const runtime = {
    node: process.version, v8: process.versions.v8, platform: process.platform, arch: process.arch,
    cpu: os.cpus()[0]?.model, gcExposed: true, execArgv: process.execArgv, versions: packageVersions(),
    distSha256: createHash('sha256').update(fs.readFileSync(path.join(ROOT, 'dist/index.cjs.js'))).digest('hex')
  };
  const build = JSON.parse(fs.readFileSync(path.join(ROOT, 'dist/.jtcsv-build.json'), 'utf8'));
  runtime.buildSourceSha256 = build.source;
  runtime.buildArtifactsSha256 = build.artifacts;
  const fixture = makeFixture(config.fixture, config.workloads[0]);
  const metrics = await measureCandidate(parse, fixture, config.iterations);
  return {
    comparatorRevision: COMPARATOR_REVISION, parser: config.parser, label: PARSERS.find(p => p.id === config.parser).label,
    fixture: fixture.id, workload: `${fixture.id} (${fixture.rows} rows)`, rows: fixture.rows, columns: fixture.columns.length,
    csvBytes: fixture.csvBytes, outputShape: 'object-rows; string|null cells; empty-to-null projection', expectedHash: fixture.expectedHash,
    runtime, ...metrics
  };
}

function runCase(parser, fixture, rows, iterations, execute = execFileSync) {
  const args = ['--child', `--parser=${parser}`, `--fixture=${fixture}`, `--rows=${rows}`, `--iterations=${iterations}`];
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
    throw new Error(`${parser}/${fixture}/${rows} failed (${error.code || error.status}): ${error.stderr || error.message}`, { cause: error });
  }
  const result = JSON.parse(stdout);
  assert.equal(result.comparatorRevision, COMPARATOR_REVISION);
  assert.equal(result.parser, parser);
  assert.equal(result.label, PARSERS.find(p => p.id === parser).label);
  assert.equal(result.fixture, fixture);
  assert.equal(result.rows, rows);
  assert.equal(result.retainedResultRows, rows);
  assert.equal(result.samples.length, iterations);
  assert(result.samples.every(n => Number.isFinite(n) && n > 0), 'Invalid timing samples');
  assert.equal(result.median, median(result.samples));
  assert.equal(result.min, Math.min(...result.samples));
  assert.equal(result.max, Math.max(...result.samples));
  assert(/^[a-f0-9]{64}$/.test(result.expectedHash) && result.hashes.length === iterations && result.hashes.every(h => h === result.expectedHash), 'Unvalidated child result');
  assert(result.runtime.gcExposed && result.memory.peakRssBytes > 0, 'Missing GC/memory metadata');
  return result;
}

async function main(args = process.argv.slice(2), env = process.env) {
  const config = parseConfig(args, args.includes('--child') ? {} : env);
  verifyBuild(ROOT);
  if (config.child) {
    process.stdout.write(`${JSON.stringify(await runChild(config))}\n`);
    return;
  }
  packageVersions(); // Missing parsers are fatal, never silently skipped.
  const cases = [];
  for (const rows of config.workloads) {
    for (const fixture of FIXTURES) {
      for (const parser of PARSERS) {
        const result = runCase(parser.id, fixture, rows, config.iterations);
        cases.push(result);
        console.log(`${result.label} \u2014 ${result.workload}: median=${result.median.toFixed(2)}ms, peakRSS=${result.memory.peakRssBytes} bytes`);
      }
    }
  }
  const report = {
    comparatorRevision: COMPARATOR_REVISION, generatedAt: new Date().toISOString(), config,
    methodology: {
      timing: 'Fresh sequential child per parser/fixture/size; correctness gate, one warmup, GC before every sample; parse + row collection + identical empty-to-null scan timed; validation/hash excluded.',
      semantics: 'Comma delimiter, headers, no typing/trimming, empty physical lines skipped; object rows with string|null cells. No compact-array comparison.',
      memory: 'Bytes; before/after heap and RSS after GC; last output retained after samples. OS maxRSS KiB converted to peakRssBytes includes runtime, fixture, expected data, warmup, validation and output, not parser-only allocations.',
      limitations: 'Synthetic fixtures, not a streaming or demand study. Quoted multiline covers embedded LF and CRLF with CRLF record separators. Revision 2 is not comparable to historical compact/coercing results.'
    }, cases
  };
  const entries = cases.map(r => ({
    name: `${r.label} \u2014 ${r.workload}`, unit: 'ms', value: r.median,
    range: `${r.min.toFixed(2)}..${r.max.toFixed(2)} ms`,
    extra: JSON.stringify({ comparatorRevision: COMPARATOR_REVISION, fixture: r.fixture, rows: r.rows, columns: r.columns, csvBytes: r.csvBytes, samples: r.samples.length, outputShape: r.outputShape, runtime: r.runtime })
  }));
  const output = path.join(ROOT, 'benchmarks');
  fs.mkdirSync(output, { recursive: true });
  fs.writeFileSync(path.join(output, 'comparison.json'), `${JSON.stringify(report, null, 2)}\n`);
  fs.writeFileSync(path.join(output, 'results.json'), `${JSON.stringify(entries, null, 2)}\n`);
}

module.exports = { COMPARATOR_REVISION, LIMITS, FIXTURES, PARSERS, parseConfig, median, makeFixture, loadParser, normalizeRows, validateResult, measureCandidate, runCase, main };
if (require.main === module) {
  main().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
