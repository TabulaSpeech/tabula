// Speech Events: the timer card as HTML text. Pure: every function here turns a face (timer.js timerFace or prep.js
// sharedFace) and a track model into HTML text, with no DOM, no clock and no state, so Node tests call them directly.
// The Room screen's timer view (timer-view.js createTimerView) owns the state, the two drivers and the DOM, and calls
// these builders to draw and to update the card in place.
// Cleanup (2026-11-25): split out of timer-view.js, with no change to the HTML. The design notes for each part are
// in timer-view.js (E5, E11 and the design build, docs/design/EVENTS-DESIGN-REVIEW.md §2.4–§2.7).
import { escapeHtml as esc } from '../../core/sheets.js';
import { icon } from './icons.js';
import { statusPillHtml } from './status-pill.js';
import { phasesHtml } from './phase-bar.js';
import { trackModel, trackHtml, miniTrackHtml, piecesFor, pointsFor } from './time-track.js';
import { clockText } from './timer.js';
import { primaryLabel, nudgeDue } from './adjust-time.js';

// The over-grace line inside the card ('' when the flag is off). Design build (top 10 #2): it sits in the card, and
// "Clear over grace" is a quiet button (a rare fix). After a stop the result pill under the digits says it, so the
// line keeps only the clear button.
export const overGraceHtml = (face) => (face.overGrace ? `<div class="timer-flag">${face.stage === 'stopped' && face.used > 0 ? '' : statusPillHtml('err', 'Over grace')}
      <button class="b small quiet" type="button" data-tact="clear">Clear over grace</button></div>` : '');

// The result of a stopped speech (top 10 #2), or null before any time and while the clock runs: 'inside', 'grace'
// or 'over', with the amount past the limit. On a prep event the face's left is of the speech part.
export function stoppedResult(face, grace) {
  if (!face || face.stage !== 'stopped' || !(face.used > 0)) return null;
  const past = -face.left;
  if (past <= 0) return { kind: 'inside', past: 0 };
  return { kind: past <= grace ? 'grace' : 'over', past };
}
const RESULT_PILL = { inside: ['', 'circle-check', () => 'Inside time'], grace: ['caution', 'info', (p) => 'Grace +' + clockText(p)], over: ['err', 'circle-alert', (p) => 'Over grace +' + clockText(p)] };
// The pill under the digits for a stoppedResult ('' for null: before any time and while the clock runs).
function resultPill(r) {
  if (!r) return '';
  const [tone, ic, word] = RESULT_PILL[r.kind];
  return statusPillHtml(tone, word(r.past), ic, 'id="timer-result"');
}

// What the card shows: after a stop the big digits are the final time used (9:20), not the time left (top 10 #2).
export function cardFace(face) {
  return face && face.stage === 'stopped' && face.used > 0 ? Object.assign({}, face, { digits: clockText(face.used), sub: 'used' }) : face;
}

// The phase row of a prep event (DESIGN.md §4.2 "Prep" then "Speech"), as a phase-bar.js model. face: prep.js
// sharedFace(...). Prep shows its time once it has some; it freezes when the speech starts.
export function prepPhaseModel(face) {
  const inSpeech = face.phase === 'speech';
  const current = face.phase === 'ready' ? -1 : !inSpeech ? 0 : face.running || !face.used ? 1 : 2;
  // Short, to match the primary's labels (2026-11-30): the button says what to tap.
  const next = current === -1 ? 'Next: Prep.'
    : current === 0 ? 'Next: Speech.'
      : current === 2 ? 'Prep and speech are done.' : '';
  return {
    label: 'Prep, then speech',
    phases: [{ id: 'prep', label: 'Prep', time: face.prepUsed ? clockText(face.prepUsed) : '' }, { id: 'speech', label: 'Speech', time: inSpeech && face.used ? clockText(face.used) : '' }],
    current, next,
  };
}

// The track for the card (time-track.js model, plus the phase row HTML). Pure. phasesFor(entry, event, now, limit):
// optional, the phase model of a family with phases of its own (F4 runs.js runsBarModel); a prep event uses
// prepPhaseModel; other events have no phase row.
export function cardTrack(entry, event, face, limit, grace, now, phasesFor) {
  const model = trackModel({ limit, grace, pieces: piecesFor(entry, event, limit, now), points: pointsFor(entry, event, limit, grace, now), running: face.running });
  const pm = phasesFor ? phasesFor(entry, event, now, limit) : face.phase ? prepPhaseModel(face) : null;
  return { model, phases: pm ? phasesHtml(pm, { id: 'card-phases' }) : '' };
}

// The one start / stop button of a face, as { tact, label }. The speaker view draws it (it keeps Start / Stop only);
// the card's own primary is goFor below (2026-11-30).
// startWord (optional; color review §6 PCC): the word before any time, as "Start Pro" (a family names its first part).
export function mainButton(face, startWord) {
  if (face.phase === 'ready') return { tact: 'prep', label: 'Start prep' };
  if (face.phase && face.phase !== 'speech') return { tact: 'speech', label: 'Speech started' };
  return { tact: 'startstop', label: face.running ? 'Stop' : face.used ? 'Resume' : startWord || 'Start' };
}

