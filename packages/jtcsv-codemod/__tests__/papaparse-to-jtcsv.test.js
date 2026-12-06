/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * Tests for transforms/papaparse-to-jtcsv.js. Each test runs the
 * transform via jscodeshift's applyTransform helper and asserts on
 * substrings — jscodeshift formats object literals across multiple
 * lines once they reach a width threshold, so we don't pin to exact
 * single-line output.
 */
const { applyTransform } = require('jscodeshift/dist/testUtils');
const transform = require('../transforms/papaparse-to-jtcsv');

function run(src) {
  return applyTransform(transform, {}, { source: src, path: 'input.ts' }) || '';
}

const norm = (s) => s.replace(/\s+/g, ' ').trim();

describe('papaparse → jtcsv', () => {
  test('rewrites default ESM import', () => {
    const out = run(`import Papa from 'papaparse';\nconst x = Papa.parse('a,b\\n1,2', { header: true }).data;`);
    expect(norm(out)).toContain("import { csvToJson } from 'jtcsv'");
    expect(norm(out)).toContain("csvToJson('a,b\\n1,2',");
    expect(out).toMatch(/hasHeaders:\s*true/);
    expect(out).toMatch(/trim:\s*false/);
    expect(out).not.toMatch(/Papa\b/);
  });

  test('rewrites CommonJS require', () => {
    const out = run(`const Papa = require('papaparse');\nconst x = Papa.unparse([{a:1}], { delimiter: ';' });`);
    expect(norm(out)).toContain("const { jsonToCsv } = require('jtcsv')");
    // jscodeshift preserves the original AST formatting; we just check
    // the call site was renamed and the delimiter survived.
    expect(norm(out)).toContain("jsonToCsv([{a:1}],");
    expect(norm(out)).toContain("delimiter: ';'");
  });

  test('renames explicit dynamicTyping: false without implying full typing equivalence', () => {
    const out = run(`import Papa from 'papaparse';\nconst rows = Papa.parse(csv, { header: true, dynamicTyping: false }).data;`);
    expect(out).toMatch(/parseNumbers:\s*false/);
    expect(out).not.toMatch(/dynamicTyping/);
  });

  test('preserves callbacks and their original import with a TODO comment', () => {
    const source = `import Papa from 'papaparse';\nPapa.parse(csv, { header: true, worker: true, complete: cb });`;
    const out = run(source);
    expect(out.endsWith(source)).toBe(true);
    expect(out).toMatch(/TODO\(jtcsv-codemod\): skipped file;.*worker.*complete/);
    expect(out).not.toContain("from 'jtcsv'");
  });

  test('Papa.parse(...).data unwraps to csvToJson(...)', () => {
    const out = run(`import Papa from 'papaparse';\nconst rows = Papa.parse(csv, { header: true }).data;`);
    expect(norm(out)).toContain('const rows = csvToJson(csv,');
    expect(out).not.toMatch(/\.data/);
  });

  test('preserves source when no papaparse usage', () => {
    const out = run(`import { something } from 'lodash';\nconst x = 1;`);
    expect(out === undefined || out === '' || out === null).toBe(true);
  });

  test('handles aliased import name', () => {
    const out = run(`import PP from 'papaparse';\nconst rows = PP.parse(csv, { header: true }).data;`);
    expect(norm(out)).toContain('const rows = csvToJson(csv,');
    expect(out).not.toMatch(/\bPP\b/);
  });

  test.each([
    "newline: '\\r\\n'", 'quoteChar: "\'"', 'escapeChar: "!"', "comments: '#'",
    'skipEmptyLines: true', 'step: cb', 'chunk: cb', 'error: cb', 'download: true',
    'preview: 10', 'unknown: true', 'dynamicTyping: true', 'dynamicTyping: selectType',
    'delimiter: chooseDelimiter()', 'delimiter: \'||\'', 'delimiter: \'\'',
    'header: getHeader()', '[option]: true', '...options', 'complete() {}', 'get header() { return true; }',
  ])('skips unsupported option %s without dropping user code', (option) => {
    const source = `import Papa from 'papaparse';\nconst rows = Papa.parse(csv, { header: true, ${option} }).data;`;
    const out = run(source);
    expect(out).toContain('TODO(jtcsv-codemod): skipped file;');
    expect(out.endsWith(source)).toBe(true);
    expect(out).not.toContain("from 'jtcsv'");
  });

  test.each([
    'Papa.parse(csv).data', 'Papa.parse(csv, {}).data',
    'Papa.parse(csv, { header: false }).data', 'Papa.parse(csv, { header: true })',
    'Papa.parse(csv, { header: true }).errors', 'Papa.parse(csv, options).data',
    'Papa.parse(csv, { header: true }, extra).data', 'Papa.parse(...args).data',
    'Papa.parse(csv, { header: true, header: true }).data',
    'Papa["parse"](csv, { header: true }).data', 'Papa.unparse(rows, options)',
    'Papa.unparse(rows, { newline: "\\n" })', 'Papa.parse(csv, { header: true }).data = rows',
    'for (Papa.parse(csv, { header: true }).data of results) {}',
    '({ rows: Papa.parse(csv, { header: true }).data } = result)',
    'const parse = Papa.parse; parse(csv, { header: true }).data',
    'const PP = Papa; PP.parse(csv, { header: true }).data',
    'Papa.LocalChunkSize = 10', 'function f(Papa) { return Papa.parse(csv, { header: true }).data; }',
    'const component = <Papa />; Papa.unparse(rows)',
  ])('skips unsupported call or binding pattern: %s', (usage) => {
    const source = `import Papa from 'papaparse';\n${usage};`;
    expect(run(source).endsWith(source)).toBe(true);
    expect(run(source)).toContain('TODO(jtcsv-codemod): skipped file;');
  });

  test.each([
    "import { parse } from 'papaparse';\nparse(csv);",
    "import * as Papa from 'papaparse';\nPapa.parse(csv);",
    "import Papa, { parse } from 'papaparse';\nparse(csv);",
    "const { parse } = require('papaparse');\nparse(csv);",
    "const parse = require('papaparse').parse;\nparse(csv);",
    "import 'papaparse';",
  ])('preserves unsupported import forms', (source) => {
    expect(run(source).endsWith(source)).toBe(true);
    expect(run(source)).toContain('TODO(jtcsv-codemod): skipped file;');
  });

  test('does not partially migrate a file with safe and unsafe calls', () => {
    const source = `import Papa from 'papaparse';
const rows = Papa.parse(csv, { header: true }).data;
const output = Papa.unparse(rows);
Papa.parse(file, { complete: cb });`;
    expect(run(source).endsWith(source)).toBe(true);
    expect(run(source)).not.toContain("from 'jtcsv'");
  });

  test('migrates both helpers and maps unparse header separately', () => {
    const out = run(`import Papa from 'papaparse';
const rows = Papa.parse(csv, { header: true, delimiter: ';' }).data;
const output = Papa.unparse(rows, { header: false });`);
    expect(norm(out)).toContain("import { csvToJson, jsonToCsv } from 'jtcsv'");
    expect(out).toMatch(/includeHeaders:\s*false/);
    expect(out).toMatch(/delimiter:\s*';'/);
    expect(out).not.toMatch(/\bPapa\b/);
  });

  test('uses fresh aliases even when helper names exist in nested scopes', () => {
    const out = run(`import Papa from 'papaparse';
const csvToJson = other;
function f(jsonToCsv) {
  return Papa.unparse(Papa.parse(csv, { header: true }).data);
}`);
    expect(norm(out)).toContain('jsonToCsv as jtcsvJsonToCsv1');
    expect(norm(out)).toContain('csvToJson as jtcsvCsvToJson1');
    expect(out).toContain('return jtcsvJsonToCsv1(jtcsvCsvToJson1(');
    expect(() => require('jscodeshift').withParser('tsx')(out)).not.toThrow();
  });

  test('avoids conflicting CommonJS bindings and preserves other declarators', () => {
    const out = run(`const jsonToCsv = custom;
const Papa = require('papaparse'), keep = 1;
const csv = Papa.unparse(rows);`);
    expect(out).toMatch(/jsonToCsv:\s*jtcsvJsonToCsv1/);
    expect(out).toContain('jtcsvJsonToCsv1(rows)');
    expect(out).toContain('keep = 1');
    expect(() => require('jscodeshift').withParser('tsx')(out)).not.toThrow();
  });

  test('never unwraps an unrelated existing csvToJson call', () => {
    const out = run(`import Papa from 'papaparse';
const existing = csvToJson(csv).data;
const output = Papa.unparse(rows);`);
    expect(out).toContain('csvToJson(csv).data');
  });

  test('skip TODO is idempotent and preserves a hashbang', () => {
    const source = `#!/usr/bin/env node\nconst Papa = require('papaparse');\nPapa.parse(csv);`;
    const out = run(source);
    expect(out).toMatch(/^#!\/usr\/bin\/env node\n\/\/ TODO/);
    expect(run(out)).toBe('');
  });

  test('never interpolates option key newlines into executable TODO output', () => {
    const source = `import Papa from 'papaparse';\nPapa.parse(csv, { header: true, 'bad\\nsideEffect()//': true }).data;`;
    const out = run(source);
    expect(out.endsWith(source)).toBe(true);
    expect(out.split('\n')[0]).toContain('<non-identifier key>');
    expect(() => require('jscodeshift').withParser('tsx')(out)).not.toThrow();
  });

  test.each([
    [';', ' name ; count ; active \n Alice ; 007 ; true '],
    [',', 'name,note\nAda," spaced, ""quoted"" "'],
  ])('executes converted parsing with the real jtcsv runtime (%s)', (delimiter, csv) => {
    const source = `const Papa = require('papaparse');
module.exports = Papa.parse(${JSON.stringify(csv)}, { header: true, dynamicTyping: false, delimiter: ${JSON.stringify(delimiter)} }).data;`;
    const out = run(source);
    expect(out).not.toContain('TODO');
    const result = { exports: null };
    require('node:vm').runInNewContext(out, {
      module: result,
      require(name) {
        expect(name).toBe('jtcsv');
        return require('../../../dist/index.cjs.js');
      },
    });
    expect(result.exports).toEqual(require('papaparse').parse(csv, {
      header: true, dynamicTyping: false, delimiter,
    }).data);
    if (delimiter === ';') expect(result.exports).toEqual([{ ' name ': ' Alice ', ' count ': ' 007 ', ' active ': ' true ' }]);
  });

  test('executes converted unparse with the real jtcsv runtime', () => {
    const source = `const Papa = require('papaparse');
module.exports = Papa.unparse([{ name: 'Ada', count: '007' }, { name: 'Grace', count: '010' }], { header: false, delimiter: ';' });`;
    const out = run(source);
    const result = { exports: null };
    require('node:vm').runInNewContext(out, {
      module: result,
      require(name) {
        expect(name).toBe('jtcsv');
        return require('../../../dist/index.cjs.js');
      },
    });
    expect(result.exports).toBe('Ada;007\r\nGrace;010');
  });

  test('skipped legacy callbacks and dynamic typing still execute through Papa', () => {
    const source = `const Papa = require('papaparse');
Papa.parse('count,active\\n7,true', { header: true, dynamicTyping: true, complete(result) { module.exports = result.data; } });`;
    const out = run(source);
    expect(out.endsWith(source)).toBe(true);
    const result = { exports: null };
    require('node:vm').runInNewContext(out, {
      module: result,
      require(name) {
        expect(name).toBe('papaparse');
        return require('papaparse');
      },
    });
    expect(result.exports).toEqual([{ count: 7, active: true }]);
  });
});
