// Why: if the season file leaks names or comments by default, or reads a foreign or broken file as a season, a judge shares student data they never chose to share, or sees a wrong year of judging.
// Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build, parse, mergeRounds, fileName, appLabel, SeasonFileError, SEASON_KIND, SEASON_VERSION, MAX_ROUNDS } from './season-file.js';

const NOW = Date.UTC(2026, 10, 30, 15, 0, 0);
const round = (over = {}) => Object.assign({
  app: 'events', date: '2026-11-14', tournament: 'Lakeside Invitational', event: 'OO', round: 'Round 1', flight: 'A', level: 'Prelim',
  competitors: 3, myRanks: ['A12', 'B7', 'C3'], state: 'Copied',
  comments: [{ code: 'A12', name: 'Sam Lee', text: 'Clear thesis.' }],
}, over);

test('build makes the plain shape with codes only by default', () => {
  const f = build([round()], { app: 'events', now: NOW });
  assert.equal(f.kind, SEASON_KIND);
  assert.equal(f.version, SEASON_VERSION);
  assert.equal(f.app, 'events');
  assert.equal(f.savedAt, '2026-11-30T15:00:00.000Z');
  assert.equal(f.includesComments, false);
  assert.deepEqual(f.rounds, [{ app: 'events', date: '2026-11-14', tournament: 'Lakeside Invitational', event: 'OO', round: 'Round 1', flight: 'A', level: 'Prelim', competitors: 3, myRanks: ['A12', 'B7', 'C3'], state: 'Copied' }]);
  const json = JSON.stringify(f);
  assert.doesNotMatch(json, /Sam Lee/);
  assert.doesNotMatch(json, /Clear thesis/);
});

test('build keeps names and comments only when includeComments is true', () => {
  assert.equal(build([round()], { app: 'events', now: NOW, includeComments: 'yes' }).rounds[0].comments, undefined);
  const f = build([round()], { app: 'events', now: NOW, includeComments: true });
  assert.equal(f.includesComments, true);
  assert.deepEqual(f.rounds[0].comments, [{ code: 'A12', name: 'Sam Lee', text: 'Clear thesis.' }]);
});

test('build drops a round with no real date or no event, and sorts newest first', () => {
  const f = build([
    round({ date: '2026-02-30' }), round({ date: 'soon' }), round({ event: '' }), null, 'x',
    round({ date: '2026-10-01', round: 'Round 2' }), round({ date: '2026-11-20' }),
  ], { app: 'events', now: NOW });
  assert.deepEqual(f.rounds.map((r) => r.date), ['2026-11-20', '2026-10-01']);
});

test('build cleans odd values: line breaks, bad counts, empty ranks, unknown fields', () => {
  const f = build([round({ tournament: 'Lake\nside', competitors: -4, myRanks: ['', 7, null], secret: 'x', flight: '' })], { app: 'debate', now: NOW });
  const r = f.rounds[0];
  assert.equal(r.tournament, 'Lake side');
  assert.equal(r.competitors, 0);
  assert.deepEqual(r.myRanks, ['7']);
  assert.equal(r.secret, undefined);
  assert.equal('flight' in r, false);
  assert.equal(r.app, 'events');
  assert.equal(build([round({ app: 'BAD APP' })], { app: 'debate' }).rounds[0].app, 'debate');
});

test('build refuses a missing app id', () => {
  assert.throws(() => build([], {}), TypeError);
  assert.throws(() => build([], { app: 'Has Space' }), TypeError);
});

test('parse reads back what build makes', () => {
  const f = build([round(), round({ date: '2026-09-12', event: 'LD', app: 'debate', myRanks: undefined })], { app: 'events', now: NOW, includeComments: true });
  const p = parse(JSON.stringify(f, null, 2));
  assert.equal(p.app, 'events');
  assert.equal(p.savedAt, f.savedAt);
  assert.equal(p.includesComments, true);
  assert.deepEqual(p.rounds, f.rounds);
});

test('parse strips comments from a file that does not say it holds them', () => {
  const f = build([round()], { app: 'events', now: NOW, includeComments: true });
  f.includesComments = false;
  assert.equal(parse(JSON.stringify(f)).rounds[0].comments, undefined);
});

