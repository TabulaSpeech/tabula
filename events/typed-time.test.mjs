// Why: in a recorded round the typed time is the only time on the ballot; if it were read wrong, flagged unlike a timed run, or changed an old round, the judge would copy a wrong time or rank into Tabroom.
// Tests for recorded and online rounds (events/js/typed-time.js and events/js/typed-time-view.js). Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadEventData } from './js/data.js';
import { createRoom, updateEntry, entryOf } from './js/room.js';
import { stoppedTiming, graceOf, limitOf, maxUsed, signalPoints, timerFace } from './js/timer.js';
import { cueStep } from './js/timer-cue.js';
import { speechLimit, totalUsedAt } from './js/prep.js';
import { runsAt, storedRunsLine, runsLine } from './js/runs.js';
import { rowTrackHtml } from './js/time-track.js';
import { rowTrackLine } from './js/timer-card-html.js';
import { boardCtx, withRanks } from './js/board.js';
import { ranksProblems, printModel, cards } from './js/ballot.js';
import { migrateRoom } from './js/migrate.js';
import { readBackup } from './js/settings.js';
import { ROOMS_KEY } from './js/store.js';
import {
  deliveryOf, isRecorded, parseTypedTime, typedTiming, withTypedTime, withTypedRuns, typedRunSecs, setDelivery, DELIVERY_DEFAULT, typedBefore, restoreTyped, withTypedCx, clockRunning,
} from './js/typed-time.js';
import { typedFields, typedCardHtml, deliveryFoldHtml, typedTimeParts, withoutCxButtons } from './js/typed-time-view.js';
import { crossExHtml } from './js/cross-ex-view.js';
import { cxUsed, startCx } from './js/cross-ex.js';
import { waitingLine } from './js/draw-gap.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const DATA = await loadEventData(async (p) => JSON.parse(read(p)));
const OO = DATA.events.get('oo');
const IMP = DATA.events.get('imp');
const PCC = DATA.events.get('pcc');
const DISTRICT = DATA.profiles.get('nsda-district');
const NOW = 1764500000000;
let n = 0;
const mk = (p) => p + (++n);
const roomOf = (event, codes) => createRoom({ event, profile: DISTRICT, entries: codes.map((code) => ({ code })), now: NOW, makeId: mk });

// Why: a judge copies the time from a video player or types it on a phone pad with no colon; a shape the app refused,
// or read as a different time ("5.4" as 5:40), would put a wrong time and a wrong flag on the ballot.
test('typed times: the accepted shapes all read as minutes and seconds', () => {
  const cases = { '5:40': 340, '05:40': 340, ':40': 40, '0:45': 45, '5.40': 340, '5,40': 340, '5 40': 340, ' 5:40 ': 340, '540': 340,
    '1030': 630, '5': 300, '12': 720, '5m40s': 340, '5m 40s': 340, '5 min 40 sec': 340, '5m': 300, '40s': 40, '90s': 90, '40 sec': 40, '10:00': 600, '5:40.3': 340, '5:40,9': 340 };
  for (const [text, sec] of Object.entries(cases)) assert.deepEqual(parseTypedTime(text), { ok: true, sec }, text);
  assert.deepEqual(parseTypedTime(''), { ok: true, sec: null }, 'empty is no time, not an error');
  assert.deepEqual(parseTypedTime('   '), { ok: true, sec: null });
  assert.deepEqual(parseTypedTime(null), { ok: true, sec: null });
});

