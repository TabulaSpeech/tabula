// Which builds have assigned rounds on, and the way back (scripts/rounds-off.mjs). Run with: node --test
// CHANGED: they are on in the source and in every build (they were on only in the staging build, scripts/staging-switch.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ALLOW as APP_ALLOW, build as buildApp, listFiles } from './build-app.mjs';
import { ALLOW as EVENTS_ALLOW, build as buildEvents, swFiles } from './build-events.mjs';
import { SWITCHES, roundsOff } from './scripts/rounds-off.mjs';
import { tempDir } from './test-temp.mjs';

const require = createRequire(import.meta.url);
const read = (dir, f) => readFileSync(join(dir, f), 'utf8');
const SHA = 'a'.repeat(40);
const env = (mode, off) => ({ BUILD_SHA: SHA, BUILD_TIME: '2026-01-02T03:04:05Z', ...(mode ? { BUILD_MODE: mode } : {}), ...(off ? { ASSIGNED_ROUNDS: 'off' } : {}) });
const built = {};
const make = (mode, off = false) => (built[mode + off] ||= {
  debate: buildApp(join(tempDir('switch-'), 'app'), APP_ALLOW, env(mode, off), { strict: Boolean(mode) }),
  events: buildEvents(join(tempDir('switch-'), 'events'), EVENTS_ALLOW, env(mode, off), { strict: Boolean(mode) }),
});
const release = (dir) => /TABULA_EVENTS_RELEASE = '([^']+)'/.exec(read(dir, 'sw-files.js'))[1];
// The switch as each built app reads it, not only its text.
async function switches(b) {
  const flags = require(join(b.debate, 'logic/flags.js'));
  const file = join(tempDir('switch-flag-'), 'assigned-flags.mjs');
  writeFileSync(file, read(b.events, SWITCHES.events.file));
  return { flags, debate: flags.flagOn('assignedRounds'), events: (await import(pathToFileURL(file).href)).ASSIGNED_ROUNDS_ON };
}

// Why: what is tried on staging must be what goes to production: no build may differ in the switch by its mode.
test('assigned rounds are on in every build, as the source has them', async () => {
  for (const mode of ['prod', 'staging', '']) {
    const s = await switches(make(mode));
    assert.deepEqual([s.debate, s.events], [true, true], mode || 'no mode');
    for (const app of ['debate', 'events']) {
      const { file } = SWITCHES[app];
      assert.equal(read(make(mode)[app], file), readFileSync(new URL((app === 'events' ? 'events/' : '') + file, import.meta.url), 'utf8'), 'the source file as it is');
    }
  }
  assert.equal(release(make('staging').events), release(make('prod').events));
});

// Why: if assigned rounds must go off at once, one word at the deploy does it, with no change of code, and nothing else may change.
test('ASSIGNED_ROUNDS=off turns assigned rounds off in the build of both apps, and only that differs', async () => {
  const s = await switches(make('prod', true));
  assert.deepEqual([s.debate, s.events], [false, false]);
  const differ = (app) => listFiles(make('prod')[app]).filter((f) => existsSync(join(make('prod', true)[app], f)) && read(make('prod')[app], f) !== read(make('prod', true)[app], f));
  assert.deepEqual(differ('events').sort(), ['js/assigned-flags.js', 'sw-files.js']);
  assert.deepEqual(differ('debate').sort(), ['logic/flags.js', 'sw.js']);
});

// Why: a word typed wrong must stop the deploy, not go out with assigned rounds still on.
test('any other value of ASSIGNED_ROUNDS stops the build', () => {
  for (const app of Object.keys(SWITCHES)) for (const v of ['of', 'false', '0', 'on', 'OFF']) assert.throws(() => roundsOff(tempDir('switch-word-'), app, v), /can only be "off"/);
});

// Why: a worker keeps its cached files while its release name is the same. If the switch did not change the name, a
// browser that has the build with the switch on would keep it.
test('the build with the switch off has its own worker release, with the same file list', () => {
  const [off, on] = [make('prod', true), make('prod')];
  assert.equal(release(off.events), release(on.events) + '-off');
  assert.deepEqual(swFiles(read(off.events, 'sw-files.js')), swFiles(read(on.events, 'sw-files.js')));
  const head = (dir) => read(dir, 'sw.js').split('\n');
  assert.notEqual(head(off.debate)[0], head(on.debate)[0], 'the debate release name is made from the built files');
  assert.equal(head(off.debate)[1], head(on.debate)[1], 'the same file list');
  const list = JSON.parse(/= (\[.*\]);$/.exec(head(off.debate)[1])[1]);
  const h = createHash('sha256');
  for (const f of list) h.update(f + '\0').update(readFileSync(join(off.debate, f))).update('\0');
  h.update('sw.js\0').update(read(off.debate, 'sw.js').split('\n').slice(2).join('\n')).update('\0');
  assert.ok(head(off.debate)[0].includes(SHA + '-' + h.digest('hex').slice(0, 12)), 'the name is of the files as built');
});

// Why: anybody can type ?flags= on the live site. In a build with the switch off it may never turn it on.
test('the ?flags= switch turns assigned rounds on only on this computer', async () => {
  const { flags } = await switches(make('prod', true));
  assert.equal(flags.flagOn('assignedRounds', { search: '?flags=assignedRounds:on', local: false }), false);
  assert.equal(flags.flagOn('assignedRounds', { search: '?flags=assignedRounds:on', local: true }), true);
});

// Why: if the line of a switch changes its form, the build must stop and say so, not ship with the switch on.
test('the build with the switch off stops when it cannot find the switch', () => {
  const dir = tempDir('switch-missing-');
  for (const { file } of Object.values(SWITCHES)) { mkdirSync(dirname(join(dir, file)), { recursive: true }); writeFileSync(join(dir, file), '// nothing here\n'); }
  for (const app of Object.keys(SWITCHES)) {
    assert.throws(() => roundsOff(dir, app, 'off'), /must be there once/);
    assert.equal(roundsOff(dir, app, undefined), false);
    assert.equal(roundsOff(dir, app, ''), false);
  }
});

// Why: a deploy that does not name its mode would ship a version.json that cannot be matched to one commit.
test('each events deploy build is strict and names its mode', () => {
  const cfg = JSON.parse(readFileSync(new URL('./wrangler.events.jsonc', import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, ''));
  assert.match(cfg.build.command, /&& node build-events\.mjs --strict --mode=prod$/);
  assert.match(cfg.env.staging.build.command, /&& node build-events\.mjs --strict --mode=staging$/);
  for (const c of [cfg.build.command, cfg.env.staging.build.command]) assert.match(c, /^node --test "\*\*\/\*\.test\.\*js" && node check-publish\.mjs && /);
  assert.throws(() => buildEvents(join(tempDir('switch-'), 'x'), EVENTS_ALLOW, { BUILD_SHA: SHA }, { strict: true }), /--strict: no mode/);
});
