// Speech Events: what the judge copies into the online ballot, in two stages (ranks first, then comments),
// and the print sheet (primitive N12; DESIGN.md §4.4, §4.7). Pure.
//
// Two stages, because Tabroom and SpeechWire lock ranks when the judge submits but keep comments open to edit:
//   1. "Ranks to submit": one line per entry (code, rank, rating, over time yes or no) and one Copy ranks button.
//   2. One card per entry with its comment and its own Copy comment button; then the reason for rank.
// Room state (ARCHITECTURE.md §6.3): 'review' once the ranks are copied or there are none ("Comments open", state-words.js), 'done' only
// when every speaker in the room has a comment and it is copied, and the reason for rank (when written) is copied
// too. A speaker with no comment keeps the room open: a ballot with an empty comment is not finished.
import { ballotComment, reopened, setReason, copyMark } from './comments.js';
import { present, entryOf, STATUS_LABEL } from './room.js';
import { orderOf, ratingScale, ratingsWanted } from './rank.js';
import { boardCtx, ranksOf, isOverGrace, orderSet } from './board.js';
import { clockText } from './timer.js';
import { pieceLine } from './piece.js';
import { questionOf } from './question.js';
import { layerOf, layerProblems, ranksShown, shownRank, notRankedText, rubricScores, rubricTotal, rubricMax, roomReasonLabel, RATINGS_REASON } from './profile-layer.js';
import { storedRunsLine, topicOf } from './runs.js';
import { ROOM_WORDS } from './state-words.js';

// "Over time" on the ranks line: the sticky over-grace flag (inside grace is still on time, ARCHITECTURE.md §6.2).
export const overTime = isOverGrace;
const ratingText = (e) => (e.rating == null || e.rating === '' ? '' : String(e.rating));

// The word every output uses for an entry that did not come (the ballot's No-show box, docs/events/EVENTS.md §1).
export const NO_SHOW = STATUS_LABEL.noShow;
// The no-show entries, in roster order. room.js present() leaves them out of timing and ranks; the outputs (Copy
// ranks, Copy all, the print sheet and Review) list them after the others, with no rank, so the judge's online ballot
// is complete.
export const noShows = (room) => (room && room.entries || []).filter((e) => e.status === 'noShow');

// The entries in the order a card list shows them: 'speaking' (the order online ballots list them) or 'rank'.
export function entriesIn(room, order) {
  const list = present(room);
  if (order !== 'rank') return list;
  return orderOf(ranksOf(room), boardCtx(room)).map((id) => entryOf(room, id));
}

// Stage 1: one row per entry, in speaking order. Returns { rows: [{ id, code, rank, rating, overTime, rubric }], text,
// rated, ranked, rubric, noShows: [{ id, code }] }. rows hold the present entries only (rank 1..N); the text adds one
// "<code>\tNo show" line per no-show after them, with no rank.
// Step S4 (profile layer, profile-layer.js): ranked is false under ranks 'off' and critiqueOnly (no Rank column);
// under 'topN' a rank past N is '' and the copy text says "Not in top N"; a rubric adds each score and the total.
export function ranksBlock(room) {
  const rated = ratingsWanted(Object.fromEntries(present(room).map((e) => [e.id, e.rating])), present(room).map((e) => e.id), ratingScale(room.profile));
  const layer = layerOf(room.profile);
  const ranked = ranksShown(room.profile);
  const rubric = layer.rubric;
  const rows = present(room).map((e) => {
    const s = rubricScores(e);
    const total = rubricTotal(e, rubric);
    return { id: e.id, code: e.code, rank: shownRank(e.rank, room.profile), rating: ratingText(e), overTime: overTime(e),
      rubric: rubric.length ? { scores: rubric.map((c) => ({ label: c.label, value: s[c.id] == null ? '' : String(s[c.id]) })), total: total == null ? '' : String(total), max: rubricMax(rubric) } : null };
  });
  const rankWord = (r) => (r.rank ? 'Rank ' + r.rank : layer.ranks === 'topN' ? notRankedText(room.profile) : 'Rank –');
  const rubricWords = (r) => (r.rubric ? rubricParts(r.rubric).concat(['Total ' + (r.rubric.total || '–') + ' of ' + r.rubric.max]).join('\t') : '');
  const absent = noShows(room).map((e) => ({ id: e.id, code: e.code }));
  const text = rows.map((r) => [r.code, ranked ? rankWord(r) : '', rated ? 'Rating ' + (r.rating || '–') : '', rubricWords(r), 'Over time: ' + (r.overTime ? 'Yes' : 'No')].filter(Boolean).join('\t'))
    .concat(absent.map((r) => r.code + '\t' + NO_SHOW)).join('\n');
  return { rows, text, rated, ranked, rubric: rubric.length > 0, noShows: absent };
}
// One row's rubric scores in words: ['Content 4', 'Delivery –', ...] (ranksBlock, the print sheet, the Review table).
const rubricParts = (rub) => rub.scores.map((x) => x.label + ' ' + (x.value || '–'));
// The same with the total, on one line: "Content 4, Delivery 3 · 7 of 10".
export const rubricLine = (rub) => rubricParts(rub).join(', ') + ' · ' + (rub.total || '–') + ' of ' + rub.max;

