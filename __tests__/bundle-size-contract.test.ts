import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as zlib from 'zlib';

const { importCost } = require('../scripts/check-bundle-size.js');

describe('bundle size gate measures actual transitive imports', () => {
  let directory: string;
  beforeEach(() => { directory = fs.mkdtempSync(path.join(os.tmpdir(), 'jtcsv-size-')); });
  afterEach(() => { fs.rmSync(directory, { recursive: true, force: true }); });

  test('minified imports, re-exports, side effects and cycles count each local module once', () => {
    const files = {
      'entry.mjs': 'export{x}from"./shared.mjs";import"./side.mjs";import"node:fs";',
      'shared.mjs': 'export{x}from"./nested.mjs";',
      'nested.mjs': 'import"./side.mjs";export const x=1;',
      'side.mjs': 'import"./entry.mjs";console.log("side");'
    };
    for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(directory, name), content);
    expect(importCost(path.join(directory, 'entry.mjs'))).toEqual({
      files: 4, total: Object.values(files).reduce((sum, content) => sum + zlib.gzipSync(content).length, 0)
    });
  });

  test('missing runtime dependency fails rather than disappearing from the budget', () => {
    const entry = path.join(directory, 'entry.mjs');
    fs.writeFileSync(entry, 'export{x}from"./absent.mjs";');
    expect(() => importCost(entry)).toThrow(/ENOENT/);
  });
});
