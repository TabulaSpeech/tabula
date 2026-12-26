// Speech Events step S4 (docs/events/EXPERIENCE.md §2.4): the Rate screen. A rules profile with ranks: 'off' turns
// the Rank stage into Rate: each entry gets a rating (the profile's scale) and/or rubric scores, with no order. The
// round-type router opens it for the 'rank' stage of such a round (room-workspace.js), so the address stays
// #/round/<id>/rank. The rules are in profile-layer.js and rank.js; this file draws them.
// Rate one speaker at a time (design study, 2026-11-30): the list shows one row button per speaker (code, time, and
// the rating in a value cell on the right); a tap opens that speaker's rating sheet (core/sheet.js), with Previous and
// Next through the room. The sheet holds the rating input (score-view.js rateCellsHtml) and the rubric grid.
// The builders at the top are pure (Node tests call them); createRateScreen does the DOM.
import { escapeHtml as esc } from '../../core/sheets.js';
import { openSheet } from '../../core/sheet.js';
import { focusKind } from '../../core/keys.js';
import { statusPillHtml } from './status-pill.js';
import { icon } from './icons.js';
import { problemsListHtml, readyHtml, ballotFootHtml, ratedOk, rubricProgress, rateRowOpen, problemTarget } from './ballot-status.js';
import { ratingScale, ratingError, ratingTies, overtimeRow } from './rank.js';
import { boardCtx, ratingsOf, withRating } from './board.js';
import { layerOf, layerProblems, roomReasonLabel } from './profile-layer.js';
import { rateCellsHtml, rateInputOf, digitValue, rubricGridHtml, scoreClick, scoreInput, scoreKey, isScoreBox, freeSteps } from './score-view.js';
import { patchHtml, createPressGate } from './score-patch.js';
import { rateKeymap, rateDigit, keyOf } from './keys.js';
import { singleKeysOn } from './settings.js';
import { entryOf, findRoom, present, roomEvent } from './room.js';
import { roundLine } from './rooms.js';
import { limitOf, clockText } from './timer.js';
import { totalUsedAt } from './prep.js';
import { reasonReaders, setReason } from './comments.js';
import { overtimeNote } from './round-frame.js';

export const TIE_ERROR = 'Another speaker has this rating.';
export const SAVED_MS = 2000; // how long "Saved" shows under the cells
const blank = (v) => v == null || String(v).trim() === '';

// The error under one speaker's rating: off the scale, or the same as another speaker's when the profile forbids ties.
export function rateErrorOf(room, id) {
  const scale = ratingScale(room.profile);
  const ratings = ratingsOf(room);
  if (ratingError(ratings[id], scale)) return ratingError(ratings[id], scale);
  return ratingTies(ratings, boardCtx(room)).some((t) => t.ids.includes(id)) ? TIE_ERROR : '';
}

// The value cell at the end of a row. A valid rating: solid ink with the value. No rating: "—" in a caution outline,
// named "Not rated" (no rating is an unfinished warning, so it is caution). A rating with an error keeps the outline.
export function rateValueHtml(value, scale, err) {
  if (blank(value)) return '<span class="rv open" role="img" aria-label="Not rated">—</span>';
  if (ratedOk(value, scale) && !err) return `<span class="rv on" role="img" aria-label="Rating ${esc(value)}">${esc(value)}</span>`;
  return `<span class="rv open" role="img" aria-label="Rating ${esc(value)}, ${esc(err)}">${esc(value)}</span>`;
}

// The rubric scores of a row as plain text: "Rubric 16 / 25 · 4 of 5" while open, "Rubric 21 / 25" when complete.
export function rubricRowText(e, rubric) {
  if (!rubric.length) return '';
  const p = rubricProgress(e, rubric);
  return 'Rubric ' + p.sum + (p.done ? '' : ' · ' + p.scored + ' of ' + p.parts);
}

// The time a speaker used, as the row and the sheet title show it ("9:42", or "No time").
const timeOf = (e, view) => { const used = totalUsedAt(e.timing, view.now, view.limit); return used ? clockText(used) : 'No time'; };

