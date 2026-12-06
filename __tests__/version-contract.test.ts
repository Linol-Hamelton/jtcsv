import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
const { syncVersions } = require('../scripts/sync-cli-version');

describe('published version contract', () => {
  let directory: string;
  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'jtcsv-version-'));
    fs.mkdirSync(path.join(directory, 'bin'));
    fs.mkdirSync(path.join(directory, 'src/browser'), { recursive: true });
    fs.writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ version: '5.1.0' }));
    fs.writeFileSync(path.join(directory, 'bin/jtcsv.ts'), "const VERSION = '5.0.0';\n");
    for (const file of ['index.ts', 'core.ts']) fs.writeFileSync(path.join(directory, 'src/browser', file), "version: '5.0.0'\n");
    jest.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => { jest.restoreAllMocks(); fs.rmSync(directory, { recursive: true, force: true }); });

  test('publish check rejects stale versions without modifying source', () => {
    const file = path.join(directory, 'bin/jtcsv.ts');
    const before = fs.readFileSync(file, 'utf8');
    expect(() => syncVersions(directory, true)).toThrow(/expected 5.1.0/);
    expect(fs.readFileSync(file, 'utf8')).toBe(before);
  });

  test('build synchronizes CLI and both browser version constants', () => {
    syncVersions(directory);
    expect(() => syncVersions(directory, true)).not.toThrow();
    for (const file of ['bin/jtcsv.ts', 'src/browser/index.ts', 'src/browser/core.ts']) {
      expect(fs.readFileSync(path.join(directory, file), 'utf8')).toContain("'5.1.0'");
    }
  });

  test('missing markers fail instead of silently publishing stale versions', () => {
    fs.writeFileSync(path.join(directory, 'bin/jtcsv.ts'), 'export const other = 1;');
    expect(() => syncVersions(directory)).toThrow(/no .*const VERSION/);
  });
});
