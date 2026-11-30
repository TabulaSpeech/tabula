// My season: the "Save my season file" part of Settings, Data, and the My season page (#/season, reached from
// History). The file holds this device's Speech Events rounds, codes only unless the judge ticks the box. The rules
// are in season.js; the file's shape is core/season-file.js. The builders are pure (Node tests call them);
// createSeasonScreen does the DOM.
import { escapeHtml as esc } from '../../core/sheets.js';
import { downloadFile } from '../../core/store.js';
import { build, fileName, parse, mergeRounds, appLabel, SeasonFileError, MAX_FILE_CHARS } from '../../core/season-file.js';
import { dayOf } from '../js/rooms.js';
import { statusPillHtml } from '../js/status-pill.js';
import { foldSummaryHtml, foldValueHtml } from '../js/fold.js';
import { APP, speechSeasonRounds, seasonCounts, groupByTournament } from './season.js';

// The Settings, Data part as HTML text: the button, the tick, and one line of help.
export const seasonSaveHtml = () => `<h3>Season file</h3>
    <div class="set-row"><button class="b" type="button" id="set-season">Save my season file</button>
      <label class="tick"><input type="checkbox" id="set-season-comments"> Include names and comments</label></div>
    <p class="field-help">Codes only, unless you tick the box. Open it in My season, from History.</p>`;

// Save the season file to the downloads. env: { rooms(), data, now(), ui }. Returns the file object, or null when
// there is no round to save.
export function saveSeasonFile(env, includeComments) {
  const rounds = speechSeasonRounds(env.rooms(), env.data.events, { includeComments });
  if (!rounds.length) { env.ui.toast('There are no rounds to save yet.', { key: 'season' }); return null; }
  const now = env.now();
  const file = build(rounds, { app: APP, now, includeComments: Boolean(includeComments) });
  downloadFile(fileName(APP, dayOf(now)), JSON.stringify(file, null, 2), 'application/json');
  env.ui.toast('The season file is in your downloads.', { key: 'season' });
  return file;
}

// ---------- the My season page, #/season ----------
// This device's Speech Events rounds plus any season files the judge opens, merged by date. Read-only. Opened files
// stay in this page's memory: leaving the page or reloading drops them. Nothing is written to storage.

const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many || one + 's');
// "Nov 14" or "Nov 14, 2025" style dates are left to the judge's eye: the file's YYYY-MM-DD is shown as it is, so the
// same date reads the same in both apps and in the file.
const range = (g) => (g.first === g.last ? g.first : g.first + ' to ' + g.last);

// The head block: the summary line, the app split when more than one app, and the main action.
export function seasonHeadHtml(counts, opened, error) {
  const sum = counts.rounds
    ? `<strong>${esc(plural(counts.rounds, 'round'))}</strong> · ${esc(plural(counts.byTournament.length, 'tournament'))} · ${esc(plural(counts.byEvent.length, 'event'))}`
    : 'No rounds yet.';
  const apps = counts.apps.length > 1 ? `<p class="muted sea-apps">${counts.apps.map((a) => esc(a.label + ' ' + a.n)).join(' · ')}</p>` : '';
  const err = error ? `<p class="sea-error" role="alert">${statusPillHtml('err', 'Not opened', 'circle-alert')} ${esc(error)}</p>` : '';
  return `<div class="sea-head">
    <p class="sea-sum" id="sea-sum" tabindex="-1">${sum}</p>${apps}
    <div class="set-row"><button class="b" type="button" id="sea-open">Open a season file</button>
      <input type="file" id="sea-file" accept=".json,application/json" hidden></div>
    <p class="field-help">Rounds on this device, plus season files you open. Opened files stay on this page only.</p>
    ${err}${openedHtml(opened)}
  </div>`;
}

// The opened files: a short list, folded once there are more than 2.
export function openedHtml(opened) {
  const list = opened || [];
  if (!list.length) return '';
  const items = `<ul class="sea-files">${list.map((f, i) => `<li><span>${esc(appLabel(f.app))} · ${esc(f.savedAt ? f.savedAt.slice(0, 10) : 'no date')} · ${esc(plural(f.rounds.length, 'round'))}</span>`
    + `<button class="b small quiet" type="button" data-unopen="${i}" aria-label="${esc('Remove ' + (f.name || appLabel(f.app) + ' file') + ' from this page')}">Remove</button></li>`).join('')}</ul>`;
  if (list.length <= 2) return items;
  return `<details class="fold sea-files-fold">${foldSummaryHtml('Opened files', foldValueHtml(String(list.length)))}${items}</details>`;
}

const countList = (title, rows) => `<div class="sea-count"><h3>${esc(title)}</h3><ul>${rows.map((r) => `<li><span>${esc(r.label)}</span><span class="muted">${r.n}</span></li>`).join('')}</ul></div>`;

// Counts per event and per tournament, folded.
export const countsHtml = (counts) => (counts.rounds
  ? `<details class="fold sea-counts">${foldSummaryHtml('<h2>Counts</h2>')}<div class="sea-count-grid">${countList('By event', counts.byEvent)}${countList('By tournament', counts.byTournament)}</div></details>`
  : '');

// One round row. mixed: the page holds rounds from both apps, so each row says which app it came from.
function roundHtml(r, mixed) {
  const bits = [r.date, r.event, [r.round, r.flight ? 'Flight ' + r.flight : ''].filter(Boolean).join(' · '), r.level, r.competitors ? plural(r.competitors, 'competitor') : ''].filter(Boolean);
  const ranks = r.myRanks && r.myRanks.length
    ? `<details class="sea-ranks"><summary>My ranks</summary><ol>${r.myRanks.map((c) => `<li>${esc(c)}</li>`).join('')}</ol></details>` : '';
  return `<li class="sea-round"><div class="sea-line"><span>${esc(bits.join(' · '))}</span>`
    + `${mixed ? ' ' + statusPillHtml('outline', appLabel(r.app)) : ''}${r.state ? ' ' + statusPillHtml('', r.state) : ''}</div>${ranks}</li>`;
}

