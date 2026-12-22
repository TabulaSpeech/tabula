// Why: a wrong ballot body sends a private note, a name or another entry's rank to a student.
// Speech Events: a team round opened with a code (events/js/round-code.js). Fictional data only. Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { loadEventData } from './js/data.js';
import { removedWords, teamsFrom, readTeams, codeFrom, codeToSend, roomOptsFromOpen, teamRoom, reopenedRoom, ballotBody, errorText, isOff, roundCall,
  sweepRoundCodes, sendByAt, takeProgram, createRoundCode, signedInCookie, TEXT, CODES_KEY, MARK_FIELD, NO_NAME, ROUND_LABEL, DAY_MS } from './js/round-code.js';
import { ROOMS_KEY, CARDS_KEY, DEVICE_ONLY_KEYS, ROUND_CODES_KEY } from './js/store.js';
import { summaryHtml, commentsStageHtml } from './js/review-screen.js';
import { makeBackup, restoreItems } from './js/settings.js';
import { sessionMarkOf } from '../core/assigned.js';

const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
const DATA = await loadEventData(async (p) => JSON.parse(read(p)));
const NOW = Date.parse('2026-12-21T15:00:00Z');
let seq = 0;
const mk = (p) => (p || '') + 'id' + (++seq);
const reply = (o = {}) => ({ id: 'round-0001', at: NOW, event: 'oo', ballotCount: 3, studentCount: 4,
  entries: [{ entry: 1, names: ['Avery Sample'] }, { entry: 2, names: ['Blake Sample'] }, { entry: 4, names: ['Casey Sample'] }], ...o });
// The server's profile shape: no top-level id; account_mark names the account.
const PROFILE = { displayName: 'Sample Judge', paradigm: '', account_mark: 'm'.repeat(32), programs: [{ id: 'team-0001', name: 'Sample High', role: 'judge', practiceSend: false, speechSend: true }] };
const MARK = sessionMarkOf(PROFILE);
// A room from a reply, with ranks and comments as a judge would give them.
function judged(o = {}) {
  const out = roomOptsFromOpen(reply(o.reply), DATA, NOW);
  const room = teamRoom(out.opts, 'team-0001', MARK, mk);
  room.entries = room.entries.map((e, i) => ({ ...e, rank: String(i + 1), comment: 'Comment ' + e.code + '.', privateNote: 'SENTINEL-PRIVATE', tags: ['SENTINEL-TAG'], commentSource: 'SENTINEL-SOURCE' }));
  room.reasonForRank = 'SENTINEL-REASON';
  room.tournament = 'SENTINEL-TOURNAMENT';
  return room;
}

// Why: the feature is off for every answer but a 200 whose team entry says speechSend true.
test('teams: only speechSend === true turns a team on; no key, false, 401, 500 and a timeout are off', async () => {
  assert.deepEqual(teamsFrom({ state: 'in', profile: PROFILE }), [{ id: 'team-0001', name: 'Sample High' }]);
  assert.deepEqual(teamsFrom({ state: 'in', profile: { programs: [{ id: 'team-0001' }] } }), []);
  assert.deepEqual(teamsFrom({ state: 'in', profile: { programs: [{ id: 'team-0001', speechSend: false }] } }), []);
  assert.deepEqual(teamsFrom({ state: 'in', profile: { programs: [{ id: 'team-0001', speechSend: 'true' }] } }), []);
  assert.deepEqual(teamsFrom({ state: 'in', profile: { programs: [{ id: 'team-0001', speechSend: 1 }] } }), []);
  assert.deepEqual(teamsFrom({ state: 'in', cached: true, profile: PROFILE }), [], 'a cached profile is off');
  const answer = (status, body) => async () => ({ status, json: async () => body });
  assert.deepEqual(teamsFrom(await readTeams(answer(200, PROFILE))), [{ id: 'team-0001', name: 'Sample High' }]);
  assert.deepEqual(teamsFrom(await readTeams(answer(401, {}))), []);
  assert.deepEqual(teamsFrom(await readTeams(answer(500, PROFILE))), []);
  const timeout = async (url, o) => { assert.ok(o.signal, 'the read has a time limit'); throw Object.assign(new Error('timeout'), { name: 'TimeoutError' }); };
  assert.deepEqual(await readTeams(timeout), { state: 'unknown' });
  assert.deepEqual(teamsFrom(await readTeams(timeout)), []);
  assert.equal(signedInCookie('a=1; tabula_si=1'), true);
  assert.equal(signedInCookie('tabula_si=0; x_tabula_si=1'), false);
});

// Why: a pasted code with spaces, dashes or a link must open the right round, and two codes must open none.
test('codeFrom: 8 code characters, or two runs of 4 split by a hyphen or a space', () => {
  assert.equal(codeFrom('kqxwmrtz'), 'KQXWMRTZ');
  assert.equal(codeFrom('KQXW-MRTZ'), 'KQXWMRTZ');
  assert.equal(codeFrom('KQXW MRTZ'), 'KQXWMRTZ');
  assert.equal(codeFrom('Code: KQXW-MRTZ.'), 'KQXWMRTZ');
  assert.equal(codeFrom('KQXW--MRTZ'), '');
  assert.equal(codeFrom('KQXWMRTZ and HJKMNPQR'), '');
  assert.equal(codeFrom('KQXWMRT0'), '', '0 is not a code character');
  assert.equal(codeFrom(''), '');
  assert.equal(codeToSend('ABCD1234'), 'ABCD1234', '8 other characters go as typed, so the server can answer');
  assert.equal(codeToSend('abc'), '');
});

