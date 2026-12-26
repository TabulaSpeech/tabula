// Speech Events step E8: the Review and copy screen (ARCHITECTURE.md §5 screen 6; DESIGN.md §4.4, §4.7; N11, N12).
// Stage 1 "Ranks to submit": the ranks and ratings, one Copy ranks button (the tab room wants these first).
// Stage 2: one card per entry with its comment and its own Copy comment button, then the reason for rank. Copy all
// (one block) and Print / PDF (core/sheets.js print sheet). The rules are in ballot.js. Step E13 adds "Clean up" on each
// card (cleanup-view.js), built only when the AI gate allows it.
// Last, "Save a copy": Save as PDF, the one main step once everything is copied.
// The builders at the top are pure (Node tests call them); createReviewScreen does the DOM.
import { escapeHtml as esc, showPrintSheet, removePrintSheet } from '../../core/sheets.js';
import { icon, iconButton } from './icons.js';
import { openSheet } from '../../core/sheet.js';
import { createMenu } from '../../core/menu.js';
import { statusPillHtml } from './status-pill.js';
import { ranksBlock, ranksProblems, cards, checklist, statusText, markCopied, setComment, setReasonReview, copyAllText, printModel, hasRanksStage, rubricLine, NO_SHOW } from './ballot.js';
import { TEXT } from '../../core/assigned.js';
import { routeHash } from './routes.js';
import { reasonReaders } from './comments.js';
import { findRoom, roomEvent } from './room.js';
import { roundLine } from './rooms.js';
import { limitOf } from './timer.js';
import { trackFeedbackSelection } from './edit-selection.js';
import { createCleanup, cleanupShown } from './cleanup-view.js';
import { createRoomComparison } from './room-comparison-view.js';
import { rankStageLabel, ranksShown, layerOf, notRankedText, roomReasonLabel } from './profile-layer.js';
import { OVER_GRACE_PILL } from './rank.js';
import { mountReviewKit } from '../comment-kit/kit-view.js';
import { findCard, cancelledCard, roundCard, markSubmitted } from './card-change.js';
import { dayOf } from './rooms.js';
import { submitLineHtml as assignedLineHtml, sendState, CODES_NOTE } from './assigned.js';
import { teamStatusText, teamStatusTone, TEAM_REASON_HINT, TEAM_RANKS_NOTE } from './round-code-view.js';

// A met check is a check circle, an open one an empty circle (§5.3: icons, not the "✓" and "○" characters); the word
// and the hidden "(not yet)" carry the meaning.
// The one next copy step on the Review screen (top 10 #4: one solid fill per view): the ranks first, then each comment
// card in the order shown, then the reason for rank. Returns 'ranks', a card id, 'reason', or '' when all is copied
// (or the ranks are blocked: then the blocker's "Back to Rank" is the primary). Pure: list is the cards as shown.
export function nextCopy(room, list) {
  if (hasRanksStage(room) && ranksProblems(room).length) return '';
  if (room.teamRound) return ''; // a team round: Send ballot is the main step, every Copy is secondary
  if (hasRanksStage(room) && !room.ranksCopiedAt) return 'ranks';
  // A no-show's comment can be copied, but it never holds the room open (ballot.js markCopied), so it is never the next step.
  const card = list.find((c) => !c.noShow && c.comment.trim() && !c.copied);
  if (card) return card.id;
  if (String(room.reasonForRank || '').trim() && !room.reasonCopiedAt) return 'reason';
  return '';
}
// A copy button's class: the next step is the primary; a copied one is quiet; the rest are secondary.
const copyClass = (what, copied, next) => (copied ? 'b quiet' : what === next ? 'b primary' : 'b');

const done = (ok, label) => `<li class="${ok ? 'is-ok' : ''}">${icon(ok ? 'circle-check' : 'circle')} ${esc(label)}${ok ? '' : ' <span class="sr-only">(not yet)</span>'}</li>`;
// A copy button (§5.3): the copy icon and the word; once copied it goes quiet with a check and "Copied" (top 10 #4:
// only the next copy step keeps the solid fill).
export const copyLabel = (copied, word) => (copied ? `${icon('check')}Copied` : `${icon('copy')}${esc(word)}`);

