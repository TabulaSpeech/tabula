// Why: the sentence starters must stay out of the way on first paint, yet a judge who wants them must still reach every one, and old devices must keep working.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadEventData } from '../js/data.js';
import { startersFor } from './kit.js';
import { sheetStartersHtml, firstCounts, STARTERS_FIRST } from './kit-view.js';
import { withSetting, startersModeOf, STARTERS_KEY, STARTERS_CHOICES } from '../js/settings.js';
import { migrateSettings, STARTERS_DEFAULT } from '../js/migrate.js';
import { walkHtml, WALK_STEPS } from '../js/help/help.js';
import { settingsHtml } from '../js/settings-screen.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const DATA = await loadEventData(async (p) => JSON.parse(readFileSync(new URL('../' + p, import.meta.url), 'utf8')));
const shown = (html) => (html.match(/<button class="chip kit-chip"/g) || []).length;
const hidden = (html) => (html.match(/<button class="chip kit-chip kit-more-item" hidden/g) || []).length;

test('the sheet fold shows 3 starters and "More"; the rest wait one tap deeper', () => {
  for (const id of ['oo', 'di', 'imp', 'ix']) {
    const def = DATA.events.get(id);
    const all = startersFor(def, 'strength').length + startersFor(def, 'toWork').length;
    const html = sheetStartersHtml(def, false);
    assert.equal(shown(html), STARTERS_FIRST, id + ': 3 shown');
    assert.equal(hidden(html), all - STARTERS_FIRST, id + ': the rest hidden');
    assert.match(html, /<button class="b small quiet kit-more" type="button" data-kit-act="more">More<\/button>/);
    assert.match(html, /<details class="fold kit-starters">/, id + ': closed when asked');
    assert.deepEqual(firstCounts(def), { strength: 2, toWork: 1 });
  }
  assert.match(sheetStartersHtml(DATA.events.get('oo'), true), /<details class="fold kit-starters" open>/);
});

test('the "Sentence starters" setting: open when the judge taps the box by default, open on request, bad values refused', () => {
  assert.equal(STARTERS_DEFAULT, 'focus');
  assert.deepEqual(STARTERS_CHOICES.map((c) => c.id), ['open', 'focus']);
  assert.equal(startersModeOf(undefined), 'focus');
  assert.equal(startersModeOf({}), 'focus');
  assert.equal(startersModeOf({ [STARTERS_KEY]: 'nope' }), 'focus');
  const s = withSetting({}, STARTERS_KEY, 'open');
  assert.equal(startersModeOf(s), 'open');
  assert.deepEqual(withSetting(s, STARTERS_KEY, 'always'), migrateSettings(s), 'a value not on the list is not saved');
  assert.equal(withSetting(s, STARTERS_KEY, 'focus')[STARTERS_KEY], 'focus');
});

test('Settings shows one small "Sentence starters" choice with the saved value picked', () => {
  // Settings pages: the choice is one row on Timer and signals, the select on the label line.
  const html = settingsHtml({ page: 'timer', settings: migrateSettings({ [STARTERS_KEY]: 'open' }), ai: null, offline: null, kept: null });
  assert.match(html, /<div class="set-line"><label for="set-starters">Sentence starters<\/label><select id="set-starters">/);
  assert.match(html, /<option value="open" selected>Always open<\/option>/);
  assert.match(html, /<option value="focus">Open when I tap the comment box<\/option>/);
  assert.match(settingsHtml({ page: 'timer', settings: migrateSettings({}), ai: null, offline: null, kept: null }), /<option value="focus" selected>Open when I tap the comment box<\/option>/);
});

test('the first-room walk step 2 asks for the starters; the other steps do not', () => {
  assert.equal(WALK_STEPS[1].opens, 'starters');
  assert.match(walkHtml(1), /data-step="1" data-opens="starters"/);
  for (const i of [0, 2]) assert.doesNotMatch(walkHtml(i), /data-opens/);
  const view = read('../js/help/help-view.js');
  assert.equal(view.split('../../comment-kit/').length - 1, 1, 'one import line');
  assert.equal(view.split('syncWalkStarters(el)').length - 1, 1, 'one call line');
});

// Why: every student in the room reads the reason for rank. A starter that speaks to one student ("I ranked you here") reads wrong to all the others.
test('the starters of the reason for rank speak to the room; the comment starters still speak to one student', () => {
  const sets = Object.values(JSON.parse(readFileSync(new URL('./starters.json', import.meta.url), 'utf8')).families);
  assert.equal(sets.length, 7);
  for (const f of sets) {
    assert.ok(f.reason.length >= 6);
    for (const s of f.reason) assert.doesNotMatch(s, /\byou(r|rs)?\b/i, f.label + ': ' + s);
    assert.ok(f.strength.some((s) => /\byou(r)?\b/i.test(s)), f.label);
  }
});