// The card's buttons (2026-11-30, one changing primary): one solid primary in a fixed spot (the timer-go slot; only its
// label changes, adjust-time.js primaryLabel), the quiet secondaries of that state after it, and one quiet "Adjust"
// under it that opens the time fixes (−10 s, +10 s, Set time, Reset time) in a sheet. Each label keeps its own action
// and key: only the button that starts, stops or resumes a clock has data-key="startstop" (Space and the focus find
// it), so Space never moves the room on.
const btnAttrs = (g) => `data-${g.attr}="${esc(g.value)}" data-key="${esc(g.key)}"`;
// The solid primary. g: primaryLabel(...); solid: false when the header's "Rank the room" holds the fill.
const goHtml = (g, solid) => `<button class="b${solid ? ' primary' : ''} timer-go" type="button" ${btnAttrs(g)}>${icon(g.icon, 20)}${esc(g.label)}</button>`;
const quietHtml = (tact, label, key, cls) => `<button class="b quiet${cls ? ' ' + cls : ''}" type="button" data-tact="${tact}"${key ? ` data-key="${key}"` : ''}>${esc(label)}</button>`;

// The default primary for a face (no room around it: a Node test, or a host with no primaryFor). startWord: the word
// before any time ("Start Pro"). primary: the room's primary (room-primary.js): after a stop only 'rank' means nobody
// waits ('timer' is never the room's answer for a stopped speech, so a call with no room gets "Next speaker").
export function goFor(face, primary, startWord) {
  const g = primaryLabel({ running: face.running, used: face.used, phase: face.phase, next: primary !== 'rank' });
  return g && startWord && g.label === 'Start' ? Object.assign({}, g, { label: startWord }) : g;
}

// The room's step over a clock button (pure): a speaker who is not up (cross-entered, or done) while another waits
// or all are done gets "Next speaker" or nothing, so the card, its bar and the sheet's footer agree. g: primaryLabel.
export function roomGo(g, face, p) {
  const ready = !face.phase || face.phase === 'ready';
  if (g && g.key === 'startstop' && !face.running && ready && (p === 'next' || p === 'rank')) return p === 'next' ? primaryLabel({ used: 1, next: true }) : null;
  return g;
}

// The quiet secondaries for a state, as HTML text. face: the card's face; g: the primary (null: nothing solid).
function quietButtons(face, g) {
  if (face.phase === 'ready') return quietHtml('speech', 'Start speech');
  if (face.phase && face.phase !== 'speech') return quietHtml('prep', face.running ? 'Stop prep' : 'Resume prep');
  if (g && g.key === 'startstop') return '';
  // While a split entry's first run is on, a quiet Stop stays; after a stop, Resume is quiet (the primary moved on).
  // With nothing solid (every speaker done), the quiet Resume takes the fixed timer-go spot.
  if (face.running) return quietHtml('startstop', 'Stop', 'startstop', g ? '' : 'timer-go');
  return quietHtml('startstop', face.used ? 'Resume' : 'Start', 'startstop', g ? '' : 'timer-go');
}

// The quiet "Adjust" button under the primary (sliders icon, always with the word).
export const adjustButtonHtml = '<button class="b quiet timer-adjust" type="button" data-tact="adjust" id="timer-adjust">' + icon('sliders-horizontal') + 'Adjust</button>';
// The quiet nudge line ("Clock off? Adjust"), '' when it is not due (adjust-time.js nudgeDue). A tap opens the sheet.
export const nudgeHtml = (due) => (due ? '<button class="b quiet small adjust-nudge" type="button" data-tact="adjust">Clock off? Adjust</button>' : '');

// The last speech run's start and stop (ms) for the nudge: the clock writes one per stop (timer.js stoppedTiming).
export function lastRun(entry) {
  const runs = (entry && entry.timing && entry.timing.runs) || [];
  for (let i = runs.length - 1; i >= 0; i--) if (runs[i] && runs[i].kind === 'speech') return runs[i];
  return null;
}
// Is the nudge due for this entry now? face: the card's face; limit: the speech limit; on: the host's nudge option.
export function cardNudge(entry, face, limit, on) {
  if (!face) return false;
  const inSpeech = !face.phase || face.phase === 'speech';
  // The short-run check only while the time is still that short: a fix (Set 4:30) ends the nudge.
  const r = !face.running && inSpeech && face.used <= 5 ? lastRun(entry) : null;
  return nudgeDue({ nudge: on, startedAt: r && r.startedAt, stoppedAt: r && r.stoppedAt, used: inSpeech ? face.used : 0, limit });
}

