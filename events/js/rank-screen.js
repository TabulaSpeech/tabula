// Speech Events step E7: the Rank screen (ARCHITECTURE.md §5 screen 5; DESIGN.md §4.5 rank board, §4.6 ratings;
// primitives N8, N3, N9). The rules all come from events/js/rank.js through board.js; this file draws them.
// Three ways to move, for access (DESIGN.md §4.5): drag the handle, "Tap in order", or the Up and Down buttons
// (Alt+Up and Alt+Down on a focused row). A refused move changes nothing and says why.
// The builders at the top are pure (Node tests call them); createRankScreen does the DOM.
import { escapeHtml as esc } from '../../core/sheets.js';
import { openSheet } from '../../core/sheet.js';
import { statusPillHtml } from './status-pill.js';
import { icon, iconButton } from './icons.js';
import { problemsListHtml, readyHtml, rateRowPill, ballotFootHtml } from './ballot-status.js';
import { ballotNavClick, createRubricFolds } from './ballot-nav.js';
import {
  orderOf, moveTo, moveUp, moveDown, tapRank, nextRank, overtimeRow, ratingScale, ratingsWanted, ratingError, rankRatingConflicts,
  ratingFix, ratingTies, RANK_RATING_ROW, graceLineText,
} from './rank.js';
import { boardCtx, ranksOf, ratingsOf, withRanks, withRating, openBoard, fillRest, restoreRanks, orderSet, withOrderSet, ORDER_LINE } from './board.js';
import { attachDrag } from './rank-drag.js';
import { entryOf, selectEntry, findRoom, roomEvent, present } from './room.js';
import { roundLine } from './rooms.js';
import { limitOf, clockText, graceOf } from './timer.js';
import { rowTrackHtml } from './time-track.js';
import { totalUsedAt } from './prep.js';
import { reasonReaders, setReason, ballotComment, firstSentence } from './comments.js';
import { pieceLine } from './piece.js';
import { layerOf, layerProblems, notRankedText, cutLineText, ranksShown } from './profile-layer.js';
import { ratingHtml, rubricHtml, scoreClick, scoreInput, scoreKey, isScoreBox, freeSteps } from './score-view.js';
import { patchHtml, createPressGate } from './score-patch.js';
import { overtimeNote } from './round-frame.js';
import { rankHelpHtml } from './help/help.js';
import { mountReasonKit } from '../comment-kit/kit-view.js';
import { undoInRound } from './round-undo.js';

// What a row shows of the judge's words: the piece (F1: "“Title” by Author") and the comment's first sentence
// (comments.js firstSentence). A tap on the comment line opens the whole comment in a sheet.
function rowWordsHtml(e) {
  const piece = pieceLine(e);
  const first = firstSentence(ballotComment(e));
  return (piece ? `<span class="board-piece">${esc(piece)}</span>` : '')
    + (first ? `<button class="board-comment" type="button" data-ract="note" data-id="${esc(e.id)}" data-key="note-${esc(e.id)}">${icon('message-square')}<span class="sr-only">Read the comment for ${esc(e.code)}: </span><span class="bc-text">${esc(first)}</span>${icon('chevron-right')}</button>` : '');
}

