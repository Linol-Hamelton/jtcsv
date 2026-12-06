#!/usr/bin/env node
/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS Node maintenance script. */
/**
 * Read-only ReDoS review gate for public parser/serializer source, not generated
 * bundles, tests, CLI, plugins or dependencies. Discovery is not approval:
 * `node scripts/audit-regex.js --discover` prints AST findings for manual review.
 * Normal mode rejects new/changed patterns, flags, counts, dynamic constructors,
 * stale reviews, syntax errors and unsafe expressions. Line numbers are output
 * only, never review identities. safe-regex2 is a heuristic, not a safety proof.
 */
const fs = require('fs');
const path = require('path');
const { createHash } = require('crypto');
const ts = require('typescript');
const safeRegex = require('safe-regex2');

const HOT_FILES = [
  'csv-to-json.ts',
  'json-to-csv.ts',
  'stream-csv-to-json.ts',
  'stream-json-to-csv.ts',
  'src/core/csv-tokenizer.ts',
  'src/core/value-normalizer.ts',
  'src/import/inspect-csv.ts',
  'src/import/inspect-csv-stream.ts',
  'src/engines/fast-path-engine.ts',
  'src/browser/csv-to-json-browser.ts',
  'src/browser/json-to-csv-browser.ts',
  'src/browser/streams.ts',
  'src/browser/workers/csv-parser.worker.ts',
  'src/browser/workers/worker-pool.ts',
  'src/formats/ndjson-parser.ts',
  'src/formats/tsv-parser.ts',
  'src/utils/schema-validator.ts',
  'src/utils/validators.ts'
];

