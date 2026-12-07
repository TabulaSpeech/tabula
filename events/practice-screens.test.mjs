// Why: a tally, a name in the address or a second primary on a practice screen breaks the student rules.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadEventData } from './js/data.js';
import { pickerListHtml } from './js/picker-screen.js';
import { pickerRows, pickerSections } from './js/picker.js';
import { parseRoute } from './js/routes.js';
import { SHORTCUTS, keymap } from './js/keys.js';
import { shortcutProblems } from '../core/keys.js';
import { adjustModel, adjustSheetHtml } from './js/adjust-time.js';
import { parsePracticeRoute, practiceHash } from './practice/practice-routes.js';
import { practiceFace, practiceTrack, clockCardHtml, adjustPrimary, stickyHtml } from './practice/practice-track.js';
import { roomHtml, chipsHtml, eventSheetHtml, pieceSheetHtml, practiceEvents, readLimit, draftLimit } from './practice/practice-room.js';
import { homeHtml, HOME_ROWS } from './practice/practice-home.js';
import { groupRuns, runsPageHtml, runBodyHtml, limitCueHtml } from './practice/practice-runs-view.js';
import { shelfHtml, pieceHtml, newPieceHtml } from './practice/practice-pieces-view.js';
import { seasonSheetHtml } from './practice/practice-season.js';
import { mountPracticeRow, practiceRowShows } from './practice/practice-row.js';
import { createPracticeDraft, newDraft, draftBusy, DRAFT_KEY } from './practice/practice-draft.js';
import { createPracticeStore, savePracticeSeasonFile, PRACTICE_KEY, MARKS_MAX } from './practice/practice-api.js';

const DATA = await loadEventData(async (p) => JSON.parse(readFileSync(new URL(p, import.meta.url))));
const EVENTS = practiceEvents(DATA);
const eventOf = (id) => EVENTS.find((e) => e.id === id) || null;
const NOW = new Date(2026, 11, 7, 12, 0, 0).getTime();
const DAY = 86400000;

function memoryStore(seed) {
  const m = new Map(Object.entries(seed || {}));
  return { get: (k, f) => (m.has(k) ? structuredClone(m.get(k)) : f), set: (k, v) => { m.set(k, structuredClone(v)); return true; }, del: (k) => { m.delete(k); return true; }, map: m };
}
// A store with one HI piece of three versions and some runs.
function seeded(nRuns = 3) {
  const store = memoryStore();
  let t = NOW - 10 * DAY;
  const practice = createPracticeStore(store, { now: () => t, nav: null });
  const piece = practice.addPiece({ label: 'A Quiet Room', event: 'hi', partnerCode: '', versionLabel: 'Starting cut' });
  t += DAY; practice.addVersion(piece.id, { label: 'Second cut' });
  for (let i = 0; i < nRuns; i++) {
    t = NOW - (i % 4) * DAY - i * 60000;
    practice.saveRun({ event: 'hi', pieceId: piece.id, versionId: practice.piece(piece.id).currentVersionId, startedAt: t, endedAt: t + 468000, durationMs: 468000, prepMs: null, firstLabel: '', marks: [{ atMs: 192000, label: '' }, { atMs: 300000, label: '' }], note: 'Slow the ending', customLimit: null });
  }
  return { store, practice, piece: practice.piece(piece.id) };
}
const names = (practice) => ({ pieceOf: (id) => practice.piece(id), eventOf });
const faceAt = (timing, limit = 600) => practiceFace(timing, limit, 30, NOW);
const TIMING = { ready: { run: null, runs: [], usedMs: 0 }, running: { run: { kind: 'speech', endAt: NOW + 466000, startLeft: 600 }, runs: [], usedMs: 0 }, stopped: { run: null, runs: [{ kind: 'speech', startedAt: NOW - 134000, stoppedAt: NOW }], usedMs: 134000 } };
const card = (stage, extra) => clockCardHtml(Object.assign({ face: faceAt(TIMING[stage]), track: practiceTrack(TIMING[stage], 'hi', faceAt(TIMING[stage]), 600, 30, NOW), canMark: true, note: '', noteMax: 140 }, extra));
const buttons = (html) => [...html.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g)].map((m) => m[1].replace(/<[^>]+>/g, '').trim());

