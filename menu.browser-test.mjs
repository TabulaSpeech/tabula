// Why: the menu's promises (keys, focus return, outside click, one open, edge flip, Esc order, 44 px touch rows) only hold in a real browser; if one breaks, a keyboard or phone user loses the actions moved into a "⋯" menu.
// Browser test for core/menu.js createMenu() on a small demo page that only this test builds. No app screen uses the
// menu yet. Set MENU_SHOTS=<folder> to also save screenshots of the demo (390 and 1280 px, light and dark).
// Run with: node --test menu.browser-test.mjs   (needs Playwright, like the other *-test.mjs browser suites). It sits at
// the repo root, not in core/, so the app builds never ship it (they ship core/ but only listed root files).
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from './events/tools/serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = fileURLToPath(new URL('.', import.meta.url));

// The demo: one trigger with groups, a disabled item, a hint and a danger item; a second trigger; a trigger in the
// bottom-right corner; and a modal dialog (core/ui.js modalDialog) with a menu inside it, for the Esc order.
const DEMO = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Menu demo</title>
<link rel="stylesheet" href="/core/tokens.css"><link rel="stylesheet" href="/core/ui.css"><link rel="stylesheet" href="/core/menu.css">
<style>body { margin: 0; background: var(--canvas); color: var(--text); font-family: var(--font-sans); }
main { padding: var(--s4); display: flex; gap: var(--s2); align-items: center; flex-wrap: wrap; }
#corner { position: fixed; right: var(--s2); bottom: var(--s2); }</style></head><body>
<main id="page">
  <button type="button" class="b" id="before">Before</button>
  <button type="button" class="b" id="one" aria-label="Sheet options">⋯</button>
  <button type="button" class="b" id="after">After</button>
  <button type="button" class="b" id="two">More</button>
  <button type="button" class="b" id="open-dialog">Open dialog</button>
  <p id="plain">Plain text</p>
  <button type="button" class="b" id="plain-trigger">Hooks</button>
  <button type="button" class="b" id="empty">Empty</button>
  <button type="button" class="b" id="corner" aria-label="Corner options">⋯</button>
</main>
<div class="overlay" id="dlg" hidden><div class="overlay-card" id="dlg-card" role="dialog" aria-modal="true" aria-label="Demo dialog">
  <button type="button" class="b" id="in-dialog">Options</button> <button type="button" class="b" id="dlg-close">Close</button>
