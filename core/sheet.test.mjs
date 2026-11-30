// Why: the shared detail sheet decides phone or desktop layout, where the dialog sits, how far Previous / Next go, which keys move it and when the page may scroll; a slip here hides detail off screen, steals arrow keys from a text field or leaves the page frozen in both apps.
// Tests for the pure rules of core/sheet.js. The page behaviour (focus, trap, Esc, menu inside) is in ../sheet.browser-test.mjs.
// Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import * as sheet from './sheet.js';

const { sheetLayout, sheetPlace, sheetStep, sheetCount, sheetOwnKeys, sheetKey, lockScroll, openSheet, SHEET_BREAK, SHEET_GAP, SHEET_MARGIN, SHEET_ESC_RANK } = sheet;
const require = createRequire(import.meta.url);
const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
const VIEW = { width: 1280, height: 800 };
const SIZE = { width: 400, height: 300 };
const box = (left, top, w = 200, h = 40) => ({ left, top, right: left + w, bottom: top + h });

// ---------- sheetLayout ----------
test('phone vs desktop: under 820 px the sheet is a bottom sheet, from 820 px up a dialog', () => {
  assert.equal(SHEET_BREAK, 820);
  assert.equal(sheetLayout(390), 'sheet');
  assert.equal(sheetLayout(819), 'sheet');
  assert.equal(sheetLayout(819.98), 'sheet');
  assert.equal(sheetLayout(820), 'dialog');
  assert.equal(sheetLayout(1280), 'dialog');
  assert.equal(sheetLayout(0), 'sheet');
  assert.equal(sheetLayout(undefined), 'sheet', 'an unknown width is treated as a phone');
});

// ---------- sheetPlace ----------
test('the dialog sits to the right of the opener, top lined up, when it fits there', () => {
  const p = sheetPlace(box(100, 200), SIZE, VIEW);
  assert.deepEqual(p, { left: 300 + SHEET_GAP, top: 200, maxHeight: 300, side: 'right' });
});

test('near the right edge the dialog goes to the left of the opener', () => {
  const p = sheetPlace(box(900, 200), SIZE, VIEW);
  assert.equal(p.side, 'left');
  assert.equal(p.left, 900 - SHEET_GAP - 400);
  assert.ok(p.left + SIZE.width <= 900, 'it does not cover the opener');
});

test('with no space on either side it takes the wider side and stays in the viewport (it may cover the opener)', () => {
  const p = sheetPlace(box(200, 200, 700), SIZE, VIEW); // 360 px free on the right, 180 px on the left
  assert.equal(p.side, 'right');
  assert.ok(p.left >= SHEET_MARGIN && p.left + SIZE.width <= VIEW.width - SHEET_MARGIN);
  const q = sheetPlace(box(320, 200, 700), SIZE, VIEW); // 240 px free on the right, 300 px on the left
  assert.equal(q.side, 'left');
  assert.ok(q.left >= SHEET_MARGIN && q.left + SIZE.width <= VIEW.width - SHEET_MARGIN);
});

test('near the bottom the dialog moves up so all of it shows', () => {
  const p = sheetPlace(box(100, 700), SIZE, VIEW);
  assert.equal(p.top, VIEW.height - SHEET_MARGIN - 300);
});

test('with no opener on screen the dialog is centred', () => {
  const p = sheetPlace(null, SIZE, VIEW);
  assert.deepEqual(p, { left: 440, top: 250, maxHeight: 300, side: 'center' });
});

test('the dialog always stays inside the viewport, also when it is wider or taller than the space', () => {
  const tall = { width: 400, height: 3000 }, wide = { width: 2000, height: 200 };
  for (const a of [box(0, 0), box(1200, 0), box(0, 790), box(1200, 790), box(500, 400), box(-80, -80), box(1500, 1000), null]) {
    for (const s of [SIZE, tall, wide]) {
      const p = sheetPlace(a, s, VIEW);
      const where = JSON.stringify([a, s, p]);
      assert.ok(p.left >= SHEET_MARGIN, 'left ' + where);
      assert.ok(p.top >= SHEET_MARGIN, 'top ' + where);
      assert.ok(p.top + p.maxHeight <= VIEW.height - SHEET_MARGIN, 'bottom ' + where);
      if (s.width <= VIEW.width - 2 * SHEET_MARGIN) assert.ok(p.left + s.width <= VIEW.width - SHEET_MARGIN, 'right ' + where);
      else assert.equal(p.left, SHEET_MARGIN);
    }
  }
  assert.equal(sheetPlace(box(10, 10), { width: 400, height: 3000 }, VIEW).maxHeight, VIEW.height - 2 * SHEET_MARGIN, 'a tall dialog scrolls');
});

