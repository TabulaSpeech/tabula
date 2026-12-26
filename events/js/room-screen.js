// Speech Events step E4: the Room screen (ARCHITECTURE.md §5 screen 3) with the roster (DESIGN.md §4.1, primitive N7).
// Laptop and iPad: the roster is a left pane; the selected entry fills the main pane. Phone: a row of speaker chips across
// the top (it scrolls sideways) and a "Roster" button that opens the full rows.
// Each roster row has a menu: Move up, Move down, Move to end (late arrivals), Mark no show and Remove, each with Undo.
// Number keys 1–8 pick an entry; a room over 8 types the number, then Enter (step S4, number-pick.js).
// Step S4 also adds: the row menu's "Cross-entered" (EXPERIENCE.md §3.1, cross-entry.js), the level and panel frame
// under the title (round-frame.js), and the head button that follows the profile layer (Rank, Rate, or straight to
// Review for a comments-only round). The builders at the top are pure (Node tests call them); createRoomScreen does the DOM.
// Fewer controls on the first view: the rare, once-per-room actions sit in the header's
// "Room options" menu (core/menu.js): Speaker view, What to listen for, Roster (phone), Add entry, the round's timing
// (typed-time-view.js gives that item) and About this event. Each speaker's piece
// fields, rule checks and private note sit in one closed "Speaker details" fold whose value line says what is set.
// The prompts, the comment box, "+ Add reason for rank", Next speaker and the timer stay where they were.
import { escapeHtml as esc } from '../../core/sheets.js';
import { createMenu } from '../../core/menu.js';
import { foldSummaryHtml, foldValueHtml } from './fold.js';
import { hasPiece, isPair, pairNames } from './piece.js';
import { routeHash } from './routes.js';
import { icon, iconButton } from './icons.js';
import { statusPillHtml } from './status-pill.js';
import { roomPrimary, goRankHtml } from './room-primary.js';
import { STATUS_LABEL, entryOf, selectEntry, entryAtNumber, nextWaiting, addEntry, rosterAction, findRoom, present, roomEvent } from './room.js';
import { roundLine } from './rooms.js';
import { roomLabel } from './assigned.js';
import { crossNote } from './cross-entry.js';
import { createNumberPicker, crossEntryAction } from './room-actions.js';
import { frameHtml } from './round-frame.js';
import { mountRoomHelp, keepRoomHelp, openListenSheet } from './help/help-view.js';
import { typedTimeParts } from './typed-time-view.js';
import { clockRunning } from './update-gate.js';
import { undoInRound } from './round-undo.js';

// The status pill in words (DESIGN.md §4.1) with a shape (§5.3) and a tint (D2-A): Waiting is plain words with an
// empty circle, Speaking a quiet tint with a play circle, Done green with a check. A Done speech over grace keeps a
// neutral check (the review's limit 2): green must not say "all fine" next to the "Over grace" pill.
const STATUS_LOOK = Object.freeze({ waiting: ['', 'circle'], speaking: ['live', 'circle-play'], done: ['ok', 'circle-check'], noShow: ['outline', ''], crossEntered: ['outline', ''] });
export const statusPill = (e) => {
  const [tone, ic] = STATUS_LOOK[e.status] || STATUS_LOOK.waiting;
  const over = e.status === 'done' && e.timing && e.timing.overGrace;
  return statusPillHtml(over ? '' : tone, STATUS_LABEL[e.status] || STATUS_LABEL.waiting, over ? 'check' : ic);
};

// The room's title line: event short name and round.
export function roomTitle(room, event) {
  return [event ? event.name : 'Custom event', roundLine(room, false), room.assigned ? roomLabel(room.assigned.room) : ''].filter(Boolean).join(' · ');
}

// The items of a roster row's "⋯" menu (pure; Node tests call it). 2026-11-30: a core/menu.js menu, built the same
// way as "Room options". Each item keeps its disabled state and its Undo (act() shows the toast); none adds "…",
// since each acts at once and can be undone. "Remove" is danger: it goes last, in its own group, in body colour.
// place: the row's place in the roster (1 is the top).
export function rowMenuItems(room, entry, place) {
  const n = room.entries.length;
  const e = entry;
  const out = [
    { id: 'up', label: 'Move up', group: 'move', disabled: place === 1 },
    { id: 'down', label: 'Move down', group: 'move', disabled: place === n },
    { id: 'end', label: 'Move to end', group: 'move', disabled: place === n },
    e.status === 'noShow' ? { id: 'show', label: 'Undo no show', group: 'status' } : { id: 'noshow', label: 'Mark no show', group: 'status' },
  ];
  if (e.status === 'waiting') out.push({ id: 'cross', label: 'Cross-entered', group: 'status' });
  else if (e.status === 'crossEntered') out.push({ id: 'uncross', label: 'Back in the room', group: 'status' });
  if (!room.assigned) out.push({ id: 'remove', label: 'Remove', danger: true }); // an assigned round's entries are the organiser's
  return out;
}

