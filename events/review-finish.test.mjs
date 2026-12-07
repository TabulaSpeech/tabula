// Why: a judge sent to the wrong round, or into a live room for a finished ballot, can restart a clock or never mark the ballot submitted.
// Tests for Up next, the main link of a round (round-links.js), the finish line on Review and the shared card change
// (card-change.js). Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadEventData } from './js/data.js';
import { createRoom } from './js/room.js';
import { dayOf } from './js/rooms.js';
import { makeDay, makeCard, mydayModel, upNextItem, cardForRound, upsert } from './js/cards.js';
import { goStep, rowHref } from './js/round-links.js';
import { CARD_TOAST_KEY, cardChange, findCard, roundCard, markSubmitted } from './js/card-change.js';
import { submitState, submitLineHtml } from './js/review-screen.js';
import { MD_TOAST_KEY, itemView } from './js/myday-screen.js';
import { historyRows } from './js/history.js';
import { historyTableHtml, historyListHtml } from './js/history-screen.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const DATA = await loadEventData(async (p) => JSON.parse(read(p)));
const NOW = new Date(2026, 11, 7, 14, 0, 0).getTime();
const YESTERDAY = NOW - 26 * 3600000;
let n = 0;
const mk = (p) => p + 'rf' + (++n);
const DAY = makeDay({ date: dayOf(NOW), now: NOW - 3600000, makeId: () => 'd1' });
const card = (eventId, over) => Object.assign(makeCard({ day: DAY, event: DATA.events.get(eventId), tournament: 'Fall Classic', round: 'Round 1', now: NOW - 1000 + (n++), makeId: mk }), over || {});
const CODES = ['A1', 'B2', 'C3', 'D4', 'E5'];
// A round of five; done: how many have spoken; over: fields to set on the round.
function round(profileId, done, over, eventId = 'hi') {
  const r = createRoom({ event: DATA.events.get(eventId), profile: DATA.profiles.get(profileId), entries: CODES.map((code) => ({ code })), round: 'Round 1', now: NOW - 1800000, makeId: mk });
  r.entries = r.entries.map((e, i) => Object.assign({}, e, { status: i < done ? 'done' : 'waiting' }));
  return Object.assign(r, over || {});
}
const running = (r, field = 'run') => Object.assign({}, r, { entries: r.entries.map((e, i) => (i === r.entries.length - 1 ? Object.assign({}, e, { status: 'speaking', timing: Object.assign({}, e.timing, { [field]: { kind: 'speech', endAt: NOW + 60000, startLeft: 60 } }) }) : e)) });
const model = (cards, rounds) => mydayModel({ day: DAY, cards, rounds, now: NOW });
const nextRound = (cards, rounds) => { const it = upNextItem(model(cards, rounds)); return it && (it.round ? it.round.id : it.card.id); };

// A fake env: the card store in memory, the toasts in a list, the clock fixed.
function fakeEnv(cards, opts = {}) {
  let list = (cards || []).slice();
  const toasts = [], adopted = [];
  let saves = 0;
  const day = {
    cards: () => list.slice(),
    card: (id) => list.find((c) => c.id === id) || null,
    saveCard(c) { if (opts.failSave) return false; saves++; list = upsert(list, c); return true; },
    adopt(r) { const c = cardForRound(r, DAY, NOW, mk); if (opts.failSave) return null; adopted.push(c); list = upsert(list, c); return c; },
  };
  const ui = { toast: (message, o) => toasts.push(Object.assign({ message }, o || {})), dismissToast() {} };
  return { env: { day, ui, now: () => NOW }, toasts, adopted, list: () => list, saves: () => saves };
}
const undoOf = (toasts) => toasts.filter((t) => t.action && t.action.label === 'Undo').pop().action.run;

// ---------- Up next ----------