// The board as HTML text. view: { tapMode, limit, now, openRub (the rubric block that is open, §5.4) }.
// Design build (review top 10 #3, D3-A; Room and timer session): each row with time shows the mini time track
// (time-track.js rowTrackHtml, the same one the roster uses). view.event: the event file (prep and runs pieces).
// Step S4 (profile layer): under ranks 'topN' the board still orders everyone and a labelled line falls under rank N
// (the rows past it say "Not in top N" to a screen reader); a profile rubric adds its grid to each row; under a panel
// an over-grace row says to agree with the panel first.
export function boardHtml(room, view) {
  const ctx = boardCtx(room);
  const ranks = ranksOf(room), ratings = ratingsOf(room);
  const scale = ratingScale(room.profile);
  const order = orderOf(ranks, ctx);
  const conflicts = rankRatingConflicts(ranks, ratings, ctx);
  const tied = new Set(ratingTies(ratings, ctx).flatMap((t) => t.ids));
  const next = view.tapMode ? nextRank(ranks, ctx) : null;
  const n = order.length;
  const layer = layerOf(room.profile);
  const panel = overtimeNote(room);
  const cut = layer.ranks === 'topN' ? layer.topN : null;
  const cutLine = cutLineText(room.profile, n);
  const graceLine = graceLineText(ctx, ranks);
  const rows = order.map((id, i) => {
    const e = entryOf(room, id);
    const ot = overtimeRow(id, ctx);
    const rank = ranks[id];
    const conflict = conflicts.find((c) => c.id === id);
    const fix = conflict ? ratingFix(id, ranks, ratings, ctx) : null;
    const err = ratingError(ratings[id], scale) || (tied.has(id) ? 'Another speaker has this rating.' : '');
    const used = totalUsedAt(e.timing, view.now, view.limit); // on a prep event (E11), prep and speech
    const main = view.tapMode
      ? `<button class="tap-pick" type="button" data-ract="tap" data-id="${id}" data-key="tap-${id}">${rank ? 'Rank ' + esc(rank) + ' · tap to clear' : next ? 'Tap to rank ' + next : ''}</button>`
      : `${iconButton('chevron-up', 'Move ' + e.code + ' up', 'b small quiet move', `data-ract="up" data-id="${id}" data-key="up-${id}"${i === 0 ? ' disabled' : ''}`)}
         ${iconButton('chevron-down', 'Move ' + e.code + ' down', 'b small quiet move', `data-ract="down" data-id="${id}" data-key="down-${id}"${i === n - 1 ? ' disabled' : ''}`)}
         <span class="drag" data-drag="${id}" aria-hidden="true" title="Drag to move">${icon('grip-vertical', 20)}</span>`;
    const below = cut && i >= cut;
    return `<li class="board-row${below ? ' below-cut' : ''}" data-row="${id}" tabindex="-1" aria-label="${esc(e.code)}, ${below ? esc(notRankedText(room.profile)) + ', place ' + esc(rank || i + 1) : 'rank ' + esc(rank || 'none')}">
      <span class="board-rank" aria-hidden="true">${esc(rank || '–')}</span>
      <span class="board-main"><span class="code">${esc(e.code)}</span>${e.name ? `<span class="row-name">${esc(e.name)}</span>` : ''}
        <span class="board-meta">${used ? clockText(used) : 'No time'}${ot.pill ? ' ' + statusPillHtml('err', ot.pill) : ''}</span>
        ${used ? rowTrackHtml(e, view.event, view.limit, graceOf(room), view.now) : ''}
        ${layer.rubric.length ? rateRowPill(e, null, null, layer.rubric) : ''}
        ${rowWordsHtml(e)}
        ${ot.note ? `<span class="board-note">${esc(ot.note)}</span>` : ''}${ot.pill && panel ? `<span class="board-note">${esc(panel)}</span>` : ''}
        ${conflict ? `<span class="board-note">${esc(RANK_RATING_ROW)}${fix != null ? ` <button class="b small" type="button" data-ract="fix" data-id="${id}" data-value="${esc(fix)}">Fix: ${esc(fix)}</button>` : ''}</span>` : ''}</span>
      <span class="board-moves">${main}</span>
      ${scale.kind !== 'none' ? `<span class="board-rate">${ratingHtml(e, ratings[id], scale, err)}</span>` : ''}
      ${rubricHtml(e, layer.rubric, view.openRub === id)}
      ${i === 0 && graceLine ? `<span class="board-line grace-line">${icon('info')}${esc(graceLine)}</span>` : ''}${cut && i === cut - 1 && cutLine ? `<span class="board-line cut-line">${esc(cutLine)}</span>` : ''}
    </li>`;
  }).join('');
  return `<ol class="board${view.tapMode ? ' tapping' : ''}" id="board" aria-label="Ranks, best first">${rows}</ol>`;
}

// The line above the board when the judge may give ratings (an assigned round): the range, and all or none.
export const optionalLine = (scale) => (scale.optional ? `<p class="muted board-help">Points from ${esc(scale.min)} to ${esc(scale.max)} are optional. Give them to every speaker, or to none.</p>` : '');

// The checklist under the board ("Before you review"), from rank.js checkBoard (with the rubric scores, step S4:
// profile-layer.js layerProblems). A board still in speaking order is not ready (board.js orderSet): its first item is
// "Still in speaking order." with "Keep this order", so the judge says the order is theirs. Not while tapping.
// view: { tapMode }.
export function problemsHtml(room, view = {}) {
  const list = layerProblems(room);
  const unset = ranksShown(room.profile) && !orderSet(room) && !view.tapMode;
  if (unset) return problemsListHtml(room, list, `${esc(ORDER_LINE)} <button class="b small quiet" type="button" id="keep-order">Keep this order</button>`);
  return list.length ? problemsListHtml(room, list)
    : readyHtml('Every speaker has a rank' + (ratingsWanted(ratingsOf(room), present(room).map((e) => e.id), ratingScale(room.profile)) ? ' and a rating.' : '.'));
}

