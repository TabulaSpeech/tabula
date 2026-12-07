// Speech Events step S2 (docs/events/EXPERIENCE.md §7): the History screen, #/history. One row per round; a Filter
// chip opens a sheet with the event type and tournament filters; an Export button opens a sheet with Copy as TSV or
// Download CSV (codes only unless the judge turns on names and comments). Delete lives in the round's own
// "Room options" menu (room-screen.js), not on the row: one control per row.
// Under 820 px the rounds are a list grouped by day; from 820 px up they are a table. Both are drawn and CSS shows one
// (history.css), so a phone turned sideways needs no redraw.
// The rules are in history.js; the builders at the top are pure (Node tests call them); createHistoryScreen does the
// DOM. The sheets are core/sheet.js.
import { escapeHtml as esc } from '../../core/sheets.js';
import { openSheet } from '../../core/sheet.js';
import { icon, iconButton } from './icons.js';
import { statusPillHtml } from './status-pill.js';
import { downloadFile } from '../../core/store.js';
import { historyRows, filterChoices, filterRows, historyColumns, exportTable, toTSV, toCSV, csvName, roundCount, rowTitle, historyGroups, filterLabel,
  readExportKind, saveExportKind } from './history.js';
import { dayOf } from './rooms.js';
import { routeHash } from './routes.js';
import { rowHref } from './round-links.js';
import { ROOM_WORDS, ROOM_SHORT_WORDS, saysCommentsOpen } from './state-words.js';

const option = (value, label, picked) => `<option value="${esc(value)}"${value === picked ? ' selected' : ''}>${esc(label)}</option>`;

// The state as the same kind of pill My day uses (design review §2.11), with "Comments open" as a second pill only
// when it is true and the state word does not already say it. A word always goes with the look.
// Top 10 #4, D2-A: in-progress states are a quiet tint, a fully copied round is green with a check; never solid.
// The look is set per state id; the row carries the word from state-words.js, so the map is keyed by that word.
const PILL_OF = { judging: ['live', 'circle-dashed'], ranking: ['live', 'list-ordered'], review: ['live', 'copy'], done: ['ok', 'circle-check'] };
const STATE_PILL = Object.freeze(Object.fromEntries(Object.entries(PILL_OF).map(([id, look]) => [ROOM_WORDS[id], look])));
const stateHtml = (row) => { const [tone, ic] = STATE_PILL[row.state] || ['', '']; return statusPillHtml(tone, row.state, ic) + (row.commentsOpen && !saysCommentsOpen(row.state) ? ' ' + statusPillHtml('caution', 'Comments open') : ''); };

// One cell of the table as HTML text. The round cell is the row's one control (a click anywhere on the row opens the
// round too). The event is plain text: its type page opens from the round's "About this event".
function cellHtml(row, key) {
  if (key === 'round') return `<a href="${esc(rowHref(row))}">${esc(row.round || 'Untitled round')}</a>`;
  if (key === 'state') return stateHtml(row);
  return esc(row[key]);
}

// The empty state: no rounds at all, or none that match the filter (then one way out).
export function historyEmptyHtml(noRoundsAtAll) {
  return noRoundsAtAll ? '<p class="muted" id="hist-empty">No rounds yet.</p>'
    : '<p class="muted" id="hist-empty"><span>No rounds match.</span> <button class="b quiet hist-clear-link" type="button" data-clear>Clear filter</button></p>';
}

