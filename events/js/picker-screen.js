// Speech Events step S3 (docs/events/EXPERIENCE.md §5.2): the type picker, #/pick, and its confirm sheet. A tap on an
// event opens the sheet: room, round (the last number plus one, editable), flight (A, B or none), level (prelim or
// elim) and tournament (from the day). "Paste the room" makes the ballot card and opens setup for it
// (#/start/<cardId>), where the paste box has focus; "Save for later" makes the card and goes back to My day.
// The rows are in picker.js (pure); the builders at the top are pure (Node tests call them); createPickerScreen does
// the DOM. The sheet is the shared detail sheet (core/sheet.js): a bottom sheet on phones, a dialog beside the row on
// wide screens.
// First paint is short: each event is one button (name, code, time). The plain line and the rule chips show only in
// search results. The event guide is on the type page (#/type/<id>), in the room's Room options menu and in the palette.
import { escapeHtml as esc } from '../../core/sheets.js';
import { openSheet } from '../../core/sheet.js';
import { icon } from './icons.js';
import { pickerRows, pickerSections, recentIds, todayEventIds } from './picker.js';
import { cardEventId, nextRoundLabel, FLIGHTS, LEVELS, ROOM_MAX } from './cards.js';
import { CUSTOM_EVENT } from './room.js';
import { routeHash } from './routes.js';
import { withRecentEvent } from './settings.js';
import { statusPillHtml } from './status-pill.js';
import { mountDebateHandoff } from './handoff.js';
import { mountPracticeRow } from '../practice/practice-row.js';

// One row: one button. The name, the short code in muted text, and the time chip on the right. full (a search hit)
// adds the plain line and the rule chips under the name. The chips are grey pills in normal case.
const chipsHtml = (chips) => (chips.length ? `<span class="pk-chips">${chips.map((c) => statusPillHtml('outline', c, '', { cls: 'pk-chip' })).join('')}</span>` : '');
const rowInner = (name, short, time, more) => `<span class="pk-name">${esc(name)} <span class="muted pk-code">${esc(short)}</span></span>
      ${time}${more}`;
const timeHtml = (t) => statusPillHtml('outline', t, '', { cls: 'pk-chip pk-time' });
const rowHtml = (r, full) => `<li class="pk-row">
    <button class="pk-pick" type="button" data-id="${esc(r.id)}">
      ${rowInner(r.name, r.short, timeHtml(r.time), full ? `<span class="pk-line">${esc(r.line)}</span>${chipsHtml(r.rules)}` : '')}
    </button></li>`;

// The list as HTML text. sections: pickerSections(...).
export function pickerListHtml(sections) {
  if (!sections.length) return '<p class="muted" id="pk-none">No match. Pick Custom event?</p>';
  let html = '', allShown = false, congressShown = false;
  for (const s of sections) {
    const group = s.id !== 'recent' && s.id !== 'results';
    if (group && !allShown) { html += '<h2 class="pk-all">All events</h2>'; allShown = true; }
    if (s.id === 'custom' && !congressShown) { html += congressHtml(); congressShown = true; }
    const H = group ? 'h3' : 'h2';
    const full = s.id === 'results';
    html += `<section class="pk-sec" aria-labelledby="pk-h-${esc(s.id)}"><${H} id="pk-h-${esc(s.id)}">${esc(s.title)}</${H}><ul class="pk-list">${s.rows.map((r) => rowHtml(r, full)).join('')}</ul></section>`;
  }
  if (allShown && !congressShown) html += congressHtml();
  return html;
}

// The Congress group (EXPERIENCE.md §5.2; step S6): a chamber is not a room round, so its row opens chamber setup
// (#/chamber/new) instead of the confirm sheet. It shows with the family groups, never in search results.
function congressHtml() {
  return `<section class="pk-sec" aria-labelledby="pk-h-congress"><h3 id="pk-h-congress">Congress</h3><ul class="pk-list"><li class="pk-row">
    <a class="pk-pick" href="${esc(routeHash('chamber', 'new'))}">${rowInner('Congressional Debate', 'Congress', statusPillHtml('outline', 'Beta', '', { cls: 'pk-chip pk-time' }), '')}</a></li></ul></section>`;
}

export function pickerHtml() {
  return `<div class="screen-head"><a class="b quiet back" href="#/">${icon('chevron-left')}My day</a><h1 id="screen-title" tabindex="-1">Pick the event</h1></div>
    <label class="field pk-search"><span>Search</span><input id="pk-search" type="search" autocomplete="off" spellcheck="false" placeholder="HI, extemp, poetry…"></label>
    <div id="pk-list"></div>`;
}