// The list of entries to rate, in speaking order, as HTML text. view: { limit, now }. Each row holds one button only
// (data-rate opens the sheet); an over-time panel note sits under it as plain text.
export function rateListHtml(room, view) {
  const ctx = boardCtx(room);
  const scale = ratingScale(room.profile);
  const ratings = ratingsOf(room);
  const rubric = layerOf(room.profile).rubric;
  const panel = overtimeNote(room);
  const rows = present(room).map((e) => {
    const ot = overtimeRow(e.id, ctx);
    const rub = rubricRowText(e, rubric);
    return `<li class="rate-row" data-row="${esc(e.id)}">
      <button class="rate-open" type="button" data-rate="${esc(e.id)}" data-key="row-${esc(e.id)}">
        <span class="rr-main"><span class="code">${esc(e.code)}</span>${e.name ? `<span class="row-name">${esc(e.name)}</span>` : ''}
          <span class="rr-meta">${esc(timeOf(e, view))}${ot.pill ? ' ' + statusPillHtml('err', ot.pill) : ''}</span>${rub ? `<span class="rr-rub${rubricProgress(e, rubric).done ? '' : ' open'}">${esc(rub)}</span>` : ''}</span>
        ${scale.kind !== 'none' ? rateValueHtml(ratings[e.id], scale, rateErrorOf(room, e.id)) : ''}
      </button>${ot.pill && panel ? `<span class="board-note">${esc(panel)}</span>` : ''}
    </li>`;
  }).join('');
  return `<ul class="rate-list" id="rate-list" aria-label="Ratings, in speaking order">${rows}</ul>`;
}

// The checklist under the list, from profile-layer.js layerProblems. A problem about a speaker whose row already shows
// open work (a caution cell or caution rubric text, rateRowOpen) is not listed again: the row, the footer's "Go to
// first unrated" and the sheet say it. What is left (a tie, a room-wide line) stays, and each item about one speaker
// opens that speaker's sheet.
export function rateProblemsHtml(room) {
  const all = layerProblems(room);
  if (!all.length) return readyHtml('Every speaker is rated.');
  const scale = ratingScale(room.profile);
  const rubric = layerOf(room.profile).rubric;
  const list = all.filter((p) => { const id = problemTarget(room, p); const e = id && entryOf(room, id); return !(e && rateRowOpen(e, scale, rubric)); });
  return list.length ? problemsListHtml(room, list) : '';
}

// The body of the rating sheet for one entry, as HTML text. o: { saved (show "Saved"), hint (the key hint shows: a
// fine pointer) }. "Your rating" and the value as a large figure, the input for the scale, the error under the cells,
// "Saved", the key hint on a 1 to 10 scale, then the rubric grid when the profile has one.
export function rateSheetHtml(room, id, o) {
  const e = entryOf(room, id);
  if (!e) return '';
  const opts = o || {};
  const scale = ratingScale(room.profile);
  const input = rateInputOf(scale);
  const rubric = layerOf(room.profile).rubric;
  const value = blank(e.rating) ? '' : String(e.rating);
  const rating = input.kind === 'none' ? '' : `<div class="rs-rating">
      <p class="rs-label" id="rs-label">Your rating</p>
      <p class="rs-figure${value ? '' : ' open'}">${value ? esc(value) : '<span aria-hidden="true">—</span><span class="sr-only">Not rated</span>'}</p>
      ${rateCellsHtml(e, value, scale, rateErrorOf(room, id))}
      <p class="rs-saved" aria-hidden="true">${opts.saved ? 'Saved' : ''}</p>
      ${opts.hint && input.ten ? '<p class="rs-hint">1-9, 0 = 10 · Enter next</p>' : ''}
    </div>`;
  return rating + (rubric.length ? `<div class="rs-rubric">${rubricGridHtml(e, rubric)}</div>` : '');
}