// ---------- routes ----------
test('routes: practice addresses, and anything else under #/practice is home', () => {
  const ids = EVENTS.map((e) => e.id);
  assert.equal(parsePracticeRoute('#/practice-feedback'), null);
  assert.equal(parsePracticeRoute('#/practice-feedback?x'), null);
  assert.equal(parsePracticeRoute('#/'), null);
  assert.deepEqual(parsePracticeRoute('#/practice'), { screen: 'practice', view: 'home', arg: null });
  assert.deepEqual(parsePracticeRoute('#/practice?x=1'), { screen: 'practice', view: 'home', arg: null });
  assert.deepEqual(parsePracticeRoute('#/practice/hi?x=1'), { screen: 'practice', view: 'home', arg: null });
  assert.deepEqual(parsePracticeRoute('#/practice/hi/9m45'), { screen: 'practice', view: 'home', arg: null });
  assert.deepEqual(parsePracticeRoute('#/practice/runs'), { screen: 'practice', view: 'runs', arg: null });
  assert.deepEqual(parsePracticeRoute('#/practice/pieces'), { screen: 'practice', view: 'pieces', arg: null });
  assert.deepEqual(parsePracticeRoute('#/practice/pieces/p_12'), { screen: 'practice', view: 'piece', arg: 'p_12' });
  assert.deepEqual(parsePracticeRoute('#/practice/hi', ids), { screen: 'practice', view: 'room', arg: 'hi' });
  // A label in the path (a slug looks like an event code): home, once the known event codes are given.
  assert.deepEqual(parsePracticeRoute('#/practice/a-quiet-room', ids), { screen: 'practice', view: 'home', arg: null });
  assert.deepEqual(parsePracticeRoute('#/practice/A Quiet Room', ids), { screen: 'practice', view: 'home', arg: null });
  assert.deepEqual(parsePracticeRoute('#/practice/pieces/A Quiet Room'), { screen: 'practice', view: 'home', arg: null });
  // The app's router hands practice addresses over, and leaves the feedback screen alone.
  assert.equal(parseRoute('#/practice/runs').view, 'runs');
  assert.equal(parseRoute('#/practice-feedback', { accountOn: false }).screen, 'rooms');
  assert.equal(practiceHash('room', 'hi'), '#/practice/hi');
  assert.equal(practiceHash('room', 'A Quiet Room'), '#/practice');
  assert.equal(practiceHash('piece', 'p_12'), '#/practice/pieces/p_12');
  assert.equal(practiceHash('room', 'runs'), '#/practice');
  for (const [v, a] of [['home'], ['runs'], ['pieces'], ['piece', 'p_1'], ['room', 'duo']]) assert.equal(parsePracticeRoute(practiceHash(v, a), ids).view, v);
});

