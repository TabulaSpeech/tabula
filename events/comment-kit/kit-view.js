// Comment kit: the screen parts. Sentence starters above a comment box, and under it the performance note and the
// length note. Two mounts, each one call from the screen that owns the box:
//   mountCommentKit(sheet, def, entryId)   the comment sheet on the Room screen (comment-view.js mounted)
//   mountReasonKit(box, def, key)          the reason for rank on the Rank screen (rank-screen.js show)
// The kit adds its parts around the box after the screen draws it. A starter tap writes into the box and sends an
// input event, so the screen saves the text the same way as typing (no second save path). Nothing is ever put in
// the box without a tap. The builders at the top are pure (Node tests call them).
import { escapeHtml as esc } from '../../core/sheets.js';
import { icon } from '../js/icons.js';
import { foldSummaryHtml } from '../js/fold.js';
import { STARTER_TITLE, startersFor, insertStarter, settledHits, hitWords, hitKeys, noteText, lengthNote } from './kit.js';
import { startersModeOf } from '../js/settings.js';
import { createMenu } from '../../core/menu.js';
import { openSheet } from '../../core/sheet.js';

// ---------- the Tags row (one chip per tag; the polarity is one tap deeper, in a menu) ----------
// The comment sheet used to show every tag twice, in a Strengths row and a To work on row. Now each tag shows once.
// A tap opens a short menu on the chip: Strength, To work on, and Remove on a marked chip. A choice does exactly what
// a tap on the old row's chip did (comments.js tapChip: the same sentence at the cursor, the same 'strength:id' or
// 'toWork:id' in entry.tags), so old rounds with tags in either row show as before. A marked chip is solid with a
// small "+" or "−" before its word; the glyph and the words carry the meaning, never a colour.
export const TAG_TITLE = 'Tags';
export const TAG_HINT = 'Tap a tag to add a strength or a tip';
export const TAG_GLYPH = Object.freeze({ strength: '+', toWork: '−' });
export const TAG_WORD = Object.freeze({ strength: 'Strength', toWork: 'To work on' });
const TAG_KINDS = Object.freeze(['strength', 'toWork']);
// The "More (N)" sheet shows a search box only above this many tags.
export const TAG_SEARCH_FROM = 13;
// How many lines of chips the row may take before "More (N)".
export const TAG_LINES = 2;

// The kinds a tag is marked with, from entry.tags (an old round may hold both).
export const tagMarks = (entryTags, tagId) => TAG_KINDS.filter((k) => (entryTags || []).includes(k + ':' + tagId));

// One chip. marks: tagMarks(...). The glyph is drawn for the eye only; the accessible name says the state in words and
// starts with the visible word (WCAG 2.5.3).
export function tagChipHtml(t, marks) {
  const m = marks || [];
  const glyph = m.map((k) => TAG_GLYPH[k]).join('');
  const state = m.length ? ', ' + m.map((k) => TAG_WORD[k].toLowerCase()).join(' and ') : '';
  return `<button class="chip tag-chip${m.length ? ' on' : ''}" type="button" data-cact="tag" data-tag="${esc(t.id)}" aria-label="${esc(t.label + state)}">${glyph ? `<span class="tag-glyph" aria-hidden="true">${esc(glyph)}</span>` : ''}${esc(t.label)}</button>`;
}

// The Tags row as HTML text. tags: the event file's tags; entryTags: entry.tags. '' with no tags (a Custom event).
// Every chip is drawn; fitTagRow hides the ones past the second line on the page and fills in "More (N)".
export function tagRowHtml(tags, entryTags) {
  if (!tags || !tags.length) return '';
  return `<div class="chip-group tag-row" role="group" aria-labelledby="tags-title" aria-describedby="tags-hint">
      <p class="chip-title" id="tags-title">${esc(TAG_TITLE)}</p>
      <p class="field-help tag-hint" id="tags-hint">${esc(TAG_HINT)}</p>
      <div class="chips tag-chips">${tags.map((t) => tagChipHtml(t, tagMarks(entryTags, t.id))).join('')}<button class="chip tag-more" type="button" data-cact="tag-more" hidden>More</button></div></div>`;
}