// One roster row as HTML text. The current row says "Now" (§5.1 rule 3) on its own line under the row (CSS wraps it
// like the F4 run line), so the name keeps its width. extra(e): optional HTML after the name (the time, from step E5). sub(e): optional
// HTML under the name (design build: the question or topic, quote-view.js, and the mini time track, timer-view.js).
// The "⋯" button opens the row's menu (rowMenuItems, core/menu.js); _menuOpen is kept for old callers and not used.
export function rosterRowHtml(room, e, place, _menuOpen, extra, sub) {
  const cur = room.current === e.id;
  const noShow = e.status === 'noShow';
  return `<li class="roster-row${cur ? ' is-current' : ''}${noShow ? ' is-noshow' : ''}">
    <button class="row-pick" type="button" data-act="pick" data-id="${e.id}" data-key="pick-${e.id}"${cur ? ' aria-current="true"' : ''}>
      <span class="row-num" aria-hidden="true">${place}</span>
      <span class="row-main"><span class="code">${esc(e.code)}</span>${e.name ? `<span class="row-name">${esc(e.name)}</span>` : ''}${sub ? sub(e) : ''}</span>
      ${extra ? extra(e) : ''}${statusPill(e)}${cur ? `<span class="row-now">${statusPillHtml('', 'Now', '', 'data-now')}</span>` : ''}</button>
    ${iconButton('ellipsis', 'Change ' + e.code, 'iconbtn row-more', `data-row-menu="${e.id}" data-key="menu-${e.id}"`)}</li>`;
}

// The speaker chips (the phone strip, 2026-11-30): the current chip shows its code and its word ("A12 Speaking"); each
// other chip shows its code and a glyph (play, a green check when done, an empty circle while waiting), so more chips
// fit. The full state is in each chip's aria-label.
const CHIP_GLYPH = Object.freeze({ speaking: 'circle-play', done: 'circle-check', waiting: 'circle' });
export function chipHtml(room, e) {
  const cur = room.current === e.id;
  const word = STATUS_LABEL[e.status] || '';
  const glyph = CHIP_GLYPH[e.status];
  // No show and Cross-entered are rare and have no glyph of their own: they keep the word.
  const look = cur || !CHIP_GLYPH[e.status] ? `<span class="strip-status">${esc(word)}</span>` : `<span class="strip-glyph${e.status === 'done' ? ' is-done' : ''}">${icon(glyph)}</span>`;
  return `<button class="strip-pill${cur ? ' is-current' : ''}" type="button" data-act="pick" data-id="${e.id}" aria-label="${esc(e.code + ', ' + word)}"${cur ? ' aria-current="true"' : ''}><span class="code">${esc(e.code)}</span> ${look}</button>`;
}

// The full roster as HTML text, plus the phone strip of speaker chips. menuFor: kept for old callers, not used.
export function rosterHtml(room, menuFor, extra, sub) {
  const done = room.entries.filter((e) => e.status === 'done').length;
  const here = present(room).length;
  const rows = room.entries.map((e, i) => rosterRowHtml(room, e, i + 1, menuFor === e.id, extra, sub)).join('');
  const strip = room.entries.map((e) => chipHtml(room, e)).join('');
  return `<div class="strip" role="group" aria-label="Speakers">${strip}</div>
    <div class="roster-full" id="roster-full">
      <h2 class="roster-title">Roster <span class="muted">${done} of ${here} done</span></h2>
      <ol class="roster-list">${rows}</ol>
    </div>`;
}

