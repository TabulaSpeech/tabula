// Speech Events: the shortcut list (step E4; DESIGN.md §1 rule 10: one key registry). core/keys.js does the matching;
// this file only names the app's keys. Pure.
// Scopes: each screen puts its own scope in ctx.scopes while it shows ('room', 'rank'); 'global' is on every screen.
// single: a one-key shortcut (obeys the single-key off switch). A shortcut without typing: true never runs while a
// text box has focus, so number keys still type in a box. noFocus: only when nothing has focus (Space keeps its own
// job on a button).
import { createKeymap } from '../../core/keys.js';

// ---------- the tag keys (the comment sheet's Tags row: the comment kit's kit-view.js, mountTagRow) ----------
// With a fine pointer (a mouse or a trackpad), + marks the focused tag chip as a strength and - as one to work on,
// without the menu; the same key again takes the mark off. local: the Tags row matches them itself, only while a tag
// chip has focus, so the app's key handler skips them and the keyboard sheet still lists them. The key names are
// words because core/keys.js reads '+' as a joiner; tagKeyKind below reads the real characters. Both "-" (hyphen) and
// "−" (U+2212, the minus sign some layouts and the number pad make) count.
export const TAG_KEY_CHARS = Object.freeze({ strength: Object.freeze(['+']), toWork: Object.freeze(['-', '\u2212']) });
const TAG_SHORTCUTS = [
  { id: 'tagStrength', keys: { mac: 'Plus', other: 'Plus' }, single: true, local: true, scope: 'room', action: 'tagStrength', label: 'Mark the focused tag as a strength', group: 'Room' },
  { id: 'tagToWork', keys: { mac: 'Minus', other: 'Minus' }, single: true, local: true, scope: 'room', action: 'tagToWork', label: 'Mark the focused tag as to work on', group: 'Room' },
];
// The kind a key press marks on a tag chip: 'strength', 'toWork' or null. ev: a browser key event or the same plain
// shape. Never with Cmd, Ctrl or Alt (AltGr is fine), never on key repeat or while composing text.
export function tagKeyKind(ev) {
  if (!ev || ev.metaKey || ev.ctrlKey || ev.repeat || ev.isComposing) return null;
  if (ev.altKey && !(typeof ev.getModifierState === 'function' && ev.getModifierState('AltGraph'))) return null;
  for (const k of Object.keys(TAG_KEY_CHARS)) if (TAG_KEY_CHARS[k].includes(ev.key)) return k;
  return null;
}
// ---------- end of the tag keys ----------

// ---------- the practice keys (events/practice/, the solo practice room) ----------
// Space starts and stops the practice clock (noFocus: on a button Space presses it); M marks a new section while the
// clock runs. Their scope shows only on the practice screens, so they never clash with the room keys.
export const PRACTICE_SCOPE = 'practice';
const PRACTICE_SHORTCUTS = [
  { id: 'practiceStartStop', keys: { mac: 'Space', other: 'Space' }, single: true, noFocus: true, scope: PRACTICE_SCOPE, action: 'startStop', label: 'Start or stop the practice clock', group: 'Practice' },
  { id: 'practiceMark', keys: { mac: 'm', other: 'm' }, single: true, scope: PRACTICE_SCOPE, action: 'markSection', label: 'Mark a new section', group: 'Practice' },
];
// ---------- end of the practice keys ----------

const digit = (n) => ({ id: 'pick' + n, keys: { mac: String(n), other: String(n) }, single: true, scope: 'room', action: 'pick' + n, label: 'Pick speaker ' + n, group: 'Room' });