// Stage 1 as HTML text: a narrow card shaped like the online ballot (design review 2026-11-24 §2.10, top 10 #7): the
// code, rank, rating and rubric of each entry, and an "Over grace" pill only when it is true. The card's header holds
// the copy button and the copy state. Step S4 (profile layer): under ranks 'off' it is "Ratings to submit" with no
// Rank column; a rubric adds a column; under critiqueOnly there is nothing to submit, so there is no stage at all
// (bug 6; the summary says the rules are comments only).
// sent: where the ballot of an assigned round is (assigned.js sendState), or null for the judge's own round.
export function ranksStageHtml(room, sent = null) {
  if (!hasRanksStage(room)) return '';
  const { rows, rated, ranked, rubric, noShows } = ranksBlock(room);
  const problems = ranksProblems(room);
  const copied = Boolean(room.ranksCopiedAt);
  const word = ranked ? 'ranks' : 'ratings';
  const back = ranked ? 'Rank' : 'Rate';
  // A top-N ballot: the rows past N say "Not in top N", as the copied text does, not a bare dash.
  const notRanked = layerOf(room.profile).ranks === 'topN' ? notRankedText(room.profile) : '';
  const overCell = (r) => (r.overTime ? statusPillHtml('err', OVER_GRACE_PILL) : '<span class="sr-only">No</span>');
  const table = `<table class="ranks-table"><thead><tr><th>Code</th>${ranked ? '<th>Rank</th>' : ''}${rated ? '<th>Rating</th>' : ''}${rubric ? '<th>Rubric</th>' : ''}<th>Over time</th></tr></thead><tbody>${rows.map((r) => `<tr><td class="code">${esc(r.code)}</td>${ranked ? `<td class="preview-rank">${r.rank ? esc(r.rank) : notRanked ? `<span class="muted preview-out">${esc(notRanked)}</span>` : '–'}</td>` : ''}${rated ? `<td>${r.rating ? esc(r.rating) : statusPillHtml('caution', 'No rating')}</td>` : ''}${rubric ? `<td>${esc(rubricLine(r.rubric))}</td>` : ''}<td>${overCell(r)}</td></tr>`).join('')}${noShowRows(noShows, [ranked, rated, rubric].filter(Boolean).length)}</tbody></table>`;
  const team = Boolean(room.teamRound); // a team round (round-code.js): the ranks go with the ballot, nothing to copy
  const sends = team || Boolean(room.assigned); // an assigned round is sent to the organiser: nothing to copy either
  const copyBtn = problems.length || sends ? ''
    : `<button class="${copied || sent ? 'b quiet' : 'b primary'}" type="button" data-vact="copy" data-what="ranks" data-key="copy-ranks">${copyLabel(false, copied ? 'Copy ' + word + ' again' : 'Copy ' + word)}</button>`;
  // Top 10 #7: a blocked copy says "Not ready" in a caution box above the table, and "Back to Rank" (or Rate) is the
  // screen's one primary.
  const fix = problems.length
    ? `<div class="problems caution" role="status"><h3>${statusPillHtml('caution', 'Not ready', 'circle-alert')} Fix these before you ${sends ? 'send' : 'copy the ' + word}</h3><ul>${problems.map((p) => `<li>${esc(p)}</li>`).join('')}</ul><a class="b primary" href="#/rank/${encodeURIComponent(room.id)}">${icon('chevron-left')}Back to ${back}</a></div>` : '';
  return `<section class="review-stage ballot-preview" aria-labelledby="stage1">
    <div class="preview-head"><h2 id="stage1">${sent ? (ranked ? 'Ranks' : 'Ratings') : `1. ${ranked ? 'Ranks' : 'Ratings'} to submit`}</h2>
      ${team ? statusPillHtml(teamStatusTone(room), teamStatusText(room), teamStatusText(room) === 'Ballot sent' ? 'circle-check' : '', 'id="ranks-state"') : sent ? '' : copied ? statusPillHtml('ok', 'Copied', 'circle-check', 'id="ranks-state"') : statusPillHtml('caution', 'Not copied', 'circle', 'id="ranks-state"')}${copyBtn}</div>
    ${sent || room.assigned ? '' : `<p class="muted">${team ? esc(TEAM_RANKS_NOTE) : `On the tournament site, enter the ${word} first. They lock when you submit. You can still add comments after.`}</p>`}
    ${fix}${table}</section>`;
}

// The no-show rows after the others: the code, "No show" across the rank, rating and rubric cells (no rank), and a
// dash for over time (as on the print sheet). A table with none of those cells says "No show" in the over-time cell.
// The no-show-row class is a test hook. cols: how many of those cells the table has.
const noShowRows = (list, cols) => list.map((r) => `<tr class="no-show-row"><td class="code">${esc(r.code)}</td>${cols ? `<td class="muted" colspan="${cols}">${NO_SHOW}</td>` : ''}<td>${cols ? '–' : `<span class="muted">${NO_SHOW}</span>`}</td></tr>`).join('');
// A card's meta words: "Rank 2 · Rating 90", "No rank", or "No show".
const cardMeta = (c) => (c.noShow ? NO_SHOW : [c.ranked === false ? '' : c.rank ? 'Rank ' + c.rank : 'No rank', c.rating ? 'Rating ' + c.rating : ''].filter(Boolean).join(' · '));

// One comment card as HTML text. editing: the card shows its edit box. ai: { button, panel } for clean-up (E13), or
// nothing (AI off: no button and no empty space).
export function cardHtml(c, editing, ai, next) {
  const a = ai || { button: '', panel: '' };
  const body = editing
    ? `<label class="sr-only" for="edit-${c.id}">Comment for ${esc(c.code)}</label><textarea id="edit-${c.id}" class="card-edit" data-vfield="comment" data-id="${c.id}" rows="6">${esc(c.comment)}</textarea>`
    : `<div class="card-text"${a.button ? ` data-ai-text="${esc(c.id)}"` : ''}>${c.comment ? esc(c.comment) : '<span class="muted">No comment yet.</span>'}</div>`;
  return `<li class="card" data-card="${c.id}">
    <div class="card-head"><span class="code">${esc(c.code)}</span><span class="muted">${esc(cardMeta(c))}</span>
      ${a.button}<button class="b small quiet" type="button" data-vact="edit" data-id="${c.id}" data-key="edit-${c.id}" aria-expanded="${editing}">${editing ? 'Done' : icon('pencil') + 'Edit'}</button></div>
    ${c.name || c.piece ? `<p class="card-piece">${[c.name, c.piece].filter(Boolean).map(esc).join(' · ')}</p>` : ''}
    ${c.question ? `<p class="card-question"><span class="muted">Question:</span> ${esc(c.question)}</p>` : ''}
    ${c.topic ? `<p class="card-question card-topic"><span class="muted">Topic:</span> ${esc(c.topic)}</p>` : ''}
    ${c.runs ? `<p class="card-question card-runs"><span class="muted">Runs:</span> ${esc(c.runs)}</p>` : ''}
    ${body}${a.panel}
    ${c.critique.length ? `<ul class="critique" aria-label="Comment check for ${esc(c.code)}">${c.critique.map((k) => done(k.ok, k.label)).join('')}</ul>` : ''}
    ${c.comment.trim() && next !== null ? `<button class="${copyClass(c.id, c.copied, next === undefined ? c.id : next)}" type="button" data-vact="copy" data-what="${c.id}" data-key="copy-${c.id}">${copyLabel(c.copied, 'Copy comment')}</button>` : ''}
  </li>`;
}