// Why: an impossible time must never reach the ballot; each refusal must say in plain words what to type instead.
test('typed times: impossible values are refused with a plain message', () => {
  const bad = (text, opts, re) => { const r = parseTypedTime(text, opts); assert.equal(r.ok, false, text); assert.match(r.error, re, text); assert.ok(!/NaN|undefined/.test(r.error)); };
  bad('5:4', null, /two digits for the seconds/);
  bad('5.4', null, /two digits for the seconds/);
  bad('5:400', null, /two digits/);
  bad('5:75', null, /Seconds go up to 59\. Type 6:15/);
  bad('575', null, /Seconds go up to 59\. Type 6:15/);
  bad('5m75s', null, /Seconds go up to 59/);
  bad('-1:00', null, /below 0:00/);
  bad('−0:30', null, /below 0:00/);
  bad('0:00', null, /above 0:00/);
  bad('0', null, /above 0:00/);
  bad('1:05:00', null, /not hours long/);
  bad('abc', null, /minutes and seconds, for example 5:40/);
  bad('5:40pm', null, /minutes and seconds/);
  bad('20:00', { max: maxUsed(600), limit: 600 }, /^20:00 is more than 9:59 over the 10:00 limit/);
  assert.deepEqual(parseTypedTime('19:59', { max: maxUsed(600), limit: 600 }), { ok: true, sec: 1199 }, 'the limit plus 9:59 is the most, as on the timer');
});

// Why: the rule "old rounds read as live" is what keeps every saved round and backup working as it did; if the read
// added a field or read a missing one as recorded, an old room would lose its timer or change on disk.
test('delivery: old rounds and old backups read as live, with no field added', () => {
  const old = JSON.parse(read('fixtures/old/room-hi.json'));
  assert.ok(!('delivery' in old), 'the fixture is from before typed times');
  const migrated = migrateRoom(old);
  assert.ok(!('delivery' in migrated), 'the read-time migration adds no delivery field');
  assert.equal(deliveryOf(old), 'live');
  assert.equal(deliveryOf(migrated), 'live');
  const b = readBackup(read('fixtures/old/backup.json'));
  const rooms = JSON.parse(b.storage[ROOMS_KEY]);
  assert.ok(rooms.length >= 3);
  for (const r of rooms) { assert.ok(!('delivery' in r)); assert.equal(deliveryOf(r), 'live'); assert.equal(isRecorded(r), false); }
  assert.equal(DELIVERY_DEFAULT, 'live');
  assert.equal(deliveryOf(null), 'live');
  assert.equal(deliveryOf({ delivery: 'video' }), 'live', 'an unknown value reads as live');
  const rec = migrateRoom(Object.assign({}, old, { delivery: 'recorded' }));
  assert.equal(rec.delivery, 'recorded', 'a recorded round keeps its delivery through the migration');
  assert.equal(isRecorded(rec), true);
  assert.equal(roomOf(OO, ['A1']).delivery, undefined, 'a new round is live unless the judge picks typed times');
});

// Why: a typed time must flag, track, rank and print exactly as the same time from the live timer, or the same speech
// would get a different ballot depending on how it was timed.
test('a typed time drives the same flags, row track, rank rule and Review as a timed run', () => {
  const limit = limitOf(OO); const grace = graceOf({ profile: DISTRICT });
  for (const sec of [300, 600, 615, 630, 631, 700]) {
    const typed = typedTiming(roomOf(OO, ['A1']).entries[0].timing, sec, limit, grace, NOW);
    const run = { kind: 'speech', endAt: NOW, startLeft: limit };
    const timed = stoppedTiming(roomOf(OO, ['A1']).entries[0].timing, run, limit - sec, limit, grace, NOW);
    assert.equal(typed.usedMs, timed.usedMs, sec + ' used');
    assert.equal(typed.overLimit, timed.overLimit, sec + ' over limit');
    assert.equal(typed.overGrace, timed.overGrace, sec + ' over grace');
    assert.equal(typed.run, null, 'no clock runs for a typed time');
    const te = { status: 'done', timing: typed }; const de = { status: 'done', timing: timed };
    assert.equal(rowTrackHtml(te, OO, limit, grace, NOW), rowTrackHtml(de, OO, limit, grace, NOW), sec + ' row track');
    assert.equal(rowTrackLine(te, sec, 'T'), rowTrackLine(de, sec, 'T'), sec + ' row line');
    assert.deepEqual(timerFace(te, limit, grace, NOW), timerFace(de, limit, grace, NOW), sec + ' card face');
  }
  // The rank rule (noFirst under the district profile) and Review read the typed flag.
  let r = roomOf(OO, ['A1', 'B2']);
  const [a, b] = r.entries;
  r = updateEntry(r, a.id, (e) => withTypedTime(e, 700, limit, grace, NOW), NOW);
  r = updateEntry(r, b.id, (e) => withTypedTime(e, 540, limit, grace, NOW), NOW);
  assert.equal(entryOf(r, a.id).status, 'done');
  assert.equal(boardCtx(r).overGrace[a.id], true);
  assert.equal(boardCtx(r).overGrace[b.id], undefined);
  const ranked = withRanks(r, { [a.id]: 1, [b.id]: 2 }, NOW);
  assert.ok(ranksProblems(ranked).length > 0, 'an over-grace typed time cannot sit at rank 1 under noFirst');
  assert.equal(JSON.stringify(ranksProblems(withRanks(r, { [a.id]: 2, [b.id]: 1 }, NOW))), '[]');
  const print = JSON.stringify(printModel(r, OO));
  assert.match(print, /11:40/, 'the print sheet shows the typed time');
});

