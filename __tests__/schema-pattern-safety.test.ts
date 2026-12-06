import { describe, expect, jest, test } from '@jest/globals';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { Script } from 'node:vm';
import { createRequire } from 'node:module';
import * as ts from 'typescript';
import schemaValidator, {
  applySchemaValidation,
  applySchemaValidationAsync,
  checkType,
  createAsyncValidationHook,
  createSchemaValidators,
  createValidationHook,
  validateSchemaRow
} from '../src/utils/schema-validator';
import { ConfigurationError, ValidationError } from '../errors';

const root = path.resolve(__dirname, '..');
const schemaFile = path.join(root, 'src/utils/schema-validator.ts');

// Exercise the private fallback without adding a public API solely for tests.
function loadBasicValidator(): (schema: any) => any {
  const source = `${readFileSync(schemaFile, 'utf8')}\nexports.__basic = createSimpleValidator;`;
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText;
  const module = { exports: {} as any };
  new Script('(function(require, module, exports, RegExp) {\n' + output + '\n})')
    .runInThisContext()(createRequire(schemaFile), module, module.exports, RegExp);
  return module.exports.__basic;
}

const childProgram = `
  const assert = require('node:assert/strict');
  const fs = require('node:fs');
  const ts = require('typescript');
  const { Script } = require('node:vm');
  const { createRequire } = require('node:module');
  const schemaFile = require('node:path').resolve('src/utils/schema-validator.ts');
  const source = fs.readFileSync(schemaFile, 'utf8') + '\\nexports.__basic = createSimpleValidator;';
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText;
  const module = { exports: {} };
  new Script('(function(require, module, exports) {\\n' + output + '\\n})')
    .runInThisContext()(createRequire(schemaFile), module, module.exports);
  const schema = module.exports;
  const { ConfigurationError, ValidationError } = require('./errors.ts');
  const { csvToJson, csvToJsonIterator } = require('./csv-to-json.ts');
  const { createCsvToJsonStream } = require('./stream-csv-to-json.ts');
  const config = JSON.parse(process.env.JTCSV_SCHEMA_ATTACK);
  const value = 'a'.repeat(config.length) + '!';
  const rule = { type: 'string', pattern: config.pattern };
  const definition = { value: rule };
  let recoveries = 0;
  const options = { delimiter: ',', schema: definition, onError: config.onError || 'skip',
    errorHandler: () => { recoveries++; }, hooks: { onError: () => { recoveries++; } } };
  async function attack() {
    switch (config.route) {
      case 'basic': return schema.__basic(definition).validate([{ value }]);
      case 'validator': return schema.createSchemaValidators(definition).value.validate(value);
      case 'nested': return schema.createSchemaValidators({ value: {
        type: 'object', properties: { inner: rule }
      } }).value.validate({ inner: value });
      case 'items': return schema.createSchemaValidators({ value: {
        type: 'array', items: rule
      } }).value.validate([value]);
      case 'hook': return schema.createValidationHook(definition)({ value }, 0, {});
      case 'async-hook': return schema.createAsyncValidationHook(definition)({ value }, 0, {});
      case 'apply': return schema.applySchemaValidation([{ value }], definition);
      case 'async-apply': return schema.applySchemaValidationAsync([{ value }], definition);
      case 'batch': return csvToJson('value\\n' + value, options);
      case 'iterator': return Array.from(csvToJsonIterator('value\\n' + value, options));
      case 'stream': return new Promise((resolve, reject) => {
        const stream = createCsvToJsonStream(options);
        stream.on('data', () => {});
        stream.on('error', reject);
        stream.on('end', resolve);
        stream.end('value\\n' + value);
      });
      default: throw new Error('Unknown attack route');
    }
  }
  (async () => {
    const started = Date.now();
    try {
      await attack();
      throw new Error('Dangerous pattern was not interrupted');
    } catch (error) {
      assert(error instanceof ConfigurationError, String(error));
      assert(!(error instanceof ValidationError));
      assert.equal(error.code, 'CONFIGURATION_ERROR');
      assert.match(error.message, /25ms execution limit/);
      const field = config.route === 'nested' ? 'value.inner' : config.route === 'items' ? 'value[]' : 'value';
      assert.equal(error.context.field, field);
      assert.equal(error.context.path, field);
      assert.equal(error.context.reason, 'SCHEMA_PATTERN_TIMEOUT');
      assert.equal(error.context.timeoutMs, 25);
      assert.equal(error.context.maxPatternLength, 4096);
      assert.equal(error.context.patternLength, config.pattern.length);
      assert.equal(recoveries, 0, 'Fatal regex errors must not reach recovery callbacks');
      process.stdout.write(JSON.stringify({ code: error.code, elapsed: Date.now() - started }));
    }
  })().catch(error => { console.error(error); process.exitCode = 1; });
`;