// ---------- sheetStep and sheetCount ----------
test('Previous / Next move one item and stop at the ends (no wrap)', () => {
  assert.equal(sheetStep(6, 2, 1), 3);
  assert.equal(sheetStep(6, 2, -1), 1);
  assert.equal(sheetStep(6, 5, 1), 5, 'stays on the last');
  assert.equal(sheetStep(6, 0, -1), 0, 'stays on the first');
  assert.equal(sheetStep(6, 0, 10), 5);
  assert.equal(sheetStep(6, 9, 0), 5, 'an index past the end is kept inside the list');
  assert.equal(sheetStep(6, -3, 0), 0);
  assert.equal(sheetStep(6, undefined, 0), 0);
  assert.equal(sheetStep(0, 0, 1), -1, 'no items: no index');
});

test('the place label reads "3 of 6", and the buttons are off at the ends', () => {
  assert.deepEqual(sheetCount(6, 2), { label: '3 of 6', hasPrev: true, hasNext: true });
  assert.deepEqual(sheetCount(6, 0), { label: '1 of 6', hasPrev: false, hasNext: true });
  assert.deepEqual(sheetCount(6, 5), { label: '6 of 6', hasPrev: true, hasNext: false });
  assert.deepEqual(sheetCount(1, 0), { label: '', hasPrev: false, hasNext: false }, 'one item: no label, no moves');
  assert.deepEqual(sheetCount(0, 0), { label: '', hasPrev: false, hasNext: false });
});

// ---------- keys ----------
const el = (tagName, extra = {}) => ({ tagName, getAttribute: (n) => (extra.attrs || {})[n] ?? null, closest: (s) => (extra.inside && s.includes(extra.inside) ? {} : null), ...extra });

test('Arrow Left / [ go back and Arrow Right / ] go on, from a button or the panel', () => {
  const button = el('BUTTON', { type: 'button' }), panel = el('DIV');
  assert.equal(sheetKey({ key: 'ArrowLeft', target: button }), -1);
  assert.equal(sheetKey({ key: '[', target: panel }), -1);
  assert.equal(sheetKey({ key: 'ArrowRight', target: panel }), 1);
  assert.equal(sheetKey({ key: ']', target: button }), 1);
  assert.equal(sheetKey({ key: 'ArrowDown', target: panel }), 0, 'up and down stay for scrolling');
  assert.equal(sheetKey({ key: 'a', target: panel }), 0);
  assert.equal(sheetKey(null), 0);
});

test('the keys are ignored inside text fields, selects, sliders, radios, editable parts and open menus', () => {
  for (const t of [el('INPUT', { type: 'text' }), el('INPUT', { type: 'search' }), el('INPUT', {}), el('INPUT', { type: 'number' }), el('INPUT', { type: 'range' }),
    el('INPUT', { type: 'radio' }), el('TEXTAREA'), el('SELECT'), el('VIDEO'), el('AUDIO'), el('DIV', { isContentEditable: true }), el('DIV', { attrs: { role: 'slider' } }),
    el('DIV', { attrs: { role: 'textbox' } }), el('BUTTON', { attrs: { role: 'menuitem' } }), el('BUTTON', { inside: 'role="menu"' }), el('BUTTON', { inside: 'role="tablist"' })]) {
    assert.equal(sheetOwnKeys(t), true, JSON.stringify(t));
    assert.equal(sheetKey({ key: 'ArrowRight', target: t }), 0, JSON.stringify(t));
    assert.equal(sheetKey({ key: '[', target: t }), 0, JSON.stringify(t));
  }
  for (const t of [el('BUTTON', { type: 'button' }), el('INPUT', { type: 'checkbox' }), el('INPUT', { type: 'button' }), el('A'), el('DIV'), null]) {
    assert.equal(sheetOwnKeys(t), false, JSON.stringify(t));
  }
});

test('the keys are ignored with Ctrl, Cmd or Alt, and while text is being composed; AltGr still types [ and ]', () => {
  const t = el('DIV');
  for (const mod of ['ctrlKey', 'metaKey', 'altKey', 'isComposing']) assert.equal(sheetKey({ key: 'ArrowRight', target: t, [mod]: true }), 0, mod);
  assert.equal(sheetKey({ key: 'ArrowRight', target: t, shiftKey: true }), 1, 'Shift is fine');
  assert.equal(sheetKey({ key: ']', target: t, ctrlKey: true, altKey: true }), 1, 'AltGr (Ctrl and Alt together) types ]');
  assert.equal(sheetKey({ key: '[', target: t, ctrlKey: true }), 0, 'Ctrl+[ alone is left to the browser');
  assert.equal(sheetKey({ key: 'ArrowRight', target: t, ctrlKey: true, altKey: true }), 0);
});

