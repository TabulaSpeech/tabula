// Tests for the test temp-folder helper (test-temp.mjs). Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const HELPER = fileURLToPath(new URL('./test-temp.mjs', import.meta.url));
const inChild = (body) => execFileSync(process.execPath, ['--input-type=module', '-e',
  `import { tempDir } from ${JSON.stringify(HELPER)}; import { existsSync, writeFileSync } from 'node:fs'; ${body}`], { encoding: 'utf8' }).trim();

// Why: the tests run many times a day; if a test's temp folder stays after the run, the leftovers fill the disk until the Mac cannot work.
test('a temp folder with files in it is gone after the test process exits', () => {
  const dir = inChild(`const d = tempDir('test-temp-'); writeFileSync(d + '/f.txt', 'x'); console.log(d);`);
  assert.ok(dir.includes('test-temp-'), dir);
  assert.equal(existsSync(dir), false, dir);
});

// Why: a failing assertion ends the process with an error; if cleanup ran only on success, every failing run would still leak a folder.
test('the temp folder is gone even when the process exits with an error', () => {
  let dir = '';
  try { inChild(`const d = tempDir('test-temp-'); console.log(d); process.exitCode = 1;`); }
  catch (err) { dir = String(err.stdout).trim(); }
  assert.ok(dir.includes('test-temp-'), dir);
  assert.equal(existsSync(dir), false, dir);
});

// Why: the tests write files into the folder; if it did not exist while the process runs, every build test would fail.
test('the temp folder exists while the process still runs', () => {
  assert.equal(inChild(`const d = tempDir('test-temp-'); console.log(existsSync(d));`), 'true');
});