// The confirm sheet's form as HTML text. v: { round, tournament }. The event name is the sheet's title (core/sheet.js).
export function sheetHtml(v) {
  const radios = (name, list, picked) => list.map((x) => `<label class="radio"><input type="radio" name="${name}" value="${esc(x.id)}"${x.id === picked ? ' checked' : ''}> ${esc(x.label)}</label>`).join('');
  return `<form id="cf-form" novalidate>
    <div class="cf-fields">
      <label class="field"><span>Room</span><input id="cf-room" autocomplete="off" maxlength="${ROOM_MAX}" placeholder="204"></label>
      <label class="field"><span>Round</span><input id="cf-round" autocomplete="off" maxlength="40" value="${esc(v.round)}"></label>
      <fieldset class="radios cf-radios"><legend>Flight</legend>${radios('cf-flight', FLIGHTS.map((f) => ({ id: f, label: f || 'None' })), '')}</fieldset>
      <fieldset class="radios cf-radios"><legend>Level</legend>${radios('cf-level', LEVELS, 'prelim')}</fieldset>
      <label class="field wide"><span>Tournament</span><input id="cf-tour" autocomplete="off" maxlength="80" value="${esc(v.tournament)}"></label>
    </div>
    <p class="form-err" id="cf-err" role="status"></p>
    <div class="ask-btns"><button class="b" type="button" data-cf="later">Save for later</button><button class="b primary" type="submit" data-cf="start">Paste the room</button></div>
  </form>`;
}

// env: { el, ui, data, now, day (day-store.js), settings(), saveSettings(s), go(screen, id) }.
export function createPickerScreen(env) {
  const $ = (s) => env.el.querySelector(s);
  let rows = [], recent = [], todayIds = [], eventId = null, sheet = null;

  function drawList() {
    $('#pk-list').innerHTML = pickerListHtml(pickerSections(rows, recent, $('#pk-search').value, todayIds));
    mountDebateHandoff($('#pk-list'), $('#pk-search').value);
    mountPracticeRow($('#pk-list'), $('#pk-search').value);
  }

  function openConfirm(id, opener) {
    const row = rows.find((r) => r.id === id);
    if (!row) return;
    eventId = id;
    const today = env.day.today();
    const cards = today ? env.day.cards().filter((c) => c.dayId === today.id) : [];
    const lastTour = cards.filter((c) => c.tournament).sort((a, b) => a.createdAt - b.createdAt).pop();
    const v = { round: nextRoundLabel(cards), tournament: (lastTour && lastTour.tournament) || (today && today.tournament) || '' };
    sheet = openSheet({
      title: row.name,
      className: 'cf-sheet',
      opener,
      escLayer: env.ui && env.ui.escLayer,
      behind: 'header, main',
      focus: '#cf-room',
      keys: false, // one event per sheet: no Previous / Next, and the fields use the arrow keys
      render(el) {
        el.innerHTML = sheetHtml(v);
        el.querySelector('#cf-form').addEventListener('submit', (e) => { e.preventDefault(); save('start'); });
        el.querySelector('[data-cf="later"]').addEventListener('click', () => save('later'));
      },
      onClose() { sheet = null; },
    });
  }

  function save(next) {
    if (!sheet) return;
    const box = sheet.body;
    const f = (sel) => box.querySelector(sel);
    const round = f('#cf-round').value.trim();
    if (!round) { f('#cf-err').textContent = 'Type the round, for example Round 2.'; f('#cf-round').focus(); return; }
    const checked = (name) => { const r = box.querySelector(`input[name="${name}"]:checked`); return r ? r.value : ''; };
    const event = eventId === CUSTOM_EVENT ? { id: CUSTOM_EVENT } : env.data.events.get(eventId);
    const c = env.day.addCard({ event, round, roomLabel: f('#cf-room').value, flight: checked('cf-flight'), level: checked('cf-level'), tournament: f('#cf-tour').value });
    if (!c) { f('#cf-err').textContent = 'The card was not saved. The device storage is full or blocked.'; return; }
    env.saveSettings(withRecentEvent(env.settings(), eventId));
    sheet.close(false); // the next screen sets the focus
    if (next === 'start') env.go('start', c.id);
    else { env.go('rooms'); env.ui.toast('Saved for later: ' + round + '.', { key: 'pick' }); }
  }

  function onClick(e) { const b = e.target.closest('button.pk-pick'); if (b) openConfirm(b.dataset.id, b); }
  function onInput(e) { if (e.target.id === 'pk-search') drawList(); }

  return {
    scope: 'pick',
    show() {
      rows = pickerRows(env.data);
      const today = env.day.today();
      todayIds = today ? todayEventIds(env.day.cards().filter((c) => c.dayId === today.id), cardEventId) : [];
      recent = recentIds(rows, todayIds, env.settings().recentEvents);
      env.el.innerHTML = pickerHtml();
      env.el.addEventListener('click', onClick);
      env.el.addEventListener('input', onInput);
      drawList();
      $('#screen-title').focus();
    },
    hide() {
      if (sheet) sheet.close(false);
      env.el.removeEventListener('click', onClick);
      env.el.removeEventListener('input', onInput);
    },
  };
}