test('right to left: the arrows swap, [ and ] do not', () => {
  const t = el('DIV');
  assert.equal(sheetKey({ key: 'ArrowRight', target: t }, { rtl: true }), -1);
  assert.equal(sheetKey({ key: 'ArrowLeft', target: t }, { rtl: true }), 1);
  assert.equal(sheetKey({ key: ']', target: t }, { rtl: true }), 1);
});

// ---------- lockScroll ----------
const fakeDoc = (innerWidth = 1280, clientWidth = 1265) => ({
  defaultView: { innerWidth },
  documentElement: { clientWidth, style: { overflow: 'auto' } },
  body: { style: { overflow: '', paddingRight: '4px' } },
});

test('scroll lock on: the page cannot scroll and keeps its width; off: the styles are as they were', () => {
  const doc = fakeDoc();
  const unlock = lockScroll(doc);
  assert.equal(doc.documentElement.style.overflow, 'hidden');
  assert.equal(doc.body.style.overflow, 'hidden');
  assert.equal(doc.body.style.paddingRight, 'calc(4px + 15px)', 'the scrollbar space is kept');
  unlock();
  assert.deepEqual([doc.documentElement.style.overflow, doc.body.style.overflow, doc.body.style.paddingRight], ['auto', '', '4px']);
});

test('scroll locks nest: only the last unlock frees the page, and a second call of one unlock does nothing', () => {
  const doc = fakeDoc(390, 390);
  const a = lockScroll(doc), b = lockScroll(doc);
  assert.equal(doc.body.style.paddingRight, '4px', 'no scrollbar (a phone): no extra padding');
  a(); a();
  assert.equal(doc.documentElement.style.overflow, 'hidden', 'still locked by the second');
  b();
  assert.equal(doc.documentElement.style.overflow, 'auto');
  const c = lockScroll(doc);
  assert.equal(doc.documentElement.style.overflow, 'hidden', 'locks again after a full unlock');
  c();
});

// ---------- the module ----------
test('openSheet needs a page, and Node can load the file without one', () => {
  assert.throws(() => openSheet({ document: {} }), /page/);
  assert.throws(() => openSheet({}), /page/);
});

test('the Esc rank sits above a modal dialog (85), below the shared menu (88) and ask() (90); under a dialog it opened, below 85', async () => {
  const { MENU_ESC_RANK } = await import('./menu.js');
  assert.ok(SHEET_ESC_RANK > 85 && SHEET_ESC_RANK < MENU_ESC_RANK && MENU_ESC_RANK < 90);
  assert.ok(sheet.SHEET_ESC_RANK_UNDER < 85);
  assert.match(read('ui.js'), /escLayer\('ask', 90,/);
  assert.match(read('ui.js'), /o\.rank \|\| 85/);
});

test('the module gives the same functions to import, require() and globalThis.TabulaCore.sheet', () => {
  const viaRequire = require('./sheet.js');
  assert.deepEqual(Object.keys(globalThis.TabulaCore.sheet).sort(), Object.keys(sheet).sort());
  for (const k of Object.keys(sheet)) {
    assert.equal(globalThis.TabulaCore.sheet[k], sheet[k], k);
    assert.equal(viaRequire[k], sheet[k], k);
  }
});

test('sheet.css: tokens only, a bottom sheet of at most 85dvh with 44 px targets on phones, no slide when the user asks for less', () => {
  const css = read('sheet.css');
  assert.doesNotMatch(css.replace(/@media \(forced-colors[\s\S]*$/, ''), /#[0-9a-f]{3,8}\b|rgb\(/i, 'no raw colours');
  assert.match(css, /\.sheet-wrap\[data-layout="sheet"\] \.sheet \{[^}]*max-height: 85dvh/);
  assert.match(css, /\.sheet-wrap\[data-layout="sheet"\] \.sheet-handle \{ display: block;/);
  assert.match(css, /\.sheet-wrap\[data-layout="sheet"\] :is\(\.sheet-close, \.sheet-nav\) \{ min-width: 44px; min-height: 44px; \}/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\.sheet, \.sheet-wrap\[data-layout="sheet"\] \.sheet \{ animation: none; \}/);
  assert.match(css, /\.sheet-wrap \{[^}]*z-index: var\(--z-dialog\)/);
  assert.doesNotMatch(css, /animation[^;]*\bforwards\b|animation-fill-mode/, 'no transform kept at rest, so a menu inside stays fixed to the viewport');
  assert.doesNotMatch(css, /--accent\b|--ok\b|green/i, 'neutral chrome, no brand colour');
});

test('sheet.js builds its own parts with textContent only, so a title can never inject markup', () => {
  assert.doesNotMatch(read('sheet.js'), /innerHTML|insertAdjacentHTML|outerHTML/);
});