// The first line of a comment for its compact row (the full text is in the detail sheet).
export function firstLine(text, max = 90) {
  const line = String(text || '').split('\n').map((l) => l.trim()).find(Boolean) || '';
  return line.length > max ? line.slice(0, max - 1).trimEnd() + '…' : line;
}

// A row's status cue: one word per state. Copied (green: done), Empty (caution: nothing to copy yet), or Not copied.
// optional: an empty comment is fine (a no-show), so there is no cue.
export function rowCueHtml(text, copied, optional, sends = false) {
  if (!String(text || '').trim()) return optional || sends ? '' : statusPillHtml('caution', 'Empty', 'circle');
  if (sends) return ''; // an assigned round: nothing is copied, and one line at the top says what is still open
  return copied ? statusPillHtml('ok', 'Copied', 'circle-check') : statusPillHtml('', 'Not copied');
}

// One compact comment row as HTML text: a button that opens the detail sheet (code, rank, first line, status cue), the
// AI edit buttons only when a key is connected (aiButton; '' otherwise: no button at all), and one Copy button. what:
// the card id or 'reason'. head: the code (or the reason's title) as HTML text. next: nextCopy (the one solid Copy).
// next null: the ballot is sent, not copied (an assigned round): no Copy button and no cue about copying.
function rowHtml(what, head, meta, text, copied, label, next, aiButton, none = 'No comment yet.', optional = false) {
  const line = firstLine(text);
  return `<li class="review-row" data-row="${esc(what)}">
    <button class="review-open" type="button" data-vact="open" data-id="${esc(what)}" data-key="open-${esc(what)}" aria-haspopup="dialog">${head}${meta ? `<span class="rr-meta muted">${esc(meta)}</span>` : ''}<span class="rr-line${line ? '' : ' muted'}">${esc(line || none)}</span>${rowCueHtml(text, copied, optional, next === null)}</button>
    ${aiButton || ''}${next === null ? '' : String(text || '').trim() ? `<button class="${copyClass(what, copied, next)} small" type="button" data-vact="copy" data-what="${esc(what)}" data-key="copy-${esc(what)}" aria-label="${esc((copied ? 'Copied: ' : 'Copy ') + label)}">${copyLabel(copied, 'Copy')}</button>` : '<span class="rr-none" aria-hidden="true"></span>'}
  </li>`;
}

// A no-show row: "No show" for its meta, "No comment." when empty, and no Empty cue (it never holds the room open).
export const cardRowHtml = (c, next, aiButton) => rowHtml(c.id, `<span class="code">${esc(c.code)}</span>`, cardMeta(c), c.comment, c.copied, 'comment for ' + c.code, next, aiButton, c.noShow ? 'No comment.' : undefined, Boolean(c.noShow));

// Is the reason for rank part of this ballot? Comments only: no, unless one was written before the rules changed (it
// still copies).
export const showsReason = (room, editing) => hasRanksStage(room) || Boolean(String(room.reasonForRank || '').trim()) || editing === 'reason';

// The reason for rank as a full card (in the detail sheet): its text or edit box, Edit, and Copy reason.
export function reasonCardHtml(room, editing, next) {
  const reason = String(room.reasonForRank || '');
  const title = roomReasonLabel(room); // the same word as the checklist (§4 repair)
  const readers = reasonReaders(room, 'edit-reason-readers');
  return `<div class="card reason-card"><div class="card-head"><span>${title}</span>
      <button class="b small quiet" type="button" data-vact="edit" data-id="reason" data-key="edit-reason" aria-expanded="${editing}">${editing ? 'Done' : icon('pencil') + 'Edit'}</button></div>
      ${editing ? `<label class="sr-only" for="edit-reason-box">${title}</label>${readers.html}<textarea id="edit-reason-box"${readers.attr} class="card-edit" data-vfield="reason" rows="4">${esc(reason)}</textarea>` : `<div class="card-text">${reason.trim() ? esc(reason) : `<span class="muted">No ${title.toLowerCase()} yet.</span>`}</div>`}
      ${reason.trim() && !room.assigned ? `<button class="${copyClass('reason', room.reasonCopiedAt, next)}" type="button" data-vact="copy" data-what="reason" data-key="copy-reason">${copyLabel(room.reasonCopiedAt, 'Copy reason')}</button>` : ''}</div>`;
}

// The order the comment rows use: rank order by default; a ballot with no ranks keeps speaking order.
export const rowOrder = (room, order) => (ranksShown(room.profile) ? (order === 'speaking' ? 'speaking' : 'rank') : 'speaking');

