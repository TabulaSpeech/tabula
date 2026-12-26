// Progress on the Rank and Rate screens (design build 2026-11-24; docs/design/EVENTS-COLOR-ICON-REVIEW.md top 10 #7,
// owner D2 A). "Before you review" is a caution list; each item names a speaker and is a button that scrolls to that
// row. "Ready" is green with a check (the D2 reading: the ranking work is finished). A Rate or Rubric row says how far
// it is ("Rated 8", "16 / 25 · 4 of 5"). Every color goes with a word. Pure builders (Node tests call them); the
// clicks that use them are in ballot-nav.js.
import { escapeHtml as esc } from '../../core/sheets.js';
import { icon } from './icons.js';
import { statusPillHtml } from './status-pill.js';
import { present } from './room.js';
import { ratingError, ratingScale, ratingsWanted } from './rank.js';
import { rubricScores, rubricTotal, rubricMax, rubricError, layerOf, layerProblems, ranksShown } from './profile-layer.js';
import { orderSet } from './board.js';

const blank = (v) => v == null || String(v).trim() === '';
// The one answer to "is this row done?" that the row pills and the footer count share.
export const ratedOk = (rating, scale) => !blank(rating) && !ratingError(rating, scale);
export const rubricScored = (e, crit) => { const v = rubricScores(e)[crit.id]; return !blank(v) && !rubricError(v, crit); };

// The entry a problem line is about, or null (a room-wide line such as "Add the speakers"). Every line about a speaker
// starts with the code, or with "Give" or "Score" and the code (rank.js, profile-layer.js). Only that place counts: a
// code may be a plain number, and the "1" in "3 has rank 9, but ranks run 1 to 6." is not the speaker 1.
export function problemTarget(room, text) {
  const rest = String(text).replace(/^(?:Give|Score) /, '');
  const hit = present(room).find((e) => rest.startsWith(e.code) && !/^[A-Za-z0-9-]/.test(rest.slice(e.code.length)));
  return hit ? hit.id : null;
}

// "Before you review" as HTML text: a caution panel (a full 1 px edge in --caution, never a side bar) with a word in
// its heading. An item about one speaker is a button that takes the judge to that row (data-jump). leadHtml: an
// optional first item, as HTML text the caller built and escaped (trusted HTML only; the Rank board's
// "Still in speaking order." line).
export function problemsListHtml(room, list, leadHtml) {
  const items = list.map((p) => {
    const id = problemTarget(room, p);
    return id ? `<li><button class="prob-jump" type="button" data-jump="${esc(id)}">${esc(p)}${icon('arrow-right')}</button></li>` : `<li>${esc(p)}</li>`;
  }).join('');
  const lead = leadHtml ? `<li>${leadHtml}</li>` : '';
  return `<div class="problems caution" role="status"><h2>${statusPillHtml('caution', 'Not ready', 'circle-alert')} Before you review</h2><ul>${lead}${items}</ul></div>`;
}

// The ready line: green, a check and the word, then the plain sentence.
export const readyHtml = (text) => `<p class="problems ok" role="status">${statusPillHtml('ok', 'Ready', 'circle-check')} ${esc(text)}</p>`;

// A Rate or Rubric row's progress pill. Rating: "Rated 8" (green) or "Not rated" (caution). Rubric: "16 / 25 · 4 of 5"
// while open (caution), "All scored · 21 / 25" when every part has a valid score (green). Both: the rubric pill
// follows the rating pill. scale: rank.js ratingScale; rubric: the profile's criteria.
// How far one speaker's rubric is: { scored, parts, sum ("16 / 25"), done }. The Rank row pill and the Rate row text
// share it.
export function rubricProgress(e, rubric) {
  const scored = rubric.filter((c) => rubricScored(e, c)).length;
  const total = rubricTotal(e, rubric);
  return { scored, parts: rubric.length, sum: (total == null ? 0 : total) + ' / ' + rubricMax(rubric), done: scored === rubric.length };
}

export function rateRowPill(e, rating, scale, rubric) {
  const out = [];
  if (scale && scale.kind !== 'none') {
    out.push(ratedOk(rating, scale) ? statusPillHtml('ok', 'Rated ' + rating, 'circle-check') : statusPillHtml('caution', 'Not rated', 'circle'));
  }
  if (rubric && rubric.length) {
    const p = rubricProgress(e, rubric);
    out.push(p.done ? statusPillHtml('ok', 'All scored · ' + p.sum, 'circle-check') : statusPillHtml('caution', p.sum + ' · ' + p.scored + ' of ' + p.parts, 'circle'));
  }
  return out.length ? `<span class="row-status">${out.join('')}</span>` : '';
}


