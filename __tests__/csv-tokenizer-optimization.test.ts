import { describe, expect, test } from '@jest/globals';
import { ParsingError } from '../errors';
import { parseCsvLine } from '../src/core/csv-tokenizer';

type Tokenizer = (
  line: string,
  delimiter: string,
  trim: boolean,
  lineNumber?: number,
  dialect?: { rfc4180Compliant?: boolean }
) => string[];

// Historical oracle: the 117-line tokenizer before the P2 optimization.
// Keep its character-by-character algorithm independent of production helpers.
const historicalParseCsvLine: Tokenizer = (line, delimiter, trim, lineNumber, dialect) => {
  const backslashEscapes = dialect?.rfc4180Compliant === false;
  const result: string[] = [];
  let currentField = '';
  let inQuotes = false;
  let escapeNext = false;

  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (backslashEscapes) {
      if (escapeNext) {
        currentField += char;
        escapeNext = false;
        continue;
      }
      if (char === '\\') {
        escapeNext = true;
        continue;
      }
    }

    if (!inQuotes && char === delimiter) {
      result.push(trim ? currentField.trim() : currentField);
      currentField = '';
    } else if (!inQuotes && char === '"') {
      inQuotes = true;
    } else if (inQuotes && char === '"' && line[i + 1] === '"') {
      currentField += char;
      i++;
    } else if (inQuotes && char === '"') {
      inQuotes = false;
    } else {
      currentField += char;
    }
  }

  if (escapeNext) {
    currentField += '\\';
  }
  result.push(trim ? currentField.trim() : currentField);
  if (inQuotes) {
    throw ParsingError.unclosedQuotes(lineNumber ?? null, null, line.substring(0, 100));
  }
  return result;
};

function outcome(tokenizer: Tokenizer, ...args: Parameters<Tokenizer>) {
  try {
    return { fields: tokenizer(...args) };
  } catch (error) {
    if (!(error instanceof ParsingError)) {
      throw error;
    }
    return {
      error: {
        name: error.name,
        message: error.message,
        code: error.code,
        lineNumber: error.lineNumber,
        column: error.column,
        context: error.context,
        originalMessage: error.originalMessage,
        expected: error.expected,
        actual: error.actual,
        value: error.value,
        hint: error.hint,
        docs: error.docs,
        originalError: error.originalError
      }
    };
  }
}

