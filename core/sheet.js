// Shared detail sheet for both Tabula apps: a row or a chip shows one line, and a tap opens its detail here.
// Generic words only (core-words.test.mjs). Loaded as described in core/defs.js.
// The rules (which layout, where the dialog goes, the Previous / Next bounds and label, which keys move, the scroll
// lock) are pure functions or work on a plain object, with unit tests (core/sheet.test.mjs). openSheet() does the DOM
// work, and only when an app calls it, so Node can load this file. Page behaviour: ../sheet.browser-test.mjs.
// Styles: core/sheet.css (tokens only). The page links it when a screen uses a sheet.
//
// Two layouts, chosen by the viewport width (sheetLayout):
//   desktop (820 px and wider): a dialog next to the opener (sheetPlace), always inside the viewport;
//   phone (narrower):           a bottom sheet, at most 85dvh tall, with a drag handle (decorative) and a close button.
// Both: role="dialog" with aria-modal="true" and a title; focus moves in and Tab stays inside; Esc closes (through the
// one Esc stack of core/ui.js when the page has one); focus goes back to the opener; the page behind does not scroll.
// Keys: Arrow Left / Arrow Right or [ / ] go to the previous / next item, but not while focus is in a text field, a
// select, a slider, a radio group or an open menu (those use the arrow keys themselves). No slide with
// prefers-reduced-motion. A menu (core/menu.js) opened inside the sheet lives inside it, so it shows above the sheet
// and Tab stays in the sheet's trap. Only one sheet is open at a time on a page.

import { trapNext } from './ui.js';

// ---------- pure rules ----------
export const SHEET_BREAK = 820;  // px: from this viewport width up the sheet is a dialog next to the opener
export const SHEET_GAP = 8;      // px between the opener and the dialog
export const SHEET_MARGIN = 12;  // px the dialog keeps from each edge of the viewport

// The layout for a viewport width: 'dialog' (desktop) or 'sheet' (phone, a bottom sheet).
export function sheetLayout(width) {
  return Number(width) >= SHEET_BREAK ? 'dialog' : 'sheet';
}

// Where the desktop dialog goes. anchor: the opener's box { left, top, right, bottom } (null: no opener on screen);
// size: the dialog's { width, height }; view: the viewport { width, height }; opts: { gap, margin }.
// The dialog sits beside the opener, its top lined up with the opener's top: on the right when it fits there, else on
// the left, else on the side with more space (it may then cover part of the opener). With no anchor it is centred.
// It always stays inside the viewport. When it is taller than the viewport, maxHeight says how tall it may be (it then
// scrolls). Returns { left, top, maxHeight, side: 'right' | 'left' | 'center' }.
export function sheetPlace(anchor, size, view, opts) {
  const o = opts || {};
  const gap = o.gap == null ? SHEET_GAP : o.gap, m = o.margin == null ? SHEET_MARGIN : o.margin;
  const vw = Math.max(0, view.width), vh = Math.max(0, view.height);
  const w = Math.max(0, size.width);
  const maxHeight = Math.max(0, Math.min(Math.max(0, size.height), vh - 2 * m));
  const clampX = (x) => (w >= vw - 2 * m ? m : Math.max(m, Math.min(x, vw - m - w)));
  const clampY = (y) => Math.max(m, Math.min(y, vh - m - maxHeight));
  if (!anchor) return { left: clampX((vw - w) / 2), top: clampY((vh - maxHeight) / 2), maxHeight, side: 'center' };
  const right = vw - m - (anchor.right + gap), left = anchor.left - gap - m;
  const side = w <= right ? 'right' : w <= left ? 'left' : right >= left ? 'right' : 'left';
  const x = side === 'right' ? anchor.right + gap : anchor.left - gap - w;
  return { left: clampX(x), top: clampY(anchor.top), maxHeight, side };
}

// Previous / Next: the index `delta` steps from `at` in a list of `count` items. No wrap: at either end it stays.
export function sheetStep(count, at, delta) {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  if (!n) return -1;
  const i = Math.max(0, Math.min(n - 1, Math.floor(Number(at) || 0)));
  return Math.max(0, Math.min(n - 1, i + Math.trunc(Number(delta) || 0)));
}