// Why the ranks cannot be copied yet ([] = they can): rank.js checkBoard's list, or the Rate checks under ranks 'off',
// or nothing under critiqueOnly (profile-layer.js layerProblems).
// A room where every entry is a no-show has nothing to rank, but its "No show" lines still copy, so nothing blocks.
export const ranksProblems = (room) => (!present(room).length && noShows(room).length ? [] : layerProblems(room));

// The critique helper under each comment (N11, DESIGN.md §4.4): three quiet checks in words that tick themselves
// from simple text checks. No score, and it never blocks copying. The word lists are a starting guess.
const STRENGTH = /\b(good|great|strong|clear|well|liked?|loved?|enjoyed|effective|excellent|nice|impressive|engaging|confident|natural|kept my interest|easy to (follow|listen|understand))\b/i;
// TO_WORK also takes an order to change something ("Make the cutting tell a clearer story.", design review 2026-11-24
// bug 8): the words that ask for more of a quality (clearer, stronger, …) and plain asks such as "focus on". "Make"
// counts only as an order at the start of a sentence (TO_WORK_ORDER), so "You make the room laugh" stays praise.
const TO_WORK = /\b(try|work on|next time|could|consider|should|would|more|less|improve|instead|remember|watch|slow|faster|louder|tighten|add|cut|avoid|focus on|practi[cs]e|vary|clearer|stronger|sharper|smoother|tighter|cleaner|bigger|deeper|fuller|crisper|needs? to)\b/i;
const TO_WORK_ORDER = /(^|[.!?]\s+|\n\s*)(please\s+)?make\b/i;
const WHY_RANK = /\b(rank(ed)?|placed?|1st|2nd|3rd|[4-8]th|first|second|third|top|because|compared|over the others|in this round)\b/i;
// opts.ranked false (a round with no ranks: ranks 'off' or comments only): no "Says why this rank" check, since there
// is no rank to explain (design review 2026-11-24 bug 6).
export function critique(text, opts) {
  const t = String(text || '');
  const ranked = !opts || opts.ranked !== false;
  return [
    { id: 'strength', label: 'Names one strength', ok: STRENGTH.test(t) },
    { id: 'toWork', label: 'Names one thing to work on', ok: TO_WORK.test(t) || TO_WORK_ORDER.test(t) },
  ].concat(ranked ? [{ id: 'why', label: 'Says why this rank', ok: WHY_RANK.test(t) }] : []);
}