// Why: a typed time is final; the judge corrects a slip by typing again, and the flag must follow the new time
// (unlike the live timer's sticky flag, which guards against a clock that ran on).
test('retyping replaces the time and its flags; clearing goes back to waiting', () => {
  const limit = limitOf(OO); const grace = graceOf({ profile: DISTRICT });
  const e0 = roomOf(OO, ['A1']).entries[0];
  const over = withTypedTime(e0, 700, limit, grace, NOW);
  assert.equal(over.timing.overGrace, true);
  const fixed = withTypedTime(over, 590, limit, grace, NOW);
  assert.equal(fixed.timing.overGrace, false);
  assert.equal(fixed.timing.overLimit, false);
  assert.equal(fixed.timing.runs.filter((x) => x.kind === 'speech').length, 1, 'one speech record, not one per save');
  const cleared = withTypedTime(fixed, 0, limit, grace, NOW);
  assert.equal(cleared.status, 'waiting');
  assert.equal(cleared.timing.usedMs, 0);
  assert.deepEqual(cleared.timing.runs, []);
  assert.equal(withTypedTime(Object.assign({}, e0, { status: 'crossEntered' }), 0, limit, grace, NOW).status, 'crossEntered');
  assert.equal(JSON.stringify(e0.timing), JSON.stringify(roomOf(OO, ['A1']).entries[0].timing), 'the entry given in is not changed');
});

// Why: the buzz and the spoken signal are for a live speaker; firing them for a time typed after the video would buzz
// the judge's phone for no reason.
test('timer cues never fire for a typed time', () => {
  const limit = limitOf(OO); const grace = graceOf({ profile: DISTRICT });
  const e = withTypedTime(roomOf(OO, ['A1']).entries[0], 700, limit, grace, NOW);
  const face = timerFace(e, limit, grace, NOW);
  assert.equal(face.running, false);
  const res = cueStep(null, { id: 'r:e', running: face.running, left: face.left, points: signalPoints(limit, grace), grace });
  assert.equal(res.cue, null);
});

