// Why: the event picker must stay quick to scan: one button per event on first paint, at most 3 Recent rows, details only on a search hit, and the confirm sheet on the shared core/sheet.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadEventData } from './js/data.js';
import { pickerRows, pickerSections, RECENT_ROWS, searchRows, todayEventIds, recentIds } from './js/picker.js';
import { pickerListHtml, sheetHtml } from './js/picker-screen.js';
import { debateHandoffShows } from './js/handoff.js';

const DATA = await loadEventData(async (p) => JSON.parse(readFileSync(new URL(p, import.meta.url))));
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const rows = pickerRows(DATA);
const buttons = (html) => (html.match(/<button\b/g) || []).length;
const links = (html) => (html.match(/<a\b[^>]*href=/g) || []).length;

test('picker: Recent shows today first, then the recent list, at most 3 rows, and hides when empty', () => {
  assert.equal(RECENT_ROWS, 3);
  const secs = pickerSections(rows, ['di', 'oo', 'duo', 'poi'], '', ['hi', 'oo']);
  assert.deepEqual(secs[0].rows.map((r) => r.id), ['hi', 'oo', 'di']);
  assert.equal(pickerSections(rows, [], '', []).find((s) => s.id === 'recent'), undefined, 'empty Recent is not shown');
  assert.equal(pickerSections(rows, ['gone'], '', []).find((s) => s.id === 'recent'), undefined, 'unknown ids are dropped');
  assert.equal(pickerSections(rows, ['hi'], '').filter((s) => s.id === 'today').length, 0, 'no second today group');
});

test('picker: with 4 events judged today, the newest one is still in Recent', () => {
  const cards = [['hi', 1], ['di', 2], ['oo', 3], ['poi', 4]].map(([id, t]) => ({ id, createdAt: t }));
  const today = todayEventIds(cards, (c) => c.id);
  assert.deepEqual(today, ['poi', 'oo', 'di', 'hi']);
  const recent = recentIds(rows, today, ['poi', 'oo']);
  assert.deepEqual(pickerSections(rows, recent, '', today)[0].rows.map((r) => r.id), ['poi', 'oo', 'di']);
});

test('picker: first paint is one button per event with name, code and time; no line, no rule chips, no Guide link', () => {
  const secs = pickerSections(rows, ['hi'], '');
  const html = pickerListHtml(secs);
  const shown = secs.reduce((n, s) => n + s.rows.length, 0);
  assert.equal(buttons(html), shown, 'one button for each row');
  assert.equal(links(html), 1, 'only the Congress row is a link');
  assert.doesNotMatch(html, /pk-line|pk-chips|pk-guide|#\/type\//);
  const hi = html.match(/<button class="pk-pick" type="button" data-id="hi">[\s\S]*?<\/button>/)[0];
  assert.match(hi, /<span class="pk-name">Humorous Interpretation <span class="muted pk-code">HI<\/span><\/span>\s*<span class="pill outline pk-chip pk-time">10:00<\/span>/);
  const custom = html.match(/data-id="custom">[\s\S]*?<\/button>/)[0];
  assert.match(custom, /pk-time">Timer you set</, 'Custom says the timer is set by the judge');
});

test('picker: a search hit shows the line and the rule chips in the same button', () => {
  const html = pickerListHtml(pickerSections(rows, [], 'humorous'));
  const hi = html.match(/<button class="pk-pick" type="button" data-id="hi">[\s\S]*?<\/button>/)[0];
  assert.match(hi, /<span class="pk-line">A student performs a funny cutting/);
  assert.match(hi, /<span class="pk-chips"><span class="pill outline pk-chip">Title<\/span><\/span>/);
  assert.doesNotMatch(hi, /pk-chips">[^]*10:00/, 'the time is not repeated in the rule chips');
  assert.equal(links(html), 0, 'no Congress row and no Guide link in results');
});

test('picker: search matches the description, so "funny" finds HI', () => {
  assert.deepEqual(searchRows(rows, 'funny').map((r) => r.id), ['hi']);
  assert.deepEqual(pickerSections(rows, [], 'funny')[0].rows.map((r) => r.id), ['hi']);
});

test('picker: a debate search still gets the hand-off card', () => {
  assert.equal(debateHandoffShows('LD'), true);
  assert.equal(debateHandoffShows('funny'), false);
  assert.match(read('./js/picker-screen.js'), /mountDebateHandoff\(\$\('#pk-list'\), \$\('#pk-search'\)\.value\);/);
});

test('picker: the confirm sheet uses core/sheet.js, not its own modal dialog', () => {
  const src = read('./js/picker-screen.js');
  assert.doesNotMatch(src, /modalDialog/);
  assert.doesNotMatch(src, /className = 'overlay'/);
  assert.match(src, /openSheet\(\{[\s\S]*?escLayer: env\.ui && env\.ui\.escLayer,[\s\S]*?behind: 'header, main',[\s\S]*?focus: '#cf-room',/);
  const form = sheetHtml({ round: 'Round 3', tournament: 'State' });
  assert.match(form, /^<form id="cf-form" novalidate>/);
  assert.match(form, /id="cf-room"[\s\S]*value="Round 3"[\s\S]*value="State"[\s\S]*data-cf="later"[\s\S]*class="b primary" type="submit" data-cf="start">Paste the room</);
  assert.equal((form.match(/class="b primary"/g) || []).length, 1, 'one primary button');
});
