// Shared options menu for both Tabula apps: a trigger button ("⋯" or a named button) that opens a short list of
// actions next to it. Generic words only (core-words.test.mjs). Loaded as described in core/defs.js.
// The rules (where the menu goes, which item the arrow keys reach, the item order) are pure functions with unit tests
// (core/menu.test.mjs). createMenu() does the DOM work, and only when an app calls it, so Node can load this file.
// Styles: core/menu.css (tokens only). The page links it when a screen uses a menu.
//
// Keyboard (WAI-ARIA menu button pattern):
//   on the trigger: Enter, Space or Arrow Down open the menu on its first item; Arrow Up opens it on its last item.
//   in the menu:    Arrow Down / Arrow Up move (they wrap and skip disabled items), Home / End jump to the first / last,
//                   a letter jumps to the next item that starts with it, Enter / Space choose the item,
//                   Esc closes and puts focus back on the trigger, Tab closes and goes on from the trigger.
// A click or tap outside closes the menu. Only one menu is open at a time on a page.

// ---------- pure rules ----------
export const MENU_GAP = 4;     // px between the trigger and the menu
export const MENU_MARGIN = 8;  // px the menu keeps from each edge of the viewport

// Where the menu goes. anchor: the trigger's box { left, top, right, bottom }; size: the menu's { width, height };
// view: the viewport { width, height }; opts: { align: 'start' | 'end', gap, margin }.
// The menu opens below the trigger, lined up with the trigger's start edge ('end': its end edge). It flips up when
// it does not fit below and there is more space above, and flips to the other edge when it would cross the side of the
// viewport. It always stays inside the viewport. When it is taller than the space on its side, maxHeight says how tall
// it may be (the menu then scrolls).
// Returns { left, top, maxHeight, up, end }: up is true when it opens above, end when its end edge is lined up.
export function menuPlace(anchor, size, view, opts) {
  const o = opts || {};
  const gap = o.gap == null ? MENU_GAP : o.gap, m = o.margin == null ? MENU_MARGIN : o.margin;
  const vw = Math.max(0, view.width), vh = Math.max(0, view.height);
  const w = Math.max(0, size.width), h = Math.max(0, size.height);
  const below = vh - anchor.bottom - gap - m, above = anchor.top - gap - m;
  const up = h > below && above > below;
  const maxHeight = Math.max(0, Math.min(h, up ? above : below, vh - 2 * m));
  let top = up ? anchor.top - gap - maxHeight : anchor.bottom + gap;
  top = Math.max(m, Math.min(top, vh - m - maxHeight));
  const fitsStart = anchor.left + w <= vw - m, fitsEnd = anchor.right - w >= m;
  const end = o.align === 'end' ? fitsEnd || !fitsStart : !fitsStart && fitsEnd;
  let left = end ? anchor.right - w : anchor.left;
  left = w >= vw - 2 * m ? m : Math.max(m, Math.min(left, vw - m - w));
  return { left, top, maxHeight, up, end };
}

// The item the arrow keys go to. items: [{ disabled }]; at: the index that has focus (-1: none); key: the key name.
// Disabled items are skipped. Arrow Down / Arrow Up wrap. Returns the new index, `at` for any other key, or -1 when
// no item can have focus.
export function menuMove(items, at, key) {
  const on = (items || []).map((it, i) => (it && !it.disabled ? i : -1)).filter((i) => i >= 0);
  if (!on.length) return -1;
  if (key === 'Home') return on[0];
  if (key === 'End') return on[on.length - 1];
  if (key === 'ArrowDown') { const n = on.find((i) => i > at); return n === undefined ? on[0] : n; }
  if (key === 'ArrowUp') { const p = on.filter((i) => i < at).pop(); return p === undefined || at < 0 ? on[on.length - 1] : p; }
  return at;
}

// Type to jump: the next item after `at` whose label starts with the typed letter (case does not matter), wrapping;
// disabled items are skipped. items: [{ label, disabled }]. Returns its index, or `at` when none matches.
export function menuMatch(items, at, ch) {
  const c = String(ch || '').toLowerCase();
  const list = items || [];
  if (!c.trim()) return at;
  for (let k = 1; k <= list.length; k++) {
    const i = (at + k + list.length) % list.length;
    const it = list[i];
    if (it && !it.disabled && String(it.label || '').trim().toLowerCase().startsWith(c)) return i;
  }
  return at;
}

// The groups the menu shows, in order. items: [{ label, group, danger, ... }]. Items keep their order inside a group;
// groups keep the order in which they first appear (no group is a group too). Danger items (Delete, Clear) always go
// last, in a group of their own, so a slip of the finger at the end of a list of safe actions is less likely.
// Returns a list of groups, each a list of items, with no empty group.
export function menuGroups(items) {
  const keys = [], by = new Map(), danger = [];
  for (const it of items || []) {
    if (!it) continue;
    if (it.danger) { danger.push(it); continue; }
    const k = it.group == null ? '' : String(it.group);
    if (!by.has(k)) { by.set(k, []); keys.push(k); }
    by.get(k).push(it);
  }
  const out = keys.map((k) => by.get(k));
  if (danger.length) out.push(danger);
  return out;
}

