// Speech Events: one "Adjust" control for the rare time fixes (−10 s, +10 s, Set time, Reset time). The timer card
// shows one solid primary in a fixed spot; the fixes sit behind one quiet "Adjust" button that opens a sheet. The
// clock keeps running while the sheet is open, and the sheet's footer holds the same live primary as the card.
// The pure parts (the sheet model and HTML, the nudge rule, the primary's label for each state) have Node tests
// (events/adjust-time.test.mjs). mountAdjustBody binds the body inside any host sheet (a host such as a Congress timer can
// put it in its own sheet as a body swap); openAdjustSheet opens it in the shared sheet (core/sheet.js openSheet).
// Units: every time here is in whole seconds, except startedAt / stoppedAt (ms, as the clock stores them).
// Sign: onAdjust(+10) means the speaker has used 10 s MORE (timer.js adjustTiming; the "+10 s" button), −10 less.
import { escapeHtml as esc } from '../../core/sheets.js';
import { openSheet } from '../../core/sheet.js';
import { icon } from './icons.js';
import { clockText, parseClock } from './timer.js';

const SET_ERROR = 'Type the time as minutes and seconds, for example 4:30.';
const SHORT_RUN_MS = 5000; // a stop this soon after the start reads as a slip of the finger

// The sheet's model. Pure. opts: {
//   title     the sheet's title, as given ('Adjust time for A12'; the host builds it)
//   setLabel  the label of the typed field (default 'Type the speech time')
//   used(target, now) -> seconds  the time used now (target: 'prep' or 'speech'; a host with no prep can ignore it)
//   limit     the speech limit in seconds (kept on the model for the host)
//   phase     'prep' | 'speech' on an event with prep (a Prep / Speech choice shows), or a function that returns it;
//             left out: no choice
//   target    which part ±10 s and Reset aim at ('prep' | 'speech'; default: the phase, else 'speech')
//   primary   { label() -> string, run() } the live primary in the footer (left out or '': no footer)
//   nudge     false turns the "Clock off? Adjust" line off (default true)
// }
export function adjustModel(opts, now) {
  const o = opts || {};
  const phase = typeof o.phase === 'function' ? o.phase() : o.phase; // a getter follows a phase that changes
  const hasPhase = phase === 'prep' || phase === 'speech';
  const target = hasPhase ? (o.target === 'prep' || o.target === 'speech' ? o.target : phase) : 'speech';
  const raw = typeof o.used === 'function' ? Number(o.used(target, now)) : 0;
  const used = Number.isFinite(raw) ? Math.max(0, Math.floor(raw)) : 0;
  const label = o.primary && typeof o.primary.label === 'function' ? String(o.primary.label() || '') : '';
  return {
    title: String(o.title || 'Adjust time'),
    setLabel: String(o.setLabel || 'Type the speech time'),
    used, digits: clockText(used),
    sub: target === 'prep' ? 'Prep used' : 'Time used',
    limit: Number(o.limit) || 0,
    phase: hasPhase ? phase : null,
    target,
    primary: label,
    nudge: o.nudge !== false,
    idBase: String(o.idBase || 'adjust'),
  };
}

// What ±10 s and Reset name ('the prep time' or 'the time used'), for the aria-labels.
const ofWhat = (m) => (m.target === 'prep' ? 'the prep time' : 'the time used');