// The table as HTML text (820 px and up). rows: historyRows(...) after the filter; columns: historyColumns(...).
export function historyTableHtml(rows, columns, noRoundsAtAll) {
  if (!rows.length) return historyEmptyHtml(noRoundsAtAll);
  return `<table class="hist-table"><caption class="sr-only">Your rounds, newest first</caption>
    <thead><tr>${columns.map((c) => `<th scope="col">${esc(c.label)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map((r) => `<tr data-id="${esc(r.id)}" data-href="${esc(rowHref(r))}">${columns.map((c) => `<td data-col="${c.key}">${cellHtml(r, c.key)}</td>`).join('')}</tr>`).join('')}</tbody>
  </table>`;
}

// The full words a row says, for its accessible name: "HI · Round 2, Example Invitational, Comments open".
export function rowName(r) {
  const extra = r.commentsOpen && !saysCommentsOpen(r.state) ? ', comments open' : '';
  return [rowTitle(r), r.tournament || r.eventName, r.state + extra].filter(Boolean).join(', ');
}

// One list row: a single link to the round. Line 1 (bold, never cut) and line 2 (the tournament, muted, cut with an
// ellipsis); on the right the state word and a chevron. Green only for the done state. A narrow phone shows the short
// word; the long word stays in the accessible name.
function listRowHtml(r) {
  const id = r.stateId || 'setup';
  const short = ROOM_SHORT_WORDS[id] || r.state;
  return `<li><a class="hist-row" href="${esc(rowHref(r))}" aria-label="${esc(rowName(r))}">`
    + `<span class="hist-row-main"><span class="hist-row-title">${esc(rowTitle(r))}</span><span class="hist-row-sub">${esc(r.tournament || r.eventName || '')}</span></span>`
    + `<span class="hist-row-state${id === 'done' ? ' is-done' : ''}"><span class="hist-word-long">${esc(r.state)}</span><span class="hist-word-short">${esc(short)}</span></span>`
    + `${icon('chevron-right', 20)}</a></li>`;
}

// The list as HTML text (under 820 px), grouped by day under a date header.
export function historyListHtml(rows, noRoundsAtAll) {
  if (!rows.length) return historyEmptyHtml(noRoundsAtAll);
  return `<div class="hist-list">${historyGroups(rows).map((g) => `<h2 class="hist-day">${esc(g.label)}</h2><ul class="hist-rows">${g.rows.map(listRowHtml).join('')}</ul>`).join('')}</div>`;
}

// The Filter chip: quiet with the word "Filter"; solid with its value and a × to clear when a filter is set.
export function filterChipHtml(label) {
  if (!label) return '<button class="chip hist-filter" type="button" id="hist-filter" aria-haspopup="dialog">Filter</button>';
  return `<span class="hist-chip-set"><button class="chip hist-filter is-set" type="button" id="hist-filter" aria-haspopup="dialog" aria-label="${esc('Filter: ' + label)}">${esc(label)}</button>`
    + `${iconButton('x', 'Clear filter', 'hist-chip-x', 'data-clear')}</span>`;
}

// The whole screen as HTML text. filter: { eventId, tournament }.
export function historyHtml(allRows, filter) {
  const f = filter || {};
  const rows = filterRows(allRows, f);
  const none = !allRows.length;
  const label = filterLabel(f, filterChoices(allRows));
  // Hide what cannot work: no rounds at all means nothing to filter or export; no rounds shown means nothing to export.
  const tools = none ? '' : `<div class="hist-bar">
      <p class="muted hist-count" id="hist-count" role="status">${roundCount(rows.length)}</p>
      ${filterChipHtml(label)}
      ${rows.length ? `<button class="b hist-export-btn" type="button" id="hist-export" aria-haspopup="dialog">Export</button>` : ''}
    </div>`;
  const body = rows.length ? historyListHtml(rows, none) + historyTableHtml(rows, historyColumns(rows, f), none) : historyEmptyHtml(none);
  return `<div class="screen-head hist-head"><h1 id="screen-title" tabindex="-1">History</h1>${tools}</div>
  <p class="hist-season"><a href="#/season">My season</a></p>
  <div class="hist-wrap" id="hist-table">${body}</div>`;
}

// The Filter sheet's body as HTML text. draft: the filter being chosen; choices: filterChoices(rows).
export function filterSheetHtml(draft, choices) {
  const d = draft || {};
  return `<label class="field"><span>Event</span><select id="hist-event">${option('', 'All events', d.eventId || '')}${choices.events.map((e) => option(e.id, e.label, d.eventId)).join('')}</select></label>
    <label class="field"><span>Tournament</span><select id="hist-tour">${option('', 'All tournaments', d.tournament || '')}${choices.tournaments.map((t) => option(t, t, d.tournament)).join('')}</select></label>`;
}

// The Export sheet's body as HTML text. kind: 'tsv' | 'csv' (remembered). The names switch always starts off: a
// judge shares student names and comments only by choosing to, each time.
export function exportSheetHtml(kind) {
  const k = kind === 'csv' ? 'csv' : 'tsv';
  const opt = (v, text) => `<label class="seg-opt"><input type="radio" name="hist-kind" value="${v}"${k === v ? ' checked' : ''}>${text}</label>`;
  return `<fieldset class="hist-kind"><legend class="sr-only">Export as</legend><div class="seg">${opt('tsv', 'Copy as TSV')}${opt('csv', 'Download CSV')}</div></fieldset>
    <label class="tick hist-switch"><input type="checkbox" role="switch" id="hist-private" aria-describedby="hist-private-help"> Include names and comments</label>
    <p class="field-help" id="hist-private-help">Codes only, unless you turn this on.</p>`;
}

// The Export sheet's one primary follows the choice.
export const exportGoHtml = (kind) => (kind === 'csv' ? icon('download') + 'Download CSV' : icon('copy') + 'Copy as TSV');
export const showLabel = (n) => 'Show ' + roundCount(n);

// env: { el, ui, data, now, rooms(), store? (the app store), storage? (a getItem / setItem stand-in, for tests) }.
export function createHistoryScreen(env) {
  let filter = { eventId: '', tournament: '' };
  let sheet = null;
  const $ = (s) => env.el.querySelector(s);
  const allRows = () => historyRows(env.rooms(), env.data.events);
  // The export kind goes through the app's store (writer lock, journal, failed-save toast) when there is one.
  const storage = () => {
    if (env.storage) return env.storage;
    if (env.store && typeof env.store.get === 'function') return { getItem: (k) => env.store.get(k, null), setItem: (k, v) => env.store.set(k, v) };
    try { return globalThis.localStorage || null; } catch { return null; }
  };

  function draw(focusSel) {
    const rows = allRows();
    // A filter value no round has any more (the last one was deleted) falls back to all.
    const ch = filterChoices(rows);
    if (filter.eventId && !ch.events.some((e) => e.id === filter.eventId)) filter.eventId = '';
    if (filter.tournament && !ch.tournaments.includes(filter.tournament)) filter.tournament = '';
    env.el.innerHTML = historyHtml(rows, filter);
    const f = focusSel && ($(focusSel) || $('#screen-title'));
    if (f) f.focus();
  }

  // The export table for the rounds shown now.
  function table(withPrivate) {
    const ids = filterRows(allRows(), filter).map((r) => r.id);
    return exportTable(env.rooms(), env.data.events, ids, { names: withPrivate, comments: withPrivate });
  }

  async function copyTsv(withPrivate) {
    const t = table(withPrivate);
    if (t.length < 2) { env.ui.toast('There is nothing to copy yet.', { key: 'hist' }); return; }
    try {
      await navigator.clipboard.writeText(toTSV(t));
      env.ui.toast('Copied ' + (t.length - 1) + (t.length === 2 ? ' line' : ' lines') + '.', { key: 'hist' });
    } catch (err) {
      console.warn('Speech Events: the copy did not work.', err);
      env.ui.toast('The copy did not work in this browser. Use Download CSV.', { kind: 'error', key: 'hist' });
    }
  }
  function downloadCsv(withPrivate) {
    const t = table(withPrivate);
    if (t.length < 2) { env.ui.toast('There is nothing to download yet.', { key: 'hist' }); return; }
    downloadFile(csvName(dayOf(env.now())), toCSV(t), 'text/csv');
    env.ui.toast('The CSV file is in your downloads.', { key: 'hist' });
  }

  // The count is rebuilt with the screen, so it is also announced once (a new live region is not reliably read).
  function setFilter(next, focusSel) {
    filter = { eventId: next.eventId || '', tournament: next.tournament || '' };
    draw(focusSel);
    if (env.ui && env.ui.announce) env.ui.announce(roundCount(filterRows(allRows(), filter).length) + '.');
  }

  // ---- the Filter sheet: the two selects, Clear, and a live "Show N rounds" ----
  function openFilter() {
    const rows = allRows();
    const choices = filterChoices(rows);
    let draft = Object.assign({}, filter);
    sheet = openSheet({
      title: 'Filter', escLayer: env.ui && env.ui.escLayer, opener: () => $('#hist-filter'), className: 'hist-sheet', keys: false, focus: '#hist-event',
      onClose: () => { sheet = null; },
      render(body) {
        body.innerHTML = filterSheetHtml(draft, choices);
        body.addEventListener('change', (e) => {
          if (e.target.id === 'hist-event') draft.eventId = e.target.value;
          if (e.target.id === 'hist-tour') draft.tournament = e.target.value;
          update();
        });
      },
      renderFoot(foot) {
        foot.innerHTML = `<div class="hist-sheet-acts"><button class="b quiet" type="button" id="hist-filter-clear">Clear</button>`
          + `<button class="b primary" type="button" id="hist-show"${filterRows(rows, draft).length ? '' : ' disabled'}>${esc(showLabel(filterRows(rows, draft).length))}</button></div>`;
        foot.querySelector('#hist-filter-clear').addEventListener('click', () => {
          draft = { eventId: '', tournament: '' };
          for (const s of sheet.el.querySelectorAll('select')) s.value = '';
          update();
        });
        foot.querySelector('#hist-show').addEventListener('click', () => {
          const s = sheet; s.close(false); setFilter(draft, '#hist-filter');
        });
      },
    });
    function update() {
      const b = sheet && sheet.el.querySelector('#hist-show');
      // Hide what cannot work: a choice with no rounds cannot be shown.
      const count = filterRows(rows, draft).length;
      if (b) { b.textContent = showLabel(count); b.disabled = !count; }
    }
  }

  // ---- the Export sheet: TSV or CSV (remembered), the names switch (always starts off), one primary ----
  function openExport() {
    let kind = readExportKind(storage());
    sheet = openSheet({
      title: 'Export', escLayer: env.ui && env.ui.escLayer, opener: () => $('#hist-export'), className: 'hist-sheet', keys: false, focus: 'input[name="hist-kind"]:checked',
      onClose: () => { sheet = null; },
      render(body) {
        body.innerHTML = exportSheetHtml(kind);
        body.addEventListener('change', (e) => {
          if (e.target.name !== 'hist-kind') return;
          kind = e.target.value === 'csv' ? 'csv' : 'tsv';
          saveExportKind(storage(), kind);
          const b = sheet && sheet.el.querySelector('#hist-go');
          if (b) b.innerHTML = exportGoHtml(kind);
        });
      },
      renderFoot(foot) {
        foot.innerHTML = `<div class="hist-sheet-acts"><button class="b primary" type="button" id="hist-go">${exportGoHtml(kind)}</button></div>`;
        foot.querySelector('#hist-go').addEventListener('click', () => {
          const withPrivate = Boolean(sheet && sheet.el.querySelector('#hist-private').checked);
          sheet.close();
          if (kind === 'csv') downloadCsv(withPrivate); else copyTsv(withPrivate);
        });
      },
    });
  }

  let showing = false;

  function onClick(e) {
    const t = e.target.closest ? e.target : null;
    if (!t) return;
    if (t.closest('#hist-filter')) { openFilter(); return; }
    if (t.closest('#hist-export')) { openExport(); return; }
    if (t.closest('[data-clear]')) { setFilter({}, '#hist-filter'); return; }
    // A click on a table row itself (not on its link) opens the round. The round link stays the keyboard path.
    const row = t.closest('tr[data-id]');
    if (row && !t.closest('a, button, input, select, label')) location.hash = row.dataset.href || routeHash('round', row.dataset.id); // a copied round opens Review (round-links.js)
  }

  return {
    scope: 'history',
    show() {
      showing = true;
      env.el.addEventListener('click', onClick);
      draw('#screen-title');
    },
    hide() {
      showing = false;
      if (sheet) { sheet.close(false); sheet = null; }
      env.el.removeEventListener('click', onClick);
    },
    // After a delete's Undo (from the round's menu), the list redraws in place, but only while History shows.
    refresh() { if (!showing) return; if (sheet) { sheet.close(false); sheet = null; } draw('#screen-title'); },
  };
}