// How many chips fit in the first `lines` lines. tops: each chip's top edge in page order (px). A line starts at a top
// more than 2 px below the line before.
export function chipsInLines(tops, lines = TAG_LINES) {
  let line = 0, last = null;
  for (let i = 0; i < tops.length; i++) {
    if (last !== null && tops[i] > last + 2) line++;
    if (line >= lines) return i;
    if (last === null || tops[i] > last + 2) last = tops[i];
  }
  return tops.length;
}

// The menu items for one tag. marks: tagMarks(...). The glyph goes in the hint, never first in the label: the menu
// jumps to an item by its first letter, so "S" finds Strength and "T" finds To work on. The hint shows the sentence the
// choice puts in the comment box. A marked tag also gets a quiet Remove, last and set apart.
export function tagMenuItems(t, marks) {
  const m = marks || [];
  const items = TAG_KINDS.map((k) => ({ label: TAG_WORD[k], hint: (m.includes(k) ? 'Marked. ' : '') + TAG_GLYPH[k] + ' ' + (t[k] || ''), value: k }));
  if (m.length) items.push({ label: 'Remove', hint: m.length > 1 ? 'Both marks' : '', value: 'remove', group: 'remove' });
  return items;
}

// The order of the "More (N)" sheet: the tags used in this room first, then the rest, each in the event file's order.
// used: a Set of tag ids marked on any speaker in the room. query: the search text (only above TAG_SEARCH_FROM tags).
export function tagSheetGroups(tags, used, query) {
  const q = String(query || '').trim().toLowerCase();
  const list = (tags || []).filter((t) => !q || String(t.label).toLowerCase().includes(q));
  const u = used || new Set();
  const usedHere = list.filter((t) => u.has(t.id));
  return [{ title: 'Used in this room', tags: usedHere }, { title: usedHere.length ? 'Other tags' : 'All tags', tags: list.filter((t) => !u.has(t.id)) }].filter((g) => g.tags.length);
}

// One row of starters. Each chip shows the starter with "…" (the judge writes the rest). shown: how many chips show
// at first (the rest are hidden until the judge taps "More"; a row with none shown is hidden as a whole). Default: all.
export function starterRowHtml(def, kind, idp, shown = Infinity) {
  const list = startersFor(def, kind);
  if (!list.length) return '';
  const id = idp + '-' + kind;
  const more = (i) => (i >= shown ? ' kit-more-item" hidden data-kit-more="1' : '');
  return `<div class="chip-group kit-row${more(0)}" role="group" aria-labelledby="${esc(id)}">
      <p class="chip-title" id="${esc(id)}">${esc(STARTER_TITLE[kind])}</p>
      <div class="chips">${list.map((s, i) => `<button class="chip kit-chip${more(i)}" type="button" data-kit-kind="${esc(kind)}" data-kit-i="${i}" aria-label="Start a sentence: ${esc(s)}">${esc(s)}…</button>`).join('')}</div></div>`;
}

// How many starters the comment sheet's fold shows before "More": 3 in all, 2 strengths then 1 tip (or all 3 from the
// one kind an event has).
export const STARTERS_FIRST = 3;
export function firstCounts(def) {
  const s = startersFor(def, 'strength').length, t = startersFor(def, 'toWork').length;
  const strength = Math.min(s, t ? STARTERS_FIRST - 1 : STARTERS_FIRST);
  return { strength, toWork: Math.min(t, STARTERS_FIRST - strength) };
}

