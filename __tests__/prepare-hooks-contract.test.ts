import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const { shouldPrepare } = require('../scripts/prepare-hooks');

describe('packaging must not install Git hooks', () => {
  test.each([
    { npm_config_ignore_scripts: 'true' }, { HUSKY: '0' }, { CI: 'true' }, { NODE_ENV: 'production' }
  ])('does not prepare when scripts are disabled: %j', env => {
    expect(shouldPrepare(env)).toBe(false);
  });

  test('keeps developer-install hooks opt-in through the ordinary lifecycle', () => {
    expect(shouldPrepare({})).toBe(true);
  });

  test('disabled prepare exits before importing husky or looking for Git', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'jtcsv-prepare-'));
    try {
      const script = path.join(directory, 'prepare-hooks.js');
      fs.copyFileSync(path.resolve(__dirname, '../scripts/prepare-hooks.js'), script);
      const output = execFileSync(process.execPath, [script], {
        cwd: directory, encoding: 'utf8', env: { ...process.env, npm_config_ignore_scripts: 'true' }, timeout: 10000
      });
      expect(output).toBe('');
      expect(fs.readdirSync(directory)).toEqual(['prepare-hooks.js']);
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  });
});