// env: { el, ui, data, now, rooms(), saveRoom(room), go(screen, id) }.
export function createRateScreen(env) {
  let roomId = null;
  let sheet = null;          // the open rating sheet (core/sheet.js), or null
  let press = null;          // score-patch.js: the notes wait while the judge presses
  let saved = null;          // { id, until }: "Saved" shows under that speaker's cells until then
  let savedTimer = 0;
  const $ = (s) => env.el.querySelector(s);
  const room = () => findRoom(env.rooms(), roomId);
  const event = (r) => roomEvent(env.data.events, r);
  const save = (r) => { env.saveRoom(r); return r; };
  const ids = () => present(room()).map((e) => e.id);
  const view = (r) => ({ limit: limitOf(event(r)), now: env.now() });
  const finePointer = () => Boolean(globalThis.matchMedia && globalThis.matchMedia('(pointer: fine)').matches);

  function draw() {
    const r = room();
    if (!r) return;
    $('#rate-box').innerHTML = rateListHtml(r, view(r));
    $('#problems').innerHTML = rateProblemsHtml(r);
    $('#ballot-foot').innerHTML = ballotFootHtml(r, 'rate'); // the sticky footer (top 10 #6) follows every change
  }

  // ---------- the rating sheet ----------
  const rowButton = (id) => $(`[data-rate="${CSS.escape(id)}"].rate-open`);
  function openRate(id) {
    const list = ids();
    const at = list.indexOf(id);
    if (at < 0) return;
    sheet = openSheet({
      items: list, index: at,
      title: (eid) => { const r = room(); const e = r && entryOf(r, eid); return e ? e.code + ' · ' + timeOf(e, view(r)) : ''; },
      render: (el, eid) => { el.innerHTML = rateSheetHtml(room(), eid, { saved: Boolean(saved && saved.id === eid && Date.now() < saved.until), hint: finePointer() }); },
      // Focus goes back to the row of the speaker the sheet shows when it closes (the list redraws under it).
      opener: () => (sheet ? rowButton(sheet.item()) : null) || rowButton(id),
      anchor: () => (sheet ? rowButton(sheet.item()) : null),
      escLayer: env.ui.escLayer, behind: 'header, main', className: 'rate-sheet',
      onClose: ({ index }) => { const row = rowButton(ids()[index]); if (row) row.scrollIntoView({ block: 'nearest' }); sheet = null; press.stop(); clearTimeout(savedTimer); saved = null; },
    });
    press = createPressGate(document);
    sheet.el.addEventListener('click', onSheetClick);
    sheet.el.addEventListener('input', onSheetInput);
    sheet.el.addEventListener('change', onSheetChange);
    sheet.el.addEventListener('keydown', onSheetKey);
  }
  // Save a change made in the sheet, redraw the list under it and the sheet, and put the focus back where it was: on
  // the control of the same value (focusKey), or the control that had focus (its data-key), when it was in the sheet's
  // body; else where the sheet keeps it (the panel itself on open, so a screen reader reads the title first).
  function commit(next, focusKey, says) {
    if (!sheet) return;
    const id = sheet.item();
    const had = document.activeElement;
    const inBody = sheet.body.contains(had);
    focusKey = focusKey || (inBody && had.dataset ? had.dataset.key : '');
    if (next !== room()) save(next);
    markSaved(id);
    draw();
    sheet.refresh();
    const el = focusKey && inBody ? sheet.el.querySelector(`[data-key="${CSS.escape(focusKey)}"]`) : null;
    if (el && !el.disabled) el.focus({ preventScroll: true });
    if (says) env.ui.announce(says);
  }
  function markSaved(id) {
    saved = { id, until: Date.now() + SAVED_MS };
    clearTimeout(savedTimer);
    savedTimer = setTimeout(() => { saved = null; const n = sheet && sheet.el.querySelector('.rs-saved'); if (n) n.textContent = ''; }, SAVED_MS);
  }
  function setRating(id, v) {
    const r = room();
    const e = entryOf(r, id);
    if (!e) return;
    const same = !blank(e.rating) && String(e.rating) === String(v);
    const next = withRating(r, id, same ? '' : String(v), env.now()); // the chosen cell tapped again clears the rating
    const err = same ? '' : rateErrorOf(next, id);
    commit(next, 'cell-' + id + '-' + v, e.code + (same ? ': no rating.' : ' rated ' + v + '.') + (err ? ' ' + err : ' Saved.'));
  }

  function onSheetClick(ev) {
    press.flush();
    const cell = ev.target.closest('[data-rcell]');
    if (cell) { setRating(cell.dataset.id, cell.dataset.rcell); return; }
    const res = scoreClick(ev.target, room(), env.now()); // the − and + of a wide scale, or a rubric control
    if (res) commit(res.room, res.focusKey);
  }
  // Typing in a box saves on every change, and the figure follows. When the box is left, the notes in the sheet follow;
  // the boxes and buttons stay (score-patch.js), so the press or the Tab that left the box reaches its control.
  function onSheetInput(ev) {
    const next = scoreInput(ev.target, room(), env.now());
    if (!next) return;
    save(next); draw(); freeSteps(ev.target);
    const fig = ev.target.dataset.ract === 'num' && sheet && sheet.el.querySelector('.rs-figure');
    if (fig) fig.textContent = String(ev.target.value).trim() || '—';
  }
  function onSheetChange(ev) {
    if (!isScoreBox(ev.target) || !sheet) return;
    const id = ev.target.dataset.id;
    press.run(() => {
      if (!sheet || sheet.item() !== id) return; // Previous or Next drew another speaker already
      markSaved(id);
      patchHtml(sheet.body, rateSheetHtml(room(), id, { saved: true, hint: finePointer() }));
    });
  }
  // The rating keys (keys.js RATE_SHORTCUTS): a digit sets the rating and stays on this speaker; Enter goes to the
  // next one. [ and ] (and the arrows) are the sheet's own Previous and Next, which run before this handler.
  function onSheetKey(ev) {
    if (ev.defaultPrevented || !sheet) return;
    const r = room();
    const sk = scoreKey(ev, r, env.now()); // the arrows and digits inside a rubric row of number buttons
    if (sk) { ev.preventDefault(); if (sk.room !== r) commit(sk.room, sk.focusKey); return; }
    const t = document.activeElement;
    const action = rateKeymap.keyAction(keyOf(ev), { scopes: ['rate'], focus: focusKind(t), singleKeysOn: singleKeysOn(env.settings && env.settings()) });
    if (!action) return;
    if (action === 'rateEnter') {
      // Enter goes on from the panel, a rating cell or a rubric number row; on any other control (Close, Previous,
      // Next, a − or + button) it keeps its own job.
      if (t !== sheet.el && !(t && t.closest && t.closest('.rate-cell, .rubric [role="radio"]'))) return;
      ev.preventDefault(); // a focused cell must not also click
      const before = sheet.index();
      sheet.step(1);
      if (sheet.index() === before) env.ui.announce('This is the last speaker.');
      return;
    }
    if (action === 'ratePrev' || action === 'rateNext') { ev.preventDefault(); sheet.step(action === 'ratePrev' ? -1 : 1); return; }
    const d = rateDigit(action);
    if (d == null) return;
    const v = digitValue(ratingScale(r.profile), d);
    ev.preventDefault();
    if (v == null) return;
    const e = entryOf(r, sheet.item());
    if (e && !blank(e.rating) && Number(e.rating) === v) return; // a digit never clears: the rating is already v
    setRating(sheet.item(), v);
  }

  // ---------- the screen ----------
  // A row, a "Before you review" item, the footer's "Go to first unrated", or Review while work is open: each opens
  // the speaker's sheet.
  function onClick(ev) {
    const open = ev.target.closest('[data-rate], [data-jump], #go-review[data-open]');
    if (!open) return;
    const id = open.dataset.rate || open.dataset.jump || open.dataset.open;
    if (open.id === 'go-review') { ev.preventDefault(); env.ui.announce('Finish this speaker first. ' + (($('#bf-progress') || {}).textContent || '')); }
    openRate(id);
  }

  return {
    scope: 'rank',
    show(id) {
      const r = findRoom(env.rooms(), id);
      if (!r) { env.ui.toast("This round isn't on this device.", { key: 'noroom' }); env.go('rooms'); return; }
      roomId = id;
      const ev = event(r);
      const readers = reasonReaders(r, 'reason-readers');
      env.el.innerHTML = `<div class="screen-head"><a class="b quiet back" href="#/room/${encodeURIComponent(id)}">${icon('chevron-left')}Room</a>
          <h1 id="screen-title" tabindex="-1">Rate · ${esc([ev ? ev.short : 'Custom', roundLine(r, false)].filter(Boolean).join(' · '))}</h1></div>
        <p class="bias">${esc(r.profile.biasNote || 'Judge the performance, not the person.')}</p>
        <p class="muted board-help">No ranks. Rate each speaker.</p>
        <div id="rate-box"></div>
        <div id="problems"></div>
        <label class="field" for="rank-reason"><span>${roomReasonLabel(r)}</span></label>
        ${readers.html}
        <textarea id="rank-reason" rows="3"${readers.attr}>${esc(r.reasonForRank || '')}</textarea>
        <div class="ballot-foot" id="ballot-foot"></div>`;
      env.el.addEventListener('click', onClick);
      $('#rank-reason').addEventListener('input', (e) => save(setReason(room(), e.target.value, env.now())));
      draw();
      $('#screen-title').focus();
    },
    hide() {
      env.el.removeEventListener('click', onClick);
      if (sheet) sheet.close(false);
      clearTimeout(savedTimer);
      roomId = null;
    },
  };
}