test('parse gives a clear error for a bad or foreign file', () => {
  const msg = (t) => { try { parse(t); } catch (e) { assert.ok(e instanceof SeasonFileError, String(e)); return e.message; } assert.fail('no error'); };
  assert.match(msg(''), /empty/);
  assert.match(msg(undefined), /empty/);
  assert.match(msg('{not json'), /not a season file/);
  assert.match(msg('[1,2]'), /not a season file/);
  assert.match(msg(JSON.stringify({ app: 'tabula-events', kind: 'backup', version: 1, storage: {} })), /backup file/);
  assert.match(msg(JSON.stringify({ app: 'tabula', kind: 'tabula-round', version: 1 })), /not a season file/);
  const good = build([round()], { app: 'events', now: NOW });
  assert.match(msg(JSON.stringify(Object.assign({}, good, { version: SEASON_VERSION + 1 }))), /newer version/);
  assert.match(msg(JSON.stringify(Object.assign({}, good, { version: '1' }))), /no version/);
  assert.match(msg(JSON.stringify(Object.assign({}, good, { app: '' }))), /which app/);
  assert.match(msg(JSON.stringify(Object.assign({}, good, { rounds: {} }))), /no list of rounds/);
  assert.match(msg(JSON.stringify(Object.assign({}, good, { rounds: new Array(MAX_ROUNDS + 1).fill(0) }))), /more rounds/);
  assert.match(msg(' '.repeat(5 * 1024 * 1024 + 1)), /too big/);
});

test('parse leaves out one damaged round and opens the rest', () => {
  const good = build([round()], { app: 'events', now: NOW });
  good.rounds.push({ date: 12, event: { x: 1 } }, 'junk');
  const p = parse(JSON.stringify(good));
  assert.equal(p.rounds.length, 1);
});

test('mergeRounds merges by date and shows the same round once', () => {
  const mine = build([round(), round({ date: '2026-10-03', event: 'DI' })], { app: 'events', now: NOW }).rounds;
  const file = parse(JSON.stringify(build([round(), round({ app: 'debate', event: 'LD', date: '2026-11-01', myRanks: undefined, competitors: 2 })], { app: 'debate', now: NOW }))).rounds;
  const all = mergeRounds(mine, file);
  assert.deepEqual(all.map((r) => r.date + ' ' + r.event), ['2026-11-14 OO', '2026-11-01 LD', '2026-10-03 DI']);
  assert.equal(all[0], mine[0]);
  assert.deepEqual(mergeRounds(null, [null, {}]), []);
});

test('fileName and appLabel', () => {
  assert.equal(fileName('events', '2026-11-30T10:00:00Z'), 'tabula-events-season-2026-11-30.json');
  assert.equal(fileName('../x', '2026-11-30'), 'tabula-app-season-2026-11-30.json');
  assert.equal(appLabel('debate'), 'Tabula Debate');
  assert.equal(appLabel('events'), 'Speech Events');
  assert.equal(appLabel('other'), 'other');
});

test('the module stays pure: no DOM, no storage, no network', () => {
  const src = readFileSync(new URL('./season-file.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /\b(fetch|XMLHttpRequest|WebSocket|sendBeacon|localStorage|sessionStorage|indexedDB|document\.)\b/);
  assert.doesNotMatch(src, /^\s*import\b/m);
});

test('a non-text app or a date with junk after it never gets in', () => {
  const good = build([round()], { app: 'events', now: NOW });
  const bad = Object.assign({}, good, { rounds: [Object.assign({}, good.rounds[0], { app: ['debate'] }), Object.assign({}, good.rounds[0], { app: ['x'], round: 'Round 2' })] });
  const p = parse(JSON.stringify(bad));
  assert.deepEqual(p.rounds.map((r) => r.app), ['events', 'events']);
  assert.throws(() => parse(JSON.stringify(Object.assign({}, good, { app: ['events'] }))), SeasonFileError);
  assert.throws(() => build([], { app: ['events'] }), TypeError);
  assert.equal(build([round({ date: '2026-10-02junk' })], { app: 'events' }).rounds.length, 0);
});
