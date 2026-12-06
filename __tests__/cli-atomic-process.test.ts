import { afterAll, beforeAll, describe, expect, test } from '@jest/globals';
import { spawn } from 'child_process';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';

const root = path.join(__dirname, '..');
const cli = process.env.JTCSV_CLI_TEST_SOURCE === '1'
  ? ['-r', 'ts-node/register/transpile-only', path.join(root, 'bin', 'jtcsv.ts')]
  : [path.join(root, 'dist', 'bin', 'jtcsv.js')];
let dir: string;

beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'jtcsv-cli-atomic-process-'));
});

afterAll(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

async function run(args: string[], input?: string): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [...cli, ...args], { cwd: root, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', code => resolve({ code, stdout, stderr }));
    child.stdin.on('error', error => { if ((error as NodeJS.ErrnoException).code !== 'EPIPE') reject(error); });
    child.stdin.end(input);
  });
}

async function fixture(extension: string, text: string) {
  const file = path.join(dir, Math.random().toString(36).slice(2) + extension);
  await fs.writeFile(file, text);
  return file;
}

async function noTemporaryFiles(directory = dir) {
  expect((await fs.readdir(directory)).filter(name => name.startsWith('.jtcsv-'))).toEqual([]);
}

describe('CLI atomic output in a real process', () => {
  test.each(['csv-to-json', 'file-to-json'])('stream %s preserves existing output on a late row-limit failure', async command => {
    const input = await fixture('.csv', 'id\n1\n2');
    const output = await fixture('.json', 'valuable destination');
    const result = await run(['stream', command, input, output, '--max-rows=1', '--chunk-size=1']);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('maximum limit of 1 rows');
    expect(result.stdout).not.toMatch(/Streamed|successfully/);
    expect(await fs.readFile(output, 'utf8')).toBe('valuable destination');
    await noTemporaryFiles();
  });

  test('does not create a destination when a streamed conversion fails', async () => {
    const input = await fixture('.csv', 'id,name\n1,Alice\n2,Bob,extra');
    const output = input + '.json';
    const result = await run(['stream', 'csv-to-json', input, output, '--chunk-size=1']);
    expect(result.code).toBe(1);
    await expect(fs.access(output)).rejects.toMatchObject({ code: 'ENOENT' });
    await noTemporaryFiles();
  });

  test('in-place stream conversion waits until the whole source has been consumed', async () => {
    const input = await fixture('.csv', 'id,name\n1,Alice\n2,Bob');
    const result = await run(['stream', 'csv-to-json', input, input, '--pretty', '--chunk-size=1']);
    expect(result.code).toBe(0);
    expect(await fs.readFile(input, 'utf8')).toBe(JSON.stringify([
      { id: '1', name: 'Alice' }, { id: '2', name: 'Bob' }
    ], null, 2));
    await noTemporaryFiles();
  });

  test('reports native rename errors and removes staged output', async () => {
    const input = await fixture('.json', '[{"id":1}]');
    const output = input + '-directory';
    await fs.mkdir(output);
    await fs.writeFile(path.join(output, 'keep.txt'), 'valuable contents');
    const result = await run(['json-to-csv', input, output]);
    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(/EISDIR|EPERM|EACCES/);
    expect(result.stdout).not.toContain('Converted');
    expect(await fs.readFile(path.join(output, 'keep.txt'), 'utf8')).toBe('valuable contents');
    await noTemporaryFiles();
  });

  test('batch fails honestly and preserves failed destinations after parallel jobs settle', async () => {
    const source = await fs.mkdtemp(path.join(dir, 'batch-'));
    const output = await fs.mkdtemp(path.join(dir, 'out-'));
    await fs.writeFile(path.join(source, 'good.json'), '[{"id":1}]');
    await fs.writeFile(path.join(source, 'bad.json'), 'malformed JSON');
    await fs.writeFile(path.join(output, 'bad.csv'), 'valuable destination');
    const result = await run(['batch', 'json-to-csv', `${source.replace(/\\/g, '/')}/*.json`, output]);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('Batch processing failed');
    expect(result.stdout).not.toContain('Batch processing completed');
    expect(await fs.readFile(path.join(output, 'bad.csv'), 'utf8')).toBe('valuable destination');
    expect(await fs.readFile(path.join(output, 'good.csv'), 'utf8')).toContain('1');
    await noTemporaryFiles(output);
  });

  test('rejects JSON arrays in stream mode instead of silently reporting conversion', async () => {
    const input = await fixture('.json', '[\n  {"id":1}\n]');
    const output = await fixture('.csv', 'valuable destination');
    const result = await run(['stream', 'json-to-csv', input, output]);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('one JSON object per line');
    expect(result.stdout).not.toContain('Streamed');
    expect(await fs.readFile(output, 'utf8')).toBe('valuable destination');
    await noTemporaryFiles();
  });

  test('rejects unsupported streamed transforms and stdin before opening output', async () => {
    const input = await fixture('.csv', 'id\n1');
    const output = await fixture('.json', 'valuable destination');
    const transformed = await run(['stream', 'csv-to-json', input, output, '--transform=missing.js']);
    expect(transformed.code).toBe(1);
    expect(transformed.stderr).toContain('do not support --transform');
    const stdin = await run(['stream', 'file-to-json', '-', output], 'id\n1');
    expect(stdin.code).toBe(1);
    expect(stdin.stderr).toContain('stdin/stdout');
    expect(await fs.readFile(output, 'utf8')).toBe('valuable destination');
    await noTemporaryFiles();
  });

  test('keeps regular stdin/stdout conversion unchanged', async () => {
    const result = await run(['csv-to-json', '-', '-', '--pretty', '--parse-numbers'], 'id\n1');
    expect(result).toEqual({ code: 0, stdout: JSON.stringify([{ id: 1 }], null, 2), stderr: '' });
    await noTemporaryFiles();
  });
});