// The starters for the comment sheet: a fold "Sentence starters" with a Strength row and a To work on row. It shows
// 3 starters and "More" (the rest, one tap deeper: "More" goes away and the focus moves to the first new starter).
// It sits under the box, so opening it never moves the box under the judge's finger. open: the fold starts open.
export function sheetStartersHtml(def, open) {
  const first = firstCounts(def);
  const rows = ['strength', 'toWork'].map((k) => starterRowHtml(def, k, 'kit', first[k])).join('');
  if (!rows) return '';
  const rest = startersFor(def, 'strength').length + startersFor(def, 'toWork').length - first.strength - first.toWork;
  const more = rest > 0 ? `<button class="b small quiet kit-more" type="button" data-kit-act="more">More</button>` : '';
  return `<details class="fold kit-starters"${open ? ' open' : ''}>${foldSummaryHtml('Sentence starters', '<span class="fold-value muted">tap one, then finish it</span>')}
      <div class="kit-rows" id="kit-rows">${rows}${more}</div></details>`;
}

// The calm note under the box. text: the box text; hits: the hits to name. '' when there are none.
export function noteHtml(text, hits) {
  if (!hits.length) return '';
  const list = hitWords(text, hits).map((w) => '“' + esc(w) + '”').join(', ');
  return `<p class="kit-note-text">${icon('info')}<span>${esc(noteText(hits))}</span></p>
    <p class="muted kit-note-words">Words to check: ${list}</p>
    <div class="kit-note-acts"><button class="b small" type="button" data-kit-act="edit">Edit</button><button class="b small quiet" type="button" data-kit-act="keep">Keep</button></div>`;
}


// "Keep" per comment: the hit words the judge chose to keep, by box key. The note comes back only for a new word.
// It lives for the page visit (memory only); a reload asks again.
const kept = new Map();
// The hit words last announced, by box key, so a redraw of the screen does not read the same note out again.
const told = new Map();
// The sentence starters fold on the comment sheet. With the setting 'focus' (the default) it is closed until the judge
// is in the comment box, and it closes again when the focus leaves the speaker's comment area ("On the ballot"),
// unless the judge opened it by hand. With 'open' it starts open. What the judge does by hand lasts for the page visit.
let handOpen = false; // 'focus': the judge opened the fold by hand, so it stays open
let handClosed = false; // 'open': the judge closed the fold by hand, so it stays closed
let starterFold = null; // the fold now on the page: { open(reason), close(), reason() }
// How long after the box loses focus a new note shows: the tap that took the focus lands first, so the note never
// moves a button (Private note, Flag, Next speaker) out from under the judge's finger.
const BLUR_WAIT = 400;

// Add or take out one id in an aria-describedby list, keeping the ids already there (the prompts list).
function describedBy(box, id, on) {
  const ids = (box.getAttribute('aria-describedby') || '').split(/\s+/).filter((x) => x && x !== id);
  if (on) ids.push(id);
  if (ids.length) box.setAttribute('aria-describedby', ids.join(' ')); else box.removeAttribute('aria-describedby');
}