// ---------- home ----------
test('home: at most three recent rows with 50 runs, one solid Start, no tally', () => {
  const { practice } = seeded(50);
  const html = homeHtml({ last: { event: eventOf('hi'), piece: practice.pieces()[0], version: null }, runs: practice.recentRuns(HOME_ROWS), names: names(practice), firstRun: false });
  assert.ok((html.match(/data-run=/g) || []).length <= 3);
  assert.equal((html.match(/class="b primary/g) || []).length, 1);
  assert.match(html, /Start practice/);
  assert.doesNotMatch(html, /\b50\b/);
  assert.doesNotMatch(html, /stored on this device/);
  const empty = homeHtml({ last: null, runs: [], names: names(practice), firstRun: true });
  assert.match(empty, /Practice a piece on your own\./);
  assert.match(empty, /Your runs are stored on this device\. They leave it only when you save or print a file\./);
  assert.doesNotMatch(empty, /class="b quiet back"/, 'home has no back link');
});

// ---------- the room ----------
test('room: the labels of each state, Mark section only while running, one solid primary', () => {
  const ready = buttons(card('ready')), running = buttons(card('running')), stopped = buttons(card('stopped'));
  assert.ok(ready.includes('Start') && !ready.includes('Mark section'));
  assert.ok(running.includes('Stop') && running.includes('Mark section'));
  assert.ok(stopped.includes('Save run') && !stopped.includes('Mark section'));
  assert.match(card('stopped'), /<input id="pr-note" maxlength="140"/);
  assert.match(card('stopped'), /Stays on this device\./);
  assert.doesNotMatch(card('ready') + card('running'), /id="pr-note"/);
  // After MARKS_MAX marks the button goes, with no number on screen.
  assert.ok(!buttons(card('running', { canMark: false })).includes('Mark section'));
  assert.ok(MARKS_MAX > 0);
  for (const s of ['ready', 'running', 'stopped']) {
    const out = card(s).replace(/<div class="timer-mini[\s\S]*$/, '');
    assert.equal((out.match(/class="b primary/g) || []).length, 1, s + ': one solid primary on the card');
  }
  // The sticky bar: Start or Stop, and no button for a stopped run (Save run sits by the note).
  assert.match(stickyHtml(faceAt(TIMING.running), null), />Stop</);
  assert.doesNotMatch(stickyHtml(faceAt(TIMING.stopped), null), /<button/);
  // Digits are the time used, with "of 10:00"; only over time tints, and only the digits.
  assert.equal(faceAt(TIMING.stopped).digits, '2:14');
  assert.equal(faceAt(TIMING.stopped).sub, 'of 10:00');
  const over = { run: null, runs: [{ kind: 'speech', startedAt: 0, stoppedAt: 1 }], usedMs: 612000 };
  assert.match(clockCardHtml({ face: faceAt(over), track: null, canMark: true }), /class="pr-digits is-over"/);
  assert.doesNotMatch(card('stopped'), /stage-/);
});

test('room: the chips lock while the clock runs; the room has the intro lines until the first saved run', () => {
  const m = { event: eventOf('hi'), limit: 600, custom: false, piece: null, version: null };
  assert.match(chipsHtml(Object.assign({}, m, { running: false })), /<button class="pr-chip"[^>]*data-pr="event"/);
  assert.doesNotMatch(chipsHtml(Object.assign({}, m, { running: true })), /<button/);
  const html = roomHtml({ title: 'Practice Humorous Interpretation', chips: chipsHtml(m), card: card('ready'), intro: true });
  for (const line of ['Your runs are stored on this device.', 'Start the clock.', 'Tap Mark section at each new part.']) assert.ok(html.includes(line), line);
  assert.doesNotMatch(roomHtml({ title: 'x', chips: '', card: '', intro: false }), /Start the clock/);
});

test('room: a prep event draws no phase row; the limit and the Adjust footer', () => {
  const imp = DATA.events.get('imp');
  assert.ok(imp && imp.timing.inRoomPrep, 'imp is a prep event');
  const lim = draftLimit(newDraft('imp', null), imp);
  const f = practiceFace(TIMING.running, lim, 30, NOW);
  const html = clockCardHtml({ face: f, track: practiceTrack(TIMING.running, 'imp', f, lim, 30, NOW), canMark: true });
  assert.doesNotMatch(html, /class="phases/);
  assert.doesNotMatch(html, /Prep/);
  assert.equal(draftLimit(Object.assign(newDraft('hi', null), { customLimit: 420 }), DATA.events.get('hi')), 420);
  assert.deepEqual(readLimit('7:00'), { sec: 420 });
  assert.ok(readLimit('0:00').error && readLimit('61:00').error && readLimit('abc').error);
  for (const stage of ['ready', 'running', 'stopped', 'gone']) {
    const label = adjustPrimary(stage);
    assert.ok(['Start', 'Stop', 'Resume', ''].includes(label), stage + ': ' + label);
    const foot = adjustSheetHtml(adjustModel({ title: 'Adjust time', used: () => 0, nudge: false, primary: { label: () => label } }));
    const footBtn = /data-adjust="primary">([^<]*)</.exec(foot);
    assert.equal(footBtn ? footBtn[1] : '', label);
  }
});

test('room: the event sheet has no Custom event; the piece sheet has No piece and New piece', () => {
  const ev = eventSheetHtml(EVENTS, 'hi', null);
  assert.doesNotMatch(ev, /Custom/);
  assert.match(ev, /Time limit/);
  assert.match(ev, /Use the event&#39;s limit|Use the event's limit/);
  const { practice } = seeded(0);
  const pc = pieceSheetHtml(practice.pieces(), null);
  assert.match(pc, /No piece/);
  assert.match(pc, /New piece/);
});

test('draft: one draft, saved and read back; a refused write is false; a bad read is null', () => {
  const store = memoryStore();
  const drafts = createPracticeDraft(store);
  assert.equal(drafts.draft(), null);
  const d = newDraft('hi', null);
  assert.equal(draftBusy(d), false);
  assert.equal(drafts.saveDraft(d), true);
  assert.deepEqual(drafts.draft(), d);
  assert.equal(draftBusy(Object.assign({}, d, { timing: TIMING.stopped })), true);
  assert.equal(draftBusy(Object.assign({}, d, { timing: TIMING.running })), true);
  const refusing = createPracticeDraft({ get: () => { throw new Error('blocked'); }, set: () => false, del: () => false });
  assert.equal(refusing.draft(), null);
  assert.equal(refusing.saveDraft(d), false);
  assert.ok(store.map.has(DRAFT_KEY));
  drafts.clearDraft();
  assert.equal(drafts.draft(), null);
});

// ---------- runs ----------
test('runs: day groups, sections as ranges, the over and under line', () => {
  const { practice } = seeded(5);
  const groups = groupRuns(practice.allRuns(), NOW);
  assert.deepEqual(groups.slice(0, 2).map((g) => g.title), ['Today', 'Yesterday']);
  assert.match(groups[2].title, /^[A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}$/);
  const page = runsPageHtml(groups, names(practice));
  assert.match(page, /A Quiet Room/);
  assert.match(page, /HI · Second cut/);
  const run = practice.allRuns()[0];
  const body = runBodyHtml(run, names(practice), DATA.events.get('hi'));
  for (const r of ['0:00–3:12', '3:12–5:00', '5:00–7:48']) assert.ok(body.includes(r), r);
  assert.match(body, /7:48<\/strong> of 10:00/);
  assert.match(body, /2:12 under the limit/);
  assert.match(body, /Slow the ending/);
  assert.doesNotMatch(body, /selfFilmed|Self/);
  assert.match(limitCueHtml(612, 600), /class="[^"]*err[^"]*"[\s\S]*0:12 over the limit/);
  assert.doesNotMatch(limitCueHtml(500, 600), /err/);
});

// ---------- pieces ----------
test('pieces: the shelf, the page, the new piece form; Duo alone has a partner field; no text area', () => {
  const { practice, piece } = seeded(0);
  practice.setFinal(piece.id, piece.versions[0].id);
  const shelf = shelfHtml(practice.pieces(), eventOf);
  assert.match(shelf, /A Quiet Room/);
  assert.match(shelf, /HI · Second cut/);
  assert.match(shelf, /Final/);
  assert.match(shelf, /New piece/);
  assert.match(shelf, new RegExp('href="#/practice/pieces/' + piece.id + '"'));
  const page = pieceHtml(practice.piece(piece.id), eventOf);
  assert.ok(page.indexOf('Second cut') < page.indexOf('Starting cut'), 'newest version first');
  assert.match(page, /Current/);
  assert.match(page, /Final/);
  // A version that is both current and final shows "Final" only (one word per row).
  practice.setFinal(piece.id, practice.piece(piece.id).currentVersionId);
  const both = pieceHtml(practice.piece(piece.id), eventOf);
  assert.match(both, /<strong>Final<\/strong>/);
  assert.doesNotMatch(both, /Current/);
  practice.setFinal(piece.id, piece.versions[0].id);
  assert.match(page, /Practice this/);
  assert.match(page, /New version/);
  assert.match(newPieceHtml(EVENTS, 'duo'), /id="pr-new-partner-box">/);
  assert.match(newPieceHtml(EVENTS, 'duo'), /maxlength="12"/);
  assert.match(newPieceHtml(EVENTS, 'duo'), /A code, not a name\./);
  assert.match(newPieceHtml(EVENTS, 'hi'), /id="pr-new-partner-box" hidden>/);
  assert.match(newPieceHtml(EVENTS, 'hi'), /value="First version"/);
  const all = [shelf, page, newPieceHtml(EVENTS, 'duo'), seasonSheetHtml(), homeHtml({ last: null, runs: [], names: names(practice), firstRun: true }),
    card('ready'), card('running'), card('stopped'), eventSheetHtml(EVENTS, 'hi', 420), pieceSheetHtml(practice.pieces(), null)].join('');
  assert.doesNotMatch(all, /<textarea/i);
});

// ---------- the picker row ----------
test('picker: the Practice row is on top for an empty search or "practice"; the first .pk-pick is still an event', () => {
  const rows = pickerRows(DATA);
  for (const q of ['', 'practice', 'Prac', 'PRACTICE room']) {
    const el = { html: pickerListHtml(pickerSections(rows, [], q, [])), insertAdjacentHTML(pos, h) { this.html = pos === 'afterbegin' ? h + this.html : this.html + h; } };
    mountPracticeRow(el, q);
    assert.ok(el.html.startsWith('<a class="pk-practice" href="#/practice">'), q);
    assert.match(el.html, /Practice on your own, with real signals\./);
    assert.doesNotMatch(/<a class="pk-practice"[^>]*>/.exec(el.html)[0], /pk-pick/);
    const first = /<button class="pk-pick" type="button" data-id="([^"]+)"/.exec(el.html);
    if (q === '' ) assert.ok(first && DATA.events.get(first[1]), 'the first button is an event');
  }
  for (const q of ['hi', 'poetry', 'pr']) assert.equal(practiceRowShows(q), false, q);
});

// ---------- the season file ----------
test('season: no rounds and one run gives a file with the run, its note only when ticked, never the draft', () => {
  const saved = [];
  const realDoc = globalThis.document, realCreate = URL.createObjectURL;
  globalThis.document = { createElement: () => ({ click() { saved.push(this); } }) };
  URL.createObjectURL = (blob) => blob;
  try {
    const { store } = seeded(1);
    createPracticeDraft(store).saveDraft(Object.assign(newDraft('hi', null), { note: 'draft words', timing: TIMING.stopped }));
    const toasts = [];
    const env = { store, rooms: () => [], data: DATA, now: () => NOW, ui: { toast: (m) => toasts.push(m) } };
    const plain = savePracticeSeasonFile(env, { includeComments: false, includeNotes: false });
    const withNotes = savePracticeSeasonFile(env, { includeComments: false, includeNotes: true });
    assert.ok(plain && withNotes, 'a practice-only file saves');
    assert.equal(saved.length, 2);
    assert.equal(plain.rounds.length, 0);
    assert.equal(plain.practice.runs.length, 1);
    const text = JSON.stringify(plain);
    assert.doesNotMatch(text, /Slow the ending/);
    assert.match(JSON.stringify(withNotes), /Slow the ending/);
    for (const f of [plain, withNotes]) { assert.doesNotMatch(JSON.stringify(f), /draft words|practiceDraft/); assert.equal('draft' in (f.practice || {}), false); }
    assert.ok(store.map.has(PRACTICE_KEY));
    assert.ok(toasts.every((t) => /downloads/.test(t)));
  } finally { globalThis.document = realDoc; URL.createObjectURL = realCreate; }
});

// ---------- keys ----------
test('keys: Space and M in the practice scope, and no clash', () => {
  assert.deepEqual(shortcutProblems(SHORTCUTS), []);
  const m = { code: 'KeyM', key: 'm', meta: false, ctrl: false, alt: false, shift: false };
  const space = { code: 'Space', key: ' ', meta: false, ctrl: false, alt: false, shift: false };
  assert.equal(keymap.keyAction(m, { scopes: ['global', 'practice'], focus: 'none' }), 'markSection');
  assert.equal(keymap.keyAction(m, { scopes: ['global'], focus: 'none' }), null);
  assert.equal(keymap.keyAction(m, { scopes: ['global', 'room'], focus: 'none' }), null);
  assert.equal(keymap.keyAction(space, { scopes: ['global', 'practice'], focus: 'none' }), 'startStop');
  assert.equal(keymap.keyAction(space, { scopes: ['global', 'practice'], focus: 'control' }), null, 'Space keeps its job on a button');
  assert.equal(keymap.keyAction(m, { scopes: ['global', 'practice'], focus: 'text' }), null, 'M types in the note');
  const block = SHORTCUTS.filter((s) => s.scope === 'practice');
  assert.deepEqual(block.map((s) => s.id), ['practiceStartStop', 'practiceMark']);
  assert.ok(block.every((s) => s.group === 'Practice' && s.single));
});
