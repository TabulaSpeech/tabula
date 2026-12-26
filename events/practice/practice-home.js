// Practice on your own: Practice home, #/practice. One card with the last piece and event and one solid "Start
// practice"; "Recent runs" (3 rows at most); a "Pieces" row; and a "⋯" menu with All runs, Time myself in a round,
// Save my season file and Delete my practice data. Until the first saved run, one line says where the runs are kept.
// No back link: the header's My day is the way out.
// Start goes to the draft's room, else the last event, else a sheet of events.
// The builder at the top is pure (Node tests call it); createPracticeHome does the DOM.
import { escapeHtml as esc } from '../../core/sheets.js';
import { openSheet } from '../../core/sheet.js';
import { createMenu } from '../../core/menu.js';
import { icon, iconButton } from '../js/icons.js';
import { currentVersion } from './practice-api.js';
import { practiceHash } from './practice-routes.js';
import { runRowHtml, homeSub, openRunSheet } from './practice-runs-view.js';
import { STORED_LINE } from './practice-room.js';
import { openSeasonSheet } from './practice-season.js';

// The most recent runs home shows.
export const HOME_ROWS = 3;

// Practice home as HTML text. m: { last: { event: { short, name }, piece, version } | null, runs (newest first, at
// most HOME_ROWS), names (runNames), firstRun (true until the first saved run) }.
export function homeHtml(m) {
  const card = m.last
    ? `<div class="pr-home-card"><p class="pr-home-what">${esc(m.last.piece ? m.last.piece.label : m.last.event.name)}</p>
        <p class="muted">${esc([m.last.event.short, m.last.version ? m.last.version.label : ''].filter(Boolean).join(' · '))}</p>
        <button class="b primary pr-start" type="button" id="pr-start" data-ph="start">${icon('play', 20)}Start practice</button></div>`
    : `<div class="pr-home-card"><p class="pr-home-what">Practice a piece on your own.</p>
        <button class="b primary pr-start" type="button" id="pr-start" data-ph="start">${icon('play', 20)}Start practice</button></div>`;
  const runs = m.runs.length ? `<section class="pr-group" aria-labelledby="pr-recent-h"><h2 id="pr-recent-h">Recent runs</h2>
      <ul class="pr-list">${m.runs.slice(0, HOME_ROWS).map((r) => runRowHtml(r, m.names, homeSub)).join('')}</ul></section>` : '';
  return `<div class="screen-head pr-head"><h1 id="screen-title" tabindex="-1">Practice</h1>
      ${iconButton('ellipsis', 'More practice actions', 'iconbtn pr-more', 'id="pr-home-more"')}</div>
    ${card}
    ${m.firstRun ? `<p class="muted pr-stored">${esc(STORED_LINE)}</p>` : ''}
    ${runs}
    <ul class="pr-list pr-shelf-link"><li class="pr-row"><a class="pr-piece" href="${practiceHash('pieces')}"><span class="pr-run-main">Pieces</span>
      <span class="pr-run-sub">Your scripts and their versions</span><span class="pr-run-time">${icon('chevron-right')}</span></a></li></ul>`;
}

