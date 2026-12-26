// Recorded and online rounds on the Room screen: the "Type the time" card and the round's delivery setting. The rules
// are in typed-time.js. The builders at the top are pure (Node tests call them); createTypedTimeView does the DOM.
//
// It hooks into room-screen.js with one call: typedTimeParts(views) wraps the screen's views. In a recorded round the
// clock parts (the timer card, timer-view.js, and the F4 run cards, runs-view.js; each says `clock: true`) draw no
// card, hold no primary and take no shortcut, and this view draws the "Type the time" card in their place. In a live
// round they work as before and this view adds only the delivery setting: a "Timing: …" item in the room's "Room
// options" menu that opens the two choices in the shared sheet (core/sheet.js; it was a fold under
// the room). Their roster parts (the
// row's time and mini track) keep working in both, because a typed time is stored where a stopped timer stores it.
import { escapeHtml as esc } from '../../core/sheets.js';
import { openSheet } from '../../core/sheet.js';
import { icon } from './icons.js';
import { statusPillHtml } from './status-pill.js';
import { foldSummaryHtml, foldValueHtml } from './fold.js';
import { roomPrimary, nextTopHtml } from './room-primary.js';
import { stoppedResult } from './timer-card-html.js';
import { trackModel, trackHtml, piecesFor, pointsFor } from './time-track.js';
import { limitOf, graceOf, clockText, maxUsed, usedAt } from './timer.js';
import { hasSharedPrep } from './prep.js';
import { eventRuns, hasRuns } from './runs.js';
import { cxOn, cxLimit, cxUsed } from './cross-ex.js';
import { entryOf, updateEntry, roomEvent } from './room.js';
import {
  deliveryOf, isRecorded, deliveryLabel, parseTypedTime, withTypedTime, withTypedRuns, typedRunSecs, fieldText, setDelivery, typedBefore, restoreTyped, withTypedCx, cxMax,
} from './typed-time.js';
import { undoInRound } from './round-undo.js';

// The result pill under the fields (the same words and tints as the timer card after a stop).
const RESULT = { inside: ['', 'circle-check', () => 'Inside time'], grace: ['caution', 'info', (p) => 'Grace +' + clockText(p)], over: ['err', 'circle-alert', (p) => 'Over grace +' + clockText(p)] };

// The fields of one entry: one for the speech, or one per run (PCC). Each is { id, side, label, value }.
// Prep is not tracked in a recorded round, so a prep event's speech is typed against the whole limit.
// room (optional): in an extemp elim with cross-ex on (cross-ex.js cxOn), an optional cross-ex field comes last.
export function typedFields(entry, event, now, limit, room) {
  const out = hasRuns(event)
    ? eventRuns(event).map((s) => ({ id: 'typed-' + s.side, side: s.side, label: s.label + ' time', value: fieldText(typedRunSecs(entry, event, now, limit)[s.side]) }))
    : [{ id: 'typed-speech', side: '', label: hasSharedPrep(event) ? 'Speech time' : 'Time used', value: fieldText(usedAt(entry.timing, now, limit)) }];
  if (room && cxOn(room, event)) out.push({ id: 'typed-cx', side: 'cx', label: 'Cross-ex (optional)', value: fieldText(Math.floor(cxUsed(entry, now) / 1000)) });
  return out;
}

// In a recorded round the cross-ex part (cross-ex-view.js, `cxClock: true`) keeps its asker, school, warning and
// time, but loses its Start, Stop and Reset buttons: its time is typed on the card. html: crossExHtml(...).
export const withoutCxButtons = (html) => String(html || '').replace(/<button[^>]*data-cxact="[^"]*"[^>]*>[\s\S]*?<\/button>/g, '');