// Why: the room must hold the round's entries as the server numbers them, so each result reaches its own student.
test('open: gaps, Duo names, missing names, 30 entries, place, and the events that cannot open', () => {
  const out = roomOptsFromOpen(reply({ place: 'Room 214' }), DATA, NOW);
  const room = teamRoom(out.opts, 'team-0001', MARK, mk);
  assert.deepEqual(room.entries.map((e) => e.code), ['1', '2', '4']);
  assert.deepEqual(Object.values(room.teamRound.map), [1, 2, 4]);
  assert.equal(room.round, ROUND_LABEL);
  assert.equal(out.opts.place, 'Room 214');
  assert.equal(roomOptsFromOpen(reply(), DATA, NOW).opts.place, '', 'no place, no label');
  assert.equal(roomOptsFromOpen(reply({ place: 'P'.repeat(60) }), DATA, NOW).opts.place, 'P'.repeat(40), 'the place is cut at the card room limit (40)');
  assert.deepEqual(Object.keys(room.teamRound).sort(), ['at', 'count', 'event', 'map', 'owner', 'programId', 'roundId']);
  assert.deepEqual(room.teamRound.count, { n: 3, of: 4 });
  assert.equal(JSON.stringify(room.teamRound).includes('Sample'), false, 'no names in the mark');
  const duo = teamRoom(roomOptsFromOpen(reply({ event: 'duo', entries: [{ entry: 1, names: ['Avery Sample', null] }, { entry: 2, names: [null, null] }] }), DATA, NOW).opts, 'team-0001', MARK, mk);
  assert.match(duo.entries[0].name, /Avery Sample/);
  assert.match(duo.entries[0].name, new RegExp(NO_NAME));
  assert.equal(duo.entries[1].name.split(NO_NAME).length - 1, 2, 'both performers of the pair read the line');
  const solo = teamRoom(roomOptsFromOpen(reply({ entries: [{ entry: 3, names: [null] }] }), DATA, NOW).opts, 'team-0001', MARK, mk);
  assert.equal(solo.entries[0].name, NO_NAME);
  const thirty = Array.from({ length: 30 }, (_, i) => ({ entry: i + 1, names: ['Student ' + (i + 1)] }));
  const big = teamRoom(roomOptsFromOpen(reply({ entries: thirty }), DATA, NOW).opts, 'team-0001', MARK, mk);
  assert.equal(big.entries.length, 30);
  assert.equal(roomOptsFromOpen(reply({ entries: [...thirty, { entry: 31, names: ['x'] }] }), DATA, NOW).err, TEXT.couldNotOpen);
  assert.equal(roomOptsFromOpen(reply({ event: 'congress' }), DATA, NOW).err, TEXT.cantOpen);
  assert.equal(roomOptsFromOpen(reply({ event: 'not-an-event' }), DATA, NOW).err, TEXT.cantOpen);
  assert.equal(roomOptsFromOpen(reply({ entries: [{ entry: 1, names: [] }, { entry: 1, names: [] }] }), DATA, NOW).err, TEXT.couldNotOpen);
  assert.equal(roomOptsFromOpen(reply({ at: '2026-12-21T15:00:00Z' }), DATA, NOW).err, TEXT.couldNotOpen, 'the time is epoch ms only');
});

// Why: a second Open of the same round must reuse the room and keep what the judge typed, with the map of the round now.
test('open again: the same round keeps the judge\'s work; a number that left goes and a new one comes', () => {
  const room = judged();
  const again = reopenedRoom(room, roomOptsFromOpen(reply({ entries: [{ entry: 1, names: ['Avery Sample'] }, { entry: 4, names: ['Casey Sample'] }, { entry: 5, names: ['Drew Sample'] }] }), DATA, NOW).opts);
  assert.equal(again.id, room.id);
  assert.deepEqual(Object.values(again.teamRound.map).sort(), [1, 4, 5]);
  assert.equal(again.entries.find((e) => again.teamRound.map[e.id] === 1).comment, 'Comment 1.');
  assert.equal(again.entries.find((e) => again.teamRound.map[e.id] === 5).comment, null);
  assert.equal(again.entries.length, 3);
});

// Why: only the program, the code, one result per entry and showName may leave the device.
test('ballot body: exact keys; no private note, tag, name, reason, source, title, tournament or round id', () => {
  const room = judged();
  room.title = 'SENTINEL-TITLE';
  room.entries[0].name = 'SENTINEL-NAME';
  room.entries[0].title = 'SENTINEL-PIECE';
  const out = ballotBody(room, { programId: 'team-0001', code: 'KQXWMRTZ', showName: false });
  assert.deepEqual(Object.keys(out.body).sort(), ['code', 'programId', 'results', 'showName']);
  for (const r of out.body.results) assert.deepEqual(Object.keys(r).sort(), ['comment', 'entry', 'rank']);
  assert.deepEqual(out.body.results, [{ entry: 1, rank: 1, comment: 'Comment 1.' }, { entry: 2, rank: 2, comment: 'Comment 2.' }, { entry: 4, rank: 3, comment: 'Comment 4.' }]);
  for (const s of ['SENTINEL', 'Sample', 'round-0001', room.id, room.entries[0].id]) assert.equal(out.text.includes(s), false, s);
  assert.equal(out.bytes, new TextEncoder().encode(out.text).length);
  assert.equal(ballotBody(room, { programId: 'team-0001', code: 'KQXWMRTZ', showName: true }).body.showName, true);
});

// Why: a judge may recode an entry on the room screen; the result must still reach the student the server numbered.
test('ballot body: results go by the map, never by the room codes; an added or removed entry is refused', () => {
  const room = judged();
  room.entries[0] = { ...room.entries[0], code: '4' };
  room.entries[2] = { ...room.entries[2], code: '1' };
  assert.deepEqual(ballotBody(room, { programId: 'p', code: 'c' }).body.results.map((r) => [r.entry, r.comment]), [[1, 'Comment 1.'], [2, 'Comment 2.'], [4, 'Comment 4.']]);
  assert.equal(ballotBody({ ...room, entries: room.entries.slice(1) }, {}).err, TEXT.changed);
  assert.equal(ballotBody({ ...room, entries: [...room.entries, { ...room.entries[0], id: 'e-new' }] }, {}).err, TEXT.changed);
});

// Why: a rank the server cannot read, or a no show with a rank, would give a student the wrong place.
test('ballot body: no-show and unranked send null; ranks run 1..k; a long comment is refused', () => {
  const room = judged();
  room.entries[1] = { ...room.entries[1], status: 'noShow', rank: '2' };
  room.entries[2] = { ...room.entries[2], rank: '2' };
  assert.deepEqual(ballotBody(room, {}).body.results.map((r) => r.rank), [1, null, 2]);
  room.entries[2] = { ...room.entries[2], rank: '' };
  assert.deepEqual(ballotBody(room, {}).body.results.map((r) => r.rank), [1, null, null]);
  room.entries[2] = { ...room.entries[2], rank: '3' };
  assert.equal(ballotBody(room, {}).err, TEXT.ranks, 'a gap');
  room.entries[2] = { ...room.entries[2], rank: '1' };
  assert.equal(ballotBody(room, {}).err, TEXT.ranks, 'a tie');
  room.entries[2] = { ...room.entries[2], rank: '2', comment: 'x'.repeat(10001) };
  assert.equal(ballotBody(room, {}).err, TEXT.tooLongOne(4));
  room.entries[2] = { ...room.entries[2], comment: '  ' + 'x'.repeat(10000) + '  ' };
  assert.equal(ballotBody(room, {}).body.results[2].comment.length, 10000, 'trimmed first');
});

