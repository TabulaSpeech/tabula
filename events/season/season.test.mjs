// Why: if My season or its file get the rounds wrong, leak names and comments without the tick, or write to storage, a judge loses trust in their year of judging or shares student data they never chose to share.
// Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadEventData } from '../js/data.js';
import { createRoom } from '../js/room.js';
import { dayOf } from '../js/rooms.js';
import { parse, build } from '../../core/season-file.js';
import { speechSeasonRounds, seasonCounts, groupByTournament, NO_TOURNAMENT } from './season.js';
import { seasonSaveHtml, seasonHtml, openedHtml, createSeasonScreen } from './season-screen.js';
import { savePracticeSeasonFile } from '../practice/practice-file.js';
import { parseRoute, routeHash } from '../js/routes.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const DATA = await loadEventData(async (p) => JSON.parse(read('../' + p)));
const PROFILE = DATA.profiles.get('nsda-district');
const DAY1 = new Date(2026, 10, 14, 9).getTime(), DAY2 = new Date(2026, 10, 21, 9).getTime();
let n = 0;
const makeId = (p) => p + 'sea' + (++n);
function room(eventId, over, now = DAY1) {
  const r = createRoom({ event: DATA.events.get(eventId), profile: PROFILE, round: 'Round 1', now, makeId,
    entries: [{ code: 'A12', name: 'Sam Lee' }, { code: 'B7' }, { code: 'C3' }] });
  r.entries[0].comment = 'Clear thesis.';
  return Object.assign(r, over || {});
}
const ranked = (r) => { r.entries[0].rank = 2; r.entries[1].rank = 1; r.entries[2].rank = 3; return r; };

test('speechSeasonRounds gives codes only, ranks in order, newest first', () => {
  const rooms = [ranked(room('oo', { tournament: 'Lakeside' })), room('di', { tournament: 'Hill Classic' }, DAY2)];
  const rounds = speechSeasonRounds(rooms, DATA.events);
  assert.equal(rounds.length, 2);
  assert.equal(rounds[0].date, dayOf(DAY2));
  assert.equal(rounds[0].event, 'DI');
  assert.equal(rounds[0].myRanks, undefined, 'no ranks yet');
  assert.equal(rounds[1].app, 'events');
  assert.deepEqual(rounds[1].myRanks, ['B7', 'A12', 'C3']);
  assert.equal(rounds[1].competitors, 3);
  assert.doesNotMatch(JSON.stringify(rounds), /Sam Lee|Clear thesis/);
});

test('speechSeasonRounds adds names and comments only when asked', () => {
  const [r] = speechSeasonRounds([room('oo')], DATA.events, { includeComments: true });
  assert.deepEqual(r.comments[0], { code: 'A12', name: 'Sam Lee', text: 'Clear thesis.' });
});

test('seasonCounts counts per event, per tournament and per app', () => {
  const rounds = [
    { app: 'events', date: '2026-11-21', tournament: 'Lakeside', event: 'OO', round: 'R1' },
    { app: 'events', date: '2026-11-21', tournament: 'Lakeside', event: 'OO', round: 'R2' },
    { app: 'debate', date: '2026-10-02', event: 'LD', round: 'R1' },
  ];
  const c = seasonCounts(rounds);
  assert.equal(c.rounds, 3);
  assert.deepEqual(c.byEvent, [{ label: 'OO', n: 2 }, { label: 'LD', n: 1 }]);
  assert.deepEqual(c.byTournament, [{ label: 'Lakeside', n: 2 }, { label: NO_TOURNAMENT, n: 1 }]);
  assert.deepEqual(c.apps, [{ label: 'Speech Events', n: 2 }, { label: 'Tabula Debate', n: 1 }]);
  assert.deepEqual(seasonCounts(null), { rounds: 0, byEvent: [], byTournament: [], apps: [] });
});

test('groupByTournament folds rounds, newest tournament first', () => {
  const g = groupByTournament([
    { date: '2026-10-02', tournament: 'Fall', event: 'LD', round: 'R1' },
    { date: '2026-11-21', tournament: 'Lakeside', event: 'OO', round: 'R1' },
    { date: '2026-10-03', tournament: 'Fall', event: 'LD', round: 'R2' },
  ]);
  assert.deepEqual(g.map((x) => [x.tournament, x.first, x.last, x.rounds.length]), [['Lakeside', '2026-11-21', '2026-11-21', 1], ['Fall', '2026-10-02', '2026-10-03', 2]]);
  assert.equal(g[1].rounds[0].round, 'R2');
});

