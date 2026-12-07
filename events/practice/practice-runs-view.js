// Practice on your own: the saved runs. #/practice/runs lists them by day (Today, Yesterday, then the date); a tap on a
// row opens one run in the shared sheet (core/sheet.js): its date, version, time on the limit, an over or under line,
// the sections as time ranges, and the note. Practice home uses the same row for its recent runs.
// The builders at the top are pure (Node tests call them); createRunsView and openRunSheet do the DOM.
// There is no tally anywhere: no number of runs, no streak, no sum and no mean. A run never shows selfFilmed.
import { escapeHtml as esc } from '../../core/sheets.js';
import { openSheet } from '../../core/sheet.js';
import { createMenu } from '../../core/menu.js';
import { icon, iconButton } from '../js/icons.js';
import { statusPillHtml } from '../js/status-pill.js';
import { clockText } from '../js/timer.js';
import { dayOf } from '../js/rooms.js';
import { NOTE_MAX, sectionsOf, runLimit, currentVersion } from './practice-api.js';

const DAY_MS = 86400000;
// The runs newest first (the store keeps them in the order they were saved).
export const newestFirst = (runs) => (runs || []).slice().sort((a, b) => b.startedAt - a.startedAt);
const secOf = (ms) => Math.floor(Math.max(0, Number(ms) || 0) / 1000);

// "Mon, Dec 1" for a time in ms.
export const dateText = (t) => new Date(t).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
// "4:05 PM".
export const hourText = (t) => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

// The runs in day groups, newest first: [{ key, title: 'Today' | 'Yesterday' | 'Mon, Dec 1', runs }].
export function groupRuns(runs, now) {
  const today = dayOf(now), yesterday = dayOf(now - DAY_MS);
  const groups = [];
  for (const r of (runs || []).slice().sort((a, b) => b.startedAt - a.startedAt)) {
    const key = dayOf(r.startedAt);
    let g = groups.find((x) => x.key === key);
    if (!g) { g = { key, title: key === today ? 'Today' : key === yesterday ? 'Yesterday' : dateText(r.startedAt), runs: [] }; groups.push(g); }
    g.runs.push(r);
  }
  return groups;
}

// What a run is called, and its version label. names: { pieceOf(id), eventOf(id) -> { short, name } | null }.
export function runNames(run, names) {
  const piece = run.pieceId ? names.pieceOf(run.pieceId) : null;
  const ev = names.eventOf(run.event) || { short: String(run.event || '').toUpperCase(), name: String(run.event || '').toUpperCase() };
  const version = piece && run.versionId ? (piece.versions || []).find((v) => v.id === run.versionId) || null : null;
  return { title: piece ? piece.label : ev.name, short: ev.short, eventName: ev.name, version: version ? version.label : '', piece, event: ev };
}

// One run row: one button. sub: the grey line under the title. The time is grey on the right.
export function runRowHtml(run, names, sub) {
  const n = runNames(run, names);
  return `<li class="pr-row"><button class="pr-run" type="button" data-run="${esc(run.id)}">
      <span class="pr-run-main">${esc(n.title)}</span>
      <span class="pr-run-sub">${esc(sub(n, run))}</span>
      <span class="pr-run-time">${esc(clockText(secOf(run.durationMs)))}</span></button></li>`;
}
// The line under a row on the runs page: the event and the version label.
export const runsPageSub = (n) => [n.short, n.version].filter(Boolean).join(' · ');
// The line under a row on Practice home: the date.
export const homeSub = (n, run) => dateText(run.startedAt);

// The runs page as HTML text. groups: groupRuns(...).
export function runsPageHtml(groups, names) {
  const body = groups.length
    ? groups.map((g) => `<section class="pr-group" aria-labelledby="pr-g-${esc(g.key)}"><h2 id="pr-g-${esc(g.key)}">${esc(g.title)}</h2>
        <ul class="pr-list">${g.runs.map((r) => runRowHtml(r, names, runsPageSub)).join('')}</ul></section>`).join('')
    : '<p class="muted">No saved runs yet. Save a run in the practice room and it shows here.</p>';
  return `<div class="screen-head pr-head"><a class="b quiet back" href="#/practice">${icon('chevron-left')}Practice</a>
      <h1 id="screen-title" tabindex="-1">Runs</h1></div>
    <div class="pr-runs" id="pr-runs">${body}</div>`;
}