// ---------- the page part ----------
// createMenu(trigger, opts) turns one button into a menu button. trigger: a <button> already on the page.
// opts: {
//   items: a list of items, or a function that returns one (it is called each time the menu opens, so it can follow
//          the app's state). An item is { label, value, run, hint, disabled, danger, group }:
//          label   the visible text (also its accessible name); hint: a short second line (for example why it is off);
//          run     called with the item when it is chosen; value: passed to onSelect;
//          disabled  shown (with its hint) but not choosable, and the arrow keys skip it; danger: sits last, set apart;
//          group   items with the same group sit together, with a line between groups.
//   onSelect(value, item)  called after run(), when an item is chosen (also when run() throws).
//   onDisabled(item)  called when a disabled item is clicked or tapped (for example to show why in a toast); the menu
//              stays open.
//   onClose()  called each time the menu closes, for any reason.
//   label      the menu's accessible name (default: the trigger's aria-label or text).
//   escLayer   the escLayer function of the page's createUI() (core/ui.js). Required on any page that calls createUI():
//              Esc then goes through the one Esc stack, so it closes only the top layer (a menu inside a dialog closes
//              before the dialog). Only on a page with no createUI() does the menu handle Esc itself.
//   align      'start' (default) or 'end': which edge of the trigger the menu lines up with.
//   className  extra class names for the menu (for a screen's own width rules).
// }
// Returns { open(at, point), close(returnFocus), toggle(), isOpen(), destroy() }.
//   open(at, point): at is 'first' (default) or 'last'; point { x, y } (viewport px) opens the menu at that point
//   instead of next to the trigger (a right-click or long press). An empty item list opens nothing.
//   close(returnFocus): true puts focus back on the trigger; false never moves focus; left out, focus goes back only
//   when it was inside the menu.
// When an item is chosen the menu closes and focus goes back to the trigger first, so a dialog that run() opens gets
// the trigger as its opener and gives focus back to it.
// Where the menu lives: at the end of <body>, or, when the trigger is inside a modal dialog ([aria-modal="true"]),
// at the end of that dialog. So the menu shows above the dialog, and the dialog's own Tab trap still holds when Tab
// closes the menu. A dialog must not use transform or filter on the menu's ancestors (the menu is position: fixed).
// The app owns the trigger: remove a trigger only after close() or destroy(), or focus has nowhere to go back to.
export const MENU_ESC_RANK = 88; // above a modalDialog (85) and the debate context menu (82), below ask() (90)

let current = null;   // the open menu's controller: one menu at a time on a page
let seq = 0;
const escHooked = new WeakSet();

