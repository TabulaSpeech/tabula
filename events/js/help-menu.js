// Speech Events: the "?" Help menu in the header and the keyboard shortcut sheet. One button (#help-btn in
// events/index.html) opens a short menu with every help item: the guide for this event, the sample round, the
// first-room tips, Search and commands, and the keyboard shortcuts (fine pointer only). Words only, no icons.
// app.js mounts it once (mountHelpMenu) and runs showShortcuts for the "?" key; settings-screen.js opens the same
// keyboard sheet (openShortcutSheet). The rows are pure (helpMenuRows); the DOM work runs only when the page calls it.
// It reads the saved rounds and settings through env and writes only the single-key switch (env.saveSettings). It
// sends nothing anywhere.
import { createMenu } from '../../core/menu.js';
import { openSheet } from '../../core/sheet.js';
import { escapeHtml as esc } from '../../core/sheets.js';
import { isMacPlatform, shortcutKeys, focusKind } from '../../core/keys.js';
import { SHORTCUTS, sheetKeymap } from './keys.js';
import { parseRoute, roundTarget, routeHash } from './routes.js';
import { findRoom } from './room.js';
import { singleKeysOn, withSetting, SINGLE_KEYS_KEY } from './settings.js';
import { clockRunning } from './update-gate.js';
import { congressIO } from '../congress/store.js';
import { tipsAgain } from './help/help-view.js';
import { switchHtml } from './settings-pages.js';

// app.js reads the single-key switch from here, so it needs one import line for the Help menu and the switch.
export { singleKeysOn };

export const CLOCK_TOAST = 'Stop the clock to see all shortcuts.';
const PALETTE = SHORTCUTS.find((s) => s.action === 'palette');
const SHEET_KEY = SHORTCUTS.find((s) => s.action === 'shortcuts');

// The event a route names: the round's event on a room, rank, review or round route, the picked event on
// #/new/<eventId>, else null. A custom event or a Congress session has no guide page, so it gives null too.
// hasEvent(id): optional, true when this release has the event.
export function routeEventId(hash, rooms, hasEvent) {
  const route = parseRoute(hash);
  const target = roundTarget(route);
  let id = null;
  if (target) {
    const room = findRoom(rooms, target.id);
    id = room && !room.customEvent ? room.eventId : null;
  } else if (route.screen === 'setup') id = route.id;
  if (typeof id !== 'string' || !routeHash('type', id).startsWith('#/type/')) return null;
  return !hasEvent || hasEvent(id) ? id : null;
}

// True when a clock (speech, prep or cross-ex) runs in the room the route names. A run saved in another room, or a
// route that names no room (#/new/<eventId>, My day), gives false.
export function routeClockRunning(hash, rooms) {
  const t = roundTarget(parseRoute(hash));
  return Boolean(t) && clockRunning([findRoom(rooms, t.id)], null);
}

// The menu rows, in order. s: { hash, rooms, hasEvent, demo (a sample round runs), fine (a fine pointer: a mouse or a
// trackpad), mac, running (a clock runs in the room on screen: no guide row, so the judge does not leave a live
// round) }. Returns [{ id, label, hint?, href? }]. The key hints show only with a fine pointer: a phone with no
// keyboard has no use for them, so the keyboard row is left out there too.
export function helpMenuRows(s) {
  const o = s || {};
  const rows = [];
  const eventId = routeEventId(o.hash, o.rooms, o.hasEvent);
  if (eventId && !o.running) rows.push({ id: 'guide', label: 'Guide for this event', href: routeHash('type', eventId) });
  if (!o.demo) rows.push({ id: 'sample', label: 'Try a sample round', href: '?demo=events' });
  rows.push({ id: 'tips', label: 'Show tips again' });
  rows.push(Object.assign({ id: 'search', label: 'Search and commands' }, o.fine ? { hint: shortcutKeys(PALETTE, Boolean(o.mac)) } : {}));
  if (o.fine) rows.push({ id: 'keys', label: 'Keyboard shortcuts', hint: shortcutKeys(SHEET_KEY, Boolean(o.mac)) });
  return rows;
}

// The keyboard sheet's list as HTML text. groups: sheetKeymap.shortcutRows(...). A row the single-key switch turns off
// says "Off" in words, so the state never rests on a look alone.
export function shortcutListHtml(groups) {
  if (!groups.length) return '<p class="muted ks-empty">No match.</p>';
  return groups.map((g) => `<h3>${esc(g.group)}</h3><dl class="ks-list">${g.rows.map((r) => `<div class="ks-row${r.off ? ' is-off' : ''}"><dt>${esc(r.label)}</dt><dd>${r.off ? '<span class="ks-off">Off</span>' : ''}<kbd>${esc(r.keys)}</kbd></dd></div>`).join('')}</dl>`).join('');
}

