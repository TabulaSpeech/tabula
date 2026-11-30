// Why: the Mode control (Judge, Coach, Student) was removed on purpose; old saved data must still load as Judge, and no Mode control may come back in the header.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { migrateSettings, migrateRoom, SETTINGS_DEFAULTS } from './js/migrate.js';
import { makeBackup, readBackup, restoreItems, withSetting, MODES } from './js/settings.js';
import { ROOMS_KEY, SETTINGS_KEY } from './js/store.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('an old settings object with mode coach or student loads as judge, and keeps its other values', () => {
  for (const mode of ['coach', 'student']) {
    const s = migrateSettings({ mode, showModeMenu: true, theme: 'dark', ranksDueMin: 12 });
    assert.equal(s.mode, 'judge', mode + ' reads as judge');
    assert.equal(s.theme, 'dark');
    assert.equal(s.ranksDueMin, 12);
    assert.equal(s.showModeMenu, true, 'the retired switch stays readable');
    assert.deepEqual(migrateSettings(s), s, 'a second run changes nothing');
  }
  assert.equal(migrateSettings({ mode: 'judge' }).mode, 'judge');
  assert.equal(migrateSettings({}).mode, 'judge');
  assert.equal(SETTINGS_DEFAULTS.showModeMenu, false);
  assert.deepEqual(MODES.map((m) => m.id), ['judge']);
  assert.equal(withSetting({ mode: 'coach' }, 'mode', 'student').mode, 'judge', 'the page cannot save a retired mode');
});

test('the round field mode (tournament or practice) is not touched by the settings change', () => {
  assert.equal(migrateRoom({ id: 'r1', mode: 'practice' }).mode, 'practice');
  assert.equal(migrateRoom({ id: 'r2' }).mode, 'tournament');
});

test('an old backup with mode coach or student restores without error and as judge', () => {
  for (const mode of ['coach', 'student']) {
    const saved = { [ROOMS_KEY]: JSON.stringify([{ id: 'r1', mode: 'practice' }]), [SETTINGS_KEY]: JSON.stringify({ mode, showModeMenu: true, theme: 'light' }) };
    const back = readBackup(JSON.stringify(makeBackup(saved, { now: '2026-11-01T00:00:00.000Z' })));
    const items = restoreItems({}, back);
    const s = JSON.parse(items[SETTINGS_KEY]);
    assert.equal(s.mode, 'judge');
    assert.equal(s.theme, 'light');
    assert.equal(s.showModeMenu, true);
    assert.equal(JSON.parse(items[ROOMS_KEY])[0].mode, 'practice', 'the round mode is kept');
  }
});

test('the page has no #mode-menu or #mode-select, and no code looks for them', () => {
  const html = read('index.html');
  assert.doesNotMatch(html, /id="mode-(menu|select)"/);
  for (const file of ['js/app.js', 'js/account-nav.js', 'app.css']) assert.doesNotMatch(read(file), /[#.]mode-(menu|select)\b/, file);
});

test('the header has no Mode control: no select, and no control named Mode', () => {
  const html = read('index.html');
  const header = html.match(/<header class="bar">([\s\S]*?)<\/header>/);
  assert.ok(header, 'the header is found');
  const body = header[1];
  assert.doesNotMatch(body, /<select\b/i, 'no select in the header');
  assert.doesNotMatch(body, /class="[^"]*\bmode-menu\b/, 'no mode-menu element');
  // Text, a label or an aria-label that says "Mode" (a word on its own) would bring the control back.
  assert.doesNotMatch(body.replace(/<svg[\s\S]*?<\/svg>/g, ''), /(>|aria-label=")\s*Mode\b/, 'no control named Mode');
});