// Stage 2 as HTML text: one compact row per comment, then the reason for rank, and one hint line. A tap on a row
// opens the full comment in the detail sheet. view: { order, editing, ai (optional: (card) -> { button }, the AI edit
// buttons, built only with a connected key), event (optional: the room's event file, for the PCC run labels) }. The
// order choice, Copy all and Print are in the page's "⋯" menu.
export function commentsStageHtml(room, view) {
  const list = cards(room, rowOrder(room, view.order), view.event);
  const reason = String(room.reasonForRank || '');
  const title = roomReasonLabel(room);
  const next = room.assigned ? null : nextCopy(room, list);
  const reasonOn = showsReason(room, view.editing);
  const html = `<section class="review-stage" aria-labelledby="stage2"><h2 id="stage2" tabindex="-1">${hasRanksStage(room) && !room.assigned ? '2. ' : ''}Comments</h2>
    <ol class="review-rows">${list.map((c) => cardRowHtml(c, next, view.ai && !c.noShow ? (view.ai(c) || {}).button : '')).join('')}
    ${reasonOn ? rowHtml('reason', `<span class="rr-reason"><span>${title}</span></span>`, '', reason, Boolean(room.reasonCopiedAt), title.toLowerCase(), next, '', 'No ' + title.toLowerCase() + ' yet.') : ''}</ol>
    ${reasonOn ? `<p class="muted review-hint">${room.teamRound ? esc(TEAM_REASON_HINT(title)) : room.assigned ? 'The organizer gets this reason. ' + TEXT.studentsRead : `The ${title.toLowerCase()} goes to every student in the room.`}</p>` : ''}
  </section>`;
  // A team round has no copy step: no "Not copied" cue on its rows (a Copied cue still shows what was copied).
  return room.teamRound ? html.split(statusPillHtml('', 'Not copied')).join('') : html;
}

// The top of the screen: the status pill and one line of checks (what is still open, if anything).
export function checksLine(room) {
  // "Reason for rank written" not met reads "no reason for rank". A team round does not send the reason, so it is not
  // an open item there.
  const open = checklist(room).filter((c) => !c.ok && !(room.teamRound && / written$/.test(c.label))).map((c) => (/ written$/.test(c.label) ? 'no ' + c.label.replace(/ written$/, '').toLowerCase() : c.label));
  return open.length ? `${icon('circle')}<span>Still open: ${esc(open.join(' · '))}</span>` : `${icon('circle-check')}<span>All checks met.</span>`;
}
export function summaryHtml(room, sent = null) {
  const ok = !checklist(room).some((c) => !c.ok);
  // A team round (round-code.js) says whether its ballot was sent, not whether ranks were copied.
  if (room.teamRound) return `<div class="review-summary">${statusPillHtml(teamStatusTone(room), teamStatusText(room), teamStatusTone(room) === 'ok' ? 'circle-check' : '', 'id="review-status"')}
    <p class="review-checks${/All checks met/.test(checksLine(room)) ? ' is-ok' : ''}" id="review-checks">${checksLine(room)}</p></div>`;
  return `<div class="review-summary">${sent ? statusPillHtml(sent.tone, sent.label, sent.icon, 'id="review-status"') : room.state === 'done' ? statusPillHtml('ok', statusText(room), 'circle-check', 'id="review-status"') : statusPillHtml('live', statusText(room), '', 'id="review-status"')}
    ${sent && sent.id === 'sent' ? '' : `<p class="review-checks${ok ? ' is-ok' : ''}" id="review-checks">${checksLine(room)}</p>`}</div>
    ${hasRanksStage(room) ? '' : '<p class="muted review-note">Comments only. No ranks to submit.</p>'}`;
}

// The finish line after the copy (the ballot card's "Mark submitted", the same step as on My day). Pure.
//   'ready':  the ranks are copied (ranksCopiedAt, or state 'done'; a comments-only round once it is 'done'), the round
//             has a live card or was made today (a tap makes its card), and the card is not marked submitted yet.
//   'done':   the card is marked submitted.
//   'hidden': anything else (no card store, a cancelled card, a round from another day with no card, ranks not copied).
// card: the round's card (card-change.js findCard, or its cancelled card), or null. hasDay: the page keeps cards.
export function submitState(room, card, now, hasDay = true) {
  if (!hasDay || !room) return 'hidden';
  if (card && card.status === 'cancelled') return 'hidden';
  if (card && card.submittedAt) return 'done';
  if (!(room.ranksCopiedAt || room.state === 'done')) return 'hidden';
  return card || dayOf(room.createdAt) === dayOf(now) ? 'ready' : 'hidden';
}
// The finish line as HTML text. Never a primary button: the next copy step (nextCopy) or Save as PDF keeps the one
// solid fill. 'done' is a line focus can land on after the tap (tabindex -1), with no button.
export function submitLineHtml(state) {
  if (state === 'ready') return `<div class="review-submit-line"><p>Copied. Paste it into the tournament site and submit there.</p><button class="b" type="button" data-vact="submit" data-key="mark-submitted">Mark submitted</button></div>`;
  if (state === 'done') return `<div class="review-submit-line is-done"><p tabindex="-1" data-key="submitted-line">${icon('circle-check')}<span>Marked submitted.</span></p></div>`;
  return '';
}

