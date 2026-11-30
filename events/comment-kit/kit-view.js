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
import { STARTER_TITLE, startersFor, insertStarter, settledHits, hitWords, hitKeys, NOTE_TEXT, lengthNote } from './kit.js';
import { startersModeOf } from '../js/settings.js';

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
  return `<p class="kit-note-text">${icon('info')}<span>${esc(NOTE_TEXT)}</span></p>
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
      r.textContent = 'Check this comment. ' + NOTE_TEXT;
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
// settings: the device settings (the "Sentence starters" choice, settings.js startersModeOf).
export function mountCommentKit(sheet, def, entryId, settings) {
  if (!sheet) return;
  const box = sheet.querySelector('#notes');
  if (!box) return;
  const mode = startersModeOf(settings);
  const update = attach(box, def, 'notes:' + (entryId || ''), 'after', sheetStartersHtml(def, mode === 'open' ? !handClosed : handOpen));
  const fold = box.dataset.kit && box.closest('.zone-ballot, #sheet')?.querySelector('details.kit-starters');
  if (update && fold) attachStarters(fold, box, mode);
  // A Strengths or To work on chip writes a sentence into the box without an input event (comments.js tapChip). This
  // listener runs after the sheet's own click handler, so the note and the count follow the new text.
  if (update) sheet.addEventListener('click', (ev) => { if (ev.target.closest('[data-cact="chip"]')) update(true); });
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
