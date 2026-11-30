// Speech Events: the shortcut list (step E4; DESIGN.md §1 rule 10: one key registry). core/keys.js does the matching;
// this file only names the app's keys. Pure.
// Scopes: each screen puts its own scope in ctx.scopes while it shows ('room', 'rank'); 'global' is on every screen.
// single: a one-key shortcut (obeys the single-key off switch). A shortcut without typing: true never runs while a
// text box has focus, so number keys still type in a box. noFocus: only when nothing has focus (Space keeps its own
// job on a button).
import { createKeymap } from '../../core/keys.js';

const digit = (n) => ({ id: 'pick' + n, keys: { mac: String(n), other: String(n) }, single: true, scope: 'room', action: 'pick' + n, label: 'Pick speaker ' + n, group: 'Room' });

export const SHORTCUTS = Object.freeze([
  // Space starts and stops the clock (the debate Space rule, DESIGN.md §4.2). noFocus: on a button Space presses it.
  { id: 'startStop', keys: { mac: 'Space', other: 'Space' }, single: true, noFocus: true, scope: 'room', action: 'startStop', label: 'Start or stop the clock', group: 'Room' },
  ...[1, 2, 3, 4, 5, 6, 7, 8].map(digit),
  // Step S4 (EXPERIENCE.md §2.5): a room over 8 types the place number, then Enter (number-pick.js). 9 and 0 only
  // count in such a room. Enter runs only when digits wait; otherwise it keeps its own job (room-screen.js run).
  { id: 'num9', keys: { mac: '9', other: '9' }, single: true, scope: 'room', action: 'num9', label: 'Type 9 in rooms over 8', group: 'Room' },
  { id: 'num0', keys: { mac: '0', other: '0' }, single: true, scope: 'room', action: 'num0', label: 'Type 0 in rooms over 8', group: 'Room' },
  { id: 'numEnter', keys: { mac: 'Enter', other: 'Enter' }, single: true, scope: 'room', action: 'numEnter', label: 'Pick the speaker number you typed', group: 'Room' },
  // Step S2 (EXPERIENCE.md §7): the palette, on every screen. typing: it also opens from a text box (it is a modifier
  // combo, so it never types a character). ⌘K on Mac, Ctrl+K elsewhere; core/keys.js accepts either.
  { id: 'palette', keys: { mac: 'Meta+k', other: 'Meta+k' }, typing: true, scope: 'global', action: 'palette', label: 'Search and commands', group: 'Page' },
]);

export const keymap = createKeymap(SHORTCUTS);

// The Congress Log keys. They live here so the keyboard sheet in Settings lists them with the same labels the Log
// buttons use. They are not in SHORTCUTS: the Log adds them to its own registry while it shows
// (events/congress/keys.js), and that registry refuses a key the app list already holds. cact: the data-cact of the
// Log button each key presses.
export const CONGRESS_SCOPE = 'congress-log';
const congressKey = (id, k, label, cact) => ({ id, keys: { mac: k, other: k }, single: true, scope: CONGRESS_SCOPE, action: id, cact, label, group: 'Congress' });
export const CONGRESS_SHORTCUTS = Object.freeze([
  congressKey('cgNext', 'n', 'Next speech', 'next'),
  congressKey('cgQuestions', 'q', 'Start questions', 'questions'),
  congressKey('cgEnd', 'e', 'End speech', 'end'),
]);

// The keyboard sheet: every key a judge can press, the app's list and then the Congress Log keys. For the sheet
// only (shortcutRows); key presses go through keymap above, or the Log's own registry.
export const sheetKeymap = createKeymap(SHORTCUTS.concat(CONGRESS_SHORTCUTS));

// A browser key event in the plain shape core/keys.js matches ({ code, key, meta, ctrl, alt, shift, ... }).
export const keyOf = (ev) => ({ code: ev.code, key: ev.key, meta: ev.metaKey, ctrl: ev.ctrlKey, alt: ev.altKey, shift: ev.shiftKey,
  repeat: ev.repeat, composing: ev.isComposing, altGraph: Boolean(ev.getModifierState && ev.getModifierState('AltGraph')) });

// The speaker number of a 'pickN' action, or null.
export const pickNumber = (action) => (/^pick([1-8])$/.test(action || '') ? Number(action.slice(4)) : null);

(globalThis.TabulaEvents = globalThis.TabulaEvents || {}).keys = Object.freeze({ SHORTCUTS, CONGRESS_SHORTCUTS, keymap, sheetKeymap, keyOf, pickNumber });
