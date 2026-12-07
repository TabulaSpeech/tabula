// Practice on your own: the clock card of the practice room. The top half is pure (Node tests call it): the face (time
// used, "of 10:00", the one primary), the card and the sticky bar as HTML text. The bottom half is two small DOM
// helpers copied from the room timer, so this folder never imports timer-view.js (it reaches the settings and AI
// modules): patchTrack and the sticky-bar observer.
// The rules are the room's: timer.js for the time, time-track.js for the signal track, timer-cue.js for the buzz and
// the spoken line at a signal point. Only over time tints, and only the digits.
// A practice clock has no grace: it counts up to the limit ("7:48 of 10:00"), and past it only the digits tint. The
// track, its screen-reader label, the cue at 0 and the speaker view say "time" and "over the limit", never "grace".
import { escapeHtml as esc } from '../../core/sheets.js';
import { icon } from '../js/icons.js';
import { clockText, usedAt, signalPoints } from '../js/timer.js';
import { cardTrack } from '../js/timer-card-html.js';
import { trackParts, miniTrackHtml } from '../js/time-track.js';
import { cueStep, PATTERNS } from '../js/timer-cue.js';
import { speakerModel } from '../js/speaker-view.js';

// The plain event the track and the signals see: a limit and nothing else, so no prep or phase row draws.
export const plainEvent = (id, limit) => ({ id: String(id || ''), timing: { limit } });

// The face of a practice clock. timing: timer.js timing; limit and grace in seconds.
// Returns { stage: 'ready' | 'running' | 'stopped', used, left, running, digits, sub, over, word }.
// digits: the time used ("2:14"), sub: "of 10:00" (always: past the limit only the digits tint, over: true).
export function practiceFace(timing, limit, grace, now) {
  const t = timing || {};
  const running = Boolean(t.run);
  const used = usedAt(t, now, limit);
  const over = used > limit;
  const stage = running ? 'running' : used > 0 ? 'stopped' : 'ready';
  const word = stage === 'ready' ? 'Ready' : stage === 'running' ? 'Running' : 'Stopped';
  const sub = 'of ' + clockText(limit);
  return { stage, used, left: limit - used, running, digits: clockText(used), sub, over, word };
}

// The card's one solid primary for a stage: Start, Stop or Save run.
export const cardPrimary = (stage) => (stage === 'running' ? { act: 'stop', label: 'Stop' } : stage === 'stopped' ? { act: 'save', label: 'Save run' } : { act: 'start', label: 'Start' });
// The Adjust sheet's footer: Start, Stop or Resume (never Save run: the note box is on the card).
export const adjustPrimary = (stage) => (stage === 'running' ? 'Stop' : stage === 'stopped' ? 'Resume' : stage === 'ready' ? 'Start' : '');

// The track of the card: the room's cardTrack on a plain event, with the speech zone (0 to the limit) only. No grace
// zone and no red end zone: a run past the limit is practice, not a judged result.
export function practiceTrack(timing, eventId, face, limit, grace, now) {
  const t = cardTrack({ timing: timing || {} }, plainEvent(eventId, limit), { running: face.running }, limit, grace, now, null);
  return Object.assign({}, t, { model: Object.assign({}, t.model, { zones: t.model.zones.filter((z) => z.kind === 'speech') }) });
}

// What the practice track says to a screen reader: the limit, the signals, the time used, and how far over the limit
// once past it. model: practiceTrack(...).model. (time-track.js trackLabel says "grace"; a practice clock has none.)
export function practiceTrackLabel(model) {
  const parts = ['Time track: ' + clockText(model.limit) + ' limit.'];
  const spoken = (t) => (t.at === 0 ? 'time' : t.at % 60 === 0 ? t.at / 60 + ' min left' : clockText(t.at) + ' left');
  const ticks = model.ticks.filter((t) => t.at >= 0);
  if (ticks.length) parts.push('Signals at ' + ticks.map(spoken).join(', ') + '.');
  if (model.used > 0) parts.push(clockText(model.used) + ' used.');
  if (model.used > model.limit) parts.push(clockText(model.used - model.limit) + ' over the limit.');
  return parts.join(' ');
}

// The track parts with the practice label (for patchTrack each tick).
export const practiceTrackParts = (model) => Object.assign(trackParts(model, {}), { label: practiceTrackLabel(model) });

// The full practice track: copied from events/js/time-track.js trackHtml (keep in sync; a test checks the markup), with
// the practice label (trackHtml takes no label).
export function practiceTrackHtml(model, id) {
  const p = practiceTrackParts(model);
  return `<div class="track"${id ? ` id="${esc(id)}"` : ''}><div class="track-img" role="img" aria-label="${esc(p.label)}">`
    + `${p.bar}<span class="track-ticks" aria-hidden="true">${p.ticks}</span></div></div>`;
}

// The speaker view's model for a practice clock (the practice clock has no grace: practice-room.js practiceGrace is 0,
// and this model assumes it). tf: timer.js timerFace (grace 0); pf: practiceFace; opts: { limit,
// code }. The phase words stay ("1:00 left", "Time", "Over time": the live region speaks them), every phase is
// neutral, the digits and the line under them are the card's ("7:48", "of 10:00"), and past the limit the stage is
// 'practice-over' (practice.css tints the digits only). 'ready', 'speaking', 'last' and 'stopped' stay as they are.
export function practiceSpeakerModel(tf, pf, opts) {
  const o = opts || {};
  const m = speakerModel(tf, { points: signalPoints(o.limit, 0), grace: 0, code: o.code });
  const stage = tf && (tf.stage === 'grace' || tf.stage === 'over') ? 'practice-over' : m.stage;
  return Object.assign({}, m, { stage, digits: pf.digits, sub: pf.sub, phase: Object.assign({}, m.phase, { tone: '' }) });
}

