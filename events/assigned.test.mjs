// Speech Events: assigned rounds (events/js/assigned.js, the #/meet route, the backup rule, the review finish line).
// The shared rules have their own tests in core/assigned.test.mjs. Run with: node --test
// CHANGED: the words on screen say "organizer" (they said "organiser"): the rest of both apps is in US spelling.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ASSIGNED_ROUNDS_ON } from './js/assigned-flags.js';
import { parseRoute, SCREENS } from './js/routes.js';
import { speakingOrder, assignedPayload, refreshAssignedRoom, assignedRoomChanged, serverCodes, codesCollide, roundProblem, assignedRoomOpts, takeLink, submitLineHtml, unsentBallots, sendState, roomLabel, sweepAssigned, assignedGone, DEVICE_KEY, ACCEPTED_KEY, MEET_KEY, CODES_NOTE } from './js/assigned.js';
import { ratingScale, ratingError } from './js/rank.js';
import { stepRating } from './js/board.js';
import { parseRounds } from '../core/assigned.js';
import { ranksBlock, checklist, copyAllText, printModel } from './js/ballot.js';
import { summaryHtml, ranksStageHtml, commentsStageHtml, reasonCardHtml, saveStageHtml } from './js/review-screen.js';
import { boardHtml, problemsHtml, optionalLine } from './js/rank-screen.js';
import { rankHelpLines } from './js/help/help.js';
import { historyRows, exportTable } from './js/history.js';
import { speechSeasonRounds } from './season/season.js';
import { ROOMS_KEY, ASSIGNED_MEETS_KEY } from './js/store.js';
import { makeBackup, restoreItems } from './js/settings.js';
import { DEVICE_ONLY_KEYS } from './js/store.js';
import { escapeHtml } from '../core/sheets.js';
import { createPracticeFeedbackLink } from './js/practice-feedback.js';

const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
const rules = (o = {}) => ({ points: { min: 70, max: 100, step: 1 }, lowPointWin: false, ties: false, ...o });
const entry = (code, rank, o = {}) => ({ id: 'e' + code, code, name: '', order: 0, status: 'done', rank, notes: 'Notes for ' + code + '.', comment: null, timing: {}, ...o });
// A room as room.js makes it, with ranks on the entries, and a rules profile with ranks on.
const room = (entries, r = rules()) => ({ id: 'r1', profile: { id: 'rules-1', ranks: true }, entries, reasonForRank: 'Clear arc.', state: 'review',
  assigned: { meetId: 'meet-0001', panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2, rules: r, recordingAllowed: false } });

// Why: after Submit went through, the page still said that the ballot was only on this device and that the ranks were
// not sent. A judge must read what is true: not sent, waiting, sent, changed since, refused, or closed.
test('sendState: the Review screen says where the ballot of an assigned round is', () => {
  const r = room([entry('A12', '1'), entry('B07', '2')]);
  const { payload } = assignedPayload(r);
  const item = (status, o = {}) => ({ status, rev: 1, payload, ...o });
  const receipt = { rev: 1 };
  const said = (it, rm = r) => { const s = sendState(rm, it); return [s.id, s.label, s.save]; };
  assert.deepEqual(said(null), ['none', 'Not sent', 'Your ballot is only on this device. It is not sent yet.']);
  for (const st of ['waiting', 'sending', 'held']) assert.deepEqual(said(item(st)), ['waiting', 'Waiting to be sent', 'Your ballot is saved on this device and waits to be sent.'], st);
  assert.deepEqual(said(item('waiting', { rev: 2, receipt })), ['waiting', 'Waiting to be sent', 'Your fix is saved on this device and waits to be sent.']);
  assert.deepEqual(said(item('sent', { receipt })), ['sent', 'Sent', 'The organizer has your ballot.']);
  assert.deepEqual(said(item('moved')), ['sent', 'Sent', 'The organizer has your ballot.']);
  assert.match(said(item('moved'), { ...r, reasonForRank: 'Another reason.' })[2], /^The organizer has your ballot\. It takes no more changes/);
  assert.deepEqual(said(item('sent', { receipt, panelVersion: 1 }))[0], 'sent');
  // Old: ['changed', 'Changes not sent', …] for the same codes in a new version. CHANGED: the version also goes up when only the room or the time changes, and then the ballot stands
  assert.equal(said(item('sent', { receipt, panelVersion: 1 }), { ...r, assigned: { ...r.assigned, panelVersion: 2 } })[0], 'sent', 'the same codes in a changed round');
  assert.deepEqual(said(item('refused')), ['refused', 'Refused', 'The organizer did not take your ballot. This one is only on this device.']);
  assert.deepEqual(said(item('refused', { receipt })), ['refused', 'Refused', 'The organizer has your earlier ballot, but did not take this one. This one is only on this device.']);
  assert.equal(said(item('final', { receipt }))[1], 'Closed');
  const edited = { ...r, reasonForRank: 'Another reason.' };
  assert.deepEqual(said(item('sent', { receipt }), edited), ['changed', 'Changes not sent', 'The organizer has the ballot you sent. This page has changes that are not sent. To send them, press "Send the fix".']);
  assert.match(said(item('waiting'), edited)[2], /^The ballot you submitted waits to be sent\. .* press "Submit to organizer"\.$/);
  assert.equal(said(item('sent', { receipt }), room([entry('A12', '1'), entry('B07', '')]))[0], 'changed', 'a rank taken away is a change too');
});

// Why: the reason of an assigned round goes to the organiser, who may give it to the students, and the lines about where the ballot is must follow
// it. A judge's own round must keep every word it had.
test('Review: an assigned round names the organizer and its own state; an own round reads as before', () => {
  const r = room([entry('A12', '1'), entry('B07', '2')]);
  const own = { ...r, assigned: undefined };
  const view = { list: [], next: '', copied: '', open: new Set() };
  assert.match(commentsStageHtml(r, view), /The organizer gets this reason\. Write for the students: they may read this\./); // CHANGED: the organiser may give it to the students
  assert.doesNotMatch(commentsStageHtml(own, view), /they may read this/);
  assert.doesNotMatch(commentsStageHtml(r, view), /every student in the room/);
  assert.match(commentsStageHtml(own, view), /The reason for rank goes to every student in the room\./);
  const sent = sendState(r, { status: 'sent', rev: 1, receipt: { rev: 1 }, payload: assignedPayload(r).payload });
  const all = (rm, s) => summaryHtml(rm, s) + ranksStageHtml(rm, s) + saveStageHtml(rm, '', s);
  assert.doesNotMatch(all(r, sent), /Not sent|not sent|only on this device|lock on submit/);
  // CHANGED: the line says where the ranks go. It was "Enter ranks first. Ranks lock on submit."
  assert.match(all(own, null), /Ranks not copied[^]*Not copied[^]*On the tournament site, enter the ranks first\. They lock when you submit\.[^]*Your ballot is saved only on this device\./); // CHANGED: was "not sent"; the judge copies an ordinary round's ranks
});

// Why: the rating field must use the round's own step, and a typed value off it must get a plain word before Submit.
test('ratings: the round\'s step rules the field, and a value off it is named', () => {
  const [round] = parseRounds({ schema_version: 2, rounds: [{ kind: 'speech', panel_id: 'panel-0001', panel_version: 1, rules: { points: { min: 80, max: 100, step: 5 } }, speakers: [{ code: 'A12', order: 1 }] }] }, { fallback: { min: 1, max: 100, step: 1 } }).rounds;
  const scale = ratingScale(refreshAssignedRoom(room([entry('A12', '1')]), round).profile);
  assert.deepEqual([scale.kind, scale.min, scale.max, scale.step, scale.optional], ['points', 80, 100, 5, true]);
  assert.equal(stepRating('85', 1, scale), 90);
  assert.equal(ratingError('83', scale), 'Use steps of 5 from 80.');
});