// Why: the server counts each comment in UTF-16 units after trim and refuses more than 1 MiB of JSON; a comment the
// device lets through must never come back as a refused ballot.
test('ballot body: comments count in UTF-16 units; 30 long comments that escape in JSON are refused by bytes', () => {
  const one = teamRoom(roomOptsFromOpen(reply({ entries: [{ entry: 1, names: ['S'] }] }), DATA, NOW).opts, 'team-0001', MARK, mk);
  const withComment = (c) => ({ ...one, entries: [{ ...one.entries[0], rank: '1', comment: c }] });
  assert.equal(ballotBody(withComment('\u{20000}'.repeat(5000)), {}).err, undefined, '5,000 characters outside the basic plane are 10,000 units: at the edge');
  assert.equal(ballotBody(withComment('\u{20000}'.repeat(5000) + 'x'), {}).err, TEXT.tooLongOne(1));
  assert.equal(ballotBody(withComment('\u{20000}'.repeat(10000)), {}).err, TEXT.tooLongOne(1), 'an emoji or such a character counts as two');
  const thirty = Array.from({ length: 30 }, (_, i) => ({ entry: i + 1, names: ['S' + i] }));
  const room = teamRoom(roomOptsFromOpen(reply({ entries: thirty }), DATA, NOW).opts, 'team-0001', MARK, mk);
  const fill = (c) => ({ ...room, entries: room.entries.map((e, i) => ({ ...e, rank: String(i + 1), comment: c })) });
  const cjk = ballotBody(fill('漢'.repeat(10000)), { programId: 'team-0001', code: 'KQXWMRTZ' });
  assert.equal(cjk.err, undefined, '30 CJK comments of 10,000 are about 900 KB: they fit');
  assert.ok(cjk.bytes < 1048576 && cjk.bytes > 900000, String(cjk.bytes));
  const escaped = ballotBody(fill('\u0001'.repeat(10000)), { programId: 'team-0001', code: 'KQXWMRTZ' });
  assert.match(escaped.err, /^This ballot is too large to send\. Shorten the comments for entries [\d, ]+ and \d+\.$/);
});

// Why: the judge must read why a call failed, and never be told a ballot went when it may not have.
test('errorText: every answer for each route; 409 with and without an unanswered try', () => {
  const both = [[0, null, TEXT.reach], [401, {}, TEXT.signedOut], [429, {}, TEXT.tooMany], [403, { error: 'not_your_round' }, TEXT.otherJudge],
    [503, { error: 'speech_rounds_off' }, TEXT.off], [503, { error: 'congress_off' }, TEXT.cantOpen], [503, { error: 'team_data_off' }, TEXT.teamClosed],
    [503, { error: 'team_data_closed' }, TEXT.teamClosed], [423, { error: 'program_pending_delete' }, TEXT.teamClosed], [403, { error: 'team_data_not_enabled' }, TEXT.teamClosed],
    [429, { error: 'too_many_tries' }, TEXT.tooMany], [404, null, TEXT.off]];
  assert.equal(errorText('open', 400, { error: 'bad_program_id' }), TEXT.couldNotOpen);
  for (const route of ['open', 'send']) for (const [s, b, want] of both) assert.equal(errorText(route, s, b), want, route + ' ' + s);
  assert.equal(errorText('open', 404, { error: 'no_such_round' }), TEXT.noRound);
  assert.equal(errorText('open', 403, { error: 'other' }), TEXT.cannotOpen);
  assert.equal(errorText('open', 409, {}), TEXT.hasBallot);
  assert.equal(errorText('open', 400, {}), TEXT.couldNotOpen);
  assert.equal(errorText('send', 404, { error: 'no_such_round' }), TEXT.ended);
  assert.equal(errorText('send', 403, {}), TEXT.cannotSend);
  assert.equal(errorText('send', 409, { error: 'already_judged' }), 'This round already has a ballot. Nothing was sent.');
  assert.equal(errorText('send', 409, { error: 'already_judged' }, { uncertain: true }), 'This round already has a ballot. If you sent it a moment ago, it went through.');
  assert.equal(errorText('send', 409, { error: 'other' }), TEXT.other, 'only already_judged reads as a ballot already there');
  assert.equal(errorText('send', 400, { error: 'bad_ballot' }), TEXT.roundChanged);
  assert.equal(errorText('send', 400, {}), TEXT.couldNotSend);
  assert.equal(errorText('send', 400, { error: 'bad_program_id' }), TEXT.other, 'not a ranks or length problem');
  assert.equal(isOff(404, { error: 'no_such_round' }), false);
  assert.equal(isOff(404, {}), true);
});

// Why: the server checks the origin and the session cookie on every call; a wrong option sends a call without them,
// or one the browser cache may answer.
test('roundCall: one POST with the contract headers, the exact bytes, and a time limit; status 0 when it fails', async () => {
  let seen = null;
  const r = await roundCall('open', '{"a":1}', async (url, o) => { seen = { url, o }; return { status: 200, json: async () => ({ ok: true }) }; });
  assert.deepEqual(r, { status: 200, body: { ok: true } });
  assert.equal(seen.url, '/api/v1/practice/speech-rounds/open');
  assert.equal(seen.o.method, 'POST');
  assert.equal(seen.o.credentials, 'same-origin');
  assert.equal(seen.o.cache, 'no-store');
  assert.equal(seen.o.referrerPolicy, 'strict-origin');
  assert.deepEqual(seen.o.headers, { 'content-type': 'application/json', 'X-Tabula': '1' }, 'no account header: the session cookie is the account');
  assert.equal(seen.o.body, '{"a":1}');
  assert.ok(seen.o.signal);
  assert.deepEqual(await roundCall('open', '{}', async () => { throw new Error('offline'); }), { status: 0, body: null });
});

// A store in memory with the app store's get / set / del.
const memStore = (init = {}) => { const m = new Map(Object.entries(init)); return { get: (k, d) => (m.has(k) ? structuredClone(m.get(k)) : d), set: (k, v) => (m.set(k, structuredClone(v)), true), del: (k) => m.delete(k), m }; };

// Why: a team round names students; it must never ride in a backup file, and a restore must not bring one back.
test('backup: no team round, code item, name, round id or team id; restore keeps the device\'s own', () => {
  const room = judged();
  room.entries[0].name = 'SENTINEL-NAME';
  const plain = { id: 'r-plain', entries: [], round: 'Round 1' };
  const saved = { [ROOMS_KEY]: JSON.stringify([plain, room]), [CODES_KEY]: JSON.stringify({ [room.id]: { code: 'KQXWMRTZ', uncertain: false } }),
    [CARDS_KEY]: JSON.stringify([{ id: 'c-plain', roundId: 'r-plain', round: 'Round 1' }, { id: 'c-team', roundId: room.id, round: 'Practice round', roomLabel: 'SENTINEL-PLACE' }]) };
  const file = makeBackup(saved, { includeKeys: true, now: '2026-12-21T10:00:00Z' });
  const text = JSON.stringify(file);
  for (const s of ['SENTINEL-NAME', 'SENTINEL-PLACE', 'c-team', 'round-0001', 'team-0001', 'KQXWMRTZ', 'teamRound']) assert.equal(text.includes(s), false, s);
  assert.ok(text.includes('c-plain'), 'a plain round keeps its card');
  assert.ok(text.includes('r-plain'));
  assert.ok(DEVICE_ONLY_KEYS.includes(ROUND_CODES_KEY));
  const otherRoom = { ...judged(), id: 'r-from-file' };
  const items = restoreItems(saved, { storage: { [ROOMS_KEY]: JSON.stringify([{ id: 'r-old' }, otherRoom]), [CODES_KEY]: '{"x":1}' }, includesKeys: false });
  const ids = JSON.parse(items[ROOMS_KEY]).map((r) => r.id);
  assert.deepEqual(ids, ['r-old', room.id], 'the file\'s team round never comes in; the device keeps its own');
  const cards = JSON.parse(restoreItems(saved, { storage: { [ROOMS_KEY]: '[]', [CARDS_KEY]: JSON.stringify([{ id: 'c-file', roundId: 'r-file' }]) }, includesKeys: false })[CARDS_KEY]).map((c) => c.id);
  assert.deepEqual(cards, ['c-file', 'c-team'], 'the device keeps the cards of its own team rounds');
  assert.equal(items[CODES_KEY], saved[CODES_KEY]);
});