// The rounds, one fold per tournament, newest first.
export function groupsHtml(groups, mixed) {
  if (!groups.length) return '';
  return `<h2 class="sea-h">Tournaments</h2><div class="sea-groups">${groups.map((g) => `<details class="fold sea-group">`
    + foldSummaryHtml(esc(g.tournament), foldValueHtml(range(g) + ' · ' + plural(g.rounds.length, 'round')))
    + `<ul class="sea-list">${g.rounds.map((r) => roundHtml(r, mixed)).join('')}</ul></details>`).join('')}</div>`;
}

// Save a combined file, folded last. The names box shows only when every opened file holds names and comments.
export function combinedHtml(rounds, opened) {
  if (!rounds) return '';
  const canComments = (opened || []).every((f) => f.includesComments);
  return `<details class="fold sea-save">${foldSummaryHtml('<h2>Save a combined file</h2>')}
    <div class="set-row"><button class="b" type="button" id="sea-save">Save combined file</button>
      ${canComments ? '<label class="tick"><input type="checkbox" id="sea-save-comments"> Include names and comments</label>' : ''}</div>
    <p class="field-help">${canComments ? 'Codes only, unless you tick the box.' : 'Codes only. An opened file has no names or comments.'}</p></details>`;
}

// The whole page as HTML text. v: { rounds (merged), opened, error }.
export function seasonHtml(v) {
  const rounds = v.rounds || [];
  const counts = seasonCounts(rounds);
  const mixed = new Set(rounds.map((r) => r.app)).size > 1;
  return `<div class="screen-head"><h1 id="screen-title" tabindex="-1">My season</h1></div>
  ${seasonHeadHtml(counts, v.opened, v.error)}
  ${countsHtml(counts)}
  ${groupsHtml(groupByTournament(rounds), mixed)}
  ${combinedHtml(rounds.length, v.opened)}`;
}

// env: { el, ui, data, now, rooms() }.
export function createSeasonScreen(env) {
  const $ = (s) => env.el.querySelector(s);
  let opened = []; // [{ name, app, savedAt, includesComments, rounds }], memory only
  let error = '';
  let shown = false;
  let visit = 0; // goes up on each hide, so a read that finishes after the judge left is dropped
  // This device's rounds go through the same clean-up as a file's, so opening this device's own file shows each round once.
  const local = (withComments) => build(speechSeasonRounds(env.rooms(), env.data.events, { includeComments: withComments }), { app: APP, includeComments: withComments }).rounds;
  const merged = (withComments) => mergeRounds(local(withComments), ...opened.map((f) => (withComments ? f.rounds : f.rounds.map(({ comments, ...r }) => r))));

  function draw(focusSel) {
    env.el.innerHTML = seasonHtml({ rounds: merged(false), opened, error });
    const f = focusSel && $(focusSel);
    if (f) f.focus();
  }

  async function openFile(input) {
    const file = input.files && input.files[0];
    input.value = '';
    if (!file) return;
    const at = visit;
    let text = null;
    // The size is checked before the read, so a huge file picked by mistake never fills the memory.
    const tooBig = Number(file.size) > MAX_FILE_CHARS;
    if (!tooBig) { try { text = await file.text(); } catch { text = null; } }
    if (!shown || at !== visit) return;
    try {
      if (tooBig) throw new SeasonFileError('This file is too big to be a season file.');
      if (text == null) throw new SeasonFileError('This file could not be read.');
      const p = parse(text);
      opened = opened.concat([Object.assign({ name: String(file.name || '').slice(0, 80) }, p)]);
      error = '';
      draw('#sea-sum');
      env.ui.toast('Opened ' + plural(p.rounds.length, 'round') + ' from ' + appLabel(p.app) + '.', { key: 'season' });
    } catch (err) {
      error = err instanceof SeasonFileError ? err.message : 'This file could not be read.';
      draw('#sea-open');
    }
  }

  function saveCombined() {
    const box = $('#sea-save-comments');
    const withComments = Boolean(box && box.checked);
    const rounds = merged(withComments);
    if (!rounds.length) { env.ui.toast('There are no rounds to save yet.', { key: 'season' }); return; }
    const now = env.now();
    downloadFile(fileName(APP, dayOf(now)), JSON.stringify(build(rounds, { app: APP, now, includeComments: withComments }), null, 2), 'application/json');
    env.ui.toast('The combined season file is in your downloads.', { key: 'season' });
  }

  function onClick(e) {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.id === 'sea-open') { $('#sea-file').click(); return; }
    if (t.id === 'sea-save') { saveCombined(); return; }
    if (t.dataset.unopen != null) {
      opened = opened.filter((_, i) => i !== Number(t.dataset.unopen));
      error = '';
      draw('#sea-open');
    }
  }
  function onChange(e) { if (e.target.id === 'sea-file') return openFile(e.target); }

  return {
    scope: 'season',
    show() {
      shown = true;
      env.el.addEventListener('click', onClick);
      env.el.addEventListener('change', onChange);
      draw('#screen-title');
    },
    hide() {
      shown = false; visit++;
      opened = []; error = ''; // opened files live only while the page shows
      env.el.removeEventListener('click', onClick);
      env.el.removeEventListener('change', onChange);
    },
  };
}
