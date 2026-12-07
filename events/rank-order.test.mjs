// Why: a board that says Ready in speaking order lets a judge submit the speaking order as their ranks.
// Tests for the "order set" rule (events/js/board.js orderSet) and every place that reads it: the Rank board's
// caution, the no-time line, the sticky footer and the Review checklist. Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadEventData } from './js/data.js';
import { createRoom, rosterAction } from './js/room.js';
import { boardCtx, ranksOf, withRanks, openBoard, restoreRanks, orderSet, withOrderSet, ORDER_LINE } from './js/board.js';
import { moveTo } from './js/rank.js';
import { problemsHtml, noTimeHtml } from './js/rank-screen.js';
import { ballotProgress, ballotFootHtml, problemsListHtml } from './js/ballot-status.js';
import { checklist, markCopied } from './js/ballot.js';
import { listenOpen } from './js/help/help.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const DATA = await loadEventData(async (p) => JSON.parse(read(p)));
const profile = (id, extra) => Object.assign(JSON.parse(JSON.stringify(DATA.profiles.get(id))), extra || {});
const CODES = ['A12', 'B07', 'C33', 'D41'];
const mk = (prof, codes = CODES) => createRoom({ event: DATA.events.get('hi'), profile: prof || profile('nsda-district'), entries: codes.map((code) => ({ code })), now: 1 });
const idOf = (r, code) => r.entries.find((e) => e.code === code).id;
const withTime = (r, code, sec) => Object.assign({}, r, { entries: r.entries.map((e) => (e.code === code ? Object.assign({}, e, { timing: Object.assign({}, e.timing, { usedMs: sec * 1000 }) }) : e)) });
const moved = (r) => withRanks(r, moveTo(ranksOf(r), r.entries[3].id, 1, boardCtx(r)).ranks, 3);
// "Start again" as the Rank screen does it (rank-screen.js restart).
const startAgain = (r, now) => openBoard(withRanks(r, {}, now), now).room;

test('openBoard: keeps the state, starts in speaking order with the order not set, and saves nothing on a ranked room', () => {
  const r0 = mk();
  const first = openBoard(r0, 2);
  assert.ok(first.started);
  assert.equal(first.room.state, 'judging', 'opening Rank never writes the state');
  assert.equal(first.room.orderSet, false);
  assert.equal(orderSet(first.room), false);
  const set = withOrderSet(first.room, 3);
  assert.equal(openBoard(set, 4).room, set, 'nothing to change: the same object, so no save');
  const old = Object.assign({}, moved(first.room), { state: 'ranking' });
  delete old.orderSet;
  const again = openBoard(old, 5);
  assert.equal(again.room, old, 'an old room opens untouched');
  assert.equal(again.room.state, 'ranking');
});

test('openBoard: a speaker added or back from "No show" gets the free rank and the order is not set', () => {
  // Back from no-show: the board had 3 ranks; D41 comes back with no rank.
  let r = withOrderSet(moved(openBoard(mk(), 2).room), 3);
  const d = idOf(r, 'B07');
  r = openBoard(rosterAction(r, 'noshow', d, 4).room, 5).room;
  assert.equal(r.entries.find((e) => e.id === d).rank, '');
  r = withOrderSet(r, 6);
  const back = rosterAction(r, 'show', d, 7).room;
  assert.notEqual(back.entries.find((e) => e.id === d).status, 'noShow');
  const opened = openBoard(back, 8).room;
  assert.equal(opened.entries.find((e) => e.id === d).rank, '3', 'the free rank (3 was left open by the no-show)');
  assert.equal(opened.orderSet, false, 'a speaker placed last is never hidden under Ready');
  assert.equal(opened.state, back.state);
  // A board left half-tapped (a reload in "Tap in order").
  const half = withRanks(mk(), { [idOf(mk(), 'C33')]: '1' }, 2);
  const filled = openBoard(Object.assign(half, { orderSet: true }), 3).room;
  assert.equal(filled.orderSet, false);
});