// The value line of the "Speaker details" fold: what is set, in a few words ("Title set · 1 flagged"), or "Nothing
// set". "flagged" is the rule checks' own word (comment-view.js "Rule checks · 1 flagged").
// entry: the speaker; event: the room's event file (rule checks, a pair event, and whether it has a piece).
export function speakerDetailsValue(entry, event) {
  if (!entry) return 'Nothing set';
  const out = [];
  if (isPair(event)) {
    const [a, b] = pairNames(entry.name);
    if (String(a || '').trim() && String(b || '').trim()) out.push('Names set');
  }
  if (hasPiece(event)) {
    const t = String(entry.title || '').trim(), a = String(entry.author || '').trim();
    if (t && a) out.push('Title and author set'); else if (t) out.push('Title set'); else if (a) out.push('Author set');
  }
  const flags = ((event && event.checks) || []).filter((c) => (entry.checks || {})[c] === 'flag').length;
  if (flags) out.push(flags + ' flagged');
  if (String(entry.privateNote || '').trim() && !flags) out.push('Note set');
  return out.length ? out.join(' · ') : 'Nothing set';
}

// The fold's shell as HTML text (the body is filled by moving the piece fields and the "Just for you" part into it).
export const speakerDetailsHtml = (value, open) => `<details class="fold speaker-details" id="speaker-details"${open ? ' open' : ''}>${foldSummaryHtml('Speaker details', foldValueHtml(value, 'speaker-details-value'))}<div class="speaker-details-body" id="speaker-details-body"></div></details>`;

// The "Room options" menu items (pure; Node tests call it). s: { narrow, rosterOpen, speakerOn, noClock, aboutHref,
// running (a clock runs in this room: no "About this event", so the judge does not leave a live round) };
// extra: the items the views give (menuItems hook; for example the round's timing), put after Add entry.
// Each item has an id the screen maps to its action. Speaker view shows, off with a hint, while no speaker is up, so
// the menu keeps the same shape; Roster shows only on a phone (on a wide screen the roster is always in the left pane).
// Groups: the speaker up now; the room's help; changes to the room; about the event; Delete round (s.canDelete) last.
export function roomMenuItems(s, extra) {
  const o = s || {};
  const out = [];
  if (!o.noClock) out.push(o.speakerOn ? { id: 'speaker', label: 'Speaker view', group: 'speaker' } : { id: 'speaker', label: 'Speaker view', group: 'speaker', disabled: true, hint: 'When a speaker is up' });
  out.push({ id: 'listen', label: 'What to listen for', group: 'help' });
  if (o.narrow) out.push({ id: 'roster', label: o.rosterOpen ? 'Hide roster' : 'Show roster', group: 'room' });
  if (!o.assigned) out.push({ id: 'add', label: 'Add entry', group: 'room' }); // an assigned round's entries are the organiser's
  for (const it of extra || []) out.push(Object.assign({ group: 'room' }, it));
  if (o.aboutHref && !o.running) out.push({ id: 'about', label: 'About this event', group: 'about' });
  // Delete (moved here from History's rows): last, in a group of its own, in body colour. It has Undo in its toast.
  if (o.canDelete) out.push({ id: 'delete', label: 'Delete round', group: 'delete' });
  return out;
}