// Attach the kit to one text box. key: the "Keep" key; startersBefore: the element the starters go in front of (the
// box's label), else the box, or 'after' for under the box and its notes; startersHtml: the starters ('' for none).
// Returns update(done), or null.
function attach(box, def, key, startersBefore, startersHtml) {
  if (!box || box.dataset.kit) return null;
  box.dataset.kit = '1';
  const doc = box.ownerDocument;
  const make = (html) => { const t = doc.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };
  const starters = startersHtml ? make(startersHtml) : null;
  if (starters && startersBefore !== 'after') (startersBefore || box).before(starters);
  const nid = (box.id || 'box') + '-kit-note';
  const note = make(`<div class="kit-note" id="${esc(nid)}" hidden></div>`);
  const count = make(`<p class="field-help kit-count" hidden></p>`);
  box.after(note, count);
  if (starters && startersBefore === 'after') count.after(starters);

  let shown = []; // the hits the note names now
  let blurTimer = null, announceTimer = null;
  function cancelPending() {
    clearTimeout(blurTimer); clearTimeout(announceTimer);
    blurTimer = null; announceTimer = null;
  }
  // Only the box still on the page may speak. Remember a message once it was delivered, so a cancelled one can
  // still be read when the judge finishes the word later.
  function announce(said) {
    const r = doc.getElementById('sr-status');
    if (!r) return;
    r.textContent = '';
    announceTimer = setTimeout(() => {
      announceTimer = null;
      if (!box.isConnected || note.hidden) return;
      r.textContent = 'Check this comment. ' + noteText(shown);
      told.set(key, said);
    }, 60);
  }
  // done: the judge left the box (a word at the end counts); first: the screen just drew the box (no announcement).
  function update(done, first) {
    clearTimeout(announceTimer); announceTimer = null;
    if (!box.isConnected) return;
    const text = box.value;
    const hits = settledHits(text, done);
    const keys = hitKeys(hits);
    const keep = new Set(kept.get(key) || []);
    const show = keys.some((k) => !keep.has(k));
    shown = show ? hits : [];
    // Redraw only when the words change: a blur comes just before a tap on Edit or Keep, and a redraw then would
    // swap the button under the judge's finger and lose the tap.
    const html = show ? noteHtml(text, hits) : '';
    if (show && html !== note.dataset.html) { note.innerHTML = html; note.dataset.html = html; }
    note.hidden = !show;
    describedBy(box, nid, show);
    const said = show ? keys.join('|') : '';
    if (!first && said && told.get(key) !== said) announce(said);
    if (first || !said) told.set(key, said);
    const len = lengthNote(text);
    count.textContent = len;
    count.hidden = !len;
  }

  function onStarter(ev) {
    const b = ev.target.closest('[data-kit-i]');
    if (!b) return;
    const s = startersFor(def, b.dataset.kitKind)[Number(b.dataset.kitI)];
    if (!s) return;
    // Where the cursor was when the box lost focus (the comment sheet keeps data-cursor; the kit keeps its own), else
    // the end of the text when the box was not used yet.
    const mark = box.dataset.cursor !== undefined ? box.dataset.cursor : box.dataset.kitCursor;
    const at = mark !== undefined ? Number(mark) : box.value.length;
    const res = insertStarter(box.value, s, at);
    box.value = res.text;
    box.focus();
    box.setSelectionRange(res.cursor, res.cursor);
    box.dispatchEvent(new Event('input', { bubbles: true }));
  }

  // Native focus can leave a starter only partly visible in the phone's horizontal strip. Reveal its nearest edge
  // in that strip only; scrolling the page or moving focus here would interrupt the judge's writing path.
  function revealStarter(ev) {
    const button = ev.target.closest('[data-kit-i]');
    if (!button) return;
    const strip = button.closest('.chips');
    if (!strip || strip.scrollWidth <= strip.clientWidth) return;
    const b = button.getBoundingClientRect(), s = strip.getBoundingClientRect();
    const left = s.left + strip.clientLeft, right = left + strip.clientWidth;
    if (b.left < left) strip.scrollLeft += b.left - left;
    else if (b.right > right) strip.scrollLeft += b.right - right;
  }

  function onNote(ev) {
    const b = ev.target.closest('[data-kit-act]');
    if (!b) return;
    if (b.dataset.kitAct === 'keep') {
      kept.set(key, [...new Set([...(kept.get(key) || []), ...hitKeys(shown)])]);
      update(true);
      box.focus();
      return;
    }
    const h = shown[0];
    box.focus();
    if (h) box.setSelectionRange(h.start, h.end);
  }

  if (starters) {
    starters.addEventListener('click', onStarter);
    starters.addEventListener('focusin', revealStarter);
  }
  note.addEventListener('click', onNote);
  box.addEventListener('focus', cancelPending);
  box.addEventListener('input', () => { cancelPending(); update(false); });
  box.addEventListener('blur', () => {
    cancelPending();
    box.dataset.kitCursor = String(box.selectionStart);
    blurTimer = setTimeout(() => {
      blurTimer = null;
      if (box.isConnected && doc.activeElement !== box) update(true);
    }, BLUR_WAIT);
  });
  update(true, true);
  return update;
}