// The page "⋯" menu items (core/menu.js): Copy all, Print, and the comment order. Pure: run is attached by the screen.
export function menuItems(room, order) {
  const items = room.assigned ? [{ label: 'Save as PDF', value: 'print', group: 'out' }] : [{ label: 'Copy all', value: 'copyall', group: 'out' }, { label: 'Print', value: 'print', group: 'out' }];
  if (ranksShown(room.profile)) items.push(rowOrder(room, order) === 'rank' ? { label: 'Show speaking order', value: 'order-speaking', group: 'order', hint: 'Now: rank order' } : { label: 'Show rank order', value: 'order-rank', group: 'order', hint: 'Now: speaking order' });
  return items;
}

// The last step on the screen: save the ballot as a PDF (the core/sheets.js print sheet: the codes and what the judge
// entered). It becomes the one primary button once every copy step is done (nextCopy says ''), so after the ranks and
// comments are copied the judge sees one clear next step. The rounds live only on this device; a PDF is a copy that
// lasts. next: nextCopy(room, cards as shown).
// An assigned round has no such step: "Save as PDF" is in the "⋯" menu.
export function saveStageHtml(room, next) {
  if (room.assigned) return '';
  const ready = next === '' && !(hasRanksStage(room) && ranksProblems(room).length) && !(room.teamRound && !room.teamRound.sent); // a team round's Send stays the one primary until sent
  // "All copied." only when something was copied (a room with nothing typed has nothing to copy).
  const copied = Boolean(room.ranksCopiedAt || room.reasonCopiedAt || (room.entries || []).some((e) => e && e.commentCopiedAt));
  return `<section class="review-stage review-save" aria-labelledby="stage-save"><h2 id="stage-save">${hasRanksStage(room) ? '3. ' : ''}Save a copy</h2>
    <p class="muted">${ready && copied ? 'All copied. ' : ''}Your ballot is saved only on this device. Save it as a PDF to keep a copy: in the print window, choose "Save as PDF".</p>
    <button class="b${ready ? ' primary' : ''}" type="button" data-vact="print" data-key="print-save">${icon('printer')}Save as PDF</button></section>`;
}

// core/sheets.js copyBlocksHtml is not used here: its blocks have one generic Copy button and a read-only box, while
// DESIGN.md §4.7 asks for cards with Edit, a "Copied" state and the critique list.
// Copy text to the clipboard. Returns true when it worked. A browser that refuses the clipboard API gets the older
// select-and-copy way; if that fails too, the caller tells the judge to press Ctrl+C.
export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch {}
  try {
    const t = document.createElement('textarea');
    t.value = text; t.setAttribute('readonly', ''); t.className = 'sr-only';
    document.body.append(t); t.select();
    const ok = document.execCommand('copy');
    t.remove();
    return ok;
  } catch { return false; }
}

