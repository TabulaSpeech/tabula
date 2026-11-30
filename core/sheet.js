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
// select, a slider, a radio, a media player, anything editable, or anything inside an open menu, listbox, radio group or tab list.
// el: an element (or a plain object with the same fields, for the tests).
const OWN_KEYS_ROLES = ['textbox', 'searchbox', 'combobox', 'slider', 'spinbutton', 'listbox', 'option', 'radio', 'radiogroup', 'menu', 'menuitem', 'menuitemradio', 'menuitemcheckbox', 'menubar', 'tab', 'tablist', 'tree', 'treeitem', 'grid', 'gridcell'];
const NO_TEXT_INPUTS = ['button', 'submit', 'reset', 'checkbox', 'image', 'file', 'color', 'hidden'];
export function sheetOwnKeys(el) {
  if (!el) return false;
  const tag = String(el.tagName || '').toLowerCase();
  if (el.isContentEditable) return true;
  if (tag === 'textarea' || tag === 'select' || tag === 'audio' || tag === 'video') return true;
  if (tag === 'input') return !NO_TEXT_INPUTS.includes(String(el.type || 'text').toLowerCase());
  const role = typeof el.getAttribute === 'function' ? String(el.getAttribute('role') || '').toLowerCase() : '';
  if (OWN_KEYS_ROLES.includes(role)) return true;
  const up = typeof el.closest === 'function' ? el.closest('[role="menu"], [role="listbox"], [role="radiogroup"], [role="tablist"], [role="grid"], [role="tree"]') : null;
  return Boolean(up);
}