// Why: PCC has one limit for two runs; if the typed runs did not add up on the one clock, the flag, the rank rule and
// the "Pro 4:12 · Con 3:58" line on Review would disagree.
test('PCC: one field per run; the runs add up on the one clock and keep the split', () => {
  const limit = limitOf(PCC); const grace = graceOf({ profile: DISTRICT });
  const e0 = roomOf(PCC, ['P1']).entries[0];
  const sides = PCC.runs;
  const res = withTypedRuns(e0, sides, { pro: 252, con: 238 }, limit, grace, NOW);
  assert.equal(res.error, '');
  assert.equal(res.entry.timing.usedMs, 490000);
  assert.equal(res.entry.status, 'done');
  assert.equal(storedRunsLine(res.entry, PCC), 'Pro 4:12 · Con 3:58');
  assert.equal(runsLine(res.entry, PCC, NOW, limit), 'Pro 4:12 · Con 3:58', 'the live line reads the same split');
  assert.deepEqual(runsAt(res.entry, PCC, NOW, limit).map((x) => x.ms), [252000, 238000]);
  assert.deepEqual(typedRunSecs(res.entry, PCC, NOW, limit), { pro: 252, con: 238 });
  // A live split where a −10 s took the clock under the fixed Pro run: the fields add up to the clock, not more.
  const under = Object.assign({}, e0, { timing: Object.assign({}, e0.timing, { usedMs: 240000 }), runs: [{ side: 'pro', startedAt: NOW, ms: 245000 }, { side: 'con', startedAt: NOW, ms: 0 }] });
  assert.deepEqual(typedRunSecs(under, PCC, NOW, limit), { pro: 240, con: 0 });
  const over = withTypedRuns(e0, sides, { pro: 400, con: 300 }, limit, grace, NOW).entry;
  assert.equal(over.timing.overGrace, true, '11:40 is past 10:30 plus grace');
  const proOnly = withTypedRuns(e0, sides, { pro: 252, con: 0 }, limit, grace, NOW).entry;
  assert.equal(storedRunsLine(proOnly, PCC), 'Pro 4:12');
  const conOnly = withTypedRuns(e0, sides, { pro: 0, con: 200 }, limit, grace, NOW).entry;
  assert.equal(storedRunsLine(conOnly, PCC), 'Pro 0:00 · Con 3:20', 'the split stays in order');
  const big = withTypedRuns(e0, sides, { pro: 900, con: 900 }, limit, grace, NOW);
  assert.match(big.error, /add up to 30:00, more than 9:59 over the 10:30 limit/);
  assert.equal(big.entry, e0);
  assert.equal(cards(Object.assign({}, roomOf(PCC, ['P1']), { entries: [res.entry] }), null, PCC)[0].runs, 'Pro 4:12 · Con 3:58');
  const fields = typedFields(res.entry, PCC, NOW, limit);
  assert.deepEqual(fields.map((f) => [f.id, f.label, f.value]), [['typed-pro', 'Pro time', '4:12'], ['typed-con', 'Con time', '3:58']]);
});

// Why: in a recorded impromptu the judge sees only the speech; counting untracked prep, or touching prep data, would
// change the shared-limit math the live timer uses.
test('prep events: the field is the speech time only; prep is not tracked', () => {
  const limit = limitOf(IMP); const grace = graceOf({ profile: DISTRICT });
  const e0 = roomOf(IMP, ['I1']).entries[0];
  const fields = typedFields(e0, IMP, NOW, limit);
  assert.deepEqual(fields.map((f) => [f.id, f.label]), [['typed-speech', 'Speech time']]);
  const lim = speechLimit(e0.timing, NOW, limit);
  assert.equal(lim, limit, 'with no prep the speech has the whole limit');
  const e = withTypedTime(e0, 300, lim, grace, NOW);
  assert.equal(e.timing.prepMs || 0, 0);
  assert.equal(totalUsedAt(e.timing, NOW, limit), 300);
  // Prep left from a live part goes on a typed save: the speech is judged against the whole limit, as the card says.
  const withPrep = Object.assign({}, e0, { timing: Object.assign({}, e0.timing, { prepMs: 120000, prepRun: null }) });
  const typedPrep = withTypedTime(withPrep, 390, limit, grace, NOW);
  assert.equal(typedPrep.timing.prepMs, 0);
  assert.equal(typedPrep.timing.overGrace, false, '6:30 is inside 7:00');
  assert.equal(totalUsedAt(typedPrep.timing, NOW, limit), 390);
  assert.ok(!('prepMs' in withTypedTime(roomOf(OO, ['A1']).entries[0], 300, 600, 30, NOW).timing), 'no prep fields added to an event with no prep');
  const html = typedCardHtml(e, { fields: typedFields(e, IMP, NOW, limit), used: 300, speechLimit: lim, limit, grace, shared: true, runs: false });
  assert.match(html, /speech time only/);
  assert.match(html, /Prep is not timed in a recorded round/);
});