// The "Type the time" card for one entry as HTML text. m: { fields, used, speechLimit, limit, grace, shared, runs,
// track (HTML), primary ('timer' | 'next' | 'rank' | 'other'), nextHtml }.
export function typedCardHtml(entry, m) {
  if (entry.status === 'noShow') return `<p class="timer-none">${statusPillHtml('outline', 'No show')} <button class="b small" type="button" data-act="show" data-id="${esc(entry.id)}" data-key="ns-typed-${esc(entry.id)}">Undo no show</button></p>`;
  const res = stoppedResult({ stage: 'stopped', used: m.used, left: m.speechLimit - m.used }, m.grace);
  const pill = res ? statusPillHtml(RESULT[res.kind][0], RESULT[res.kind][2](res.past), RESULT[res.kind][1], 'id="typed-result"') : '';
  // The first field answers to the room's "go" focus (data-key="startstop": after Next speaker, the focus lands here).
  const fields = m.fields.map((f, i) => `<label class="field typed-field" for="${esc(f.id)}"><span>${esc(f.label)}</span>
        <input id="${esc(f.id)}"${i === 0 ? ' data-key="startstop"' : ''} data-side="${esc(f.side)}" inputmode="decimal" autocomplete="off" spellcheck="false" placeholder="m:ss" value="${esc(f.value)}" aria-describedby="typed-help typed-err"></label>`).join('');
  const help = m.runs ? 'Type each run as minutes and seconds, for example 5:40. One limit covers both runs.'
    : m.shared ? 'Type the speech time only, for example 5:40. Prep is not timed in a recorded round.'
      : 'Type the time from the recording, for example 5:40 or 5.40.';
  const p = m.primary || 'timer';
  const next = p === 'next' && m.nextHtml ? m.nextHtml : '';
  return `<form class="timer-box typed-box" id="typed-box" novalidate>
    <div class="timer-card typed-card stage-${res ? 'stopped' : 'ready'}" id="typed-card"${res ? ` data-result="${res.kind}"` : ''}>
      <p class="timer-word">${m.used > 0 ? 'Time ' + clockText(m.used) : 'Type the time'}</p>
      <div class="typed-fields">${fields}</div>
      <p class="field-help" id="typed-help">${esc(help)}</p>
      <p class="form-err" id="typed-err" role="status"></p>
      ${pill ? `<p class="timer-result">${pill}</p>` : ''}
      ${m.track || ''}
      <p class="timer-limit">Limit ${clockText(m.limit)}${m.shared ? ' for prep and speech' : ''} · grace ${clockText(m.grace)} · recorded round</p>
    </div>
    <div class="timer-btns">
      ${next}<button class="b${p === 'timer' ? ' primary' : ''} timer-go" type="submit" data-key="typed-save">${icon('check', 20)}Save time</button>
      ${m.used > 0 ? `<button class="b quiet" type="button" data-typed="clear">${icon('rotate-ccw')}Clear time</button>` : ''}
    </div></form>`;
}

// The two delivery choices as HTML text (the shared sheet shows them; deliveryFoldHtml keeps the older folded form).
export function deliveryOptionsHtml(room) {
  const d = deliveryOf(room);
  const opt = (v, label, help) => `<label class="typed-opt"><input type="radio" name="typed-delivery" value="${v}"${d === v ? ' checked' : ''}> <span>${esc(label)}</span> <span class="muted">${esc(help)}</span></label>`;
  return `<fieldset class="typed-opts"><legend class="field-help">How do you time this round?</legend>
        ${opt('live', 'Live timer', 'Start and stop the clock in the room.')}
        ${opt('recorded', 'Type the time', 'For a recorded video, or online with lag.')}</fieldset>`;
}

// The delivery setting folded, its closed row saying what is set. The room no longer draws it (the "Timing: …" menu
// item replaced it); kept for any screen that wants the setting in place.
export function deliveryFoldHtml(room) {
  return `<details class="fold typed-delivery" id="typed-delivery">${foldSummaryHtml('Recorded or online round?', foldValueHtml(deliveryLabel(deliveryOf(room)), 'typed-delivery-value'))}
      ${deliveryOptionsHtml(room)}</details>`;
}

// The "Room options" item for the delivery setting: its value is in its label (one word per state, typed-time.js).
export const deliveryMenuLabel = (room) => 'Timing: ' + deliveryLabel(deliveryOf(room));