// The sheet's body as HTML text (pure): the optional Prep / Speech choice, the time in large digits, −10 s on the left
// and +10 s on the right, the typed field with Set, and the quiet "Reset time". No title and no footer.
export function adjustBodyHtml(model) {
  const m = model || adjustModel({});
  const id = m.idBase || 'adjust';
  const opt = (v, text) => `<label class="seg-opt"><input type="radio" name="${esc(id)}-target" data-adjust-target value="${v}"${m.target === v ? ' checked' : ''}><span>${text}</span></label>`;
  const seg = m.phase ? `<fieldset class="adjust-seg"><legend class="sr-only">Fix the time for</legend><div class="seg">${opt('prep', 'Prep')}${opt('speech', 'Speech')}</div></fieldset>` : '';
  const of = ofWhat(m);
  return `<div class="adjust-body">${seg}
    <div class="adjust-time">
      <button class="b adjust-nudge-btn" type="button" data-adjust="minus" aria-label="Take 10 seconds off ${of}">−10 s</button>
      <p class="adjust-read"><span class="adjust-digits" data-adjust="digits">${esc(m.digits)}</span><span class="adjust-sub muted" data-adjust="sub">${esc(m.sub)}</span></p>
      <button class="b adjust-nudge-btn" type="button" data-adjust="plus" aria-label="Add 10 seconds to ${of}">+10 s</button>
    </div>
    <form class="adjust-set" data-adjust="set-form" novalidate>
      <label class="adjust-set-label" for="${esc(id)}-set-input">${esc(m.setLabel)}</label>
      <div class="adjust-set-row"><input id="${esc(id)}-set-input" class="adjust-set-input" data-adjust="input" type="text" inputmode="numeric" autocomplete="off" spellcheck="false" placeholder="4:30" aria-describedby="${esc(id)}-set-error">
      <button class="b" type="submit" data-adjust="set">Set</button></div>
      <p class="form-err adjust-set-error" id="${esc(id)}-set-error" data-adjust="error" hidden></p>
    </form>
    <button class="b quiet adjust-reset" type="button" data-adjust="reset">${icon('rotate-ccw')}Reset time</button>
  </div>`;
}

// The footer: the live primary, with the same label as the card ('' with no primary).
const footHtml = (m) => (m.primary ? `<div class="adjust-foot"><button class="b primary adjust-primary" type="button" data-adjust="primary">${esc(m.primary)}</button></div>` : '');

// The whole sheet as HTML text (pure): the body plus the footer primary.
export function adjustSheetHtml(model) {
  const m = model || adjustModel({});
  return adjustBodyHtml(m) + footHtml(m);
}

// The one primary of the timer card for a state, as { label, attr, value, key, icon } or null (nothing solid: every
// speaker is done, and "Rank the room" holds the fill). Pure. state: {
//   running   a clock runs (speech or prep)            used    the speech time used, in seconds
//   phase     a prep event's phase: 'ready' | 'prep' | 'prepStopped' | 'speech' (left out: no prep)
//   runs      the labels of a split entry (['Pro', 'Con']); runIndex: runs.js runsPhase index (-1 .. runs.length)
//   next      a speaker waits after this one
//   up        the speaker is still up (waiting or speaking: room-primary.js says 'timer'); optional
// }
// attr is the data attribute the room's handlers read: 'tact' (the timer card), 'ract' (the run split), 'act' (the room).
// Only the button that starts, stops or resumes a clock has key 'startstop' (Space and the focus find it); "Next
// speaker" keeps 'next' and "Pro done · start Con" keeps 'run-next'.
export function primaryLabel(state) {
  const s = state || {};
  const runs = Array.isArray(s.runs) && s.runs.length > 1 ? s.runs : null;
  const at = Number.isInteger(s.runIndex) ? s.runIndex : -1;
  if (s.phase === 'ready') return { label: 'Start prep', attr: 'tact', value: 'prep', key: 'startstop', icon: 'play' };
  if (s.phase === 'prep' || s.phase === 'prepStopped') return { label: 'Speech started', attr: 'tact', value: 'speech', key: 'startstop', icon: 'play' };
  if (runs && at >= 0 && at < runs.length - 1) return { label: `${runs[at]} done · start ${runs[at + 1]}`, attr: 'ract', value: 'next', key: 'run-next', icon: 'arrow-right' };
  if (s.running) return { label: 'Stop', attr: 'tact', value: 'startstop', key: 'startstop', icon: 'pause' };
  // A speaker still up with time and no clock (a fix on a speaker who never started): Resume, not the room's step.
  if (Number(s.used) > 0 && s.up) return { label: 'Resume', attr: 'tact', value: 'startstop', key: 'startstop', icon: 'play' };
  if (Number(s.used) > 0) return s.next ? { label: 'Next speaker', attr: 'act', value: 'next', key: 'next', icon: 'arrow-right' } : null;
  return { label: runs ? 'Start ' + runs[0] : 'Start', attr: 'tact', value: 'startstop', key: 'startstop', icon: 'play' };
}

