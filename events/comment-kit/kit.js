// Comment kit: the rules (pure; Node tests call them). Sentence starters per event family, and the length note.
// The starters are in starters.json (built into kit-data.js). The screens are kit-view.js.
//
// Nothing here leaves the device: no AI, no network. The check is a plain word list. It warns and never blocks.
import { STARTERS } from './kit-data.js';
import { familyOf } from '../js/data.js';

// The three kinds of starter: the two comment rows and the reason for rank.
export const STARTER_KINDS = Object.freeze(['strength', 'toWork', 'reason']);
// The row titles differ from the sheet's own "Strengths" and "To work on" chip rows (those mark a whole sentence; these
// start one), so the two never sound alike to a screen reader. The reason row sits right above its own "Reason for
// rank" label, so its title does not repeat it.
export const STARTER_TITLE = Object.freeze({ strength: 'Start a strength', toWork: 'Start a tip', reason: 'Sentence starters' });

// The starter set for an event file (a v1 or v2 def, a Custom event, or a Congress chamber): its key in
// starters.json. The workspace family picks it (data.js familyOf); the F1 family splits into interp and platform,
// and the limited-prep families split into limitedPrep (F2: prep outside the room) and impromptu (F3: prep in the room).
// The congress set is data only for now: the Congress screens do not mount the kit yet.
export function starterSetKey(def) {
  if (!def) return 'general';
  if (def.family === 'congress' || def.category === 'congress') return 'congress';
  const fam = familyOf(def);
  if (fam === 'f4') return 'twoRuns';
  if (fam === 'f3') return 'impromptu';
  if (fam === 'f2') return 'limitedPrep';
  if (fam === 'f1') return def.category === 'interp' ? 'interp' : 'platform';
  return 'general';
}

// The starters of one kind for an event file: a list of strings ([] for an unknown kind).
export function startersFor(def, kind) {
  const set = STARTERS.families[starterSetKey(def)] || STARTERS.families.general;
  return STARTER_KINDS.includes(kind) ? (set[kind] || []).slice() : [];
}

// Put a starter into text at the cursor. It starts a new sentence: a space before it when the text before does not
// end in a space or a line break, and one space after it, so the judge goes on typing. Returns { text, cursor }, the
// cursor right after that space. Nothing else in the text changes.
export function insertStarter(text, starter, cursor) {
  const t = String(text || '');
  const at = Number.isInteger(cursor) && cursor >= 0 && cursor <= t.length ? cursor : t.length;
  let before = t.slice(0, at);
  const after = t.slice(at);
  // A sentence the judge left with no end mark gets a period first ("Good pace" -> "Good pace. Your ..."); else one
  // space when the text before does not end in a space or a line break.
  let lead = '';
  if (/[A-Za-z0-9][ \t]*$/.test(before)) { before = before.replace(/[ \t]+$/, ''); lead = '. '; } else if (before && !/\s$/.test(before)) lead = ' ';
  const head = before + lead + starter;
  // The cursor goes after one space. A space already after the cursor is used; text after the cursor that starts with
  // a word gets two spaces, so what the judge types next does not run into it ("... was X. Great energy.", not
  // "... was X.Great energy.").
  if (/^ /.test(after)) return { text: head + after, cursor: head.length + 1 };
  const tail = after && !/^\s/.test(after) ? '  ' : ' ';
  return { text: head + tail + after, cursor: head.length + 1 };
}

// ---------- Length note ----------

// From this many characters, a quiet count shows under the box. There is no limit: no limit is known for the online
// ballot boxes, so the count only informs.
export const LONG_AT = 500;
export const lengthNote = (text) => { const n = String(text || '').length; return n >= LONG_AT ? n.toLocaleString('en-US') + ' characters' : ''; };