// Exact file + pattern + flags identities, with occurrence counts. Entries are
// deliberately reviewed here, never populated automatically by discovery mode.
const REVIEWED = [
  { file: 'csv-to-json.ts', pattern: '"{2,}', flags: 'g', count: 1, intent: 'Collapse quote runs; one repeated literal, linear scan' },
  { file: 'csv-to-json.ts', pattern: '"\\n', flags: 'g', count: 1, intent: 'Remove quote before LF; fixed two-character match' },
  { file: 'csv-to-json.ts', pattern: '\\n"', flags: 'g', count: 1, intent: 'Remove quote after LF; fixed two-character match' },
  { file: 'csv-to-json.ts', pattern: '["\'\\\\]', flags: 'g', count: 1, intent: 'Remove quote/backslash from repaired phone field; single character class' },
  { file: 'csv-to-json.ts', pattern: 'Mozilla\\/|Opera\\/|MSIE|AppleWebKit|Gecko|Safari|Chrome\\/', flags: '', count: 1, intent: 'Recognize user-agent fragments; fixed alternatives, bounded work per offset' },
  { file: 'csv-to-json.ts', pattern: '^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$', flags: '', count: 1, intent: 'Recognize hex color; at most six repeated characters, anchored' },

  { file: 'json-to-csv.ts', pattern: '(^|[\\\\/])\\.\\.([\\\\/]|$)', flags: '', count: 1, intent: 'Reject parent path segment; bounded alternatives, no repetitions' },
  { file: 'json-to-csv.ts', pattern: '\\/', flags: 'g', count: 1, intent: 'Convert path separators; fixed character' },
  { file: 'json-to-csv.ts', pattern: '^\\/etc\\/passwd', flags: '', count: 1, intent: 'Reject sensitive path prefix; anchored fixed string' },
  { file: 'json-to-csv.ts', pattern: '^\\/etc\\/shadow', flags: '', count: 1, intent: 'Reject sensitive path prefix; anchored fixed string' },
  { file: 'json-to-csv.ts', pattern: '^\\/proc\\/self', flags: '', count: 1, intent: 'Reject sensitive path prefix; anchored fixed string' },
  { file: 'json-to-csv.ts', pattern: '^\\/dev\\/null', flags: '', count: 1, intent: 'Reject sensitive path prefix; anchored fixed string' },
  { file: 'json-to-csv.ts', pattern: '^\\/dev\\/zero', flags: '', count: 1, intent: 'Reject sensitive path prefix; anchored fixed string' },
  { file: 'json-to-csv.ts', pattern: '^\\/dev\\/random', flags: '', count: 1, intent: 'Reject sensitive path prefix; anchored fixed string' },
  { file: 'json-to-csv.ts', pattern: '^\\/dev\\/urandom', flags: '', count: 1, intent: 'Reject sensitive path prefix; anchored fixed string' },
  { file: 'json-to-csv.ts', pattern: '"{2,}', flags: 'g', count: 1, intent: 'Collapse quote runs; one repeated literal, linear scan' },
  { file: 'json-to-csv.ts', pattern: '"\\n', flags: 'g', count: 1, intent: 'Remove quote before LF; fixed two-character match' },
  { file: 'json-to-csv.ts', pattern: '\\n"', flags: 'g', count: 1, intent: 'Remove quote after LF; fixed two-character match' },
  { file: 'json-to-csv.ts', pattern: '["\'\\\\]', flags: 'g', count: 1, intent: 'Remove quote/backslash from repaired phone field; single character class' },
  { file: 'json-to-csv.ts', pattern: '"', flags: 'g', count: 1, intent: 'Escape each quote; fixed character' },

  { file: 'stream-csv-to-json.ts', pattern: '"{2,}', flags: 'g', count: 1, intent: 'Collapse quote runs; one repeated literal, linear scan' },
  { file: 'stream-csv-to-json.ts', pattern: '"\\n', flags: 'g', count: 1, intent: 'Remove quote before LF; fixed two-character match' },
  { file: 'stream-csv-to-json.ts', pattern: '\\n"', flags: 'g', count: 1, intent: 'Remove quote after LF; fixed two-character match' },
  { file: 'stream-csv-to-json.ts', pattern: '["\'\\\\]', flags: 'g', count: 1, intent: 'Remove quote/backslash from repaired phone field; single character class' },
  { file: 'stream-csv-to-json.ts', pattern: 'Mozilla\\/|Opera\\/|MSIE|AppleWebKit|Gecko|Safari|Chrome\\/', flags: '', count: 1, intent: 'Recognize user-agent fragments; fixed alternatives, bounded work per offset' },
  { file: 'stream-csv-to-json.ts', pattern: '^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$', flags: '', count: 1, intent: 'Recognize hex color; at most six repeated characters, anchored' },
  { file: 'stream-csv-to-json.ts', pattern: '^\\uFEFF', flags: '', count: 1, intent: 'Remove leading BOM; anchored fixed character' },
  { file: 'stream-csv-to-json.ts', pattern: '\\r\\n|\\r|\\n', flags: '', count: 1, intent: 'Locate first record separator; bounded fixed alternatives' },
  { file: 'stream-csv-to-json.ts', pattern: '(^|[\\\\/])\\.\\.([\\\\/]|$)', flags: '', count: 1, intent: 'Reject parent path segment; bounded alternatives, no repetitions' },

  { file: 'stream-json-to-csv.ts', pattern: '"{2,}', flags: 'g', count: 1, intent: 'Collapse quote runs; one repeated literal, linear scan' },
  { file: 'stream-json-to-csv.ts', pattern: '"\\n', flags: 'g', count: 1, intent: 'Remove quote before LF; fixed two-character match' },
  { file: 'stream-json-to-csv.ts', pattern: '\\n"', flags: 'g', count: 1, intent: 'Remove quote after LF; fixed two-character match' },
  { file: 'stream-json-to-csv.ts', pattern: '["\'\\\\]', flags: 'g', count: 1, intent: 'Remove quote/backslash from repaired phone field; single character class' },
  { file: 'stream-json-to-csv.ts', pattern: '(^|[\\\\/])\\.\\.([\\\\/]|$)', flags: '', count: 1, intent: 'Reject parent path segment; bounded alternatives, no repetitions' },
  { file: 'stream-json-to-csv.ts', pattern: '"', flags: 'g', count: 2, intent: 'Escape each quote in headers and cells; fixed character' },

  { file: 'src/engines/fast-path-engine.ts', pattern: '"', flags: 'g', count: 1, intent: 'Count quotes in fast-path eligibility check; fixed character' },
  { file: 'src/browser/csv-to-json-browser.ts', pattern: '[.*+?^${}()|[\\]\\\\]', flags: 'g', count: 1, intent: 'Escape regex metacharacters in caller delimiter; single character class' },
  { file: 'src/browser/csv-to-json-browser.ts', pattern: '^\\uFEFF', flags: '', count: 1, intent: 'Remove leading BOM; anchored fixed character' },
  { file: 'src/browser/json-to-csv-browser.ts', pattern: '["\\r\\n]', flags: '', count: 1, intent: 'Reject quote or line-break delimiters; single character class' },
  { file: 'src/browser/json-to-csv-browser.ts', pattern: '"', flags: 'g', count: 1, intent: 'Escape each quote; fixed character' },
  { file: 'src/browser/json-to-csv-browser.ts', pattern: '"{2,}', flags: 'g', count: 1, intent: 'Collapse quote runs; one repeated literal, linear scan' },
  { file: 'src/browser/json-to-csv-browser.ts', pattern: '"\\n', flags: 'g', count: 1, intent: 'Remove quote before LF; fixed two-character match' },
  { file: 'src/browser/json-to-csv-browser.ts', pattern: '\\n"', flags: 'g', count: 1, intent: 'Remove quote after LF; fixed two-character match' },
  { file: 'src/browser/json-to-csv-browser.ts', pattern: '["\'\\\\]', flags: 'g', count: 1, intent: 'Remove quote/backslash from repaired phone field; single character class' },
  { file: 'src/browser/workers/worker-pool.ts', pattern: '^\\d+$', flags: '', count: 1, intent: 'Allow typed-array numeric property names only; anchored single class, linear' },
  { file: 'src/formats/ndjson-parser.ts', pattern: '"', flags: 'g', count: 1, intent: 'Escape each quote for NDJSON-to-CSV; fixed character' },
  { file: 'src/formats/tsv-parser.ts', pattern: '\\\\\\.\\.\\\\|\\/\\.\\.\\/', flags: '', count: 1, intent: 'Reject literal traversal segments; fixed alternatives' },
  { file: 'src/formats/tsv-parser.ts', pattern: '\\t', flags: 'g', count: 1, intent: 'Count tab delimiters; fixed character' },
  { file: 'src/formats/tsv-parser.ts', pattern: ',', flags: 'g', count: 1, intent: 'Count comma delimiters; fixed character' },
  { file: 'src/formats/tsv-parser.ts', pattern: ';', flags: 'g', count: 1, intent: 'Count semicolon delimiters; fixed character' },
  { file: 'src/utils/schema-validator.ts', pattern: '\\\\\\.\\.\\\\|\\/\\.\\.\\/', flags: '', count: 2, intent: 'Reject literal traversal segments in sync/async schema loading; fixed alternatives' },
  { file: 'src/utils/validators.ts', pattern: '\\s', flags: '', count: 1, intent: 'Reject whitespace in email after delimiter index checks; one character class, linear scan' }
];
const DYNAMIC_REVIEWED = [
  {
    file: 'json-to-csv.ts', expression: "new RegExp(bidi, 'g')", count: 1,
    intent: 'Remove bidirectional override controls before CSV output',
    constraint: 'bidi iterates only a local constant array of five single Unicode controls, no metacharacters or caller patterns',
    guards: ["const bidiChars = ['\\u202A', '\\u202B', '\\u202C', '\\u202D', '\\u202E'];"],
    contextHash: '06a4e42aa1ce85e684d5f05b9ffb763326d4e74c8b4f20bf03edf0bcb9e46c82'
  },
  {
    file: 'src/browser/csv-to-json-browser.ts', expression: "new RegExp(candidate.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&'), 'g')", count: 1,
    intent: 'Count literal delimiter occurrences for detection',
    constraint: 'All regex metacharacters in candidate are escaped by the pinned replacement expression; no raw pattern interpolation',
    guards: ["for (const candidate of candidates) { const count = (firstLine.match(new RegExp(candidate.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&'), 'g')) || []).length; if (count > bestCount) { bestCount = count; bestCandidate = candidate; } }"],
    contextHash: '025d4e4945c51b4678dee1ccaf824e2ef2cb907f6127a98cac64e4db6408c0d4'
  },
  {
    file: 'src/browser/workers/csv-parser.worker.ts', expression: "new RegExp(`[${delim}]`, 'g')", count: 1,
    intent: 'Count one of the fixed worker delimiter candidates',
    constraint: 'delim iterates only the local constant array semicolon/comma/tab/pipe, each safe inside a character class',
    guards: ["const delimiters = [';', ',', '\\t', '|'];"],
    contextHash: '3470109feeb530461354fd609ae59cbad71d610ddf578bb45cc92ba0ca7742b2'
  },
  {
    file: 'src/browser/workers/worker-pool.ts', expression: 'new RegExp(value.source, value.flags)', count: 1,
    intent: 'Clone a RegExp for structured-clone transport, not pattern execution',
    constraint: 'value is guarded by instanceof RegExp; constructor copies an already compiled expression and this helper never tests it; browser parser rejects schema options',
    guards: ['if (value instanceof RegExp) { return new RegExp(value.source, value.flags); }'],
    contextHash: '726216c4709c970a1fce7a0c6ab0624411d39439734aed0b2290d1ec95848a92'
  },
  {
    file: 'src/utils/schema-validator.ts', expression: 'new RegExp(source, flags)', embedded: 'Script:SCHEMA_PATTERN_SCRIPT', count: 1,
    intent: 'Compile caller schema patterns only inside interruptible VM execution',
    constraint: 'Primitive string source limited to 4096 code units; compile and test share the constant 25ms runInContext deadline; no user JavaScript or callbacks',
    guards: [
      'const MAX_SCHEMA_PATTERN_LENGTH = 4096;',
      'const SCHEMA_PATTERN_TIMEOUT_MS = 25;',
      'const SCHEMA_PATTERN_SCRIPT = new Script(`\n  if (pattern === null) {\n    pattern = new RegExp(source, flags);\n  }\n  pattern.lastIndex = 0;\n  pattern.test(value);\n`);'
    ],
    contextHash: '324c63e6be6a5744639f595dc98c82168d102669022e23405d7ba66cb7b2723b',
    functionGuards: [{ name: 'createPatternValidator', hash: '4253e1cc934d92130c8855d40ea6a274ce15f5aa7b7677a694bf063846fd836a' }]
  }
];