// The walk card's step that shows the starters (help.js data-opens="starters"), or null.
const walkWantsStarters = (doc) => Boolean(doc.querySelector('#help-walk[data-opens="starters"]'));

// Make the comment sheet's starters fold open and close as the setting says. starters: the <details>; box: the comment
// box; mode: 'focus' or 'open'.
function attachStarters(starters, box, mode) {
  const doc = box.ownerDocument;
  const area = box.closest('.zone-ballot') || box.parentElement; // the speaker's comment area
  const inside = (t) => Boolean(t && t.nodeType === 1 && area.contains(t));
  let reason = starters.open ? 'hand' : null; // why it is open: 'hand' (by hand or the setting), 'focus' or 'walk'
  let byHand = false, pressing = false, resting = false; // resting: closed by hand, so the box does not reopen it
  let leaveTimer = null;
  const more = starters.querySelector('[data-kit-act="more"]');
  function showMore(on) {
    for (const el of starters.querySelectorAll('[data-kit-more]')) el.hidden = !on;
    if (more) more.hidden = on;
  }
  const open = (why) => { reason = why; if (!starters.open) starters.open = true; };
  const close = () => { reason = null; if (starters.open) starters.open = false; showMore(false); };
  // The focus left the area. A fold opened by the box closes; so does one the walk opened once the walk no longer
  // shows it (Skip tips, Got it). A hand-close rests only until the judge leaves.
  const leave = () => {
    clearTimeout(leaveTimer); leaveTimer = null;
    if (!starters.isConnected || inside(doc.activeElement)) return;
    resting = false;
    if (reason === 'focus' || (reason === 'walk' && !walkWantsStarters(doc))) close();
  };

  starters.addEventListener('click', (ev) => {
    if (ev.target.closest('summary')) byHand = true;
    if (ev.target.closest('[data-kit-act="more"]')) {
      showMore(true);
      const first = starters.querySelector('.kit-chip[data-kit-more]');
      if (first) first.focus();
    }
  });
  starters.addEventListener('toggle', () => {
    if (!starters.open) showMore(false);
    if (!byHand) return;
    byHand = false;
    if (mode === 'open') handClosed = !starters.open; else { handOpen = starters.open; resting = !starters.open; }
    reason = starters.open ? 'hand' : null;
  });
  box.addEventListener('focus', () => {
    clearTimeout(leaveTimer); leaveTimer = null;
    if (mode !== 'focus') return;
    if (!starters.open) { if (!resting) open('focus'); }
    else if (reason === 'walk') reason = 'focus';
  });

  // Leaving the area: a key (Tab) moves the focus out, or a tap or click lands outside. After a tap the fold waits
  // (BLUR_WAIT) and closes only if the focus is still outside, so nothing moves under the judge's finger and a text
  // selection dragged out of the box keeps it open. Scrolling a phone closes nothing.
  const listeners = {
    pointerdown: () => { pressing = true; },
    pointerup: () => { setTimeout(() => { pressing = false; }, 0); },
    pointercancel: () => { pressing = false; },
    focusin: (ev) => { if (inside(ev.target)) { clearTimeout(leaveTimer); leaveTimer = null; } else if (!pressing) leave(); },
    click: (ev) => { pressing = false; if (!inside(ev.target)) { clearTimeout(leaveTimer); leaveTimer = setTimeout(leave, BLUR_WAIT); } },
  };
  const off = () => { for (const [t, fn] of Object.entries(listeners)) doc.removeEventListener(t, fn, true); };
  for (const [t, fn] of Object.entries(listeners)) {
    doc.addEventListener(t, (listeners[t] = (ev) => { if (!starters.isConnected) { off(); return; } fn(ev); }), true);
  }
  if (starterFold) starterFold.off();
  starterFold = { open, close, off, reason: () => reason, starters };
  if (!starters.open && walkWantsStarters(doc)) open('walk');
}