// Is the "Clock off? Adjust" line due? Pure. A stop within 5 s of the start, or a time past the limit. nudge: false
// (a host option; rooms have no practice flag) turns it off. startedAt / stoppedAt: ms; used / limit: seconds.
export function nudgeDue(s) {
  const o = s || {};
  if (o.nudge === false) return false;
  const num = (v) => (v == null || v === '' ? NaN : Number(v)); // no start or stop yet is not a short run
  const a = num(o.startedAt), b = num(o.stoppedAt);
  if (Number.isFinite(a) && Number.isFinite(b) && b >= a && b - a <= SHORT_RUN_MS) return true;
  return Number(o.limit) > 0 && Number(o.used) > Number(o.limit);
}

// Bind the body inside a host sheet (DOM). root: the element to fill. opts: as adjustModel, plus
//   onAdjust(deltaSec, target)  ±10 s (+10 = 10 s more time used)
//   onSet(sec)                  the typed speech time used (always the speech; prep has no set)
//   onReset(target)             the host resets and shows its own Undo toast
//   onError(message)            optional: a typed time that does not read (the host's toast); without it, the line
//                               under the field says it
//   idBase                      optional: the start of this mount's ids (default: a new one per mount)
// No openSheet and no primary needed. Returns { paint(now), destroy() }: paint writes the digits in place (never a
// redraw, so the typed field keeps its cursor while the clock ticks).
let mounts = 0;
export function mountAdjustBody(root, opts) {
  const o = Object.assign({}, opts || {});
  if (!o.idBase) o.idBase = 'adjust-' + (++mounts); // two mounts on one page never share an id or a radio group
  let target = adjustModel(o).target;
  let phase = adjustModel(o).phase;
  const model = (now) => adjustModel(Object.assign({}, o, { target }), now);
  root.innerHTML = adjustBodyHtml(model());
  const q = (k) => root.querySelector(`[data-adjust="${k}"]`);
  function paint(now) {
    // The phase moved on (the speech started): the choice follows it to the new phase.
    const ph = adjustModel(o, now).phase;
    if (ph !== phase) {
      phase = ph;
      if (ph) target = ph;
      for (const r of root.querySelectorAll('[data-adjust-target]')) r.checked = r.value === target;
    }
    const m = model(now);
    const d = q('digits'), sub = q('sub');
    if (d && d.textContent !== m.digits) d.textContent = m.digits;
    if (sub && sub.textContent !== m.sub) sub.textContent = m.sub;
    const of = ofWhat(m);
    const minus = q('minus'), plus = q('plus');
    if (minus) minus.setAttribute('aria-label', 'Take 10 seconds off ' + of);
    if (plus) plus.setAttribute('aria-label', 'Add 10 seconds to ' + of);
  }
  function error(msg) {
    const p = q('error');
    if (typeof o.onError === 'function') { if (msg) o.onError(msg); return; } // one message: the host's toast
    if (p) { p.textContent = msg; p.hidden = !msg; }
  }
  function onClick(ev) {
    const b = ev.target.closest('[data-adjust]');
    if (!b || !root.contains(b)) return;
    const k = b.dataset.adjust;
    if (k === 'minus' || k === 'plus') { if (typeof o.onAdjust === 'function') o.onAdjust(k === 'plus' ? 10 : -10, target); paint(); }
    else if (k === 'reset') { if (typeof o.onReset === 'function') o.onReset(target); paint(); }
  }
  function onSubmit(ev) {
    ev.preventDefault();
    const f = q('input');
    const sec = parseClock(f ? f.value : '');
    if (sec == null) { error(SET_ERROR); if (f) f.focus(); return; }
    error('');
    if (typeof o.onSet === 'function') o.onSet(sec);
    if (f) f.value = '';
    paint();
  }
  function onChange(ev) {
    const t = ev.target;
    if (t && t.hasAttribute && t.hasAttribute('data-adjust-target') && (t.value === 'prep' || t.value === 'speech')) { target = t.value; paint(); }
  }
  root.addEventListener('click', onClick);
  root.addEventListener('submit', onSubmit);
  root.addEventListener('change', onChange);
  return {
    paint,
    destroy() { root.removeEventListener('click', onClick); root.removeEventListener('submit', onSubmit); root.removeEventListener('change', onChange); },
  };
}