// Why: switching to typed times while a clock runs would leave a run nobody can stop; the switch must wait for a stop.
test('delivery: the switch is refused while a clock runs and keeps the times', () => {
  let r = roomOf(OO, ['A1']);
  const id = r.entries[0].id;
  r = updateEntry(r, id, (e) => Object.assign({}, e, { timing: Object.assign({}, e.timing, { run: { kind: 'speech', endAt: NOW + 1000, startLeft: 600 } }) }), NOW);
  assert.match(setDelivery(r, 'recorded', NOW).refused, /Stop the clock first/);
  r = updateEntry(r, id, (e) => Object.assign({}, e, { timing: Object.assign({}, e.timing, { run: null, usedMs: 300000 }) }), NOW);
  const rec = setDelivery(r, 'recorded', NOW + 5);
  assert.equal(rec.refused, '');
  assert.equal(rec.room.delivery, 'recorded');
  assert.equal(rec.room.updatedAt, NOW + 5);
  assert.equal(entryOf(rec.room, id).timing.usedMs, 300000, 'a timed time stays');
  assert.equal(setDelivery(rec.room, 'recorded', NOW).room, rec.room, 'no change, same room');
  assert.equal(setDelivery(rec.room, 'live', NOW).room.delivery, 'live');
  assert.match(setDelivery(r, 'tape', NOW).refused, /Pick/);
});

// Why: the hook must hide the Start and Stop card and its shortcuts only in a recorded round; a mistake here would
// either break the live timer for every room or leave a clock that can start in a typed round.
test('typedTimeParts: clock parts step aside in a recorded round only', () => {
  const calls = [];
  const clock = { clock: true, stageHtml: () => 'CARD', mounted: () => calls.push('mounted'), holdsPrimary: () => true, run: () => true, rowExtra: () => 'TIME' };
  const other = { stageHtml: () => 'NOTES' };
  const parts = typedTimeParts([other, clock, other]);
  assert.equal(parts.length, 5);
  assert.equal(parts[0], other);
  assert.equal(parts[3], other);
  // The delivery setting moved from a fold under the room to a "Room options" menu item (fewer controls on the room's first view), so
  // the last part now gives menuItems where it gave footHtml. Old: typeof parts[4].footHtml === 'function'.
  assert.equal(typeof parts[4].menuItems, 'function', 'the delivery setting is the last part, as a menu item');
  assert.equal(parts[4].footHtml, undefined, 'no fold under the room any more');
  assert.equal(parts[2].menuItems, undefined);
  assert.deepEqual(parts[4].menuItems(roomOf(OO, ['A1'])).map((i) => i.label), ['Timing: Live timer']);
  assert.deepEqual(parts[4].menuItems(Object.assign(roomOf(OO, ['A1']), { delivery: 'recorded' })).map((i) => i.label), ['Timing: Type the time']);
  const typed = parts[2];
  const live = roomOf(OO, ['A1']);
  const rec = Object.assign({}, live, { delivery: 'recorded' });
  const w = parts[1];
  assert.equal(w.stageHtml(live, live.entries[0]), 'CARD');
  assert.equal(w.stageHtml(rec, rec.entries[0]), '');
  assert.equal(w.holdsPrimary(live), true);
  assert.equal(w.holdsPrimary(rec), false);
  assert.equal(w.run('startStop', { room: () => live }), true);
  assert.equal(w.run('startStop', { room: () => rec }), false, 'Space never starts a clock in a recorded round');
  w.mounted({ room: () => rec }); w.mounted({ room: () => live });
  assert.deepEqual(calls, ['mounted']);
  assert.equal(w.rowExtra(rec), 'TIME', 'the row time stays in both');
  assert.equal(typed.stageHtml(live, live.entries[0]), '', 'the typed card is not drawn in a live round');
  assert.deepEqual(typedTimeParts([other]), [other], 'a screen with no clock part is left as it is');
});