// The sticky compact bar (OD1 A; review §2.4 change 2): stage word, time, mini track and the card's one primary, with
// the same label. While a clock runs under another primary (a split entry's first run), a small quiet Stop stays. It
// shows only on a narrow screen while the big card is out of view (the CSS and an IntersectionObserver turn it on).
// The digits are hidden from screen readers, as on the card (the word says the stage).
// primary: the room's primary ('timer' when left out). g (optional): the card's primary (goFor when left out).
export function stickyBarHtml(face, track, primary, startWord, g) {
  const p = primary || 'timer';
  const go = g === undefined ? goFor(face, p, startWord) : g;
  const shown = cardFace(face);
  const main = go ? `<button class="b small${p === 'rank' ? '' : ' primary'}" type="button" data-${go.attr}="${esc(go.value)}">${esc(go.label)}</button>`
    : `<button class="b small" type="button" data-tact="startstop">${face.used ? 'Resume' : 'Start'}</button>`;
  const stop = go && go.key !== 'startstop' && face.running ? '<button class="b small quiet" type="button" data-tact="startstop">Stop</button>' : '';
  return `<div class="timer-mini stage-${face.stage}" id="timer-mini" role="group" aria-label="Timer">
      <span class="tm-word" id="tm-word">${esc(face.word)}</span>
      <span class="tm-digits" id="tm-digits" aria-hidden="true">${esc(shown.digits)}</span>
      <span class="tm-track" id="tm-track">${track ? miniTrackHtml(track.model) : ''}</span>
      ${main}${stop}</div>`;
}

// The timer card for one entry as HTML text. face: timerFace(...). The stage shows as a fill of the whole card plus a
// word (DESIGN.md §3); colour never carries the meaning alone.
// limit: the event's limit (on a prep event, the shared limit for prep and speech). track: cardTrack(...) (optional;
// without it the card has no signal track and no sticky bar).
// opts (optional): { primary: 'timer' | 'next' | 'rank' | 'other' (room-primary.js; 'other': a view's holdsPrimary,
// as the split entry's next run), go: the card's primary (adjust-time.js primaryLabel; goFor when left out),
// startWord ("Start Pro"), phaseText: the part on now above the digits ("Pro speech"), nudge: the "Clock off?" line
// is due }.
export function timerHtml(entry, face, limit, grace, track, opts) {
  // Copy trim E8: a pill and the undo button on the card, not directions to the roster menu.
  if (entry.status === 'noShow') return `<p class="timer-none">${statusPillHtml('outline', 'No show')} <button class="b small" type="button" data-act="show" data-id="${esc(entry.id)}" data-key="ns-timer-${esc(entry.id)}">Undo no show</button></p>`;
  const o = opts || {};
  const p = o.primary || 'timer';
  const over = overGraceHtml(face);
  const shared = Boolean(face.phase);
  const shown = cardFace(face);
  const res = stoppedResult(face, grace);
  const result = resultPill(res);
  const go = roomGo(o.go === undefined ? goFor(face, p, o.startWord) : o.go, face, p);
  const btns = `${go ? goHtml(go, p !== 'rank') : ''}${quietButtons(face, go)}`;
  return `<div class="timer-box" id="timer-box">
    <div class="timer-card stage-${face.stage}" id="timer-card"${res ? ` data-result="${res.kind}"` : ''}>
      ${o.phaseText ? `<p class="timer-phase" id="timer-phase">${esc(o.phaseText)}</p>` : ''}
      <p class="timer-word" id="timer-word">${esc(face.word)}</p>
      <p class="timer-digits" id="timer-digits" aria-hidden="true">${esc(shown.digits)}</p>
      <p class="timer-sub" id="timer-sub">${esc(shown.sub)}</p>
      ${result ? `<p class="timer-result">${result}</p>` : ''}
      ${track ? trackHtml(track.model, { id: 'timer-track', phases: track.phases }) : ''}
      <p class="signal-chip" id="signal-chip" hidden></p>
      <p class="timer-limit">Limit ${clockText(limit)}${shared ? ' for prep and speech' : ''} · grace ${clockText(grace)}</p>
      <div id="timer-flagbox">${over}</div>
      <div class="timer-nudge" id="timer-nudge">${nudgeHtml(Boolean(o.nudge))}</div>
    </div>
    <div class="timer-btns">
      ${btns}
    </div>
    <div class="timer-more">${adjustButtonHtml}</div>${track ? stickyBarHtml(face, track, p, o.startWord, go) : ''}</div>`;
}

// The time on a roster row (after the code): the time used (on a prep event, prep and speech), once there is some.
export const rowTimeHtml = (entry, used) => (used > 0 || (entry.timing && (entry.timing.run || entry.timing.prepRun)) ? `<span class="row-time" data-time="${esc(entry.id)}">${clockText(used)}</span>` : '');

// The roster row's time while the room is open: none while the speaker speaks (the timer card shows it, and the name
// keeps its room; review §2.4 change 6), else rowTimeHtml.
export const rosterTimeHtml = (entry, used) => (entry.status === 'speaking' ? '' : rowTimeHtml(entry, used));

// The line under a roster row's name (D3-A): the mini track of a speech with time, and "Over grace" in words when the
// flag is on. Nothing while the speaker speaks, for a no show, or before any time. track: time-track.js rowTrackHtml.
export function rowTrackLine(entry, used, track) {
  if (!entry || entry.status === 'speaking' || entry.status === 'noShow' || !(used > 0)) return '';
  const over = entry.timing && entry.timing.overGrace ? ' ' + statusPillHtml('err', 'Over grace', 'circle-alert') : '';
  return `<span class="row-track">${track}${over}</span>`;
}
