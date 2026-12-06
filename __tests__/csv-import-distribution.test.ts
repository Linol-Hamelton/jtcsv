import * as fs from 'fs';
import * as path from 'path';
import * as vm from 'vm';

describe('universal CSV import diagnostics distribution', () => {
  test('standalone module works without Node, DOM, Buffer or require', () => {
    const exports: Record<string, any> = {};
    vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, '../dist/import.cjs.js'), 'utf8'), { exports }, { timeout: 1000 });
    const report = exports.inspectCsv('id,name\n001,Alice\n002\n003,Carol,extra', { requiredColumns: ['id', 'name'] });
    expect(report.valid).toBe(false);
    expect(report.meta.complete).toBe(true);
    expect(report.errors.map((issue: any) => issue.code)).toEqual(['FIELD_COUNT_MISMATCH', 'FIELD_COUNT_MISMATCH']);
    expect(JSON.parse(JSON.stringify(report.data))).toEqual([{ id: '001', name: 'Alice' }]);
    expect(Array.from(report.preview[2].raw)).toEqual(['003', 'Carol', 'extra']);
  });

  test('Node full API and universal entry have identical diagnostics', () => {
    const node = require('../dist/index.cjs.js');
    const universal = require('../dist/import.cjs.js');
    for (const csv of ['id,id\n1,2', 'id,note\n001,"one\ntwo"\n002', 'a;b\r\n1;2']) {
      expect(node.inspectCsv(csv)).toEqual(universal.inspectCsv(csv));
    }
  });

  test('stream inspection works with only standard decoding/timer globals', async () => {
    const exports: Record<string, any> = {};
    vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, '../dist/import-stream.cjs.js'), 'utf8'), {
      exports, TextDecoder, setTimeout, clearTimeout
    }, { timeout: 1000 });
    const bytes = new TextEncoder().encode('id,note\r\n001,"café\r\n😀"');
    const events: any[] = [];
    const report = await exports.inspectCsvStream((async function* () {
      for (const byte of bytes) yield new Uint8Array([byte]);
    })(), { onProgress: async (event: any) => { events.push(event); } });
    expect(JSON.parse(JSON.stringify(report.data))).toEqual([{ id: '001', note: 'café\r\n😀' }]);
    expect(events.at(-1)).toMatchObject({ bytesRead: bytes.length, recordsRead: 1, done: true });
    expect(require('../dist/index.cjs.js').inspectCsvStream).toBeInstanceOf(Function);
  });
});