// The over or under line of a run: over the limit is an error tint; inside it is plain words.
export function limitCueHtml(usedSec, limitSec) {
  if (!(limitSec > 0)) return '';
  if (usedSec > limitSec) return statusPillHtml('err', clockText(usedSec - limitSec) + ' over the limit', 'circle-alert');
  if (usedSec === limitSec) return statusPillHtml('outline', 'On the limit');
  return statusPillHtml('outline', clockText(limitSec - usedSec) + ' under the limit');
}

// The run sheet's body as HTML text. run: a saved run; names as runNames; event: the event file (for its limit).
export function runBodyHtml(run, names, event) {
  const n = runNames(run, names);
  const used = secOf(run.durationMs);
  const limit = runLimit(run, event);
  const parts = sectionsOf(run);
  // One section is the whole run (no marks): no list then.
  const ranges = parts.length > 1 ? `<h3 class="pr-rs-h">Sections</h3><ul class="pr-ranges">${parts.map((s) => `<li><span class="pr-range">${esc(clockText(secOf(s.fromMs)) + '–' + clockText(secOf(s.toMs)))}</span>${s.label ? ' ' + esc(s.label) : ''}</li>`).join('')}</ul>` : '';
  return `<div class="pr-rs">
    <p class="pr-rs-date">${esc(dateText(run.startedAt) + ' · ' + hourText(run.startedAt))}</p>
    <p class="pr-rs-what">${esc([n.short, n.version].filter(Boolean).join(' · '))}</p>
    <p class="pr-rs-time"><strong>${esc(clockText(used))}</strong>${limit ? ' of ' + esc(clockText(limit)) : ''}</p>
    <p class="pr-rs-cue">${limitCueHtml(used, limit)}</p>
    ${ranges}
    ${run.note ? `<h3 class="pr-rs-h">Note</h3><p class="pr-rs-note">${esc(run.note)}</p>` : ''}
  </div>`;
}