test('the Rank board: caution "Still in speaking order." with Keep this order, then Ready; never while tapping', () => {
  const r = openBoard(mk(), 2).room;
  const html = problemsHtml(r, {});
  assert.match(html, /^<div class="problems caution" role="status">/);
  assert.ok(html.includes('<li>' + ORDER_LINE + ' <button class="b small quiet" type="button" id="keep-order">Keep this order</button></li>'));
  assert.doesNotMatch(html, /Ready/);
  assert.equal(ORDER_LINE, 'Still in speaking order.');
  assert.match(problemsHtml(r), /keep-order/, 'no view: the caution still shows');
  const tapping = problemsHtml(r, { tapMode: true });
  assert.doesNotMatch(tapping, /keep-order|Still in speaking order/);
  const kept = problemsHtml(withOrderSet(r, 3), {});
  assert.match(kept, /Ready<\/span> Every speaker has a rank\./);
  assert.doesNotMatch(kept, /keep-order/);
  // The order line comes first; the other items follow.
  const inv = openBoard(mk(profile('nsda-invitational')), 2).room;
  const both = problemsHtml(inv, {});
  assert.ok(both.indexOf(ORDER_LINE) < both.indexOf('a rating'), 'the order line leads');
  assert.match(problemsListHtml(inv, ['x'], '<b>lead</b>'), /<ul><li><b>lead<\/b><\/li><li>x<\/li><\/ul>/);
  assert.match(problemsListHtml(inv, ['x']), /<ul><li>x<\/li><\/ul>/, 'no lead: as before');
});

test('Start again clears the flag; Undo (restoreRanks) puts it back, always as a boolean', () => {
  const set = withOrderSet(moved(openBoard(mk(), 2).room), 3);
  const again = startAgain(set, 4);
  assert.equal(again.orderSet, false);
  assert.equal(again.state, 'judging');
  assert.equal(restoreRanks(again, set, 5).orderSet, true);
  const noField = moved(openBoard(mk(), 2).room);
  delete noField.orderSet;
  const back = restoreRanks(startAgain(noField, 4), noField, 5);
  assert.equal(back.orderSet, true, 'read from the old ranks: moved, so set');
  const plain = openBoard(mk(), 2).room;
  delete plain.orderSet;
  assert.equal(typeof restoreRanks(plain, plain, 3).orderSet, 'boolean');
  assert.equal(restoreRanks(plain, plain, 3).orderSet, false, 'speaking order, so not set');
});

test('the footer says "Ranks not set" with the open icon; Review\'s checklist leads with it', () => {
  const r = openBoard(mk(), 2).room;
  assert.deepEqual(ballotProgress(r, 'rank'), { word: 'Ranks not set', open: null, todo: true });
  assert.match(ballotFootHtml(r, 'rank'), /<use href="#i-circle"\/><\/svg>Ranks not set<\/span>/);
  assert.doesNotMatch(ballotFootHtml(r, 'rank'), /data-open/, 'Review stays one tap away: copy is not blocked');
  assert.deepEqual(checklist(r)[0], { label: 'Ranks not set', ok: false });
  assert.equal(checklist(r)[1].label, '4 of 4 ranked');
  const set = withOrderSet(r, 3);
  assert.deepEqual(ballotProgress(set, 'rank'), { word: 'All ranked', open: null });
  assert.match(ballotFootHtml(set, 'rank'), /i-circle-check/);
  assert.deepEqual(checklist(set)[0], { label: '4 of 4 ranked', ok: true });
  // Copy ranks without "Keep this order": Review never blocks the copy, and the line stays true to the board.
  assert.equal(markCopied(r, 'ranks', 4).state, 'review');
  assert.deepEqual(checklist(markCopied(r, 'ranks', 4))[0], { label: 'Ranks not set', ok: false });
  // Other problems come first: the count words do not change.
  const inv = openBoard(mk(profile('nsda-invitational')), 2).room;
  assert.equal(ballotProgress(inv, 'rank').word, '0 of 4 rated');
});

test('ranks off and comments only do not change', () => {
  const off = openBoard(mk(profile('rate-only')), 2).room;
  const offHtml = problemsHtml(off, {});
  assert.doesNotMatch(offHtml, /keep-order/, 'a Rate round has no order to set');
  assert.equal(ballotProgress(off, 'rate').word, '0 of 4 rated');
  assert.doesNotMatch(checklist(off).map((c) => c.label).join('|'), /Ranks not set/);
  const crit = mk(profile('nsda-district', { critiqueOnly: true }));
  assert.deepEqual(checklist(crit).map((c) => c.label), ['0 of 4 comments']);
  assert.doesNotMatch(ballotFootHtml(crit, 'rank'), /Ranks not set/);
});

