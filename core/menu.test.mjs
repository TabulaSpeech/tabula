// Why: the shared options menu decides where it opens, which item the keys reach and where Delete sits; a slip here hides actions off screen, traps keyboard users or puts a danger action under the thumb in both apps.
// Tests for the pure rules of core/menu.js. The page behaviour (keys, focus, outside click) is in ../menu.browser-test.mjs.
// Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import * as menu from './menu.js';

const { menuPlace, menuMove, menuMatch, menuGroups, createMenu, MENU_GAP, MENU_MARGIN, MENU_ESC_RANK } = menu;
const require = createRequire(import.meta.url);
const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
const VIEW = { width: 390, height: 800 };
const SIZE = { width: 200, height: 160 };
const box = (left, top, w = 40, h = 40) => ({ left, top, right: left + w, bottom: top + h });

// ---------- menuPlace ----------
test('the menu opens below the trigger, lined up with its start edge, when it fits', () => {
  const p = menuPlace(box(20, 100), SIZE, VIEW);
  assert.deepEqual(p, { left: 20, top: 140 + MENU_GAP, maxHeight: 160, up: false, end: false });
});

test('near the bottom edge the menu flips up, above the trigger', () => {
  const p = menuPlace(box(20, 720), SIZE, VIEW);
  assert.equal(p.up, true);
  assert.equal(p.top, 720 - MENU_GAP - 160);
  assert.ok(p.top + p.maxHeight <= 720, 'it does not cover the trigger');
});

test('near the right edge the menu flips left: its end edge lines up with the trigger', () => {
  const p = menuPlace(box(330, 100), SIZE, VIEW);
  assert.equal(p.end, true);
  assert.equal(p.left, 370 - 200);
  assert.ok(p.left + SIZE.width <= VIEW.width - MENU_MARGIN);
});

test('bottom-right corner: it flips up and left at once', () => {
  const p = menuPlace(box(330, 720), SIZE, VIEW);
  assert.equal(p.up, true);
  assert.equal(p.end, true);
});

test('align end lines up with the end edge, and falls back to the start edge when that would cross the left side', () => {
  assert.deepEqual([menuPlace(box(200, 100), SIZE, VIEW, { align: 'end' }).left, menuPlace(box(200, 100), SIZE, VIEW, { align: 'end' }).end], [40, true]);
  const p = menuPlace(box(10, 100), SIZE, VIEW, { align: 'end' });
  assert.equal(p.end, false);
  assert.equal(p.left, 10);
});

test('the menu always stays inside the viewport, also when it is wider or taller than the space', () => {
  const tall = { width: 200, height: 2000 };
  for (const a of [box(0, 0), box(350, 0), box(0, 760), box(350, 760), box(180, 380), box(-50, -50), box(500, 900)]) {
    for (const s of [SIZE, tall, { width: 600, height: 100 }]) {
      const p = menuPlace(a, s, VIEW);
      assert.ok(p.left >= MENU_MARGIN, 'left edge ' + JSON.stringify([a, s, p]));
      assert.ok(p.top >= MENU_MARGIN, 'top edge ' + JSON.stringify([a, s, p]));
      assert.ok(p.top + p.maxHeight <= VIEW.height - MENU_MARGIN, 'bottom edge ' + JSON.stringify([a, s, p]));
      if (s.width <= VIEW.width - 2 * MENU_MARGIN) assert.ok(p.left + s.width <= VIEW.width - MENU_MARGIN, 'right edge ' + JSON.stringify([a, s, p]));
      else assert.equal(p.left, MENU_MARGIN);
    }
  }
});

test('a menu taller than the space scrolls: maxHeight is the space on the side with more space', () => {
  const p = menuPlace(box(20, 100), { width: 200, height: 2000 }, VIEW);
  assert.equal(p.up, false, 'more space below');
  assert.equal(p.maxHeight, VIEW.height - 140 - MENU_GAP - MENU_MARGIN);
  const q = menuPlace(box(20, 600), { width: 200, height: 2000 }, VIEW);
  assert.equal(q.up, true, 'more space above');
  assert.equal(q.maxHeight, 600 - MENU_GAP - MENU_MARGIN);
});

// ---------- menuMove ----------
const items = (...off) => off.map((d) => ({ disabled: Boolean(d) }));

test('Arrow Down and Arrow Up move one item and wrap at the ends', () => {
  const l = items(0, 0, 0);
  assert.equal(menuMove(l, 0, 'ArrowDown'), 1);
  assert.equal(menuMove(l, 2, 'ArrowDown'), 0);
  assert.equal(menuMove(l, 1, 'ArrowUp'), 0);
  assert.equal(menuMove(l, 0, 'ArrowUp'), 2);
});

test('Home and End jump to the first and the last item', () => {
  const l = items(0, 0, 0, 0);
  assert.equal(menuMove(l, 2, 'Home'), 0);
  assert.equal(menuMove(l, 1, 'End'), 3);
});

