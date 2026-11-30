// Why: the detail sheet's promises (focus in and back, Tab trap, Esc order, Previous / Next, keys left alone in fields, phone vs desktop layout, scroll lock, a menu above it) only hold in a real browser; if one breaks, a keyboard or phone user loses the detail a row hides.
// Browser test for core/sheet.js openSheet() on a small demo page (scripts/sheet-demo.mjs) that only this test and
// scripts/sheet-shots.mjs use. No app screen uses the sheet yet. Screenshots: node scripts/sheet-shots.mjs <folder>.
// Run with: node --test sheet.browser-test.mjs   (needs Playwright, like the other *-test.mjs browser suites). It sits at
// the repo root, not in core/, so the app builds never ship it (they ship core/ but only listed root files).
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { serve } from './events/tools/serve.mjs';
import { SHEET_DEMO as DEMO } from './scripts/sheet-demo.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = fileURLToPath(new URL('.', import.meta.url));

let browser, server;
before(async () => {
  server = await serve(ROOT);
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); await server?.close(); });

async function demo(opts = {}) {
  const width = opts.width || 1280;
  const context = await browser.newContext({ viewport: { width, height: opts.height || 800 }, colorScheme: opts.theme || 'light',
    hasTouch: width < 820, reducedMotion: opts.reducedMotion || 'reduce', serviceWorkers: 'block' });
  const page = await context.newPage();
  const errors = [], requests = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => { if (!r.url().startsWith(server.url)) requests.push(r.url()); });
  await page.route(server.url + '/__sheet-demo.html', (r) => r.fulfill({ contentType: 'text/html', body: DEMO }));
  await page.goto(server.url + '/__sheet-demo.html');
  await page.waitForFunction(() => window.ready === true);
  return { page, context, errors, requests };
}
const active = (page) => page.evaluate(() => document.activeElement.id || document.activeElement.className || document.activeElement.tagName);
const dialog = (page) => page.locator('[role="dialog"].sheet');
const isOpen = (page) => page.locator('.sheet-wrap').count().then((n) => n > 0);
const title = (page) => page.locator('.sheet-title').textContent();
const pos = (page) => page.locator('.sheet-pos').textContent();

test('open and close: a modal dialog with a title, focus moves in and goes back to the opener', async () => {
  const { page, context, errors, requests } = await demo();
  await page.locator('#row-2').click();
  const d = dialog(page);
  assert.equal(await d.getAttribute('aria-modal'), 'true');
  assert.equal(await title(page), 'Cross-examination');
  assert.equal(await d.getAttribute('aria-labelledby'), await page.locator('.sheet-title').getAttribute('id'));
  assert.equal(await page.evaluate(() => document.activeElement.classList.contains('sheet')), true, 'focus is on the panel');
  assert.equal(await page.locator('#page').evaluate((n) => n.inert), true, 'the page behind is inert');
  await page.locator('.sheet-close').click();
  assert.equal(await isOpen(page), false);
  assert.equal(await active(page), 'row-2', 'focus is back on the row');
  assert.equal(await page.locator('#page').evaluate((n) => n.inert), false);
  assert.deepEqual(await page.evaluate(() => window.log), ['closed']);
  // A click on the dim layer closes too.
  await page.locator('#row-0').click();
  await page.mouse.click(5, 795);
  assert.equal(await isOpen(page), false);
  assert.equal(await active(page), 'row-0');
  assert.deepEqual(errors, []); assert.deepEqual(requests, [], 'no network calls');
  await context.close();
});

test('Tab and Shift+Tab stay inside the sheet', async () => {
  const { page, context } = await demo();
  await page.locator('#row-2').click();
  const seen = [];
  for (let i = 0; i < 8; i++) { await page.keyboard.press('Tab'); seen.push(await active(page)); }
  assert.deepEqual(seen.slice(0, 6), ['sheet-close', 'note-2', 'more', 'sheet-nav sheet-prev', 'sheet-nav sheet-next', 'sheet-close'], 'wraps from Next to Close');
  assert.equal(await page.evaluate(() => Boolean(document.activeElement.closest('.sheet'))), true);
  await page.locator('.sheet-close').focus();
  await page.keyboard.press('Shift+Tab');
  assert.equal(await active(page), 'sheet-nav sheet-next', 'Shift+Tab wraps from Close to Next');
  await context.close();
});