function expectBoundedFailure(config: {
  route: string; pattern: string; length: number; onError?: string;
}): void {
  // The process deadline, unlike a Jest timeout, can kill a stuck native regex.
  const child = spawnSync(process.execPath, ['-r', 'ts-node/register/transpile-only', '-e', childProgram], {
    cwd: root,
    encoding: 'utf8',
    timeout: 8000,
    windowsHide: true,
    env: { ...process.env, JTCSV_SCHEMA_ATTACK: JSON.stringify(config) }
  });
  expect(child.error).toBeUndefined();
  expect(child.signal).toBeNull();
  expect({ status: child.status, stderr: child.stderr }).toEqual({ status: 0, stderr: '' });
  const result = JSON.parse(child.stdout);
  expect(result.code).toBe('CONFIGURATION_ERROR');
  expect(result.elapsed).toBeLessThan(4000);
}

describe('Bounded schema pattern execution', () => {
  test.each([
    { pattern: '^(a+)+$', length: 30 },
    { pattern: '^(a|aa)+$', length: 40 },
    { pattern: '^a*a*a*a*a*b$', length: 500 },
    { pattern: 'a+a+b', length: 20000 }
  ])('interrupts nested, ambiguous, polynomial and unanchored patterns: $pattern', config => {
    expectBoundedFailure({ route: 'validator', ...config });
  });

  test.each(['basic', 'nested', 'items', 'hook', 'async-hook', 'apply', 'async-apply'])(
    'keeps regex timeouts fatal through %s', route => {
      expectBoundedFailure({ route, pattern: '^(a+)+$', length: 30 });
    }
  );

  test.each(['batch', 'iterator', 'stream'])('cannot skip or warn away timeouts in %s', route => {
    for (const onError of ['skip', 'warn']) {
      expectBoundedFailure({ route, onError, pattern: '^(a+)+$', length: 30 });
    }
  }, 20000);

  test('compiles once per validator and keeps test execution inside the timed VM', () => {
    const run = jest.spyOn(Script.prototype, 'runInContext');
    try {
      const validator = createSchemaValidators({ value: { pattern: '^a+$' } }).value;
      const context = run.mock.calls[0][0];
      expect(run).toHaveBeenCalledTimes(1);
      expect(validator.validate('aaa')).toBe(true);
      expect(validator.validate('bbb')).toBe(false);
      expect(run).toHaveBeenCalledTimes(3);
      for (const [actualContext, options] of run.mock.calls) {
        expect(actualContext).toBe(context);
        expect(options).toEqual({ timeout: 25 });
      }
    } finally {
      run.mockRestore();
    }
  });

  test.each(['g', 'y', 'gy'])('resets lastIndex on every %s pattern invocation', flags => {
    const pattern = new RegExp('^a+$', flags);
    pattern.lastIndex = 99;
    const validate = createSchemaValidators({ value: { pattern } }).value.validate;
    for (let i = 0; i < 3; i++) {
      expect(validate('aaa')).toBe(true);
      expect(validate('bbb')).toBe(false);
    }
    // The caller-owned RegExp is not executed or mutated.
    expect(pattern.lastIndex).toBe(99);
  });

  test('reconstructs RegExp from text rather than executing caller callbacks', () => {
    const pattern = /^a$/;
    pattern.test = jest.fn(() => { throw new Error('User test callback'); });
    const validator = createSchemaValidators({ value: { pattern } }).value;
    expect(validator.validate('a')).toBe(true);
    expect(pattern.test).not.toHaveBeenCalled();
  });

  test('treats regex and input strings containing JavaScript as data', () => {
    const payload = "'; globalThis.__schemaInjected = true; //";
    const validator = createSchemaValidators({ value: { pattern: payload } }).value;
    expect(validator.validate(payload)).toBe(true);
    expect((globalThis as any).__schemaInjected).toBeUndefined();
  });

  test.each([undefined, null, false, 1, {}, []])('rejects invalid pattern values except undefined: %j', pattern => {
    if (pattern === undefined) {
      expect(createSchemaValidators({ value: { pattern } }).value.validate('a')).toBe(true);
    } else {
      expect(() => createSchemaValidators({ value: { pattern } })).toThrow(ConfigurationError);
    }
  });

  test('validates empty and malformed patterns before processing rows', async () => {
    expect(createSchemaValidators({ value: { pattern: '' } }).value.validate('anything')).toBe(true);
    expect(() => applySchemaValidation([], { value: { pattern: '[' } })).toThrow(ConfigurationError);
    await expect(applySchemaValidationAsync([], { value: { pattern: '[' } })).rejects.toBeInstanceOf(ConfigurationError);
  });

  test('enforces the exact 4096-code-unit source limit, including nested definitions', async () => {
    const accepted = 'a'.repeat(4096);
    const rejected = 'a'.repeat(4097);
    expect(createSchemaValidators({ value: { pattern: accepted } }).value.validate(accepted)).toBe(true);
    expect(() => createSchemaValidators({ value: { pattern: rejected } })).toThrow(/4096 code units/);
    expect(() => createSchemaValidators({ value: { pattern: new RegExp(rejected) } })).toThrow(ConfigurationError);
    expect(() => createSchemaValidators({ value: {
      type: 'object', properties: { nested: { pattern: rejected } }
    } })).toThrow(ConfigurationError);
    expect(() => createSchemaValidators({ value: { type: 'array', items: { pattern: rejected } } })).toThrow(ConfigurationError);
    expect(() => applySchemaValidation([], { value: { pattern: rejected } })).toThrow(ConfigurationError);
    await expect(applySchemaValidationAsync([], { value: { pattern: rejected } })).rejects.toBeInstanceOf(ConfigurationError);
    // Astral characters count as two UTF-16 code units, not one character.
    expect(() => createSchemaValidators({ value: { pattern: '\u{1f600}'.repeat(2049) } })).toThrow(ConfigurationError);
  });

  test.each([
    { path: 'value', schema: { value: { pattern: 'a'.repeat(4097) } } },
    { path: 'value.inner', schema: { value: { type: 'object', properties: { inner: { pattern: 'a'.repeat(4097) } } } } },
    { path: 'value[]', schema: { value: { type: 'array', items: { pattern: 'a'.repeat(4097) } } } },
    { path: 'value[].inner', schema: { value: { type: 'array', items: {
      type: 'object', properties: { inner: { pattern: 'a'.repeat(4097) } }
    } } } }
  ])('reports oversized pattern metadata for $path before any row processing', async ({ path, schema }) => {
    const expected = expect.objectContaining({
      code: 'CONFIGURATION_ERROR',
      context: {
        field: path, path, reason: 'SCHEMA_PATTERN_TOO_LONG',
        patternLength: 4097, maxPatternLength: 4096, timeoutMs: 25
      }
    });
    expect(() => createSchemaValidators(schema)).toThrow(expected);
    expect(() => createValidationHook(schema)).toThrow(expected);
    expect(() => createAsyncValidationHook(schema)).toThrow(expected);
    expect(() => applySchemaValidation([], schema)).toThrow(expected);
    await expect(applySchemaValidationAsync([], schema)).rejects.toEqual(expected);
  });

  test('guards the basic validator and rejects invalid definitions before empty datasets', () => {
    const basic = loadBasicValidator();
    expect(() => basic({ value: { pattern: '[' } })).toThrow(ConfigurationError);
    expect(() => basic({ value: { pattern: 'a'.repeat(4097) } })).toThrow(ConfigurationError);
    const validator = basic({ value: { pattern: /^a$/gy } });
    expect(validator.validate([{ value: 'a' }, { value: 'a' }]).valid).toBe(true);
    expect(validator.validate([{ value: 'b' }]).errors).toMatchObject([{ type: 'PATTERN', pattern: '/^a$/gy' }]);
  });

  test('ordinary pattern mismatches remain recoverable validation failures', async () => {
    const schema = { value: { pattern: '^a+$' } };
    expect(() => createValidationHook(schema)({ value: 'bad' }, 0, {})).toThrow(ValidationError);
    await expect(createAsyncValidationHook(schema)({ value: 'bad' }, 0, {})).rejects.toBeInstanceOf(ValidationError);
    expect(applySchemaValidation([{ value: 'bad' }, { value: 'aaa' }], schema)).toMatchObject({
      valid: false, data: [{ value: 'aaa' }], errors: [{ row: 1 }], summary: { errorCount: 1 }
    });
  });

  test('schema email validation keeps strict whitespace rejection with the linear helper', () => {
    const validator = createSchemaValidators({ value: { type: 'string', format: 'email' } }).value;
    expect(validator.validate('USER@example.com')).toBe(true);
    for (const value of [' user@example.com', 'user@example.com ', 'u ser@example.com', 'u@exa\nmple.com']) {
      expect(validator.validate(value)).toBe(false);
    }
    expect(validator.validate('u@' + '.'.repeat(200000))).toBe(true);
    expect(validator.validate('u@' + 'a'.repeat(200000))).toBe(false);
  });
});