// What the sheet shows for its place in the list: { label: '3 of 6', hasPrev, hasNext }. label is '' for one item.
export function sheetCount(count, at) {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  const i = sheetStep(n, at, 0);
  return { label: n > 1 ? (i + 1) + ' of ' + n : '', hasPrev: i > 0, hasNext: i >= 0 && i < n - 1 };
}

// True when the element uses the arrow keys (or [ and ]) itself, so the sheet must leave them alone: a text field, a
// select, a slider, a radio, anything editable, or anything inside an open menu, listbox, radio group or tab list.
// el: an element (or a plain object with the same fields, for the tests).
const OWN_KEYS_ROLES = ['textbox', 'searchbox', 'combobox', 'slider', 'spinbutton', 'listbox', 'option', 'radio', 'radiogroup', 'menu', 'menuitem', 'menuitemradio', 'menuitemcheckbox', 'menubar', 'tab', 'tablist', 'tree', 'treeitem', 'grid', 'gridcell'];
const NO_TEXT_INPUTS = ['button', 'submit', 'reset', 'checkbox', 'image', 'file', 'color', 'hidden'];
export function sheetOwnKeys(el) {
  if (!el) return false;
  const tag = String(el.tagName || '').toLowerCase();
  if (el.isContentEditable) return true;
  if (tag === 'textarea' || tag === 'select') return true;
  if (tag === 'input') return !NO_TEXT_INPUTS.includes(String(el.type || 'text').toLowerCase());
  const role = typeof el.getAttribute === 'function' ? String(el.getAttribute('role') || '').toLowerCase() : '';
  if (OWN_KEYS_ROLES.includes(role)) return true;
  const up = typeof el.closest === 'function' ? el.closest('[role="menu"], [role="listbox"], [role="radiogroup"], [role="tablist"], [role="grid"], [role="tree"]') : null;
  return Boolean(up);
}

