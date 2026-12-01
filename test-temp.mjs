// Temp folders for tests that the test process deletes when it exits.
// A plain mkdtempSync folder stays in the system temp folder for ever; the tests run many times a day, so the
// leftovers filled the Mac's disk (one run left about 20 MB). Use tempDir() in a test instead of mkdtempSync(tmpdir()).
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const made = [];
// 'exit' runs on a normal end and on a failing run. A kill (Ctrl+C, a timeout) skips it; then the OS temp clean-up is the fallback.
process.on('exit', () => { for (const d of made) rmSync(d, { recursive: true, force: true }); });

// A new empty folder named <prefix>XXXXXX under the system temp folder, deleted when this process exits.
export function tempDir(prefix) {
  const d = mkdtempSync(join(tmpdir(), prefix));
  made.push(d);
  return d;
}
