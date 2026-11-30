// Timer cues on the page (DESIGN.md §4.2, ARCHITECTURE.md §10): the buzz and the spoken line at each signal point,
// Big digits on the timer card, and the two switches on the Timer and signals page of Settings (Vibrate, Big digits). The rules
// for which cue fires when are in timer-cue.js (pure). timer-view.js calls cueTick on each tick of a running speech
// clock and cueMount after the card is drawn; it adds no driver, no timer and no key binding. Both switches are off by
// default and are stored on this device with the other settings (settings.js withSetting).
// The spoken line goes to the page's one polite live region (#sr-status, through ui.announce), once per point.
import { switchHtml } from './settings-pages.js';
import { signalPoints } from './timer.js';
import { cueStep, forgetCues } from './timer-cue.js';
import { withSetting, TIMER_VIBRATE_KEY, TIMER_BIG_KEY } from './settings.js';

export const vibrateOn = (s) => Boolean(s && s[TIMER_VIBRATE_KEY] === true);
export const bigOn = (s) => Boolean(s && s[TIMER_BIG_KEY] === true);

/** Can this browser vibrate? The Vibrate switch shows only where it can. nav: for tests (default: navigator). */
export const canVibrate = (nav) => {
  const n = nav === undefined ? globalThis.navigator : nav;
  return Boolean(n && typeof n.vibrate === 'function');
};
function vibrate(pattern) {
  try { globalThis.navigator.vibrate(pattern); } catch { /* vibrate() refused or not allowed */ }
}

// The Timer and signals page of Settings: the two switch rows, as HTML text (the shared switch, settings-pages.js).
// s: the settings. vib: canVibrate() (the Vibrate switch is left out when the browser cannot vibrate).
export function timerCueSettingsHtml(s, vib) {
  const vibPart = vib ? switchHtml('set-vibrate', vibrateOn(s), 'Vibrate at signals', 'A short buzz at each signal: one for a time signal, two when grace starts, three when grace is over.') : '';
  return vibPart + switchHtml('set-big', bigOn(s), 'Big digits', 'Big digits make the time easier to read from far away.');
}

/** Settings: a change on the page. env: { settings(), saveSettings(s) }. Returns true when it was one of the two
 * switches (and saves it). */
export function timerCueSettingChange(env, target) {
  const m = target && /^set-(vibrate|big)$/.exec(target.id || '');
  if (!m) return false;
  const on = Boolean(target.checked);
  env.saveSettings(withSetting(env.settings(), m[1] === 'vibrate' ? TIMER_VIBRATE_KEY : TIMER_BIG_KEY, on));
  if (m[1] === 'vibrate' && !on && canVibrate()) vibrate(0); // stop a buzz that is still going
  return true;
}

// ---------- on the Room screen ----------
let cueState = null; // timer-cue.js state, kept while the page is open
const keyOf = (room, entry) => (room && room.id ? room.id + '/' : '') + entry.id;

/**
 * Each tick of a running speech clock: fire the cue for a signal point once (timer-cue.js). env: { settings(), ui }.
 * room, entry: the room and the running entry. face: timer.js timerFace (or prep.js sharedFace). limit: the speech
 * part's own limit (on a prep event, what prep left of the shared limit); grace in seconds. quiet: true while another
 * view speaks the signals itself (the speaker view, while it is open): the point is still marked and the buzz still
 * comes, but nothing is spoken here, so a screen reader hears one line per signal.
 * Returns the cue that fired, or null.
 */
export function cueTick(env, room, entry, face, limit, grace, quiet) {
  if (!entry || !face) return null;
  const res = cueStep(cueState, { id: keyOf(room, entry), running: face.running, left: face.left, points: signalPoints(limit, grace), grace });
  cueState = res.state;
  const cue = res.cue;
  if (!cue) return null;
  const s = env.settings ? env.settings() : null;
  if (vibrateOn(s) && canVibrate()) vibrate(cue.pattern.slice());
  if (!quiet) env.ui.announce(entry.code + ': ' + cue.text);
  return cue;
}

// Forget what has fired (for tests).
export const resetCues = () => { cueState = null; };

// Only the explicit Reset time action starts a new speech. Return an Undo that restores just this entry,
// preserving cues from any other entry timed since the reset.
export function resetSpeechCues(room, entry) {
  const key = keyOf(room, entry);
  const before = cueState && cueState[key];
  cueState = forgetCues(cueState, [key]);
  return () => {
    cueState = before ? Object.assign({}, cueState, { [key]: before }) : forgetCues(cueState, [key]);
  };
}

/** After the card is drawn, apply Big digits. A redraw never changes the speech's cue history. */
export function cueMount(env, box) {
  if (box) box.classList.toggle('cue-big', bigOn(env.settings ? env.settings() : null));
}

(globalThis.TabulaEvents = globalThis.TabulaEvents || {}).timerCueView = Object.freeze({
  vibrateOn, bigOn, canVibrate, timerCueSettingsHtml, timerCueSettingChange, cueTick, cueMount, resetSpeechCues,
});