// Why: a code must not outlive its round on a shared device, and no timer may run for it.
test('sweep: code items 24 h past the round, or of a room no longer here, go at start', () => {
  const room = judged();
  const late = { ...judged(), id: 'r-late', teamRound: { ...judged().teamRound, at: NOW - DAY_MS - 1 } };
  const store = memStore({ [ROOMS_KEY]: [room, late], [CODES_KEY]: { [room.id]: { code: 'A', uncertain: false }, 'r-late': { code: 'B', uncertain: false }, 'r-gone': { code: 'C', uncertain: true }, [MARK_FIELD]: MARK } });
  assert.equal(sweepRoundCodes(store, () => NOW), 2);
  assert.deepEqual(Object.keys(store.get(CODES_KEY)).sort(), [MARK_FIELD, room.id].sort());
});

// Why: a team id must not stay in the address, history or a shared link.
test('takeProgram: ?program= leaves the address and is kept in memory', () => {
  let to = null;
  const id = takeProgram({ href: 'https://x.test/events/?program=team-0001#/' }, { state: null, replaceState: (a, b, url) => { to = url; } });
  assert.equal(id, 'team-0001');
  assert.equal(to, '/events/#/');
  assert.equal(takeProgram({ href: 'https://x.test/events/#/' }, { replaceState: () => assert.fail('no change') }), null);
});

// A fake window: cookie, network log and listeners.
function fakeWin({ cookie = '', answers = {} } = {}) {
  const calls = [], listeners = {};
  const doc = { cookie, visibilityState: 'visible', activeElement: null, addEventListener: (t, f) => { (listeners[t] = listeners[t] || []).push(f); } };
  return { calls, listeners, document: doc, navigator: { onLine: true },
    addEventListener: (t, f) => { (listeners[t] = listeners[t] || []).push(f); },
    fetch: async (url, o) => { calls.push({ url, o }); const a = (answers[url] || (() => ({ status: 404, body: {} })))(o); return { status: a.status, json: async () => a.body }; } };
}
const fakeEnv = (store) => ({ store, now: () => NOW, data: DATA, ui: { toast() {} }, refresh() {}, leaveHidden() {}, rooms: () => store.get(ROOMS_KEY, []),
  saveRoom: (r) => store.set(ROOMS_KEY, [...store.get(ROOMS_KEY, []).filter((x) => x.id !== r.id), r]), go() {} });
const tick = () => new Promise((r) => setTimeout(r, 0));

// Why: with no sign-in the page must call nothing new; the server is the only switch.
test('page part: no cookie, no request; a profile without the key is off; with it on, only the owner sees the round', async () => {
  const off = fakeWin();
  const a = createRoundCode(fakeEnv(memStore()), null, off);
  await tick();
  assert.equal(off.calls.length, 0);
  assert.equal(a.on(), false);
  const noKey = fakeWin({ cookie: 'tabula_si=1', answers: { '/api/v1/me/profile': () => ({ status: 200, body: { ...PROFILE, programs: [{ id: 'team-0001' }] } }) } });
  const b = createRoundCode(fakeEnv(memStore()), null, noKey);
  await tick(); await tick();
  assert.equal(noKey.calls.length, 1);
  assert.equal(b.on(), false);
  const yes = fakeWin({ cookie: 'tabula_si=1', answers: { '/api/v1/me/profile': () => ({ status: 200, body: PROFILE }) } });
  const store = memStore();
  const c = createRoundCode(fakeEnv(store), null, yes);
  await tick(); await tick();
  assert.equal(c.on(), true);
  assert.equal(c.visible(judged()), true);
  assert.equal(c.visible({ ...judged(), teamRound: { ...judged().teamRound, owner: 'in:a1:other' } }), false);
  assert.equal(store.get(CODES_KEY)[MARK_FIELD], MARK, 'the device keeps the last mark, for a page opened offline');
});

// Why: when the session ended or another person signed in, the last answer must not keep AI open in the judge's other rounds.
test('page part: a signed-out answer, a lost cookie or another account closes AI; the same account does not', async () => {
  const room = judged(), text = ballotBody(room, { programId: 'team-0001', code: 'KQXWMRTZ', showName: false }).text;
  const page = async ({ mark, profile = () => ({ status: 200, body: PROFILE }), ballot = () => ({ status: 401, body: {} }) }) => {
    const store = memStore({ [ROOMS_KEY]: [room], [CODES_KEY]: { [room.id]: { code: 'KQXWMRTZ', uncertain: false }, ...(mark ? { [MARK_FIELD]: mark } : {}) } });
    const win = fakeWin({ cookie: 'tabula_si=1', answers: { '/api/v1/me/profile': profile, ['/api/v1/practice/speech-rounds/' + room.teamRound.roundId + '/ballot']: ballot } });
    let closed = 0;
    const rc = createRoundCode({ ...fakeEnv(store), ai: { signedOut() { closed++; } } }, null, win);
    await tick(); await tick();
    return { rc, win, closed: () => closed };
  };
  assert.equal((await page({})).closed(), 0, 'the first sign-in on this device');
  assert.equal((await page({ mark: 'out' })).closed(), 0, 'a sign-in after a sign-out');
  const same = await page({ mark: MARK });
  assert.equal(same.closed(), 0, 'the same account');
  assert.equal((await page({ mark: MARK, profile: () => ({ status: 401, body: {} }) })).closed(), 1, 'the profile says signed out');
  assert.equal((await page({ mark: 'in:a1:other' })).closed(), 1, 'another person signed in');
  assert.equal((await page({ mark: MARK, profile: () => ({ status: 503, body: {} }) })).closed(), 0, 'no answer: page-ai.js decides by its own answer');
  await same.rc._sendForTest(room, text);
  assert.equal(same.win.calls.filter((c) => c.url.endsWith('/ballot')).length, 1);
  assert.equal(same.closed(), 1, 'Send says signed out');
  const late = await page({ mark: MARK });
  late.win.document.cookie = '';
  await late.rc._sendForTest(room, text);
  assert.equal(late.win.calls.filter((c) => c.url.endsWith('/ballot')).length, 0);
  assert.equal(late.closed(), 1, 'Send with no cookie says signed out');
  // Also when the profile check never answered, so this part does not know who was signed in.
  for (const [how, set] of [['after a good check', { mark: MARK }], ['after a check with no answer', { profile: () => ({ status: 503, body: {} }) }]]) {
    const gone = await page(set);
    gone.win.document.cookie = '';
    gone.win.listeners.pageshow[0]();
    assert.equal(gone.closed(), 1, 'the cookie went ' + how);
    gone.win.listeners.pageshow[0]();
    assert.equal(gone.closed(), 1, 'once, ' + how);
  }
});