export function createMenu(trigger, opts) {
  if (!trigger || typeof trigger.addEventListener !== 'function') throw new Error('createMenu needs a trigger button');
  const o = opts || {};
  const doc = trigger.ownerDocument;
  const win = doc.defaultView;
  const id = 'tabula-menu-' + (++seq);
  let node = null, els = [], list = [], off = [];

  if (typeof o.escLayer === 'function' && !escHooked.has(o.escLayer)) {
    escHooked.add(o.escLayer);
    o.escLayer('menu', MENU_ESC_RANK, () => Boolean(current), () => { if (current) current.close(true); });
  }

  trigger.setAttribute('aria-haspopup', 'menu');
  trigger.setAttribute('aria-expanded', 'false');

  const self = { open, close, toggle, isOpen, destroy };
  function isOpen() { return current === self && Boolean(node); }

  function build() {
    const raw = typeof o.items === 'function' ? o.items() : o.items;
    const groups = menuGroups(raw);
    list = groups.flat();
    if (!list.length) return false;
    node = doc.createElement('div');
    node.id = id;
    node.className = 'menu' + (o.className ? ' ' + o.className : '');
    node.setAttribute('role', 'menu');
    node.setAttribute('aria-label', o.label || trigger.getAttribute('aria-label') || trigger.textContent.trim() || 'Options');
    els = [];
    groups.forEach((g, gi) => {
      if (gi > 0) {
        const sep = doc.createElement('div'); sep.className = 'menu-sep'; sep.setAttribute('role', 'separator');
        node.append(sep);
      }
      for (const it of g) {
        const b = doc.createElement('button');
        b.type = 'button'; b.className = 'menu-item' + (it.danger ? ' is-danger' : '');
        b.setAttribute('role', 'menuitem'); b.tabIndex = -1;
        const t = doc.createElement('span'); t.className = 'menu-label'; t.textContent = String(it.label == null ? '' : it.label);
        b.append(t);
        if (it.hint) {
          const hid = id + '-hint-' + els.length;
          const s = doc.createElement('span'); s.className = 'menu-hint'; s.id = hid; s.textContent = String(it.hint);
          b.append(s); b.setAttribute('aria-describedby', hid);
          b.setAttribute('aria-labelledby', (t.id = id + '-label-' + els.length));
        }
        if (it.disabled) b.setAttribute('aria-disabled', 'true');
        node.append(b); els.push(b);
      }
    });
    return true;
  }

  function place(point) {
    const r = point ? { left: point.x, top: point.y, right: point.x, bottom: point.y } : trigger.getBoundingClientRect();
    node.style.maxHeight = '';
    const p = menuPlace({ left: r.left, top: r.top, right: r.right, bottom: r.bottom },
      { width: node.offsetWidth, height: node.offsetHeight },
      { width: doc.documentElement.clientWidth || win.innerWidth, height: win.innerHeight }, { align: o.align });
    node.style.left = p.left + 'px';
    node.style.top = p.top + 'px';
    if (p.maxHeight < node.offsetHeight) node.style.maxHeight = p.maxHeight + 'px';
    node.classList.toggle('is-up', p.up);
  }

  const focusAt = (i) => { if (i >= 0 && els[i]) els[i].focus(); };
  const focused = () => els.indexOf(doc.activeElement);

  function open(at, point) {
    if (isOpen()) { focusAt(menuMove(list, -1, at === 'last' ? 'End' : 'Home')); return; }
    if (current) current.close(false);
    if (!build()) return;
    node.style.visibility = 'hidden';
    (trigger.closest('[aria-modal="true"]') || doc.body).append(node);
    place(point && Number.isFinite(point.x) && Number.isFinite(point.y) ? point : null);
    node.style.visibility = '';
    current = self;
    trigger.setAttribute('aria-expanded', 'true');
    trigger.setAttribute('aria-controls', id);
    listen(node, 'keydown', onKey);
    listen(node, 'click', onClick);
    listen(node, 'focusout', onFocusOut);
    listen(doc, 'pointerdown', onOutside, true);
    listen(doc, 'scroll', onScroll, true);
    listen(win, 'resize', () => close());
    const first = menuMove(list, -1, at === 'last' ? 'End' : 'Home');
    // A menu with only disabled items still takes focus, so Esc and Tab work and focus is not lost.
    if (first >= 0) focusAt(first); else { node.tabIndex = -1; node.focus(); }
  }

  function close(returnFocus) {
    if (!isOpen()) return;
    const n = node;
    current = null; node = null;
    off.forEach((f) => f()); off = [];
    trigger.setAttribute('aria-expanded', 'false');
    trigger.removeAttribute('aria-controls');
    const hadFocus = n.contains(doc.activeElement);
    n.remove();
    if ((returnFocus === true || (returnFocus === undefined && hadFocus)) && trigger.isConnected) trigger.focus();
    if (typeof o.onClose === 'function') o.onClose();
  }

  function toggle() { if (isOpen()) close(true); else open('first'); }

  function listen(target, type, fn, capture) {
    target.addEventListener(type, fn, capture);
    off.push(() => target.removeEventListener(type, fn, capture));
  }

  function choose(i) {
    const it = list[i];
    if (!it) return;
    if (it.disabled) { if (typeof o.onDisabled === 'function') o.onDisabled(it); return; }
    close(true);
    try { if (typeof it.run === 'function') it.run(it); }
    finally { if (typeof o.onSelect === 'function') o.onSelect(it.value, it); }
  }

  function onClick(e) {
    const b = e.target.closest ? e.target.closest('.menu-item') : null;
    const i = els.indexOf(b);
    if (i >= 0) choose(i);
  }

  function onKey(e) {
    if (e.isComposing) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); return; }
    // Tab closes the menu and puts focus back on the trigger without stopping the key, so the browser (or the Tab trap
    // of the dialog the menu sits in) then moves on from the trigger (Tab: the next control, Shift+Tab: the one before).
    if (e.key === 'Tab') { close(true); return; }
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
      e.preventDefault(); e.stopPropagation();
      focusAt(menuMove(list, focused(), e.key));
      return;
    }
    if (e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const i = menuMatch(list, focused(), e.key);
      if (i >= 0) { e.preventDefault(); focusAt(i); }
    }
  }

  function onFocusOut(e) {
    // Focus going to the trigger (a press on it) is left to the trigger's click, which toggles the menu shut.
    const to = e.relatedTarget;
    if (to && node && !node.contains(to) && !trigger.contains(to)) close(false);
  }

  // A press outside closes the menu without moving focus: the press itself decides where focus goes.
  function onOutside(e) {
    if (!node || node.contains(e.target) || trigger.contains(e.target)) return;
    close(false);
  }

  function onScroll(e) {
    if (node && !node.contains(e.target)) close();
  }

  const onTriggerClick = () => toggle();
  const onTriggerKey = (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); open(e.key === 'ArrowUp' ? 'last' : 'first'); }
  };
  trigger.addEventListener('click', onTriggerClick);
  trigger.addEventListener('keydown', onTriggerKey);

  function destroy() {
    close(false);
    trigger.removeEventListener('click', onTriggerClick);
    trigger.removeEventListener('keydown', onTriggerKey);
    trigger.removeAttribute('aria-haspopup');
    trigger.removeAttribute('aria-expanded');
  }

  return Object.freeze(self);
}

(globalThis.TabulaCore = globalThis.TabulaCore || {}).menu = Object.freeze({ MENU_GAP, MENU_MARGIN, MENU_ESC_RANK, menuPlace, menuMove, menuMatch, menuGroups, createMenu });
