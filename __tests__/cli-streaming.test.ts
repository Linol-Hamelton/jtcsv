import { afterAll, beforeAll, describe, expect, test } from '@jest/globals';
import { execFile } from 'child_process';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);
const CLI = path.join(__dirname, '..', 'dist', 'bin', 'jtcsv.js');
let dir: string;

beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jtcsv-cli-stream-'));
  await fs.access(CLI);
});

afterAll(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

async function convert(csv: string, args: string[] = [], command = 'csv-to-json') {
  const stamp = Math.random().toString(36).slice(2);
  const input = path.join(dir, `in-${stamp}.csv`);
  const output = path.join(dir, `out-${stamp}.json`);
  await fs.writeFile(input, csv, 'utf8');
  const result = await execFileAsync(process.execPath, [
    CLI, 'stream', command, input, output, '--silent', ...args
  ]);
  expect(result.stderr).toBe('');
  expect(result.stdout).toBe('');
  return fs.readFile(output, 'utf8');
}

describe('CLI streaming CSV to JSON', () => {
  test.each(['csv-to-json', 'file-to-json'])('%s keeps quoted records intact across tiny chunks', async (command) => {
    const text = await convert(
      'id,description\r\n1,"hello\r\nworld, ""friend"""\r\n2,"say ""hi""\nagain"',
      ['--chunk-size=3'], command
    );
    expect(JSON.parse(text)).toEqual([
      { id: '1', description: 'hello\r\nworld, "friend"' },
      { id: '2', description: 'say "hi"\nagain' }
    ]);
  });

  test.each(['\n', ''])('coerces numbers and booleans with final newline %j', async (ending) => {
    const text = await convert(
      'id,active,score\n1,true,1.5\n2,FALSE,-2' + ending,
      ['--parse-numbers', '--parse-booleans', '--chunk-size=7']
    );
    expect(JSON.parse(text)).toEqual([
      { id: 1, active: true, score: 1.5 },
      { id: 2, active: false, score: -2 }
    ]);
  });

  test('preserves the existing JSON array framing and row formatting', async () => {
    expect(await convert('id\n1\n2')).toBe('[\n  {"id":"1"},\n  {"id":"2"}\n]');
  });

  test('supports pretty JSON output', async () => {
    const rows = [{ id: '1', active: 'true' }];
    expect(await convert('id,active\n1,true', ['--pretty'])).toBe(JSON.stringify(rows, null, 2));
  });

  test('retains delimiter detection and column renaming', async () => {
    expect(JSON.parse(await convert('id;name\n1;Alice', ['--rename={"name":"label"}']))).toEqual([
      { id: '1', label: 'Alice' }
    ]);
    expect(JSON.parse(await convert('id|name\n2|Bob', ['--delimiter=|']))).toEqual([
      { id: '2', name: 'Bob' }
    ]);
  });

  test.each(['', 'id,name\n'])('serializes empty data %j as a valid empty array', async (csv) => {
    expect(JSON.parse(await convert(csv))).toEqual([]);
  });

  test('generates headers for a single headerless record without a final newline', async () => {
    expect(JSON.parse(await convert('1,true', ['--no-headers', '--parse-numbers', '--parse-booleans']))).toEqual([
      { column1: 1, column2: true }
    ]);
  });

  test('preserves whitespace and CRLF boundaries with --no-trim', async () => {
    expect(JSON.parse(await convert('id,name\r\n1, Alice \r\n', ['--no-trim', '--chunk-size=1']))).toEqual([
      { id: '1', name: ' Alice ' }
    ]);
  });

  test('accepts exactly maxRows data records', async () => {
    expect(JSON.parse(await convert('id\n1\n2', ['--max-rows=2']))).toEqual([{ id: '1' }, { id: '2' }]);
  });

  test.each(['csv-to-json', 'file-to-json'])('%s rejects data beyond --max-rows', async (command) => {
    await expect(convert('id\n1\n2', ['--max-rows=1'], command)).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining('maximum limit of 1 rows')
    });
  });

  test('propagates parser errors as failed conversions', async () => {
    await expect(convert('id,name\n1,Alice,extra\n')).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringMatching(/field.*mismatch/i)
    });
  });

  test('propagates input and output filesystem errors without hanging', async () => {
    await expect(execFileAsync(process.execPath, [
      CLI, 'stream', 'csv-to-json', path.join(dir, 'missing.csv'), path.join(dir, 'missing.json'), '--silent'
    ])).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining('ENOENT') });

    const input = path.join(dir, 'write-error.csv');
    await fs.writeFile(input, 'id\n1\n');
    await expect(execFileAsync(process.execPath, [
      CLI, 'stream', 'file-to-json', input, dir, '--silent'
    ])).rejects.toMatchObject({ code: 1, stderr: expect.stringMatching(/EISDIR|EPERM|EACCES/) });
  });

  test('serializes enough rows to cross stream backpressure thresholds', async () => {
    const count = 2500;
    const values = Array.from({ length: count }, (_, id) => `${id},${'x'.repeat(96)}`);
    const text = await convert('id,value\n' + values.join('\n'), ['--parse-numbers', '--chunk-size=257']);
    const rows = JSON.parse(text);
    expect(rows).toHaveLength(count);
    expect(rows[0]).toEqual({ id: 0, value: 'x'.repeat(96) });
    expect(rows[count - 1]).toEqual({ id: count - 1, value: 'x'.repeat(96) });
  });
});