// "3 speakers have no time yet." under the board: the same test as a row's "No time" (totalUsedAt is 0). A quiet
// line, not a problem: it does not block the copy. view: { now, limit }; '' with no view or when every speaker has time.
export function noTimeHtml(room, view) {
  if (!view) return '';
  const n = present(room).filter((e) => !totalUsedAt(e.timing, view.now, view.limit)).length;
  if (!n) return '';
  return `<p class="muted">${icon('circle-alert', 14)}${n === 1 ? '1 speaker has' : n + ' speakers have'} no time yet. Set the time in the room.</p>`;
}

// env: { el, ui, data, now, rooms(), saveRoom(room), go(screen, id) }.
export function createRankScreen(env) {
  let roomId = null;
  let tapMode = false;
  const folds = createRubricFolds(env.el); // the open rubric block (§5.4)
  let detachDrag = null;
  let press = null; // score-patch.js: the notes wait while the judge presses
  let detail = null; // the open row detail sheet (core/sheet.js), or null
  const $ = (s) => env.el.querySelector(s);
  const room = () => findRoom(env.rooms(), roomId);
  const event = (r) => roomEvent(env.data.events, r);
  const save = (r) => { env.saveRoom(r); return r; };

  const board = (r) => boardHtml(r, { tapMode, limit: limitOf(event(r)), event: event(r), now: env.now(), openRub: folds.open() });
  // A score box was left: the errors, the pills, "Before you review" and the footer follow. The boxes and buttons stay
  // (score-patch.js), so the press or the Tab that left the box reaches its control.
  function notes() {
    const r = room();
    if (!r) return;
    patchHtml($('#board-box'), board(r));
    patchHtml($('#problems'), problemsHtml(r, { tapMode }));
    patchHtml($('#ballot-foot'), ballotFootHtml(r, 'rank'));
  }

  function draw(focusKey) {
    const r = room();
    if (!r) return;
    $('#board-box').innerHTML = board(r);
    $('#no-time').innerHTML = noTimeHtml(r, { now: env.now(), limit: limitOf(event(r)) });
    $('#problems').innerHTML = problemsHtml(r, { tapMode });
    $('#ballot-foot').innerHTML = ballotFootHtml(r, 'rank'); // the sticky footer (top 10 #6) follows every change
    $('#tap-toggle').textContent = tapMode ? 'Done tapping' : 'Tap in order';
    $('#tap-toggle').setAttribute('aria-pressed', String(tapMode));
    $('#tap-help').hidden = !tapMode;
    if (focusKey) { const el = $(`[data-key="${CSS.escape(focusKey)}"]`); if (el && !el.disabled) el.focus(); else { const row = $(`[data-row="${CSS.escape(focusKey.replace(/^[a-z]+-/, ''))}"]`); if (row) row.focus(); } }
  }

  // Apply a board move from rank.js: save it, or say why it was refused (DESIGN.md §4.5: nothing moves silently).
  function apply(res, id, focusKey) {
    const r = room();
    if (res.refused) {
      env.ui.toast(res.message, { kind: 'error', key: 'rank' });
      draw(focusKey);
      return false;
    }
    const next = withRanks(r, res.ranks, env.now());
    save(tapMode ? next : withOrderSet(next)); // a move sets the order; in "Tap in order" the end of tapping decides
    draw(focusKey);
    const e = entryOf(room(), id);
    if (e) env.ui.announce(e.code + (e.rank ? ' is rank ' + e.rank + '.' : ' has no rank.'));
    return true;
  }

  function move(id, kind) {
    const r = room();
    const ctx = boardCtx(r);
    const res = kind === 'up' ? moveUp(ranksOf(r), id, ctx) : moveDown(ranksOf(r), id, ctx);
    if (res.moved || res.refused === 'over-grace-first' || res.refused === 'not-full') apply(res, id, kind + '-' + id);
  }

  function setRating(id, value) {
    save(withRating(room(), id, value, env.now()));
  }

  function onClick(ev) {
    // "Go to" and Fix act on what they said when the judge pressed them, so they are read before the notes follow.
    if (ev.target.closest('#problems [data-jump]') && ballotNavClick(env.el, ev, env.ui.announce)) return press.flush();
    const fix = ev.target.closest('[data-ract="fix"]'), fixTo = fix && fix.dataset.value;
    press.flush(); // the footer and the rows are up to date before this click reads them
    if (ev.target.closest('#tap-toggle')) return tapMode ? endTap() : startTap();
    if (ev.target.closest('#restart')) return restart();
    if (ev.target.closest('#keep-order')) return keepOrder();
    if (ballotNavClick(env.el, ev, env.ui.announce)) return; // a "Before you review" item, or the footer while work is open
    const sc = scoreClick(ev.target, room(), env.now()); // a rating word, a rating − or +, or a rubric stepper
    if (sc) { save(sc.room); draw(sc.focusKey); return; }
    const b = ev.target.closest('[data-ract]');
    if (!b || b.dataset.ract === 'num') return;
    const id = b.dataset.id;
    const r = room();
    const act = b.dataset.ract;
    if (act === 'up' || act === 'down') return move(id, act);
    if (act === 'note') return showComment(id);
    if (act === 'tap') {
      const ranks = ranksOf(r);
      const ctx = boardCtx(r);
      const res = ranks[id] ? tapRank(ranks, id, '', ctx) : tapRank(ranks, id, nextRank(ranks, ctx), ctx);
      apply(res, id, 'tap-' + id);
      if (!nextRank(ranksOf(room()), boardCtx(room()))) { tapMode = false; save(tapped(room())); draw(); env.ui.announce('Every speaker has a rank.'); $('#tap-toggle').focus(); }
      return;
    }
    if (act === 'fix' && b.isConnected && b.dataset.value === fixTo) { // else the value the judge just typed solved or changed it
      setRating(id, b.dataset.value);
      draw();
      env.ui.announce('Rating for ' + entryOf(room(), id).code + ' set to ' + b.dataset.value + '.');
    }
  }

  // The row detail (rate one speaker at a time, 2026-11-30): the whole comment of one row in the shared detail sheet (core/sheet.js;
  // the row shows its first sentence), with Edit comment (the room is where the judge edits it), Move up, Move down,
  // and the sheet's own Previous, Next and Close, in board order.
  const rowFocus = (id) => $(`[data-ract="note"][data-id="${CSS.escape(id)}"]`) || $(`[data-row="${CSS.escape(id)}"]`);
  function showComment(id) {
    const r = room();
    const order = orderOf(ranksOf(r), boardCtx(r));
    if (!entryOf(r, id) || !order.includes(id)) return;
    detail = openSheet({
      items: order, index: order.indexOf(id), className: 'row-sheet',
      title: (eid) => { const e = entryOf(room(), eid); return e ? e.code + (e.name ? ' · ' + e.name : '') + ' · ' + (e.rank ? 'Rank ' + e.rank : 'No rank') : ''; },
      render: (el, eid) => renderDetail(el, eid),
      opener: () => (detail ? rowFocus(detail.item()) : null) || rowFocus(id),
      anchor: () => (detail ? rowFocus(detail.item()) : null),
      escLayer: env.ui.escLayer, behind: 'header, main',
      onClose: () => { const back = detail && rowFocus(detail.item()); if (back) back.scrollIntoView({ block: 'nearest' }); detail = null; },
    });
  }
  function renderDetail(el, eid) {
    const r = room();
    const e = entryOf(r, eid);
    if (!e) return;
    const order = orderOf(ranksOf(r), boardCtx(r));
    const at = order.indexOf(eid);
    const piece = pieceLine(e);
    if (piece) { const p = document.createElement('p'); p.className = 'board-piece'; p.textContent = piece; el.append(p); }
    const text = ballotComment(e).trim();
    for (const line of text ? text.split(/\n+/) : ['No comment yet.']) { const p = document.createElement('p'); p.textContent = line; if (!text) p.className = 'muted'; el.append(p); }
    const acts = document.createElement('div');
    acts.className = 'row-sheet-acts';
    acts.innerHTML = `<a class="b" href="#/room/${encodeURIComponent(roomId)}">${icon('pencil')}Edit comment</a>`
      + (tapMode ? '' : `<button class="b" type="button" data-dmove="up"${at <= 0 ? ' disabled' : ''}>${icon('chevron-up')}Move up</button>`
      + `<button class="b" type="button" data-dmove="down"${at >= order.length - 1 ? ' disabled' : ''}>${icon('chevron-down')}Move down</button>`);
    // The room opens at the speaker used last (room.current), so the press makes this one the current speaker first. A press
    // with the middle button opens a new tab and is no click. A speaker who left the round meanwhile has no place there.
    const pick = (ev) => {
      if (!ev.target.closest('a') || (ev.type === 'auxclick' && ev.button !== 1)) return;
      const now = room();
      if (!now || !entryOf(now, eid)) { ev.preventDefault(); if (detail) detail.close(); draw(); }
      else if (now.current !== eid) { save(selectEntry(now, eid, env.now())); if ((room() || {}).current !== eid) ev.preventDefault(); } // not saved: never open another speaker
    };
    acts.addEventListener('auxclick', pick);
    acts.addEventListener('click', (ev) => {
      pick(ev);
      const b = ev.target.closest('[data-dmove]');
      if (!b || !detail) return;
      const kind = b.dataset.dmove;
      move(eid, kind);
      const nr = room();
      detail.setItems(orderOf(ranksOf(nr), boardCtx(nr)));
      const again = detail.el.querySelector(`[data-dmove="${kind}"]:not(:disabled)`) || detail.el.querySelector('[data-dmove]:not(:disabled)');
      if (again) again.focus({ preventScroll: true });
    });
    el.append(acts);
  }

  // Typing a rating: saved on every change; the error shows when the box is left (not while the judge types).
  function onInput(ev) { const next = scoreInput(ev.target, room(), env.now()); if (next) { save(next); freeSteps(ev.target); } }
  function onChange(ev) { if (isScoreBox(ev.target)) press.run(notes); }

  // Alt+Up and Alt+Down move the row that has focus (the row or any control in it).
  function onKey(ev) {
    const sk = scoreKey(ev, room(), env.now()); // arrows and digits on a row of number buttons (score-view.js)
    if (sk) { ev.preventDefault(); if (sk.room !== room()) save(sk.room); draw(sk.focusKey); return; }
    if (!ev.altKey || ev.ctrlKey || ev.metaKey || (ev.key !== 'ArrowUp' && ev.key !== 'ArrowDown')) return;
    const row = ev.target.closest('[data-row]');
    if (!row || tapMode) return;
    ev.preventDefault();
    move(row.dataset.row, ev.key === 'ArrowUp' ? 'up' : 'down');
  }

  // Drag by the handle (rank-drag.js reports the new place; rank.js moveTo may refuse it).
  function onDrop(id, place) {
    const r = room();
    const res = moveTo(ranksOf(r), id, place, boardCtx(r));
    if (res.moved || res.refused) apply(res, id, 'up-' + id);
  }

  // "Tap in order" starts from an empty board, so the first tap is rank 1 (with Undo). Leaving it early gives the
  // speakers still without a rank the free ranks in speaking order (board.js fillRest).
  // idle: a start and an end with no tap changed nothing the judge did, so a second start keeps the ranks from before the first.
  let idle = null;
  const mark = (r) => JSON.stringify([r.id, orderSet(r), ranksOf(r)]);
  function startTap() {
    const now = room();
    const before = idle && idle.mark === mark(now) ? idle.before : now;
    idle = { before, mark: '' };
    tapMode = true;
    save(withRanks(now, {}, env.now()));
    draw();
    env.ui.toast('Tap the speakers from best to last.', { action: { label: 'Undo', name: 'Undo: tap in order', run: () => undoRanks(before, () => { tapMode = false; }) } });
  }
  // The end of "Tap in order" decides the flag once: set when at least one speaker has a rank from a tap (taken
  // before fillRest), not set with no tap (or every tap cleared).
  const tapped = (r) => Object.assign({}, r, { orderSet: Object.values(ranksOf(r)).some((v) => v !== ''), updatedAt: env.now() });
  function endTap() {
    const r = tapped(room());
    const ranks = ranksOf(r), none = !r.orderSet;
    const ctx = boardCtx(r);
    tapMode = false;
    if (nextRank(ranks, ctx)) { save(withRanks(r, fillRest(ranks, ctx), env.now())); env.ui.announce('Speakers you did not tap follow in speaking order.'); }
    else save(r);
    idle = none && idle ? { before: idle.before, mark: mark(room()) } : null;
    draw();
  }

  // "Keep this order": the judge says the speaking order is their order. No Undo: a move or Start again clears it.
  function keepOrder() {
    save(withOrderSet(room(), env.now()));
    draw();
    env.ui.announce('Order kept.');
    $('#tap-toggle').focus();
  }

  // Undo of the two: the ranks go back in the round they came from, on any screen. here(): only when Rank still shows it.
  const undoRanks = (before, here) => {
    if (here && roomId === before.id) here();
    undoInRound(env, before.id, (cur) => restoreRanks(cur, before, env.now()), draw, () => roomId);
  };

  async function restart() {
    const at = roomId;
    const ok = await env.ui.ask({ title: 'Start the ranks again?', body: 'Every speaker goes back to speaking order, 1 to ' + boardCtx(room()).ids.length + '. Ratings stay.', buttons: [{ label: 'Cancel', value: false }, { label: 'Start again', value: true, kind: 'danger' }], cancelValue: false });
    if (!ok || roomId !== at) return; // or the judge left this round while the question was open
    const before = room();
    const cleared = withRanks(before, {}, env.now());
    save(openBoard(cleared, env.now()).room);
    draw();
    if (!orderSet(before) && JSON.stringify(ranksOf(before)) === JSON.stringify(ranksOf(room()))) return; // nothing to bring back: an Undo that waits stays
    env.ui.toast('Ranks back in speaking order.', { action: { label: 'Undo', name: 'Undo: start the ranks again', run: () => undoRanks(before) } });
  }

  return {
    scope: 'rank',
    show(id) {
      const r0 = findRoom(env.rooms(), id);
      if (!r0) { env.ui.toast("This round isn't on this device.", { key: 'noroom' }); env.go('rooms'); return; }
      roomId = id; tapMode = false;
      const opened = openBoard(r0, env.now());
      if (opened.room !== r0) save(opened.room);
      const r = room();
      const ev = event(r);
      const readers = reasonReaders(r, 'reason-readers');
      env.el.innerHTML = `<div class="screen-head"><a class="b quiet back" href="#/room/${encodeURIComponent(id)}">${icon('chevron-left')}Room</a>
          <h1 id="screen-title" tabindex="-1">Rank · ${esc([ev ? ev.short : 'Custom', roundLine(r, false)].filter(Boolean).join(' · '))}</h1></div>
        <p class="bias">${esc(r.profile.biasNote || 'Judge the performance, not the person.')}</p>
        ${rankHelpHtml(r)}
        <div class="board-tools"><button class="b" type="button" id="tap-toggle" aria-pressed="false">Tap in order</button>
          <button class="b quiet" type="button" id="restart">Start again</button></div>
        <p class="muted" id="tap-help" hidden>Tap best to last. Tap again to undo.</p>
        <p class="muted board-help">Best first.<span class="alt-hint"> Alt+Up and Alt+Down move a row.</span>${layerOf(r.profile).ranks === 'topN' ? ' Only the top ' + layerOf(r.profile).topN + ' are ranked on the ballot.' : ''}</p>
        ${optionalLine(ratingScale(r.profile))}
        <div id="board-box"></div>
        <div id="no-time"></div>
        <div id="problems"></div>
        <label class="field" for="rank-reason"><span>Reason for rank</span></label>
        ${readers.html}
        <textarea id="rank-reason" rows="3"${readers.attr}>${esc(r.reasonForRank || '')}</textarea>
        <div class="ballot-foot" id="ballot-foot"></div>`;
      press = createPressGate(document);
      env.el.addEventListener('click', onClick);
      env.el.addEventListener('input', onInput);
      env.el.addEventListener('change', onChange);
      env.el.addEventListener('keydown', onKey);
      folds.start(r);
      detachDrag = attachDrag($('#board-box'), { enabled: () => !tapMode, onDrop });
      $('#rank-reason').addEventListener('input', (e) => save(setReason(room(), e.target.value, env.now())));
      mountReasonKit($('#rank-reason'), ev); // reason starters, length note
      draw();
      if (opened.started) env.ui.announce('The ranks start in speaking order.');
      $('#screen-title').focus();
    },
    hide() {
      for (const [t, f] of [['click', onClick], ['input', onInput], ['change', onChange], ['keydown', onKey]]) env.el.removeEventListener(t, f);
      if (press) press.stop();
      folds.stop();
      if (detail) detail.close(false);
      if (detachDrag) detachDrag();
      roomId = null;
    },
  };
}