// The step a key asks for: -1 (previous), 1 (next) or 0 (none). e: { key, ctrlKey, metaKey, altKey, isComposing,
// target }. Arrow Left / [ go back and Arrow Right / ] go on. Never with Cmd, never while composing text, and never
// when the focused element uses those keys itself (sheetOwnKeys). Arrows never move with Ctrl or Alt; [ and ] may come
// with Ctrl and Alt together, since AltGr types them on many keyboards. opts: { rtl } swaps the arrows (right to left).
export function sheetKey(e, opts) {
  if (!e || e.metaKey || e.isComposing) return 0;
  const bracket = e.key === '[' || e.key === ']';
  if (bracket ? Boolean(e.ctrlKey) !== Boolean(e.altKey) : e.ctrlKey || e.altKey) return 0;
  let d = e.key === 'ArrowLeft' || e.key === '[' ? -1 : e.key === 'ArrowRight' || e.key === ']' ? 1 : 0;
  if (!d || sheetOwnKeys(e.target)) return 0;
  if (!bracket && opts && opts.rtl) d = -d;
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
//   render(el, item, index)  fills el (the sheet's body, emptied first) for one item. Called on open, after each
//              Previous / Next, and on refresh(). Use textContent or DOM nodes for text the person typed. Controls it
//              adds must meet the 44 px touch size on phones themselves (the sheet sizes only its own buttons).
//   renderHead(el, item, index)  optional: fills a slot in the header, between the title and the close button (for
//              example a level picker or a short label).
//   renderFoot(el, item, index)  optional: fills a slot in the footer, after Previous / Next (for example Edit or a
//              status control). With it the footer shows even for one item.
//   title      the visible title: a string, or a function (item, index) -> string, called with each render.
//   labelledBy the id of an element that render() makes, to name the dialog instead of the title (for example the
//              item's own heading). The title still shows.
//   label      the accessible name when there is no title and no labelledBy (default 'Details').
//   onClose({ index, reason })  called once, after the sheet has closed. reason: 'button' (×), 'backdrop', 'esc',
//              'replaced' (another sheet opened), or 'api' (close() from the app).
//   onChange(index, item)  called after Previous / Next (or go()) shows another item.
//   opener     the element focus goes back to, or a function that returns it at close time (for a list that
//              redraws while the sheet is open). Default: the element that had focus when the sheet opened.
//   anchor     the element (or a box { left, top, right, bottom }, or a function that returns either) the desktop
//              dialog sits next to (default: the opener).
//   escLayer   the escLayer function of the page's createUI() (core/ui.js). Required on any page that calls createUI():
//              Esc then goes through the one Esc stack, so a menu inside the sheet closes before the sheet. Only on a
//              page with no createUI() does the sheet handle Esc itself.
//   behind     a CSS selector for the parts of the page made inert while the sheet is open. Pass the same selector as
//              createUI({ behind }). Left out: every child of <body> except the sheet, live regions and other dialogs
//              (each matched on the child itself; a child that only holds a live region still goes inert).
//   focus      a CSS selector for the element inside the sheet that gets focus on open (default, and when that
//              element cannot take focus: the panel itself, so a screen reader reads the title first and the arrow
//              keys work at once).
//   keys       false turns off the Arrow Left / Right and [ ] keys (for a screen whose content uses them).
//   closeLabel the close button's accessible name (default 'Close'); prevLabel / nextLabel (default 'Previous' / 'Next').
//   className  extra class names for the sheet's panel (for a screen's own width rules).
// }
// Returns { el, body, close(returnFocus), go(index), step(delta), refresh(), setItems(items, index), place(),
//           index(), item(), isOpen(), layout(), opener() }.
//   el is the panel (role="dialog"); body the part render() fills; layout() 'dialog' or 'sheet'; opener() where focus
//   goes back to.
//   close(returnFocus): left out or true puts focus back on the opener; false never moves focus. Do not call it while
//   an ask() or a modalDialog the sheet opened is still up: that dialog puts back the inert state it found when it
//   closes, which would then leave the page inert.
//   go(index) / step(delta) show another item (kept inside the list) and call render again.
//   refresh() renders the same item again (after the app changed it); setItems(items, index) swaps the list (index
//   left out: the same item when it is still in the list, else the same place); place() places the dialog again
//   (after content grew).
// Layers: the sheet lives at the end of <body>. A dialog the sheet opens (ask(), a modalDialog) shows above it, and Esc
// closes that dialog first; a sheet opened from a modalDialog shows above the dialog, and Esc closes the sheet first.
// A new sheet closes the open one first (focus then goes back to the first sheet's opener when the new one closes).
export const SHEET_ESC_RANK = 86; // above a modalDialog (85), below the shared menu (88) and ask() (90)
export const SHEET_ESC_RANK_UNDER = 84; // while a dialog the sheet opened is on top of it

let current = null;   // the open sheet's controller: one sheet at a time on a page
let seq = 0;
const escHooked = new WeakSet();
const OTHER_LAYER = '[aria-modal="true"], [aria-live], [role="status"], [role="alert"]';

export function openSheet(opts) {
  const o = opts || {};
  const doc = o.document || globalThis.document;
  if (!doc || typeof doc.createElement !== 'function') throw new Error('openSheet needs a page');
  const win = doc.defaultView;
  const listOf = (l) => (Array.isArray(l) && l.length ? l.slice() : [undefined]);
  let items = listOf(o.items);
  const id = 'tabula-sheet-' + (++seq);
  let at = sheetStep(items.length, o.index, 0);
  let open = true, under = false, unlock = null, off = [], inertEls = [], wasInert = [];

  if (typeof o.escLayer === 'function' && !escHooked.has(o.escLayer)) {
    escHooked.add(o.escLayer);
    o.escLayer('sheet', () => (current && current.under() ? SHEET_ESC_RANK_UNDER : SHEET_ESC_RANK), () => Boolean(current), () => { if (current) current.close(undefined, 'esc'); });
  }

  // A sheet opened from inside the open sheet takes over that sheet's opener, since its own opener is about to go.
  const startFocus = doc.activeElement;
  let opener = o.opener || startFocus;
  const prev = current;
  if (prev && !o.opener && prev.el.contains(startFocus)) opener = prev.openerRef();
  const resolve = (v) => (typeof v === 'function' && typeof v.getBoundingClientRect !== 'function' ? v() : v);
  const openerEl = () => { try { return resolve(opener) || null; } catch { return null; } };
  const anchorOf = () => {
    let a;
    try { a = resolve(o.anchor) || openerEl(); } catch { a = null; }
    if (!a) return null;
    if (typeof a.getBoundingClientRect === 'function') {
      if (!a.isConnected) return null;
      const r = a.getBoundingClientRect();
      return r.width || r.height ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom } : null;
    }
    return Number.isFinite(a.left) && Number.isFinite(a.top) ? { left: a.left, top: a.top, right: Number.isFinite(a.right) ? a.right : a.left, bottom: Number.isFinite(a.bottom) ? a.bottom : a.top } : null;
  };

  // ---------- build ----------
  const make = (tag, cls) => { const n = doc.createElement(tag); if (cls) n.className = cls; return n; };
  const el = make('div', 'sheet-wrap');
  const panel = make('div', 'sheet' + (o.className ? ' ' + o.className : ''));
  panel.id = id;
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.tabIndex = -1;
  const handle = make('div', 'sheet-handle');
  handle.setAttribute('aria-hidden', 'true');
  const head = make('div', 'sheet-head');
  const title = make('h2', 'sheet-title');
  title.id = id + '-title';
  const headSlot = make('div', 'sheet-head-slot');
  const x = make('button', 'sheet-close');
  x.type = 'button';
  x.setAttribute('aria-label', o.closeLabel || 'Close');
  x.textContent = '×';
  head.append(title, headSlot, x);
  const body = make('div', 'sheet-body');
  const foot = make('div', 'sheet-foot');
  const nav = make('div', 'sheet-navs');
  const navBtn = (cls, label, arrow, d) => {
    const b = make('button', 'sheet-nav ' + cls);
    b.type = 'button';
    const a = make('span', 'sheet-nav-arrow'); a.setAttribute('aria-hidden', 'true'); a.textContent = arrow;
    const t = make('span', 'sheet-nav-label'); t.textContent = label;
    if (d < 0) b.append(a, t); else b.append(t, a);
    b.addEventListener('click', () => step(d));
    return b;
  };
  const prevBtn = navBtn('sheet-prev', o.prevLabel || 'Previous', '‹', -1);
  const nextBtn = navBtn('sheet-next', o.nextLabel || 'Next', '›', 1);
  const pos = make('span', 'sheet-pos');
  pos.id = id + '-pos';
  nav.append(prevBtn, pos, nextBtn);
  const footSlot = make('div', 'sheet-foot-slot');
  foot.append(nav, footSlot);
  // What a screen reader hears after Previous / Next: the new title and the place ("Rebuttal, 4 of 6").
  const live = make('span', 'sheet-live');
  live.setAttribute('aria-live', 'polite');
  live.setAttribute('aria-atomic', 'true');
  panel.append(handle, head, body, foot, live);
  el.append(panel);

  // ---------- show one item ----------
  function paint() {
    const item = items[at];
    const t = typeof o.title === 'function' ? o.title(item, at) : o.title;
    title.textContent = t == null ? '' : String(t);
    body.replaceChildren();
    headSlot.replaceChildren();
    footSlot.replaceChildren();
    if (typeof o.render === 'function') o.render(body, item, at);
    if (typeof o.renderHead === 'function') o.renderHead(headSlot, item, at);
    if (typeof o.renderFoot === 'function') o.renderFoot(footSlot, item, at);
    headSlot.hidden = !headSlot.hasChildNodes();
    const labelEl = o.labelledBy ? doc.getElementById(o.labelledBy) : null;
    const byLabel = Boolean(labelEl && panel.contains(labelEl));
    panel.setAttribute('aria-labelledby', byLabel ? o.labelledBy : title.id);
    if (!title.textContent && !byLabel) { panel.removeAttribute('aria-labelledby'); panel.setAttribute('aria-label', o.label || 'Details'); }
    else panel.removeAttribute('aria-label');
    const c = sheetCount(items.length, at);
    pos.textContent = c.label;
    prevBtn.disabled = !c.hasPrev;
    nextBtn.disabled = !c.hasNext;
    nav.hidden = items.length < 2;
    foot.hidden = nav.hidden && !footSlot.hasChildNodes();
  }

  // After a repaint: focus that was on a part that went away (or on a nav button now off) stays in the sheet.
  function keepFocus(had) {
    if ((had === prevBtn || had === nextBtn) && had.disabled) {
      const other = had === prevBtn ? nextBtn : prevBtn;
      if (!other.disabled && !nav.hidden) { other.focus(); return; }
    }
    if (!panel.contains(doc.activeElement) || doc.activeElement.disabled) panel.focus({ preventScroll: true });
  }

  function show(n, announce) {
    const had = doc.activeElement, was = at;
    at = n;
    // A render() that throws leaves the sheet on the item it showed before, in one piece, and the error goes on up.
    try { paint(); } catch (err) { at = was; try { paint(); } catch {} keepFocus(had); throw err; }
    body.scrollTop = 0;
    keepFocus(had);
    place();
    if (announce) {
      const c = sheetCount(items.length, at);
      live.textContent = [title.textContent, c.label].filter(Boolean).join(', ');
    }
  }

  function go(i) {
    if (!open) return;
    const n = sheetStep(items.length, i, 0);
    if (n === at) return;
    show(n, true);
    if (typeof o.onChange === 'function') o.onChange(at, items[at]);
  }
  function step(d) { go(sheetStep(items.length, at, d)); }
  function refresh() { if (open) show(at, false); }
  function setItems(list, index) {
    if (!open) return;
    const was = items[at];
    items = listOf(list);
    let n = index == null ? items.indexOf(was) : index;
    if (n < 0) n = at;
    show(sheetStep(items.length, n, 0), false);
  }

  // ---------- layout ----------
  let mode = '';
  function place() {
    if (!open) return;
    const vw = doc.documentElement.clientWidth || (win && win.innerWidth) || 0;
    const vh = (win && win.innerHeight) || doc.documentElement.clientHeight || 0;
    const next = sheetLayout(win && win.innerWidth ? win.innerWidth : vw);
    // A switch of layout after the first frame does not play the slide again.
    if (mode && next !== mode) el.dataset.settled = '';
    mode = next;
    el.dataset.layout = mode;
    if (mode === 'sheet') {
      panel.style.left = ''; panel.style.top = ''; panel.style.maxHeight = '';
      delete panel.dataset.side;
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
  // The Tab stops: no control with a negative tabindex (roving toolbars, menu items), and a radio group is one stop (the
  // arrow keys move inside it): its checked radio, or its first when none is checked, as in modalDialog (core/ui.js).
  const oneStop = (n) => n.type !== 'radio' || !n.name || (() => {
    const group = [...panel.querySelectorAll('input[type="radio"]')].filter((r) => r.name === n.name);
    return n.checked || (!group.some((r) => r.checked) && group[0] === n);
  })();
  const focusables = () => [...panel.querySelectorAll('button, input, select, textarea, a[href], summary, audio[controls], video[controls], [tabindex], [contenteditable="true"]')]
    .filter((n) => n.tabIndex >= 0 && !n.disabled && !n.closest('[hidden]') && !n.closest('[inert]') && n.getClientRects().length > 0 && !n.closest('[aria-hidden="true"]') && oneStop(n));

  function onKey(e) {
    if (e.defaultPrevented) return;
    if (e.key === 'Tab') {
      const f = focusables();
      e.preventDefault();
      if (!f.length) { panel.focus(); return; }
      f[trapNext(f.indexOf(doc.activeElement), f.length, e.shiftKey)].focus();
      return;
    }
    if (e.key === 'Escape' && !e.isComposing && typeof o.escLayer !== 'function') {
      e.preventDefault(); e.stopPropagation(); close(undefined, 'esc'); return;
    }
    if (o.keys === false) return;
    const rtl = win && typeof win.getComputedStyle === 'function' && win.getComputedStyle(panel).direction === 'rtl';
    const d = sheetKey(e, { rtl });
    if (!d) return;
    e.preventDefault();
    step(d);
  }
  // Focus that lands outside the sheet (a script, a part the inert rule left alone) comes back in. A dialog the sheet
  // opened (ask(), a modalDialog) keeps its focus, and the sheet goes under it until focus comes back.
  function onFocusIn(e) {
    if (!open) return;
    if (el.contains(e.target)) { setUnder(false); return; }
    const other = e.target.closest ? e.target.closest(OTHER_LAYER) : null;
    if (other) { if (other.matches('[aria-modal="true"]')) setUnder(true); return; }
    panel.focus({ preventScroll: true });
  }
  function setUnder(v) {
    under = v;
    if (v) el.dataset.under = ''; else delete el.dataset.under;
  }
  // The dim layer closes on a click (not on the press), as ask() does: on touch the press and the click are one tap,
  // so nothing behind the sheet gets the click.
  let downOnBackdrop = false;
  function onDown(e) { downOnBackdrop = e.target === el; }
  function onBackdrop(e) { if (e.target === el && downOnBackdrop) close(undefined, 'backdrop'); downOnBackdrop = false; }

  function listen(target, type, fn, capture) {
    target.addEventListener(type, fn, capture);
    off.push(() => target.removeEventListener(type, fn, capture));
  }

  function setInert() {
    const sel = typeof o.behind === 'string' && o.behind ? o.behind : null;
    const list = sel ? [...doc.querySelectorAll(sel)] : [...doc.body.children];
    const keep = (n) => n.matches('[aria-live], [role="status"], [role="alert"], [role="dialog"], [aria-modal="true"], script, style, template')
      || Boolean(n.querySelector(':scope > [role="dialog"], :scope > [aria-modal="true"]'));
    inertEls = list.filter((n) => n !== el && !n.contains(el) && !n.inert && (sel || !keep(n)));
    wasInert = inertEls.map((n) => n.inert);
    inertEls.forEach((n) => { n.inert = true; });
  }

  function close(returnFocus, reason) {
    if (!open) return;
    open = false;
    if (current === self) current = null;
    off.forEach((f) => f()); off = [];
    inertEls.forEach((n, i) => { n.inert = wasInert[i]; });
    inertEls = []; wasInert = [];
    // A menu (core/menu.js) still open inside the sheet closes first, so it does not stay in the Esc stack or keep its
    // page listeners after the sheet is gone. Its own Esc closes it (through the Esc stack when the page has one).
    for (const m of panel.querySelectorAll('[role="menu"]')) m.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    el.remove();
    if (unlock) { unlock(); unlock = null; }
    const back = openerEl();
    if (returnFocus !== false && back && typeof back.focus === 'function' && back.isConnected) back.focus({ preventScroll: true });
    if (typeof o.onClose === 'function') o.onClose({ index: at, reason: reason || 'api' });
  }

  const self = Object.freeze({
    el: panel, body,
    close: (returnFocus, reason) => close(returnFocus, reason === 'replaced' || reason === 'esc' ? reason : 'api'),
    go, step, refresh, setItems, place,
    index: () => at,
    item: () => items[at],
    isOpen: () => open,
    layout: () => mode,
    opener: () => openerEl(),
    openerRef: () => opener,
    under: () => under,
  });

  // ---------- open ----------
  // Render first: a render() that throws opens nothing and leaves an open sheet as it was.
  try {
    paint();
  } catch (err) {
    open = false;
    throw err;
  }
  if (prev) prev.close(false, 'replaced');
  el.style.visibility = 'hidden';
  doc.body.append(el);
  unlock = lockScroll(doc);
  setInert();
  place();
  el.style.visibility = '';
  current = self;
  listen(panel, 'keydown', onKey);
  listen(el, 'pointerdown', onDown);
  listen(el, 'click', onBackdrop);
  listen(x, 'click', () => close(undefined, 'button'));
  listen(doc, 'focusin', onFocusIn, true);
  if (win) listen(win, 'resize', place);
  const first = typeof o.focus === 'string' && o.focus ? panel.querySelector(o.focus) : null;
  if (first && typeof first.focus === 'function') first.focus({ preventScroll: true });
  if (!first || doc.activeElement !== first) panel.focus({ preventScroll: true });
  return self;
}

(globalThis.TabulaCore = globalThis.TabulaCore || {}).sheet = Object.freeze({ SHEET_BREAK, SHEET_GAP, SHEET_MARGIN, SHEET_ESC_RANK, SHEET_ESC_RANK_UNDER, sheetLayout, sheetPlace, sheetStep, sheetCount, sheetOwnKeys, sheetKey, lockScroll, openSheet });
