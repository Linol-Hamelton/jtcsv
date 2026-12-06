import { describe, expect, test } from '@jest/globals';
import { csvToJsonWithEncoding, csvToJsonWithEncodingAsync, convertToUtf8 } from '../src/utils/encoding-support';

describe('encoded CSV contract', () => {
  const csv = 'id,name\r\n1,Москва 🚀';

  test.each(['utf8', 'utf16le', 'utf16be'])('auto-detects %s without mutating input', async (encoding) => {
    const bom = encoding === 'utf8' ? [0xef, 0xbb, 0xbf]
      : encoding === 'utf16be' ? [0xfe, 0xff] : [0xff, 0xfe];
    const data = Buffer.from(csv, encoding === 'utf8' ? 'utf8' : 'utf16le');
    if (encoding === 'utf16be') data.swap16();
    const input = Buffer.concat([Buffer.from(bom), data]);
    const original = Buffer.from(input);
    await expect(csvToJsonWithEncoding(input, { strict: true, parseNumbers: true }))
      .resolves.toEqual([{ id: 1, name: 'Москва 🚀' }]);
    expect(input).toEqual(original);
  });

  test('explicit UTF-16BE alias works without BOM', async () => {
    const input = Buffer.from(csv, 'utf16le').swap16();
    await expect(csvToJsonWithEncodingAsync(input, { encoding: 'UTF-16BE' }))
      .resolves.toEqual([{ id: '1', name: 'Москва 🚀' }]);
  });

  test('fallback encoding is explicit rather than heuristic guessing', async () => {
    await expect(csvToJsonWithEncoding(Buffer.from('name\ncaf\u00e9', 'latin1'), { fallbackEncoding: 'latin1' }))
      .resolves.toEqual([{ name: 'café' }]);
  });

  test.each(['utf16le', 'utf16be'])('rejects truncated %s code units', (encoding) => {
    expect(() => convertToUtf8(Buffer.from([0x61]), encoding)).toThrow(/complete two-byte/);
  });

  test('preserves parser failures and rejects unsupported configuration', async () => {
    await expect(csvToJsonWithEncoding(Buffer.from('id,id\n1,2'), { strict: true }))
      .rejects.toMatchObject({ code: 'PARSING_ERROR' });
    await expect(csvToJsonWithEncoding('id\n1', { encoding: 'made-up' }))
      .rejects.toMatchObject({ code: 'CONFIGURATION_ERROR' });
    await expect(csvToJsonWithEncoding('id\n1', { fastPathMode: 'stream' } as any))
      .rejects.toMatchObject({ code: 'CONFIGURATION_ERROR' });
    await expect(csvToJsonWithEncoding(null as any)).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });
});