const isMac = () => isMacPlatform(globalThis.navigator && (navigator.userAgentData?.platform || navigator.platform));
const finePointer = () => Boolean(globalThis.matchMedia && globalThis.matchMedia('(pointer: fine)').matches);

// The keyboard sheet (core/sheet.js): a search field on top, the keys by group, and the "Single-key shortcuts" switch
// at the bottom. env: { ui, settings(), saveSettings(s) }. keys: false, so the arrow keys and [ ] stay in the list
// and the search field. Settings ("Shortcuts") and the Help menu open it.
export function openShortcutSheet(env) {
  let query = '';
  let body = null;
  const mac = isMac();
  // Returns how many rows show.
  const drawList = () => {
    const list = body && body.querySelector('#ks-groups');
    const groups = sheetKeymap.shortcutRows(mac, singleKeysOn(env.settings()), query);
    if (list) list.innerHTML = shortcutListHtml(groups);
    return groups.reduce((n, g) => n + g.rows.length, 0);
  };
  return openSheet({
    title: 'Keyboard shortcuts',
    className: 'ks-sheet',
    keys: false,
    escLayer: env.ui && env.ui.escLayer,
    behind: 'header, main',
    render(el) {
      body = el;
      el.innerHTML = `<input class="ks-search" id="ks-search" type="search" autocomplete="off" spellcheck="false" aria-label="Search shortcuts" placeholder="Search shortcuts">
        <div class="ks-groups" id="ks-groups" role="region" aria-label="Shortcuts" tabindex="0"></div>
        <div class="ks-switch">${switchHtml('ks-single', singleKeysOn(env.settings()), 'Single-key shortcuts', 'Off: keys like Space, digits and ? do nothing. Keys with ⌘ or Ctrl still work.')}</div>`;
      // A screen reader hears the count, not every row again on each key press.
      el.querySelector('#ks-search').addEventListener('input', (ev) => {
        query = ev.target.value;
        const n = drawList();
        if (env.ui && env.ui.announce) env.ui.announce(n ? n + (n === 1 ? ' shortcut' : ' shortcuts') : 'No match.');
      });
      el.querySelector('#ks-single').addEventListener('change', (ev) => {
        env.saveSettings(withSetting(env.settings(), SINGLE_KEYS_KEY, ev.target.checked));
        drawList();
        if (env.ui && env.ui.announce) env.ui.announce(ev.target.checked ? 'Single-key shortcuts on.' : 'Single-key shortcuts off.');
      });
      drawList();
    },
  });
}

// "?" or the menu's "Keyboard shortcuts". The sheet is modal and the page drops every key while it is open, so while a
// clock runs Space would stop working: then a toast says why, and no sheet opens.
export function showShortcuts(env) {
  if (env.helpMenu && env.helpMenu.isOpen()) env.helpMenu.close(false); // "?" pressed with the menu open
  const store = env.store;
  if (clockRunning(env.rooms ? env.rooms() : [], store ? congressIO(store).read() : null)) {
    env.ui.toast(CLOCK_TOAST, { key: 'help-keys' });
    return null;
  }
  return openShortcutSheet(env);
}