// Why: the card is the judge's only control in a recorded round; it must hold the main action, say what to type, and
// keep the over-time words and tints of the timer card.
test('the typed card and the delivery fold', () => {
  const limit = 600; const grace = 30;
  const e0 = roomOf(OO, ['A1']).entries[0];
  const base = { fields: typedFields(e0, OO, NOW, limit), used: 0, speechLimit: limit, limit, grace, shared: false, runs: false, primary: 'timer' };
  const html = typedCardHtml(e0, base);
  assert.match(html, /<label class="field typed-field" for="typed-speech"><span>Time used<\/span>/);
  assert.match(html, /inputmode="decimal"/);
  assert.match(html, /class="b primary timer-go" type="submit"/);
  assert.ok(!/data-tact="startstop"|Start/.test(html), 'no Start or Stop');
  assert.ok(!/Clear time/.test(html), 'nothing to clear yet');
  const e = withTypedTime(e0, 645, limit, grace, NOW);
  const done = typedCardHtml(e, Object.assign({}, base, { fields: typedFields(e, OO, NOW, limit), used: 645, primary: 'next', nextHtml: '<b>NEXT</b>' }));
  assert.match(done, /value="10:45"/);
  assert.match(done, /data-result="over"/);
  assert.match(done, /Over grace \+0:45/);
  assert.match(done, /<b>NEXT<\/b><button class="b timer-go"/, 'after a time, Next speaker holds the primary');
  assert.match(done, /Clear time/);
  assert.match(typedCardHtml(Object.assign({}, e0, { status: 'noShow' }), base), /Undo no show/);
  const fold = deliveryFoldHtml(roomOf(OO, ['A1']));
  assert.match(fold, /<details class="fold typed-delivery"/);
  assert.ok(!/<details[^>]* open/.test(fold), 'folded by default');
  assert.match(fold, /Live timer/);
  assert.match(fold, /value="live" checked/);
  assert.match(deliveryFoldHtml({ delivery: 'recorded' }), /value="recorded" checked/);
});

// Why: Undo must put an entry back exactly as it was; a run split left behind after Undo would refill the PCC fields
// and print run times on Review for a speaker whose time was taken back.
test('Undo of a typed save restores the entry exactly, runs included', () => {
  const limit = limitOf(PCC); const grace = graceOf({ profile: DISTRICT });
  const bare = Object.assign({}, roomOf(PCC, ['P1']).entries[0]);
  delete bare.runs;
  const saved = withTypedRuns(bare, PCC.runs, { pro: 252, con: 238 }, limit, grace, NOW).entry;
  assert.deepEqual(restoreTyped(saved, typedBefore(bare)), bare, 'no runs field comes back when there was none');
  const withRuns = Object.assign({}, bare, { runs: [] });
  const again = withTypedRuns(withRuns, PCC.runs, { pro: 100, con: 0 }, limit, grace, NOW).entry;
  assert.deepEqual(restoreTyped(again, typedBefore(withRuns)), withRuns);
  const oo = roomOf(OO, ['A1']).entries[0];
  assert.deepEqual(restoreTyped(withTypedTime(oo, 300, 600, 30, NOW), typedBefore(oo)), oo);
});