function extractRegexes(file, source) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const printer = ts.createPrinter({ removeComments: true });
  const print = node => printer.printNode(ts.EmitHint.Unspecified, node, tree);
  const occurrences = [];
  const nodes = new Set();
  const functions = new Map();
  const diagnostics = tree.parseDiagnostics.map(diagnostic => ({
    code: 'syntax', file,
    line: tree.getLineAndCharacterOfPosition(diagnostic.start || 0).line + 1,
    message: ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')
  }));

  // Only fold syntax whose value is known without executing source or following
  // identifiers. An identifier, interpolation or computed call stays dynamic.
  function constantString(node) {
    if (!node) {
      return undefined;
    }
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      return node.text;
    }
    if (ts.isParenthesizedExpression(node)) {
      return constantString(node.expression);
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const left = constantString(node.left);
      const right = constantString(node.right);
      if (left !== undefined && right !== undefined) {
        return left + right;
      }
    }
    return undefined;
  }

  function isRegExpConstructor(node) {
    if (ts.isIdentifier(node)) {
      return node.text === 'RegExp';
    }
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      const owner = node.expression;
      const member = ts.isPropertyAccessExpression(node) ? node.name.text : constantString(node.argumentExpression);
      return ts.isIdentifier(owner) && ['globalThis', 'global', 'window', 'self'].includes(owner.text) && member === 'RegExp';
    }
    return false;
  }

  function visit(node) {
    // Pin only security-relevant executable syntax, never comment/string text.
    if (ts.isVariableStatement(node) || ts.isIfStatement(node) || ts.isForOfStatement(node)) {
      nodes.add(print(node));
    }
    if (ts.isFunctionDeclaration(node) && node.name) {
      functions.set(node.name.text, createHash('sha256').update(print(node)).digest('hex'));
    }
    const line = tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1;
    if (node.kind === ts.SyntaxKind.RegularExpressionLiteral) {
      const text = node.getText(tree);
      const end = text.lastIndexOf('/');
      occurrences.push({ kind: 'literal', file, line, pattern: text.slice(1, end), flags: text.slice(end + 1) });
    } else if ((ts.isNewExpression(node) || ts.isCallExpression(node)) && isRegExpConstructor(node.expression)) {
      const args = node.arguments || [];
      const pattern = args.length === 0 ? '' : constantString(args[0]);
      const flags = args.length < 2 ? '' : constantString(args[1]);
      if (pattern !== undefined && flags !== undefined && args.length <= 2) {
        occurrences.push({ kind: 'constructor', file, line, pattern, flags });
      } else {
        let context = node.parent;
        while (context.parent && !ts.isFunctionLike(context)) {
          context = context.parent;
        }
        occurrences.push({
          kind: 'dynamic', file, line, expression: print(node),
          contextHash: createHash('sha256').update(print(context)).digest('hex')
        });
      }
    } else if (ts.isNewExpression(node) && (ts.isIdentifier(node.expression) && node.expression.text === 'Script'
      || ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'Script')) {
      const code = constantString(node.arguments?.[0]);
      if (code === undefined) {
        diagnostics.push({ code: 'dynamic-script', file, line, message: 'Executable Script source must be constant and AST-auditable' });
      } else {
        const embedded = extractRegexes(file, code);
        const name = ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name) ? node.parent.name.text : '<anonymous>';
        occurrences.push(...embedded.occurrences.map(entry => ({ ...entry, embedded: `Script:${name}`, line: line + entry.line - 1 })));
        diagnostics.push(...embedded.diagnostics.map(entry => ({ ...entry, line: line + entry.line - 1 })));
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  return { occurrences, diagnostics, nodes, functions };
}

function regexKey(entry) {
  return JSON.stringify([entry.file, entry.pattern, entry.flags]);
}

function dynamicKey(entry) {
  return JSON.stringify([entry.file, entry.expression, entry.embedded || null]);
}

function auditSources(sources, reviewed = REVIEWED, dynamicReviewed = DYNAMIC_REVIEWED) {
  const occurrences = [];
  const errors = [];
  const sourceNodes = new Map();
  const sourceFunctions = new Map();
  for (const [file, source] of Object.entries(sources)) {
    const extracted = extractRegexes(file, source);
    occurrences.push(...extracted.occurrences);
    errors.push(...extracted.diagnostics);
    sourceNodes.set(file, extracted.nodes);
    sourceFunctions.set(file, extracted.functions);
  }
  const groups = new Map();
  const dynamicGroups = new Map();
  for (const occurrence of occurrences) {
    const dynamic = occurrence.kind === 'dynamic';
    const key = dynamic ? dynamicKey(occurrence) : regexKey(occurrence);
    const map = dynamic ? dynamicGroups : groups;
    if (!map.has(key)) {
      map.set(key, []);
    }
    map.get(key).push(occurrence);
  }

  function checkReviews(entries, found, keyOf, dynamic) {
    const seen = new Set();
    for (const entry of entries) {
      const key = keyOf(entry);
      if (seen.has(key)) {
        errors.push({ code: 'duplicate-review', ...entry, message: 'Duplicate review identity' });
      }
      seen.add(key);
      if (!entry.intent || !Number.isInteger(entry.count) || entry.count < 1) {
        errors.push({ code: 'invalid-review', ...entry, message: 'Review requires intent and a positive occurrence count' });
      }
      const matches = found.get(key) || [];
      if (matches.length !== entry.count) {
        errors.push({ code: 'stale-review', ...entry, message: `Reviewed count ${entry.count}, found ${matches.length}` });
      }
      if (dynamic && !entry.constraint) {
        errors.push({ code: 'invalid-review', ...entry, message: 'Dynamic review requires an explicit input constraint' });
      }
      if (dynamic) {
        if (!Array.isArray(entry.guards) || entry.guards.length === 0) {
          errors.push({ code: 'invalid-review', ...entry, message: 'Dynamic review requires pinned AST input guards' });
        }
        for (const guard of entry.guards || []) {
          const tree = ts.createSourceFile('guard.ts', guard, ts.ScriptTarget.Latest, true);
          const printer = ts.createPrinter({ removeComments: true });
          const normalized = tree.statements.length === 1 && printer.printNode(ts.EmitHint.Unspecified, tree.statements[0], tree);
          if (!normalized || !sourceNodes.get(entry.file)?.has(normalized)) {
            errors.push({ code: 'changed-dynamic-guard', ...entry, message: 'Reviewed AST input constraint is missing or changed' });
          }
        }
        if (!entry.contextHash || matches.some(match => match.contextHash !== entry.contextHash)) {
          errors.push({ code: 'changed-dynamic-context', ...entry, message: 'Enclosing executable AST changed; re-review the input constraint' });
        }
        if (entry.embedded && !entry.functionGuards?.length) {
          errors.push({ code: 'invalid-review', ...entry, message: 'Embedded dynamic constructor requires a pinned host execution guard' });
        }
        for (const guard of entry.functionGuards || []) {
          if (sourceFunctions.get(entry.file)?.get(guard.name) !== guard.hash) {
            errors.push({ code: 'changed-dynamic-host', ...entry, message: `Host execution guard ${guard.name} changed; re-review timeout and input bounds` });
          }
        }
      }
    }
    for (const [key, matches] of found) {
      if (!seen.has(key)) {
        errors.push({ code: dynamic ? 'unreviewed-dynamic' : 'unreviewed-regex', ...matches[0], message: 'No exact reviewed registry entry' });
      }
    }
  }
  checkReviews(reviewed, groups, regexKey, false);
  checkReviews(dynamicReviewed, dynamicGroups, dynamicKey, true);

  const reviews = new Map(reviewed.map(entry => [regexKey(entry), entry]));
  for (const [key, matches] of groups) {
    const occurrence = matches[0];
    const review = reviews.get(key);
    try {
      const regex = new RegExp(occurrence.pattern, occurrence.flags);
      if (!safeRegex(regex)) {
        const suppression = review && review.suppression;
        if (!suppression || !suppression.reason || !suppression.bound) {
          errors.push({ code: 'unsafe-regex', ...occurrence, message: 'safe-regex2 rejected pattern; refactor or record a specific bounded false-positive justification' });
        }
      } else if (review && review.suppression) {
        errors.push({ code: 'stale-suppression', ...occurrence, message: 'Pattern now passes safe-regex2; remove obsolete suppression' });
      }
    } catch (error) {
      errors.push({ code: 'invalid-regex', ...occurrence, message: error.message });
    }
  }
  return {
    ok: errors.length === 0,
    files: Object.keys(sources).length,
    literals: occurrences.filter(entry => entry.kind === 'literal').length,
    constructors: occurrences.filter(entry => entry.kind === 'constructor').length,
    dynamic: occurrences.filter(entry => entry.kind === 'dynamic').length,
    uniquePatterns: groups.size,
    occurrences,
    errors
  };
}

function main(args = process.argv.slice(2)) {
  if (args.some(arg => arg !== '--discover') || args.length > 1) {
    console.error('Usage: node scripts/audit-regex.js [--discover]');
    return 1;
  }
  const sources = Object.fromEntries(HOT_FILES.map(file => [file, fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8')]));
  const result = auditSources(sources);
  if (args.includes('--discover')) {
    console.log(JSON.stringify({ mode: 'discovery-only-not-approval', ...result }, null, 2));
    return 0;
  }
  for (const error of result.errors) {
    const identity = error.expression || (error.pattern === undefined ? '' : `/${error.pattern}/${error.flags}`);
    console.error(`FAIL ${error.file}${error.line ? `:${error.line}` : ''} [${error.code}] ${identity}: ${error.message}`);
  }
  console.log(`Regex audit: ${result.files} scoped files, ${result.literals} literals, ${result.constructors} constant constructors, ${result.dynamic} dynamic constructors, ${result.uniquePatterns} unique file/pattern/flags identities.`);
  console.log(result.ok ? 'PASS: all scoped regex identities reviewed and safety checks passed.' : `FAIL: ${result.errors.length} audit error(s).`);
  return result.ok ? 0 : 1;
}

if (require.main === module) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.error(`Regex audit failed: ${error.message}`);
    process.exitCode = 1;
  }
}

module.exports = { HOT_FILES, REVIEWED, DYNAMIC_REVIEWED, extractRegexes, auditSources, main };
