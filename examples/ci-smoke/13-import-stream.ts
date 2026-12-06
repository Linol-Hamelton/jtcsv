import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { inspectCsvStream } from 'jtcsv/import/stream';

async function main() {
  const source = Readable.from([Buffer.from('id,note\r'), Buffer.from('\n001,"one\ntwo"\n002')]);
  const events: boolean[] = [];
  const report = await inspectCsvStream(source, {
    requiredColumns: ['id', 'note'], previewRows: 10,
    onProgress: async event => { events.push(event.done); }
  });
  assert.equal(report.valid, false);
  assert.deepEqual(report.data, [{ id: '001', note: 'one\ntwo' }]);
  assert.equal(report.errors[0].code, 'FIELD_COUNT_MISMATCH');
  assert.equal(events.at(-1), true);
  const controller = new AbortController();
  controller.abort(new Error('cancel import'));
  await assert.rejects(inspectCsvStream(new Blob(['id\n1']), { signal: controller.signal }), /cancel import/);
  console.log('ok');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
