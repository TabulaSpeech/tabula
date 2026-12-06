// Why: a wrong rule check makes a judge rank a speaker wrongly.
// The event rule data against the NSDA High School Unified Manual 2026-27. Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { CHECK_LABELS, toggleCheck } from './js/comments.js';
import { DRAW_GAPS, DRAW_GAP_DEFAULT, drawGapOf, withSetting } from './js/settings.js';
import { migrateSettings } from './js/migrate.js';
import { cxLimit } from './js/cross-ex.js';
import '../core/policy.js'; // the Settings screen reads globalThis.TabulaCore.policy
import { settingsHtml } from './js/settings-screen.js';

const at = (p) => new URL(p, import.meta.url);
const readJson = (p) => JSON.parse(readFileSync(at(p), 'utf8'));
const DEFS = readdirSync(at('defs/')).filter((f) => f.endsWith('.json')).map((f) => readJson('defs/' + f));
const def = (id) => DEFS.find((d) => d.id === id);

// Nationals 2027 rule (National Tournament Operations rule 8): the original-work events (OO, INF, IX, USX, OSW, COM,
// IMP, EXP) and the interp events. DEC and MX are middle-school events, so the rule does not apply to them.
test('the AI check is on exactly the events the Nationals 2027 rule names, plus interp', () => {
  const withAi = DEFS.filter((d) => d.checks.includes('noAiText')).map((d) => d.id).sort();
  assert.deepEqual(withAi, ['com', 'di', 'duo', 'exp', 'hi', 'imp', 'inf', 'ix', 'oo', 'osw', 'poe', 'poi', 'pro', 'sto', 'usx']);
  assert.ok(!def('dec').checks.includes('noAiText'), 'not on DEC (middle school)');
  assert.ok(!def('mx').checks.includes('noAiText'), 'not on MX (middle school)');
  assert.match(CHECK_LABELS.noAiText, /Nationals 2027 rule/, 'the one shared label names the rule scope');
});

// STO rule 1: retold without notes or props.
test('Storytelling checks no notes and no props', () => {
  const sto = def('sto');
  for (const c of ['memorized', 'noNotes', 'noProps', 'titleAuthor', 'noAiText']) assert.ok(sto.checks.includes(c), 'sto ' + c);
});

// EXP rule 3: no note cards and no audio or visual aids. The old "No props or costume" check was not the rule.
test('Expository checks no note cards and no audio or visual aids, not props', () => {
  const exp = def('exp');
  assert.ok(exp.checks.includes('noNotes'));
  assert.ok(exp.checks.includes('noAvAids'));
  assert.ok(!exp.checks.includes('noProps'));
  assert.equal(CHECK_LABELS.noAvAids, 'No audio or visual aids');
});

// COM draws every 6 minutes; extemp draws about every 7; extemp with cross-ex every 12; some tournaments use 10.
test('the draw gaps are 6, 7, 10 and 12, with 7 the default, and old saved values still load', () => {
  assert.deepEqual([...DRAW_GAPS], [6, 7, 10, 12]);
  assert.equal(DRAW_GAP_DEFAULT, 7);
  assert.equal(migrateSettings({}).drawGapMin, 7, 'the migration default stays 7');
  assert.equal(drawGapOf({}), 7, 'no saved gap reads as 7');
  assert.equal(drawGapOf({ drawGapMin: 9 }), 7, 'an unknown gap reads as 7, not the first in the list');
  for (const old of [7, 10]) assert.equal(drawGapOf(migrateSettings({ drawGapMin: old })), old, old + ' saved before still reads back');
  for (const n of [6, 12]) assert.equal(withSetting({}, 'drawGapMin', n).drawGapMin, n, n + ' can be saved');
});

// Extemp rule 9: the elim cross-ex is two minutes.
test('the elim-large preset gives cross-ex 2:00', () => {
  const p = readJson('profiles/v2/elim-large.v1.json');
  assert.equal(p.elim.cx, true);
  assert.equal(p.elim.timing.cx, 120);
  assert.equal(cxLimit(p), 120);
});

// A room saved before the label change holds the old flag line; unflagging must still take it out of the note.
test('unflagging the AI check removes a note line saved under the old label', () => {
  const old = { checks: { noAiText: 'flag' }, privateNote: 'Blue jacket.\nFlag: No sign of AI-written text' };
  assert.equal(toggleCheck(old, 'noAiText').privateNote, 'Blue jacket.');
  const now = toggleCheck({ checks: {}, privateNote: '' }, 'noAiText');
  assert.equal(now.privateNote, 'Flag: No sign of AI-written text (Nationals 2027 rule)');
  assert.equal(toggleCheck(now, 'noAiText').privateNote, '');
});

// The Settings dropdown lists every gap and shows the saved one; an unknown saved value shows 7.
test('the draw-gap dropdown lists 6, 7, 10 and 12 and selects the saved gap', () => {
  const page = (gap) => settingsHtml({ page: 'timer', settings: { theme: 'system', drawGapMin: gap }, ai: null, offline: null, kept: null });
  const sel = (html) => (html.match(/<select id="set-gap"[\s\S]*?<\/select>/) || [''])[0];
  assert.deepEqual([...sel(page(7)).matchAll(/<option value="(\d+)"/g)].map((m) => Number(m[1])), [6, 7, 10, 12]);
  assert.match(sel(page(7)), /<label for="set-gap">|name="set-gap"/);
  for (const [saved, shown] of [[6, 6], [7, 7], [10, 10], [12, 12], [8, 7], [undefined, 7]]) {
    assert.match(sel(page(saved)), new RegExp(`<option value="${shown}" selected>`), 'saved ' + saved + ' shows ' + shown);
    assert.equal((sel(page(saved)).match(/ selected>/g) || []).length, 1);
  }
});