// The first-room walk (help/help-view.js) calls this after each step: the step that talks about the comment box
// (help.js, data-opens="starters") opens the starters once to show them, and the next step closes them again unless
// the judge used them. root: any element on the page.
export function syncWalkStarters(root) {
  const f = starterFold;
  if (!root || !f || !f.starters.isConnected) return;
  if (walkWantsStarters(root.ownerDocument || root)) { if (!f.starters.open) f.open('walk'); }
  else if (f.reason() === 'walk') f.close();
}

// The comment sheet (comment-view.js). sheet: the #sheet element; def: the room's event file; entryId: the speaker;
// settings: the device settings (the "Sentence starters" choice, settings.js startersModeOf); tagOpts: the Tags row's
// options (mountTagRow; left out: no Tags row). Returns the Tags row's { destroy() }, or null.
export function mountCommentKit(sheet, def, entryId, settings, tagOpts) {
  if (!sheet) return null;
  const box = sheet.querySelector('#notes');
  if (!box) return null;
  const mode = startersModeOf(settings);
  const update = attach(box, def, 'notes:' + (entryId || ''), 'after', sheetStartersHtml(def, mode === 'open' ? !handClosed : handOpen));
  const fold = box.dataset.kit && box.closest('.zone-ballot, #sheet')?.querySelector('details.kit-starters');
  if (update && fold) attachStarters(fold, box, mode);
  // A tag choice writes a sentence into the box without an input event (comments.js tapChip), so the note and the
  // count follow the new text here.
  return tagOpts ? mountTagRow(sheet, Object.assign({}, tagOpts, { after: () => { if (update) update(true); } })) : null;
}

