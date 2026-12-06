# Schema Validator Format

JTCSV supports a lightweight schema format for validating and normalizing rows.
You can pass it via the `schema` option or `--schema` in the CLI.

Direct entry point:
```js
const schema = require('jtcsv/schema');
```

## Supported Inputs

- Inline JSON string (CLI): `--schema '{"properties": {"id": {"type": "integer"}}}'`
- JSON file path (CLI): `--schema ./schema.json`
- Object (API): `{ properties: { id: { type: 'integer' } } }`

## Two Accepted Shapes

### 1) JSON Schema-like

```json
{
  "properties": {
    "id": { "type": "integer" },
    "email": { "type": "string", "format": "email" },
    "age": { "type": "number", "minimum": 0 }
  },
  "required": ["id", "email"]
}
```

### 2) Simple Map (field -> rule)

```json
{
  "id": { "type": "integer", "required": true },
  "email": { "type": "string", "format": "email" },
  "tags": { "type": "array", "items": { "type": "string" } }
}
```

## Supported Rule Fields

- `type`: `string | number | integer | boolean | array | object`
- `required`: boolean (or use top-level `required` array)
- `minLength`, `maxLength` (strings)
- `pattern` (regex string)
- `enum` (allowed values array)
- `minimum`, `maximum`, `exclusiveMinimum`, `exclusiveMaximum`, `multipleOf` (numbers)
- `minItems`, `maxItems`, `uniqueItems` (arrays)
- `items` (schema for array items)
- `properties` (schema for nested objects)
- `format`: `date-time`, `email`, `uri`

## Usage Examples

### Node.js (csvToJson)

Node batch, iterator and Transform parsing validate normalized values using
effective headers (after `renameMap`), then apply schema formatting, then user
row transforms. `schema` disables fast paths that cannot preserve this order.
Browser parsing rejects `schema` explicitly; apply your application validator
there instead of assuming Node-only functionality is available.

```js
const { csvToJson } = require('jtcsv');

const schema = {
  properties: {
    id: { type: 'integer' },
    email: { type: 'string', format: 'email' }
  },
  required: ['id']
};

const rows = csvToJson(csvText, { schema, parseNumbers: true });
```

### Streaming (createCsvToJsonStream)

```js
const { createCsvToJsonStream } = require('jtcsv');

const stream = createCsvToJsonStream({ schema, parseNumbers: true });
readable.pipe(stream).on('data', (row) => {
  // row is validated and formatted
});
```

### CLI

```bash
jtcsv csv-to-json input.csv output.json --schema ./schema.json --parse-numbers
```

## Behavior Notes

- Validation errors are thrown as `ValidationError`.
- Required fields are checked even when the column is absent. `false` and `0`
  are values, not missing fields. Number/boolean coercion is opt-in before validation.
- Node row errors follow `onError: 'throw' | 'skip' | 'warn'`; configuration,
  duplicate-header and safety-limit errors must not be hidden by recovery.
- `schema` and heuristic `repairRowShifts` cannot be combined.
- Caller patterns are limited to 4,096 UTF-16 code units. Compilation and each
  match run in a private Node VM context with a 25 ms execution deadline. A
  timeout throws fatal `ConfigurationError` with `context.reason:
  'SCHEMA_PATTERN_TIMEOUT'`, field/path and budget metadata; it is not a bad-row
  error that `skip`/`warn` can suppress. Oversized patterns report
  `SCHEMA_PATTERN_TOO_LONG` before parsing rows.
- The VM is an interruptible regex execution boundary, not a sandbox for user
  code. No user JavaScript is interpolated into its constant script. Contexts
  are reused, but the per-match guard has overhead; high-volume imports should
  prefer simple type/range constraints when a pattern is unnecessary.
- `applySchemaValidation` collects validation failures only; unexpected getters,
  formatters and write errors propagate. Its async helper currently runs the
  same sequential logic and does not advertise worker parallelism or event-loop
  offloading. Inputs of 1,000 and 1,001 rows have identical semantics.
- `format` can normalize values (for example, `email` lowercases and trims).
- The schema validator is a pragmatic subset of JSON Schema and is not a full JSON Schema engine.

## Built-in Validators

JTCSV also exports simple validators you can reuse directly:

```js
const { isEmail, isUrl, isDate } = require('jtcsv');

isEmail('user@example.com'); // true
isUrl('https://example.com'); // true
isDate('2024-12-31'); // true
```