// env: { el, ui, data, now, rooms(), saveRoom(room), go(screen, id) }.
// The page: Back, the title and the "⋯" menu; one line of checks; 1. the ranks with Copy ranks (the main button);
// 2. one compact row per comment; 3. Save as PDF. A tap on a row opens the full comment in the shared detail sheet
// (core/sheet.js): the text, the checks, Edit, Copy, and Previous / Next through the rows in the order shown. AI
// edit star sits on the row and the selection toolbar in the sheet, both only with a connected key (cleanup-view.js
// cleanupShown).
export function createReviewScreen(env) {
  let roomId = null;
  let view = { order: 'rank', editing: null };
  let stopSheetSelection = null, sheet = null, menu = null;
  const $ = (s) => env.el.querySelector(s);
  const sheetOpen = () => Boolean(sheet && sheet.isOpen());
  const inSheet = (s) => (sheetOpen() ? sheet.el.querySelector(s) : null);
  const room = () => findRoom(env.rooms(), roomId);
  const event = (r) => roomEvent(env.data.events, r);
  const save = (r) => { env.saveRoom(r); return r; };
  // The AI parts look for their panel and buttons in the open sheet, else in the page.
  const aiEnv = Object.create(env, { el: { get: () => (sheetOpen() ? sheet.el : env.el) } });
  // "Clean up my comments" (E13). Only with env.ai: a page with no AI part has no clean-up at all.
  const cleanup = env.ai ? createCleanup(aiEnv, { roomId: () => roomId, event: (r) => event(r), draw: (k) => drawEditor(k), changed: (k) => { view.editing = null; draw(k); } }) : null;
  const comparison = env.ai ? createRoomComparison(env, { roomId: () => roomId, event, draw: (key) => drawComparison(key), beforeRun: () => cleanup?.reset() }) : null;
  const order = () => rowOrder(room(), view.order);
  const viewNow = () => Object.assign({}, view, { order: order(), ai: cleanup ? (c) => ({ button: cleanup.button(c), panel: '' }) : null, event: event(room()) });
  // An element with that id first (an edit box), else the control with that data-key: in the open sheet, else the page.
  function focusOn(key) {
    if (!key) return;
    const sel = `[data-key="${CSS.escape(key)}"]`;
    const el = document.getElementById(key) || inSheet(sel) || $(sel);
    if (el) el.focus();
  }

  // The items the sheet walks through: the rows in the order shown, then the reason for rank.
  const sheetItems = (r) => cards(r, order(), event(r)).map((c) => c.id).concat(showsReason(r, view.editing) ? ['reason'] : []);
  function sheetTitle(id) {
    const r = room();
    if (!r) return '';
    if (id === 'reason') return roomReasonLabel(r);
    const c = cards(r, 'speaking', event(r)).find((x) => x.id === id);
    return c ? 'Comment · ' + c.code : 'Comment';
  }
  function renderSheet(el, id) {
    const r = room();
    if (!r) return;
    const list = cards(r, order(), event(r));
    const next = r.assigned ? null : nextCopy(r, list);
    if (id === 'reason') el.innerHTML = reasonCardHtml(r, view.editing === 'reason', next);
    else {
      const c = list.find((x) => x.id === id);
      // The AI star stays on the row; in the sheet, a text selection still offers the AI toolbar (with a key).
      el.innerHTML = c ? `<ol class="cards review-sheet-card">${cardHtml(c, view.editing === id, null, next)}</ol>` : '';
      // A selection in the comment text offers the AI toolbar (edit-selection.js reads data-ai-text), with a key only.
      const text = el.querySelector('.card-text');
      if (text && cleanup && cleanupShown(cleanup.path()) && !c.noShow) text.dataset.aiText = id; // clean-up skips no-shows
    }
    el.insertAdjacentHTML('beforeend', '<div class="review-sheet-ai" id="review-sheet-ai" data-ai-layer></div>');
    drawEditor();
  }
  function openRow(id) {
    const r = room();
    if (!r) return;
    const items = sheetItems(r);
    if (!items.includes(id)) return;
    if (view.editing && view.editing !== id) view.editing = null;
    if (cleanup) cleanup.reset();
    sheet = openSheet({
      items, index: items.indexOf(id),
      title: (it) => sheetTitle(it),
      render: (el, it) => renderSheet(el, it),
      onChange: () => { view.editing = null; if (cleanup) cleanup.reset(); drawEditor(); },
      opener: () => { const cur = sheet && sheet.item(); return $(`[data-key="open-${CSS.escape(cur || id)}"]`); },
      onClose: () => {
        if (stopSheetSelection) stopSheetSelection(); stopSheetSelection = null;
        if (cleanup) cleanup.reset();
        const was = view.editing, last = (sheet && sheet.item()) || id; view.editing = null; sheet = null;
        // The sheet already put focus on the row; a redraw replaces that row, so focus it again.
        if (was) draw('open-' + last);
      },
      escLayer: env.ui.escLayer, behind: 'header, main', className: 'review-sheet',
    });
    sheet.el.addEventListener('click', onClick);
    sheet.el.addEventListener('input', onInput);
    sheet.el.addEventListener('keydown', onKey);
    mountReviewKit(sheet.body, roomId); // performance check and length note on the edit boxes (they live in the sheet)
    if (cleanup && cleanupShown(cleanup.path())) stopSheetSelection = trackFeedbackSelection(sheet.el, (value) => cleanup.select(value));
  }

  function drawEditor(focusKey) {
    const layer = inSheet('#review-sheet-ai') || $('#review-ai-layer');
    if (!layer) return;
    layer.innerHTML = cleanup ? cleanup.panel() : '';
    focusOn(focusKey);
    if (cleanup) cleanup.position();
  }

  function drawComparison(focusKey) {
    const action = $('#review-compare-action'), panel = $('#review-room-comparison');
    if (action) action.innerHTML = comparison ? comparison.button() : '';
    if (panel) panel.innerHTML = comparison ? comparison.panel() : '';
    drawEditor();
    focusOn(focusKey);
  }

  // The finish line's state: read only (findCard never writes a card).
  const submitNow = (r) => (env.day ? submitState(r, findCard(env, r) || cancelledCard(env, r), env.now()) : 'hidden');
  // An assigned round (events/js/assigned.js) has its own finish line: Submit to organiser, then the receipt.
  const submitLine = (r) => (r.teamRound && env.roundCode ? env.roundCode.lineHtml(r) : (r.assigned && env.assigned ? assignedLineHtml(env.assigned.itemOfRoom(r), esc, env.assigned.mustCheck(r), r.assigned.listSeq, sentNow(r), routeHash('round', r.id) + '/rank') : submitLineHtml(submitNow(r))));
  const sentNow = (r) => (r.assigned && env.assigned ? sendState(r, env.assigned.itemOfRoom(r), env.assigned.listedRoom(r), env.assigned.noneLeft(r)) : null);
  // The ballot moved on (sent, refused, the list changed): every line that says where it is, and the focus stays.
  function drawSent() {
    const r = room();
    if (!r || !$('#review-submit')) return;
    const key = document.activeElement && env.el.contains(document.activeElement) ? document.activeElement.dataset.key : null;
    const sent = sentNow(r);
    for (const [id, html] of [['top', summaryHtml(r, sent)], ['ranks', ranksStageHtml(r, sent)], ['submit', submitLine(r)], ['save', saveStageHtml(r, nextCopy(r, cards(r, order(), event(r))))]]) $('#review-' + id).innerHTML = html;
    if (key && !env.el.contains(document.activeElement)) focusOn(key);
  }
  let stopAssigned = null, stopAi = null;
  // Mark submitted: the card is made on the tap for a round made today (roundCard). The redraw is guarded: an Undo
  // after the judge left this room saves the card back and draws nothing. Focus: the "Marked submitted." line, and
  // after Undo the button again.
  function submit() {
    const r = room();
    if (!r || submitNow(r) !== 'ready') { draw(); return; }
    const id = roomId;
    markSubmitted(env, roundCard(env, r, env.now()), (undone) => { if (roomId !== id) return false; draw(undone ? 'mark-submitted' : 'submitted-line'); return true; });
  }

  function draw(focusKey) {
    const r = room();
    if (!r) return;
    $('#review-top').innerHTML = summaryHtml(r, sentNow(r));
    $('#review-ranks').innerHTML = ranksStageHtml(r, sentNow(r));
    $('#review-submit').innerHTML = submitLine(r);
    $('#review-comments').innerHTML = (r.assigned ? `<p class="warn" data-asg-codes>${esc(CODES_NOTE)}</p>` : '') + commentsStageHtml(r, viewNow());
    $('#review-save').innerHTML = saveStageHtml(r, nextCopy(r, cards(r, order(), event(r))));
    if (comparison) { comparison.invalidate(); drawComparison(); }
    // setItems keeps the same item when it is still listed, else moves to the same place in the new list.
    if (sheetOpen()) sheet.setItems(sheetItems(r));
    focusOn(focusKey);
    drawEditor();
  }

  async function copy(what) {
    const r = room();
    let text = '';
    if (what === 'ranks') {
      if (ranksProblems(r).length) { draw(); return; } // the board changed since the screen was drawn
      text = ranksBlock(r).text;
    }
    else if (what === 'reason') text = String(r.reasonForRank || '').trim();
    else { const c = cards(r, 'speaking').find((x) => x.id === what); text = c ? c.comment : ''; }
    if (!text) return;
    if (!(await copyText(text))) { env.ui.toast('This browser blocked copying. Select the text and press Ctrl+C (⌘C on Mac).', { kind: 'error', key: 'copy' }); return; }
    save(markCopied(room(), what, env.now()));
    draw('copy-' + what);
    env.ui.announce(what === 'ranks' ? 'Ranks copied.' : 'Copied.');
  }

  async function copyAll() {
    const r = room();
    if (await copyText(copyAllText(r, event(r)))) env.ui.toast('All copied.', { key: 'copy' });
    else env.ui.toast('This browser blocked copying. Select the text and press Ctrl+C (⌘C on Mac).', { kind: 'error', key: 'copy' });
  }
  function print() {
    const r = room();
    showPrintSheet(printModel(r, event(r), limitOf(event(r))));
    window.print();
  }
  function menuChose(value) {
    if (value === 'copyall') return copyAll();
    if (value === 'print') return print();
    if (value === 'order-rank' || value === 'order-speaking') { view.order = value.slice(6); draw(); env.ui.announce(view.order === 'rank' ? 'Rank order.' : 'Speaking order.'); }
  }

  async function onClick(ev) {
    const b = ev.target.closest('[data-vact]');
    if (!b) { if (cleanup) cleanup.outside(ev); return; }
    const act = b.dataset.vact;
    if (act.startsWith('room-')) return comparison && comparison.click(act, b);
    if (act.startsWith('clean')) { comparison?.close(false); return cleanup && cleanup.click(act, b); }
    if (cleanup) cleanup.outside(ev);
    if (act === 'open') return openRow(b.dataset.id);
    if (act === 'copy') return copy(b.dataset.what);
    if (act === 'edit') {
      const id = b.dataset.id;
      view.editing = view.editing === id ? null : id;
      if (cleanup && view.editing) cleanup.closeFor(id);
      // Open: the focus goes into the edit box. Done: back to the Edit button (data-key edit-<id>).
      draw(view.editing === 'reason' ? 'edit-reason-box' : 'edit-' + id);
      return;
    }
    if (act === 'print') return print();
    if (act === 'submit') return submit();
    if (act === 'asg-submit' && env.assigned) { const r = room(); if (r && r.assigned) env.assigned.submitRoom(r); draw('asg-submit'); }
    if (act === 'rc-send' && env.roundCode) { const r = room(), id = roomId; if (r && r.teamRound) env.roundCode.sendClick(r, (k) => { if (roomId === id && $('#review-submit') && room()) draw(k || 'rc-send'); }); }
  }

  // Editing a comment or the reason (in the sheet): saved on every keystroke; a changed text must be copied again
  // (ballot.js). The sheet's check list and Copy button and the page's row change in place; the edit box keeps focus.
  function onInput(ev) {
    if (cleanup && cleanup.input(ev)) return;
    const f = ev.target.dataset.vfield;
    const r = room();
    if (!f || !r) return;
    if (cleanup && f === 'comment') cleanup.closeFor(ev.target.dataset.id);
    save(f === 'reason' ? setReasonReview(r, ev.target.value, env.now()) : setComment(r, ev.target.dataset.id, ev.target.value, env.now()));
    comparison?.invalidate();
    const now = room();
    const list = cards(now, order(), event(now));
    $('#review-top').innerHTML = summaryHtml(now, sentNow(now));
    if (now.assigned) $('#review-ranks').innerHTML = ranksStageHtml(now, sentNow(now));
    $('#review-submit').innerHTML = submitLine(now);
    $('#review-comments').innerHTML = (now.assigned ? `<p class="warn" data-asg-codes>${esc(CODES_NOTE)}</p>` : '') + commentsStageHtml(now, viewNow());
    $('#review-save').innerHTML = saveStageHtml(now, nextCopy(now, list));
    const id = f === 'reason' ? 'reason' : ev.target.dataset.id;
    const old = f === 'reason' ? ev.target.closest('.reason-card') : ev.target.closest('[data-card]');
    if (!old) return;
    const fresh = document.createElement('template');
    // No ai part for a card in edit mode: clean-up is closed while the judge edits (cleanup-view.js view()).
    const next = now.assigned ? null : nextCopy(now, list);
    fresh.innerHTML = f === 'reason' ? reasonCardHtml(now, true, next) : cardHtml(list.find((c) => c.id === id), true, null, next);
    const src = fresh.content.firstElementChild;
    for (const sel of ['.critique', '[data-vact="copy"]']) {
      const a = old.querySelector(sel), b = src.querySelector(sel);
      if (a && b) a.replaceWith(b); else if (a) a.remove(); else if (b) old.append(b);
    }
  }

  // The server's answer changed what is allowed (page-ai.js): the AI parts come or go. An open edit box is left alone.
  function aiChanged() {
    if (!room()) return;
    const active = document.activeElement, key = active && active.closest && active.closest('#review-comments, #review-compare-action, [data-ai-layer]') ? active.dataset.key : null;
    if (cleanup) cleanup.reset();
    if (comparison) comparison.reset();
    $('#review-comments').innerHTML = (room().assigned ? `<p class="warn" data-asg-codes>${esc(CODES_NOTE)}</p>` : '') + commentsStageHtml(room(), viewNow());
    drawComparison(key);
    if (!sheetOpen()) return;
    const on = Boolean(cleanup && cleanupShown(cleanup.path()));
    if (stopSheetSelection) stopSheetSelection(); stopSheetSelection = null;
    if (on) stopSheetSelection = trackFeedbackSelection(sheet.el, (value) => cleanup.select(value));
    if (!view.editing) sheet.setItems(sheetItems(room()));
  }

  const afterPrint = () => removePrintSheet();
  const onKey = (ev) => { if (comparison) comparison.key(ev); if (!ev.defaultPrevented && cleanup) cleanup.key(ev); };
  const onPosition = () => { if (cleanup) cleanup.position(); };

  return {
    scope: 'review',
    show(id) {
      const r = findRoom(env.rooms(), id);
      if (!r) { env.ui.toast("This round isn't on this device.", { key: 'noroom' }); env.go('rooms'); return; }
      roomId = id; view = { order: 'rank', editing: null };
      if (cleanup) cleanup.reset();
      if (comparison) comparison.reset();
      const ev = event(r);
      const back = hasRanksStage(r) ? `<a class="b quiet back" href="#/rank/${encodeURIComponent(id)}">${icon('chevron-left')}${rankStageLabel(r.profile)}</a>` : `<a class="b quiet back" href="#/room/${encodeURIComponent(id)}">${icon('chevron-left')}Room</a>`;
      env.el.innerHTML = `<div class="screen-head">${back}
          <h1 id="screen-title" tabindex="-1">Review · ${esc([ev ? ev.short : 'Custom', roundLine(r, false)].filter(Boolean).join(' · '))}</h1><span id="review-compare-action"></span>${iconButton('ellipsis', 'More review actions', 'b quiet review-more', 'id="review-more" data-key="review-more"')}</div>
        <div id="review-room-comparison"></div><div id="review-top"></div><div id="review-ranks"></div>${r.assigned ? '' : '<div id="review-submit"></div>'}<div id="review-comments"></div>${r.assigned ? '<div id="review-submit" class="ballot-foot asg-foot"></div>' : ''}<div id="review-save"></div><div id="review-ai-layer" data-ai-layer></div>`;
      env.el.addEventListener('click', onClick);
      env.el.addEventListener('input', onInput);
      env.el.addEventListener('keydown', onKey);
      env.el.addEventListener('toggle', onPosition, true);
      window.addEventListener('resize', onPosition);
      window.addEventListener('scroll', onPosition, true);
      window.addEventListener('afterprint', afterPrint);
      const trigger = $('#review-more');
      if (trigger && typeof trigger.setAttribute === 'function') menu = createMenu(trigger, { items: () => menuItems(room(), view.order), onSelect: menuChose, escLayer: env.ui.escLayer, align: 'end', label: 'More review actions' });
      if (env.assigned && r.assigned) stopAssigned = env.assigned.onChange(drawSent);
      if (env.ai && env.ai.onChange) stopAi = env.ai.onChange(aiChanged);
      draw();
      $('#screen-title').focus();
    },
    hide() {
      if (stopAi) stopAi(); stopAi = null;
      if (stopAssigned) stopAssigned(); stopAssigned = null;
      if (env.assigned) env.ui.dismissToast('assigned-missing'); // what is missing is put right on another screen, and says it there: the line must not cover its buttons
      if (sheetOpen()) sheet.close(false);
      sheet = null;
      if (menu) menu.destroy(); menu = null;
      env.el.removeEventListener('click', onClick);
      env.el.removeEventListener('input', onInput);
      env.el.removeEventListener('keydown', onKey);
      env.el.removeEventListener('toggle', onPosition, true);
      window.removeEventListener('resize', onPosition);
      window.removeEventListener('scroll', onPosition, true);
      window.removeEventListener('afterprint', afterPrint);
      if (stopSheetSelection) stopSheetSelection(); stopSheetSelection = null;
      removePrintSheet();
      if (cleanup) cleanup.reset();
      if (comparison) comparison.reset();
      roomId = null;
    },
  };
}