test('disabled items are skipped by every move key', () => {
  const l = items(1, 0, 1, 0, 1);
  assert.equal(menuMove(l, 1, 'ArrowDown'), 3);
  assert.equal(menuMove(l, 3, 'ArrowDown'), 1, 'wraps past the disabled last and first items');
  assert.equal(menuMove(l, 1, 'ArrowUp'), 3);
  assert.equal(menuMove(l, 3, 'Home'), 1);
  assert.equal(menuMove(l, 1, 'End'), 3);
});

test('with no focus yet, Arrow Down goes to the first item and Arrow Up to the last', () => {
  const l = items(1, 0, 0, 1);
  assert.equal(menuMove(l, -1, 'ArrowDown'), 1);
  assert.equal(menuMove(l, -1, 'ArrowUp'), 2);
});

test('no item can have focus when all are disabled; other keys keep the focus where it is', () => {
  assert.equal(menuMove(items(1, 1), 0, 'ArrowDown'), -1);
  assert.equal(menuMove([], -1, 'Home'), -1);
  assert.equal(menuMove(items(0, 0), 1, 'a'), 1);
});

// ---------- menuMatch ----------
test('a letter jumps to the next item that starts with it, wrapping and skipping disabled items', () => {
  const l = [{ label: 'Rename' }, { label: 'Copy' }, { label: 'Reset', disabled: true }, { label: 'Remove' }];
  assert.equal(menuMatch(l, 0, 'r'), 3);
  assert.equal(menuMatch(l, 3, 'R'), 0);
  assert.equal(menuMatch(l, 0, 'c'), 1);
  assert.equal(menuMatch(l, 1, 'z'), 1, 'no match keeps the focus');
  assert.equal(menuMatch(l, 1, ' '), 1);
});

// ---------- menuGroups ----------
test('items keep their order and sit in groups in the order the groups first appear', () => {
  const a = { label: 'A', group: 'edit' }, b = { label: 'B', group: 'move' }, c = { label: 'C', group: 'edit' }, d = { label: 'D' };
  assert.deepEqual(menuGroups([a, b, c, d]), [[a, c], [b], [d]]);
});

test('danger items always sit last, in a group of their own, whatever their place or group', () => {
  const del = { label: 'Delete', danger: true, group: 'edit' }, a = { label: 'Rename', group: 'edit' }, b = { label: 'Copy' };
  const clear = { label: 'Clear', danger: true };
  const g = menuGroups([del, a, clear, b]);
  assert.deepEqual(g, [[a], [b], [del, clear]]);
  assert.deepEqual(menuGroups([del]), [[del]]);
  assert.deepEqual(menuGroups([]), []);
  assert.deepEqual(menuGroups([null, a]), [[a]]);
});

// ---------- the module ----------
test('createMenu needs a trigger, and Node can load the file without a page', () => {
  assert.throws(() => createMenu(null), /trigger/);
  assert.throws(() => createMenu({}), /trigger/);
});

test('the Esc rank sits above a modal dialog (85) and the old context menu (82), and below ask() (90)', () => {
  assert.ok(MENU_ESC_RANK > 85 && MENU_ESC_RANK < 90);
  assert.match(read('ui.js'), /escLayer\('ask', 90,/);
  assert.match(read('ui.js'), /o\.rank \|\| 85/);
});

test('the module gives the same functions to import, require() and globalThis.TabulaCore.menu', () => {
  const viaRequire = require('./menu.js');
  assert.deepEqual(Object.keys(globalThis.TabulaCore.menu).sort(), Object.keys(menu).sort());
  for (const k of Object.keys(menu)) {
    assert.equal(globalThis.TabulaCore.menu[k], menu[k], k);
    assert.equal(viaRequire[k], menu[k], k);
  }
});

test('menu.css uses tokens only, 44 px rows on narrow screens, and no motion when the user asks for less', () => {
  const css = read('menu.css');
  assert.doesNotMatch(css.replace(/@media \(forced-colors[\s\S]*$/, ''), /#[0-9a-f]{3,8}\b|rgb\(/i, 'no raw colours');
  assert.match(css, /@media \(max-width: 820px\) \{\s*\.menu-item \{ min-height: 44px; \}/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\.menu, \.menu\.is-up \{ animation: none; \}/);
  assert.match(css, /\.menu \{[^}]*z-index: var\(--z-pop\)/);
  assert.doesNotMatch(css, /--accent\b|--ok\b|green/i, 'neutral chrome, no brand colour');
});

test('a danger item uses the body colour, not the error colour (error colour is for over time and errors only)', () => {
  const css = read('menu.css');
  assert.match(css, /\.menu-item\.is-danger \{ color: var\(--text\); \}/);
  assert.doesNotMatch(css, /--error\b/, 'no error colour anywhere in the menu');
});

test('menu.js builds items with textContent only, so a label can never inject markup', () => {
  const src = read('menu.js');
  assert.doesNotMatch(src, /innerHTML|insertAdjacentHTML|outerHTML/);
});