export const SHORTCUTS = Object.freeze([
  // Space starts and stops the clock (the debate Space rule, DESIGN.md §4.2). noFocus: on a button Space presses it.
  { id: 'startStop', keys: { mac: 'Space', other: 'Space' }, single: true, noFocus: true, scope: 'room', action: 'startStop', label: 'Start or stop the clock', group: 'Timer' },
  ...[1, 2, 3, 4, 5, 6, 7, 8].map(digit),
  // Step S4 (EXPERIENCE.md §2.5): a room over 8 types the place number, then Enter (number-pick.js). 9 and 0 only
  // count in such a room. Enter runs only when digits wait; otherwise it keeps its own job (room-screen.js run).
  { id: 'num9', keys: { mac: '9', other: '9' }, single: true, scope: 'room', action: 'num9', label: 'Type 9 in rooms over 8', group: 'Room' },
  { id: 'num0', keys: { mac: '0', other: '0' }, single: true, scope: 'room', action: 'num0', label: 'Type 0 in rooms over 8', group: 'Room' },
  { id: 'numEnter', keys: { mac: 'Enter', other: 'Enter' }, single: true, scope: 'room', action: 'numEnter', label: 'Pick the speaker number you typed', group: 'Room' },
  // "?" opens the keyboard sheet on every screen (help-menu.js showShortcuts). single: the single-key switch turns it off.
  { id: 'shortcuts', keys: { mac: '?', other: '?' }, single: true, scope: 'global', action: 'shortcuts', label: 'Keyboard shortcuts', group: 'Anywhere' },
  // Step S2 (EXPERIENCE.md §7): the palette, on every screen. typing: it also opens from a text box (it is a modifier
  // combo, so it never types a character). ⌘K on Mac, Ctrl+K elsewhere; core/keys.js accepts either.
  { id: 'palette', keys: { mac: 'Meta+k', other: 'Meta+k' }, typing: true, scope: 'global', action: 'palette', label: 'Search and commands', group: 'Anywhere' },
  ...TAG_SHORTCUTS,
  ...PRACTICE_SHORTCUTS,
  { id: 'setupStart', keys: { mac: 'Meta+Enter', other: 'Meta+Enter' }, typing: true, scope: 'setup', action: 'setupStart', label: 'Start the room', group: 'Setup' },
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

// ---------- the rating sheet keys (Rate screen) ----------
// The rating sheet (rate-screen.js) matches these in its own key handler while it is open; the app keymap waits then
// (app.js). They are not in SHORTCUTS, so they never run on a screen. A digit sets the rating and never moves on, so
// a mistyped rating can be fixed at once; Enter goes to the next speaker. 0 is 10 on a 1 to 10 scale (score-view.js
// digitValue). [ and ] are the sheet's own Previous and Next (core/sheet.js); they are listed here for the keyboard
// sheet. Not numEnter: that is the Room key "Pick the speaker number you typed".
export const RATE_SCOPE = 'rate';
const rateKey = (id, k, label) => ({ id, keys: { mac: k, other: k }, single: true, scope: RATE_SCOPE, action: id, label, group: 'Rate' });
export const RATE_SHORTCUTS = Object.freeze([
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => rateKey('rate' + n, String(n), 'Rate ' + n)),
  rateKey('rate0', '0', 'Rate 10 (scales 1 to 10)'),
  rateKey('rateEnter', 'Enter', 'Next speaker'),
  rateKey('ratePrev', '[', 'Previous speaker'),
  rateKey('rateNext', ']', 'Next speaker'),
]);
export const rateKeymap = createKeymap(RATE_SHORTCUTS);
// The digit of a rate1..rate9 or rate0 action, or null.
export const rateDigit = (action) => (/^rate[0-9]$/.test(action || '') ? Number(action.slice(4)) : null);

// The keyboard sheet's group order. A group that is not on the list goes last, never first.
export const GROUP_ORDER = Object.freeze(['Timer', 'Room', 'Practice', 'Rate', 'Congress', 'Setup', 'Anywhere']);
const groupRank = (group) => { const i = GROUP_ORDER.indexOf(group); return i < 0 ? GROUP_ORDER.length : i; };
// The list in GROUP_ORDER, a stable sort: rows keep their order inside a group.
export const byGroup = (list) => list.map((e, i) => [e, i]).sort((a, b) => groupRank(a[0].group) - groupRank(b[0].group) || a[1] - b[1]).map((x) => x[0]);

// The keyboard sheet: every key a judge can press, the app's list and the Congress Log and rating sheet keys, in
// GROUP_ORDER. For the sheet only (shortcutRows); key presses go through keymap above, the Log's own registry, or
// rateKeymap.
export const sheetKeymap = createKeymap(byGroup(SHORTCUTS.concat(CONGRESS_SHORTCUTS, RATE_SHORTCUTS)));

// A browser key event in the plain shape core/keys.js matches ({ code, key, meta, ctrl, alt, shift, ... }).
export const keyOf = (ev) => ({ code: ev.code, key: ev.key, meta: ev.metaKey, ctrl: ev.ctrlKey, alt: ev.altKey, shift: ev.shiftKey,
  repeat: ev.repeat, composing: ev.isComposing, altGraph: Boolean(ev.getModifierState && ev.getModifierState('AltGraph')) });

// The speaker number of a 'pickN' action, or null.
export const pickNumber = (action) => (/^pick([1-8])$/.test(action || '') ? Number(action.slice(4)) : null);

(globalThis.TabulaEvents = globalThis.TabulaEvents || {}).keys = Object.freeze({ SHORTCUTS, CONGRESS_SHORTCUTS, RATE_SHORTCUTS, GROUP_ORDER, byGroup, keymap, rateKeymap, sheetKeymap, keyOf, pickNumber, rateDigit, tagKeyKind });
