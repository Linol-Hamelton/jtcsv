import { execFileSync } from 'node:child_process';
import * as path from 'node:path';

describe('optimized fields do not retain unrelated CSV input', () => {
  test.each([[false, false], [true, false], [false, true], [true, true]])(
    'keeping one short field releases unrelated input with trim=%s and sameRecord=%s', (trim, sameRecord) => {
    const script = `
      const assert = require('node:assert/strict');
      const { csvToJson } = require('./dist/index.cjs.js');
      const options = { delimiter: ',', trim: ${trim}, useFastPath: false, useCache: false };
      for (let i = 0; i < 10; i++) csvToJson('id,note\\na,abcdefghijklmnopqrst', options);
      global.gc(); global.gc();
      const before = process.memoryUsage().heapUsed;
      function extract() {
        const payload = 'x'.repeat(2 * 1024 * 1024);
        const csv = ${sameRecord}
          ? ['id,note,payload', 'a,abcdefghijklmnopqrst,' + payload].join('\\n')
          : ['id,note', 'a,abcdefghijklmnopqrst', 'b,' + payload].join('\\n');
        return csvToJson(csv, options)[0].note;
      }
      const retained = extract();
      global.gc(); global.gc();
      const delta = process.memoryUsage().heapUsed - before;
      assert.equal(retained, 'abcdefghijklmnopqrst');
      assert(delta < 512 * 1024, 'Retained unrelated input bytes: ' + delta);
      console.log('ok');
    `;
    expect(execFileSync(process.execPath, ['--expose-gc', '--max-old-space-size=128', '-e', script], {
      cwd: path.resolve(__dirname, '..'), encoding: 'utf8', windowsHide: true, timeout: 20000
    }).trim()).toBe('ok');
  });
});