// Open the sheet (DOM; core/sheet.js openSheet: a dialog at 820 px and up, a bottom sheet below). opts: as
// mountAdjustBody, plus escLayer (the page's createUI escLayer), opener (where focus goes back: an element or a
// function that returns one, for a card that redraws) and onClose(). The clock is the host's: the sheet never starts
// or stops it, except through primary.run(). Returns { paint(now), close(), isOpen(), el }: the host calls paint on
// each tick, which writes the digits and the footer label in place (never refresh(), which would take focus out of
// the typed field).
export function openAdjustSheet(opts) {
  const o = opts || {};
  let body = null;
  let foot = null;
  const sheet = openSheet({
    title: String(o.title || 'Adjust time'),
    className: 'adjust-sheet',
    escLayer: o.escLayer,
    opener: o.opener,
    keys: false,
    // No focus option: the panel takes focus and the title is read first, so a quick Enter takes no 10 s off.
    // Each fix repaints the footer too: a Reset can turn "Next speaker" back into "Start".
    render(el) { body = mountAdjustBody(el, Object.assign({}, o, { onAdjust: after(o.onAdjust), onSet: after(o.onSet), onReset: after(o.onReset) })); },
    renderFoot(el) {
      // With a primary the footer is always built, hidden while its label is empty (every speaker done), so a later
      // change (Reset time) can show it again on the next paint.
      if (!o.primary) return;
      const m = adjustModel(o);
      el.innerHTML = footHtml(Object.assign({}, m, { primary: m.primary || ' ' }));
      foot = el.querySelector('[data-adjust="primary"]');
      foot.hidden = !m.primary;
      foot.addEventListener('click', () => {
        if (o.primary && typeof o.primary.run === 'function') o.primary.run();
        if (sheet && sheet.isOpen()) { paint(); if (foot && foot.isConnected && !foot.hidden && !sheet.el.contains(sheet.el.ownerDocument.activeElement)) foot.focus(); }
      });
    },
    onClose() { if (body) body.destroy(); body = null; if (typeof o.onClose === 'function') o.onClose(); },
  });
  function after(fn) { return typeof fn === 'function' ? (...a) => { fn(...a); if (sheet) paint(); } : fn; }
  function paint(now) {
    if (!sheet.isOpen()) return;
    if (body) body.paint(now);
    if (foot) {
      const label = o.primary && typeof o.primary.label === 'function' ? String(o.primary.label() || '') : '';
      if (foot.textContent !== label) foot.textContent = label;
      foot.hidden = !label;
    }
  }
  return { paint, close: (back) => sheet.close(back), isOpen: () => sheet.isOpen(), el: sheet.el };
}

(globalThis.TabulaEvents = globalThis.TabulaEvents || {}).adjustTime = Object.freeze({ adjustModel, adjustBodyHtml, adjustSheetHtml, primaryLabel, nudgeDue, mountAdjustBody, openAdjustSheet });
