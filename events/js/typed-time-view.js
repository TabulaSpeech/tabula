// Recorded and online rounds on the Room screen: the "Type the time" card and the round's delivery fold. The rules
// are in typed-time.js. The builders at the top are pure (Node tests call them); createTypedTimeView does the DOM.
//
// It hooks into room-screen.js with one call: typedTimeParts(views) wraps the screen's views. In a recorded round the
// clock parts (the timer card, timer-view.js, and the F4 run cards, runs-view.js; each says `clock: true`) draw no
// card, hold no primary and take no shortcut, and this view draws the "Type the time" card in their place. In a live
// round they work as before and this view adds only the folded delivery row under the room. Their roster parts (the
// row's time and mini track) keep working in both, because a typed time is stored where a stopped timer stores it.
import { escapeHtml as esc } from '../../core/sheets.js';
import { icon } from './icons.js';
import { statusPillHtml } from './status-pill.js';
import { foldSummaryHtml, foldValueHtml } from './fold.js';
import { roomPrimary, nextTopHtml } from './room-primary.js';
import { stoppedResult } from './timer-card-html.js';
import { trackModel, trackHtml, piecesFor, pointsFor } from './time-track.js';
import { limitOf, graceOf, clockText, maxUsed, usedAt } from './timer.js';
import { hasSharedPrep, speechLimit } from './prep.js';
import { eventRuns, hasRuns } from './runs.js';
import { entryOf, updateEntry, roomEvent } from './room.js';
import {
  deliveryOf, isRecorded, deliveryLabel, parseTypedTime, withTypedTime, withTypedRuns, typedRunSecs, fieldText, setDelivery,
} from './typed-time.js';

// The result pill under the fields (the same words and tints as the timer card after a stop).
const RESULT = { inside: ['', 'circle-check', () => 'Inside time'], grace: ['caution', 'info', (p) => 'Grace +' + clockText(p)], over: ['err', 'circle-alert', (p) => 'Over grace +' + clockText(p)] };

// The fields of one entry: one for the speech, or one per run (PCC). Each is { id, side, label, value }.
export function typedFields(entry, event, now, limit) {
  if (hasRuns(event)) {
    const secs = typedRunSecs(entry, eventRuns(event));
    return eventRuns(event).map((s) => ({ id: 'typed-' + s.side, side: s.side, label: s.label + ' time', value: fieldText(secs[s.side]) }));
  }
  const lim = hasSharedPrep(event) ? speechLimit(entry.timing || {}, now, limit) : limit;
  return [{ id: 'typed-speech', side: '', label: hasSharedPrep(event) ? 'Speech time' : 'Time used', value: fieldText(usedAt(entry.timing, now, lim)) }];
}