test('Up next: a running clock wins over a 5 of 5 done room, even when the done room changed last', () => {
  const done = round('nsda-district', 5, { updatedAt: NOW - 10 }), live = running(round('nsda-district', 2, { updatedAt: NOW - 900000 }));
  const cards = [card('hi', { roundId: done.id }), card('oo', { roundId: live.id })];
  assert.equal(nextRound(cards, [done, live]), live.id);
  // A prep clock counts too.
  const prep = running(round('nsda-district', 2, { updatedAt: NOW - 900000 }), 'prepRun');
  assert.equal(nextRound([card('hi', { roundId: done.id }), card('oo', { roundId: prep.id })], [done, prep]), prep.id);
});

test('Up next: a running clock wins over a room with a speaker left that changed later; the later of two clocks wins', () => {
  for (const field of ['run', 'prepRun']) {
    const live = running(round('nsda-district', 2, { updatedAt: NOW - 900000 }), field), left = round('nsda-district', 1, { updatedAt: NOW - 10 });
    assert.equal(nextRound([card('hi', { roundId: left.id }), card('oo', { roundId: live.id })], [left, live]), live.id, field);
  }
  const a = running(round('nsda-district', 2, { updatedAt: NOW - 900000 })), b = running(round('nsda-district', 2, { updatedAt: NOW - 10 }));
  assert.equal(nextRound([card('hi', { roundId: a.id }), card('oo', { roundId: b.id })], [a, b]), b.id);
});

test('Up next: between two 5 of 5 done rooms to rank, the one changed last wins', () => {
  const a = round('nsda-district', 5, { updatedAt: NOW - 900000 }), b = round('nsda-district', 5, { updatedAt: NOW - 10 });
  assert.equal(nextRound([card('hi', { roundId: a.id }), card('oo', { roundId: b.id })], [a, b]), b.id);
});

test('Up next: with no clock running, a room with a speaker left wins over a 5 of 5 done room that changed later', () => {
  const done = round('nsda-district', 5, { updatedAt: NOW - 10 }), left = round('nsda-district', 4, { updatedAt: NOW - 900000 });
  assert.equal(nextRound([card('hi', { roundId: done.id }), card('oo', { roundId: left.id })], [done, left]), left.id);
});

test('Up next: between two rooms with speakers left, the one changed last wins', () => {
  const a = round('nsda-district', 1, { updatedAt: NOW - 900000 }), b = round('nsda-district', 3, { updatedAt: NOW - 100 });
  assert.equal(nextRound([card('hi', { roundId: a.id }), card('oo', { roundId: b.id })], [a, b]), b.id);
  assert.equal(nextRound([card('oo', { roundId: b.id }), card('hi', { roundId: a.id })], [a, b]), b.id, 'the card order does not decide');
});

test('Up next: a 5 of 5 done room with ranks not copied wins over a room whose ranks are copied', () => {
  const toRank = round('nsda-district', 5, { updatedAt: NOW - 900000 }), copied = round('nsda-district', 5, { ranksCopiedAt: NOW - 50, state: 'review', updatedAt: NOW - 50 });
  assert.equal(nextRound([card('hi', { roundId: copied.id }), card('oo', { roundId: toRank.id })], [toRank, copied]), toRank.id);
  // It never reads the room state 'ranking': a room in that state with all done is still "to rank".
  const ranking = Object.assign({}, toRank, { state: 'ranking' });
  assert.equal(nextRound([card('hi', { roundId: copied.id }), card('oo', { roundId: ranking.id })], [ranking, copied]), ranking.id);
});

test('Up next: among copied rooms the ranks due first wins, then any Now round, then the first of Later today', () => {
  const stopAt = (r, t) => Object.assign({}, r, { entries: r.entries.map((e) => Object.assign({}, e, { timing: Object.assign({}, e.timing, { runs: [{ kind: 'speech', startedAt: t - 60000, stoppedAt: t }] }) })) });
  const early = stopAt(round('nsda-district', 5, { ranksCopiedAt: NOW - 10, state: 'review' }), NOW - 600000);
  const late = stopAt(round('nsda-district', 5, { ranksCopiedAt: NOW - 10, state: 'review' }), NOW - 60000);
  assert.equal(nextRound([card('hi', { roundId: late.id }), card('oo', { roundId: early.id })], [early, late]), early.id);
  const plain = round('nsda-district', 5, { ranksCopiedAt: NOW - 10, state: 'review' });
  assert.equal(nextRound([card('hi', { roundId: plain.id })], [plain]), plain.id, '(d) any Now round');
  const later = card('di', { round: 'Round 3' });
  assert.equal(nextRound([later, card('oo', { round: 'Round 4' })], []), later.id, '(e) the first of Later today');
  assert.equal(upNextItem(model([], [])), null);
});

