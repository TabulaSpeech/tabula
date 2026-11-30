// Why: if My season or its file get the rounds wrong, leak names and comments without the tick, or write to storage, a judge loses trust in their year of judging or shares student data they never chose to share.
// Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadEventData } from '../js/data.js';
import { createRoom } from '../js/room.js';
import { dayOf } from '../js/rooms.js';
import { parse } from '../../core/season-file.js';
import { speechSeasonRounds, seasonCounts, groupByTournament, NO_TOURNAMENT } from './season.js';
import { seasonSaveHtml, saveSeasonFile } from './season-screen.js';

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
  assert.match(settings, /\$\{seasonSaveHtml\(\)\}/);
  assert.match(settings, /id === 'set-season'\) return saveSeasonFile\(env, \$\('#set-season-comments'\)\.checked\)/);
});

test('saveSeasonFile downloads a file that parse reads back, and says so', () => {
  const saved = [];
  const toasts = [];
  globalThis.document = { createElement: () => ({ click() {}, set href(v) {}, set download(v) { saved.push(v); } }), body: { appendChild() {}, removeChild() {} } };
  const oldURL = globalThis.URL, oldTimeout = globalThis.setTimeout;
  globalThis.setTimeout = () => 0; // the helper frees the file link later; the test does not wait for it
  globalThis.URL = Object.assign(function (...a) { return new oldURL(...a); }, oldURL, { createObjectURL: () => 'blob:x', revokeObjectURL() {} });
  try {
    const env = { rooms: () => [ranked(room('oo', { tournament: 'Lakeside' }))], data: DATA, now: () => DAY2, ui: { toast: (t) => toasts.push(t) } };
    const file = saveSeasonFile(env, false);
    assert.equal(saved[0], 'tabula-events-season-' + dayOf(DAY2) + '.json');
    assert.match(toasts[0], /in your downloads/);
    const back = parse(JSON.stringify(file));
    assert.equal(back.app, 'events');
    assert.equal(back.includesComments, false);
    assert.deepEqual(back.rounds[0].myRanks, ['B7', 'A12', 'C3']);
    assert.equal(saveSeasonFile({ rooms: () => [], data: DATA, now: () => DAY2, ui: { toast: (t) => toasts.push(t) } }, false), null);
    assert.match(toasts[1], /no rounds/);
  } finally { delete globalThis.document; globalThis.URL = oldURL; globalThis.setTimeout = oldTimeout; }
});

test('My season files never write storage or call the network', () => {
  for (const f of ['season.js', 'season-screen.js']) {
    const src = read(f);
    assert.doesNotMatch(src, /\b(fetch|XMLHttpRequest|WebSocket|sendBeacon|localStorage|sessionStorage|indexedDB)\b/, f);
    assert.doesNotMatch(src, /store\.set\(/, f);
  }
});