test('noTimeHtml: the count of speakers with no time, singular and plural, or nothing', () => {
  const view = { now: 0, limit: 600 };
  let r = mk(undefined, ['A12', 'B07', 'C33']);
  assert.equal(noTimeHtml(r, view), '<p class="muted"><svg class="i i-14" aria-hidden="true" focusable="false"><use href="#i-circle-alert"/></svg>3 speakers have no time yet. Set the time in the room.</p>');
  r = withTime(withTime(r, 'A12', 500), 'B07', 520);
  assert.match(noTimeHtml(r, view), /<\/svg>1 speaker has no time yet\. Set the time in the room\.<\/p>$/);
  assert.doesNotMatch(noTimeHtml(r, view), /role=|aria-live/, 'a quiet line, not a live region');
  r = withTime(r, 'C33', 540);
  assert.equal(noTimeHtml(r, view), '');
  assert.equal(noTimeHtml(mk(), undefined), '', 'no view: nothing');
  // A no-show is not counted.
  const two = withTime(mk(undefined, ['A12', 'B07', 'C33']), 'A12', 500);
  assert.match(noTimeHtml(two, view), /2 speakers have/);
  assert.match(noTimeHtml(rosterAction(two, 'noshow', idOf(two, 'C33'), 2).room, view), /1 speaker has/);
});

test('the orderSet rule: the stored flag, else read from the ranks; never throws', () => {
  const r = openBoard(mk(), 2).room;
  const bare = (x) => { const y = Object.assign({}, x); delete y.orderSet; return y; };
  assert.equal(orderSet(bare(r)), false, 'speaking order');
  assert.equal(orderSet(bare(moved(r))), true, 'moved');
  assert.equal(orderSet(Object.assign(bare(r), { ranksCopiedAt: 5 })), true, 'copied');
  assert.equal(orderSet(Object.assign(bare(r), { state: 'review' })), true, 'review');
  assert.equal(orderSet(Object.assign(bare(r), { state: 'done' })), true, 'done');
  assert.equal(orderSet(Object.assign(bare(r), { state: 'ranking' })), false, 'ranking in speaking order');
  assert.equal(orderSet(bare(withRanks(r, {}, 3))), false, 'all blank');
  assert.equal(orderSet(bare(withRanks(r, { [idOf(r, 'B07')]: '1' }, 3))), true, 'partial');
  assert.equal(orderSet(bare(withRanks(r, { [idOf(r, 'A12')]: '1' }, 3))), true, 'partial, even when the one rank matches');
  // No-show gaps: B07 is a no-show; the others in speaking order 1..3 are not set, moved they are.
  const ns = bare(withRanks(rosterAction(r, 'noshow', idOf(r, 'B07'), 3).room, { [idOf(r, 'A12')]: '1', [idOf(r, 'C33')]: '2', [idOf(r, 'D41')]: '3' }, 4));
  assert.equal(orderSet(ns), false, 'no-shows are skipped');
  assert.equal(orderSet(bare(withRanks(ns, { [idOf(r, 'A12')]: '2', [idOf(r, 'C33')]: '1', [idOf(r, 'D41')]: '3' }, 5))), true);
  assert.equal(orderSet(bare(openBoard(mk(undefined, ['A12']), 2).room)), true, '1 speaker');
  assert.equal(orderSet({ id: 'r2' }), true, 'no entries: never throws');
  assert.equal(orderSet(Object.assign(moved(r), { orderSet: false })), false, 'the stored flag wins over the ranks');
  // "Start again" after a copy: the stored false wins, so no false Ready. A 1-speaker room never asks.
  const copied = markCopied(withOrderSet(moved(r), 3), 'ranks', 4);
  const restarted = startAgain(copied, 5);
  assert.equal(restarted.state, 'review');
  assert.equal(orderSet(restarted), false, 'a board back in speaking order after a copy is not set');
  assert.doesNotMatch(problemsHtml(restarted, {}), /Ready/);
  assert.deepEqual(checklist(restarted)[0], { label: 'Ranks not set', ok: false });
  const one = openBoard(mk(undefined, ['A12']), 2).room;
  assert.equal(orderSet(one), true, '1 speaker: never asks to keep the order');
  assert.doesNotMatch(problemsHtml(one, {}), /keep-order/);
  assert.deepEqual(checklist(one)[0], { label: '1 of 1 ranked', ok: true });
  assert.equal(orderSet(Object.assign(bare(r), { orderSet: true })), true);
});

test('"What to listen for" still counts rooms in review and done as past judging', () => {
  const r = mk();
  for (const state of ['review', 'done']) {
    assert.equal(listenOpen([Object.assign({}, r, { id: 'other', state })], r.id, false), false, state);
  }
  assert.equal(listenOpen([Object.assign({}, r, { id: 'other', state: 'judging' })], r.id, false), true);
});