// The Tags row on the page. root: the comment sheet; opts: {
//   tags      the event file's tags
//   marks()   the current speaker's entry.tags
//   used()    a Set of tag ids marked on any speaker in this room (the "More (N)" sheet lists them first)
//   choose(tagId, kind, on)  mark the tag as kind (on: true; the other mark goes) or take the mark off (on: false;
//             kind null: every mark). The screen saves and writes the box. Returns true when something changed.
//   keyKind(ev)  'strength' | 'toWork' | null for a key press (events/js/keys.js tagKeyKind)
//   escLayer, announce  from the page's createUI()
//   after()   runs after a change (the kit's note and count follow the new text) }
// Returns { destroy() }. Each chip gets its own core/menu.js menu; "More (N)" opens core/sheet.js.
export function mountTagRow(root, opts) {
  const row = root && root.querySelector('.tag-row');
  if (!row) return null;
  const o = opts;
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  const byId = (id) => o.tags.find((t) => t.id === id);
  const menus = new Map(); // chip element -> its menu
  let sheet = null;

  const marksOf = (id) => tagMarks(o.marks(), id);
  // Draw one chip again in place (the same element, so its menu and the focus stay).
  function paintChip(chip) {
    const t = byId(chip.dataset.tag);
    if (!t) return;
    const tpl = doc.createElement('template');
    tpl.innerHTML = tagChipHtml(t, marksOf(t.id));
    const n = tpl.content.firstElementChild;
    chip.className = n.className;
    chip.setAttribute('aria-label', n.getAttribute('aria-label'));
    chip.innerHTML = n.innerHTML;
  }
  function paintAll(id) {
    for (const c of doc.querySelectorAll('.tag-chip[data-tag]')) if (!id || c.dataset.tag === id) paintChip(c);
    fit(); // a marked chip is wider (the glyph, bold), so the two lines are counted again
  }
  function apply(id, kind, on) {
    const t = byId(id);
    if (!t) return;
    if (!o.choose(id, kind, on)) {
      // The kind the tag already has: nothing changes, but the judge hears why.
      if (on && o.announce) o.announce(t.label + ': already ' + TAG_WORD[kind].toLowerCase() + '.');
      return;
    }
    paintAll(id);
    const m = marksOf(id);
    if (o.announce) o.announce(t.label + ': ' + (m.length ? m.map((k) => TAG_WORD[k].toLowerCase()).join(' and ') + '. The sentence is in your comments.' : 'no mark.'));
    if (o.after) o.after();
  }
  function bind(chip) {
    if (menus.has(chip)) return;
    menus.set(chip, createMenu(chip, {
      items: () => tagMenuItems(byId(chip.dataset.tag) || {}, marksOf(chip.dataset.tag)),
      label: (byId(chip.dataset.tag) || {}).label || TAG_TITLE,
      escLayer: o.escLayer,
      onSelect: (v) => {
        if (v === 'remove') apply(chip.dataset.tag, null, false);
        else if (v) apply(chip.dataset.tag, v, true);
      },
    }));
  }
  // With a fine pointer (a mouse or a trackpad), + and - mark the focused chip without the menu. A second press of
  // the same key takes the mark off, like a second tap on the old row's chip.
  function onKey(ev) {
    const chip = ev.target.closest && ev.target.closest('.tag-chip[data-tag]');
    if (!chip || ev.defaultPrevented) return;
    const fine = typeof win.matchMedia === 'function' && win.matchMedia('(pointer: fine)').matches;
    const kind = fine && o.keyKind ? o.keyKind(ev) : null;
    if (!kind) return;
    apply(chip.dataset.tag, kind, !marksOf(chip.dataset.tag).includes(kind));
  }

  // ---------- two lines at most, then "More (N)" ----------
  const more = row.querySelector('.tag-more');
  const rowChips = () => [...row.querySelectorAll('.tag-chip[data-tag]')];
  function paintMore() {
    const hidden = rowChips().filter((c) => c.hidden);
    const marked = hidden.filter((c) => c.classList.contains('on')).length;
    more.hidden = !hidden.length;
    more.textContent = 'More (' + hidden.length + ')';
    more.setAttribute('aria-label', 'More tags, ' + hidden.length + (marked ? ', ' + marked + ' marked' : ''));
  }
  function fit() {
    if (!row.isConnected) return;
    // Read the focus first: the layout reads below can blur a chip that is about to be hidden.
    const had = doc.activeElement;
    const chips = rowChips();
    for (const c of chips) c.hidden = false;
    more.hidden = true;
    let n = chipsInLines(chips.map((c) => c.offsetTop));
    if (n < chips.length) {
      more.hidden = false;
      more.textContent = 'More (' + (chips.length - n) + ')';
      for (let i = n; i < chips.length; i++) chips[i].hidden = true;
      // "More" takes a place too: hide one more chip while it falls onto a third line.
      while (n > 0 && chipsInLines(chips.slice(0, n).map((c) => c.offsetTop).concat(more.offsetTop)) <= n) { chips[--n].hidden = true; }
      // The focus never lands on a hidden chip: it moves to "More", where the hidden tags are.
      if (chips.some((c) => c.hidden && c === had)) more.focus();
    }
    paintMore();
  }

  // ---------- the "More (N)" sheet ----------
  function openMore() {
    let query = '';
    const unbind = [];
    const draw = (body) => {
      for (const c of unbind.splice(0)) { const m = menus.get(c); if (m) m.destroy(); menus.delete(c); }
      const groups = tagSheetGroups(o.tags, o.used(), query);
      const list = body.querySelector('.tag-sheet-list');
      list.innerHTML = groups.length ? groups.map((g, i) => `<div class="chip-group" role="group" aria-labelledby="tag-sheet-g${i}"><p class="chip-title" id="tag-sheet-g${i}">${esc(g.title)}</p>
          <div class="chips tag-chips">${g.tags.map((t) => tagChipHtml(t, marksOf(t.id))).join('')}</div></div>`).join('') : '<p class="muted">No tag has those words.</p>';
      for (const c of list.querySelectorAll('.tag-chip')) { bind(c); unbind.push(c); }
    };
    sheet = openSheet({
      title: TAG_TITLE,
      className: 'tag-sheet',
      escLayer: o.escLayer,
      behind: 'header, main',
      opener: more,
      render(body) {
        const search = o.tags.length >= TAG_SEARCH_FROM ? `<label class="field" for="tag-search"><span>Find a tag</span><input id="tag-search" type="search" autocomplete="off"></label>` : '';
        body.innerHTML = `<p class="field-help">${esc(TAG_HINT)}</p>${search}<div class="tag-sheet-list"></div>`;
        body.addEventListener('keydown', onKey);
        const box = body.querySelector('#tag-search');
        if (box) box.addEventListener('input', () => {
          query = box.value; draw(body);
          const n = body.querySelectorAll('.tag-chip').length;
          if (o.announce) o.announce(n === 1 ? '1 tag' : n + ' tags');
        });
        draw(body);
      },
      onClose() { for (const c of unbind.splice(0)) { const m = menus.get(c); if (m) m.destroy(); menus.delete(c); } sheet = null; },
    });
  }

  for (const c of rowChips()) bind(c);
  row.addEventListener('keydown', onKey);
  more.addEventListener('click', openMore);
  fit();
  // Fit again when the row's width changes (a turned phone, a late web font, the stage growing).
  // Only a new width counts: fit() changes the row's height itself.
  let width = -1;
  const onResize = () => { if (row.clientWidth !== width) { width = row.clientWidth; fit(); } };
  const watch = typeof win.ResizeObserver === 'function' ? new win.ResizeObserver(onResize) : null;
  if (watch) watch.observe(row); else win.addEventListener('resize', onResize);
  return {
    destroy() {
      if (watch) watch.disconnect(); else win.removeEventListener('resize', onResize);
      // A redraw while the sheet is open: the focus goes to the comment box, not the page.
      if (sheet) {
        sheet.close(false);
        const to = doc.getElementById('notes');
        if (to && (!doc.activeElement || doc.activeElement === doc.body)) to.focus();
      }
      for (const m of menus.values()) m.destroy();
      menus.clear();
    },
  };
}

