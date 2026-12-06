import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, jest, test } from '@jest/globals';
import * as fs from 'fs';
import os from 'os';
import path from 'path';
import { Writable } from 'stream';

const previousExceptionListeners = process.listeners('uncaughtException');
const previousRejectionListeners = process.listeners('unhandledRejection');
const { main } = require('../bin/jtcsv');
let dir: string;
let caseDir: string;
let originalArgv: string[];

beforeAll(async () => {
  dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'jtcsv-cli-atomic-'));
});

beforeEach(async () => {
  caseDir = await fs.promises.mkdtemp(path.join(dir, 'case-'));
  originalArgv = process.argv;
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  process.argv = originalArgv;
  jest.restoreAllMocks();
});

afterAll(async () => {
  for (const listener of process.listeners('uncaughtException')) {
    if (!previousExceptionListeners.includes(listener)) process.removeListener('uncaughtException', listener);
  }
  for (const listener of process.listeners('unhandledRejection')) {
    if (!previousRejectionListeners.includes(listener)) process.removeListener('unhandledRejection', listener);
  }
  await fs.promises.rm(dir, { recursive: true, force: true });
});

async function run(args: string[]) {
  process.argv = [process.execPath, 'jtcsv', ...args];
  await main();
}

async function fixture(name: string, text: string) {
  const file = path.join(caseDir, name);
  await fs.promises.writeFile(file, text);
  return file;
}

async function expectNoTemporaryFiles() {
  expect((await fs.promises.readdir(caseDir)).filter(name => name.startsWith('.jtcsv-'))).toEqual([]);
}

const commands: Array<[string[], string, string, string[]]> = [
  [['json-to-csv'], '[{"id":1,"name":"Alice"}]', '.csv', ['--delimiter=,']],
  [['csv-to-json'], 'id,name\n1,Alice', '.json', ['--pretty', '--parse-numbers']],
  [['save-json'], '[{"id":1}]', '.json', ['--pretty']],
  [['save-csv'], 'id,name\n1,Alice', '.csv', []],
  [['ndjson-to-csv'], '{"id":1}\n{"id":2}', '.csv', []],
  [['csv-to-ndjson'], 'id\n1\n2', '.ndjson', []],
  [['ndjson-to-json'], '{"id":1}\n{"id":2}', '.json', ['--pretty']],
  [['json-to-ndjson'], '[{"id":1},{"id":2}]', '.ndjson', []],
  [['preprocess'], '[{"id":1}]', '.json', ['--pretty']],
  [['unwrap'], '[{"nested":{"id":1}}]', '.json', ['--pretty']],
  [['stream', 'csv-to-json'], 'id\n1\n2', '.json', ['--pretty', '--chunk-size=1']],
  [['stream', 'file-to-json'], 'id\n1\n2', '.json', ['--chunk-size=1']],
  [['stream', 'json-to-csv'], '{"id":1}\n{"id":2}', '.csv', ['--add-bom', '--no-headers']],
  [['stream', 'file-to-csv'], '{"id":1}\n{"id":2}', '.csv', ['--delimiter=;']]
];

