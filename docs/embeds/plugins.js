/* eslint-disable @typescript-eslint/no-require-imports -- Standalone CommonJS example. */
// Node.js CommonJS: the plugin-enabled API is separate from the core API.
const assert = require('node:assert/strict');
const { create } = require('jtcsv/plugins');

async function main() {
  const jtcsv = create();

  // Plugin hooks transform operation results, not a top-level transformRow.
  jtcsv.use('uppercase-name', {
    name: 'uppercase-name',
    version: '1.0.0',
    hooks: {
      'after:csvToJson': (rows) => rows.map((row) => ({
        ...row,
        name: String(row.name || '').toUpperCase()
      }))
    }
  });

  const csv = `id,name
1,Jane
2,John`;
  // Plugin-enabled conversion is asynchronous, unlike the core csvToJson.
  const rows = await jtcsv.csvToJson(csv, { delimiter: ',', parseNumbers: true });
  assert.deepEqual(rows, [{ id: 1, name: 'JANE' }, { id: 2, name: 'JOHN' }]);
  console.log(rows);
  console.log('ok');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
