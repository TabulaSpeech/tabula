// Why: the Rate screen showed about 56 controls on a phone; now each speaker is one row button and the rating sits in a detail sheet, so this pins the row, the cells, the keys and the footer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadEventData } from './js/data.js';
import { createRoom, updateEntry } from './js/room.js';
import { withRating } from './js/board.js';
import { withRubric, layerOf } from './js/profile-layer.js';
import { ratingScale } from './js/rank.js';
import { rateListHtml, rateSheetHtml, rateValueHtml, rateProblemsHtml, rateErrorOf, rubricRowText, TIE_ERROR } from './js/rate-screen.js';
import { rateInputOf, rateCellsHtml, digitValue, isTenScale } from './js/score-view.js';
import { ballotFootHtml, firstUnrated } from './js/ballot-status.js';
import { SHORTCUTS, CONGRESS_SHORTCUTS, RATE_SHORTCUTS, RATE_SCOPE, rateKeymap, rateDigit, sheetKeymap, keymap } from './js/keys.js';
import { shortcutProblems } from '../core/keys.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const DATA = await loadEventData(async (p) => JSON.parse(read(p)));
let n = 0;
const makeId = (p) => p + (++n);
const codes = (k) => Array.from({ length: k }, (_, i) => ({ code: 'B0' + (i + 1) }));
const mk = (profile, k) => createRoom({ event: DATA.events.get('oo'), profile, entries: codes(k), round: 'Round 1', now: 1000, makeId });
const rateOnly = DATA.profiles.get('rate-only');
const withScale = (rating, extra) => Object.assign({}, rateOnly, { rating }, extra || {});
const view = { limit: 600000, now: 1000 };
const ev = (key, extra) => Object.assign({ key, code: '', meta: false, ctrl: false, alt: false, shift: false }, extra);

// Each <li> of the list, and the focusable controls inside it.
const rowsOf = (html) => html.match(/<li class="rate-row"[\s\S]*?<\/li>/g) || [];
const focusables = (html) => (html.match(/<(button|a\s[^>]*href|input|select|textarea|summary)\b|tabindex="0"/g) || []).length;

test('a Rate row holds exactly one focusable control: the row button that opens the sheet', () => {
  const plain = mk(rateOnly, 5);
  const words = mk(withScale({ words: ['Superior', 'Excellent', 'Good'] }), 3);
  const wide = mk(withScale({ min: 70, max: 100, step: 1 }), 3);
  const rubric = mk(DATA.profiles.get('rubric-five'), 3);
  let over = mk(rateOnly, 3);
  over = updateEntry(over, over.entries[0].id, (e) => Object.assign({}, e, { timing: Object.assign({}, e.timing, { usedMs: 900000, overGrace: true }) }), 2);
  assert.match(rateListHtml(over, view), /class="pill err"/, 'the over-time pill shows on the row, inside its one button');
  for (const r of [plain, words, wide, rubric, over]) {
    const rows = rowsOf(rateListHtml(r, view));
    assert.equal(rows.length, r.entries.length, 'one row per speaker');
    for (const row of rows) assert.equal(focusables(row), 1, 'one focusable control in: ' + row.slice(0, 120));
  }
});

test('the row: code, time, and a value cell; "Not rated" is a caution "—", a rating is solid ink', () => {
  let r = mk(rateOnly, 3);
  r = withRating(r, r.entries[0].id, '8', 2);
  const html = rateListHtml(r, view);
  assert.match(html, /<button class="rate-open" type="button" data-rate="[^"]+"[^>]*>\s*<span class="rr-main"><span class="code">B01<\/span>/);
  assert.match(html, /<span class="rv on" role="img" aria-label="Rating 8">8<\/span>/);
  assert.equal((html.match(/<span class="rv open" role="img" aria-label="Not rated">—<\/span>/g) || []).length, 2);
  assert.doesNotMatch(html, /pill caution|Not rated<\/span><\/span>/, 'no amber "Not rated" chip on a row');
  assert.match(rateValueHtml('', ratingScale(rateOnly), ''), /rv open.*Not rated/);
  assert.match(rateValueHtml('11', ratingScale(rateOnly), 'Use a number from 1 to 10.'), /rv open.*Rating 11, Use a number/);
});

test('rubric scores show as plain text on the row', () => {
  let r = mk(DATA.profiles.get('rubric-five'), 2);
  const rub = layerOf(r.profile).rubric;
  assert.equal(rubricRowText(r.entries[0], rub), 'Rubric 0 / 25 · 0 of 5');
  for (const c of rub) r = withRubric(r, r.entries[0].id, c.id, 4, 2);
  assert.equal(rubricRowText(r.entries[0], rub), 'Rubric 20 / 25');
  assert.match(rateListHtml(r, view), /<span class="rr-rub">Rubric 20 \/ 25<\/span>/);
  assert.match(rateSheetHtml(r, r.entries[1].id, {}), /class="rubric" role="group"/, 'the sheet holds the rubric grid, open');
  assert.doesNotMatch(rateSheetHtml(r, r.entries[1].id, {}), /<details/);
});