// ---------- the main link ----------

test('goStep: Start, Continue, Rank the room, Rate the room, Review and copy, comments only', () => {
  const c = card('hi');
  assert.deepEqual(goStep({ card: c, round: null, status: 'notStarted' }), { word: 'Start', hash: '#/start/' + c.id });
  const going = round('nsda-district', 3);
  assert.deepEqual(goStep({ card: null, round: going, status: 'judging' }), { word: 'Continue', hash: '#/round/' + going.id });
  const all = round('nsda-district', 5);
  assert.deepEqual(goStep({ card: null, round: all, status: 'judging' }), { word: 'Rank the room', hash: '#/round/' + all.id + '/rank' });
  assert.deepEqual(goStep({ card: null, round: Object.assign({}, all, { state: 'ranking' }), status: 'judging' }).word, 'Rank the room', 'never reads ranking');
  const rate = round('rate-only', 5);
  const s = goStep({ card: null, round: rate, status: 'judging' });
  assert.equal(s.word, 'Rate the room');
  assert.ok(s.hash.endsWith('/rank'), 'the Rate screen draws on the rank stage');
  const copied = round('nsda-district', 5, { ranksCopiedAt: NOW, state: 'review' });
  assert.deepEqual(goStep({ card: null, round: copied, status: 'ranksIn' }), { word: 'Review and copy', hash: '#/round/' + copied.id + '/review' });
  const doneOld = round('nsda-district', 5, { state: 'done' }); // copied before ranksCopiedAt existed
  assert.equal(goStep({ card: null, round: doneOld, status: 'ranksIn' }).word, 'Review and copy');
  const crit = round('comments-only', 5);
  assert.deepEqual(goStep({ card: null, round: crit, status: 'judging' }), { word: 'Review and copy', hash: '#/round/' + crit.id + '/review' });
  assert.equal(goStep({ card: null, round: round('comments-only', 2), status: 'judging' }).word, 'Continue');
  assert.deepEqual(goStep({ card: card('hi', { status: 'cancelled' }), round: going, status: 'cancelled' }), { word: 'Open', hash: '#/round/' + going.id }, 'a cancelled round is never Continue');
});

test('rowHref: a done or review History row opens Review; others open the round', () => {
  assert.equal(rowHref({ id: 'r1', stateId: 'done' }), '#/round/r1/review');
  assert.equal(rowHref({ id: 'r1', stateId: 'review' }), '#/round/r1/review');
  for (const id of ['setup', 'judging', 'ranking']) assert.equal(rowHref({ id: 'r1', stateId: id }), '#/round/r1');
  // The History table and list use it, and the table row carries it for the row click.
  const r = round('nsda-district', 5, { ranksCopiedAt: NOW, state: 'done' });
  const rows = historyRows([r], DATA.events);
  assert.match(historyTableHtml(rows, [{ key: 'round', label: 'Round' }]), new RegExp('<tr data-id="' + r.id + '" data-href="#/round/' + r.id + '/review">'));
  assert.match(historyTableHtml(rows, [{ key: 'round', label: 'Round' }]), new RegExp('<a href="#/round/' + r.id + '/review">'));
  assert.match(historyListHtml(rows), new RegExp('href="#/round/' + r.id + '/review"'));
});

// ---------- the finish line on Review ----------

