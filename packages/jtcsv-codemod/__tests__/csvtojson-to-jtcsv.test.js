/* eslint-disable @typescript-eslint/no-require-imports */
const { applyTransform } = require('jscodeshift/dist/testUtils');
const transform = require('../transforms/csvtojson-to-jtcsv');
const papaparseTransform = require('../transforms/papaparse-to-jtcsv');

function run(src) {
  return applyTransform(transform, {}, { source: src, path: 'input.ts' }) || '';
}

const norm = (s) => s.replace(/\s+/g, ' ').trim();

describe('csvtojson -> jtcsv', () => {
  test('rewrites default ESM import and fromString to the Promise API', () => {
    const out = run("import csv from 'csvtojson';\nconst rows = csv().fromString(text);");
    expect(norm(out)).toContain("import { csvToJsonAsync } from 'jtcsv'");
    expect(out).toContain('csvToJsonAsync(text)');
    expect(out).not.toContain('csvtojson');
  });

  test('rewrites aliased CommonJS require and preserves sibling declarators', () => {
    const out = run("const converter = require('csvtojson'), keep = 1;\nconst rows = converter().fromString(text);");
    expect(norm(out)).toContain("const { csvToJsonAsync } = require('jtcsv'), keep = 1");
    expect(out).toContain('csvToJsonAsync(text)');
  });

  test('maps fromFile and retains normal Promise tails', () => {
    const out = run("import csv from 'csvtojson';\nconst rows = csv().fromFile('a.csv').then(cb, fail).catch(recover).finally(cleanup);");
    expect(norm(out)).toContain("import { readCsvAsJson } from 'jtcsv'");
    expect(norm(out)).toContain("readCsvAsJson('a.csv').then(cb, fail).catch(recover).finally(cleanup)");
  });

  test('maps only supported literal options', () => {
    const out = run("import csv from 'csvtojson';\nconst rows = csv({ noheader: false, checkType: false, trim: false, delimiter: ';' }).fromString(text);");
    expect(out).toMatch(/hasHeaders:\s*true/);
    expect(out).toMatch(/parseNumbers:\s*false/);
    expect(out).toMatch(/parseBooleans:\s*false/);
    expect(out).toMatch(/trim:\s*false/);
    expect(out).toMatch(/delimiter:\s*';'/);
    expect(out).not.toContain('TODO');
  });

  test.each([
    'noheader: true', 'checkType: true', 'checkType: choose', 'noheader: choose',
    'trim: choose', 'delimiter: choose', 'delimiter: "||"', 'delimiter: ""',
    'delimiter: "\\n"', 'delimiter: \'"\'', 'includeColumns: /x/', 'ignoreColumns: /x/',
    'output: "json"', 'colParser: {}', 'unknown: true', '...options', '[key]: true',
    'trim() {}', 'get trim() { return true; }', 'trim: true, trim: false',
  ])('preserves the whole file for unsupported options: %s', (option) => {
    const source = `import csv from 'csvtojson';\nconst rows = csv({ ${option} }).fromString(text);`;
    const out = run(source);
    expect(out.endsWith(source)).toBe(true);
    expect(out).toContain('TODO(jtcsv-codemod): skipped file;');
    expect(out).not.toContain("from 'jtcsv'");
  });

  test.each([
    'csv(options).fromString(text)', 'csv(undefined).fromString(text)', 'csv({}, extra).fromString(text)',
    'csv(...args).fromString(text)', 'csv().fromString()', 'csv().fromString(text, callback)',
    'csv().fromFile(path, callback)', 'csv().fromString(...args)', 'csv()["fromString"](text)',
    'csv().fromStream(readable)', 'csv({ trim: false }).fromStream(readable).subscribe(async row => consume(row))',
    'csv().fromString(text).subscribe(rowCb, errCb, endCb)', 'csv().on("data", cb).fromFile(path)',
    'csv().fromFile(path).on("data", cb)', 'csv().on("json", cb).fromString(text)',
    'csv().preFileLine(cb).fromString(text)', 'csv().fromString(text).then(cb).subscribe(rowCb)',
    'csv().fromString(text)["then"](cb)', 'csv().fromString(text).then(...callbacks)',
    'csv().fromString(text).catch(a, b)', 'const converter = csv; converter().fromString(text)',
    'function f(csv) { return csv().fromString(text); }', 'csv().fromString(text).then',
    'const parser = csv(); parser.fromString(text)', 'const element = <csv />; csv().fromString(text)',
    'csv().fromString<string>(text)',
  ])('preserves unsupported chains, arguments or references: %s', (usage) => {
    const source = `import csv from 'csvtojson';\n${usage};`;
    const out = run(source);
    expect(out.endsWith(source)).toBe(true);
    expect(out).toContain('TODO(jtcsv-codemod): skipped file;');
    expect(out).not.toContain("from 'jtcsv'");
  });

  test.each([
    "import { csv } from 'csvtojson'; csv().fromString(text);",
    "import * as csv from 'csvtojson'; csv().fromString(text);",
    "import csv, { other } from 'csvtojson'; csv().fromString(text);",
    "import type csv from 'csvtojson';",
    "const { csv } = require('csvtojson'); csv().fromString(text);",
    "const csv = require('csvtojson').default; csv().fromString(text);",
    "function f(require) { const csv = require('csvtojson'); return csv().fromString(text); }",
    "import 'csvtojson';",
  ])('preserves unsupported import/require forms', (source) => {
    expect(run(source).endsWith(source)).toBe(true);
    expect(run(source)).toContain('TODO(jtcsv-codemod): skipped file;');
  });

  test('preserves mixed files without stranding unsupported calls', () => {
    const source = "import csv from 'csvtojson';\nconst safe = csv().fromString(text);\ncsv({ trim: false }).fromStream(input).subscribe(async row => consume(row));";
    expect(run(source).endsWith(source)).toBe(true);
    expect(run(source)).not.toContain("from 'jtcsv'");
  });

  test('uses fresh helpers even for nested binding conflicts', () => {
    const out = run("import csv from 'csvtojson';\nconst csvToJsonAsync = custom;\nfunction f(readCsvAsJson) { return csv().fromString(text).then(() => csv().fromFile(path)); }");
    expect(out).toContain('csvToJsonAsync as jtcsvCsvToJsonAsync1');
    expect(out).toContain('readCsvAsJson as jtcsvReadCsvAsJson1');
    expect(out).toContain('jtcsvCsvToJsonAsync1(text).then(() => jtcsvReadCsvAsJson1(path))');
    expect(() => require('jscodeshift').withParser('tsx')(out)).not.toThrow();
  });

  test('uses fresh CommonJS helper bindings', () => {
    const out = run("const csvToJsonAsync = custom;\nconst csv = require('csvtojson');\ncsv().fromString(text);");
    expect(out).toMatch(/csvToJsonAsync:\s*jtcsvCsvToJsonAsync1/);
    expect(out).toContain('jtcsvCsvToJsonAsync1(text)');
  });

  test('skip TODO is idempotent and preserves the hashbang', () => {
    const source = "#!/usr/bin/env node\nconst csv = require('csvtojson');\ncsv().fromStream(input);";
    const out = run(source);
    expect(out).toMatch(/^#!\/usr\/bin\/env node\n\/\/ TODO/);
    expect(run(out)).toBe('');
  });

  test('sanitizes non-identifier option keys in TODO comments', () => {
    const source = "import csv from 'csvtojson';\ncsv({ 'bad\\nsideEffect()//': true }).fromString(text);";
    const out = run(source);
    expect(out.endsWith(source)).toBe(true);
    expect(out.split('\n')[0]).toContain('<non-identifier key>');
    expect(() => require('jscodeshift').withParser('tsx')(out)).not.toThrow();
  });

  test('unrelated files remain unchanged', () => {
    expect(run("import something from 'other'; const x = 1;")).toBe('');
  });

  test('Papa-only fixture remains unchanged by this transform', () => {
    const source = "import Papa from 'papaparse';\nconst rows = Papa.parse(text, { header: true }).data;";
    expect(run(source)).toBe('');
    expect(applyTransform(papaparseTransform, {}, { source, path: 'input.ts' })).toContain('csvToJson');
  });

  test.each([true, false])('executes converted fromString.then/catch/finally with the real Promise API (trim=%s)', async (trim) => {
    const source = `const csv = require('csvtojson');
module.exports = csv({ delimiter: ';', noheader: false, checkType: false, trim: ${trim} })
  .fromString(' name ; count ; active \\n Alice ; 007 ; true ')
  .then(rows => { events.push('then'); return rows; })
  .catch(error => { events.push('catch'); throw error; })
  .finally(() => events.push('finally'));`;
    const out = run(source);
    expect(out).not.toContain('TODO');
    const result = { exports: null };
    const events = [];
    require('node:vm').runInNewContext(out, {
      module: result, events,
      require(name) {
        expect(name).toBe('jtcsv');
        return require('../../../dist/index.cjs.js');
      },
    });
    expect(typeof result.exports.then).toBe('function');
    await expect(result.exports).resolves.toEqual(trim
      ? [{ name: 'Alice', count: '007', active: 'true' }]
      : [{ ' name ': ' Alice ', ' count ': ' 007 ', ' active ': ' true ' }]);
    expect(events).toEqual(['then', 'finally']);
  });

  test('executes generated await with default trimming and string typing', async () => {
    const source = `const csv = require('csvtojson');
module.exports = (async () => await csv().fromString(' name , count , active \\n Alice , 007 , true '))();`;
    const out = run(source);
    expect(out).toContain('await csvToJsonAsync(');
    expect(out).not.toContain('TODO');
    const result = { exports: null };
    require('node:vm').runInNewContext(out, {
      module: result,
      require(name) {
        expect(name).toBe('jtcsv');
        return require('../../../dist/index.cjs.js');
      },
    });
    await expect(result.exports).resolves.toEqual([{ name: 'Alice', count: '007', active: 'true' }]);
  });
});