test('the input follows the scale: 1 to 10 cells, one cell per step or word, else the − box + field', () => {
  assert.deepEqual(rateInputOf(ratingScale(rateOnly)), { kind: 'cells', values: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], ten: true });
  assert.equal(isTenScale(ratingScale(rateOnly)), true);
  assert.deepEqual(rateInputOf(ratingScale(withScale({ min: 1, max: 5, step: 1 }))), { kind: 'cells', values: [1, 2, 3, 4, 5], ten: false });
  assert.deepEqual(rateInputOf(ratingScale(withScale({ min: 1, max: 5, step: 0.5 }))).values, [1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5]);
  assert.deepEqual(rateInputOf(ratingScale(withScale({ words: ['Superior', 'Excellent', 'Good'] }))), { kind: 'cells', values: ['Superior', 'Excellent', 'Good'], ten: false });
  assert.deepEqual(rateInputOf(ratingScale(withScale({ min: 70, max: 100, step: 1 }))), { kind: 'field' });
  assert.deepEqual(rateInputOf({ kind: 'none' }), { kind: 'none' });
  const wide = mk(withScale({ min: 70, max: 100, step: 1 }), 1);
  const field = rateSheetHtml(wide, wide.entries[0].id, {});
  assert.match(field, /data-ract="minus"[\s\S]*class="rate-num"[\s\S]*data-ract="plus"/, 'the field score-view.js already uses');
});

test('cells are buttons with aria-pressed, not a radio group, so the sheet keeps ← and → for Previous and Next', () => {
  const r = withRating(mk(rateOnly, 1), 'x', '', 1);
  const e = Object.assign({}, r.entries[0], { rating: '7' });
  const html = rateCellsHtml(e, '7', ratingScale(rateOnly), '');
  assert.equal((html.match(/<button class="rate-cell[^"]*" type="button" data-rcell="/g) || []).length, 10);
  assert.match(html, /class="rate-cell on"[^>]*aria-pressed="true">7</);
  assert.equal((html.match(/aria-pressed="false"/g) || []).length, 9);
  assert.doesNotMatch(html, /role="radio|radiogroup/);
  assert.match(html, /class="rate-cells ten" role="group" aria-label="Rating for B01, 1 to 10"/);
});