// The step a key asks for: -1 (previous), 1 (next) or 0 (none). e: { key, ctrlKey, metaKey, altKey, isComposing,
// target }. Arrow Left / [ go back and Arrow Right / ] go on; never with Ctrl, Cmd or Alt, never while composing
// text, and never when the focused element uses those keys itself (sheetOwnKeys).
export function sheetKey(e) {
  if (!e || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return 0;
  const d = e.key === 'ArrowLeft' || e.key === '[' ? -1 : e.key === 'ArrowRight' || e.key === ']' ? 1 : 0;
  if (!d || sheetOwnKeys(e.target)) return 0;
  return d;
}

// Lock the page's scroll while a sheet is open. doc: the document (or a plain object with documentElement.style,
// body.style, defaultView.innerWidth and documentElement.clientWidth, for the tests). The page keeps its width: the
// space of the removed scrollbar is added to the body's right padding. Locks nest; the last unlock puts back the
// styles as they were. Returns unlock(), which does nothing when called twice.
const LOCKS = new WeakMap();
export function lockScroll(doc) {
  const root = doc.documentElement, body = doc.body;
  let s = LOCKS.get(doc);
  if (!s) {
    const win = doc.defaultView || {};
    const bar = Math.max(0, (Number(win.innerWidth) || 0) - (Number(root.clientWidth) || 0));
    const pad = body.style.paddingRight;
    s = { n: 0, root: root.style.overflow, body: body.style.overflow, pad };
    root.style.overflow = 'hidden';
    body.style.overflow = 'hidden';
    if (bar > 0) body.style.paddingRight = 'calc(' + (pad || '0px') + ' + ' + bar + 'px)';
    LOCKS.set(doc, s);
  }
  s.n++;
  let done = false;
  return function unlock() {
    if (done) return;
    done = true;
    if (--s.n > 0) return;
    root.style.overflow = s.root;
    body.style.overflow = s.body;
    body.style.paddingRight = s.pad;
    LOCKS.delete(doc);
  };
}

// ---------- the page part ----------
// openSheet(opts) opens the sheet at once and returns its controller.
// opts: {
//   items      the list the sheet walks through with Previous / Next (default: one empty item).
//   index      the item to show first (default 0; kept inside the list).
//   render(el, item, index)  fills el (the sheet's body, emptied first) for one item. Called on open and after each
//              Previous / Next. Use textContent or DOM nodes for text the person typed.
//   title      the visible title: a string, or a function (item, index) -> string, called with each render.
//   labelledBy the id of an element that render() makes, to name the dialog instead of the title (for example the
//              item's own heading). The title still shows.
//   onClose()  called once, after the sheet has closed, for any reason.
//   onChange(index, item)  called after Previous / Next (or go()) shows another item.
//   opener     the element focus goes back to (default: the element that had focus when the sheet opened).
//   anchor     the element (or a box { left, top, right, bottom }) the desktop dialog sits next to (default: opener).
//   escLayer   the escLayer function of the page's createUI() (core/ui.js). Required on any page that calls createUI():
//              Esc then goes through the one Esc stack, so a menu inside the sheet closes before the sheet. Only on a
//              page with no createUI() does the sheet handle Esc itself.
//   behind     a CSS selector for the parts of the page made inert while the sheet is open (the same as createUI's).
//              Left out: every child of <body> except the sheet, live regions (toasts, the screen-reader status) and
//              other dialogs (so an ask() opened from the sheet still works).
//   focus      a CSS selector for the element inside the sheet that gets focus on open (default: the panel itself, so a
//              screen reader reads the title first and the arrow keys work at once).
//   closeLabel the close button's accessible name (default 'Close'); prevLabel / nextLabel (default 'Previous' / 'Next').
//   className  extra class names for the sheet's panel (for a screen's own width rules).
// }
// Returns { el, body, close(returnFocus), go(index), step(delta), index(), isOpen(), layout(), opener() }.
//   el is the panel (role="dialog"); body the part render() fills; layout() 'dialog' or 'sheet'; opener() where focus
//   goes back to.
//   close(returnFocus): left out or true puts focus back on the opener; false never moves focus.
//   go(index) / step(delta) show another item (kept inside the list) and call render again.
// The sheet lives at the end of <body>. A new sheet closes the open one first (focus then goes back to the first
// sheet's opener when the new one closes).
export const SHEET_ESC_RANK = 86; // above a modalDialog (85), below the shared menu (88) and ask() (90)

let current = null;   // the open sheet's controller: one sheet at a time on a page
let seq = 0;
const escHooked = new WeakSet();

export function openSheet(opts) {
  const o = opts || {};
  const doc = o.document || globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') throw new Error('openSheet needs a page');
  const win = doc.defaultView;
  const items = Array.isArray(o.items) && o.items.length ? o.items.slice() : [undefined];
  const id = 'tabula-sheet-' + (++seq);
  let at = sheetStep(items.length, o.index, 0);
  let open = true, unlock = null, off = [], inertEls = [], wasInert = [];

  if (typeof o.escLayer === 'function' && !escHooked.has(o.escLayer)) {
    escHooked.add(o.escLayer);
    o.escLayer('sheet', SHEET_ESC_RANK, () => Boolean(current), () => { if (current) current.close(); });
  }

  // A sheet opened from inside the open sheet takes over that sheet's opener, since its own opener is about to go.
  let opener = o.opener || doc.activeElement;
  if (current) {
    const prev = current;
    if (prev.el.contains(opener)) opener = prev.opener();
    prev.close(false);
  }
  const anchorOf = () => {
    const a = o.anchor || opener;
    if (!a) return null;
    if (typeof a.getBoundingClientRect === 'function') {
      if (!a.isConnected) return null;
      const r = a.getBoundingClientRect();
      return r.width || r.height ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom } : null;
    }
    return Number.isFinite(a.left) && Number.isFinite(a.top) ? { left: a.left, top: a.top, right: Number.isFinite(a.right) ? a.right : a.left, bottom: Number.isFinite(a.bottom) ? a.bottom : a.top } : null;
  };

  // ---------- build ----------
  const el = doc.createElement('div');
  el.className = 'sheet-wrap';
  const panel = doc.createElement('div');
  panel.className = 'sheet' + (o.className ? ' ' + o.className : '');
  panel.id = id;
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.tabIndex = -1;
  const handle = doc.createElement('div');
  handle.className = 'sheet-handle';
  handle.setAttribute('aria-hidden', 'true');
  const head = doc.createElement('div');
  head.className = 'sheet-head';
  const title = doc.createElement('h2');
  title.className = 'sheet-title';
  title.id = id + '-title';
  const x = doc.createElement('button');
  x.type = 'button';
  x.className = 'sheet-close';
  x.setAttribute('aria-label', o.closeLabel || 'Close');
  x.textContent = '×';
  head.append(title, x);
  const body = doc.createElement('div');
  body.className = 'sheet-body';
  const foot = doc.createElement('div');
  foot.className = 'sheet-foot';
  const navBtn = (cls, label, arrow, d) => {
    const b = doc.createElement('button');
    b.type = 'button';
    b.className = 'sheet-nav ' + cls;
    const a = doc.createElement('span'); a.className = 'sheet-nav-arrow'; a.setAttribute('aria-hidden', 'true'); a.textContent = arrow;
    const t = doc.createElement('span'); t.className = 'sheet-nav-label'; t.textContent = label;
    if (d < 0) b.append(a, t); else b.append(t, a);
    b.addEventListener('click', () => step(d));
    return b;
  };
  const prevBtn = navBtn('sheet-prev', o.prevLabel || 'Previous', '‹', -1);
  const nextBtn = navBtn('sheet-next', o.nextLabel || 'Next', '›', 1);
  const pos = doc.createElement('span');
  pos.className = 'sheet-pos';
  pos.id = id + '-pos';
  pos.setAttribute('aria-live', 'polite');
  pos.setAttribute('aria-atomic', 'true');
  foot.append(prevBtn, pos, nextBtn);
  foot.hidden = items.length < 2;
  panel.append(handle, head, body, foot);
  el.append(panel);

  // ---------- show one item ----------
  function paint() {
    const item = items[at];
    const t = typeof o.title === 'function' ? o.title(item, at) : o.title;
    title.textContent = t == null ? '' : String(t);
    body.replaceChildren();
    if (typeof o.render === 'function') o.render(body, item, at);
    const labelEl = o.labelledBy ? doc.getElementById(o.labelledBy) : null;
    panel.setAttribute('aria-labelledby', labelEl && panel.contains(labelEl) ? o.labelledBy : title.id);
    if (!title.textContent && !(labelEl && panel.contains(labelEl))) panel.setAttribute('aria-label', o.label || 'Details');
    else panel.removeAttribute('aria-label');
    const c = sheetCount(items.length, at);
    pos.textContent = c.label;
    prevBtn.disabled = !c.hasPrev;
    nextBtn.disabled = !c.hasNext;
  }

  function go(i) {
    if (!open) return;
    const n = sheetStep(items.length, i, 0);
    if (n === at) return;
    const had = doc.activeElement;
    at = n;
    paint();
    body.scrollTop = 0;
    panel.scrollTop = 0;
    // Focus on a nav button that is now off (the first or the last item) moves to the other one, so it is not lost.
    if ((had === prevBtn || had === nextBtn) && had.disabled) (had === prevBtn ? nextBtn : prevBtn).focus();
    else if (!panel.contains(doc.activeElement)) panel.focus();
    place();
    if (typeof o.onChange === 'function') o.onChange(at, items[at]);
  }
  function step(d) { go(sheetStep(items.length, at, d)); }

  // ---------- layout ----------
  let mode = '';
  function place() {
    if (!open) return;
    const vw = doc.documentElement.clientWidth || (win && win.innerWidth) || 0;
    const vh = (win && win.innerHeight) || doc.documentElement.clientHeight || 0;
    mode = sheetLayout(win && win.innerWidth ? win.innerWidth : vw);
    el.dataset.layout = mode;
    if (mode === 'sheet') {
      panel.style.left = ''; panel.style.top = ''; panel.style.maxHeight = '';
      return;
    }
    panel.style.maxHeight = '';
    const p = sheetPlace(anchorOf(), { width: panel.offsetWidth, height: panel.offsetHeight }, { width: vw, height: vh });
    panel.style.left = p.left + 'px';
    panel.style.top = p.top + 'px';
    if (p.maxHeight < panel.offsetHeight) panel.style.maxHeight = p.maxHeight + 'px';
    panel.dataset.side = p.side;
  }

  // ---------- focus, keys, close ----------
  const focusables = () => [...panel.querySelectorAll('button, input, select, textarea, a[href], summary, [tabindex]:not([tabindex="-1"]), [contenteditable="true"]')]
    .filter((n) => !n.disabled && !n.closest('[hidden]') && !n.closest('[inert]') && n.getClientRects().length > 0 && n.getAttribute('aria-hidden') !== 'true');

  function onKey(e) {
    if (e.defaultPrevented) return;
    if (e.key === 'Tab') {
      const f = focusables();
      if (!f.length) { e.preventDefault(); panel.focus(); return; }
      e.preventDefault();
      f[trapNext(f.indexOf(doc.activeElement), f.length, e.shiftKey)].focus();
      return;
    }
    if (e.key === 'Escape' && !e.isComposing && typeof o.escLayer !== 'function') {
      e.preventDefault(); e.stopPropagation(); close(); return;
    }
    const d = sheetKey(e);
    if (!d) return;
    e.preventDefault();
    step(d);
  }
  // Focus that lands outside the sheet (a click on a part the inert rule left alone, a script) comes back in.
  function onFocusIn(e) {
    if (!open || el.contains(e.target)) return;
    // Another dialog on top (an ask() the sheet opened) and live regions keep their focus.
    if (e.target.closest && e.target.closest('[aria-modal="true"], [aria-live], [role="status"], [role="alert"]')) return;
    panel.focus();
  }
  // preventDefault: the press must not move focus away from the opener, which close() has just focused.
  function onBackdrop(e) { if (e.target === el) { e.preventDefault(); close(); } }

  function listen(target, type, fn, capture) {
    target.addEventListener(type, fn, capture);
    off.push(() => target.removeEventListener(type, fn, capture));
  }

  function setInert() {
    const sel = typeof o.behind === 'string' && o.behind ? o.behind : null;
    const list = sel ? [...doc.querySelectorAll(sel)] : [...doc.body.children];
    inertEls = list.filter((n) => n !== el && !n.contains(el) && (sel || !(n.matches('[aria-live], [role="status"], [role="alert"], [role="dialog"], script, style, template') || n.querySelector('[aria-live], [role="dialog"]'))));
    wasInert = inertEls.map((n) => n.inert);
    inertEls.forEach((n) => { n.inert = true; });
  }

  function close(returnFocus) {
    if (!open) return;
    open = false;
    if (current === self) current = null;
    off.forEach((f) => f()); off = [];
    inertEls.forEach((n, i) => { n.inert = wasInert[i]; });
    inertEls = []; wasInert = [];
    const had = el.contains(doc.activeElement);
    el.remove();
    if (unlock) { unlock(); unlock = null; }
    if (returnFocus !== false && opener && typeof opener.focus === 'function' && opener.isConnected) opener.focus({ preventScroll: true });
    else if (had && doc.activeElement === doc.body && returnFocus !== false) doc.body.focus();
    if (typeof o.onClose === 'function') o.onClose();
  }

  const self = Object.freeze({
    el: panel, body, close, go, step,
    index: () => at,
    isOpen: () => open,
    layout: () => mode,
    opener: () => opener,
  });

  // ---------- open ----------
  paint();
  el.style.visibility = 'hidden';
  doc.body.append(el);
  unlock = lockScroll(doc);
  setInert();
  place();
  el.style.visibility = '';
  current = self;
  listen(panel, 'keydown', onKey);
  listen(el, 'mousedown', onBackdrop);
  listen(x, 'click', () => close());
  listen(doc, 'focusin', onFocusIn, true);
  if (win) listen(win, 'resize', place);
  const first = typeof o.focus === 'string' && o.focus ? panel.querySelector(o.focus) : null;
  (first || panel).focus({ preventScroll: true });
  return self;
}

(globalThis.TabulaCore = globalThis.TabulaCore || {}).sheet = Object.freeze({ SHEET_BREAK, SHEET_GAP, SHEET_MARGIN, SHEET_ESC_RANK, sheetLayout, sheetPlace, sheetStep, sheetCount, sheetOwnKeys, sheetKey, lockScroll, openSheet });