// Why: AI can come on again between a sign-out and the next sign-in (a connection that returns), and that yes was for another person.
test('page part: a sign-in after the page start closes AI, also when nobody was signed in before', async () => {
  const win = fakeWin({ answers: { '/api/v1/me/profile': () => ({ status: 200, body: PROFILE }) } });
  let closed = 0;
  const rc = createRoundCode({ ...fakeEnv(memStore()), ai: { signedOut() { closed++; } } }, null, win);
  assert.equal(closed, 0, 'a start with no cookie');
  win.document.cookie = 'tabula_si=1';
  win.listeners.pageshow[0]();
  await tick(); await tick();
  assert.equal(rc.on(), true);
  assert.equal(closed, 1);
  win.listeners.pageshow[0]();
  await tick(); await tick();
  assert.equal(closed, 1, 'once');
});

// Why: on a shared device, a slow answer must not bring the last judge back after they signed out.
test('page part: a profile answer that comes after the sign-out, or after a newer check, changes nothing', async () => {
  const other = { ...PROFILE, account_mark: 'b'.repeat(43) };
  for (const seen of [true, false]) {
    const store = memStore(), waiting = [];
    const win = fakeWin({ cookie: 'tabula_si=1' });
    win.fetch = () => new Promise((r) => { waiting.push((body) => r({ status: 200, json: async () => body })); });
    const rc = createRoundCode(fakeEnv(store), null, win);
    win.document.cookie = '';
    if (seen) win.listeners.pageshow[0](); // the page noticed the sign-out before the answer, or only with it
    waiting[0](PROFILE);
    await tick(); await tick();
    assert.equal(rc.on(), false, 'seen: ' + seen);
    assert.equal(rc.visible(judged()), false);
    assert.notEqual((store.get(CODES_KEY) || {})[MARK_FIELD], MARK);
    if (!seen) continue;
    win.document.cookie = 'tabula_si=1';
    win.listeners.pageshow[0]();
    win.document.cookie = ''; win.listeners.pageshow[0]();
    win.document.cookie = 'tabula_si=1'; win.listeners.pageshow[0]();
    waiting[2](other); await tick(); await tick();
    waiting[1](PROFILE); await tick(); await tick();
    assert.equal(rc.on(), true);
    assert.equal(rc.visible(judged()), false, 'the newer check stays');
  }
});