// The "Type the time" card for one entry as HTML text. m: { fields, used, speechLimit, limit, grace, shared, runs,
// track (HTML), primary ('timer' | 'next' | 'rank' | 'other'), nextHtml }.
export function typedCardHtml(entry, m) {
  if (entry.status === 'noShow') return `<p class="timer-none">${statusPillHtml('outline', 'No show')} <button class="b small" type="button" data-act="show" data-id="${esc(entry.id)}" data-key="ns-typed-${esc(entry.id)}">Undo no show</button></p>`;
  const res = stoppedResult({ stage: 'stopped', used: m.used, left: m.speechLimit - m.used }, m.grace);
  const pill = res ? statusPillHtml(RESULT[res.kind][0], RESULT[res.kind][2](res.past), RESULT[res.kind][1], 'id="typed-result"') : '';
  const fields = m.fields.map((f) => `<label class="field typed-field" for="${esc(f.id)}"><span>${esc(f.label)}</span>
        <input id="${esc(f.id)}" data-side="${esc(f.side)}" inputmode="decimal" autocomplete="off" spellcheck="false" placeholder="m:ss" value="${esc(f.value)}" aria-describedby="typed-help typed-err"></label>`).join('');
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

// The delivery fold under the room (a rare setting, folded): its closed row says what is set.
export function deliveryFoldHtml(room) {
  const d = deliveryOf(room);
  const opt = (v, label, help) => `<label class="typed-opt"><input type="radio" name="typed-delivery" value="${v}"${d === v ? ' checked' : ''}> <span>${esc(label)}</span> <span class="muted">${esc(help)}</span></label>`;
  return `<details class="fold typed-delivery" id="typed-delivery">${foldSummaryHtml('Recorded or online round?', foldValueHtml(deliveryLabel(d), 'typed-delivery-value'))}
      <fieldset class="typed-opts"><legend class="field-help">How do you time this round?</legend>
        ${opt('live', 'Live timer', 'Start and stop the clock in the room.')}
        ${opt('recorded', 'Type the time', 'For a recorded video, or online with lag.')}</fieldset></details>`;
}

// The view: the card (recorded rounds) and the fold (every round).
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
    const lim = hasSharedPrep(ev) ? speechLimit(e.timing || {}, now, limit) : limit;
    const used = usedAt(e.timing, now, lim);
    const tm = trackModel({ limit, grace, pieces: piecesFor(e, ev, limit, now), points: pointsFor(e, ev, limit, grace, now), running: false });
    return {
      fields: typedFields(e, ev, now, limit), used, speechLimit: lim, limit, grace, shared: hasSharedPrep(ev), runs: hasRuns(ev),
      track: trackHtml(tm, { id: 'typed-track' }), primary: ctx.primary ? ctx.primary(r) : roomPrimary(r, e), nextHtml: nextTopHtml(r),
    };
  }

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
      const lim = hasSharedPrep(ev) ? speechLimit(e.timing || {}, now, limit) : limit;
      const input = $('#typed-speech');
      const res = parseTypedTime(input ? input.value : '', { max: maxUsed(lim), limit: lim });
      if (!res.ok) { err(res.error, 'typed-speech'); return false; }
      next = withTypedTime(e, res.sec || 0, lim, grace, now);
    }
    if (JSON.stringify(next) === JSON.stringify(e)) { err(''); return true; }
    const before = { timing: e.timing, status: e.status, runs: e.runs };
    ctx.save(updateEntry(r, e.id, () => next, now));
    ctx.draw();
    const used = Math.round(next.timing.usedMs / 1000);
    const msg = used > 0 ? 'Time saved for ' + e.code + ': ' + clockText(used) + '.' : 'Time cleared for ' + e.code + '.';
    env().ui.toast(msg, { key: 'typed', action: { label: 'Undo', name: 'Undo: ' + msg, run: () => {
      const cur = room();
      if (!cur || !entryOf(cur, e.id)) return;
      ctx.save(updateEntry(cur, e.id, (x) => Object.assign({}, x, before.runs === undefined ? { timing: before.timing, status: before.status } : before), env().now()));
      ctx.draw();
    } } });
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
    if (e) save(e);
  }

  function onDelivery(ev) {
    const t = ev.target;
    if (!t || t.name !== 'typed-delivery') return;
    const r = room();
    const res = setDelivery(r, t.value, env().now());
    if (res.refused) {
      env().ui.toast(res.refused, { kind: 'error', key: 'typed' });
      for (const x of env().el.querySelectorAll('input[name="typed-delivery"]')) x.checked = x.value === deliveryOf(r);
      return;
    }
    if (res.room === r) return;
    ctx.save(res.room);
    const v = $('#typed-delivery-value'); if (v) v.textContent = deliveryLabel(deliveryOf(res.room));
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
    },
    footHtml: (r) => deliveryFoldHtml(r),
    footMounted() { const d = $('#typed-delivery'); if (d) d.addEventListener('change', onDelivery); },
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

// The Room screen's views with typed times added (room-screen.js calls it once). A clock part says `clock: true`.
// In a recorded round each clock part draws no card, holds no primary and takes no shortcut; the typed view goes in
// right after the first clock part, so its card sits where the timer card was, and its delivery fold goes last. Views that are not clock parts are
// given back as they are.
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
  const out = list.map(wrap);
  // The card goes where the timer card was; the delivery fold goes last under the room (it is the rarest setting).
  const v = createTypedTimeView();
  out.splice(at + 1, 0, { stageHtml: v.stageHtml, mounted: v.mounted, run: v.run, show: v.show });
  out.push({ footHtml: v.footHtml, footMounted: v.footMounted, show: v.show });
  return out;
}

(globalThis.TabulaEvents = globalThis.TabulaEvents || {}).typedTimeView = Object.freeze({ typedFields, typedCardHtml, deliveryFoldHtml, typedTimeParts });
