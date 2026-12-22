// Speech Events step E7: the glue between a room and the rank rules (events/js/rank.js, which stays the one source of
// the rank, overtime and rating rules). Pure. The Rank screen reads the board from the room and writes it back here.
//
// Ranks and ratings live on the entries (ARCHITECTURE.md §6.3: entry.rank, entry.rating); rank.js works on maps
// ({ id: '1' }), so this file turns one into the other. Only the entries in the room (not "No show") are on the board.
import { rankState } from '../../core/ranks.js';
import { stepPoints } from '../../core/points.js';
import { startRanks } from './rank.js';
import { present } from './room.js';

const asText = (v) => (v == null ? '' : String(v));
// The sticky over-grace flag the timer stores (step E5): the one test for "went over grace" (the board and the ballot).
export const isOverGrace = (e) => Boolean(e && e.timing && e.timing.overGrace);

// The ctx rank.js asks for: ids in speaking order, the room's frozen profile, the sticky over-grace flags (E5) and the
// codes for messages.
export function boardCtx(room) {
  const list = present(room);
  return {
    ids: list.map((e) => e.id),
    profile: room.profile,
    overGrace: Object.fromEntries(list.filter(isOverGrace).map((e) => [e.id, true])),
    labels: Object.fromEntries(list.map((e) => [e.id, e.code])),
  };
}
export const ranksOf = (room) => Object.fromEntries(present(room).map((e) => [e.id, asText(e.rank)]));
export const ratingsOf = (room) => Object.fromEntries(present(room).map((e) => [e.id, e.rating == null ? '' : e.rating]));

// Write a ranking back to the entries. A no-show never keeps a rank.
export function withRanks(room, ranks, now) {
  return Object.assign({}, room, { updatedAt: now, entries: room.entries.map((e) => Object.assign({}, e, { rank: e.status === 'noShow' ? '' : asText(ranks[e.id]) })) });
}
// Write one rating back. value: a number text for points, the word for a word scale, '' for none.
export function withRating(room, id, value, now) {
  return Object.assign({}, room, { updatedAt: now, entries: room.entries.map((e) => (e.id === id ? Object.assign({}, e, { rating: value === '' ? null : value }) : e)) });
}

// The board when the Rank screen opens. A room that has no rank yet starts in speaking order (DESIGN.md §4.5; no
// "start from my notes", the app never ranks). A room with ranks keeps them, and loses only a no-show's rank, so a
// judge who comes back to the board finds it as they left it. Returns { room, started } (started: the speaking-order
// start was used now).
export function openBoard(room, now) {
  const ctx = boardCtx(room);
  const ranks = ranksOf(room);
  const stale = room.entries.some((e) => e.status === 'noShow' && asText(e.rank) !== '');
  // Opening the board never changes the room's state (My day and History read it); only a copy does.
  if (!ctx.ids.some((id) => ranks[id] !== '')) return { room: Object.assign(withRanks(room, startRanks(ctx), now), { orderSet: false }), started: true };
  // A board left half-tapped (a reload in "Tap in order"), or a speaker added or back from "No show", is filled in
  // speaking order, so moves work again. A speaker placed this way was not ranked by the judge: the order is not set.
  const partial = rankState(ranks, ctx.ids);
  const half = partial.missing.length && !partial.ties.length && !partial.outOfRange.length && ctx.ids.some((id) => ranks[id] === '');
  if (half) return { room: Object.assign(withRanks(room, fillRest(ranks, ctx), now), { orderSet: false }), started: false };
  return { room: stale ? withRanks(room, ranks, now) : room, started: false };
}

// Did the judge set the order? The one rule every reader uses (the Rank board, its footer, the Review checklist).
// 1 speaker or fewer is always set (there is no order to choose). Else the stored flag (room.orderSet) when there is
// one, so "Start again" after a copy is not set. A room with no flag (saved before it, or a test fixture) reads from
// its ranks, so it needs no migration: a copy or a room in review or done is set; a board with no rank or still in
// speaking order (no-shows skipped) is not; any other board was moved by the judge.
export const ORDER_LINE = 'Still in speaking order.';
export function orderSet(room) {
  if (!room) return false;
  const ctx = boardCtx(room);
  if (ctx.ids.length <= 1) return true;
  if (typeof room.orderSet === 'boolean') return room.orderSet;
  if (room.ranksCopiedAt || room.state === 'review' || room.state === 'done') return true;
  const ranks = ranksOf(room);
  if (ctx.ids.every((id) => ranks[id] === '')) return false;
  const start = startRanks(ctx);
  return !ctx.ids.every((id) => ranks[id] === start[id]);
}
// The judge set the order (a move, "Tap in order" with a tap, or "Keep this order").
export const withOrderSet = (room, now) => Object.assign({}, room, { orderSet: true }, now == null ? {} : { updatedAt: now });

// Leaving "Tap in order" before every speaker has a rank: the speakers with no rank take the ranks still free, in
// speaking order, so the board is full again (rank.js moveTo needs a full board). A board that is not a clean
// partial ranking (a tie, a rank out of range) is not touched; checkBoard names the problem.
export function fillRest(ranks, ctx) {
  const st = rankState(ranks, ctx.ids);
  if (st.ties.length || st.outOfRange.length) return Object.assign({}, ranks);
  const free = st.missing.slice();
  const out = Object.assign({}, ranks);
  for (const id of ctx.ids) if (asText(out[id]) === '') out[id] = String(free.shift());
  return out;
}

// Undo of "Start again" or "Tap in order": only the ranks (and whether the order was set) go back to what they were;
// a rating, a note or a time changed since stays.
export function restoreRanks(room, before, now) {
  const old = Object.fromEntries(before.entries.map((e) => [e.id, asText(e.rank)]));
  return Object.assign({}, room, { updatedAt: now, orderSet: orderSet(before), entries: room.entries.map((e) => (e.id in old ? Object.assign({}, e, { rank: e.status === 'noShow' ? '' : old[e.id] }) : e)) });
}

// The − and + buttons of a points rating, in the profile's own step (rank.js ratingScale; the v1 invitational step is
// 1, so core/points.js stepPoints, which moves by 0.1, does not fit). An empty box starts 60% of the way up the
// range, as core/points.js does. scale: rank.js ratingScale(profile), kind 'points'.
// An assigned round (scale.optional) moves on its rule's own grid: never stuck on a step such as 0.1, never the wrong way.
export function stepRating(value, dir, scale) {
  if (scale.optional) return stepPoints(value, dir, scale);
  const v = value === '' || value == null ? NaN : Number(value);
  const k = (n) => Math.round(n * 1e6) / 1e6;
  if (Number.isNaN(v)) return k(scale.min + Math.round(((scale.max - scale.min) * 0.6) / scale.step) * scale.step);
  const snapped = scale.min + Math.round((v - scale.min) / scale.step) * scale.step; // back on the scale first
  const next = snapped === v ? v + (dir < 0 ? -scale.step : scale.step) : snapped;
  return k(Math.min(scale.max, Math.max(scale.min, next)));
}

(globalThis.TabulaEvents = globalThis.TabulaEvents || {}).board = Object.freeze({ isOverGrace, boardCtx, ranksOf, ratingsOf, withRanks, withRating, openBoard, orderSet, withOrderSet, ORDER_LINE, fillRest, restoreRanks, stepRating });
