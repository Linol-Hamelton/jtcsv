import * as fs from 'fs';
import * as path from 'path';
import { execFileSync } from 'child_process';
import { csvToJson } from '../csv-to-json';
import { isEmail } from '../src/utils/validators';

// eslint-disable-next-line @typescript-eslint/no-require-imports -- Test the CommonJS maintenance entry point.
const { auditSources, extractRegexes, HOT_FILES, REVIEWED, DYNAMIC_REVIEWED } = require('../scripts/audit-regex');

function review(pattern: string, flags = '', count = 1): object {
  return { file: 'parser.ts', pattern, flags, count, intent: 'Contract fixture: fixed character match' };
}

function codes(result: { errors: { code: string }[] }): string[] {
  return result.errors.map(error => error.code);
}

describe('AST regex review gate', () => {
  test('extracts literals and flags but not comments, strings, templates or division', () => {
    const source = String.raw`
      // /unreviewed-comment/g new RegExp(userInput)
      /* /another-comment/i */
      const text = '/not-a-regex/g';
      const template = \`/not-a-regex/y\`;
      const ratio = total / rows / divisor;
      const characterClass = /[/]/g;
      const escapedSlash = /a\/b/iy;
      const unicode = /\p{L}+/u;
      const adjacent = true ? /yes/s : /no/m;
    `.replace(/\\`/g, '`');
    const result = extractRegexes('parser.ts', source);
    expect(result.diagnostics).toEqual([]);
    expect(result.occurrences.map(({ pattern, flags }: { pattern: string; flags: string }) => [pattern, flags])).toEqual([
      ['[/]', 'g'], ['a\\/b', 'iy'], ['\\p{L}+', 'u'], ['yes', 's'], ['no', 'm']
    ]);
  });

  test('accepts a reviewed literal independent of line numbers and comments', () => {
    const result = auditSources({ 'parser.ts': '\n\n/* a new comment */\nexport const regex = /a/g;' }, [review('a', 'g')], []);
    expect(result.ok).toBe(true);
    expect(result.literals).toBe(1);
  });

  test('fails a new literal even when the file has many existing reviewed literals', () => {
    const result = auditSources({ 'parser.ts': 'const reviewed = /a/; const added = /b/;' }, [review('a')], []);
    expect(codes(result)).toContain('unreviewed-regex');
    expect(result.ok).toBe(false);
  });

  test('flags and file names are part of the exact review identity', () => {
    expect(codes(auditSources({ 'parser.ts': 'const regex = /a/i;' }, [review('a', 'g')], [])))
      .toEqual(expect.arrayContaining(['unreviewed-regex', 'stale-review']));
    expect(codes(auditSources({ 'other.ts': 'const regex = /a/g;' }, [review('a', 'g')], [])))
      .toEqual(expect.arrayContaining(['unreviewed-regex', 'stale-review']));
  });

  test('stale entries and added/deleted occurrences are fatal', () => {
    expect(codes(auditSources({ 'parser.ts': '' }, [review('a')], []))).toContain('stale-review');
    expect(codes(auditSources({ 'parser.ts': 'const x = /a/; const y = /a/;' }, [review('a')], []))).toContain('stale-review');
    expect(codes(auditSources({ 'parser.ts': 'const x = /a/;' }, [review('a', '', 2)], []))).toContain('stale-review');
  });

  test('does not permit duplicate reviews or a review without an intent', () => {
    expect(codes(auditSources({ 'parser.ts': 'const x = /a/;' }, [review('a'), review('a')], []))).toContain('duplicate-review');
    expect(codes(auditSources({ 'parser.ts': 'const x = /a/;' }, [{ ...review('a'), intent: '' }], []))).toContain('invalid-review');
  });

  test.each([
    'new RegExp(input)', 'RegExp(input, flags)', 'new globalThis.RegExp(input)',
    'window.RegExp(input)', 'new self["RegExp"](input)', 'new RegExp(`prefix${input}`)'
  ])('fails an unreviewed dynamic constructor: %s', expression => {
    const result = auditSources({ 'parser.ts': `const regex = ${expression};` }, [], []);
    expect(result.dynamic).toBe(1);
    expect(codes(result)).toContain('unreviewed-dynamic');
  });

  test('folds only string constants and concatenation without evaluating source', () => {
    const source = 'const a = new RegExp("a" + "b", "g"); const b = RegExp(`c`, "i");';
    const result = auditSources({ 'parser.ts': source }, [review('ab', 'g'), review('c', 'i')], []);
    expect(result.ok).toBe(true);
    expect(result.constructors).toBe(2);
    expect(result.dynamic).toBe(0);
  });

  test('rejects unsafe patterns even when reviewed, including constant constructors', () => {
    for (const source of ['const x = /^(a+)+$/;', 'const x = new RegExp("^(a+)+$");']) {
      const result = auditSources({ 'parser.ts': source }, [review('^(a+)+$')], []);
      expect(codes(result)).toContain('unsafe-regex');
      expect(result.ok).toBe(false);
    }
  });

  test('invalid regex flags and parser syntax fail closed', () => {
    expect(codes(auditSources({ 'parser.ts': 'const x = /a/gg;' }, [review('a', 'gg')], []))).toContain('invalid-regex');
    expect(codes(auditSources({ 'parser.ts': 'const x = /unterminated;' }, [], []))).toContain('syntax');
  });

  test('a suppression needs a pattern-specific reason and bound, never a boolean', () => {
    const source = { 'parser.ts': 'const x = /^(a+)+$/;' };
    expect(codes(auditSources(source, [{ ...review('^(a+)+$'), suppression: true }], []))).toContain('unsafe-regex');
    expect(codes(auditSources(source, [{ ...review('^(a+)+$'), suppression: { reason: 'Reviewed' } }], []))).toContain('unsafe-regex');
    expect(codes(auditSources({ 'parser.ts': 'const x = /a/;' }, [{ ...review('a'), suppression: { reason: 'Obsolete', bound: 'one character' } }], [])))
      .toContain('stale-suppression');
    expect(REVIEWED.filter((entry: { suppression?: unknown }) => entry.suppression)).toEqual([]);
  });

  test('permits a deliberately reviewed bounded false positive, not blanket approval', () => {
    const pattern = '^(a{1,2}){1,2}$';
    const entry = {
      ...review(pattern),
      suppression: {
        reason: 'Nested quantifiers are both bounded; the entire anchored match consumes at most four characters',
        bound: 'At most two repetitions of at most two characters; no input-dependent repetition'
      }
    };
    expect(auditSources({ 'parser.ts': `const x = /${pattern}/;` }, [entry], []).ok).toBe(true);
  });

  test('dynamic approval pins constructor, input guard and surrounding executable AST', () => {
    const source = 'function build() { const chars = ["x"]; for (const c of chars) { new RegExp(c, "g"); } }';
    const occurrence = extractRegexes('parser.ts', source).occurrences[0];
    const entry = {
      file: 'parser.ts', expression: occurrence.expression, count: 1,
      intent: 'Fixture fixed character', constraint: 'Only local constant x',
      contextHash: occurrence.contextHash, guards: ['const chars = ["x"];']
    };
    expect(auditSources({ 'parser.ts': source }, [], [entry]).ok).toBe(true);
    expect(codes(auditSources({ 'parser.ts': source.replace('["x"]', 'userInput') }, [], [entry])))
      .toEqual(expect.arrayContaining(['changed-dynamic-guard', 'changed-dynamic-context']));
    const reassigned = source.replace('for (const c', 'chars.push(userInput); for (const c');
    expect(codes(auditSources({ 'parser.ts': reassigned }, [], [entry]))).toContain('changed-dynamic-context');
    expect(codes(auditSources({ 'parser.ts': source }, [], [{ ...entry, guards: [] }])))
      .toContain('invalid-review');
    expect(codes(auditSources({ 'parser.ts': '' }, [], [entry]))).toContain('stale-review');
  });

  test('extracts constructors inside constant VM Script source, never arbitrary strings', () => {
    const source = 'const decoy = "new RegExp(hidden)"; const guarded = new Script("new RegExp(source, flags)");';
    const result = extractRegexes('parser.ts', source);
    expect(result.occurrences).toHaveLength(1);
    expect(result.occurrences[0]).toMatchObject({ kind: 'dynamic', expression: 'new RegExp(source, flags)', embedded: 'Script:guarded' });
    expect(codes(auditSources({ 'parser.ts': source }, [], []))).toContain('unreviewed-dynamic');
    expect(codes(auditSources({ 'parser.ts': 'const script = new Script(userCode);' }, [], []))).toContain('dynamic-script');
  });

  test('an embedded constructor also pins the host timeout and input limit', () => {
    const source = 'const budget = 25; const guarded = new Script("new RegExp(source, flags)"); '
      + 'function execute(context) { return guarded.runInContext(context, { timeout: budget }); }';
    const extracted = extractRegexes('parser.ts', source);
    const occurrence = extracted.occurrences[0];
    const entry = {
      ...occurrence, count: 1, intent: 'Contract fixture', constraint: 'Bounded host execution',
      guards: ['const budget = 25;'],
      functionGuards: [{ name: 'execute', hash: extracted.functions.get('execute') }]
    };
    expect(auditSources({ 'parser.ts': source }, [], [entry]).ok).toBe(true);
    expect(codes(auditSources({ 'parser.ts': source.replace('{ timeout: budget }', '{}') }, [], [entry])))
      .toContain('changed-dynamic-host');
    expect(codes(auditSources({ 'parser.ts': source.replace('budget = 25', 'budget = 5000') }, [], [entry])))
      .toContain('changed-dynamic-guard');
  });

  test('reviewed public hot paths match the complete AST inventory', () => {
    const root = path.resolve(__dirname, '..');
    const sources = Object.fromEntries(HOT_FILES.map((file: string) => [file, fs.readFileSync(path.join(root, file), 'utf8')]));
    const result = auditSources(sources, REVIEWED, DYNAMIC_REVIEWED);
    expect(result.errors).toEqual([]);
    expect(result.files).toBe(18);
    expect(HOT_FILES).toContain('src/import/inspect-csv.ts');
    expect(HOT_FILES).toContain('src/import/inspect-csv-stream.ts');
    expect(result.literals).toBeGreaterThan(45);
  });

  test('CLI normal mode enforces the gate and discovery does not write or approve', () => {
    const root = path.resolve(__dirname, '..');
    const script = path.join(root, 'scripts/audit-regex.js');
    const before = fs.readFileSync(script, 'utf8');
    const normal = execFileSync(process.execPath, [script], { cwd: root, encoding: 'utf8', timeout: 15000 });
    expect(normal).toContain('PASS: all scoped regex identities');
    const discovery = JSON.parse(execFileSync(process.execPath, [script, '--discover'], { cwd: root, encoding: 'utf8', timeout: 15000 }));
    expect(discovery.mode).toBe('discovery-only-not-approval');
    expect(discovery.literals).toBeGreaterThan(45);
    expect(fs.readFileSync(script, 'utf8')).toBe(before);
  });
});

describe('linear built-in regex replacements', () => {
  test.each([
    ['person@example.com', true], [' person@example.com\n', true], ['a@b.c', true],
    ['a@..b', true], ['a@b.c.', true], ['a@...', true], ['a..b@c.d', true],
    ['a@.b', false], ['a@b.', false], ['a@.', false], ['a@b', false],
    ['a@@b.c', false], ['a b@c.d', false], ['a@b.\nc', false],
    ['a@b.\u00a0c', false], ['a@b.\u2028c', false], ['', false]
  ])('email compatibility: %j', (email, valid) => {
    expect(isEmail(email as string)).toBe(valid);
  });

  test('email scan rejects a very long adversarial dot run without backtracking', () => {
    expect(isEmail('a@' + '.'.repeat(200000) + '@')).toBe(false);
    expect(isEmail('a@' + '.'.repeat(200000) + 'b')).toBe(true);
  });

  test('repair trims only outer quote runs and preserves a large interior quote run', () => {
    const head = 'Mozilla/' + '"'.repeat(30000) + 'x';
    const tail = '""Chrome/120""';
    const quote = (value: string): string => '"' + value.split('"').join('""') + '"';
    const csv = 'name,phone,email,address,userAgent,hexcolor\n'
      + 'John,123,john@example.com,Street,,\n'
      + `City,State,${quote(head)},${quote(tail)},#123abc,\n`;
    const result = csvToJson(csv, { delimiter: ',', repairRowShifts: true, normalizeQuotes: false, trim: false });
    expect(result).toHaveLength(1);
    expect(result[0].userAgent).toBe(head + ',Chrome/120');
  });
});