// The reason for rank (rank-screen.js, and the Room screen's own reason box). box: the reason text box; key: the
// room id (one "Keep" for the room's one reason, on every screen).
export function mountReasonKit(box, def, key) {
  if (!box) return;
  const row = starterRowHtml(def, 'reason', 'kit-reason-' + box.id);
  attach(box, def, 'reason:' + (key || ''), box.ownerDocument.querySelector(`label[for="${box.id}"]`), row ? `<div class="kit-starters kit-reason-starters">${row}</div>` : '');
}

// The Room screen's reason for rank (comment-view.js footMounted). foot: the room-foot box; the reason box is there
// once it has text, or shows up when the judge opens it ("+ Add reason for rank"), so the kit joins it then.
export function mountRoomReasonKit(foot, def, roomId) {
  if (!foot) return;
  const join = () => mountReasonKit(foot.querySelector('#reason'), def, roomId);
  join();
  foot.addEventListener('focusin', join);
}

// The Review screen's edit boxes (review-screen.js show): the performance check and the length note, no starters
// (the Review screen is the last look before the copy). box: the comments stage, which holds the cards; each edit box
// shows up when the judge taps Edit. roomId: the room. A comment box shares "Keep"
// with that speaker's comment on the Room screen; the reason box shares it with the reason on the other screens.
export function mountReviewKit(stage, roomId) {
  if (!stage) return;
  stage.addEventListener('focusin', (ev) => {
    const box = ev.target;
    if (!box || box.tagName !== 'TEXTAREA' || !box.dataset.vfield) return;
    const key = box.dataset.vfield === 'reason' ? 'reason:' + (roomId || '') : 'notes:' + (box.dataset.id || '');
    attach(box, null, key, null, '');
  });
}