test('Esc goes through the one Esc stack and gives focus back to the opener', async () => {
  const { page, context } = await demo();
  await page.locator('#row-1').click();
  await page.keyboard.press('Escape');
  assert.equal(await isOpen(page), false);
  assert.equal(await active(page), 'row-1');
  // A sheet opened from a modal dialog closes first; the second Esc closes the dialog.
  await page.locator('#open-dialog').click();
  await page.locator('#dlg-sheet').click();
  assert.equal(await isOpen(page), true);
  await page.keyboard.press('Escape');
  assert.equal(await isOpen(page), false);
  assert.equal(await page.evaluate(() => window.dlg.isOpen()), true, 'the dialog is still open');
  assert.equal(await active(page), 'dlg-sheet');
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => window.dlg.isOpen()), false);
  await context.close();
});

test('Previous / Next move through the items, re-render, show "3 of 6" and stop at the ends', async () => {
  const { page, context } = await demo();
  await page.locator('#row-2').click();
  assert.equal(await pos(page), '3 of 6');
  await page.locator('.sheet-next').click();
  assert.equal(await title(page), 'Rebuttal');
  assert.equal(await pos(page), '4 of 6');
  assert.equal(await page.locator('#note-3').count(), 1, 'the body is rendered for the new item');
  assert.equal(await page.locator('#note-2').count(), 0, 'and only for it');
  await page.locator('.sheet-next').click(); await page.locator('.sheet-next').click();
  assert.equal(await pos(page), '6 of 6');
  assert.equal(await page.locator('.sheet-next').isDisabled(), true);
  assert.equal(await active(page), 'sheet-nav sheet-prev', 'focus on Next moves to Previous when Next goes off');
  for (let i = 0; i < 6; i++) await page.locator('.sheet-prev').click({ force: true });
  assert.equal(await pos(page), '1 of 6');
  assert.equal(await page.locator('.sheet-prev').isDisabled(), true);
  assert.equal(await page.locator('.sheet-pos').getAttribute('aria-live'), 'polite', 'the place is read out');
  assert.deepEqual(await page.evaluate(() => window.log), ['at:3', 'at:4', 'at:5', 'at:4', 'at:3', 'at:2', 'at:1', 'at:0']);
  // One item: no Previous, no Next, no label.
  await page.keyboard.press('Escape');
  await page.locator('#single').click();
  assert.equal(await page.locator('.sheet-foot').isHidden(), true);
  await context.close();
});

test('Arrow Left / Right and [ ] move from the panel or a button, but not while focus is in a text field or a menu', async () => {
  const { page, context } = await demo();
  await page.locator('#row-2').click();
  await page.keyboard.press('ArrowRight'); assert.equal(await pos(page), '4 of 6');
  await page.keyboard.press('['); assert.equal(await pos(page), '3 of 6');
  await page.keyboard.press(']'); assert.equal(await pos(page), '4 of 6');
  await page.keyboard.press('ArrowLeft'); assert.equal(await pos(page), '3 of 6');
  await page.locator('#note-2').focus();
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('['); await page.keyboard.type(']');
  assert.equal(await pos(page), '3 of 6', 'the text field keeps its keys');
  assert.equal(await page.locator('#note-2').inputValue(), '[]');
  await page.locator('#more').focus(); await page.keyboard.press('ArrowRight');
  assert.equal(await pos(page), '4 of 6', 'a plain button lets the keys through');
  await page.locator('#more').click();
  await page.keyboard.press('ArrowRight'); await page.keyboard.press(']');
  assert.equal(await pos(page), '4 of 6', 'an open menu keeps its keys');
  await context.close();
});