// The view: the card (recorded rounds) and the "Timing: …" menu item (every round).
export function createTypedTimeView() {
  let ctx = null;
  const env = () => ctx.env;
  const room = () => ctx.room();
  const event = (r) => roomEvent(env().data.events, r || room());
  const $ = (s) => env().el.querySelector(s);

  function model(r, e) {
    const ev = event(r);
    const now = env().now();
    const limit = limitOf(ev);
    const grace = graceOf(r);
    const lim = limit;
    const used = usedAt(e.timing, now, lim);
    const tm = trackModel({ limit, grace, pieces: piecesFor(e, ev, limit, now), points: pointsFor(e, ev, limit, grace, now), running: false });
    return {
      fields: typedFields(e, ev, now, limit, r).map((f) => (drafts.has(e.id + '|' + f.id) ? Object.assign({}, f, { value: drafts.get(e.id + '|' + f.id) }) : f)), used, speechLimit: lim, limit, grace, shared: hasSharedPrep(ev), runs: hasRuns(ev),
      track: trackHtml(tm, { id: 'typed-track' }), primary: ctx.primary ? ctx.primary(r) : roomPrimary(r, e), nextHtml: nextTopHtml(r),
    };
  }

  // Text typed but not saved yet, by entry and field: a redraw of the stage by another part (the topic line, a
  // piece edit) draws the field again from this, so a half-typed time is not lost. A save clears the entry's drafts.
  const drafts = new Map();
  const dropDrafts = (id) => { for (const k of [...drafts.keys()]) if (k.startsWith(id + '|')) drafts.delete(k); };

  const err = (text, focusId) => { const p = $('#typed-err'); if (p) p.textContent = text; if (focusId) { const f = $('#' + focusId); if (f) f.focus(); } };

  // Save the typed time(s) of the entry on screen. Returns true when it saved (or nothing changed).
  function save(e) {
    const r = room();
    const ev = event(r);
    const now = env().now();
    const limit = limitOf(ev);
    const grace = graceOf(r);
    let next;
    if (hasRuns(ev)) {
      const secs = {};
      for (const s of eventRuns(ev)) {
        const input = $('#typed-' + s.side);
        const res = parseTypedTime(input ? input.value : '', { max: maxUsed(limit), limit });
        if (!res.ok) { err(s.label + ': ' + res.error, 'typed-' + s.side); return false; }
        secs[s.side] = res.sec || 0;
      }
      const res = withTypedRuns(e, eventRuns(ev), secs, limit, grace, now);
      if (res.error) { err(res.error, 'typed-' + eventRuns(ev)[0].side); return false; }
      next = res.entry;
    } else {
      const lim = limit;
      const input = $('#typed-speech');
      const res = parseTypedTime(input ? input.value : '', { max: maxUsed(lim), limit: lim });
      if (!res.ok) { err(res.error, 'typed-speech'); return false; }
      next = withTypedTime(e, res.sec || 0, lim, grace, now);
    }
    const cxIn = $('#typed-cx');
    if (cxIn) {
      const res = parseTypedTime(cxIn.value, { max: cxMax(cxLimit(r.profile)), limit: cxLimit(r.profile) || undefined });
      if (!res.ok) { err('Cross-ex: ' + res.error, 'typed-cx'); return false; }
      next = withTypedCx(next, res.sec || 0);
    }
    // The same times as stored (and no prep left from a live part): nothing to save. A save would stamp a new record and
    // work the flags out again, so an over-grace flag the judge kept from a live part would go with no change of time.
    const had = typedFields(e, ev, now, limit, r).map((f) => parseTypedTime(f.value).sec || 0).join() + (e.timing && (e.timing.prepMs > 0 || e.timing.prepRun) ? ' prep' : '');
    const got = typedFields(next, ev, now, limit, r).map((f) => parseTypedTime(f.value).sec || 0).join();
    dropDrafts(e.id);
    if (had === got) { err(''); return true; }
    const before = typedBefore(e);
    ctx.save(updateEntry(r, e.id, () => next, now));
    ctx.draw();
    const used = Math.round(next.timing.usedMs / 1000);
    const msg = used > 0 ? 'Time saved for ' + e.code + ': ' + clockText(used) + '.' : 'Time cleared for ' + e.code + '.';
    env().ui.toast(msg, { key: 'typed', action: { label: 'Undo', name: 'Undo: ' + msg, run: () => undoInRound(env(), r.id, (cur) => (entryOf(cur, e.id) ? updateEntry(cur, e.id, (x) => restoreTyped(x, before), env().now()) : null), ctx.draw, () => (room() || {}).id) } });
    return true;
  }

  function current() { const r = room(); return r && entryOf(r, r.current); }

  function onSubmit(ev) {
    ev.preventDefault();
    const e = current();
    if (!e) return;
    if (save(e)) { const b = $('.timer-btns .next-top') || $('[data-key="typed-save"]'); if (b) b.focus(); }
  }
  function onClick(ev) {
    const b = ev.target.closest('[data-typed="clear"]');
    if (!b) return;
    for (const f of env().el.querySelectorAll('#typed-box input')) f.value = '';
    const e = current();
    if (e && save(e)) { const f = $('#typed-box input'); if (f) f.focus(); }
  }

  let sheet = null;
  function openDelivery() {
    const r = room();
    if (!r) return;
    sheet = openSheet({
      title: 'Recorded or online round?',
      className: 'typed-sheet',
      escLayer: env().ui && env().ui.escLayer,
      focus: 'input[name="typed-delivery"]:checked',
      render(el) { el.innerHTML = deliveryOptionsHtml(room() || r); el.addEventListener('change', onDelivery); },
      onClose() { sheet = null; },
    });
  }

  function onDelivery(ev) {
    const t = ev.target;
    if (!t || t.name !== 'typed-delivery') return;
    const r = room();
    const res = setDelivery(r, t.value, env().now());
    if (res.refused) {
      env().ui.toast(res.refused, { kind: 'error', key: 'typed' });
      for (const x of (t.form || t.closest('fieldset') || env().el).querySelectorAll('input[name="typed-delivery"]')) x.checked = x.value === deliveryOf(r);
      return;
    }
    if (res.room === r) return;
    ctx.save(res.room);
    const v = $('#typed-delivery-value'); if (v) v.textContent = deliveryLabel(deliveryOf(res.room));
    if (sheet) sheet.close(); // the choice is made; the focus goes back to the menu button
    ctx.draw();
    env().ui.announce(isRecorded(res.room) ? 'Recorded round: type each time.' : 'Live round: the timer is back.');
  }

  return {
    stageHtml: (r, e) => (isRecorded(r) ? typedCardHtml(e, model(r, e)) : ''),
    mounted() {
      const box = $('#typed-box');
      if (!box) return;
      box.addEventListener('submit', onSubmit);
      box.addEventListener('click', onClick);
      box.addEventListener('input', (ev) => { const r = room(); if (r && r.current && ev.target.id) drafts.set(r.current + '|' + ev.target.id, ev.target.value); });
    },
    // The room's "Room options" menu (room-screen.js menuItems hook): one item that opens the choices in the sheet.
    menuItems: (r) => [{ id: 'timing', label: deliveryMenuLabel(r), group: 'room', run: openDelivery }],
    show(c) { ctx = c; },
    // Space (the start and stop key) puts the cursor in the first time field in a recorded round.
    run(action, c) {
      if (action !== 'startStop' || !isRecorded(c.room())) return false;
      const f = $('#typed-box input');
      if (f) f.focus();
      return Boolean(f);
    },
  };
}

