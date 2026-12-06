import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
const { verify } = require('../scripts/verify-excel-backport');

describe('Excel security backport provenance', () => {
  const original = path.resolve(__dirname, '../packages/jtcsv-exceljs');
  let temporary: string;
  beforeEach(() => {
    temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'jtcsv-excel-provenance-'));
    for (const file of ['lib', 'security', 'excel.js', 'index.d.ts', 'LICENSE', 'upstream.json', 'backport.json', 'package.json']) {
      fs.cpSync(path.join(original, file), path.join(temporary, file), { recursive: true });
    }
  });
  afterEach(() => { fs.rmSync(temporary, { recursive: true, force: true }); });

  test('verified upstream source and explicitly reviewed patchset match', () => {
    expect(() => verify(temporary)).not.toThrow();
  });

  test.each(['lib/doc/workbook.js', 'lib/stream/xlsx/workbook-writer.js', 'security/zip-archive.js'])(
    'rejects unreviewed changes to %s', file => {
      fs.appendFileSync(path.join(temporary, file), '\n');
      expect(() => verify(temporary)).toThrow(/Unreviewed upstream change|Backport source\/dependencies changed/);
    });

  test('rejects copied stale compiled bundles', () => {
    fs.mkdirSync(path.join(temporary, 'dist'));
    expect(() => verify(temporary)).toThrow(/Never ship stale upstream compiled bundles/);
  });

  test('upstream inventory itself cannot silently authorize source changes', () => {
    const inventory = path.join(temporary, 'upstream.json');
    const content = JSON.parse(fs.readFileSync(inventory, 'utf8'));
    content.files['lib/doc/workbook.js'] = 'edited';
    fs.writeFileSync(inventory, JSON.stringify(content));
    expect(() => verify(temporary)).toThrow(/Upstream source inventory changed/);
  });

  test('rejects added upstream source and undeclared ZIP replacements', () => {
    fs.writeFileSync(path.join(temporary, 'lib/extra.js'), '');
    expect(() => verify(temporary)).toThrow(/Added\/removed upstream source/);
    fs.unlinkSync(path.join(temporary, 'lib/extra.js'));
    const manifest = JSON.parse(fs.readFileSync(path.join(temporary, 'package.json'), 'utf8'));
    manifest.dependencies.archiver = '^5.0.0';
    fs.writeFileSync(path.join(temporary, 'package.json'), JSON.stringify(manifest));
    expect(() => verify(temporary)).toThrow(/Forbidden backport dependency/);
  });
});