test('phone vs desktop: a bottom sheet under 820 px, a dialog next to the opener from 820 px, switching on resize', async () => {
  const { page, context } = await demo({ width: 390, height: 800 });
  await page.locator('#row-0').tap();
  assert.equal(await page.locator('.sheet-wrap').getAttribute('data-layout'), 'sheet');
  const b = await dialog(page).boundingBox();
  assert.ok(Math.abs(b.x) < 1 && Math.abs(b.width - 390) < 1 && Math.abs(b.y + b.height - 800) < 1, 'full width, at the bottom ' + JSON.stringify(b));
  assert.ok(b.height <= 800 * 0.85 + 1, 'at most 85dvh');
  assert.equal(await page.locator('.sheet-handle').isVisible(), true, 'the drag handle shows');
  assert.equal(await page.locator('.sheet-handle').getAttribute('aria-hidden'), 'true', 'the handle is decorative');
  for (const sel of ['.sheet-close', '.sheet-prev', '.sheet-next']) {
    const r = await page.locator(sel).boundingBox();
    assert.ok(r.width >= 44 && r.height >= 44, sel + ' is a 44 px target ' + JSON.stringify(r));
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForFunction(() => document.querySelector('.sheet-wrap').dataset.layout === 'dialog');
  const row = await page.locator('#row-0').boundingBox(), d = await dialog(page).boundingBox();
  assert.equal(await page.locator('.sheet-handle').isVisible(), false, 'no handle on desktop');
  assert.ok(d.x >= row.x + row.width && d.x - (row.x + row.width) <= 9 && Math.abs(d.y - row.y) < 1, 'right of the row, top lined up ' + JSON.stringify({ row, d }));
  await context.close();
  // Near the right edge the dialog opens on the left, and stays in the viewport.
  const far = await demo({ width: 1280, height: 800 });
  await far.page.locator('#far').click();
  const f = await far.page.locator('#far').boundingBox(), g = await dialog(far.page).boundingBox();
  assert.ok(g.x + g.width <= f.x && g.x >= 12, 'left of the opener ' + JSON.stringify({ f, g }));
  await far.context.close();
});

test('scroll lock: the page cannot scroll while the sheet is open, and scrolls again after', async () => {
  const { page, context } = await demo();
  const before = await page.evaluate(() => [getComputedStyle(document.documentElement).overflow, document.documentElement.style.overflow]);
  await page.locator('#row-0').click();
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).overflow), 'hidden');
  await page.mouse.move(640, 700); await page.mouse.wheel(0, 600);
  assert.equal(await page.evaluate(() => scrollY), 0, 'the page did not scroll');
  await page.keyboard.press('Escape');
  assert.deepEqual(await page.evaluate(() => [getComputedStyle(document.documentElement).overflow, document.documentElement.style.overflow]), before);
  await page.mouse.wheel(0, 600);
  await page.waitForFunction(() => scrollY > 0);
  await context.close();
});

test('a menu opened inside the sheet shows above it, Esc closes the menu first, and Tab from the menu stays in the sheet', async () => {
  const { page, context, errors } = await demo();
  await page.locator('#row-2').click();
  await page.locator('#more').click();
  const items = page.locator('[role="menu"] [role="menuitem"]');
  assert.equal(await page.locator('[role="menu"]').evaluate((m) => Boolean(m.closest('.sheet'))), true, 'the menu lives in the sheet');
  assert.equal(await items.first().evaluate((b) => { const r = b.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('.menu-item') === b; }), true, 'the menu is on top');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('[role="menu"]').count(), 0, 'the menu closed');
  assert.equal(await isOpen(page), true, 'the sheet is still open');
  assert.equal(await active(page), 'more');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  assert.equal(await page.locator('[role="menu"]').count(), 0);
  assert.equal(await active(page), 'sheet-nav sheet-prev', 'Tab goes on to the next control in the sheet');
  await page.locator('#more').click();
  await items.nth(1).click();
  assert.deepEqual(await page.evaluate(() => window.log), ['rename']);
  assert.equal(await active(page), 'more');
  await page.keyboard.press('Escape');
  assert.equal(await isOpen(page), false);
  assert.equal(await active(page), 'row-2');
  assert.deepEqual(errors, []);
  await context.close();
});

test('the default inert rule leaves live regions alone; motion: a slide unless the user asks for less', async () => {
  const { page, context } = await demo({ reducedMotion: 'no-preference' });
  await page.locator('#far').click();
  assert.equal(await page.locator('#page').evaluate((n) => n.inert), true);
  assert.equal(await page.locator('#sr-status').evaluate((n) => n.inert), false, 'the screen-reader status stays live');
  assert.equal(await page.locator('#dlg').evaluate((n) => n.inert), false, 'another dialog stays usable');
  assert.notEqual(await dialog(page).evaluate((m) => getComputedStyle(m).animationName), 'none');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#page').evaluate((n) => n.inert), false);
  await context.close();
  for (const width of [390, 1280]) {
    const calm = await demo({ width, reducedMotion: 'reduce' });
    await calm.page.locator('#row-0').click();
    assert.equal(await dialog(calm.page).evaluate((m) => getComputedStyle(m).animationName), 'none', 'no slide at ' + width);
    await calm.context.close();
  }
});