</div></div>
<script type="module">
import { createUI } from '/core/ui.js';
import { createMenu } from '/core/menu.js';
const ui = createUI({ behind: '#page' });
window.log = [];
const items = () => [
  { label: 'Delete sheet', value: 'delete', danger: true },
  { label: 'Rename', value: 'rename', group: 'edit' },
  { label: 'Copy', value: 'copy', group: 'edit' },
  { label: 'Move up', value: 'up', group: 'move', disabled: true, hint: 'Already first' },
  { label: 'Move down', value: 'down', group: 'move' },
];
const onSelect = (v) => window.log.push(v);
window.menus = {
  one: createMenu(document.getElementById('one'), { items, onSelect, escLayer: ui.escLayer }),
  two: createMenu(document.getElementById('two'), { items: [{ label: 'Print', value: 'print' }, { label: 'Share', run: () => window.log.push('share-run') }], escLayer: ui.escLayer }),
  corner: createMenu(document.getElementById('corner'), { items, onSelect, escLayer: ui.escLayer }),
  dialog: createMenu(document.getElementById('in-dialog'), { items, onSelect, escLayer: ui.escLayer }),
  plain: createMenu(document.getElementById('plain-trigger'), { items, onSelect, escLayer: ui.escLayer,
    onDisabled: (it) => window.log.push('disabled:' + it.value), onClose: () => window.log.push('closed') }),
  empty: createMenu(document.getElementById('empty'), { items: () => [], escLayer: ui.escLayer }),
};
const dlg = ui.modalDialog(document.getElementById('dlg'), document.getElementById('dlg-card'), {});
window.dlg = dlg;
document.getElementById('open-dialog').addEventListener('click', () => dlg.open());
document.getElementById('dlg-close').addEventListener('click', () => dlg.close());
window.ready = true;
</script></body></html>`;

let browser, server;
before(async () => {
  server = await serve(ROOT);
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); await server?.close(); });

async function demo(opts = {}) {
  const context = await browser.newContext({ viewport: { width: opts.width || 1280, height: opts.height || 800 }, colorScheme: opts.theme || 'light',
    hasTouch: (opts.width || 1280) < 820, reducedMotion: opts.reducedMotion || 'no-preference', serviceWorkers: 'block' });
  const page = await context.newPage();
  const errors = [], requests = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => { if (!r.url().startsWith(server.url)) requests.push(r.url()); });
  await page.route(server.url + '/__menu-demo.html', (r) => r.fulfill({ contentType: 'text/html', body: DEMO }));
  await page.goto(server.url + '/__menu-demo.html');
  await page.waitForFunction(() => window.ready === true);
  return { page, context, errors, requests };
}
const active = (page) => page.evaluate(() => document.activeElement.id || document.activeElement.textContent.trim());
const menuItems = (page) => page.locator('[role="menu"] [role="menuitem"]');
const openMenus = (page) => page.locator('[role="menu"]').count();

test('click opens the menu next to the trigger, with focus on the first item and danger last, set apart', async () => {
  const { page, context, errors, requests } = await demo();
  const one = page.locator('#one');
  assert.equal(await one.getAttribute('aria-haspopup'), 'menu');
  assert.equal(await one.getAttribute('aria-expanded'), 'false');
  await one.click();
  assert.equal(await one.getAttribute('aria-expanded'), 'true');
  const menu = page.locator('[role="menu"]');
  assert.equal(await menu.getAttribute('aria-label'), 'Sheet options');
  assert.equal(await one.getAttribute('aria-controls'), await menu.getAttribute('id'));
  assert.deepEqual(await menuItems(page).evaluateAll((n) => n.map((b) => b.querySelector('.menu-label').textContent)), ['Rename', 'Copy', 'Move up', 'Move down', 'Delete sheet']);
  assert.equal(await active(page), 'Rename');
  // Danger: the last item, after a separator, with its own class.
  const kids = await menu.evaluate((m) => [...m.children].map((c) => c.getAttribute('role') + (c.classList.contains('is-danger') ? ':danger' : '')));
  assert.deepEqual(kids, ['menuitem', 'menuitem', 'separator', 'menuitem', 'menuitem', 'separator', 'menuitem:danger']);
  // Next to the trigger: just below it, lined up with its left edge.
  const t = await one.boundingBox(), m = await menu.boundingBox();
  assert.ok(Math.abs(m.x - t.x) < 1 && m.y >= t.y + t.height && m.y - (t.y + t.height) < 8, JSON.stringify({ t, m }));
  // The disabled item says it is disabled and why.
  const up = menuItems(page).nth(2);
  assert.equal(await up.getAttribute('aria-disabled'), 'true');
  assert.equal(await page.locator('#' + (await up.getAttribute('aria-describedby'))).textContent(), 'Already first');
  assert.deepEqual(errors, []); assert.deepEqual(requests, [], 'no network calls');
  await context.close();
});

test('keyboard map: arrows skip disabled items and wrap, Home and End jump, Enter and Space choose and give focus back', async () => {
  const { page, context, errors } = await demo();
  await page.locator('#one').focus();
  await page.keyboard.press('ArrowDown');
  assert.equal(await active(page), 'Rename', 'Arrow Down on the trigger opens on the first item');
  await page.keyboard.press('ArrowDown'); assert.equal(await active(page), 'Copy');
  await page.keyboard.press('ArrowDown'); assert.equal(await active(page), 'Move down', 'the disabled "Move up" is skipped');
  await page.keyboard.press('ArrowDown'); assert.equal(await active(page), 'Delete sheet');
  await page.keyboard.press('ArrowDown'); assert.equal(await active(page), 'Rename', 'wraps to the first');
  await page.keyboard.press('ArrowUp'); assert.equal(await active(page), 'Delete sheet', 'wraps to the last');
  await page.keyboard.press('Home'); assert.equal(await active(page), 'Rename');
  await page.keyboard.press('End'); assert.equal(await active(page), 'Delete sheet');
  await page.keyboard.press('c'); assert.equal(await active(page), 'Copy', 'a letter jumps to the item');
  await page.keyboard.press('Enter');
  assert.equal(await openMenus(page), 0);
  assert.equal(await active(page), 'one', 'focus is back on the trigger');
  assert.deepEqual(await page.evaluate(() => window.log), ['copy']);
  // Arrow Up on the trigger opens on the last item; Space chooses.
  await page.keyboard.press('ArrowUp');
  assert.equal(await active(page), 'Delete sheet');
  await page.keyboard.press('ArrowUp'); await page.keyboard.press('Space');
  assert.equal(await openMenus(page), 0);
  assert.deepEqual(await page.evaluate(() => window.log), ['copy', 'down']);
  // Enter on the trigger opens the menu too; run() is called for an item that has one.
  await page.locator('#two').focus(); await page.keyboard.press('Enter');
  assert.equal(await active(page), 'Print');
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
  assert.deepEqual(await page.evaluate(() => window.log), ['copy', 'down', 'share-run']);
  assert.deepEqual(errors, []);
  await context.close();
});

test('Esc closes and gives focus back to the trigger; Tab closes and moves on from the trigger', async () => {
  const { page, context } = await demo();
  await page.locator('#one').click();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Escape');
  assert.equal(await openMenus(page), 0);
  assert.equal(await active(page), 'one');
  assert.equal(await page.locator('#one').getAttribute('aria-expanded'), 'false');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  assert.equal(await openMenus(page), 0);
  assert.equal(await active(page), 'after', 'Tab goes to the control after the trigger');
  await page.locator('#one').click();
  await page.keyboard.press('Shift+Tab');
  assert.equal(await openMenus(page), 0);
  assert.equal(await active(page), 'before', 'Shift+Tab goes to the control before the trigger');
  assert.deepEqual(await page.evaluate(() => window.log), [], 'closing never chooses');
  await context.close();
});

test('a click outside closes without choosing; a click on a disabled item keeps the menu open; a second click on the trigger closes', async () => {
  const { page, context } = await demo();
  await page.locator('#one').click();
  await page.locator('#plain').click();
  assert.equal(await openMenus(page), 0);
  await page.locator('#one').click();
  await menuItems(page).nth(2).click({ force: true }); // Playwright waits on aria-disabled; the click must still reach the menu
  assert.equal(await openMenus(page), 1, 'a disabled item does nothing');
  await page.locator('#one').click();
  assert.equal(await openMenus(page), 0, 'the trigger toggles');
  assert.deepEqual(await page.evaluate(() => window.log), []);
  await context.close();
});

test('only one menu is open at a time', async () => {
  const { page, context } = await demo();
  await page.locator('#one').click();
  await page.locator('#two').click();
  assert.equal(await openMenus(page), 1);
  assert.equal(await page.locator('#one').getAttribute('aria-expanded'), 'false');
  assert.equal(await page.locator('#two').getAttribute('aria-expanded'), 'true');
  assert.equal(await active(page), 'Print');
  await page.evaluate(() => window.menus.one.open());
  assert.equal(await openMenus(page), 1);
  assert.equal(await page.locator('#two').getAttribute('aria-expanded'), 'false');
  await context.close();
});

test('at the bottom-right edge the menu flips up and left and stays inside the viewport', async () => {
  for (const width of [390, 1280]) {
    const { page, context } = await demo({ width, height: 700 });
    await page.locator('#corner').click();
    const t = await page.locator('#corner').boundingBox(), m = await page.locator('[role="menu"]').boundingBox();
    assert.ok(m.y + m.height <= t.y, 'above the trigger ' + JSON.stringify({ width, t, m }));
    assert.ok(Math.abs(m.x + m.width - (t.x + t.width)) < 1, 'its right edge lines up with the trigger ' + JSON.stringify({ width, t, m }));
    assert.ok(m.x >= 8 && m.y >= 8 && m.x + m.width <= width - 8, 'inside the viewport');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no sideways scroll');
    await context.close();
  }
});

test('Esc goes through the one Esc stack: a menu inside a dialog closes first, then the dialog', async () => {
  const { page, context } = await demo();
  await page.locator('#open-dialog').click();
  await page.locator('#in-dialog').click();
  assert.equal(await openMenus(page), 1);
  // The menu shows above the dialog: the point under its first item is the item itself.
  assert.equal(await menuItems(page).first().evaluate((b) => { const r = b.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('.menu-item') === b; }), true);
  await page.keyboard.press('Escape');
  assert.equal(await openMenus(page), 0, 'the menu closed');
  assert.equal(await page.evaluate(() => window.dlg.isOpen()), true, 'the dialog is still open');
  assert.equal(await active(page), 'in-dialog');
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => window.dlg.isOpen()), false, 'the second Esc closes the dialog');
  await context.close();
});

test('touch: 44 px rows under 820 px and a tap chooses; desktop rows are 32 px; no motion when the user asks for less', async () => {
  const phone = await demo({ width: 390 });
  await phone.page.locator('#one').tap();
  for (const h of await menuItems(phone.page).evaluateAll((n) => n.map((b) => b.getBoundingClientRect().height))) assert.ok(h >= 44, 'row ' + h);
  await menuItems(phone.page).first().tap();
  assert.deepEqual(await phone.page.evaluate(() => window.log), ['rename']);
  await phone.context.close();
  const desk = await demo({ width: 1280 });
  await desk.page.locator('#one').click();
  assert.equal(Math.round(await menuItems(desk.page).first().evaluate((b) => b.getBoundingClientRect().height)), 32);
  assert.notEqual(await desk.page.locator('[role="menu"]').evaluate((m) => getComputedStyle(m).animationName), 'none');
  await desk.context.close();
  const calm = await demo({ reducedMotion: 'reduce' });
  await calm.page.locator('#one').click();
  assert.equal(await calm.page.locator('[role="menu"]').evaluate((m) => getComputedStyle(m).animationName), 'none');
  await calm.context.close();
});

test('screenshots of the demo when MENU_SHOTS is set (390 and 1280 px, light and dark)', { skip: !process.env.MENU_SHOTS && 'MENU_SHOTS is not set' }, async () => {
  mkdirSync(process.env.MENU_SHOTS, { recursive: true });
  for (const width of [390, 1280]) for (const theme of ['light', 'dark']) {
    const { page, context } = await demo({ width, height: 420, theme, reducedMotion: 'reduce' });
    await page.locator('#one').focus(); await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown');
    await page.screenshot({ path: join(process.env.MENU_SHOTS, 'core-menu-' + width + '-' + theme + '.jpg'), type: 'jpeg', quality: 80 });
    await context.close();
  }
});

test('inside a dialog a mouse click chooses an item, and Tab or Shift+Tab from the menu stays inside the dialog', async () => {
  const { page, context, errors } = await demo();
  await page.locator('#open-dialog').click();
  await page.locator('#in-dialog').click();
  await page.mouse.click(...await menuItems(page).nth(1).boundingBox().then((b) => [b.x + b.width / 2, b.y + b.height / 2]));
  assert.deepEqual(await page.evaluate(() => window.log), ['copy']);
  assert.equal(await active(page), 'in-dialog');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Shift+Tab');
  assert.equal(await openMenus(page), 0);
  assert.equal(await page.evaluate(() => Boolean(document.activeElement.closest('#dlg-card'))), true, 'Shift+Tab stays in the dialog');
  await page.locator('#in-dialog').focus(); await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  assert.equal(await active(page), 'dlg-close', 'Tab goes to the next control in the dialog');
  assert.deepEqual(errors, []);
  await context.close();
});

test('a press outside never moves focus back to the old trigger', async () => {
  const { page, context } = await demo();
  await page.locator('#two').click();
  await page.evaluate(() => { window.seen = []; document.addEventListener('focusin', (e) => window.seen.push(e.target.id || e.target.textContent.trim())); });
  await page.locator('#corner').click();
  assert.deepEqual(await page.evaluate(() => window.seen), ['corner', 'Rename']);
  await context.close();
});

test('open at a point (right-click or long press), onDisabled on a disabled item, onClose, and no box for an empty list', async () => {
  const { page, context } = await demo({ reducedMotion: 'reduce' }); // no open animation, so the box is measured at rest
  await page.evaluate(() => window.menus.plain.open('first', { x: 300, y: 200 }));
  const m = await page.locator('[role="menu"]').boundingBox();
  assert.ok(Math.abs(m.x - 300) < 1 && Math.abs(m.y - 204) < 1, JSON.stringify(m));
  await menuItems(page).nth(2).click({ force: true });
  assert.equal(await openMenus(page), 1, 'a disabled item keeps the menu open');
  await page.keyboard.press('Escape');
  assert.deepEqual(await page.evaluate(() => window.log), ['disabled:up', 'closed']);
  await page.locator('#empty').click();
  assert.equal(await openMenus(page), 0);
  assert.equal(await page.locator('#empty').getAttribute('aria-expanded'), 'false');
  await context.close();
});
