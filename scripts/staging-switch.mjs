// The staging build of each app has assigned rounds on; every other build has the switch as the source has it (off).
// This is the one place that turns it on. It changes the built copy, never the source, and it does nothing for the
// production build, a local build or a build with no mode (staging-switch.test.mjs).
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// The switch of each app: its file in the build output, and the exact text that is off and on.
export const SWITCHES = Object.freeze({
  debate: Object.freeze({ file: 'logic/flags.js', off: 'assignedRounds: false,', on: 'assignedRounds: true,' }),
  events: Object.freeze({ file: 'js/assigned-flags.js', off: 'export const ASSIGNED_ROUNDS_ON = false;', on: 'export const ASSIGNED_ROUNDS_ON = true;' }),
});

/** Turn the switch on in the built files of one app, only when mode is 'staging'. Run it before the worker's release
 *  name is made. -> true when it did. */
export function stagingSwitch(out, app, mode) {
  if (mode !== 'staging') return false;
  const { file, off, on } = SWITCHES[app];
  const path = join(out, file), src = readFileSync(path, 'utf8');
  if (src.split(off).length !== 2) throw new Error(file + ': the line "' + off + '" must be there once, so the staging build can turn it on');
  writeFileSync(path, src.replace(off, on));
  return true;
}