test('Save my season file: the Settings part has the button, the tick off, and says codes only', () => {
  const html = seasonSaveHtml();
  assert.match(html, /id="set-season"[^>]*>Save my season file</);
  assert.match(html, /<input type="checkbox" id="set-season-comments">/);
  assert.doesNotMatch(html, /checked/);
  assert.match(html, /Codes only/);
  const settings = read('../js/settings-screen.js');
  // Settings pages: "Save my season file" on Your rounds opens a sheet that holds this part.
  assert.match(settings, /openPanel\('Save my season file', seasonSaveHtml\(\)/);
  // CHANGED 2026-12-07 because Settings now saves the season file with this device's practice too (savePracticeSeasonFile); the comments tick still drives includeComments. Old line:
  // assert.match(settings, /id === 'set-season'\) \{ const f = saveSeasonFile\(env, \$\('#set-season-comments'\)\.checked\);/);
  assert.match(settings, /id === 'set-season'\) \{ const f = savePracticeSeasonFile\(env, \{ includeComments: \$\('#set-season-comments'\)\.checked, includeNotes: false \}\);/);
});

// CHANGED 2026-12-07 because saveSeasonFile was removed (Settings uses savePracticeSeasonFile, which also writes practice); the same checks now run through it with no practice on the device. Old line:
//   test('saveSeasonFile downloads a file that parse reads back, and says so', () => {
test('the season file save downloads a file that parse reads back, and says so', () => {
  const saved = [];
  const toasts = [];
  globalThis.document = { createElement: () => ({ click() {}, set href(v) {}, set download(v) { saved.push(v); } }), body: { appendChild() {}, removeChild() {} } };
  const oldURL = globalThis.URL, oldTimeout = globalThis.setTimeout;
  globalThis.setTimeout = () => 0; // the helper frees the file link later; the test does not wait for it
  globalThis.URL = Object.assign(function (...a) { return new oldURL(...a); }, oldURL, { createObjectURL: () => 'blob:x', revokeObjectURL() {} });
  try {
    // A device with no practice saved: the store answers every read with its default.
    const store = { get: (k, d) => d, set: () => true, del: () => true };
    const env = { rooms: () => [ranked(room('oo', { tournament: 'Lakeside' }))], data: DATA, now: () => DAY2, ui: { toast: (t) => toasts.push(t) }, store };
    // CHANGED 2026-12-07 because saveSeasonFile was removed. Old line:
    //   const file = saveSeasonFile(env, false);
    const file = savePracticeSeasonFile(env, { includeComments: false });
    assert.equal(saved[0], 'tabula-events-season-' + dayOf(DAY2) + '.json');
    assert.match(toasts[0], /in your downloads/);
    const back = parse(JSON.stringify(file));
    assert.equal(back.app, 'events');
    assert.equal(back.includesComments, false);
    assert.deepEqual(back.rounds[0].myRanks, ['B7', 'A12', 'C3']);
    // CHANGED 2026-12-07 because saveSeasonFile was removed and the empty toast now says "There is nothing to save yet.". Old lines:
    //   assert.equal(saveSeasonFile({ rooms: () => [], data: DATA, now: () => DAY2, ui: { toast: (t) => toasts.push(t) } }, false), null);
    //   assert.match(toasts[1], /no rounds/);
    assert.equal(savePracticeSeasonFile({ rooms: () => [], data: DATA, now: () => DAY2, ui: { toast: (t) => toasts.push(t) }, store }, { includeComments: false }), null);
    assert.match(toasts[1], /nothing to save/);
  } finally { delete globalThis.document; globalThis.URL = oldURL; globalThis.setTimeout = oldTimeout; }
});

test('My season files never write storage or call the network', () => {
  for (const f of ['season.js', 'season-screen.js']) {
    const src = read(f);
    assert.doesNotMatch(src, /\b(fetch|XMLHttpRequest|WebSocket|sendBeacon|localStorage|sessionStorage|indexedDB)\b/, f);
    assert.doesNotMatch(src, /store\.set\(/, f);
  }
});

// ---------- the My season page ----------

const R = (over) => Object.assign({ app: 'events', date: '2026-11-21', tournament: 'Lakeside', event: 'OO', round: 'Round 1', competitors: 6, state: 'Copied', myRanks: ['A1', 'B2'] }, over || {});

test('the page shows the summary and the main action first, and folds the rest', () => {
  const html = seasonHtml({ rounds: [R(), R({ round: 'Round 2' }), R({ tournament: 'Fall', date: '2026-10-02', event: 'DI' })], opened: [] });
  const head = html.indexOf('id="sea-sum"'), open = html.indexOf('id="sea-open"'), counts = html.indexOf('sea-counts'), groups = html.indexOf('sea-group'), save = html.indexOf('sea-save');
  assert.ok(head > 0 && head < open && open < counts && counts < groups && groups < save, 'order: summary, open, counts, tournaments, save');
  assert.match(html, /<strong>3 rounds<\/strong> · 2 tournaments · 2 events/);
  assert.doesNotMatch(html, /<details[^>]*\bopen\b/, 'every fold starts closed');
  assert.match(html, /<details class="sea-ranks"><summary>My ranks<\/summary><ol><li>A1<\/li><li>B2<\/li><\/ol>/);
  assert.ok(html.indexOf('Lakeside') < html.indexOf('Fall'), 'newest tournament first');
  assert.match(html, /2026-10-02/);
});

test('the app pill shows on rows only when both apps are on the page', () => {
  const one = seasonHtml({ rounds: [R(), R({ round: 'Round 2' })], opened: [] });
  assert.doesNotMatch(one, /pill outline/);
  assert.doesNotMatch(one, /sea-apps/);
  const both = seasonHtml({ rounds: [R(), R({ app: 'debate', event: 'LD', myRanks: undefined })], opened: [{ app: 'debate', savedAt: '2026-11-30T00:00:00Z', rounds: [R({ app: 'debate' })], includesComments: false }] });
  assert.equal((both.match(/pill outline/g) || []).length, 2);
  assert.match(both, /Speech Events 1 · Tabula Debate 1/);
  assert.match(both, /Codes only\. An opened file has no names or comments\./);
  assert.doesNotMatch(both, /sea-save-comments/);
});

test('the opened files list folds once there are more than 2', () => {
  const f = { app: 'debate', savedAt: '2026-11-30T00:00:00Z', rounds: [R()], name: 'a.json' };
  assert.doesNotMatch(openedHtml([f, f]), /<details/);
  assert.match(openedHtml([f, f, f]), /<details class="fold sea-files-fold">[\s\S]*Opened files[\s\S]*>3</);
  assert.match(openedHtml([f]), /aria-label="Remove a\.json from this page"/);
});

test('an empty season says so and offers only the open action', () => {
  const html = seasonHtml({ rounds: [], opened: [] });
  assert.match(html, /No rounds yet\./);
  assert.match(html, /id="sea-open"/);
  assert.doesNotMatch(html, /sea-counts|sea-group|sea-save/);
});

test('text from an opened file is escaped', () => {
  const html = seasonHtml({ rounds: [R({ tournament: '<img src=x onerror=alert(1)>', myRanks: ['<b>'] })], opened: [] });
  assert.doesNotMatch(html, /<img|<b>/);
});

test('#/season is a route, reached from History, and the page is wired in', () => {
  assert.deepEqual(parseRoute('#/season'), { screen: 'season', id: null });
  assert.equal(routeHash('season'), '#/season');
  assert.match(read('../js/history-screen.js'), /<a href="#\/season">/);
  assert.match(read('../js/app.js'), /screens\.season = createSeasonScreen\(env\)/);
  assert.match(read('../index.html'), /<link rel="stylesheet" href="season\/season\.css">/);
});

// A tiny stand-in for the page box: enough DOM for the screen to draw, open a file and remove it.
function fakeEl() {
  const el = { innerHTML: '', handlers: {}, files: null, value: 'x',
    addEventListener(t, f) { this.handlers[t] = f; }, removeEventListener(t) { delete this.handlers[t]; },
    querySelector: (s) => (s === '#sea-file' ? el.input : { focus() {}, click() {}, checked: false }) };
  el.input = { id: 'sea-file', files: null, value: '' };
  return el;
}

test('the page opens a season file into memory, shows a clear error for a bad one, and drops files on leave', async () => {
  const el = fakeEl();
  const toasts = [];
  const env = { el, data: DATA, now: () => DAY2, rooms: () => [ranked(room('oo', { tournament: 'Lakeside' }))], ui: { toast: (t) => toasts.push(t) } };
  const s = createSeasonScreen(env);
  s.show();
  assert.match(el.innerHTML, /<strong>1 round<\/strong>/);
  const debateFile = JSON.stringify({ kind: 'tabula-season', version: 1, app: 'debate', savedAt: '2026-11-30T00:00:00Z', rounds: [{ app: 'debate', date: '2026-10-02', tournament: 'Fall', event: 'LD', round: 'R1', competitors: 2, state: 'Done' }] });
  el.input.files = [{ name: 'debate.json', text: async () => debateFile }];
  await el.handlers.change({ target: el.input });
  assert.match(el.innerHTML, /<strong>2 rounds<\/strong>/);
  assert.match(el.innerHTML, /Tabula Debate/);
  assert.match(toasts.at(-1), /Opened 1 round from Tabula Debate/);
  el.input.files = [{ name: 'bad.json', text: async () => '{"kind":"backup"}' }];
  await el.handlers.change({ target: el.input });
  assert.match(el.innerHTML, /role="alert"[\s\S]*backup file, not a season file/);
  assert.match(el.innerHTML, /<strong>2 rounds<\/strong>/, 'a bad file leaves the opened ones alone');
  el.handlers.click({ target: { closest: () => ({ id: '', dataset: { unopen: '0' } }) } });
  assert.match(el.innerHTML, /<strong>1 round<\/strong>/);
  el.input.files = [{ name: 'debate.json', text: async () => debateFile }];
  await el.handlers.change({ target: el.input });
  s.hide();
  s.show();
  assert.match(el.innerHTML, /<strong>1 round<\/strong>/, 'opened files are gone after leaving the page');
});

test('tournament names that differ only in case fold and count as one; a real "No tournament" stays apart', () => {
  const rounds = [
    { app: 'events', date: '2026-11-21', tournament: 'Lakeside', event: 'OO', round: 'R1' },
    { app: 'debate', date: '2026-11-22', tournament: 'lakeside', event: 'LD', round: 'R1' },
    { app: 'debate', date: '2026-10-01', tournament: 'No tournament', event: 'LD', round: 'R1' },
    { app: 'debate', date: '2026-10-01', event: 'LD', round: 'R2' },
  ];
  assert.deepEqual(groupByTournament(rounds).map((g) => [g.tournament, g.rounds.length]), [['Lakeside', 2], ['No tournament', 1], ['No tournament', 1]]);
  assert.deepEqual(seasonCounts(rounds).byTournament[0], { label: 'Lakeside', n: 2 });
});

test('opening this device\'s own file shows each round once, even with a long or odd tournament name', async () => {
  const el = fakeEl();
  const long = 'L'.repeat(150) + '\nInvitational';
  const env = { el, data: DATA, now: () => DAY2, rooms: () => [ranked(room('oo', { tournament: long }))], ui: { toast() {} } };
  const s = createSeasonScreen(env);
  s.show();
  const own = JSON.stringify(build(speechSeasonRounds(env.rooms(), DATA.events), { app: 'events', now: DAY2 }));
  el.input.files = [{ name: 'own.json', text: async () => own }];
  await el.handlers.change({ target: el.input });
  assert.match(el.innerHTML, /<strong>1 round<\/strong>/);
});

test('two files opened quickly both stay; a too-big file is refused before it is read', async () => {
  const el = fakeEl();
  const env = { el, data: DATA, now: () => DAY2, rooms: () => [], ui: { toast() {} } };
  const s = createSeasonScreen(env);
  s.show();
  const file = (event) => JSON.stringify({ kind: 'tabula-season', version: 1, app: 'debate', rounds: [{ date: '2026-10-02', tournament: 'Fall', event, round: 'R1' }] });
  let release;
  const slow = new Promise((r) => { release = r; });
  el.input.files = [{ name: 'a.json', text: async () => { await slow; return file('LD'); } }];
  const first = el.handlers.change({ target: el.input });
  el.input.files = [{ name: 'b.json', text: async () => file('PF') }];
  await el.handlers.change({ target: el.input });
  release();
  await first;
  assert.match(el.innerHTML, /<strong>2 rounds<\/strong>/);
  let read = false;
  el.input.files = [{ name: 'big.json', size: 6 * 1024 * 1024, text: async () => { read = true; return ''; } }];
  await el.handlers.change({ target: el.input });
  assert.equal(read, false);
  assert.match(el.innerHTML, /too big/);
});
