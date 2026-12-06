import { csvToJson, csvToJsonIterator } from '../csv-to-json';
import { parseCsvLine } from '../src/core/csv-tokenizer';

// Freeze the former record concatenation algorithm independently of production.
function historicalRecords(text: string, rfc: boolean): { value: string; line: number }[] {
  const records: { value: string; line: number }[] = [];
  let current = '';
  let quoted = false;
  let line = 1;
  let startLine = 1;
  const finish = () => {
    if (current.trim().length) records.push({ value: current, line: startLine });
    current = '';
  };
  for (let i = 0; i < text.length; i++) {
    const character = text[i];
    if (!rfc && character === '\\' && i + 1 < text.length) {
      current += character + text[++i];
      if (text[i] === '\n' || (text[i] === '\r' && text[i + 1] !== '\n')) line++;
      continue;
    }
    if (character === '"') {
      if (quoted && text[i + 1] === '"') { current += '""'; i++; continue; }
      quoted = !quoted;
      current += character;
      continue;
    }
    if (!quoted && (character === '\n' || character === '\r')) {
      if (character === '\r' && text[i + 1] === '\n') i++;
      finish();
      line++;
      startLine = line;
      continue;
    }
    if (character === '\n' || (character === '\r' && text[i + 1] !== '\n')) line++;
    current += character;
  }
  finish();
  return records;
}

function expectedRows(csv: string, rfc: boolean, trim: boolean) {
  return historicalRecords(csv, rfc).slice(1).map(record => {
    const fields = parseCsvLine(record.value, ',', trim, record.line, { rfc4180Compliant: rfc });
    return { id: fields[0] || null, note: fields[1] || null };
  });
}

describe('record slicing preserves historical record boundaries', () => {
  test.each([true, false])('seeded mixed physical line endings and escaped fields in RFC=%s', rfc => {
    let seed = 0x41801234;
    const random = (bound: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % bound; };
    const endings = ['\n', '\r', '\r\n'];
    const parts = ['abc', 'café', '😀', '"', ',', '\r\n', '\r', '\n', '  ', '\t'];
    for (let sample = 0; sample < 100; sample++) {
      let csv = 'id,note' + endings[random(3)];
      for (let row = 0; row < 8; row++) {
        if (random(3) === 0) csv += ' \t' + endings[random(3)];
        let value = '';
        for (let i = 0; i < 10; i++) value += parts[random(parts.length)];
        const field = '"' + value.split('"').join('""') + '"';
        csv += `id${row},${field}` + (row === 7 && sample % 2 ? '' : endings[random(3)]);
      }
      for (const trim of [false, true]) {
        const options = { delimiter: ',', trim, useFastPath: false, rfc4180Compliant: rfc };
        expect(csvToJson(csv, options)).toEqual(expectedRows(csv, rfc, trim));
        expect(Array.from(csvToJsonIterator(csv, options))).toEqual(expectedRows(csv, rfc, trim));
      }
    }
  });

  test.each([true, false])('physical error locations and context do not change in RFC=%s', rfc => {
    const inputs = [
      'id,note\r\n\r\nfirst,"one\r\ntwo"\rsecond,"open',
      'id,note\nfirst,"one"\n\t\r\nsecond,"tail\\',
      'id,note\nfirst,one\\\r\ncontinued,two\nlast,"open'
    ];
    for (const csv of inputs) {
      let expected: any;
      try { expectedRows(csv, rfc, false); } catch (error) { expected = error; }
      expect(expected).toMatchObject({ code: 'PARSING_ERROR' });
      for (const parse of [csvToJson, (value: string, options: any) => Array.from(csvToJsonIterator(value, options))]) {
        expect(() => parse(csv, { delimiter: ',', trim: false, useFastPath: false, rfc4180Compliant: rfc }))
          .toThrow(expect.objectContaining({ code: expected.code, lineNumber: expected.lineNumber, column: expected.column, context: expected.context }));
      }
    }
  });
});
