import assert from 'node:assert/strict';
import { inspectCsv } from 'jtcsv/import';

const report = inspectCsv('id,name\n001,Alice\n002\n003,Carol,extra', {
  requiredColumns: ['id', 'name'], previewRows: 10, maxErrors: 20
});

assert.equal(report.valid, false);
assert.equal(report.meta.complete, true);
assert.equal(report.errors.filter(issue => issue.code === 'FIELD_COUNT_MISMATCH').length, 2);
assert.deepEqual(report.data, [{ id: '001', name: 'Alice' }]);
assert.deepEqual(report.preview[2].raw, ['003', 'Carol', 'extra']);
console.log('ok');