// env: { el, ui, data, now, rooms(), saveRoom(room), go(screen, id), deleteRound(id, after) }.
// parts: the views that add to this screen (the timer in step E5, the comment sheet in E6). Each may have:
//   rowExtra(room, entry) -> HTML after a roster row's name     stageHtml(room, entry) -> HTML in the main pane
//   rowSub(room, entry) -> HTML under a roster row's name
//   holdsPrimary(room, entry) -> true while the view holds the room's one primary (F4: the next run's button), so
//                                the header's Rank button stays secondary (top 10 #1)
//   footHtml(room) -> HTML for the whole room, under the grid     footMounted(ctx) after it is drawn (design build, D3-A:
//                                                                 the room-level reason for rank)
//   mounted(ctx) after the main pane is drawn                    show(ctx) / hide(ctx) when the screen opens / closes
//   run(action, ctx) -> true when it ran a shortcut              stopFor(id) stops that entry's running clock
//   menuItems(room, ctx) -> [{ id, label, run, hint, disabled }] items for the header's "Room options" menu
// ctx: { env, room(), save(room), draw(), drawStage(), drawRoster(), primary(room) } (drawStage and drawRoster redraw
// one pane only; primary is 'timer' | 'next' | 'rank' | 'other', where 'other' means a view's holdsPrimary said so).
export function createRoomScreen(env, parts) {
  const views = typedTimeParts(parts || []); // a recorded round types each time in place of the clock (typed-time-view.js)
  let roomId = null;
  let menuFor = null; // no row menu is drawn open any more (core/menu.js keeps its own state); kept for rosterHtml
  let rowMenus = [];  // the roster rows' "⋯" menus (core/menu.js), made again at each roster draw
  let rosterOpen = false;
  let detailsOpen = null; // the entry id whose "Speaker details" fold is open
  let menu = null;        // the "Room options" menu (core/menu.js)
  let svWatch = null;     // watches the speaker view opened from the menu, to give the focus back to the menu button
  const numbers = createNumberPicker(); // "type the number, then Enter" in a room over 8 (room-actions.js)
  const $ = (s) => env.el.querySelector(s);
  const room = () => findRoom(env.rooms(), roomId);
  const event = (r) => roomEvent(env.data.events, r);

  function save(next) { env.saveRoom(next); return next; }

  // Draw the roster; keep the focus on the same control (by data-key).
  function drawRoster() {
    const r = room();
    if (!r) return;
    const box = $('#roster');
    const key = box.contains(document.activeElement) && document.activeElement.dataset ? document.activeElement.dataset.key : null;
    dropRowMenus();
    box.innerHTML = rosterHtml(r, menuFor, (e) => views.map((v) => (v.rowExtra ? v.rowExtra(r, e) : '')).join(''), (e) => views.map((v) => (v.rowSub ? v.rowSub(r, e) : '')).join(''));
    box.classList.toggle('open', rosterOpen);
    makeRowMenus(box);
    centerChip(box);
    // Browsers may leave a partially visible speaker clipped on Tab. Do not change the speaker.
    box.querySelector('.strip')?.addEventListener('focusin', ({ target }) => {
      if (target.matches('.strip-pill:focus-visible')) target.scrollIntoView({ inline: 'nearest', block: 'nearest' });
    });
    if (key) {
      // The same control again; if it is gone or off now (Move down on the last row), that row's menu button.
      const el = box.querySelector(`[data-key="${CSS.escape(key)}"]`);
      const id = key.replace(/^[a-z]+-/, '');
      const back = box.querySelector(`[data-key="menu-${CSS.escape(id)}"]`) || box.querySelector(`[data-key="pick-${CSS.escape(r.current || '')}"]`);
      if (el && !el.disabled) el.focus(); else if (back) back.focus();
    }
  }
  // Each row's "⋯" opens its menu (rowMenuItems; core/menu.js, as "Room options"). An item runs the same act() as
  // before, with its Undo toast; the menu puts focus back on the "⋯" first, so the redraw keeps it there (data-key).
  function dropRowMenus() { rowMenus.forEach((m) => m.destroy()); rowMenus = []; }
  function makeRowMenus(box) {
    for (const b of box.querySelectorAll('[data-row-menu]')) {
      const id = b.dataset.rowMenu;
      rowMenus.push(createMenu(b, {
        label: b.getAttribute('aria-label'), escLayer: env.ui.escLayer, align: 'end',
        items: () => { const r = room(); const e = r && entryOf(r, id); if (!e) return []; const place = r.entries.indexOf(e) + 1; return rowMenuItems(r, e, place).map((it) => Object.assign({}, it, { run: () => act(it.id, id) })); },
      }));
    }
  }
  // The current chip scrolls to the middle of the strip (sideways only; the page does not move).
  function centerChip(box) {
    const strip = box.querySelector('.strip');
    const cur = strip && strip.querySelector('.strip-pill.is-current');
    if (!cur || strip.scrollWidth <= strip.clientWidth) return;
    strip.scrollLeft = Math.max(0, cur.offsetLeft - strip.offsetLeft - (strip.clientWidth - cur.offsetWidth) / 2);
  }
  function drawStage() {
    const r = room();
    if (!r) return;
    const e = entryOf(r, r.current);
    // Keep the focus (and a text box's cursor) on the same control through the redraw, by its id.
    const stage = $('#stage');
    const had = stage.contains(document.activeElement) && document.activeElement.id ? document.activeElement : null;
    const keep = had && { id: had.id, a: had.selectionStart, b: had.selectionEnd };
    const putHelpBack = keepRoomHelp(stage);
    stage.innerHTML = e ? `<div class="stage-head"><h2 class="stage-code" id="stage-code">${esc(e.code)}</h2><span class="muted stage-name" id="stage-name">${esc(e.name || '')}</span>${statusPill(e)}</div>`
      + (crossNote(e) ? `<p class="muted cross-note">${esc(crossNote(e))}</p>` : '')
      + views.map((v) => (v.stageHtml ? v.stageHtml(r, e) : '')).join('')
      // Top 10 #1: when "Next speaker" is the room's primary it sits next to the timer; else it waits here, secondary.
      + (roomPrimary(r, e) === 'next' ? '' : `<div class="stage-foot"><button class="b" type="button" data-act="next" data-key="next">Next speaker${icon('arrow-right')}</button></div>`)
      // An empty room: "Add entry" also sits in the "Room options" menu; here it is the one next step. An assigned
      // round's entries are the organiser's: none is added here.
      : r.assigned ? '<p class="muted">This round has no entries. Ask the organizer.</p>'
        : `<p class="muted">Add an entry to start.</p><p><button class="b" type="button" data-act="add" data-key="add-entry">${icon('plus')}Add entry</button></p>`;
    putHelpBack();
    for (const v of views) if (v.mounted) v.mounted(ctx);
    foldDetails(r, e);
    linkComments(stage);
    const back = keep && document.getElementById(keep.id);
    if (back && stage.contains(back)) { back.focus(); if (typeof keep.a === 'number' && back.setSelectionRange) back.setSelectionRange(keep.a, keep.b); }
  }
  function linkComments(stage) {
    const actions = stage.querySelector('.stage-head');
    const notes = stage.querySelector('#notes');
    if (!actions || !notes) return;
    const jump = document.createElement('button');
    jump.type = 'button';
    jump.className = 'b';
    jump.id = 'room-comments';
    jump.setAttribute('aria-controls', 'notes');
    jump.textContent = 'Comments';
    jump.addEventListener('click', () => {
      notes.focus({ preventScroll: true });
      notes.scrollIntoView({ block: 'center' });
    });
    // The code, name and status stay together; with large text the button goes under them.
    const who = document.createElement('div');
    who.className = 'stage-who';
    who.append(...actions.childNodes);
    actions.append(who, jump);
  }
  // The "Speaker details" fold: the piece fields (piece-view.js) and the "Just for you" part of the
  // comment sheet (rule checks and private note, comment-view.js) move into one closed fold. The fold takes the place
  // of the "Just for you" part inside the sheet, so the sheet's own click and input handlers still reach them; the
  // piece fields keep their own handlers. It stays open while the judge stays on the same speaker.
  function foldDetails(r, e) {
    const stage = $('#stage');
    const priv = stage.querySelector('.zone-private');
    const piece = stage.querySelector('#piece');
    if (!e || (!priv && !piece)) return;
    const t = document.createElement('template');
    t.innerHTML = speakerDetailsHtml(speakerDetailsValue(e, event(r)), detailsOpen === e.id);
    const fold = t.content.firstElementChild;
    fold.querySelector('summary').id = 'speaker-details-sum'; // drawStage puts the focus back by id after a redraw
    (priv || piece).before(fold);
    const body = fold.querySelector('#speaker-details-body');
    if (piece) body.append(piece);
    if (priv) body.append(priv);
    fold.addEventListener('toggle', () => { detailsOpen = fold.open ? e.id : null; });
    // The value line follows each change (after the sheet's and the piece's own handlers have saved it).
    const later = () => setTimeout(() => {
      const cur = room(); const val = fold.querySelector('#speaker-details-value');
      const now = cur && entryOf(cur, e.id);
      if (val && now) val.textContent = speakerDetailsValue(now, event(cur));
    }, 0);
    fold.addEventListener('input', later);
    fold.addEventListener('click', later);
  }
  // The header's Rank button follows the room's primary (top 10 #1): secondary with "· 2 of 6" until nobody waits.
  function drawHead() {
    const r = room();
    const go = $('#go-rank');
    if (r && go) go.outerHTML = goRankHtml(r, headPrimary(r));
  }
  // The room's primary for the header: a view may hold it (F4 runs), else room-primary.js decides.
  const headPrimary = (r) => { const e = entryOf(r, r.current); return views.some((v) => v.holdsPrimary && v.holdsPrimary(r, e)) ? 'other' : roomPrimary(r, e); };
  function draw() { drawRoster(); drawStage(); drawHead(); }

  function pick(id) {
    const r = room();
    if (!r || !entryOf(r, id)) return;
    menuFor = null;
    if (detailsOpen !== id) detailsOpen = null;
    save(selectEntry(r, id, env.now()));
    draw();
    env.ui.announce(entryOf(room(), id).code + ' picked.');
  }

  // A running timer must stop before its entry moves out of the room (step E5 gives the views a stop hook).
  const stopFor = (id) => { for (const v of views) if (v.stopFor) v.stopFor(id); };

  async function act(action, id) {
    const r = room();
    if (!r) return;
    if (action === 'pick') return pick(id);
    // An assigned round's entries are the organiser's: none is added or removed here (the ballot names the server's codes).
    if (r.assigned && (action === 'add' || action === 'remove')) return;
    if (['up', 'down', 'end', 'noshow', 'show', 'remove'].includes(action)) {
      if (action === 'remove') stopFor(id);
      const res = rosterAction(room(), action, id, env.now());
      if (res.refused) { env.ui.toast(res.refused, { kind: 'error', key: 'roster' }); return; }
      if (!res.undo) return;
      if (action !== 'up' && action !== 'down') menuFor = null;
      save(res.room); draw();
      env.ui.toast(res.message, { action: { label: 'Undo', name: 'Undo: ' + res.message, run: () => undoInRound(env, r.id, (cur) => res.undo(cur, env.now()), draw, () => roomId) } });
      return;
    }
    if (action === 'cross' || action === 'uncross') return crossEntryAction(action, id, { env, room, save, draw, closeMenu: () => { menuFor = null; } });
    if (action === 'add') {
      const code = await env.ui.ask({ title: 'Add an entry', input: { label: 'Entry code', placeholder: 'A12', required: true, emptyError: 'Type the entry code.' }, buttons: [{ label: 'Cancel', value: null }, { label: 'Add', value: 'add', kind: 'primary' }] });
      if (!code || roomId !== r.id) return; // the judge left this round while the question was open
      const res = addEntry(room(), code, '', env.now());
      if (res.error) { env.ui.toast(res.error, { kind: 'error', key: 'add' }); return; }
      save(res.room); draw();
      env.ui.announce(res.entry.code + ' added at place ' + res.entry.order + '.');
      return;
    }
    if (action === 'next') {
      const nx = nextWaiting(r);
      if (!nx) { env.ui.toast('Everyone is done. Rank the room.', { key: 'next' }); return; }
      pick(nx.id);
      // The Next button is gone after the redraw (top 10 #1: it shows only while it is the primary), so a keyboard judge
      // lands on the new speaker's Start, the next step.
      const go = $('[data-key="startstop"]'); if (go) go.focus();
      return;
    }
  }

  // ---- the "Room options" menu ----
  const narrow = () => typeof matchMedia === 'function' && matchMedia('(max-width: 820px)').matches;
  const speakerButton = () => $('#stage [data-sv="open"]');
  // A recorded round types each time (typed-time-view.js): no clock, so no Speaker view (the item is left out).
  const recorded = () => Boolean($('#stage #typed-box'));
  const aboutHref = (r) => routeHash('type', r.customEvent ? 'custom' : r.eventId); // the type page, as the event pill had it
  const live = () => clockRunning([room()], null); // a speech, prep or cross-ex clock runs in this room
  function menuItems() {
    const r = room();
    if (!r) return [];
    const run = {
      speaker: openSpeaker,
      roster: toggleRoster,
      listen: () => openListenSheet(env, room()),
      add: () => act('add'),
      about: () => { if (live()) { env.ui.toast('Stop the clock first.', { key: 'about' }); return; } const h = aboutHref(room()); if (h) location.hash = h; },
      // The round goes, with Undo in the toast; the judge lands on History, where the round was listed.
      // replace(): browser Back must not reopen the deleted round's address.
      delete: () => { const id = roomId; if (id) env.deleteRound(id, () => location.replace(routeHash('history'))); },
    };
    const extra = views.flatMap((v) => (v.menuItems ? v.menuItems(r, ctx) : []));
    return roomMenuItems({ narrow: narrow(), rosterOpen, speakerOn: Boolean(speakerButton()), noClock: recorded(), aboutHref: aboutHref(r), running: live(), canDelete: typeof env.deleteRound === 'function', assigned: Boolean(r.assigned) }, extra)
      .map((it) => (it.run ? it : Object.assign({}, it, { run: run[it.id] })));
  }
  // Speaker view: the timer card keeps its own button (timer-view.js) and the code behind it; the room hides that
  // button (app.css) and presses it from the menu. When the view closes, the focus comes back to the menu button.
  function openSpeaker() {
    const b = speakerButton();
    if (!b) return;
    b.click();
    if (svWatch) svWatch.disconnect();
    if (typeof MutationObserver !== 'function') return;
    svWatch = new MutationObserver(() => {
      if (document.querySelector('.speaker-view')) return;
      svWatch.disconnect(); svWatch = null;
      const t = $('#room-more');
      if (t && (!document.activeElement || document.activeElement === document.body)) t.focus();
    });
    svWatch.observe(document.body, { childList: true, subtree: true });
  }
  function toggleRoster() {
    rosterOpen = !rosterOpen;
    drawRoster();
    if (!rosterOpen) { env.ui.announce('Roster closed.'); return; }
    const go = $('#roster-full .row-pick[aria-current="true"]') || $('#roster-full .row-pick');
    if (go) go.focus();
    env.ui.announce('Roster open.');
  }

  function onClick(ev) {
    const b = ev.target.closest('[data-act]');
    if (b && env.el.contains(b)) act(b.dataset.act, b.dataset.id);
  }

  // ctx.primary(room): the room's one primary, the same answer for the header and the timer card (top 10 #1).
  const ctx = { env, room, save, draw, drawStage, drawRoster, primary: (r) => headPrimary(r) };

  return {
    scope: 'room',
    ctx,
    show(id) {
      const r = findRoom(env.rooms(), id);
      if (!r) { env.ui.toast("This round isn't on this device.", { key: 'noroom' }); env.go('rooms'); return; }
      roomId = id; menuFor = null; rosterOpen = false; detailsOpen = null; numbers.reset();
      // A placeholder: draw() below fills it once the views are shown (a view may hold the primary; it needs its
      // context). draw() must always follow, or the header keeps an empty button.
      const go = '<a class="b" id="go-rank"></a>';
      // Step S3 (EXPERIENCE.md §1.1) put the event pill here; the type page now opens from "About this event" in the
      // "Room options" menu, with Speaker view, Roster and Add entry.
      env.el.innerHTML = `<div class="screen-head room-head"><a class="b quiet back" href="#/">${icon('chevron-left')}<span class="back-word">My day</span></a>
          <h1 id="screen-title" tabindex="-1">${esc(roomTitle(r, event(r)))}</h1>
          ${iconButton('ellipsis', 'Room options', 'iconbtn room-more', 'id="room-more"')}
          ${go}</div>
        ${frameHtml(r)}
        <div class="room-grid"><nav class="roster" id="roster" aria-label="Roster"></nav><section class="stage" id="stage" aria-labelledby="stage-code"></section></div>
        <div class="room-foot" id="room-foot"></div>`;
      env.el.addEventListener('click', onClick);
      menu = createMenu($('#room-more'), { items: menuItems, label: 'Room options', escLayer: env.ui.escLayer, align: 'end' });
      for (const v of views) if (v.show) v.show(ctx);
      $('#room-foot').innerHTML = views.map((v) => (v.footHtml ? v.footHtml(r) : '')).join('');
      draw();
      for (const v of views) if (v.footMounted) v.footMounted(ctx);
      mountRoomHelp(env, r, env.el);
      $('#screen-title').focus();
    },
    hide() {
      env.el.removeEventListener('click', onClick);
      if (menu) { menu.destroy(); menu = null; }
      dropRowMenus();
      if (svWatch) { svWatch.disconnect(); svWatch = null; }
      for (const v of views) if (v.hide) v.hide(ctx);
      roomId = null;
    },
    // A shortcut from app.js (core/keys.js matched it in the 'room' scope).
    run(action) {
      const r = room();
      const num = numbers.run(action, r ? r.entries.length : 0);
      if (num.pick) { const e = entryAtNumber(r, num.pick); if (e) pick(e.id); }
      if (num.error) env.ui.toast(num.error, { kind: 'error', key: 'numpick' });
      else if (num.hint) env.ui.toast(num.hint, { key: 'numpick' });
      if (num.mine) return num.handled;
      for (const v of views) if (v.run && v.run(action, ctx)) return true;
      return false;
    },
  };
}