describe('Schema sequential async fallback and exports', () => {
  test.each([1000, 1001])('matches sync results, formatting, order and errors for %i rows', async count => {
    const schema = { id: { type: 'integer', minimum: 0 }, email: { type: 'string', format: 'email' } };
    const rows = Array.from({ length: count }, (_, id) => ({
      id: id === 1 || id === count - 1 ? -id : id,
      email: `USER${id}@EXAMPLE.COM`
    }));
    const expected = applySchemaValidation(rows.map(row => ({ ...row })), schema);
    const actual = await applySchemaValidationAsync(rows.map(row => ({ ...row })), schema);
    expect(actual).toStrictEqual(expected);
    expect(actual.errors.map(error => error.row)).toEqual([2, count]);
    expect(actual.data.map(row => row.id)).toEqual(rows.filter(row => row.id >= 0).map(row => row.id));
    expect(actual.data[0].email).toBe('user0@example.com');
  });

  test('exports checkType as the same named and default function', () => {
    expect(schemaValidator.checkType).toBe(checkType);
    expect(checkType('text', 'string')).toBe(true);
    expect(checkType(1, 'integer')).toBe(true);
    expect(checkType(1.5, 'integer')).toBe(false);
    expect(checkType('1', 'number')).toBe(false);
    expect(checkType({}, 'object')).toBe(true);
    expect(checkType([], 'object')).toBe(false);
  });
});

