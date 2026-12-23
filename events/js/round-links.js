// Speech Events: where a round's main link goes, and the word on it. Pure: no DOM, no storage, no clock.
// My day's Up next card and rows (goStep) and the History rows (rowHref) read it, so a finished round opens Review and
// a room that still has a speaker opens the live room. It reads the speakers and the copy marks, never the room state
// 'ranking' (the Rank screen may or may not write that state).
import { routeHash } from './routes.js';
import { present } from './room.js';
import { ranksProblems } from './ballot.js';
import { layerOf, rankStageLabel } from './profile-layer.js';

// The one main step of a My day item ({ card, round, status }): { word, hash }.
//   A cancelled round: Open (the round, as before).
//   No round yet: Start (the card's setup), or Open with no link when there is no card to start from.
//   A present speaker not done (or no speaker yet): Continue, the live room.
//   Ranks copied, the room in Review or done, or a comments-only round with every speaker done: Review and copy.
//   Every present speaker done and the ranks not copied: "Rank the room" ("Rate the room" for a Rate round). The Rate
//   screen draws on the 'rank' stage too (room-workspace.js), so both go to #/round/<id>/rank.
export function goStep(it) {
  const c = it && it.card, r = it && it.round;
  if (!r) return c && it.status === 'notStarted' ? { word: 'Start', hash: routeHash('start', c.id) } : { word: 'Open', hash: '' };
  const open = routeHash('round', r.id);
  if (it.status === 'cancelled') return { word: 'Open', hash: open }; // a cancelled round is never "Continue"
  const here = present(r);
  if (!here.length || here.some((e) => e.status !== 'done')) return { word: 'Continue', hash: open };
  if (r.assigned) return ranksProblems(r).length ? { word: 'Rank', hash: open + '/rank' } : { word: 'Send', hash: open + '/review' }; // an assigned round: put them in order, then send
  if (layerOf(r.profile).critiqueOnly || r.ranksCopiedAt || r.state === 'review' || r.state === 'done') return { word: 'Review and copy', hash: open + '/review' };
  return { word: rankStageLabel(r.profile) === 'Rate' ? 'Rate the room' : 'Rank the room', hash: open + '/rank' };
}

// The link of a History row (history.js historyRows): a copied round ('review' or 'done') opens its Review stage, so a
// finished ballot never lands in the live room with its clock. Every profile has a Review stage. Others open the round.
export function rowHref(row) {
  const id = row && row.stateId;
  return routeHash('round', row.id) + (id === 'done' || id === 'review' ? '/review' : '');
}

(globalThis.TabulaEvents = globalThis.TabulaEvents || {}).roundLinks = Object.freeze({ goStep, rowHref });