// Stage 2: one card per entry. Returns [{ id, code, name, piece, rank, rating, comment, copied, critique, question, ranked }].
// ranked (step S4): false when the round has no ranks (ranks 'off' or critiqueOnly), so the card says nothing of a rank.
// name: the entry's name ("First & Second" for a Duo, step E9); piece: "“Title” by Author" ('' when not typed).
// question: the drawn question (step E10, extemp events), '' when there is none. It is not part of the comment.
// topic, runs: step S5 (F4, PCC): the student's topic and "Pro 4:12 · Con 3:58" ('' when none). Not part of the comment.
// event (optional): the room's event file, for the run labels. rank and ranked follow the profile layer (step S4).
// noShow: true on the no-show cards, which come last in either order, with no rank, no rating and no comment check. A
// comment the judge wrote for a no-show still copies.
export function cards(room, order, event) {
  const ranked = ranksShown(room.profile);
  const card = (e, noShow) => {
    const comment = ballotComment(e);
    return { id: e.id, code: e.code, name: e.name || '', piece: pieceLine(e), rank: noShow ? '' : shownRank(e.rank, room.profile), rating: noShow ? '' : ratingText(e), comment, copied: Boolean(e.commentCopiedAt), critique: noShow ? [] : critique(comment, { ranked }), question: questionOf(e), ranked,
      topic: topicOf(e), runs: storedRunsLine(e, event), noShow };
  };
  return entriesIn(room, order).map((e) => card(e, false)).concat(noShows(room).map((e) => card(e, true)));
}
// A card's heading on Copy all and the print sheet: "B07 (rank 4)", "C33 (No show)" or the bare code.
const cardHead = (c, wrap) => c.code + (c.noShow ? wrap(NO_SHOW) : c.rank ? wrap('rank ' + c.rank) : '');

// The checklist at the top, in words (DESIGN.md §4.7).
// Step S4: under ranks 'off' the first line counts the rated entries; under critiqueOnly there is no ranks line and no
// reason-for-rank line (nothing is ranked).
export function checklist(room) {
  const list = present(room);
  const n = list.length;
  const layer = layerOf(room.profile);
  const commented = list.filter((e) => ballotComment(e).trim()).length;
  const comments = { label: commented + ' of ' + n + ' comments', ok: commented === n };
  if (layer.critiqueOnly) return [comments];
  let first;
  if (layer.ranks === 'off') {
    const rated = ratingScale(room.profile).kind !== 'none';
    const done = list.filter((e) => (!rated || ratingText(e) !== '') && layer.rubric.every((c) => String(rubricScores(e)[c.id] ?? '') !== '')).length;
    first = { label: done + ' of ' + n + ' rated', ok: done === n };
  } else {
    const ranked = list.filter((e) => e.rank).length;
    first = { label: ranked + ' of ' + n + ' ranked', ok: ranked === n };
  }
  const lines = [first, comments, { label: roomReasonLabel(room) + ' written', ok: Boolean(String(room.reasonForRank || '').trim()) }];
  // A board still in speaking order (board.js orderSet): the first line says so, so Review never says "All checks met".
  return ranksShown(room.profile) && !orderSet(room) ? [{ label: 'Ranks not set', ok: false }].concat(lines) : lines;
}

// Does this round copy ranks at all? Not under critiqueOnly (step S4): its ballot is comments only.
export const hasRanksStage = (room) => !layerOf(room.profile).critiqueOnly;

// The room's status line on the Review screen.
export function statusText(room) {
  if (room.state === 'done') return ROOM_WORDS.done;
  if (!hasRanksStage(room)) return ROOM_WORDS.review;
  // A Rate round (ranks 'off') copies ratings, so its status says ratings (seen on the phone Review, 2026-11-24).
  const word = ranksShown(room.profile) ? 'Ranks' : 'Ratings';
  // The shared state word (state-words.js), the same for ranked and Rate rounds; the checklist shows what was copied.
  if (room.ranksCopiedAt) return ROOM_WORDS.review;
  // The judge copies an ordinary round's ranks; only a team round or an assigned round is sent.
  return word + (room.assigned || room.teamRound ? ' not sent' : ' not copied');
}

// After a copy: the room with its copy marks and state. what: 'ranks' | 'reason' | an entry id.
export function markCopied(room, what, now) {
  let r = Object.assign({}, room, { updatedAt: now });
  if (what === 'ranks') { r.ranksCopiedAt = now; delete r.ranksWas; }
  else if (what === 'reason') r.reasonCopiedAt = now;
  else r.entries = room.entries.map((e) => (e.id === what ? Object.assign({}, e, { commentCopiedAt: now }) : e));
  const ranksDone = Boolean(r.ranksCopiedAt) || !hasRanksStage(r); // critiqueOnly: there are no ranks to copy
  if (ranksDone && allCopied(r)) { r.state = 'done'; r.copiedAt = r.copiedAt || now; }
  else if (ranksDone) r.state = 'review';
  return r;
}