describe('Schema row validation fails closed', () => {
  const schema = { id: { type: 'integer', required: true } };

  test.each([null, undefined, 'text', 1, false, [], [{ id: 1 }]])(
    'reports invalid row shape %j as ValidationError rather than validated data', async row => {
      expect(() => validateSchemaRow(row as any, {}, 7, 'invalid row', []))
        .toThrow(expect.objectContaining({
          code: 'VALIDATION_ERROR', context: { value: row, lineNumber: 7, column: null, row: 'invalid row' }
        }));
      const hook = createValidationHook(schema);
      expect(() => hook(row, 0, {})).toThrow(ValidationError);
      expect(() => hook(row, 0, {})).toThrow(/Row 1:.*non-null object/);
      await expect(createAsyncValidationHook(schema)(row, 0, {})).rejects.toBeInstanceOf(ValidationError);
      const result = applySchemaValidation([row, { id: 1 }], schema);
      expect(result).toMatchObject({
        valid: false, data: [{ id: 1 }], errors: [{ row: 1, data: row }],
        summary: { totalRows: 2, validRows: 1, errorCount: 1, errorRate: 50 }
      });
      await expect(applySchemaValidationAsync([row, { id: 1 }], schema)).resolves.toStrictEqual(result);
    }
  );

  test('rejects invalid rows even when the schema has no required fields', () => {
    expect(applySchemaValidation([null, undefined, [], 0], {})).toMatchObject({
      valid: false, data: [], summary: { totalRows: 4, validRows: 0, errorCount: 4, errorRate: 100 }
    });
  });

  test.each([null, undefined, [], 'invalid', 0, false])(
    'keeps invalid final row %j out of validated data at 1001 rows', async invalidRow => {
      const rows = [...Array.from({ length: 1000 }, (_, id) => ({ id })), invalidRow];
      const expected = applySchemaValidation(rows, schema);
      expect(expected).toMatchObject({
        valid: false, errors: [{ row: 1001, data: invalidRow }],
        summary: { totalRows: 1001, validRows: 1000, errorCount: 1 }
      });
      expect(expected.data).toStrictEqual(rows.slice(0, 1000));
      await expect(applySchemaValidationAsync(rows, schema)).resolves.toStrictEqual(expected);
    }
  );

  test('preserves ordinary object records including null-prototype objects', () => {
    const row = Object.assign(Object.create(null), { id: 1 });
    expect(applySchemaValidation([row], schema)).toMatchObject({
      valid: true, data: [row], errors: [], summary: { validRows: 1 }
    });
  });

  test.each([new Error('getter failed'), new ConfigurationError('getter configuration failed')])(
    'propagates unexpected property getter failures unchanged: %s', async error => {
      const row = Object.defineProperty({}, 'id', { enumerable: true, get() { throw error; } });
      expect(() => createValidationHook(schema)(row, 0, {})).toThrow(error);
      await expect(createAsyncValidationHook(schema)(row, 0, {})).rejects.toBe(error);
      expect(() => applySchemaValidation([{ id: 0 }, row, { id: 1 }], schema)).toThrow(error);
      await expect(applySchemaValidationAsync([row], schema)).rejects.toBe(error);
    }
  );

  test('propagates unexpected formatter exceptions without returning the row as valid', async () => {
    const error = new Error('formatter failed');
    const row = { date: new Date('2025-01-01T00:00:00Z') };
    row.date.toISOString = () => { throw error; };
    const dateSchema = { date: { type: 'string', format: 'date-time' } };
    expect(() => createValidationHook(dateSchema)(row, 0, {})).toThrow(error);
    await expect(createAsyncValidationHook(dateSchema)(row, 0, {})).rejects.toBe(error);
    expect(() => applySchemaValidation([row], dateSchema)).toThrow(error);
    await expect(applySchemaValidationAsync([row], dateSchema)).rejects.toBe(error);
  });

  test.each(['getter', 'formatter'])('propagates a real %s failure at row 1001 unchanged', async failure => {
    const error = new Error(`${failure} failed at row 1001`);
    const definition = failure === 'getter' ? schema : { date: { type: 'string', format: 'date-time' } };
    const validRow = failure === 'getter' ? { id: 1 } : { date: '2025-01-01T00:00:00Z' };
    let invalidRow: any;
    if (failure === 'getter') {
      invalidRow = Object.defineProperty({}, 'id', { enumerable: true, get() { throw error; } });
    } else {
      invalidRow = { date: new Date('2025-01-01T00:00:00Z') };
      invalidRow.date.toISOString = () => { throw error; };
    }
    const rows = [...Array.from({ length: 1000 }, () => ({ ...validRow })), invalidRow];
    expect(() => applySchemaValidation(rows, definition)).toThrow(error);
    await expect(applySchemaValidationAsync(rows, definition)).rejects.toBe(error);
  });

  test('propagates failures while writing formatted fields', async () => {
    const row = Object.defineProperty({}, 'email', {
      value: 'USER@EXAMPLE.COM', enumerable: true, configurable: false, writable: false
    });
    const emailSchema = { email: { type: 'string', format: 'email' } };
    expect(() => applySchemaValidation([row], emailSchema)).toThrow(TypeError);
    await expect(createAsyncValidationHook(emailSchema)(row, 0, {})).rejects.toBeInstanceOf(TypeError);
    await expect(applySchemaValidationAsync([row], emailSchema)).rejects.toBeInstanceOf(TypeError);
  });

  test('propagates unexpected custom validator and formatter exceptions', () => {
    const error = new Error('custom validator failed');
    const formatterError = new Error('custom formatter failed');
    expect(() => validateSchemaRow({ id: 1 }, { id: { validate() { throw error; } } }, 1, '', ['id']))
      .toThrow(error);
    expect(() => validateSchemaRow({ id: 1 }, {
      id: { validate: () => true, format() { throw formatterError; } }
    }, 1, '', ['id'])).toThrow(formatterError);
  });
});
