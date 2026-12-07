// Speech Events: one change to a ballot card, with Undo, shared by My day and the Review screen. No DOM: the screen
// that asks passes env ({ day, ui, now }) and a redraw guard, so an Undo from the toast after the judge left that
// screen still saves the card back and never draws a screen that is gone.
import { submitCard, findById, undoFields } from './cards.js';
import { dayOf } from './rooms.js';

export const CARD_TOAST_KEY = 'md-card';
const NOT_SAVED = 'This change was not saved. The device storage is full or blocked.';

// Save a changed card, with a toast whose Undo puts back only the fields this change set (cards.js undoFields), so a
// change made since (a room moved, a round linked) is kept. redraw(undone): the caller's guarded redraw, called after
// the save (undone false) and after an Undo (undone true); it returns false when its screen no longer shows. Then the
// screen that shows now redraws (env.refresh, from app.js), so My day never keeps an old status after an Undo made
// from the Review toast. Returns true when the change was saved.
export function cardChange(env, before, after, message, what, redraw) {
  const draw = typeof redraw === 'function' ? redraw : () => {};
  if (!env.day.saveCard(after)) { env.ui.toast(NOT_SAVED, { kind: 'error', key: CARD_TOAST_KEY }); return false; }
  env.ui.dismissToast(CARD_TOAST_KEY);
  env.ui.toast(message, { key: CARD_TOAST_KEY, action: { label: 'Undo', name: 'Undo: ' + what, run: () => {
    env.ui.dismissToast(CARD_TOAST_KEY);
    const cur = findById(env.day.cards(), before.id);
    const back = cur ? Object.assign({}, cur, undoFields(before, after)) : before;
    if (!env.day.saveCard(back)) { env.ui.toast('The change did not go back. The device storage is full or blocked.', { kind: 'error', key: CARD_TOAST_KEY }); return; }
    if (draw(true) === false && typeof env.refresh === 'function') env.refresh();
    env.ui.toast('Change undone.', { key: CARD_TOAST_KEY });
  } } });
  draw(false);
  return true;
}

// The card of a round, read only: the card the round names, else a live card that points to the round (a card made by
// adopt() or cardForRound sets roundId only). null when there is none.
export function findCard(env, round) {
  if (!env || !env.day || !round) return null;
  const named = round.cardId ? env.day.card(round.cardId) : null;
  if (named) return named;
  return env.day.cards().find((c) => c && c.roundId === round.id && c.status !== 'cancelled') || null;
}

// A cancelled card that points to the round (findCard skips it), or null. A round whose card was cancelled is not made
// a second card: it stays cancelled.
export function cancelledCard(env, round) {
  if (!env || !env.day || !round) return null;
  return env.day.cards().find((c) => c && c.roundId === round.id && c.status === 'cancelled') || null;
}

// The card of a round for a tap: findCard, else a new card for a round made today (day-store.js adopt saves it). A
// round from another day with no card, or one whose card was cancelled, gets none (null). Only a tap calls this:
// drawing a screen never writes.
export function roundCard(env, round, now) {
  const have = findCard(env, round);
  if (have) return have;
  if (!env || !env.day || !round || dayOf(round.createdAt) !== dayOf(now) || cancelledCard(env, round)) return null;
  return env.day.adopt(round);
}

// "Mark submitted" on a card: the judge submitted the ballot in the tab room's own system. null card: the card could
// not be made or found, so nothing is saved and the judge is told. Returns true when the change was saved.
export function markSubmitted(env, card, redraw) {
  if (!card) { env.ui.toast(NOT_SAVED, { kind: 'error', key: CARD_TOAST_KEY }); return false; }
  const name = [card.round || 'the round', card.tournament].filter(Boolean).join(', ');
  return cardChange(env, card, submitCard(card, env.now()), 'Marked submitted: ' + name + '.', 'submitted ' + name, redraw);
}

(globalThis.TabulaEvents = globalThis.TabulaEvents || {}).cardChange = Object.freeze({ CARD_TOAST_KEY, cardChange, findCard, cancelledCard, roundCard, markSubmitted });