// The ranks or ratings that were copied changed since (any screen, a no-show or the time too: whatever the copy holds):
// they must be copied again. A mark of the copied text is kept (comments.js copyMark), so an Undo, or the same numbers again, bring the mark back.
// app.js saveRoom calls it with the stored room (before) and the one to save.
export function ranksMark(before, room) {
  if (!before || room.assigned || room.teamRound || !hasRanksStage(room)) return room;
  const mark = (r) => copyMark(ranksBlock(r).text.split('\n').sort().join('\n')); // the speaking order may change
  // A room from before the mark went never brings it back with other ranks.
  if (before.ranksWas && !room.ranksWas && room.ranksCopiedAt === before.ranksWas.at) return mark(room) === before.ranksWas.mark ? room : Object.assign({}, room, { ranksCopiedAt: null, ranksWas: before.ranksWas }, reopened(room));
  if (room.ranksWas) {
    if (room.ranksCopiedAt || mark(room) !== room.ranksWas.mark) return room;
    const { ranksWas, ...rest } = room;
    return Object.assign(rest, { ranksCopiedAt: ranksWas.at }, allCopied(rest) ? { state: 'done', copiedAt: rest.copiedAt || rest.updatedAt } : {});
  }
  if (!before.ranksCopiedAt || room.ranksCopiedAt !== before.ranksCopiedAt) return room;
  const was = mark(before);
  if (was === mark(room)) return room;
  return Object.assign({}, room, { ranksCopiedAt: null, ranksWas: { mark: was, at: before.ranksCopiedAt } }, reopened(room));
}
// Every comment that must be copied is, and so is the reason when there is one.
const allCopied = (r) => present(r).every((e) => e.commentCopiedAt && ballotComment(e).trim()) && (Boolean(r.reasonCopiedAt) || !String(r.reasonForRank || '').trim());

// The judge edits a comment on its card. A changed comment must be copied again, so its copy mark goes (and a room
// that was 'done' is back to 'review').
export function setComment(room, id, text, now) {
  // Keep AI provenance through later manual edits: a wording draft must not become original judging evidence.
  const r = Object.assign({}, room, { updatedAt: now, entries: room.entries.map((e) => (e.id === id ? Object.assign({}, e, e.commentSource === 'judgeEditedAi' ? { commentHadAi: true } : {}, { comment: String(text), commentSource: 'judge', commentCopiedAt: null }) : e)) });
  // A no-show's comment never holds the room open (markCopied), so editing it keeps a 'done' room done.
  const noShow = (entryOf(room, id) || {}).status === 'noShow';
  return noShow ? r : Object.assign(r, reopened(room));
}
// The same comment in the room's box. A comment that was never edited on Review is still the room's notes. After that
// edit there is one text, and the box shows it and saves into it. The notes from before the edit stay in the saved round
// as they were. When the judge empties the box the ballot is empty too: those notes move to oldNotes, for a backup.
export function setRoomComment(room, id, text, now) {
  const e = entryOf(room, id);
  if (!e || String(text) === ballotComment(e)) return room;
  const put = (r, fields) => Object.assign({}, r, { updatedAt: now, entries: r.entries.map((x) => (x.id === id ? Object.assign({}, x, fields) : x)) });
  if (e.comment == null) {
    if (!e.commentCopiedAt) return put(room, { notes: String(text) });
    // It was copied before this change, so it must be copied again, as after an edit on Review (setComment).
    const r = put(room, { notes: String(text), commentCopiedAt: null });
    return e.status === 'noShow' ? r : Object.assign(r, reopened(room));
  }
  const old = String(e.notes || '');
  const r = setComment(room, id, text, now);
  if (String(text).trim() || !old.trim()) return r;
  return put(r, { notes: '', ...(old === e.comment ? {} : { oldNotes: [e.oldNotes, old].filter(Boolean).join('\n\n') }) });
}
// The reason for rank changed on the Review screen: it must be copied again.
export function setReasonReview(room, text, now) {
  return Object.assign(setReason(room, text, now), { reasonCopiedAt: null });
}

// The lines above an entry's comment on "Copy all" and the print sheet: the drawn question (step E10), and for PCC
// (step S5) the student's topic and the Pro and Con times. [] when there are none.
const leadLines = (c) => [c.question && 'Question: ' + c.question, c.topic && 'Topic: ' + c.topic, c.runs && 'Runs: ' + c.runs].filter(Boolean);
// The same lines as one block for the print sheet, then a blank line; '' when there are none.
const entryLead = (c) => {
  const lines = leadLines(c);
  return lines.length ? lines.join('\n') + '\n\n' : '';
};