// The Room screen's views with typed times added (room-screen.js calls it once). A clock part says `clock: true`;
// the cross-ex part says `cxClock: true` (in a recorded round it keeps its fields and loses its clock buttons).
// In a recorded round each clock part draws no card, holds no primary and takes no shortcut. The typed card goes in
// right after the first clock part, where the timer card was; the delivery setting goes last. Views that are not clock
// parts are given back as they are.
export function typedTimeParts(views) {
  const list = Array.isArray(views) ? views : [];
  const at = list.findIndex((v) => v && v.clock);
  if (at < 0) return list;
  const wrap = (v) => {
    if (!v || !v.clock) return v;
    const w = Object.assign({}, v);
    if (v.stageHtml) w.stageHtml = (r, e) => (isRecorded(r) ? '' : v.stageHtml(r, e));
    if (v.mounted) w.mounted = (c) => (isRecorded(c.room()) ? undefined : v.mounted(c));
    if (v.holdsPrimary) w.holdsPrimary = (r, e) => (isRecorded(r) ? false : v.holdsPrimary(r, e));
    if (v.run) w.run = (action, c) => (c && isRecorded(c.room()) ? false : v.run(action, c));
    return w;
  };
  const wrapCx = (v) => (v && v.cxClock && v.stageHtml ? Object.assign({}, v, { stageHtml: (r, e) => (isRecorded(r) ? withoutCxButtons(v.stageHtml(r, e)) : v.stageHtml(r, e)) }) : v);
  const out = list.map(wrap).map(wrapCx);
  // The card goes where the timer card was; the delivery setting goes last (it is the rarest setting): an item in the
  // room's "Room options" menu.
  const v = createTypedTimeView();
  out.splice(at + 1, 0, { stageHtml: v.stageHtml, mounted: v.mounted, run: v.run, show: v.show });
  out.push({ menuItems: v.menuItems, show: v.show });
  return out;
}

(globalThis.TabulaEvents = globalThis.TabulaEvents || {}).typedTimeView = Object.freeze({ typedFields, withoutCxButtons, typedCardHtml, deliveryOptionsHtml, deliveryFoldHtml, deliveryMenuLabel, typedTimeParts });