describe('CSV tokenizer historical behavior during optimization', () => {
  test('matches the historical oracle for 4000 seeded dialect cases', () => {
    let seed = 0x5eed4180;
    const random = (bound: number): number => {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      return (seed >>> 0) % bound;
    };
    const alphabet = [
      'a', 'b', '0', '"', "'", '\\', ',', ';', '\t', '|', '\r', '\n',
      ' ', '\v', '\f', '\u00a0', '\u1680', '\u2003', '\u2028', '\u2029',
      '\ufeff', '\u200b', '\u00e9', '\uD83D\uDE80'
    ];
    const delimiters = [',', ';', '\t', '|', '"', '\\', 'a', "'"];

    for (let index = 0; index < 2000; index++) {
      const delimiter = delimiters[index % delimiters.length];
      const trim = Math.floor(index / delimiters.length) % 2 === 0;
      const lineNumber = index % 3 === 0 ? undefined : index % 3 === 1 ? 0 : index + 1;
      let line = '';
      const length = random(128);
      for (let char = 0; char < length; char++) {
        line += alphabet[random(alphabet.length)];
      }
      if (index % 4 === 0) {
        line = `"${line.split('"').join('""')}"${delimiter}"tail"${delimiter}`;
      }

      for (const rfc4180Compliant of [true, false]) {
        const args: Parameters<Tokenizer> = [line, delimiter, trim, lineNumber, { rfc4180Compliant }];
        const input = { index, line, delimiter, trim, lineNumber, rfc4180Compliant };
        expect({ input, outcome: outcome(parseCsvLine, ...args) }).toStrictEqual({
          input,
          outcome: outcome(historicalParseCsvLine, ...args)
        });
      }
    }
  });

  test.each<[string, string[]]>([
    ['', ['']],
    [',,', ['', '', '']],
    [',a,', ['', 'a', '']],
    ['"a","b",""', ['a', 'b', '']],
    ['"""","value"""', ['"', 'value"']],
    ['""""""', ['""']],
    ['"""q""\r\n""w"""', ['"q"\r\n"w"']],
    ['before"middle,part"after,tail', ['beforemiddle,partafter', 'tail']],
    ['"first"tail"second",x', ['firsttailsecond', 'x']],
    ['a""b,c', ['ab', 'c']],
    ['a""""b,c', ['a"b', 'c']],
    ["O'Brien,'quoted',tail", ["O'Brien", "'quoted'", 'tail']],
    ["pre'\"mid'\"post,next", ["pre'mid'post", 'next']]
  ])('preserves permissive quote handling for %j', (line, expected) => {
    for (const rfc4180Compliant of [true, false]) {
      expect(parseCsvLine(line, ',', false, 1, { rfc4180Compliant })).toStrictEqual(expected);
    }
  });

  test.each([1, 3, 5, 7, 9])('rejects a run of %i quotes rather than closing an escaped pair', count => {
    for (const rfc4180Compliant of [true, false]) {
      for (const line of ['"'.repeat(count), `prefix,"tail${'"'.repeat(count + 1)}`]) {
        expect(outcome(parseCsvLine, line, ',', false, 17, { rfc4180Compliant })).toStrictEqual(
          outcome(historicalParseCsvLine, line, ',', false, 17, { rfc4180Compliant })
        );
        expect(() => parseCsvLine(line, ',', false, 17, { rfc4180Compliant })).toThrow(ParsingError);
      }
    }
  });

  test.each<[string, string[], string[]]>([
    ['a\\,b,c', ['a\\', 'b', 'c'], ['a,b', 'c']],
    ['a\\\\b,c', ['a\\\\b', 'c'], ['a\\b', 'c']],
    ['path\\', ['path\\'], ['path\\']],
    ['a,\\', ['a', '\\'], ['a', '\\']],
    ['"path\\"', ['path\\'], []],
    ['"a\\"b",tail', [], ['a"b', 'tail']],
    ['\\",x', [], ['"', 'x']],
    ['a\\\r\nb,c', ['a\\\r\nb', 'c'], ['a\r\nb', 'c']]
  ])('preserves RFC and legacy backslash semantics for %j', (line, rfcFields, legacyFields) => {
    for (const [rfc4180Compliant, fields] of [[true, rfcFields], [false, legacyFields]] as const) {
      if (fields.length === 0) {
        expect(() => parseCsvLine(line, ',', false, 4, { rfc4180Compliant })).toThrow(ParsingError);
      } else {
        expect(parseCsvLine(line, ',', false, 4, { rfc4180Compliant })).toStrictEqual(fields);
      }
      expect(outcome(parseCsvLine, line, ',', false, 4, { rfc4180Compliant })).toStrictEqual(
        outcome(historicalParseCsvLine, line, ',', false, 4, { rfc4180Compliant })
      );
    }
  });

  test.each<[string, string, string[], string[]]>([
    ['"', 'a"b""c"', ['a', 'b', '', 'c', ''], ['a', 'b', '', 'c', '']],
    ['"', '\\"a"', ['\\', 'a', ''], ['"a', '']],
    ['\\', 'a\\b\\\\c\\', ['a', 'b', '', 'c', ''], ['ab\\c\\']],
    ['a', 'a"ba"caa', ['', 'bac', '', ''], ['', 'bac', '', '']],
    ["'", "'a'b''", ['', 'a', 'b', '', ''], ['', 'a', 'b', '', '']]
  ])('preserves delimiter precedence with delimiter %j', (delimiter, line, rfcFields, legacyFields) => {
    expect(parseCsvLine(line, delimiter, false, 1, { rfc4180Compliant: true })).toStrictEqual(rfcFields);
    expect(parseCsvLine(line, delimiter, false, 1, { rfc4180Compliant: false })).toStrictEqual(legacyFields);
  });

  test.each([' ', '\u00a0', '\0', '\r', '\n'])('accepts other single-character delimiters %j', delimiter => {
    const line = `${delimiter}"a${delimiter}b"${delimiter}${delimiter}tail${delimiter}`;
    for (const rfc4180Compliant of [true, false]) {
      expect(parseCsvLine(line, delimiter, false, 1, { rfc4180Compliant })).toStrictEqual([
        '', `a${delimiter}b`, '', 'tail', ''
      ]);
    }
  });

  test('uses the complete JavaScript Unicode trim set only when requested', () => {
    const whitespace = ' \t\v\f\r\n\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006'
      + '\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff';
    const retained = '\u0085\u180e\u200b';
    const line = `${whitespace}"${whitespace}value${whitespace}"${whitespace},${whitespace}, ${retained} `;
    for (const rfc4180Compliant of [true, false]) {
      expect(parseCsvLine(line, ',', true, 1, { rfc4180Compliant })).toStrictEqual(['value', '', retained]);
      expect(parseCsvLine(line, ',', false, 1, { rfc4180Compliant })).toStrictEqual([
        `${whitespace}${whitespace}value${whitespace}${whitespace}`, whitespace, ` ${retained} `
      ]);
    }
  });

  test('preserves CR, LF and CRLF inside a complete record without normalizing them', () => {
    const line = '"a\r\nb\rc\nd",e\r\nf\rg\nh,"""\r\n"""';
    for (const rfc4180Compliant of [true, false]) {
      expect(parseCsvLine(line, ',', false, 1, { rfc4180Compliant })).toStrictEqual([
        'a\r\nb\rc\nd', 'e\r\nf\rg\nh', '"\r\n"'
      ]);
    }
  });

  test('omitted and empty dialects retain RFC backslashes', () => {
    const line = 'C:\\Users\\name,"quoted\\value",tail\\';
    const expected = ['C:\\Users\\name', 'quoted\\value', 'tail\\'];
    expect(parseCsvLine(line, ',', false)).toStrictEqual(expected);
    expect(parseCsvLine(line, ',', false, undefined, {})).toStrictEqual(expected);
    expect(parseCsvLine(line, ',', false, undefined, { rfc4180Compliant: undefined })).toStrictEqual(expected);
  });

  test('unclosed quote metadata uses the original first 100 UTF-16 code units', () => {
    const line = `\\\u00a0${'x'.repeat(97)}\uD83D\uDE80,"unterminated\\`;
    for (const lineNumber of [undefined, 0, 42]) {
      for (const trim of [true, false]) {
        for (const rfc4180Compliant of [true, false]) {
          const args: Parameters<Tokenizer> = [line, ',', trim, lineNumber, { rfc4180Compliant }];
          const actual = outcome(parseCsvLine, ...args);
          expect(actual).toStrictEqual(outcome(historicalParseCsvLine, ...args));
          expect(actual).toMatchObject({
            error: {
              name: 'ParsingError',
              code: 'PARSING_ERROR',
              lineNumber: lineNumber ?? null,
              column: null,
              context: `Content: "${line.substring(0, 100)}"`,
              originalMessage: 'Unclosed quotes in CSV',
              expected: null,
              actual: null,
              value: null
            }
          });
        }
      }
    }
  });

  test('retains a 512 KiB quoted field and resets runs between following fields with trim false', () => {
    const text = 'x'.repeat(512 * 1024);
    const value = ` \u00a0${text.slice(0, 4095)}"${text.slice(4095)}\r\n\uD83D\uDE80  `;
    const line = `"${value.split('"').join('""')}",tail,,"end"""`;
    const expected = [value, 'tail', '', 'end"'];
    for (const rfc4180Compliant of [true, false]) {
      expect(historicalParseCsvLine(line, ',', false, 1, { rfc4180Compliant })).toStrictEqual(expected);
      expect(parseCsvLine(line, ',', false, 1, { rfc4180Compliant })).toStrictEqual(expected);
    }
  });
});