// The heading of the reason on paper and in "Copy all".
const sheetReason = (room) => (roomReasonLabel(room) === RATINGS_REASON ? RATINGS_REASON : 'Reason for rank');

// "Copy all": one block for paper or email: the ranks, then each comment, then the reason for rank.
export function copyAllText(room, event) {
  const head = [event ? event.name : 'Custom event', room.round, room.tournament].filter(Boolean).join(' · ');
  const block = ranksBlock(room);
  const parts = [head].concat(hasRanksStage(room) ? ['', block.ranked ? 'Ranks' : 'Ratings', block.text] : []);
  // A no-show with no comment is its heading only: there was no speech to comment on.
  for (const c of cards(room, 'speaking', event)) parts.push('', cardHead(c, (w) => ' (' + w + ')'), ...leadLines(c), ...(c.comment || !c.noShow ? [c.comment || '(no comment)'] : []));
  if (String(room.reasonForRank || '').trim()) parts.push('', sheetReason(room), room.reasonForRank.trim());
  return parts.join('\n');
}

// The print sheet model for core/sheets.js printSheetHtml: facts, the ranks table, one text section per entry, and
// the reason for rank. The private note and rule-check flags are never on it.
export function printModel(room, event, limit) {
  const { rows, rated, ranked, rubric, noShows: absent } = ranksBlock(room);
  const head = [{ text: 'Code' }].concat(ranked ? [{ text: 'Rank' }] : [], rated ? [{ text: 'Rating' }] : [], rubric ? [{ text: 'Rubric' }] : [], [{ text: 'Time' }, { text: 'Over time' }]);
  const tableRows = rows.map((r) => {
    const e = entryOf(room, r.id);
    // The time used; on a prep event (step E11) prep and speech together, against the shared limit. Like the speech
    // time here since E8, it is the stopped time (a print has no clock); prep.js totalUsedAt is the live total.
    const used = Math.round((((e.timing && e.timing.usedMs) || 0) + ((e.timing && e.timing.prepMs) || 0)) / 1000);
    return [{ text: r.code }].concat(ranked ? [{ text: r.rank || '–' }] : [], rated ? [{ text: r.rating || '–' }] : [],
      rubric ? [{ text: rubricLine(r.rubric) }] : [],
      [{ text: used ? clockText(used) : '–' }, { text: r.overTime ? 'Yes' : 'No' }]);
  });
  // A no-show row after the others: "No show" in the first column after the code, a dash in the rest (no rank, no time).
  for (const r of absent) tableRows.push([{ text: r.code }].concat(head.slice(1).map((h, i) => ({ text: i === 0 ? NO_SHOW : '–' }))));
  const facts = [['Event', event ? event.name : 'Custom event'], ['Round', room.round], ['Flight', room.flight], ['Tournament', room.tournament], ['Time limit', limit ? clockText(limit) : ''], ['Rules', room.profile && room.profile.name]].filter(([, v]) => v);
  return {
    title: 'Ballot · ' + [event ? event.short : 'Custom', room.round].filter(Boolean).join(' · '),
    landscape: false,
    sections: [{ kind: 'facts', items: facts }].concat(hasRanksStage(room) ? [{ kind: 'table', title: ranked ? 'Ranks' : 'Ratings', head, rows: tableRows }] : [])
      // Every no-show keeps its section, even with no comment: a comments-only sheet has no table to list it.
      .concat(cards(room, 'speaking', event).map((c) => ({ kind: 'text', title: [cardHead(c, (w) => ' · ' + w), c.piece].filter(Boolean).join(' · '), cls: 'ps-entry', text: entryLead(c) + c.comment })))
      .concat([{ kind: 'text', title: sheetReason(room), cls: 'ps-reason', text: room.reasonForRank || '' }]),
  };
}

(globalThis.TabulaEvents = globalThis.TabulaEvents || {}).ballot = Object.freeze({
  overTime, NO_SHOW, noShows, entriesIn, ranksBlock, rubricLine, ranksProblems, critique, cards, checklist, hasRanksStage, statusText, markCopied, ranksMark, setComment, setRoomComment, setReasonReview,
  copyAllText, printModel,
});