// How far the ballot is, for the sticky footer (top 10 #6). Returns { word, open } where word is the progress in words
// ("2 of 3 rated", "4 of 5 scored", "All ranked", "All rated") and open is the id of the first row still to fix, or
// null when there is nothing to fix (or the problem names no speaker). stage: 'rank' or 'rate'.
// A ranked board still in speaking order (board.js orderSet) is not "All ranked": { word: 'Ranks not set', todo: true }.
export function ballotProgress(room, stage) {
  const list = present(room);
  const problems = layerProblems(room);
  const open = problems.map((p) => problemTarget(room, p)).find(Boolean) || null;
  if (!problems.length && stage === 'rank' && ranksShown(room.profile) && !orderSet(room)) return { word: 'Ranks not set', open: null, todo: true };
  if (!problems.length) return { word: stage === 'rate' ? 'All rated' : 'All ranked', open: null };
  const rubric = layerOf(room.profile).rubric;
  const scale = ratingScale(room.profile);
  if (rubric.length) {
    const scored = list.filter((e) => rubric.every((c) => rubricScored(e, c))).length;
    return { word: scored + ' of ' + list.length + ' scored', open };
  }
  if (ratingsWanted(Object.fromEntries(list.map((e) => [e.id, e.rating])), list.map((e) => e.id), scale)) {
    const rated = list.filter((e) => ratedOk(e.rating, scale)).length;
    return { word: rated + ' of ' + list.length + ' rated', open };
  }
  return { word: problems.length + (problems.length === 1 ? ' thing' : ' things') + ' to fix', open };
}

// The way to the Review screen. An assigned round is sent, not copied.
export const reviewWord = (room) => (room && room.assigned ? 'Review' : 'Review and copy');

// The sticky ballot footer as HTML text (top 10 #6, owner D4 B): the progress word on the left and a full-height
// "Review and copy" on the right, the screen's one primary. It is never disabled (§5.1 rule 1): while work is open, a
// tap takes the judge to the first open row (data-open), and the word says what is left. Only the Rank and Rate screens
// draw it, so it never shows with the Room's sticky timer bar (OD1).
// On the Rate screen (design study 2026-11-30) the count is also the way to the work left: while a speaker is not
// rated (or, with no rating scale, not fully scored), a button "Go to first unrated" sits under the count and opens
// that speaker's rating sheet (data-rate, rate-screen.js). The count stays the one live status line, outside the
// button (a live region inside a button drops out of the button's name).
export function ballotFootHtml(room, stage) {
  const p = ballotProgress(room, stage);
  const todo = stage === 'rate' ? firstUnrated(room) : null;
  if (todo) {
    return `<span class="bf-left"><span class="bf-progress" id="bf-progress" role="status">${icon('circle', 14)}${esc(p.word)}</span><button class="bf-go" type="button" data-rate="${esc(todo.id)}">${esc(todo.label)}${icon('arrow-right', 14)}</button></span>
    <a class="b primary" id="go-review" href="#/review/${encodeURIComponent(room.id)}" data-open="${esc(todo.id)}">${reviewWord(room)}${icon('arrow-right', 20)}</a>`;
  }
  return `<span class="bf-progress" id="bf-progress" role="status">${p.open || p.todo ? icon('circle', 14) : icon('circle-check', 14)}${esc(p.word)}</span>
    <a class="b primary" id="go-review" href="#/review/${encodeURIComponent(room.id)}"${p.open ? ` data-open="${esc(p.open)}"` : ''}>${reviewWord(room)}${icon('arrow-right', 20)}</a>`;
}

// Does this speaker's Rate row still show open work? With a rating scale: no valid rating. With a rubric: a part not
// scored. (A tie is not open work on the row: it is listed under "Before you review".)
export function rateRowOpen(e, scale, rubric) {
  return (scale.kind !== 'none' && !ratedOk(e.rating, scale)) || (rubric.length > 0 && !rubric.every((c) => rubricScored(e, c)));
}

// The first speaker on a Rate screen with work left, in speaking order: { id, label } or null. The label follows the
// footer's count word (ballotProgress): "Go to first unscored" when the profile has a rubric (the count says
// "scored"), else "Go to first unrated".
export function firstUnrated(room) {
  const scale = ratingScale(room.profile);
  const rubric = layerOf(room.profile).rubric;
  if (scale.kind === 'none' && !rubric.length) return null;
  const e = present(room).find((x) => rateRowOpen(x, scale, rubric));
  return e ? { id: e.id, label: rubric.length ? 'Go to first unscored' : 'Go to first unrated' } : null;
}

// The rubric block to open first (§5.4): the first speaker not fully scored, else none. list: the rows in screen order.
export function firstOpenRubric(list, rubric) {
  if (!rubric.length) return null;
  const e = list.find((x) => !rubric.every((c) => rubricScored(x, c)));
  return e ? e.id : null;
}
