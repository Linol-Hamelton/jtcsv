import { execFileSync } from 'node:child_process';
import * as path from 'node:path';
import { readFileSync } from 'node:fs';
import { ModuleKind, ScriptTarget, transpileModule } from 'typescript';
import { ReadableStream } from 'node:stream/web';
import { inspectCsvStream } from '../src/import/inspect-csv-stream';
import type { CsvImportProgress, CsvImportSource } from '../src/import/inspect-csv-stream';

describe('stream inspection finalization is part of success', () => {
  test('immediate Node abort observes _destroy errors without crashing the process', () => {
    const script = `
      const assert = require('node:assert/strict');
      const { Readable } = require('node:stream');
      (async () => {
        const controller = new AbortController();
        const reason = new Error('caller abort');
        let listenersDuringDestroy = 0;
        const source = new Readable({
          read() {},
          destroy(error, callback) {
            listenersDuringDestroy = this.listenerCount('error');
            callback(new Error('destroy cleanup failed'));
          }
        });
        const finished = inspectCsvStream(source, { signal: controller.signal });
        const closed = new Promise(resolve => source.once('close', resolve));
        controller.abort(reason);
        await assert.rejects(finished, error => error === reason);
        await closed;
        await new Promise(resolve => setImmediate(resolve));
        assert(listenersDuringDestroy > 0);
        assert.equal(source.listenerCount('error'), 0);
        console.log('ok');
      })().catch(error => { console.error(error); process.exitCode = 1; });
    `;
    const compile = (file: string) => transpileModule(readFileSync(path.resolve(__dirname, '../src/import', file), 'utf8'), {
      compilerOptions: { module: ModuleKind.CommonJS, target: ScriptTarget.ES2022 }
    }).outputText;
    const input = `
      const core = {};
      new Function('exports', ${JSON.stringify(compile('inspect-csv.ts'))})(core);
      const stream = {};
      new Function('require', 'exports', ${JSON.stringify(compile('inspect-csv-stream.ts'))})(() => core, stream);
      const { inspectCsvStream } = stream;
      ${script}
    `;
    expect(execFileSync(process.execPath, [], {
      input, cwd: path.resolve(__dirname, '..'), encoding: 'utf8', timeout: 15000, windowsHide: true
    }).trim()).toBe('ok');
  });

  test('rejecting Web cancellation never reports terminal success', async () => {
    const reason = new Error('cancel failed');
    const events: boolean[] = [];
    const source = new ReadableStream<string>({
      start(controller) { controller.enqueue('id\n1\n2\n'); },
      cancel() { throw reason; }
    });
    await expect(inspectCsvStream(source as unknown as CsvImportSource, {
      maxRows: 1, onProgress: event => { events.push(event.done); }
    })).rejects.toBe(reason);
    expect(events).toEqual([false]);
    expect(source.locked).toBe(false);
  });

  test('terminal progress follows an awaited iterable return', async () => {
    const events: string[] = [];
    const source: AsyncIterable<string> = {
      [Symbol.asyncIterator]: () => ({
        next: async () => ({ done: false, value: 'id\n1\n2\n' }),
        return: async () => {
          await Promise.resolve();
          events.push('closed');
          return { done: true, value: undefined };
        }
      })
    };
    const report = await inspectCsvStream(source, {
      maxRows: 1, onProgress: (event: CsvImportProgress) => { events.push(event.done ? 'done' : 'progress'); }
    });
    expect(events).toEqual(['progress', 'closed', 'done']);
    expect(report.meta.complete).toBe(false);
  });

  test('timer cancellation interrupts an immediately available endless producer', async () => {
    const controller = new AbortController();
    const reason = new Error('timer abort');
    let returned = false;
    const timer = setTimeout(() => controller.abort(reason), 0);
    const source: AsyncIterable<string> = {
      [Symbol.asyncIterator]: () => ({
        next: async () => ({ done: false, value: '' }),
        return: async () => { returned = true; return { done: true, value: undefined }; }
      })
    };
    try {
      await expect(inspectCsvStream(source, { signal: controller.signal })).rejects.toBe(reason);
      expect(returned).toBe(true);
    } finally { clearTimeout(timer); }
  });
});