// ---------- DOM ----------
// shared: practice-screen.js. room: the room (createPracticeRoom), for Delete my practice data.
export function createPracticeHome(shared, room) {
  const { env, practice, drafts } = shared;
  const $ = (s) => env.el.querySelector(s);
  let menu = null;
  let sheet = null;

  // The last piece and event: the draft's when it holds time, else the last run's, else the draft's, else none.
  function last() {
    const d = drafts.draft();
    const runs = practice.recentRuns(1);
    const src = d && (d.timing.run || d.timing.usedMs > 0) ? d : runs[0] || d;
    if (!src || !shared.eventOf(src.event)) return null;
    const piece = src.pieceId ? practice.piece(src.pieceId) : null;
    const version = piece ? piece.versions.find((v) => v.id === src.versionId) || currentVersion(piece) : null;
    return { event: shared.eventOf(src.event), eventId: src.event, piece, version };
  }

  function draw() {
    if (menu) { menu.destroy(); menu = null; }
    env.el.innerHTML = homeHtml({ last: last(), runs: practice.recentRuns(HOME_ROWS), names: shared.names(), firstRun: !practice.allRuns().length });
    menu = createMenu($('#pr-home-more'), { items: menuItems, label: 'More practice actions', escLayer: env.ui.escLayer, align: 'end' });
  }

  function menuItems() {
    return [
      { label: 'All runs', run: () => { location.hash = practiceHash('runs'); } },
      { label: 'Time myself in a round', run: () => startPractice($('#pr-home-more'), true) },
      { label: 'Save my season file', run: () => openSeasonSheet(shared, $('#pr-home-more')) },
      { label: 'Delete my practice data', danger: true, run: removeAll },
    ];
  }

  // Start: the draft's room, else the last event's, else pick an event in a sheet. speakerView: open the speaker view.
  function startPractice(opener, speakerView) {
    const d = drafts.draft();
    const l = last();
    const ev = d && shared.eventOf(d.event) ? d.event : l ? l.eventId : null;
    if (ev) { shared.pending.speaker = Boolean(speakerView); location.hash = practiceHash('room', ev); return; }
    sheet = openSheet({
      title: 'Pick the event',
      className: 'pr-ev-sheet',
      escLayer: env.ui.escLayer,
      behind: 'header, main',
      opener,
      keys: false,
      render(el) {
        el.innerHTML = `<ul class="pk-list pr-ev-list">${shared.events().map((e) => `<li class="pk-row"><button class="pk-pick pr-ev" type="button" data-ev="${esc(e.id)}">
          <span class="pk-name">${esc(e.name)} <span class="muted pk-code">${esc(e.short)}</span></span><span class="pr-run-time">${esc(e.time)}</span></button></li>`).join('')}</ul>`;
        el.addEventListener('click', (e) => {
          const b = e.target.closest('[data-ev]');
          if (!b) return;
          sheet.close(false);
          shared.pending.speaker = Boolean(speakerView);
          location.hash = practiceHash('room', b.dataset.ev);
        });
      },
      onClose() { sheet = null; },
    });
  }

  async function removeAll() {
    const ok = await env.ui.ask({ title: 'Delete my practice data?', body: ["This deletes all your pieces and runs from this device, including the one in the practice room. You can't undo it.", 'To keep your pieces and saved runs, save your season file first.'],
      buttons: [{ label: 'Cancel', value: false }, { label: 'Delete practice data', value: true, kind: 'danger' }], cancelValue: false });
    if (!ok) return;
    room.forget();
    drafts.clearDraft();
    if (!practice.clearPractice()) { env.ui.toast('Practice data was not deleted. The device storage is blocked.', { kind: 'error', key: 'pr-clear' }); draw(); return; }
    draw();
    env.ui.toast('Practice data deleted from this device.', { key: 'pr-clear' });
    $('#screen-title').focus();
  }

  function onClick(e) {
    const s = e.target.closest('[data-ph="start"]');
    if (s) { startPractice(s, false); return; }
    const r = e.target.closest('button[data-run]');
    if (r) sheet = openRunSheet(shared, r.dataset.run, () => practice.recentRuns(HOME_ROWS), () => $(`button[data-run="${CSS.escape(r.dataset.run)}"]`) || $('#screen-title'), () => { sheet = null; draw(); });
  }

  return {
    show() { draw(); env.el.addEventListener('click', onClick); $('#screen-title').focus(); },
    hide() { env.el.removeEventListener('click', onClick); if (menu) { menu.destroy(); menu = null; } if (sheet && sheet.isOpen()) sheet.close(false); sheet = null; },
    refresh: draw,
  };
}
