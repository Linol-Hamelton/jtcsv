import { describe, expect, test } from '@jest/globals';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.join(__dirname, '..');
const EMBEDS = ['basic.js', 'streaming.js', 'plugins.js', 'workers.js'];

describe('Executable onboarding embeds (requires current dist)', () => {
  test('keeps every embed in the smoke runner with public package entry points', () => {
    const directory = path.join(ROOT, 'docs', 'embeds');
    const files = readdirSync(directory).filter((file) => /\.(?:js|ts)$/.test(file)).sort();
    expect(files).toEqual([...EMBEDS].sort());
    const runner = readFileSync(path.join(ROOT, 'scripts', 'run-examples.js'), 'utf8');
    for (const file of EMBEDS) {
      const source = readFileSync(path.join(directory, file), 'utf8');
      expect(runner).toContain(`'docs/embeds/${file}'`);
      expect(source).not.toMatch(/require\(['"][^'"]*(?:dist\/|\.\.\/)/);
      expect(source).not.toMatch(/pseudo-code|^\s*\/\/\s*import\s/m);
      expect(source).toMatch(/require\(['"]jtcsv(?:\/streams|\/plugins)?['"]\)/);
    }
  });

  test.each(EMBEDS)('%s runs under Node without tsx/Jest source mapping', (file) => {
    // A real process exercises the exports map and compiled dist, not Jest's
    // moduleNameMapper, and fails loudly rather than skipping a missing build.
    const result = spawnSync(process.execPath, [path.join(ROOT, 'docs', 'embeds', file)], {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 30_000
    });
    expect(result.error).toBeUndefined();
    expect(result.signal).toBeNull();
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(result.stdout.trim().split(/\r?\n/).pop()).toBe('ok');
  }, 35_000);

  test('smoke runner executes JS embeds natively while retaining the TS launch contract', () => {
    const result = spawnSync(process.execPath, ['-e', `
      const assert = require('node:assert/strict');
      const childProcess = require('node:child_process');
      const spawn = childProcess.spawnSync;
      const embeds = [];
      childProcess.spawnSync = (command, args, options) => {
        const file = args[args.length - 1];
        if (file.endsWith('.js')) {
          assert.equal(command, process.execPath);
          assert.deepEqual(args, [file]);
          assert.equal(options.shell, false);
          embeds.push(require('node:path').basename(file));
          return spawn(command, args, options);
        }
        assert.equal(args[0], 'tsx');
        assert.equal(args.length, 2);
        // The parent runs the global TS smoke set; execute only our JS scope.
        return { status: 0, stdout: 'ok\\n', stderr: '' };
      };
      process.on('exit', () => {
        assert.deepEqual(embeds, ${JSON.stringify(EMBEDS)});
      });
      require(process.argv[1]);
    `, path.join(ROOT, 'scripts', 'run-examples.js')], {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 30_000
    });
    expect(result.error).toBeUndefined();
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    for (const file of EMBEDS) {
      expect(result.stdout).toContain(`[PASS] docs/embeds/${file}`);
    }
    expect(result.stdout).toContain('Failed: 0');
  }, 35_000);

  test('worker embed actually completes two bundled worker tasks, not threshold fallback', () => {
    const result = spawnSync(process.execPath, ['-e', `
      const assert = require('node:assert/strict');
      const threads = require('node:worker_threads');
      const BaseWorker = threads.Worker;
      let workers = 0;
      let completed = 0;
      threads.Worker = class extends BaseWorker {
        constructor(...args) {
          super(...args);
          workers++;
          this.on('message', (message) => {
            assert.equal(message.ok, true, 'worker must succeed rather than trigger sync fallback');
            completed++;
          });
        }
      };
      process.on('exit', () => {
        assert.equal(workers, 2, 'expected exactly two actual Node workers');
        assert.equal(completed, 2, 'expected both workers to return results');
      });
      require(process.argv[1]);
    `, path.join(ROOT, 'docs', 'embeds', 'workers.js')], {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 30_000
    });
    expect(result.error).toBeUndefined();
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(result.stdout.trim().split(/\r?\n/).pop()).toBe('ok');
  }, 35_000);

  test.each([false, true])('worker embed cleans its unique temporary directory (failure: %s)', (fail) => {
    const result = spawnSync(process.execPath, ['-e', `
      const assert = require('node:assert/strict');
      const fs = require('node:fs');
      const promises = require('node:fs/promises');
      const mkdtemp = promises.mkdtemp;
      let directory;
      promises.mkdtemp = async (...args) => {
        directory = await mkdtemp(...args);
        return directory;
      };
      if (${fail}) {
        require('jtcsv').csvToJsonAsync = async () => { throw new Error('test parse failure'); };
      }
      process.on('exit', () => {
        assert.ok(directory, 'the example must create a unique directory');
        assert.equal(fs.existsSync(directory), false, 'temporary input must be removed');
      });
      require(process.argv[1]);
    `, path.join(ROOT, 'docs', 'embeds', 'workers.js')], {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 30_000
    });
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(fail ? 1 : 0);
    expect(result.stderr).not.toContain('AssertionError');
    if (fail) {
      expect(result.stderr).toContain('test parse failure');
      expect(result.stdout).not.toContain('ok');
    } else {
      expect(result.stderr).toBe('');
      expect(result.stdout.trim().split(/\r?\n/).pop()).toBe('ok');
    }
  }, 35_000);
});