// Why: only one module may reach the network for this feature, and it must not borrow the debate app's code.
test('source: no fetch outside the adapter; no import from the repo root js/', () => {
  for (const f of readdirSync(new URL('./js/', import.meta.url)).filter((f) => f.startsWith('round-code'))) {
    const src = read('js/' + f);
    assert.doesNotMatch(src, /from '\.\.\/\.\.\/js\//, f);
    const calls = src.match(/\bfetch\s*\(/g) || [];
    assert.equal(calls.length, f === 'round-code.js' ? 1 : 0, f);
  }
  const src = read('js/round-code.js');
  const adapter = src.slice(src.indexOf('// ---------- the network adapter'), src.indexOf('// ---------- the code items'));
  assert.match(adapter, /\bfetch\s*\(/);
  const rest = src.replace(adapter, '');
  assert.equal(rest.match(/\bfetch\s*\(|\bfetcher\(/g), null, 'only the adapter calls out');
});

// Why: on a shared device, a page opened offline after a sign-out must not show the last account's students.
test('page part: a missing cookie stores the signed-out mark; a later offline start shows no one else\'s round', async () => {
  const room = judged();
  const store = memStore({ [ROOMS_KEY]: [room], [CODES_KEY]: { [room.id]: { code: 'A', uncertain: false }, [MARK_FIELD]: MARK } });
  const gone = fakeWin();
  const a = createRoundCode(fakeEnv(store), null, gone);
  assert.equal(a.visible(room), false);
  assert.equal(store.get(CODES_KEY)[MARK_FIELD], 'out');
  const offline = fakeWin({ cookie: 'tabula_si=1' });
  offline.fetch = async () => { throw new Error('offline'); };
  const b = createRoundCode(fakeEnv(store), null, offline);
  await tick(); await tick();
  assert.equal(b.visible(room), false);
  assert.equal(offline.calls.length, 0);
  const fresh = memStore();
  createRoundCode(fakeEnv(fresh), null, fakeWin({ cookie: 'tabula_si=1', answers: { '/api/v1/me/profile': () => ({ status: 200, body: { ...PROFILE, programs: [] } }) } }));
  await tick(); await tick();
  assert.equal(fresh.get(CODES_KEY), undefined, 'nothing new is stored for a judge who never used it');
});

// Why: one ballot must go once, with the account the server checks, and never while the server says the feature is off.
test('page part: an unanswered Send freezes its bytes; Send again sends them; a double tap sends once; off stops Send', async () => {
  const room = judged();
  const store = memStore({ [ROOMS_KEY]: [room], [CODES_KEY]: { [room.id]: { code: 'KQXWMRTZ', uncertain: false } } });
  let answer = () => { throw new Error('no answer'); };
  const win = fakeWin({ cookie: 'tabula_si=1', answers: { '/api/v1/me/profile': () => ({ status: 200, body: PROFILE }) } });
  const base = win.fetch;
  win.fetch = async (url, o) => (url.endsWith('/ballot') ? (win.calls.push({ url, o }), (() => { const a = answer(); return { status: a.status, json: async () => a.body }; })()) : base(url, o));
  const rc = createRoundCode(fakeEnv(store), null, win);
  await tick(); await tick();
  const text = ballotBody(room, { programId: 'team-0001', code: 'KQXWMRTZ', showName: false }).text;
  // A first Send goes from the sheet (browser test); here the body goes straight to the send step.
  await rc._sendForTest(room, text);
  const posts = () => win.calls.filter((c) => c.url.endsWith('/ballot'));
  assert.equal(posts().length, 1);
  assert.equal('x-tabula-account' in posts()[0].o.headers, false, 'no account header');
  assert.equal(store.get(CODES_KEY)[room.id].uncertain, true);
  assert.equal(rc._frozen(room.id), text);
  // An edit after the try is not sent; the line says so.
  const edited = { ...room, entries: room.entries.map((e, i) => (i ? e : { ...e, comment: 'Changed later.' })) };
  store.set(ROOMS_KEY, [edited]);
  assert.match(rc.lineState(edited).text, /Changes made after the last try are not sent\.$/);
  // Send again, tapped twice: one request, the same bytes.
  answer = () => ({ status: 200, body: { ok: true, sentCount: 3, studentCount: 4 } });
  rc.sendClick(edited, () => {}); rc.sendClick(edited, () => {});
  for (let i = 0; i < 5; i++) await tick();
  assert.equal(posts().length, 2);
  assert.equal(posts()[1].o.body, text);
  assert.deepEqual(store.get(ROOMS_KEY)[0].teamRound.sent, { n: 3, of: 4 });
  // A late 409 never overwrites a recorded success.
  answer = () => ({ status: 409, body: { error: 'already_judged' } });
  await rc._sendForTest(store.get(ROOMS_KEY)[0], text);
  assert.deepEqual(store.get(ROOMS_KEY)[0].teamRound.sent, { n: 3, of: 4 });
  // Off: after a 503 speech_rounds_off, no more requests and no button.
  const other = { ...judged(), id: 'r-other' };
  store.set(ROOMS_KEY, [...store.get(ROOMS_KEY), other]);
  const all = store.get(CODES_KEY); all['r-other'] = { code: 'KQXWMRTZ', uncertain: false }; store.set(CODES_KEY, all);
  answer = () => ({ status: 503, body: { error: 'speech_rounds_off' } });
  await rc._sendForTest(other, text);
  const n = posts().length;
  await rc._sendForTest(other, text);
  assert.equal(posts().length, n);
  assert.equal(rc.lineState(other).button, undefined);
  assert.equal(rc.lineState(other).text, TEXT.off);
});

// Why: the 24 h rule must hold at its edge, or a judge loses the code a moment early or keeps it a moment too long.
test('24 h rule: one constant; the code is kept at exactly 24 h and goes 1 ms later', () => {
  assert.equal(DAY_MS, 24 * 60 * 60 * 1000);
  assert.equal(sendByAt(NOW), NOW + DAY_MS);
  const room = judged();
  const at = room.teamRound.at;
  const store = () => memStore({ [ROOMS_KEY]: [room], [CODES_KEY]: { [room.id]: { code: 'A', uncertain: false } } });
  const kept = store();
  assert.equal(sweepRoundCodes(kept, () => at + DAY_MS), 0);
  const gone = store();
  assert.equal(sweepRoundCodes(gone, () => at + DAY_MS + 1), 1);
});

// Why: the send sheet says the reason for rank stays here; Review must not say it goes to the students or that ranks
// are not sent, or the judge reads two different rules on one screen.
test('Review summary on a team round: the ballot state, and the reason for rank stays on this device', () => {
  const room = judged();
  room.reasonForRank = 'A reason.';
  const top = summaryHtml(room);
  assert.match(top, /Ballot not sent/);
  assert.doesNotMatch(top, /Ranks not sent/);
  assert.match(summaryHtml({ ...room, teamRound: { ...room.teamRound, sent: { n: 3, of: 4 } } }), /Ballot sent/);
  assert.match(summaryHtml({ ...room, teamRound: { ...room.teamRound, ended: true } }), /Code ended/);
  for (const t of [{ ended: true }, { sent: { n: null, of: 4 } }]) assert.doesNotMatch(summaryHtml({ ...room, teamRound: { ...room.teamRound, ...t } }), /pill[^"]*live/, 'a closed round never looks in progress');
  assert.match(summaryHtml(room), /pill[^"]*live/);
  const view = { order: 'speaking', editing: null };
  const stage = commentsStageHtml(room, view);
  assert.match(stage, /Your reason for rank stays on this device\. It is not sent\./);
  assert.doesNotMatch(stage, /goes to every student/);
  const { teamRound, ...plain } = room;
  assert.match(commentsStageHtml(plain, view), /goes to every student in the room/, 'a plain room keeps today\'s line');
  assert.doesNotMatch(summaryHtml(plain), /Ballot/);
});

// Why: a round of any speech event the server can open must open here, or the judge's code fails for that event.
test('open: every speech event id the server sends opens; Congress does not', () => {
  for (const id of ['oo', 'inf', 'usx', 'ix', 'di', 'hi', 'duo', 'poi', 'com', 'pro', 'poe', 'exp', 'imp', 'sto', 'osw', 'dec', 'mx', 'pcc']) {
    const out = roomOptsFromOpen(reply({ event: id, entries: [{ entry: 1, names: id === 'duo' ? ['A Sample', 'B Sample'] : ['A Sample'] }] }), DATA, NOW);
    assert.equal(out.err, undefined, id);
    assert.equal(out.opts.teamRound.event, id);
  }
  assert.equal(roomOptsFromOpen(reply({ event: 'congress' }), DATA, NOW).err, TEXT.cantOpen);
});

// Why: the profile may carry no account id; the session cookie is the account on these routes, so the feature must
// still turn on, and Open must go without an empty account header.
test('page part: a profile with no account id is still on', async () => {
  assert.equal('id' in PROFILE, false);
  const win = fakeWin({ cookie: 'tabula_si=1', answers: { '/api/v1/me/profile': () => ({ status: 200, body: PROFILE }) } });
  const rc = createRoundCode(fakeEnv(memStore()), null, win);
  await tick(); await tick();
  assert.equal(rc.on(), true);
  const el = { querySelector: () => null, insertAdjacentHTML(_, html) { this.html = html; } };
  try { rc.mountFold(el); } catch { /* the fake has no DOM for the listeners; the HTML was drawn first */ }
  assert.match(el.html, /Open a round with a code/, 'the fold draws');
});

// Why: a dropped answer, a server failure or a 200 that is not { ok: true } may hide a ballot that went; the judge must
// not read "Nothing was sent", and a second Send must carry the same bytes.
test('page part: no answer, a 5xx with no known code, or a 200 without ok true is uncertain; a stray 409 finishes nothing', async () => {
  const room = judged();
  const store = memStore({ [ROOMS_KEY]: [room], [CODES_KEY]: { [room.id]: { code: 'KQXWMRTZ', uncertain: false } } });
  let answer = () => ({ status: 502, body: null });
  const win = fakeWin({ cookie: 'tabula_si=1', answers: { '/api/v1/me/profile': () => ({ status: 200, body: PROFILE }) } });
  const base = win.fetch;
  win.fetch = async (url, o) => (url.endsWith('/ballot') ? (() => { const a = answer(); return { status: a.status, json: async () => { if (a.body === null) throw new Error('no json'); return a.body; } }; })() : base(url, o));
  const rc = createRoundCode(fakeEnv(store), null, win);
  await tick(); await tick();
  const text = ballotBody(room, { programId: 'team-0001', code: 'KQXWMRTZ' }).text;
  for (const a of [{ status: 502, body: null }, { status: 200, body: null }, { status: 200, body: { ok: false } }]) {
    answer = () => a;
    await rc._sendForTest(store.get(ROOMS_KEY)[0], text);
    assert.equal(store.get(CODES_KEY)[room.id].uncertain, true, JSON.stringify(a));
    assert.equal(rc._frozen(room.id), text);
    assert.equal(rc.lineState(store.get(ROOMS_KEY)[0]).text, TEXT.noAnswer);
    assert.equal(store.get(ROOMS_KEY)[0].teamRound.sent, undefined);
  }
  answer = () => ({ status: 409, body: { error: 'something_else' } });
  await rc._sendForTest(store.get(ROOMS_KEY)[0], text);
  assert.equal(store.get(ROOMS_KEY)[0].teamRound.sent, undefined, 'only already_judged finishes the round');
  assert.equal(rc.lineState(store.get(ROOMS_KEY)[0]).text, 'Something went wrong. This try was not sent. The earlier try may have gone. Try again in a minute.', 'after an unanswered try, only this try is known not to have gone');
  assert.equal(errorText('send', 0, null), TEXT.reach, 'the table text stays for Open');
});

// Why: on a team round the ranks go with the ballot; a copy step and a "Not sent" pill beside "Ballot sent" mislead.
test('Review ranks on a team round: no copy step, the pill follows the ballot, the reason is not an open item', async () => {
  const { ranksStageHtml, nextCopy, checksLine } = await import('./js/review-screen.js');
  const room = judged();
  room.reasonForRank = '';
  const stage = ranksStageHtml(room);
  assert.doesNotMatch(stage, /data-what="ranks"/);
  assert.doesNotMatch(stage, /Not sent/);
  assert.match(stage, /Ballot not sent/);
  assert.match(ranksStageHtml({ ...room, teamRound: { ...room.teamRound, sent: { n: 2, of: 3 } } }), /Ballot sent/);
  assert.notEqual(nextCopy(room, []), 'ranks');
  assert.doesNotMatch(checksLine(room), /reason/);
  const { teamRound, ...plain } = room;
  assert.match(ranksStageHtml(plain), /data-what="ranks"/, 'a plain room keeps its copy step');
  assert.match(checksLine(plain), /reason/);
});

// Why: a kept round of a team whose sending is off, or a page that never read the profile, must send nothing.
test('page part: Send only while this round\'s own team is on; an offline start sends nothing', async () => {
  const room = judged(); // a round of team-0001
  const make = async (programs, { offline = false } = {}) => {
    const store = memStore({ [ROOMS_KEY]: [room], [CODES_KEY]: { [room.id]: { code: 'KQXWMRTZ', uncertain: true }, [MARK_FIELD]: MARK } });
    const win = fakeWin({ cookie: 'tabula_si=1', answers: { '/api/v1/me/profile': () => ({ status: 200, body: { ...PROFILE, programs } }) } });
    if (offline) win.fetch = async (url, o) => { if (url.endsWith('/ballot')) win.calls.push({ url, o }); throw new Error('offline'); };
    const rc = createRoundCode(fakeEnv(store), null, win);
    await tick(); await tick();
    return { rc, win, store };
  };
  const text = ballotBody(room, { programId: 'team-0001', code: 'KQXWMRTZ' }).text;
  const team = (o) => [{ id: 'team-0001', name: 'Sample High', role: 'judge', ...o }];
  for (const [name, programs] of [['false', team({ speechSend: false })], ['missing', team({})], ['"true"', team({ speechSend: 'true' })], ['1', team({ speechSend: 1 })],
    ['only team B on', [{ id: 'team-0002', name: 'Other', role: 'judge', speechSend: true }]]]) {
    const { rc, win } = await make(programs);
    assert.equal(rc.lineState(room).button, undefined, name + ': no Send button');
    rc.sendClick(room, () => {});
    await rc._sendForTest(room, text);
    await tick();
    assert.equal(win.calls.filter((c) => c.url.endsWith('/ballot')).length, 0, name + ': no POST');
  }
  const off = await make(team({ speechSend: true }), { offline: true });
  assert.equal(off.rc.visible(room), true, 'the judge\'s own round still shows offline');
  assert.equal(off.rc.lineState(room).text, TEXT.reload);
  await off.rc._sendForTest(room, text);
  assert.equal(off.win.calls.filter((c) => c.url.endsWith('/ballot')).length, 0, 'an offline start sends nothing');
});

// Why: a sent team round must never read as "All copied" or as still open, and an unanswered try must not read as
// "not sent" while the line says it may have gone.
test('team round states: History shows the ballot state; an unanswered try reads Not confirmed', async () => {
  const { historyRows } = await import('./js/history.js');
  const room = judged();
  const sent = { ...room, state: 'done', teamRound: { ...room.teamRound, sent: { n: 3, of: 4 } } };
  const there = { ...room, state: 'done', teamRound: { ...room.teamRound, sent: { n: null, of: 4 } } };
  const rows = historyRows([sent, { ...there, id: 'r-there' }], DATA.events);
  assert.deepEqual(rows.map((r) => r.state).sort(), ['Already has a ballot', 'Ballot sent']);
  assert.equal(rows.some((r) => /copied/i.test(r.state)), false);
  const unsure = { ...room, teamRound: { ...room.teamRound, uncertain: true } };
  assert.match(summaryHtml(unsure), /pill caution[^>]*>[^<]*(<[^>]*>)*Not confirmed/);
  assert.doesNotMatch(summaryHtml(unsure), /Ballot not sent/);
});

// Why: on a team round Send ballot is the one main step; a filled Copy or "Not copied" cues pull the judge away from it.
test('Review comments on a team round: no Not copied cue, no primary Copy, Send is the primary; a plain room is unchanged', async () => {
  const { commentsStageHtml, saveStageHtml, nextCopy } = await import('./js/review-screen.js');
  const { lineHtml } = await import('./js/round-code-view.js');
  const room = judged();
  const view = { order: 'speaking', editing: null };
  const team = commentsStageHtml(room, view);
  assert.doesNotMatch(team, /Not copied/);
  assert.doesNotMatch(team, /class="b primary/);
  assert.doesNotMatch(saveStageHtml(room, nextCopy(room, [])), /b primary/, 'Save as PDF waits until the ballot is sent');
  assert.match(lineHtml({ text: 'Send by Mon', button: 'Send ballot' }, TEXT, room.id), /class="b primary" type="button" data-vact="rc-send"/);
  const { teamRound, ...plain } = room;
  const p = commentsStageHtml({ ...plain, ranksCopiedAt: NOW }, view); // ranks copied: the next copy is a comment
  assert.match(p, /Not copied/);
  assert.match(p, /class="b primary/);
});

// Why: a ballot that went while another account signed in must close its card, or the judge later sees a sent round
// still asking to be marked submitted.
test('page part: a 200 that lands after an account change submits the parked card', async () => {
  const room = { ...judged(), cardId: 'c-team' };
  const store = memStore({ [ROOMS_KEY]: [room], [CARDS_KEY]: [{ id: 'c-team', roundId: room.id, round: 'Practice round' }], [CODES_KEY]: { [room.id]: { code: 'KQXWMRTZ', uncertain: false }, [MARK_FIELD]: MARK } });
  const win = fakeWin({ cookie: 'tabula_si=1', answers: { '/api/v1/me/profile': () => ({ status: 200, body: PROFILE }) } });
  const base = win.fetch;
  win.fetch = async (url, o) => {
    if (!url.endsWith('/ballot')) return base(url, o);
    win.document.cookie = ''; // the judge signs out in another tab while the ballot is out
    for (const f of win.listeners.visibilitychange || []) f();
    return { status: 200, json: async () => ({ ok: true, sentCount: 3, studentCount: 4 }) };
  };
  const rc = createRoundCode(fakeEnv(store), null, win);
  await tick(); await tick();
  await rc._sendForTest(room, ballotBody(room, { programId: 'team-0001', code: 'KQXWMRTZ' }).text);
  const after = store.get(ROOMS_KEY)[0];
  assert.equal(after.state, 'done');
  assert.deepEqual(after.teamRound.sent, { n: 3, of: 4 });
  assert.ok(Number.isFinite(after.teamRound.card.submittedAt), 'the parked card is submitted');
  assert.equal(store.get(CARDS_KEY).some((c) => c.id === 'c-team'), false, 'the card waits in the hidden room');
});

// Why: the toast after a second Open tells the judge which entries the coach took out; a wrong word ("entry undefined")
// or a missing entry leaves the judge unsure what was lost.
test('re-Open toast: removed round entries by number, an entry added here in words', () => {
  const room = judged();
  const added = { ...room.entries[0], id: 'e-added', code: 'X9' };
  const kept = { ...room, entries: [...room.entries, added] };
  const next = reopenedRoom(kept, roomOptsFromOpen(reply({ entries: [{ entry: 1, names: ['Avery Sample'] }, { entry: 2, names: ['Blake Sample'] }] }), DATA, NOW).opts);
  const words = removedWords(kept, next);
  assert.deepEqual(words, ['entry 4', 'an entry you added here']);
  assert.equal(TEXT.left(words.join(', ')), 'Removed here because the coach took them out of the round: entry 4, an entry you added here.');
});

// ---- a round without a ballot count (null: the count is not given) ----
const { sheetBodyHtml, teamStatusText, teamStatusTone } = await import('./js/round-code-view.js');
const NO_COUNT = /\d+ of \d+|About|Sent to|\bnull\b/;
// Sends one ballot for a room whose Open gave openCount, and gets this answer. Returns the kept room and its Review line.
async function sendWith(openCount, body, status = 200) {
  const base = judged();
  const room = { ...base, teamRound: { ...base.teamRound, count: openCount } };
  const store = memStore({ [ROOMS_KEY]: [room], [CODES_KEY]: { [room.id]: { code: 'KQXWMRTZ', uncertain: false } } });
  const win = fakeWin({ cookie: 'tabula_si=1', answers: { '/api/v1/me/profile': () => ({ status: 200, body: PROFILE }) } });
  const profile = win.fetch;
  win.fetch = async (url, o) => (url.endsWith('/ballot') ? { status, json: async () => body } : profile(url, o));
  const rc = createRoundCode(fakeEnv(store), null, win);
  await tick(); await tick();
  const text = ballotBody(room, { programId: 'team-0001', code: 'KQXWMRTZ' }).text;
  await rc._sendForTest(room, text);
  const after = store.get(ROOMS_KEY)[0];
  return { after, line: rc.lineState(after), again: async () => { await rc._sendForTest(after, text); return store.get(ROOMS_KEY)[0]; } };
}

// Why: a judge who reads "About 4 of 4 students" or "0 of 4" when the server gave no count is told something false.
test('a null ballotCount at Open: the send sheet has no count line; 0 and an absent count read as before', () => {
  const countOf = (o) => roomOptsFromOpen(reply(o), DATA, NOW).opts.teamRound.count;
  const sheet = (o) => sheetBodyHtml({ count: countOf(o), showName: false, err: '', text: TEXT });
  assert.equal(countOf({ ballotCount: null }).n, null);
  assert.doesNotMatch(sheet({ ballotCount: null }), NO_COUNT);
  assert.match(sheet({ ballotCount: null }), /A student gets only their own rank and comment\./);
  assert.doesNotMatch(sheet({ ballotCount: null }), /Each student/, 'no word that all students get the ballot');
  assert.match(sheet({ ballotCount: 3 }), /Each student gets only their own rank and comment\./, 'with a count, the words stay');
  assert.match(sheet({ ballotCount: 0 }), /About 0 of 4 students get this ballot\./);
  assert.match(sheet({ ballotCount: 3 }), /About 3 of 4 students get this ballot\./);
  assert.match(sheet({ ballotCount: undefined }), /About 4 of 4 students get this ballot\./, 'an older server without the field');
});

// Why: a sent ballot that reads "Sent to 0" or "Already has a ballot" makes the judge think that it did not go.
test('a null sentCount at Send: the ballot reads as sent with no count, the round closes, and a late 409 changes nothing', async () => {
  for (const open of [{ n: null, of: 4 }, { n: 3, of: 4 }]) {
    const { after, line, again } = await sendWith(open, { ok: true, sentCount: null, studentCount: 4 });
    assert.equal(line.text, 'Ballot sent.');
    assert.equal(line.ok, true); assert.equal(line.done, true); assert.equal(line.button, undefined);
    assert.equal(after.state, 'done');
    assert.equal(teamStatusText(after), 'Ballot sent'); assert.equal(teamStatusTone(after), 'ok');
    assert.doesNotMatch(summaryHtml(after), NO_COUNT);
    assert.deepEqual((await again()).teamRound.sent, after.teamRound.sent, 'a success already recorded stays');
  }
});

// Why: a real 0 is true news, and a ballot that was already there must never read as this judge's ballot sent.
test('0 as a number still shows at Send, and already_judged still reads as a ballot that was there', async () => {
  assert.equal((await sendWith({ n: 0, of: 4 }, { ok: true, sentCount: 0, studentCount: 4 })).line.text, 'Sent to 0 of 4 students.');
  const there = await sendWith({ n: null, of: 4 }, { error: 'already_judged' }, 409);
  assert.equal(teamStatusText(there.after), 'Already has a ballot');
  assert.equal(there.line.ok, undefined);
  assert.equal(there.line.text, TEXT.hasBallotSure);
});