// Why: the ranks-due time and the draw-gap line read the last stop; if fixing a typo in a typed time moved them, the
// judge would see the countdown jump and might send ranks late.
test('a correction keeps the stop time of the first typed save', () => {
  const limit = limitOf(OO); const grace = graceOf({ profile: DISTRICT });
  const e0 = roomOf(OO, ['A1']).entries[0];
  const first = withTypedTime(e0, 300, limit, grace, NOW);
  const later = withTypedTime(first, 320, limit, grace, NOW + 600000);
  assert.equal(later.timing.usedMs, 320000);
  assert.deepEqual(later.timing.runs.map((r) => r.stoppedAt), [NOW], 'the stop time stays at the first save');
  assert.deepEqual(later.timing.runs.map((r) => r.startedAt), [NOW]);
  const timed = Object.assign({}, e0, { timing: stoppedTiming(e0.timing, { kind: 'speech', endAt: NOW, startLeft: limit }, limit - 290, limit, grace, NOW - 5000) });
  const fixed = withTypedTime(timed, 295, limit, grace, NOW + 900000);
  assert.deepEqual(fixed.timing.runs.map((r) => r.stoppedAt), [NOW - 5000], 'a timed stop switched to typed keeps its stop time');
  const xs = createRoom({ event: DATA.events.get('usx'), profile: DISTRICT, entries: [{ code: 'X1' }, { code: 'X2' }], now: NOW, makeId: mk });
  const [a, b] = xs.entries;
  const r1 = updateEntry(Object.assign({}, xs, { current: b.id }), a.id, (e) => withTypedTime(e, 400, 420, 30, NOW), NOW);
  const r2 = updateEntry(r1, a.id, (e) => withTypedTime(e, 410, 420, 30, NOW + 60000), NOW + 60000);
  assert.equal(waitingLine(r1, DATA.events.get('usx'), NOW + 120000, 7), 'Waiting for next speaker · about 5 min');
  assert.equal(waitingLine(r2, DATA.events.get('usx'), NOW + 120000, 7), waitingLine(r1, DATA.events.get('usx'), NOW + 120000, 7), 'the draw-gap line does not move');
});

// Why: in a recorded extemp elim no live clock may run; a Start cross-ex button left on screen would start one, and a
// running cross-ex clock must stop the switch to typed times like any other clock.
test('cross-ex in a recorded elim: an optional typed field, no clock buttons, and the switch waits for a stop', () => {
  const usx = DATA.events.get('usx');
  const big = DATA.profiles.get('elim-large');
  let r = createRoom({ event: usx, profile: big, entries: [{ code: 'X1' }, { code: 'X2' }], level: 'elim', now: NOW, makeId: mk });
  const [a] = r.entries;
  const limit = limitOf(usx);
  assert.deepEqual(typedFields(a, usx, NOW, limit, r).map((f) => [f.id, f.label]), [['typed-speech', 'Time used'], ['typed-cx', 'Cross-ex (optional)']]);
  assert.deepEqual(typedFields(a, usx, NOW, limit).map((f) => f.id), ['typed-speech'], 'no cross-ex field without the round');
  const prelim = createRoom({ event: usx, profile: big, entries: [{ code: 'X1' }], now: NOW, makeId: mk });
  assert.deepEqual(typedFields(prelim.entries[0], usx, NOW, limit, prelim).map((f) => f.id), ['typed-speech'], 'prelims have no cross-ex');
  r = updateEntry(r, a.id, (e) => withTypedCx(withTypedTime(e, 400, limit, 30, NOW), 125), NOW);
  const e = entryOf(r, a.id);
  assert.equal(cxUsed(e, NOW + 99999), 125000, 'a typed cross-ex time does not count on');
  assert.equal(typedFields(e, usx, NOW, limit, r)[1].value, '2:05');
  const html = crossExHtml(r, e, usx, NOW);
  assert.match(html, /data-cxact="startstop"/, 'the live part has its clock buttons');
  const stripped = withoutCxButtons(html);
  assert.ok(!/data-cxact|<button/.test(stripped), 'no clock button in a recorded round');
  assert.match(stripped, /id="cx-asker"/, 'the asker stays');
  assert.match(stripped, /id="cx-digits">2:05/, 'the typed time shows');
  const parts = typedTimeParts([{ clock: true, stageHtml: () => 'CARD' }, { cxClock: true, stageHtml: (rr, ee) => crossExHtml(rr, ee, usx, NOW) }]);
  const rec = Object.assign({}, r, { delivery: 'recorded' });
  assert.ok(!/data-cxact/.test(parts[2].stageHtml(rec, e)));
  assert.match(parts[2].stageHtml(r, e), /data-cxact/, 'a live round keeps the cross-ex clock');
  assert.deepEqual(restoreTyped(withTypedCx(a, 60), typedBefore(a)), a, 'Undo takes the cross-ex time back');
  const running = startCx(r, a.id, NOW).room;
  assert.equal(clockRunning(running), true);
  assert.match(setDelivery(running, 'recorded', NOW).refused, /Stop the clock first/);
});