// The clock card as HTML text. m: { face, track (practiceTrack), canMark, note, noteMax }.
export function clockCardHtml(m) {
  const f = m.face;
  const p = cardPrimary(f.stage);
  const mark = f.stage === 'running' && m.canMark ? '<button class="b pr-mark" type="button" data-pr="mark" data-key="pr-mark">Mark section</button>' : '';
  const note = f.stage === 'stopped' ? `<div class="pr-note"><label class="field"><span>Note</span><input id="pr-note" maxlength="${Number(m.noteMax) || 140}" autocomplete="off" aria-describedby="pr-note-help" value="${esc(m.note || '')}"></label>
      <p class="field-help" id="pr-note-help">Stays on this device.</p></div>` : '';
  return `<div class="pr-timer" id="pr-timer">
    <div class="pr-card" id="pr-card">
      <p class="pr-word" id="pr-word">${esc(f.word)}</p>
      <p class="pr-digits${f.over ? ' is-over' : ''}" id="pr-digits" aria-hidden="true">${esc(f.digits)}</p>
      <p class="pr-sub" id="pr-sub">${esc(f.sub)}</p>
      ${m.track ? practiceTrackHtml(m.track.model, 'pr-track') : ''}
      <p class="signal-chip" id="pr-chip" hidden></p>
    </div>
    ${note}
    <div class="pr-btns"><button class="b primary pr-go" type="button" data-pr="${p.act}" data-key="pr-go">${icon(p.act === 'stop' ? 'pause' : p.act === 'start' ? 'play' : 'circle-check', 20)}${esc(p.label)}</button>${mark}</div>
    ${stickyHtml(f, m.track)}
  </div>`;
}

// The sticky bar on a phone (the room's .timer-mini look): the word, the time, the mini track, and the one start or
// stop button. A stopped run shows no button there: Save run sits by its note on the card.
export function stickyHtml(face, track) {
  const btn = face.stage === 'stopped' ? '' : `<button class="b small primary" type="button" data-pr="${face.running ? 'stop' : 'start'}">${face.running ? 'Stop' : 'Start'}</button>`;
  return `<div class="timer-mini pr-mini" id="pr-mini" role="group" aria-label="Timer">
      <span class="tm-word" id="pr-mini-word">${esc(face.word)}</span>
      <span class="tm-digits${face.over ? ' is-over' : ''}" id="pr-mini-digits" aria-hidden="true">${esc(face.digits)}</span>
      <span class="tm-track" id="pr-mini-track">${track ? miniTrackHtml(track.model) : ''}</span>
      ${btn}</div>`;
}

// One cue step for the practice clock (timer-cue.js): the buzz and the spoken line at a signal point, once each.
// state: the last state (or null). Returns { state, cue }. At the limit the cue says "Time" with two taps (not "Over
// time" with three): nothing fires after the limit. kind 'time' is a practice-only kind (timer-cue.js has 'point',
// 'grace' and 'over'); the room reads only text and pattern.
export function practiceCue(state, face, limit, grace) {
  const res = cueStep(state, { id: 'practice', running: face.running, left: face.left, points: signalPoints(limit, grace), grace });
  if (res.cue && res.cue.at === 0) return { state: res.state, cue: Object.assign({}, res.cue, { kind: 'time', text: 'Time', pattern: PATTERNS.grace }) };
  return res;
}

// ---------- DOM helpers ----------
// patchTrack: copied from events/js/timer-view.js:46 (patchTrack). It updates the card's track in place each tick, so
// a screen reader on the card keeps its place: only the parts whose text changed are written. The practice track has
// no phase row, so the phase part of the original is left out.
const trackSeen = new WeakMap();
export function patchTrack(tr, parts) {
  const img = tr && tr.querySelector('.track-img');
  if (!img) return [];
  const prev = trackSeen.get(tr) || {};
  const wrote = [];
  if (parts.label !== prev.label && img.getAttribute('aria-label') !== parts.label) { img.setAttribute('aria-label', parts.label); wrote.push('label'); }
  const bar = img.querySelector('.track-bar');
  if (parts.bar !== prev.bar && bar) { bar.outerHTML = parts.bar; wrote.push('bar'); }
  const ticks = img.querySelector('.track-ticks');
  if (parts.ticks !== prev.ticks && ticks) { ticks.innerHTML = parts.ticks; wrote.push('ticks'); }
  trackSeen.set(tr, parts);
  return wrote;
}

// The sticky bar observer: copied from the observer in events/js/timer-view.js:222 (watchCard). The bar shows while
// the big card is out of view (the CSS shows it on a narrow screen only). Returns { watch(card, mini), stop() }; a
// redraw keeps the bar on when it was on, so a tap in the bar does not make it blink.
export function createStickyWatch() {
  let seen = null;
  let barOn = false;
  function stop() { if (seen) { seen.disconnect(); seen = null; } }
  function watch(card, mini) {
    stop();
    if (!card || !mini || typeof IntersectionObserver !== 'function') return;
    mini.classList.toggle('is-on', barOn);
    seen = new IntersectionObserver((list) => { const it = list[list.length - 1]; barOn = !it.isIntersecting && it.boundingClientRect.top < 0; mini.classList.toggle('is-on', barOn); });
    seen.observe(card);
  }
  return { watch, stop: () => { stop(); barOn = false; } };
}
