/* eslint-disable @typescript-eslint/no-require-imports -- Standalone CommonJS example. */
// Node.js file processing with worker_threads, not browser Web Workers.
// Requires an installed/built jtcsv including its bundled Node worker.
// Browsers instead use jtcsv/browser with a deployed workerScript URL.
const assert = require('node:assert/strict');
const { mkdtemp, readFile, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { csvToJsonAsync } = require('jtcsv');

async function main() {
  const directory = await mkdtemp(join(tmpdir(), 'jtcsv-embed-workers-'));
  try {
    const inputPath = join(directory, 'input.csv');
    const rowCount = 20_000;
    const padding = 'x'.repeat(64);
    const fixture = 'id,name\n' + Array.from(
      { length: rowCount }, (_, id) => `${id},${padding}`
    ).join('\n');
    await writeFile(inputPath, fixture, 'utf8');

    // CSV workers currently need >=1 MiB; JSON serialization uses 20k rows.
    // This bounded fixture crosses the CSV threshold and uses only two workers.
    const csv = await readFile(inputPath, 'utf8');
    assert.ok(Buffer.byteLength(csv, 'utf8') > 1024 * 1024);
    // Workers still buffer the input and result. Use streams for large files.
    // Unsupported options or unavailable workers may fall back to the main thread.
    const rows = await csvToJsonAsync(csv, {
      delimiter: ',',
      parseNumbers: true,
      useWorkers: true,
      workerCount: 2
    });
    assert.equal(rows.length, rowCount);
    assert.deepEqual(rows[0], { id: 0, name: padding });
    assert.deepEqual(rows[rowCount - 1], { id: rowCount - 1, name: padding });
    console.log(`Parsed ${rows.length} rows from a temporary CSV file.`);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
  console.log('ok');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
