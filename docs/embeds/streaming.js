/* eslint-disable @typescript-eslint/no-require-imports -- Standalone CommonJS example. */
// Node.js streams, not browser Web Streams. Requires an installed/built jtcsv.
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { createCsvToJsonStream } = require('jtcsv/streams');

async function main() {
  // Deliberately split a quoted multiline field between input chunks.
  // Replace this tiny in-memory source with fs.createReadStream for real files.
  const input = Readable.from(['id,name\n1,"Jane\n', 'Doe"\n2,John']);
  const expected = [{ id: 1, name: 'Jane\nDoe' }, { id: 2, name: 'John' }];
  let count = 0;

  // pipeline propagates errors, handles backpressure and awaits the consumer.
  await pipeline(
    input,
    createCsvToJsonStream({ delimiter: ',', hasHeaders: true, parseNumbers: true }),
    async function (rows) {
      for await (const row of rows) {
        assert.deepEqual(row, expected[count]);
        console.log('row', row);
        count++;
      }
    }
  );
  assert.equal(count, expected.length);
  console.log('ok');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