test('submitState and submitLineHtml: ready, done, hidden, and never a primary button', () => {
  const copied = round('nsda-district', 5, { ranksCopiedAt: NOW, state: 'review' });
  const c = card('hi', { roundId: copied.id });
  assert.equal(submitState(copied, c, NOW), 'ready', 'ranksIn: ready');
  assert.equal(submitState(copied, Object.assign({}, c, { submittedAt: NOW }), NOW), 'done', 'submitted: done');
  assert.equal(submitState(Object.assign({}, copied, { state: 'done' }), Object.assign({}, c, { submittedAt: NOW }), NOW), 'done', 'done: done');
  assert.equal(submitState(copied, Object.assign({}, c, { status: 'cancelled' }), NOW), 'hidden', 'cancelled: hidden');
  assert.equal(submitState(round('nsda-district', 5), c, NOW), 'hidden', 'ranks not copied');
  assert.equal(submitState(copied, c, NOW, false), 'hidden', 'no card store');
  assert.equal(submitState(Object.assign({}, round('nsda-district', 5), { state: 'done' }), c, NOW), 'ready', 'state done counts as copied');
  // A comments-only round: ready once it is done, hidden before.
  assert.equal(submitState(round('comments-only', 5, { state: 'done' }), c, NOW), 'ready');
  assert.equal(submitState(round('comments-only', 5, { state: 'review' }), c, NOW), 'hidden');
  // No card: a round made today is ready (the tap makes its card); one from another day is hidden.
  assert.equal(submitState(copied, null, NOW), 'ready');
  assert.equal(submitState(Object.assign({}, copied, { createdAt: YESTERDAY }), null, NOW), 'hidden');
  const ready = submitLineHtml('ready');
  assert.match(ready, /Copied\. Paste it into the tournament site and submit there\./);
  assert.match(ready, /<button class="b" type="button" data-vact="submit" data-key="mark-submitted">Mark submitted<\/button>/);
  assert.doesNotMatch(ready, /primary/);
  const done = submitLineHtml('done');
  assert.match(done, /tabindex="-1" data-key="submitted-line"/);
  assert.match(done, /Marked submitted\./);
  assert.doesNotMatch(done, /<button|primary/);
  assert.equal(submitLineHtml('hidden'), '');
});

// ---------- card-change.js ----------

test('findCard: a card that points to the round by roundId is found, and nothing is written', () => {
  const r = round('nsda-district', 5, { ranksCopiedAt: NOW });
  delete r.cardId;
  const c = card('hi', { roundId: r.id }), other = card('oo');
  const f = fakeEnv([other, c]);
  assert.equal(findCard(f.env, r).id, c.id);
  assert.equal(f.list().length, 2);
  assert.equal(f.saves(), 0);
  // The card the round names comes first; a cancelled card by roundId is skipped.
  const named = card('di');
  assert.equal(findCard(fakeEnv([c, named]).env, Object.assign({}, r, { cardId: named.id })).id, named.id);
  assert.equal(findCard(fakeEnv([Object.assign({}, c, { status: 'cancelled' })]).env, r), null);
});

test('markSubmitted: Undo puts back only submittedAt and keeps a later room change', () => {
  const c = card('hi', { roomLabel: '101' });
  const f = fakeEnv([c]);
  const draws = [];
  assert.equal(MD_TOAST_KEY, CARD_TOAST_KEY);
  assert.equal(markSubmitted(f.env, c, (undone) => draws.push(undone)), true);
  assert.equal(f.env.day.card(c.id).submittedAt, NOW);
  const toast = f.toasts.pop();
  assert.equal(toast.message, 'Marked submitted: Round 1, Fall Classic.');
  assert.equal(toast.key, CARD_TOAST_KEY);
  // A room change after the submit.
  f.env.day.saveCard(Object.assign({}, f.env.day.card(c.id), { roomLabel: '214' }));
  toast.action.run();
  const back = f.env.day.card(c.id);
  assert.equal(back.submittedAt, null);
  assert.equal(back.roomLabel, '214', 'the later change is kept');
  assert.deepEqual(draws, [false, true]);
  assert.equal(f.toasts.pop().message, 'Change undone.');
});

test('markSubmitted: Undo after the screen is hidden saves the card back and does not draw', () => {
  const c = card('hi');
  const f = fakeEnv([c]);
  let showing = true, draws = 0;
  markSubmitted(f.env, c, () => { if (showing) draws++; });
  assert.equal(draws, 1);
  showing = false; // the judge left the screen
  undoOf(f.toasts)();
  assert.equal(draws, 1, 'no draw after the screen is hidden');
  assert.equal(f.env.day.card(c.id).submittedAt, null, 'the card is back');
});

