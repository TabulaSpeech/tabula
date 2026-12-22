// Which builds have assigned rounds on (scripts/staging-switch.mjs). Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ALLOW as APP_ALLOW, build as buildApp, listFiles } from './build-app.mjs';
import { ALLOW as EVENTS_ALLOW, build as buildEvents, swFiles } from './build-events.mjs';
import { SWITCHES, stagingSwitch } from './scripts/staging-switch.mjs';
import { tempDir } from './test-temp.mjs';

const require = createRequire(import.meta.url);
const read = (dir, f) => readFileSync(join(dir, f), 'utf8');
const SHA = 'a'.repeat(40);
const env = (mode) => ({ BUILD_SHA: SHA, BUILD_TIME: '2026-01-02T03:04:05Z', ...(mode ? { BUILD_MODE: mode } : {}) });
const built = {};
const make = (mode) => (built[mode] ||= {
  debate: buildApp(join(tempDir('switch-'), 'app'), APP_ALLOW, env(mode), { strict: Boolean(mode) }),
  events: buildEvents(join(tempDir('switch-'), 'events'), EVENTS_ALLOW, env(mode), { strict: Boolean(mode) }),
});
const release = (dir) => /TABULA_EVENTS_RELEASE = '([^']+)'/.exec(read(dir, 'sw-files.js'))[1];
// The switch as each built app reads it, not only its text.
async function switches(b) {
  const flags = require(join(b.debate, 'logic/flags.js'));
  const file = join(tempDir('switch-flag-'), 'assigned-flags.mjs');
  writeFileSync(file, read(b.events, SWITCHES.events.file));
  return { flags, debate: flags.flagOn('assignedRounds'), events: (await import(pathToFileURL(file).href)).ASSIGNED_ROUNDS_ON };
}

// Why: production must not show a part whose server is not ready, and a build somebody makes by hand must be as safe.
test('assigned rounds are off in the production build and in a build with no mode', async () => {
  for (const mode of ['prod', '']) {
    const s = await switches(make(mode));
    assert.deepEqual([s.debate, s.events], [false, false], mode || 'no mode');
    for (const app of ['debate', 'events']) {
      const { file } = SWITCHES[app];
      assert.equal(read(make(mode)[app], file), readFileSync(new URL((app === 'events' ? 'events/' : '') + file, import.meta.url), 'utf8'), 'the source file as it is');
    }
  }
});

// Why: a meet is tried on staging first. With the app's switch off there, turning the server on shows a judge nothing.
test('assigned rounds are on in the staging build of both apps, and only that differs', async () => {
  const s = await switches(make('staging'));
  assert.deepEqual([s.debate, s.events], [true, true]);
  // Everything else is the production build: only the switch and what names the build may differ.
  const differ = (app) => listFiles(make('prod')[app]).filter((f) => existsSync(join(make('staging')[app], f)) && read(make('prod')[app], f) !== read(make('staging')[app], f));
  assert.deepEqual(differ('events').sort(), ['js/assigned-flags.js', 'sw-files.js', 'version.json']);
  assert.deepEqual(differ('debate').filter((f) => !f.startsWith('learning-progress/')).sort(), ['_redirects', 'logic/flags.js', 'sw.js', 'version.json']);
  assert.deepEqual([JSON.parse(read(make('staging').events, 'version.json')).mode, JSON.parse(read(make('prod').events, 'version.json')).mode], ['staging', 'prod']);
});

// Why: a worker keeps its cached files while its release name is the same. If the switch did not change the name, a
// browser that has the build with the switch off would keep it.
test('the staging build has its own worker release, with the same file list', () => {
  const [on, off] = [make('staging').events, make('prod').events];
  assert.equal(release(on), release(off) + '-staging');
  assert.deepEqual(swFiles(read(on, 'sw-files.js')), swFiles(read(off, 'sw-files.js')));
  const head = (dir) => read(dir, 'sw.js').split('\n');
  assert.notEqual(head(make('staging').debate)[0], head(make('prod').debate)[0], 'the debate release name is made from the built files');
  assert.equal(head(make('staging').debate)[1], head(make('prod').debate)[1], 'the same file list');
  const list = JSON.parse(/= (\[.*\]);$/.exec(head(make('staging').debate)[1])[1]);
  const h = createHash('sha256');
  for (const f of list) h.update(f + '\0').update(readFileSync(join(make('staging').debate, f))).update('\0');
  h.update('sw.js\0').update(read(make('staging').debate, 'sw.js').split('\n').slice(2).join('\n')).update('\0');
  assert.ok(head(make('staging').debate)[0].includes(SHA + '-' + h.digest('hex').slice(0, 12)), 'the name is of the files as built');
});

// Why: anybody can type ?flags= on the live site. It may turn a part off there, never on.
test('the ?flags= switch turns assigned rounds on only on this computer', async () => {
  const { flags } = await switches(make('prod'));
  assert.equal(flags.flagOn('assignedRounds', { search: '?flags=assignedRounds:on', local: false }), false);
  assert.equal(flags.flagOn('assignedRounds', { search: '?flags=assignedRounds:on', local: true }), true);
});

// Why: if the line of a switch changes its form, the staging build must stop and say so, not ship with the switch off.
test('the staging build stops when it cannot find the switch', () => {
  const dir = tempDir('switch-missing-');
  for (const { file } of Object.values(SWITCHES)) { mkdirSync(dirname(join(dir, file)), { recursive: true }); writeFileSync(join(dir, file), '// nothing here\n'); }
  for (const app of Object.keys(SWITCHES)) {
    assert.throws(() => stagingSwitch(dir, app, 'staging'), /must be there once/);
    assert.equal(stagingSwitch(dir, app, 'prod'), false);
  }
});

// Why: a deploy that does not name its mode would ship the wrong switch, or a version.json that cannot be matched to one commit.
test('each events deploy build is strict and names its mode', () => {
  const cfg = JSON.parse(readFileSync(new URL('./wrangler.events.jsonc', import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, ''));
  assert.match(cfg.build.command, /&& node build-events\.mjs --strict --mode=prod$/);
  assert.match(cfg.env.staging.build.command, /&& node build-events\.mjs --strict --mode=staging$/);
  for (const c of [cfg.build.command, cfg.env.staging.build.command]) assert.match(c, /^node --test "\*\*\/\*\.test\.\*js" && node check-publish\.mjs && /);
  assert.throws(() => buildEvents(join(tempDir('switch-'), 'x'), EVENTS_ALLOW, { BUILD_SHA: SHA }, { strict: true }), /--strict: no mode/);
});
