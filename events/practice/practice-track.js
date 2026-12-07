// Practice on your own: the clock card of the practice room. The top half is pure (Node tests call it): the face (time
// used, "of 10:00", the one primary), the card and the sticky bar as HTML text. The bottom half is two small DOM
// helpers copied from the room timer, so this folder never imports timer-view.js (it reaches the settings and AI
// modules): patchTrack and the sticky-bar observer.
// The rules are the room's: timer.js for the time, time-track.js for the signal track, timer-cue.js for the buzz and
// the spoken line at a signal point. Only over time tints, and only the digits.
import { escapeHtml as esc } from '../../core/sheets.js';
import { icon } from '../js/icons.js';
import { clockText, usedAt, signalPoints } from '../js/timer.js';
import { cardTrack } from '../js/timer-card-html.js';
import { trackHtml, miniTrackHtml } from '../js/time-track.js';
import { cueStep } from '../js/timer-cue.js';

// The plain event the track and the signals see: a limit and nothing else, so no prep or phase row draws.
export const plainEvent = (id, limit) => ({ id: String(id || ''), timing: { limit } });

// The face of a practice clock. timing: timer.js timing; limit and grace in seconds.
// Returns { stage: 'ready' | 'running' | 'stopped', used, left, running, digits, sub, over, word }.
// digits: the time used ("2:14"), sub: "of 10:00", plus how far over once past the limit.
export function practiceFace(timing, limit, grace, now) {
  const t = timing || {};
  const running = Boolean(t.run);
  const used = usedAt(t, now, limit);
  const over = used > limit;
  const stage = running ? 'running' : used > 0 ? 'stopped' : 'ready';
  const word = stage === 'ready' ? 'Ready' : stage === 'running' ? 'Running' : 'Stopped';
  const sub = 'of ' + clockText(limit) + (over ? ' · ' + clockText(used - limit) + ' over' : '');
  return { stage, used, left: limit - used, running, digits: clockText(used), sub, over, word };
}

// The card's one solid primary for a stage: Start, Stop or Save run.
export const cardPrimary = (stage) => (stage === 'running' ? { act: 'stop', label: 'Stop' } : stage === 'stopped' ? { act: 'save', label: 'Save run' } : { act: 'start', label: 'Start' });
// The Adjust sheet's footer: Start, Stop or Resume (never Save run: the note box is on the card).
export const adjustPrimary = (stage) => (stage === 'running' ? 'Stop' : stage === 'stopped' ? 'Resume' : stage === 'ready' ? 'Start' : '');

// The track of the card: the room's cardTrack on a plain event.
export function practiceTrack(timing, eventId, face, limit, grace, now) {
  return cardTrack({ timing: timing || {} }, plainEvent(eventId, limit), { running: face.running }, limit, grace, now, null);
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
      ${m.track ? trackHtml(m.track.model, { id: 'pr-track' }) : ''}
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
// state: the last state (or null). Returns { state, cue }.
export const practiceCue = (state, face, limit, grace) => cueStep(state, { id: 'practice', running: face.running, left: face.left, points: signalPoints(limit, grace), grace });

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