// ---------- DOM ----------
// shared: practice-screen.js (env, practice, names()). Open one run in the sheet. list: the runs Previous and Next
// walk through (newest first). opener: where focus goes back.
export function openRunSheet(shared, runId, list, opener, after) {
  const { env, practice } = shared;
  let id = runId;
  let menu = null;
  const ids = () => (list ? list() : newestFirst(practice.allRuns())).map((r) => r.id);
  const cur = () => practice.run(id);
  const dropMenu = () => { if (menu) { menu.destroy(); menu = null; } };
  const sheet = openSheet({
    items: [id],
    title: () => { const r = cur(); return r ? runNames(r, shared.names()).title : 'Run'; },
    className: 'pr-run-sheet',
    escLayer: env.ui.escLayer,
    behind: 'header, main',
    opener,
    keys: false, // Previous and Next are this sheet's own buttons
    render(el) { const r = cur(); el.innerHTML = r ? runBodyHtml(r, shared.names(), env.data.events.get(r.event)) : '<p class="muted">This run is gone.</p>'; },
    renderHead(el) {
      dropMenu();
      if (!cur()) return;
      el.innerHTML = iconButton('ellipsis', 'Run options', 'iconbtn pr-more', 'id="pr-run-more"');
      menu = createMenu(el.querySelector('#pr-run-more'), { items: menuItems, label: 'Run options', escLayer: env.ui.escLayer, align: 'end' });
    },
    renderFoot(el) {
      const list = ids();
      const at = list.indexOf(id);
      el.innerHTML = `<div class="pr-rs-foot"><button class="b quiet" type="button" data-rs="prev"${at > 0 ? '' : ' disabled'}>Previous</button>
        <button class="b quiet" type="button" data-rs="next"${at >= 0 && at < list.length - 1 ? '' : ' disabled'}>Next</button>
        <button class="b primary" type="button" data-rs="done">Done</button></div>`;
      el.querySelector('[data-rs="prev"]').addEventListener('click', () => move(-1));
      el.querySelector('[data-rs="next"]').addEventListener('click', () => move(1));
      el.querySelector('[data-rs="done"]').addEventListener('click', () => sheet.close());
    },
    onClose() { dropMenu(); if (after) after(); },
  });
  function move(d) {
    const list = ids();
    const at = list.indexOf(id);
    const next = list[at + d];
    if (!next) return;
    id = next;
    sheet.setItems([id], 0);
    sheet.refresh();
  }
  function menuItems() {
    const r = cur();
    if (!r) return [];
    const items = [{ label: 'Edit note', run: editNote }];
    const piece = r.pieceId ? practice.piece(r.pieceId) : null;
    if (piece && piece.versions.length > 1) items.push({ label: 'Move to another version', run: moveVersion });
    items.push({ label: 'Delete run', danger: true, run: remove });
    return items;
  }
  async function editNote() {
    const r = cur();
    if (!r) return;
    const txt = await env.ui.ask({ title: 'Edit note', input: { label: 'Note', value: r.note || '', maxLength: NOTE_MAX }, buttons: [{ label: 'Cancel', value: null }, { label: 'Save note', value: 'save', kind: 'primary' }] });
    if (txt == null || !sheet.isOpen()) return;
    if (!practice.updateRun(r.id, { note: txt })) { env.ui.toast('The note was not saved. The device storage is full or blocked.', { kind: 'error', key: 'pr-note' }); return; }
    sheet.refresh();
  }
  async function moveVersion() {
    const r = cur();
    const piece = r && r.pieceId ? practice.piece(r.pieceId) : null;
    if (!piece) return;
    const res = await env.ui.ask({ title: 'Move to another version', radios: { legend: 'Version', name: 'pr-move-version', options: piece.versions.slice().reverse().map((v) => ({ value: v.id, label: v.label })), value: r.versionId || (currentVersion(piece) || {}).id }, buttons: [{ label: 'Cancel', value: null }, { label: 'Move run', value: 'move', kind: 'primary' }] });
    if (!res || !res.choice || !sheet.isOpen()) return;
    const before = practice.updateRun(r.id, { versionId: res.choice });
    if (!before) { env.ui.toast('The run was not moved. The device storage is full or blocked.', { kind: 'error', key: 'pr-move' }); return; }
    sheet.refresh();
    env.ui.toast('Run moved.', { key: 'pr-move', action: { label: 'Undo', name: 'Undo: move run', run: () => { practice.putBackRun(before); if (sheet.isOpen()) sheet.refresh(); shared.refresh(); } } });
  }
  function remove() {
    const r = cur();
    if (!r) return;
    const gone = practice.removeRun(r.id);
    if (!gone) { env.ui.toast('The run was not deleted. The device storage is full or blocked.', { kind: 'error', key: 'pr-del' }); return; }
    sheet.close(false);
    env.ui.toast('Run deleted.', { key: 'pr-del', action: { label: 'Undo', name: 'Undo: delete run', run: () => { practice.putBackRun(gone); shared.refresh(); } } });
    const back = document.querySelector('#screen-title');
    if (back) back.focus();
  }
  return sheet;
}

// The runs page. shared: practice-screen.js.
export function createRunsView(shared) {
  const { env, practice } = shared;
  let sheet = null;
  function draw() {
    env.el.innerHTML = runsPageHtml(groupRuns(practice.allRuns(), env.now()), shared.names());
  }
  function onClick(e) {
    const b = e.target.closest('button[data-run]');
    if (!b) return;
    sheet = openRunSheet(shared, b.dataset.run, null, () => env.el.querySelector(`button[data-run="${CSS.escape(b.dataset.run)}"]`) || env.el.querySelector('#screen-title'), () => { sheet = null; draw(); });
  }
  return {
    show() { draw(); env.el.addEventListener('click', onClick); env.el.querySelector('#screen-title').focus(); },
    hide() { env.el.removeEventListener('click', onClick); if (sheet && sheet.isOpen()) sheet.close(false); sheet = null; },
    refresh: draw,
  };
}