// Why: assigned rounds are part of the app now; in a build with the switch off (scripts/rounds-off.mjs) #/meet is My day.
// CHANGED: the switch is on (it was off until the owner turned it on). While the server is not ready, the page shows and
// calls nothing of it: core/assigned-client.js shown, and its tests.
test('switch: on; #/meet is My rounds while on and My day while off', () => {
  assert.equal(ASSIGNED_ROUNDS_ON, true);
  assert.equal(SCREENS.includes('meet'), true);
  assert.deepEqual(parseRoute('#/meet', { assignedOn: false }), { screen: 'rooms', id: null });
  assert.deepEqual(parseRoute('#/meet', { assignedOn: true }), { screen: 'meet', id: null });
  assert.deepEqual(parseRoute('#/meet/meet-0001', { assignedOn: true }), { screen: 'meet', id: 'meet-0001' }, 'the link page once the token left the address');
  assert.deepEqual(parseRoute('#/meet/meet-0001', { assignedOn: false }), { screen: 'rooms', id: null });
});

// Why: the one-time token must never stay in the address, with the switch on or off.
// With the switch off it is not even read, so nothing is exchanged.
test('takeLink: the link leaves the address; it is returned only with the switch on', () => {
  const token = 'T'.repeat(32);
  const run = (on) => {
    let to = null;
    const out = takeLink(on, { hash: '#/meet/meet-0001/link/' + token, pathname: '/', search: '' }, { replaceState: (a, b, url) => { to = url; } });
    return { out, to };
  };
  assert.deepEqual(run(true), { out: { meetId: 'meet-0001', token }, to: '/#/meet/meet-0001' });
  assert.deepEqual(run(false), { out: null, to: '/#/' });
  assert.equal(takeLink(true, { hash: '#/history', pathname: '/', search: '' }, { replaceState: () => assert.fail('no change') }), null);
});

// Why: the room must follow the round's speaking order, or the judge times and ranks the wrong speakers.
test('speakingOrder: codes in the order the round gives', () => {
  assert.deepEqual(speakingOrder({ source: { speakers: [{ code: 'B07', order: 2 }, { code: 'A12', order: 1 }, { code: '', order: 3 }, { code: 'C33', order: 3 }] } }), [{ code: 'A12' }, { code: 'B07' }, { code: 'C33' }]);
  assert.deepEqual(speakingOrder({ source: {} }), []);
});

// Why: a kept room the organiser changed must follow the new speaking order, and keep the judge's work only for codes still in the round.
test('refreshAssignedRoom: codes still present keep rank and comments; a gone code goes; a new code is empty', () => {
  const kept = { ...room([entry('A12', '2', { comment: 'Kept A.' }), entry('B07', '1')]), round: 'Round 2', current: 'eB07' };
  kept.assigned.owner = 'device:meet-0001:r1';
  const round = { panelId: 'panel-0001', panelVersion: 2, schemaVersion: 2, kind: 'speech', label: 'Round 2B', rules: rules({ ties: true }), recordingAllowed: false,
    source: { room: 'D-15', speakers: [{ code: 'C33', order: 1 }, { code: 'a12', order: 2 }] } };
  const r = refreshAssignedRoom(kept, round);
  assert.deepEqual(r.entries.map((e) => [e.code, e.order, e.rank == null ? null : e.rank]), [['C33', 1, null], ['A12', 2, '2']]);
  assert.equal(r.entries[1].comment, 'Kept A.');
  assert.equal(r.entries[0].notes, '', 'a new code starts empty');
  assert.equal(r.current, r.entries[0].id, 'the entry on screen went: the first one shows');
  assert.deepEqual([r.round, r.assigned.room, r.assigned.panelVersion, r.assigned.rules.ties, r.assigned.owner, r.assigned.changed], ['Round 2B', 'D-15', 2, true, 'device:meet-0001:r1', true]);
  assert.match(submitLineHtml(null, escapeHtml, true), /The organizer changed this round\. Check it before you send\./);
  assert.doesNotMatch(submitLineHtml(null, escapeHtml, false), /Check it before you send/);
});

// Why: the app submits the ballot by entry code.
// The payload must carry each code's rank and comment, and a board with a tie or a missing rank must be stopped on the
// device (the board never allows ties, even when the round does).
test('assignedPayload: ranks and comments by code; a tie is refused', () => {
  const ok = assignedPayload(room([entry('A12', '2'), entry('B07', '1', { comment: 'Strong open.' })]));
  // assert.deepEqual(ok.payload, { ranks: { A12: 2, B07: 1 }, ratings: {}, no_show: [], comments: { A12: 'Notes for A12.', B07: 'Strong open.' }, reason: 'Clear arc.' }); // CHANGED: the ballot names the codes it judged, in speaking order
  assert.deepEqual(ok.payload, { codes: ['A12', 'B07'], ranks: { A12: 2, B07: 1 }, ratings: {}, no_show: [], comments: { A12: 'Notes for A12.', B07: 'Strong open.' }, reason: 'Clear arc.' });
  assert.match(assignedPayload(room([entry('A12', '1'), entry('B07', '1')])).err, /More than one speaker has rank 1/);
  assert.match(assignedPayload(room([entry('A12', '1'), entry('B07', '1')], rules({ ties: true }))).err, /More than one speaker has rank 1/);
  assert.match(assignedPayload(room([entry('A12', '1', { rating: 101 }), entry('B07', '2')])).err, /Use 70 to 100 in steps of 1/);
  assert.match(assignedPayload({ entries: [] }).err, /not an assigned round/);
});

// Why: the device token is a sign-in for this device.
// A backup file is easy to share by mistake, so the token must never go in it, even when the judge includes the AI key.
test('makeBackup: the device token for assigned rounds is never in a backup file', () => {
  const file = makeBackup({ [DEVICE_KEY]: JSON.stringify({ 'meet-0001': 'D'.repeat(40) }), 'tabulaEvents.rooms.v1': '[]' }, { includeKeys: true, now: '2026-12-19T10:00:00Z' });
  assert.equal(DEVICE_KEY in file.storage, false);
  assert.equal('tabulaEvents.rooms.v1' in file.storage, true);
});

// Why: on an assigned round the finish line must offer Submit to organiser and show the server's answer, not the copy-and-paste line for other rounds.
test('submitLineHtml: Submit to organizer, then the receipt, the moved words or the final words', () => {
  assert.match(submitLineHtml(null, escapeHtml), /data-vact="asg-submit"[^>]*>Submit to organizer</);
  // CHANGED: the time is in the device's own clock style (was 10:42. only).
  assert.match(submitLineHtml({ status: 'sent', rev: 1, receipt: { at: new Date(2026, 11, 19, 10, 42).getTime(), rev: 1 } }, escapeHtml, false, null, { id: 'sent' }, '#/x'), /Ballot sent[\s\S]*Received at 10:42(\s[AP]M)?\.[\s\S]*Next round[\s\S]*Change the ballot/); // CHANGED: after a good send the button is the way on; "Send the fix" comes only with a change
  assert.match(submitLineHtml({ status: 'sent', rev: 1, receipt: { at: 1, rev: 1 } }, escapeHtml, false, null, { id: 'changed' }), /Send the fix[\s\S]*Changes not sent\./);
  assert.match(submitLineHtml({ status: 'moved' }, escapeHtml), /The organizer moved you\. They have your ballot and will place it\./);
  assert.match(submitLineHtml({ status: 'final' }, escapeHtml), /The organizer has this ballot\. Ask them to change it\./);
});