describe('CLI batch glob patterns', () => {
  test('matches relative star patterns from the working directory', async () => {
    const input = path.join(dir, 'batch-relative');
    const output = path.join(dir, 'batch-relative-out');
    await fs.mkdir(input);
    await fs.writeFile(path.join(input, 'source.json'), '[{"id":1}]');
    await execFileAsync(process.execPath, [
      CLI, 'batch', 'json-to-csv', '*.json', output, '--silent'
    ], { cwd: input });
    expect(await fs.readdir(output)).toEqual(['source.csv']);
  });

  test('expands recursive brace patterns and excludes matching directories', async () => {
    const input = path.join(dir, 'batch-json');
    const output = path.join(dir, 'batch-json-out');
    await fs.mkdir(path.join(input, 'nested', 'directory.json'), { recursive: true });
    await fs.writeFile(path.join(input, 'first.json'), '[{"id":1}]');
    await fs.writeFile(path.join(input, 'nested', 'second.data'), '[{"id":2}]');
    await fs.writeFile(path.join(input, 'ignored.txt'), 'not json');
    const pattern = `${input.replace(/\\/g, '/')}/**/*.{json,data}`;

    await execFileAsync(process.execPath, [CLI, 'batch', 'json-to-csv', pattern, output, '--silent']);
    expect((await fs.readdir(output)).sort()).toEqual(['first.csv', 'second.data.csv']);
    expect(await fs.readFile(path.join(output, 'first.csv'), 'utf8')).toContain('1');
  });

  test('expands extglobs supplied through --pattern', async () => {
    const input = path.join(dir, 'batch-csv');
    const output = path.join(dir, 'batch-csv-out');
    await fs.mkdir(input);
    await fs.writeFile(path.join(input, 'first.csv'), 'id\n1');
    await fs.writeFile(path.join(input, 'second.csv'), 'id\n2');
    await fs.writeFile(path.join(input, 'ignored.csv'), 'id\n3');
    const pattern = `${input.replace(/\\/g, '/')}/@(first|second).csv`;

    await execFileAsync(process.execPath, [
      CLI, 'batch', 'csv-to-json', `--pattern=${pattern}`, `--output-dir=${output}`, '--silent'
    ]);
    expect((await fs.readdir(output)).sort()).toEqual(['first.json', 'second.json']);
    expect(JSON.parse(await fs.readFile(path.join(output, 'second.json'), 'utf8'))).toEqual([{ id: '2' }]);
  });

  test('converts mixed file types matched by a brace pattern', async () => {
    const input = path.join(dir, 'batch-mixed');
    const output = path.join(dir, 'batch-mixed-out');
    await fs.mkdir(input);
    await fs.writeFile(path.join(input, 'source.json'), '[{"id":1}]');
    await fs.writeFile(path.join(input, 'other.csv'), 'id\n2');
    const pattern = `${input.replace(/\\/g, '/')}/*.{json,csv}`;

    await execFileAsync(process.execPath, [CLI, 'batch', 'process', pattern, output, '--silent']);
    expect((await fs.readdir(output)).sort()).toEqual(['other.json', 'source.csv']);
  });
});