test('the sheet body: "Your rating", the figure, the tie error under the cells, "Saved", the key hint on 1 to 10 only', () => {
  let r = mk(Object.assign({}, rateOnly, { ratingNoTies: true }), 3);
  r = withRating(withRating(r, r.entries[0].id, '8', 2), r.entries[1].id, '8', 2);
  const html = rateSheetHtml(r, r.entries[0].id, { saved: true, hint: true });
  assert.match(html, /<p class="rs-label" id="rs-label">Your rating<\/p>\s*<p class="rs-figure">8<\/p>/);
  assert.equal(rateErrorOf(r, r.entries[0].id), TIE_ERROR);
  assert.match(html, /<\/div>\s*<p class="rate-err" id="rate-err-[^"]+">Another speaker has this rating\.<\/p>/, 'the error sits under the cells');
  assert.match(html, />Saved</);
  assert.match(html, /1-9, 0 = 10 · Enter next/);
  assert.match(rateSheetHtml(r, r.entries[2].id, {}), /rs-figure open"><span aria-hidden="true">—<\/span><span class="sr-only">Not rated<\/span>/);
  assert.doesNotMatch(rateSheetHtml(r, r.entries[2].id, { hint: false }), /Enter next/, 'no hint without a fine pointer');
  const five = mk(withScale({ min: 1, max: 5, step: 1 }), 1);
  assert.doesNotMatch(rateSheetHtml(five, five.entries[0].id, { hint: true }), /Enter next/, 'the hint is for 1 to 10 scales only');
});

test('digits: 1-9 set that value when it is on the scale; 0 is 10 on a 1 to 10 scale only', () => {
  const ten = ratingScale(rateOnly), five = ratingScale(withScale({ min: 1, max: 5, step: 1 }));
  assert.equal(digitValue(ten, 7), 7);
  assert.equal(digitValue(ten, 0), 10);
  assert.equal(digitValue(five, 0), null);
  assert.equal(digitValue(ratingScale(withScale({ min: 0, max: 5, step: 1 })), 0), 0, 'a scale that holds 0 takes 0');
  assert.equal(digitValue(five, 7), null);
  assert.equal(digitValue(five, 3), 3);
  assert.equal(digitValue(ratingScale(withScale({ words: ['A', 'B'] })), 1), null);
  assert.equal(digitValue(ratingScale(withScale({ min: 70, max: 100, step: 1 })), 7), null);
});

test('the rate keys: their own block in scope "rate", single keys, Enter is Next, no clash, numEnter left alone', () => {
  assert.equal(RATE_SCOPE, 'rate');
  for (const s of RATE_SHORTCUTS) { assert.equal(s.scope, 'rate', s.id); assert.equal(s.single, true, s.id); }
  assert.deepEqual(RATE_SHORTCUTS.map((s) => s.keys.other), ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', 'Enter', '[', ']']);
  assert.deepEqual(shortcutProblems(SHORTCUTS.concat(CONGRESS_SHORTCUTS, RATE_SHORTCUTS)), []);
  assert.ok(!RATE_SHORTCUTS.some((s) => SHORTCUTS.includes(s)), 'not in the app keymap: they never run on a screen');
  assert.equal(SHORTCUTS.find((s) => s.id === 'numEnter').label, 'Pick the speaker number you typed', 'the room key keeps its job');
  const ctx = { scopes: ['rate'], focus: 'control' };
  assert.equal(rateKeymap.keyAction(ev('Enter'), ctx), 'rateEnter');
  assert.equal(rateKeymap.keyAction(ev('7'), ctx), 'rate7');
  assert.equal(rateKeymap.keyAction(ev('0'), ctx), 'rate0');
  assert.equal(rateKeymap.keyAction(ev(']'), ctx), 'rateNext');
  assert.equal(rateKeymap.keyAction(ev('7'), { scopes: ['rate'], focus: 'text' }), null, 'a digit types in a text box');
  assert.equal(rateKeymap.keyAction(ev('7'), { scopes: ['rank'], focus: 'none' }), null, 'only while the sheet is open');
  assert.equal(keymap.keyAction(ev('7'), { scopes: ['global', 'rank'], focus: 'none' }), null, 'the Rate screen itself takes no digit');
  assert.equal(rateDigit('rate0'), 0);
  assert.equal(rateDigit('rateEnter'), null);
  assert.ok(sheetKeymap.shortcutRows(true, true).some((g) => g.group === 'Rate'), 'the keyboard sheet in Settings lists them');
});

test('the app keymap waits while a detail sheet is open; the sheet runs Enter with preventDefault', () => {
  // The behaviour itself is checked in rate-sheet.browser-test.mjs; this keeps the one guard line in place.
  assert.match(read('./js/app.js'), /if \(document\.querySelector\('\.sheet-wrap'\)\) return;/);
});

test('the footer: "N of M rated", "Go to first unrated" while work is left, and "Review and copy"', () => {
  let r = mk(rateOnly, 5);
  let html = ballotFootHtml(r, 'rate');
  assert.match(html, /<span class="bf-progress" id="bf-progress" role="status">.*0 of 5 rated<\/span><button class="bf-go" type="button" data-rate="[^"]+">Go to first unrated/);
  assert.match(html, />Review and copy</);
  assert.equal(focusables(html.replace(/<a class="b primary"/, '<a href')), 2, 'two footer controls');
  assert.equal(firstUnrated(r).id, r.entries[0].id);
  r = withRating(withRating(r, r.entries[0].id, '9', 2), r.entries[1].id, '8', 2);
  assert.equal(firstUnrated(r).id, r.entries[2].id, 'the first speaker in speaking order still unrated');
  for (const [i, e] of r.entries.entries()) r = withRating(r, e.id, String(10 - i), 2);
  html = ballotFootHtml(r, 'rate');
  assert.doesNotMatch(html, /bf-go|Go to first unrated/);
  assert.match(html, /All rated/);
  assert.doesNotMatch(ballotFootHtml(mk(DATA.profiles.get('nsda-district'), 3), 'rank'), /bf-go/, 'the Rank footer is as before');
});

test('"Before you review" drops the missing-rating lines the caution cells show, and keeps the rest', () => {
  let r = mk(Object.assign({}, rateOnly, { ratingNoTies: true }), 3);
  assert.equal(rateProblemsHtml(r), '', 'only missing ratings: the rows and the footer say it');
  r = withRating(withRating(r, r.entries[0].id, '8', 2), r.entries[1].id, '8', 2);
  assert.match(rateProblemsHtml(r), /have the same rating \(8\)/);
  assert.doesNotMatch(rateProblemsHtml(r), /Give B03 a rating/);
  r = withRating(r, r.entries[1].id, '7', 2);
  r = withRating(r, r.entries[2].id, '6', 2);
  assert.match(rateProblemsHtml(r), /Every speaker is rated\./);
});

test('rubric profiles: an unscored row is caution text, not listed again, and the footer says "Go to first unscored"', () => {
  let r = mk(DATA.profiles.get('rubric-five'), 2);
  assert.match(rateListHtml(r, view), /<span class="rr-rub open">Rubric 0 \/ 25 · 0 of 5<\/span>/);
  assert.equal(rateProblemsHtml(r), '', 'the rows and the footer show the open parts');
  assert.match(ballotFootHtml(r, 'rate'), /0 of 2 scored<\/span><button class="bf-go" type="button" data-rate="[^"]+">Go to first unscored/);
  const both = mk(Object.assign({}, DATA.profiles.get('rubric-five'), { rating: rateOnly.rating }), 2);
  assert.equal(firstUnrated(both).label, 'Go to first unscored', 'one word with the count ("scored") when a rubric is there');
  assert.match(ballotFootHtml(both, 'rate'), new RegExp('data-open="' + firstUnrated(both).id + '"'), 'Review and copy goes to the same speaker');
});