test('markSubmitted: a null card and a failed save show the error toast and save nothing', () => {
  const f = fakeEnv([]);
  assert.equal(markSubmitted(f.env, null, () => assert.fail('no draw')), false);
  assert.deepEqual(f.toasts, [{ message: 'This change was not saved. The device storage is full or blocked.', kind: 'error', key: CARD_TOAST_KEY }]);
  assert.equal(f.list().length, 0);
  const c = card('hi');
  const g = fakeEnv([c], { failSave: true });
  assert.equal(markSubmitted(g.env, c, () => assert.fail('no draw')), false);
  assert.equal(g.toasts.length, 1);
  assert.equal(g.toasts[0].kind, 'error');
  assert.ok(!g.toasts.some((t) => t.action), 'no Undo for a change that was not saved');
  assert.equal(g.env.day.card(c.id).submittedAt, null);
  // An Undo while the asking screen is gone redraws the screen that shows now (env.refresh), once.
  const k = fakeEnv([c]);
  let refreshed = 0;
  k.env.refresh = () => { refreshed++; };
  markSubmitted(k.env, c, (undone) => !undone);
  undoOf(k.toasts)();
  assert.equal(refreshed, 1);
  markSubmitted(k.env, k.env.day.card(c.id), () => true);
  undoOf(k.toasts)();
  assert.equal(refreshed, 1, 'no refresh when the asking screen drew');
  // An Undo whose save fails says so, and draws nothing.
  const h = fakeEnv([c]);
  let draws = 0;
  markSubmitted(h.env, c, () => { draws++; });
  h.env.day.saveCard = () => false;
  undoOf(h.toasts)();
  assert.equal(h.toasts.pop().message, 'The change did not go back. The device storage is full or blocked.');
  assert.equal(draws, 1, 'only the draw after the submit');
  // cardChange itself reports the failed save the same way.
  assert.equal(cardChange(g.env, c, Object.assign({}, c, { roomLabel: 'X' }), 'm', 'w'), false);
});

test('roundCard: a card-less round from today adopts once on the tap; one from another day gets none', () => {
  const r = round('nsda-district', 5, { ranksCopiedAt: NOW, state: 'review' });
  delete r.cardId;
  const f = fakeEnv([]);
  assert.equal(findCard(f.env, r), null, 'drawing reads only');
  assert.equal(f.adopted.length, 0);
  const c = roundCard(f.env, r, NOW);
  assert.equal(c.roundId, r.id);
  assert.equal(f.adopted.length, 1);
  markSubmitted(f.env, c);
  assert.equal(roundCard(f.env, r, NOW).id, c.id, 'the second tap finds the same card');
  assert.equal(f.adopted.length, 1, 'adopted once');
  assert.equal(f.list().length, 1);
  assert.equal(roundCard(fakeEnv([]).env, Object.assign({}, r, { createdAt: YESTERDAY }), NOW), null);
  // A round whose card was cancelled is not given a second card.
  const g = fakeEnv([card('hi', { roundId: r.id, status: 'cancelled' })]);
  assert.equal(roundCard(g.env, r, NOW), null);
  assert.equal(g.adopted.length, 0);
});

test('My day: Up next and rows read goStep, so the link and its word match', () => {
  const copied = round('nsda-district', 5, { ranksCopiedAt: NOW, state: 'review' });
  for (const it of model([card('hi', { roundId: copied.id }), card('oo', { roundId: round('nsda-district', 2).id })], [copied]).items) {
    const v = itemView(it, DATA.events), g = goStep(it);
    assert.deepEqual([v.goHash, v.goWord], [g.hash, g.word]);
  }
  assert.match(read('js/myday-screen.js'), /markSubmitted\(env, c, /);
  assert.equal(goStep({ card: card('hi', { roundId: copied.id }), round: copied, status: 'ranksIn' }).hash, '#/round/' + copied.id + '/review');
});