// Why: no AI on an assigned round, and no new screen or call while the switch is off. These lines are the wiring.
test('page code: an assigned round gets a gate with nothing on; nothing assigned is made while the switch is off', () => {
  const app = read('js/app.js');
  // CHANGED 2026-12-21 because team rounds (round-code.js) have no AI either. Old line: assert.match(app, /return createPageAI\(store, \{ assignedOpen: \(\) => \{ const t = roundTarget\(parseRoute\(location\.hash\)\); const r = t && findRoom\(readRooms\(\), t\.id\); return Boolean\(r && r\.assigned\); \} \}\);/);
  // CHANGED: the call also passes demo and demoAi (was: assignedOpen only). The assignedOpen rule is the same.
  assert.match(app, /return createPageAI\(store, \{ demo: isDemo, demoAi: SAMPLE_AI_ON, assignedOpen: \(\) => \{ const t = roundTarget\(parseRoute\(location\.hash\)\); const r = t && findRoom\(readRooms\(\), t\.id\); return Boolean\(r && \(r\.assigned \|\| r\.teamRound\)\); \} \}\);/);
  // CHANGED: the assigned round's empty gate is run now, not matched as text: page-ai.test.mjs 'an assigned round' (was: a
  // match on `return assignedOpen() ? none : gate`).
  assert.match(app, /\{ const link = takeLink\(ASSIGNED_ROUNDS_ON\); if \(link && env\.assigned\)/, 'a link opened on a running page is taken too');
  // CHANGED: nor in the sample round. Old line:
  // assert.match(app, /if \(ASSIGNED_ROUNDS_ON\) \{\n {4}env\.assigned = createAssigned\(env\);/);
  assert.match(app, /if \(ASSIGNED_ROUNDS_ON && !isDemo\) \{\n {4}env\.assigned = createAssigned\(env\);/);
  // assert.match(app, /let pendingLink = takeLink\(ASSIGNED_ROUNDS_ON\);/); // CHANGED: the link is taken in <head> (assets/link-boot.js) and handed over at boot
  assert.match(app, /let pendingLink = earlyLink \? takeEarlyLink\(ASSIGNED_ROUNDS_ON, earlyLink\) : takeLink\(ASSIGNED_ROUNDS_ON\);/);
  assert.match(read('index.html'), /<head>[\s\S]*<script src="\.\.\/assets\/link-boot\.js"><\/script>[\s\S]*<\/head>/, 'the link leaves the address in <head>');
  // CHANGED 2026-12-21 because a team round has its own finish line, wrapped around this one. Old line: assert.match(read('js/review-screen.js'), /const submitLine = \(r\) => \(r\.assigned && env\.assigned \?/);
  assert.match(read('js/review-screen.js'), /const submitLine = \(r\) => \(r\.teamRound && env\.roundCode \? env\.roundCode\.lineHtml\(r\) : \(r\.assigned && env\.assigned \?/);
});

// Why: practice feedback is a path to a team, not to the organiser.
// On an assigned round its link must not show, even for a room that also holds practice feedback.
test('practice link: never on an assigned round', () => {
  const link = createPracticeFeedbackLink();
  const practiceFeedback = { program: 'team-0001', student: 'student-0001' };
  assert.notEqual(link.footHtml({ practiceFeedback }), '');
  assert.equal(link.footHtml({ practiceFeedback, assigned: { meetId: 'meet-0001' } }), '');
});

// Why: the outbox and the device token belong to this device.
// A restore of an older backup must not bring back an older ballot (it could go out again), and must not sign the judge
// out of the meet.
test('backup and restore: the assigned-round keys never go in a file, and a restore keeps the device\'s own', () => {
  const mine = Object.fromEntries(DEVICE_ONLY_KEYS.map((k) => [k, JSON.stringify({ mine: k })]));
  const file = makeBackup({ ...mine, 'tabulaEvents.rooms.v1': '[]' }, { includeKeys: true, now: '2026-12-19T10:00:00Z' });
  for (const k of DEVICE_ONLY_KEYS) assert.equal(k in file.storage, false, k);
  const old = Object.fromEntries(DEVICE_ONLY_KEYS.map((k) => [k, JSON.stringify({ old: k })]));
  const items = restoreItems(mine, { storage: { ...old, 'tabulaEvents.rooms.v1': '[]' }, includesKeys: false });
  for (const k of DEVICE_ONLY_KEYS) assert.equal(items[k], mine[k], k);
  assert.equal(restoreItems({}, { storage: old, includesKeys: false })[DEVICE_ONLY_KEYS[1]], undefined, 'a file never sets an outbox');
});

// Why: the practice paths check the wire names a round of a meet carries.
// A room with only meet_id or panel_id set must still never show the practice link.
test('practice link: never when only meet_id or panel_id is set', () => {
  const link = createPracticeFeedbackLink();
  const practiceFeedback = { program: 'team-0001', student: 'student-0001' };
  assert.equal(link.footHtml({ practiceFeedback, meet_id: 'meet-0001' }), '');
  assert.equal(link.footHtml({ practiceFeedback, panel_id: 'panel-0001' }), '');
});



// A fake events store (get, set, del) over a Map.
const fakeStore = () => { const m = new Map(); return { m, get: (k, d) => (m.has(k) ? JSON.parse(m.get(k)) : d), set: (k, v) => { m.set(k, JSON.stringify(v)); return true; }, del: (k) => m.delete(k) }; };
const own = { id: 'r-own', createdAt: 1, eventId: 'hi', eventVersion: 1, entries: [], profile: {} };
const mine = (panel) => ({ id: 'r-' + panel, createdAt: 2, eventId: 'hi', eventVersion: 1, entries: [{ id: 'e1', code: 'A12', order: 1, status: 'done' }], profile: {}, assigned: { meetId: 'meet-0001', panelId: panel }, meet_id: 'meet-0001', panel_id: panel });

// Why: an assigned round never enters the local History, so it must not be in its rows, its export or the season file, whichever screen reads them.
test('History, its export and the season file leave assigned rounds out', () => {
  const rooms = [own, mine('panel-0001')];
  assert.deepEqual(historyRows(rooms, null).map((r) => r.id), ['r-own']);
  assert.equal(exportTable(rooms, null, ['r-own', 'r-panel-0001']).length, 1, 'the header only: the own round has no entries, and the assigned one (with an entry) is left out');
  assert.equal(speechSeasonRounds(rooms, null, {}).length, 1);
});

// Why: the codes reminder must show above the comments on an assigned round's Review screen.
test('page code: Review shows the codes reminder on an assigned round', () => {
  assert.equal((read('js/review-screen.js').match(/\.assigned \? `<p class="warn" data-asg-codes>\$\{esc\(CODES_NOTE\)\}<\/p>` : ''/g) || []).length, 3); // CHANGED: was 2; the redraw after a new server answer has it too
  assert.equal(CODES_NOTE, 'Use entry codes, not names.');
});

// Why: local copies must end 2 days after the meet, also rooms never submitted, with the switch on or off.
// And a room the device deleted must never be written back by a screen that still holds it.
test('sweepAssigned: rooms of an ended meet go with the token and answer; a gone room is refused', () => {
  const st = fakeStore();
  st.set(ROOMS_KEY, [own, mine('panel-0001'), mine('panel-0002')]);
  st.set(ASSIGNED_MEETS_KEY, { 'meet-0001': { ends: 0 } });
  st.set(DEVICE_KEY, { 'meet-0001': 'D'.repeat(40) }); st.set(ACCEPTED_KEY, { 'meet-0001': 'test-1' }); st.set(MEET_KEY, { meetId: 'meet-0001' });
  assert.equal(sweepAssigned(st, () => 2 * 24 * 60 * 60 * 1000 - 1), 0, 'not yet 2 days');
  assert.equal(sweepAssigned(st, () => 2 * 24 * 60 * 60 * 1000), 2);
  assert.deepEqual(st.get(ROOMS_KEY, []).map((r) => r.id), ['r-own']);
  assert.deepEqual([st.get(DEVICE_KEY, {}), st.get(ACCEPTED_KEY, {}), st.m.has(MEET_KEY)], [{}, {}, false]);
  assert.equal(assignedGone(st, () => 2 * 24 * 60 * 60 * 1000, mine('panel-0001')), true);
  assert.equal(assignedGone(st, () => 2 * 24 * 60 * 60 * 1000, own), false);
  const fresh = fakeStore();
  fresh.set(ASSIGNED_MEETS_KEY, { 'meet-0001': { ends: 0, gone: ['panel-0001'] } });
  assert.equal(assignedGone(fresh, () => 0, mine('panel-0001')), true, 'lock + receipt: gone at once');
  assert.equal(assignedGone(fresh, () => 0, mine('panel-0002')), false);
});

// Why: a second page deleted the meet and its record; the first page then saved its room again, and no later sweep deleted it.
test('sweepAssigned: a room with no meet record goes on its own last day, set once, also a room with no dates', () => {
  const DAY = 24 * 60 * 60 * 1000, st = fakeStore(), start = 100 * DAY;
  const { createdAt, ...bare } = mine('panel-0002');
  st.set(ROOMS_KEY, [own, { ...mine('panel-0001'), createdAt: start - 9 * DAY, updatedAt: start - 5 * DAY }, bare]);
  const left = (day) => { sweepAssigned(st, () => start + day * DAY); return st.get(ROOMS_KEY, []).map((r) => r.id); };
  assert.deepEqual(left(0), ['r-own', 'r-panel-0001', 'r-panel-0002']);
  assert.deepEqual(left(24), ['r-own', 'r-panel-0001', 'r-panel-0002']);
  assert.deepEqual(left(25), ['r-own', 'r-panel-0002'], '30 days after its words changed');
  assert.deepEqual(left(29), ['r-own', 'r-panel-0002']);
  assert.deepEqual(left(30), ['r-own'], 'no dates: 30 days after the first sweep that saw it');
  assert.equal('lastDay' in st.get(ROOMS_KEY, [])[0], false, 'a room of the judge\'s own is not touched');
  const old = { ...mine('panel-0001'), createdAt: start, updatedAt: start };
  assert.equal(assignedGone(st, () => start + 40 * DAY, old), true, 'a page that still holds it cannot save it again');
  assert.equal(assignedGone(st, () => start + 40 * DAY, { ...old, openedAt: start + 39 * DAY }), false, 'opened again yesterday');
  st.set(ASSIGNED_MEETS_KEY, { 'meet-0001': { ends: start + 39 * DAY } });
  assert.equal(assignedGone(st, () => start + 40 * DAY, { ...old, lastDay: start }), false, 'the record is there again: it decides');
});

// Why: assigned rooms leave the device only to the organiser.
// A backup must not hold them, and a restore must keep the device's own assigned rooms and take none from the file.
test('backup and restore: assigned rooms are left out of the file, and the device keeps its own', () => {
  const file = makeBackup({ [ROOMS_KEY]: JSON.stringify([own, mine('panel-0001')]) }, { now: '2026-12-19T10:00:00Z' });
  assert.deepEqual(JSON.parse(file.storage[ROOMS_KEY]).map((r) => r.id), ['r-own']);
  const items = restoreItems({ [ROOMS_KEY]: JSON.stringify([mine('panel-0002')]) }, { storage: { [ROOMS_KEY]: JSON.stringify([own, mine('panel-0009')]) }, includesKeys: false });
  assert.deepEqual(JSON.parse(items[ROOMS_KEY]).map((r) => r.id), ['r-own', 'r-panel-0002']);
});

// Why: the sweep must run at every start with the switch on or off, the page part must run it when a ballot leaves the outbox, and saveRoom must refuse a gone room.
// These lines are the wiring in app.js and assigned.js.
test('page code: the sweep runs at start and on each dropped ballot; saveRoom refuses a gone room', () => {
  const app = read('js/app.js');
  // assert.match(app, /\n {2}sweepAssigned\(store, env\.now\); \/\/ with the switch on or off/); // CHANGED: guarded, so a failure never stops the app
  assert.match(app, /\/\/ With the switch on or off: assigned rooms the device must no longer keep go at every start[^\n]*\n[^\n]*\n {2}try \{ sweepAssigned\(store, env\.now\); \} catch \{\}/);
  // CHANGED: the switch line has the sample round too. Old line:
  // assert.doesNotMatch(app.slice(0, app.indexOf('sweepAssigned(store, env.now);')), /if \(ASSIGNED_ROUNDS_ON\) \{\n {4}env\.assigned/, 'the sweep is not inside the switch');
  assert.doesNotMatch(app.slice(0, app.indexOf('sweepAssigned(store, env.now);')), /if \(ASSIGNED_ROUNDS_ON && !isDemo\) \{\n {4}env\.assigned/, 'the sweep is not inside the switch');
  assert.match(app, /saveRoom: \(room\) => \(assignedGone\(store, env\.now, room\) \? false : store\.set\(ROOMS_KEY/);
  // assert.match(read('js/assigned.js'), /dropped: \(\) => \{ if \(sweepAssigned\(store, env\.now, outbox\)\) env\.refresh\(\); \},/); // CHANGED: the outbox is the shared client's
  // assert.match(read('js/assigned.js'), /dropped: \(\) => \{ if \(sweepAssigned\(store, env\.now, client\.outbox\)\) env\.refresh\(\); \},/); // CHANGED: the worker's record follows a dropped ballot
  assert.match(read('js/assigned.js'), /dropped: \(\) => \{ if \(sweepAssigned\(store, env\.now, client\.outbox\)\) env\.refresh\(\); client\.worker\(\); \},/);
});

// Why: before boot() takes the link (the page may wait for the writer lock or a recovery), leaving the page or the address must still drop the token.
// Else the link page starts after the judge has left it.
test('page code: a link token waiting for boot is dropped on pagehide and on any address change', () => {
  const app = readFileSync(new URL('./js/app.js', import.meta.url), 'utf8');
  // assert.match(app, /let pendingLink = takeLink\(ASSIGNED_ROUNDS_ON\);\n(?:\/\/.*\n)*window\.addEventListener\('hashchange', \(\) => \{ pendingLink = null; \}\);/); // CHANGED: the link is taken in <head> and handed over at boot
  assert.match(app, /let pendingLink = earlyLink \? takeEarlyLink\(ASSIGNED_ROUNDS_ON, earlyLink\) : takeLink\(ASSIGNED_ROUNDS_ON\);\n(?:\/\/.*\n)*window\.addEventListener\('hashchange', \(\) => \{ pendingLink = null; \}\);/);
  assert.match(app, /window\.addEventListener\('pagehide', \(\) => \{\n {2}pendingLink = null;/);
});

// Why: the session mark decides when cached rooms are hidden.
// Speech Events must use the server's account_mark through the shared rule (core/assigned.js sessionMarkOf), not only
// its own hash.
test('page code: the session mark goes through sessionMarkOf', () => {
  const src = readFileSync(new URL('./js/assigned.js', import.meta.url), 'utf8');
  // assert.match(src, /const markOf = \(profile\) => sessionMarkOf\(profile, /); // CHANGED: the shared client makes the mark
  // assert.match(src, /createAssignedClient\(\{[\s\S]*fallbackMark, keptMeets,/); // CHANGED: the profile read and the mark are the client's own
  // assert.match(src, /createAssignedClient\(\{[\s\S]*keptMeets, \/\/ the profile read and the session mark are the client's own/); // CHANGED: the app hears the shared read's answer too, so AI closes when the session changes
  assert.match(src, /createAssignedClient\(\{[\s\S]*keptMeets, \/\/ the session mark is the client's own/);
  // assert.doesNotMatch(src, /fallbackMark|readProfile/, 'no app copy of the profile read or the mark'); // CHANGED: the shared read is imported; still no copy of it
  assert.match(src, /import \{[^}]*\breadProfile\b[^}]*\} from '\.\.\/\.\.\/core\/assigned-client\.js';/);
  assert.match(src, /const out = await readProfile\(fetch\)/);
  assert.doesNotMatch(src, /fallbackMark|me\/profile/, 'no app copy of the profile read or the mark');
  // assert.match(readFileSync(new URL('../core/assigned-client.js', import.meta.url), 'utf8'), /const mark = sessionMarkOf\(profile, env\.fallbackMark\);/); // CHANGED: the client's default mark
  // assert.match(readFileSync(new URL('../core/assigned-client.js', import.meta.url), 'utf8'), /const mark = sessionMarkOf\(profile, markOf\);/); // CHANGED: account_mark only (no name-and-teams mark)
  assert.match(readFileSync(new URL('../core/assigned-client.js', import.meta.url), 'utf8'), /const mark = sessionMarkOf\(profile\);/);
});

// Why: Speech Events backs up every key it does not list as device-only.
// A key the shared client uses that is missing from that list would put a device token or the outbox into a backup file.
test('every storage key the shared client uses is device-only (never in a backup)', async () => {
  const { KEYS } = await import('./js/assigned.js');
  const { DEVICE_ONLY_KEYS } = await import('./js/store.js');
  for (const k of Object.values(KEYS)) assert.ok(DEVICE_ONLY_KEYS.includes(k), k);
});

// Why: the link taken in <head> must be handed over once.
// With the switch on it opens the link page; with it off the address goes to My day and the link is dropped.
test('takeEarlyLink: the link from <head>, with the switch on or off', async () => {
  const { takeEarlyLink } = await import('./js/assigned.js');
  const hist = { at: null, replaceState(a, b, url) { this.at = url; } };
  const loc = { pathname: '/', search: '' };
  const early = '#/meet/meet-0001/link/' + 'L'.repeat(40);
  assert.deepEqual(takeEarlyLink(true, early, loc, hist), { meetId: 'meet-0001', token: 'L'.repeat(40) });
  assert.equal(hist.at, null, 'the address already shows #/meet/<meet id>');
  assert.equal(takeEarlyLink(false, early, loc, hist), null);
  assert.equal(hist.at, '/#/');
  assert.equal(takeEarlyLink(true, null, loc, hist), null);
});

// Why: one owner rule in both apps: Speech Events shows an assigned room only when the shared client's visible() does.
// CHANGED: roomHidden is gone; Speech Events uses the client's own visible() (the same rule as Debate's). Its cases
// now run in core/assigned-client.test.mjs ('visible: ...'), with both adapters. The old lines:
//   assert.equal(roomHidden(hide(null), of('device:meet-0001'), 'in:a1:aaaa'), false, 'a link room, signed in');
//   assert.equal(roomHidden(hide(null), of('device:meet-0001'), 'out'), false, 'a link room, signed out');
//   assert.equal(roomHidden(hide(null), of('device:meet-0002'), 'out'), true, 'the device mark of a different meet');
//   assert.equal(roomHidden(hide(null), of('in:a1:aaaa'), 'in:a1:bbbb'), true, 'another account');
//   assert.equal(roomHidden(hide(null), of('in:a1:aaaa'), 'in:a1:aaaa'), false, 'the same account');
//   assert.equal(roomHidden(hide('meet-0001'), of('device:meet-0001'), 'out'), true, 'a hidden meet');
//   assert.equal(roomHidden(hide(null), { id: 'r1' }, 'out'), false, 'a practice room');
test('the room list: practice rooms always; an assigned room only when the client shows it', () => {
  const app = read('js/app.js');
  // CHANGED 2026-12-21 because a team round shows only to its owner (a second filter). Old line: assert.match(app, /rooms: \(\) => readRooms\(\)\.filter\(\(r\) => !r\.assigned \|\| Boolean\(env\.assigned && env\.assigned\.visible\(r\.assigned\.meetId, r\.assigned\.panelId, r\.assigned\.owner\)\)\),/);
  assert.match(app, /rooms: \(\) => readRooms\(\)\.filter\(\(r\) => !r\.assigned \|\| Boolean\(env\.assigned && env\.assigned\.visible\(r\.assigned\.meetId, r\.assigned\.panelId, r\.assigned\.owner\)\)\)\.filter\(\(r\) => !r\.teamRound \|\| Boolean\(env\.roundCode && env\.roundCode\.visible\(r\)\)\),/);
  assert.doesNotMatch(read('js/assigned.js'), /export const roomHidden|export const ownerNow/, 'one rule, the client\'s');
});

// Why: a link for a meet the account reached first must move only that meet's rooms of that account to the device.
// Other meets and other accounts keep their owner.
test('reownRooms: one meet of one owner moves; nothing else', async () => {
  const { reownRooms } = await import('./js/assigned.js');
  const m = new Map();
  const store = { get: (k, d) => (m.has(k) ? JSON.parse(m.get(k)) : d), set: (k, v) => { m.set(k, JSON.stringify(v)); return true; } };
  const r = (id, meetId, owner) => ({ id, assigned: { meetId, panelId: 'panel-0001', owner } });
  store.set(ROOMS_KEY, [r('a', 'meet-0001', 'in:a1:x'), r('b', 'meet-0002', 'in:a1:x'), r('c', 'meet-0001', 'in:a1:y'), { id: 'p' }]);
  assert.equal(reownRooms(store, 'in:a1:x', 'device:meet-0001', 'meet-0001'), 1);
  assert.deepEqual(store.get(ROOMS_KEY, []).map((x) => x.assigned && x.assigned.owner), ['device:meet-0001', 'in:a1:x', 'in:a1:y', undefined]);
  // assert.equal(reownRooms(store, 'in:a1:x', 'in:a1:z'), 1, 'no meet: every meet of that owner'); // CHANGED: always one meet (the every-meet path is gone)
  assert.equal(reownRooms(store, 'in:a1:x', 'in:a1:z'), 0, 'no meet named: nothing moves');
});

// Why: with the switch off where push was used, Speech Events must end the push subscription too (as Debate does), or the worker keeps showing notices for a feature that is off.
test('switch off: clearAssignedWorker ends the push subscription where push was used', async () => {
  const { clearAssignedWorker } = await import('./js/assigned.js');
  const { ASSIGNED_PUSH_KEY } = await import('./js/store.js');
  let ended = 0;
  const nav = { serviceWorker: { getRegistration: async () => ({ pushManager: { getSubscription: async () => ({ unsubscribe: async () => { ended++; return true; } }) } }) } };
  const m = new Map();
  // const store = { get: (k, d) => (m.has(k) ? m.get(k) : d) }; // CHANGED: the store deletes the queue key once push is off
  const store = { get: (k, d) => (m.has(k) ? m.get(k) : d), del: (k) => m.delete(k) };
  assert.equal(await clearAssignedWorker(store, nav), false, 'never used here: nothing');
  assert.equal(ended, 0);
  m.set(ASSIGNED_PUSH_KEY, { queue: [] });
  const had = globalThis.indexedDB; globalThis.indexedDB = undefined; // no record store in node: the record part is a no-op
  try { await clearAssignedWorker(store, nav); await clearAssignedWorker(store, nav); } finally { globalThis.indexedDB = had; }
  assert.equal(ended, 1);
  assert.equal(m.has(ASSIGNED_PUSH_KEY), false, 'once done, not again at the next start');
});

// Why: the My rounds status of a round must come from this owner's ballot, not from another account's on the device.
// And a ballot the server answered for good cannot be sent again from the Review screen.
test('My rounds status uses the owner; a final ballot\'s button is off', async () => {
  assert.match(read('js/assigned-screen.js'), /item = \(r\) => part\.itemOf\(part\.meet\(\), r\.panelId\)/); // CHANGED: the list asks once, for the card and the rows
  assert.doesNotMatch(read('js/assigned-screen.js'), /outbox\.find\(/);
  assert.match(submitLineHtml({ status: 'final', error: 'ballot_exists', receipt: null }, escapeHtml), /data-key="asg-submit" disabled>/);
  assert.doesNotMatch(submitLineHtml({ status: 'waiting', receipt: null }, escapeHtml), /disabled/);
  assert.match(submitLineHtml({ status: 'refused', error: 'wrong_kind', receipt: null }, escapeHtml), /disabled>/, 'the other app\'s kind: off too');
});

// Why: Clear this device must clear the worker record and end the push subscription, so no notice of a meet shows again.
test('Clear this device: push used here is turned off', async () => {
  const { clearAssignedDevice } = await import('./js/assigned.js');
  let ended = 0;
  const nav = { serviceWorker: { getRegistration: async () => ({ pushManager: { getSubscription: async () => ({ unsubscribe: async () => { ended++; return true; } }) } }) } };
  const had = globalThis.indexedDB; globalThis.indexedDB = undefined;
  try {
    // assert.equal(await clearAssignedDevice(false, nav), false); // CHANGED: Clear always clears the record and the subscription
    // assert.equal(await clearAssignedDevice(false, nav), true); // CHANGED: no flag (it no longer decides anything)
    // assert.equal(await clearAssignedDevice(true, nav), true);
    assert.equal(await clearAssignedDevice(nav), true);
    assert.equal(await clearAssignedDevice(nav), true);
  } finally { globalThis.indexedDB = had; }
  // assert.equal(ended, 1); // CHANGED: both calls end it now
  assert.equal(ended, 2);
});

// Why: the words judges see on the link page, the list and the submit button come from core TEXT, never from copies.
test('both apps draw the link page, the list and the submit button with core TEXT', async () => {
  const { TEXT } = await import('../core/assigned.js');
  const keys = ['myRounds', 'submit', 'fix', 'linkIntro', 'useHere', 'copyLink', 'askNew', 'pasteLabel', 'pasteUse', 'noMeet', 'loading', 'none', 'checkIn', 'checkAgain', 'alerts', 'accept', 'open', 'round', 'notOpenHere'];
  const code = (src) => src.split('\n').map((l) => l.replace(/(^|\s)\/\/ .*$/, '')).join('\n'); // the code, not its comments
  const files = { debate: code(readFileSync(new URL('../js/assigned.js', import.meta.url), 'utf8')), screen: code(read('js/assigned-screen.js')), events: code(read('js/assigned.js')), app: code(read('js/app.js')) };
  for (const k of keys) {
    assert.ok(TEXT[k], k);
    // A copy: the words as a whole string or as a whole element text (a longer sentence may name them).
    const copies = [`'${TEXT[k]}'`, `>${TEXT[k]}<`, `"${TEXT[k]}"`];
    for (const [name, src] of Object.entries(files)) assert.equal(copies.some((c) => src.includes(c)), false, name + ' keeps a copy of ' + k);
  }
  assert.ok(files.debate.includes('ASG.TEXT.submit') && files.events.includes('TEXT.submit') && files.screen.includes('TEXT.askNew'));
});

// Why: the server compares codes exactly (case, order), so the ballot names the server's raw codes in panel order, with ranks and comments under them.
test('assignedPayload: codes, ranks and comments under the server\'s raw codes, in panel order', () => {
  const r = room([entry('B07', '2'), entry('A12', '1', { comment: 'Kept.' })]);
  r.assigned.codes = ['a12', 'B07']; // the server's strings; the room moved B07 first
  const p = assignedPayload(r).payload;
  assert.deepEqual([p.codes, p.ranks, p.comments.a12], [['a12', 'B07'], { B07: 2, a12: 1 }, 'Kept.']);
  assert.deepEqual(serverCodes({ source: { speakers: [{ code: 'B07', order: 2 }, { code: 'a12', order: 1 }] } }), ['a12', 'B07']);
});

// Why: a room must take the organiser's codes again on reopen when they differ at the same version (a ballot refused as changed), and not reset when nothing changed.
test('assignedRoomChanged: a new version or other codes; a Move or nothing is no change', () => {
  const r = room([entry('B07', '2'), entry('A12', '1')]);
  r.assigned.codes = ['A12', 'B07'];
  const round = (speakers, v = 1) => ({ panelVersion: v, source: { speakers } });
  assert.equal(assignedRoomChanged(r, round([{ code: 'A12', order: 1 }, { code: 'B07', order: 2 }])), false, 'the room moved B07 first: no change');
  assert.equal(assignedRoomChanged(r, round([{ code: 'A12', order: 1 }, { code: 'B07', order: 2 }], 2)), true);
  assert.equal(assignedRoomChanged(r, round([{ code: 'A12', order: 1 }, { code: 'C33', order: 2 }])), true);
});

// Why: on an assigned room the entries are the organiser's: no Add and no Remove in the menus (Move and No show stay).
test('roster menus: no Add or Remove on an assigned room', async () => {
  const { rowMenuItems, roomMenuItems } = await import('./js/room-screen.js');
  const r = room([entry('A12', '1'), entry('B07', '2')]);
  assert.deepEqual(rowMenuItems(r, r.entries[0], 1).map((i) => i.id), ['up', 'down', 'end', 'noshow']);
  assert.ok(rowMenuItems({ ...r, assigned: undefined }, r.entries[0], 1).some((i) => i.id === 'remove'));
  assert.equal(roomMenuItems({ assigned: true }).some((i) => i.id === 'add'), false);
  assert.ok(roomMenuItems({}).some((i) => i.id === 'add'));
  assert.match(read('js/room-screen.js'), /if \(r\.assigned && \(action === 'add' \|\| action === 'remove'\)\) return;/);
  assert.match(read('js/room-screen.js'), /: r\.assigned \? '<p class="muted">This round has no entries\. Ask the organizer\.<\/p>'/, 'an empty assigned room has no Add button');
});

// Why: "Check it before you send." must not cover the server's last word, and ends only when a ballot was queued.
test('submit line: the check line never covers a final answer; the room keeps it when nothing was queued', () => {
  assert.doesNotMatch(submitLineHtml({ status: 'final', error: 'ballot_final' }, escapeHtml, true), /Check it before you send/);
  assert.match(read('js/assigned.js'), /if \(a\.changed && queued\(item\)\) env\.saveRoom/);
});

// Why: two server codes that one room would hold as one entry (case, or the end spaces) cannot each be ranked, so such a round must not open; long codes must not be cut.
test('codesCollide: codes equal in capitals collide; long codes are kept whole', () => {
  const round = (codes) => ({ source: { speakers: codes.map((code, i) => ({ code, order: i + 1 })) } });
  assert.equal(codesCollide(round(['a7', 'A7'])), true);
  assert.equal(codesCollide(round(['LINCOLN-HS-01', 'LINCOLN-HS-02'])), false);
  assert.deepEqual(speakingOrder(round(['LINCOLN-HS-01', 'LINCOLN-HS-02'])).map((e) => e.code), ['LINCOLN-HS-01', 'LINCOLN-HS-02']);
  // assert.match(read('js/assigned.js'), /if \(codesCollide\(round\)\) \{ env\.ui\.toast\(TEXT\.codesCollide, \{ kind: 'error', key: 'assigned' \}\); return null; \}/); // CHANGED: open checks every round problem (roundProblem), the collision among them
  assert.match(read('js/assigned.js'), /const problem = roundProblem\(round\);\n {4}if \(problem\) \{ env\.ui\.toast\(problem, \{ kind: 'error', key: 'assigned' \}\); return null; \}/);
});

// Why: the server compares codes exactly, so ratings and no-shows must also go under the server's raw codes.
test('assignedPayload: ratings and no-shows under the server\'s raw codes', () => {
  const r = room([entry('A12', '1', { rating: 90 }), entry('B07', null, { status: 'noShow' })]);
  r.profile = { id: 'rules-1', ranks: true, ratings: true };
  r.assigned.codes = ['a12', 'b07'];
  const p = assignedPayload(r);
  assert.ok(p.payload, p.err);
  assert.deepEqual([p.payload.ratings, p.payload.no_show], [{ a12: 90 }, ['b07']]);
});

// Why: a round this device cannot judge right (a blank or non-text code, more entries than a room holds, two codes alike, also past 40 characters) must not open, with a line to ask the organiser.
test('roundProblem: blank or non-text codes, too many entries, codes alike', async () => {
  const { TEXT } = await import('../core/assigned.js');
  const round = (codes) => ({ source: { speakers: codes.map((code, i) => ({ code, order: i + 1 })) } });
  assert.equal(roundProblem(round(['A12', 'B07'])), '');
  assert.equal(roundProblem(round(['A12', ' '])), TEXT.codesUnusable);
  assert.equal(roundProblem(round(['A12', 7])), TEXT.codesUnusable);
  assert.equal(roundProblem(round(Array.from({ length: 31 }, (_, i) => 'C' + i))), TEXT.codesUnusable);
  assert.equal(roundProblem(round(['x'.repeat(40) + '1', 'x'.repeat(40) + '2'])), TEXT.codesCollide, 'alike in the first 40 characters');
  assert.equal(roundProblem(round(Array.from({ length: 12 }, (_, i) => 'C' + i))), '');
});

// Why: an assigned round larger than the rules profile's cap (finals, group events) must still open, with a room that holds every entry, also after a refresh.
test('assigned rooms hold every entry of a large round', () => {
  const speakers = Array.from({ length: 12 }, (_, i) => ({ code: 'C' + i, order: i + 1 }));
  const round = { event: { id: 'hi' }, label: 'Final', panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2, kind: 'speech', rules: rules(), source: { speakers } };
  const data = { events: { get: () => ({ id: 'hi', version: 1 }) }, profiles: { get: () => ({ id: 'p' }) } };
  const opts = assignedRoomOpts(round, data, 'meet-0001', 1, 'x');
  assert.deepEqual([opts.entries.length, opts.profile.maxEntries], [12, 12]);
  const small = room([entry('A12', '1')]); small.assigned.codes = ['A12'];
  assert.equal(refreshAssignedRoom(small, { ...round, panelVersion: 2 }).profile.maxEntries, 12);
});

// Why: the check line must not cover a held ballot's gated text from the server.
test('submit line: a held ballot keeps the server\'s text under a changed round', () => {
  assert.match(submitLineHtml({ status: 'held', error: 'not_available', errorText: 'Fictional gated text.' }, escapeHtml, true), /Fictional gated text\./);
});

// Why: a round's rating range reached the device, but the room had no rating field, so no judge could give a rating.
// Ratings are the judge's choice: none sends no ratings and asks for none; one asks for all, or the board is uneven.
test('ratings: a round with a points range offers them in that range, all or none; a round without one offers none', () => {
  const round = (points) => ({ panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2, kind: 'speech', label: 'Round 1', recordingAllowed: false, event: { id: 'oo' },
    rules: { points: points || { min: 70, max: 100, step: 1 }, source: points ? { points } : {} }, source: { room: 'D-1', speakers: [{ code: 'A12', order: 1 }, { code: 'B07', order: 2 }] } });
  const data = { events: new Map([['oo', { id: 'oo' }]]), profiles: new Map([['nsda-district', JSON.parse(read('./profiles/nsda-district.v1.json'))]]) };
  const made = (points) => assignedRoomOpts(round(points), data, 'meet-0001', 0, 'o').profile;
  assert.equal(ratingScale(made(null)).kind, 'none');
  const profile = made({ min: 80, max: 90, step: 0.5 });
  assert.deepEqual(ratingScale(profile), { kind: 'points', min: 80, max: 90, step: 0.5, fellBack: false, optional: true });
  assert.equal(data.profiles.get('nsda-district').rating, 'none', 'the shared profile does not change');

  const a = { meetId: 'meet-0001', panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2, rules: { points: { min: 80, max: 90, step: 0.5 } } };
  const board = (x, y) => ({ ...room([entry('A12', '1', { rating: x }), entry('B07', '2', { rating: y })]), profile, assigned: a });
  assert.deepEqual(assignedPayload(board(null, null)).payload.ratings, {});
  assert.deepEqual(ranksBlock(board(null, null)).rated, false, 'no empty Rating column to review');
  assert.match(problemsHtml(board(null, null), { tapMode: true }), /Every speaker has a rank\./);
  assert.equal(assignedPayload(board('88.5', null)).err, 'Give B07 a rating, or clear every rating.');
  assert.match(assignedPayload(board('88.5', '95')).err, /B07: Use a number from 80 to 90/);
  assert.deepEqual(assignedPayload(board('88.5', '81')).payload.ratings, { A12: 88.5, B07: 81 });
  assert.ok(rankHelpLines({ profile }).includes('You can also give points from 80 to 90: to every speaker, or to none.'));
  assert.match(boardHtml(board(null, null), { tapMode: true, limit: 600, now: 0 }), /aria-label="Rating for A12, 80 to 90"/);
  assert.match(optionalLine(ratingScale(profile)), /Points from 80 to 90 are optional\. Give them to every speaker, or to none\./);
  assert.equal(optionalLine(ratingScale(made(null))), '');

  // A range this app cannot show, or a broken one, must never stop the ballot: the round offers no ratings.
  for (const bad of [{ min: 0.5, max: 9.5, step: 0.5 }, {}, { min: 90, max: 80, step: 1 }]) {
    const p = made(bad);
    assert.equal(ratingScale(p).kind, 'none');
    assert.equal(assignedPayload({ ...board(null, null), profile: p }).err, undefined);
  }
  // The organiser takes the range away: the field and the ratings given both go.
  const none = refreshAssignedRoom(board('88.5', '81'), round(null));
  assert.equal(ratingScale(none.profile).kind, 'none');
  assert.equal('ratingOptional' in none.profile, false);
  assert.deepEqual(assignedPayload(none).payload.ratings, {});

  // A changed round takes the new range and keeps the ratings given.
  const kept = refreshAssignedRoom({ ...board('88.5', '81'), profile: data.profiles.get('nsda-district') }, round({ min: 70, max: 100, step: 1 }));
  assert.equal(ratingScale(kept.profile).max, 100);
  assert.equal(kept.entries[0].rating, '88.5');
});

// Why: a room named "Room 103" showed as "Room Room 103". The word is added only to a name that lacks it.
test('roomLabel: "Room" is not said twice', () => {
  for (const [name, want] of [['103', 'Room 103'], ['D-12', 'Room D-12'], ['Room 103', 'Room 103'], ['ROOM 7', 'ROOM 7'], ['room9', 'room9'], ['Roomy Hall', 'Room Roomy Hall'], ['', ''], [undefined, '']]) {
    assert.equal(roomLabel(name), want, String(name));
  }
});

// Why: after a 401 Review said "The organiser did not take your ballot." The organiser never saw it; only the sign-in failed.
test('sendState: a ballot the sign-in stopped is not sent yet, and the line says what to do', () => {
  const r = room([entry('A12', '1'), entry('B07', '2')]);
  const it = { status: 'refused', error: 'signin', rev: 1, payload: assignedPayload(r).payload };
  const s = sendState(r, it);
  assert.deepEqual([s.id, s.label, s.save], ['signin', 'Not sent yet', 'Your ballot is only on this device and is not sent yet. Sign in if the page asks, then press "Submit to organizer".']);
  const fix = sendState(r, { ...it, rev: 2, receipt: { rev: 1 } });
  assert.equal(sendState(r, { ...it, receipt: { rev: 1 } }).id, 'sent', 'the same ballot pressed again: the organizer has it');
  assert.equal(sendState({ ...r, reasonForRank: 'Another reason.' }, { ...it, receipt: { rev: 1 } }).id, 'changed');
  assert.deepEqual([fix.id, fix.label], ['changed', 'Changes not sent']);
  assert.equal(fix.save, 'The organizer has your earlier ballot. This one is only on this device and is not sent yet. Sign in if the page asks, then press "Send the fix".');
});

// Why: "Clear this device" said nothing about a ballot that a 401 had stopped, and it was lost.
test('unsentBallots: a ballot the sign-in stopped counts, unless the organizer has this very ballot', () => {
  const count = (...list) => unsentBallots({ get: () => Object.fromEntries(list.map((x, i) => ['b' + i, x])) });
  const it = { status: 'refused', error: 'signin', rev: 2 };
  assert.equal(count(it, { ...it, receipt: { rev: 1 } }), 2);
  assert.equal(count({ ...it, receipt: { rev: 2 } }, { status: 'sent' }, { status: 'refused', error: 'panel_changed' }), 0);
  assert.equal(count({ status: 'waiting' }, { status: 'sending' }, { status: 'held' }), 3);
});

// Why: "Room notes" sounds private, but the organiser gets this text and the students may read it. On an assigned round
// with ratings and no ranks each place names it for what it is. Every other round keeps its own words.
test('an assigned round with no ranks says "Reason for the ratings", never "Room notes"', () => {
  const base = room([entry('A12', ''), entry('B07', '')]);
  const words = (r) => { const all = checklist(r).map((c) => c.label).join('|') + commentsStageHtml(r, { order: 'speaking', editing: null }) + reasonCardHtml(r, true, '') + copyAllText(r, null) + JSON.stringify(printModel(r, null, 0));
    return ['Reason for the ratings', 'Room notes', 'Reason for rank'].map((w) => all.split(w).length - 1); };
  const noRanks = { ...base, profile: { id: 'rules-1', ranks: 'off' } };
  const [ratings, notes, rank] = words(noRanks);
  assert.ok(ratings >= 5, 'the check, the row, the card, Copy all and the print sheet: ' + ratings);
  assert.deepEqual([notes, rank], [0, 0]);
  const own = words({ ...noRanks, assigned: undefined });
  assert.equal(own[0], 0); assert.ok(own[1] > 0, 'an own round keeps "Room notes"');
  const ranked = words(base);
  assert.deepEqual([ranked[0], ranked[1]], [0, 0]); assert.ok(ranked[2] > 0);
});

// Why: after an earlier link's room and the account's room became one owner's, Open took the first in the list: it could show
// the old words, and "Send the fix" would have put them over the newer ballot.
test('roomOf: of two rooms for one round the one changed last opens, and an untouched one never hides the other', async () => {
  const { roomOf } = await import('./js/assigned.js');
  const r = (id, createdAt, updatedAt, o = {}) => ({ id, createdAt, updatedAt, assigned: { meetId: 'meet-0001', panelId: 'panel-0001', owner: 'device:x', ...o } });
  const pick = (...l) => (roomOf(l, 'meet-0001', 'panel-0001', 'device:x') || {}).id;
  assert.equal(pick(r('old', 1, 5), r('new', 2, 9)), 'new');
  assert.equal(pick(r('new', 2, 9), r('old', 1, 5)), 'new');
  assert.equal(pick(r('untouched', 20, 20), r('words', 1, 5)), 'words');
  assert.equal(pick(r('first', 3, 3), r('second', 2, 2)), 'first', 'neither has work: as before');
  assert.equal(pick(null, r('a', 1, 9, { owner: 'in:a1:x' }), r('b', 1, 9, { panelId: 'panel-0002' })), undefined, 'only this owner\'s, and this round\'s');
});

// Why: a ballot the organizer discarded still read "Sent". It is not sent now, and the judge is asked for a new one.
test('sendState and the submit line: a discarded ballot is not sent, and other entries say "Round changed"', async () => {
  const { submitLineHtml } = await import('./js/assigned.js');
  const r = room([entry('A12', '1'), entry('B07', '2')]), it = { status: 'discarded', receipt: null, rev: 1, payload: assignedPayload(r).payload }, s = sendState(r, it);
  assert.deepEqual([s.id, s.label], ['none', 'Not sent']);
  const html = submitLineHtml(it, (x) => x, true, 1, s);
  assert.ok(html.includes('The organizer changed this round. Check it before you send.') && html.includes('Submit to organizer') && !html.includes('disabled') && !html.includes('Ballot sent'), html);
  assert.equal(sendState({ ...r, assigned: { ...r.assigned, codes: ['A12', 'B07'] } }, it, { source: { speakers: [{ code: 'C01', order: 1 }, { code: 'B07', order: 2 }] } }).label, 'Round changed');
  assert.equal(unsentBallots({ get: () => ({ a: it }) }), 1, '"Clear this device" names it');
});
