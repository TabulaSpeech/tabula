// The way back: a build of each app with assigned rounds off. They are on in the source, and so in every build. When they
// must go off at once, deploy the same commit with ASSIGNED_ROUNDS=off in front of the deploy command; the next deploy without
// it turns them on again. It changes the built copy, never the source (rounds-off.test.mjs).
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// The switch of each app: its file in the build output, and the exact text that is on and off.
export const SWITCHES = Object.freeze({
  debate: Object.freeze({ file: 'logic/flags.js', on: 'assignedRounds: true,', off: 'assignedRounds: false,' }),
  events: Object.freeze({ file: 'js/assigned-flags.js', on: 'export const ASSIGNED_ROUNDS_ON = true;', off: 'export const ASSIGNED_ROUNDS_ON = false;' }),
});

/** Turn the switch off in the built files of one app, only when value (ASSIGNED_ROUNDS) is 'off'. Run it before the
 *  worker's release name is made. -> true when it did. */
export function roundsOff(out, app, value) {
  const v = String(value ?? '').trim();
  if (!v) return false;
  if (v !== 'off') throw new Error('ASSIGNED_ROUNDS can only be "off" (it was "' + v + '")');
  const { file, on, off } = SWITCHES[app];
  const path = join(out, file), src = readFileSync(path, 'utf8');
  if (src.split(on).length !== 2) throw new Error(file + ': the line "' + on + '" must be there once, so a build can turn it off');
  writeFileSync(path, src.replace(on, off));
  console.log('assigned rounds are off in this build of ' + app);
  return true;
}