// The tooltip "Help" on hover (after 0.5 s), on keyboard focus, and on a touch long press (0.5 s; the tap that ends it
// does not open the menu). It hides on leave, blur, Esc, scroll or when the menu opens. The pointer may move onto
// it (WCAG 1.4.13). The button's aria-label already says "Help", so the tip adds no words for a screen reader.
function mountTip(btn) {
  const doc = btn.ownerDocument, win = doc.defaultView;
  const tip = doc.createElement('div');
  tip.className = 'tip-box help-tip'; tip.id = 'help-tip'; tip.setAttribute('role', 'tooltip'); tip.hidden = true;
  tip.textContent = btn.dataset.tip || 'Help';
  doc.body.append(tip);
  let timer = 0, hideTimer = 0, press = 0, eat = false, touchHide = 0;
  const place = () => {
    const r = btn.getBoundingClientRect(), w = tip.offsetWidth, vw = doc.documentElement.clientWidth || win.innerWidth;
    tip.style.left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, vw - 8 - w)) + 'px';
    tip.style.top = (r.bottom + 6) + 'px';
  };
  const show = () => { clearTimeout(touchHide); clearTimeout(timer); clearTimeout(hideTimer); if (btn.getAttribute('aria-expanded') === 'true') return; tip.hidden = false; place(); };
  const hide = () => { clearTimeout(timer); clearTimeout(hideTimer); tip.hidden = true; };
  btn.addEventListener('mouseenter', () => { clearTimeout(hideTimer); timer = setTimeout(show, 500); });
  btn.addEventListener('mouseleave', () => { clearTimeout(timer); hideTimer = setTimeout(hide, 150); });
  tip.addEventListener('mouseenter', () => clearTimeout(hideTimer));
  tip.addEventListener('mouseleave', hide);
  // Focus that comes back from the menu as it closes (Esc, a chosen item) shows no tip: skip is set by the menu's onClose.
  let skip = false;
  btn.addEventListener('focus', () => setTimeout(() => {
    if (skip) { skip = false; return; }
    if (doc.activeElement === btn && btn.matches(':focus-visible')) show();
  }, 0));
  btn.addEventListener('blur', hide);
  btn.addEventListener('pointerdown', (e) => {
    eat = false; clearTimeout(press);
    if (e.pointerType !== 'touch') { hide(); return; }
    // A long-press tip hides by itself after 1.5 s.
    press = setTimeout(() => { eat = true; show(); touchHide = setTimeout(hide, 1500); }, 500);
  });
  for (const t of ['pointerup', 'pointercancel', 'pointerleave']) btn.addEventListener(t, () => clearTimeout(press));
  btn.addEventListener('contextmenu', (e) => { if (eat) e.preventDefault(); });
  // The tap that ends a long press shows the tip only; it must not open the menu too.
  btn.addEventListener('click', (e) => { if (eat) { eat = false; e.preventDefault(); e.stopImmediatePropagation(); } }, true);
  // Esc on a showing tip only hides the tip (WCAG 1.4.13): it does not also close a layer under it.
  doc.addEventListener('keydown', (e) => { if (!tip.hidden && e.key === 'Escape') { hide(); e.stopPropagation(); } }, true);
  win.addEventListener('scroll', hide, true);
  const menuClosed = () => { skip = true; setTimeout(() => { skip = false; }, 0); };
  return { hide, menuClosed };
}

// The Help menu on #help-btn. env: the page's env ({ el, ui, data, store, rooms(), settings(), saveSettings() }).
// opts: { openPalette }. Returns { showShortcuts } for the "?" key in app.js.
export function mountHelpMenu(env, opts) {
  const o = opts || {};
  const btn = document.querySelector('#help-btn');
  if (!btn) return { showShortcuts: () => showShortcuts(env) };
  const tip = mountTip(btn);
  const events = env.data && env.data.events;
  const run = (row) => {
    if (row.id === 'tips') tipsAgain(env);
    else if (row.id === 'search') { if (o.openPalette) o.openPalette(); }
    else if (row.id === 'keys') showShortcuts(env); // the menu is closed by now
    else if (row.id === 'sample') location.assign(row.href);
    // A menu opened before Start keeps the row: it leaves no live round.
    else if (row.id === 'guide' && routeClockRunning(location.hash, env.rooms ? env.rooms() : [])) { if (env.ui) env.ui.toast('Stop the clock first.', { key: 'guide' }); }
    else if (row.href) location.hash = row.href;
  };
  const items = () => helpMenuRows({ hash: location.hash, rooms: env.rooms ? env.rooms() : [], running: routeClockRunning(location.hash, env.rooms ? env.rooms() : []), demo: Boolean(globalThis.TabulaDemo),
    hasEvent: events && typeof events.get === 'function' ? (id) => Boolean(events.get(id)) : null, fine: finePointer(), mac: isMac() })
    .map((row) => ({ label: row.label, hint: row.hint, value: row.id, run: () => run(row) }));
  // The shared sheets (core/sheet.js: rate, rank, review, the keyboard sheet) step with [ and ]. Those are single keys,
  // so the switch turns them off on every sheet, here, before the sheet sees them. The arrow keys stay: they are not
  // single-character keys. A text box keeps its own keys.
  document.addEventListener('keydown', (e) => {
    if (e.key !== '[' && e.key !== ']') return;
    const t = e.target;
    if (!t || !t.closest || !t.closest('.sheet-wrap') || focusKind(t) === 'text' || singleKeysOn(env.settings())) return;
    e.stopPropagation();
  }, true);
  const menu = createMenu(btn, { items, label: 'Help', escLayer: env.ui && env.ui.escLayer, align: 'end', className: 'help-menu', onClose: tip.menuClosed });
  // createMenu opens it on a click, Enter, Space or an arrow key; the tip goes first.
  btn.addEventListener('click', tip.hide);
  btn.addEventListener('keydown', tip.hide);
  const own = Object.assign({}, env, { helpMenu: menu });
  return { menu, showShortcuts: () => showShortcuts(own) };
}