describe('CLI atomic file output', () => {
  test.each(commands)('%j replaces an existing output only at successful rename', async (command, input, extension, options) => {
    const source = await fixture('input' + (command[0].startsWith('csv-') ? '.csv' : '.json'), input);
    const output = await fixture('output' + extension, 'original destination');
    const originalRename = fs.promises.rename;
    const rename = jest.spyOn(fs.promises, 'rename').mockImplementation(async (temporary, destination) => {
      expect(path.dirname(String(temporary))).toBe(path.dirname(output));
      expect(await fs.promises.readFile(output, 'utf8')).toBe('original destination');
      expect(await fs.promises.readFile(String(temporary), 'utf8')).not.toBe('');
      await originalRename(temporary, destination);
    });

    await run([...command, source, output, ...options]);
    expect(rename).toHaveBeenCalledTimes(1);
    expect(await fs.promises.readFile(output, 'utf8')).not.toBe('original destination');
    await expectNoTemporaryFiles();
  });

  test.each(commands)('%j supports identical input and output paths', async (command, input, extension, options) => {
    const file = await fixture('in-place' + (command[0].startsWith('csv-') ? '.csv' : extension), input);
    await run([...command, file, file, ...options]);
    const result = await fs.promises.readFile(file, 'utf8');
    expect(result.length).toBeGreaterThan(0);
    if (extension === '.json') expect(JSON.parse(result)).toBeDefined();
    await expectNoTemporaryFiles();
  });

  test.each([
    [['json-to-csv'], '[broken', '.csv', []],
    [['csv-to-json'], 'id\n1\n2', '.json', ['--max-rows=1']],
    [['stream', 'csv-to-json'], 'id\n1\n2', '.json', ['--max-rows=1', '--chunk-size=1']],
    [['stream', 'file-to-json'], 'id,name\n1,Alice\n2,Bob,extra', '.json', ['--chunk-size=1']],
    [['stream', 'json-to-csv'], '{"id":1}\ninvalid', '.csv', ['--chunk-size=1']],
    [['stream', 'file-to-csv'], '{"id":1}\n{"id":2}', '.csv', ['--max-records=1']]
  ] as typeof commands)('%j preserves output and cleans up on parsing/limit failure', async (command, input, extension, options) => {
    const source = await fixture('input.data', input);
    const output = await fixture('existing' + extension, 'valuable content');
    await expect(run([...command, source, output, ...options])).rejects.toThrow();
    expect(await fs.promises.readFile(output, 'utf8')).toBe('valuable content');
    expect(console.log).not.toHaveBeenCalledWith(expect.stringMatching(/Converted|Streamed|successfully/));
    await expectNoTemporaryFiles();
  });

  test.each(['json-to-csv', 'csv-to-json', 'save-csv', 'save-json', 'preprocess'])('%s does not swallow transform exceptions', async (command) => {
    const csv = command.includes('csv') && command !== 'json-to-csv';
    const input = await fixture(csv ? 'input.csv' : 'input.json', csv ? 'id\n1' : '[{"id":1}]');
    const output = await fixture('output.json', 'valuable content');
    const transform = await fixture('transform.js', 'module.exports = function(row) { throw new Error("transform exploded"); };');
    await expect(run([command, input, output, `--transform=${transform}`])).rejects.toThrow('transform exploded');
    expect(await fs.promises.readFile(output, 'utf8')).toBe('valuable content');
    await expectNoTemporaryFiles();
  });

  test.each(['write', 'rename'])('preserves filesystem code/message and cleans up on %s failure', async (stage) => {
    const input = await fixture('input.json', '[{"id":1}]');
    const output = await fixture('output.csv', 'valuable content');
    const error = Object.assign(new Error(`${stage} device failed`), { code: stage === 'write' ? 'ENOSPC' : 'EACCES' });
    if (stage === 'write') {
      jest.spyOn(fs.promises, 'writeFile').mockImplementation(async file => {
        await fs.promises.appendFile(file, 'partial output');
        throw error;
      });
    } else {
      jest.spyOn(fs.promises, 'rename').mockRejectedValue(error);
    }
    await expect(run(['json-to-csv', input, output])).rejects.toBe(error);
    expect(await fs.promises.readFile(output, 'utf8')).toBe('valuable content');
    await expectNoTemporaryFiles();
  });

  test('preserves the native error wrapped by a library save function', async () => {
    const input = await fixture('input.json', '[{"id":1}]');
    const output = await fixture('output.json', 'valuable content');
    const failure = Object.assign(new Error('device is full'), { code: 'ENOSPC' });
    jest.spyOn(fs.promises, 'writeFile').mockRejectedValue(failure);
    await expect(run(['save-json', input, output])).rejects.toBe(failure);
    expect(await fs.promises.readFile(output, 'utf8')).toBe('valuable content');
    await expectNoTemporaryFiles();
  });

  test('cleans up a pipeline write error after partial output', async () => {
    const input = await fixture('input.csv', 'id\n1\n2');
    const output = await fixture('output.json', 'valuable content');
    const failure = Object.assign(new Error('stream disk full'), { code: 'ENOSPC' });
    jest.spyOn(require('fs'), 'createWriteStream').mockImplementation(() => new Writable({
      write(_chunk, _encoding, callback) { callback(failure); }
    }) as fs.WriteStream);
    await expect(run(['stream', 'csv-to-json', input, output])).rejects.toBe(failure);
    expect(await fs.promises.readFile(output, 'utf8')).toBe('valuable content');
    await expectNoTemporaryFiles();
  });

  test('never removes or overwrites a colliding user temporary file', async () => {
    const input = await fixture('input.json', '[{"id":1}]');
    const output = await fixture('output.csv', 'valuable content');
    const open = fs.promises.open;
    let collision: string;
    jest.spyOn(fs.promises, 'open').mockImplementation(async (file, flags, mode) => {
      collision = String(file);
      await fs.promises.writeFile(collision, 'user temporary data');
      return open(file, flags, mode);
    });
    await expect(run(['json-to-csv', input, output])).rejects.toMatchObject({ code: 'EEXIST' });
    expect(await fs.promises.readFile(collision, 'utf8')).toBe('user temporary data');
    expect(await fs.promises.readFile(output, 'utf8')).toBe('valuable content');
  });

  test('keeps the original source on failed in-place streaming conversion', async () => {
    const text = 'id,name\n1,Alice\n2,Bob,extra';
    const input = await fixture('input.csv', text);
    await expect(run(['stream', 'csv-to-json', input, input])).rejects.toThrow();
    expect(await fs.promises.readFile(input, 'utf8')).toBe(text);
    await expectNoTemporaryFiles();
  });

  test.each(['csv-to-json', 'file-to-json', 'json-to-csv', 'file-to-csv'])('stream %s rejects ignored transform and stdin/stdout requests', async command => {
    const input = await fixture('input.csv', 'id\n1');
    const output = await fixture('output.json', 'valuable content');
    await expect(run(['stream', command, input, output, '--transform=transform.js'])).rejects.toThrow('do not support --transform');
    await expect(run(['stream', command, '-', output])).rejects.toThrow('stdin/stdout');
    await expect(run(['stream', command, input, '-'])).rejects.toThrow('stdin/stdout');
    expect(await fs.promises.readFile(output, 'utf8')).toBe('valuable content');
    await expectNoTemporaryFiles();
  });

  test.each(['--flatten', '--normalize-quotes', '--schema={}'])('stream JSON-to-CSV rejects unsupported option %s', async option => {
    const input = await fixture('input.ndjson', '{"id":1}');
    const output = await fixture('output.csv', 'valuable content');
    await expect(run(['stream', 'json-to-csv', input, output, option])).rejects.toThrow('does not support');
    expect(await fs.promises.readFile(output, 'utf8')).toBe('valuable content');
    await expectNoTemporaryFiles();
  });

  test.each([
    '[{"id":1}]',
    '[\n  {"id":1}\n]',
    '{\n  "id":1\n}',
    '{"id":1}\n{"name":"Alice"}',
    '{"nested":{"id":1}}',
    '{"id":1}\nmalformed',
    '{"id":1}\nnull'
  ])('stream JSON-to-CSV rejects unsupported or malformed layout %j without changing output', async content => {
    const input = await fixture('input.json', content);
    const output = await fixture('output.csv', 'valuable content');
    await expect(run(['stream', 'json-to-csv', input, output, '--chunk-size=1'])).rejects.toThrow(/Streaming|NDJSON/);
    expect(await fs.promises.readFile(output, 'utf8')).toBe('valuable content');
    await expectNoTemporaryFiles();
  });

  test('core JSON stream preserves CSV escaping, injection protection and reordered keys', async () => {
    const input = await fixture('input.ndjson', [
      { id: 1, text: '=SUM(1,2)' },
      { text: 'hello, "friend"\nworld', id: 2 }
    ].map(row => JSON.stringify(row)).join('\n'));
    const output = path.join(caseDir, 'output.csv');
    await run(['stream', 'json-to-csv', input, output, '--add-bom', '--chunk-size=2']);
    const csv = await fs.promises.readFile(output, 'utf8');
    expect(csv).toContain('"\'=SUM(1,2)"');
    expect(csv).toContain('2,"hello, ""friend""\nworld"');
    expect(csv.startsWith('\uFEFFid,text')).toBe(true);
    await expectNoTemporaryFiles();
  });

  test('batch preflight rejects an output that would replace another matched input', async () => {
    const json = await fixture('same.json', '[{"id":1}]');
    const csv = await fixture('same.csv', 'id\n2');
    await expect(run(['batch', 'process', `${caseDir.replace(/\\/g, '/')}/*.{json,csv}`, caseDir])).rejects.toThrow('collides');
    expect(await fs.promises.readFile(json, 'utf8')).toBe('[{"id":1}]');
    expect(await fs.promises.readFile(csv, 'utf8')).toBe('id\n2');
    await expectNoTemporaryFiles();
  });

  test.each(['batch-json', 'batch-csv', 'batch-mixed'])('%s reports partial failure only after other files finish cleanup', async kind => {
    const output = path.join(caseDir, 'out');
    await fs.promises.mkdir(output);
    const csv = kind === 'batch-csv';
    await fixture(`good.${csv ? 'csv' : 'json'}`, csv ? 'id\n1' : '[{"id":1}]');
    await fixture(`bad.${csv ? 'csv' : 'json'}`, csv ? 'id\n1\n2' : 'not json');
    await fs.promises.writeFile(path.join(output, `bad.${csv ? 'json' : 'csv'}`), 'preserve bad destination');
    const command = kind === 'batch-mixed' ? 'process' : csv ? 'csv-to-json' : 'json-to-csv';
    await expect(run(['batch', command, `${caseDir.replace(/\\/g, '/')}/*.${csv ? 'csv' : 'json'}`, output, '--max-rows=1'])).rejects.toThrow('Batch processing failed');
    expect(await fs.promises.readFile(path.join(output, `bad.${csv ? 'json' : 'csv'}`), 'utf8')).toBe('preserve bad destination');
    expect(await fs.promises.readFile(path.join(output, `good.${csv ? 'json' : 'csv'}`), 'utf8')).not.toBe('');
    expect((await fs.promises.readdir(output)).filter(name => name.startsWith('.jtcsv-'))).toEqual([]);
    expect(console.log).not.toHaveBeenCalledWith(expect.stringContaining('processing completed'));
  });
});
