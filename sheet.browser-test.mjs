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
  assert.deepEqual(await page.evaluate(() => window.log), ['closed:button:2'], 'onClose gets the reason and the index');
  // A click on the dim layer closes too.
  await page.locator('#row-0').click();
  await page.mouse.click(5, 795);
  assert.equal(await isOpen(page), false);
  assert.equal(await active(page), 'row-0');
  assert.equal(await page.evaluate(() => window.log.at(-1)), 'closed:backdrop:0');
  assert.deepEqual(errors, []); assert.deepEqual(requests, [], 'no network calls');
  await context.close();
});

test('Tab and Shift+Tab stay inside the sheet', async () => {
  const { page, context } = await demo();
  await page.locator('#row-2').click();
  const seen = [];
  for (let i = 0; i < 10; i++) { await page.keyboard.press('Tab'); seen.push(await active(page)); }
  assert.deepEqual(seen, ['sheet-close', 'note-2', 'more', 'ask-from-sheet', 'modal-from-sheet', 'sheet-nav sheet-prev', 'sheet-nav sheet-next', 'foot-edit', 'sheet-close', 'note-2'], 'wraps from the last control to Close');
  assert.equal(await page.evaluate(() => Boolean(document.activeElement.closest('.sheet'))), true);
  await page.locator('.sheet-close').focus();
  await page.keyboard.press('Shift+Tab');
  assert.equal(await active(page), 'foot-edit', 'Shift+Tab wraps from Close to the last control');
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
  assert.equal(await page.locator('.sheet-live').getAttribute('aria-live'), 'polite');
  assert.equal(await page.locator('.sheet-live').textContent(), 'Opening speech, 1 of 6', 'the new title and the place are read out');
  assert.deepEqual(await page.evaluate(() => window.log), ['at:3', 'at:4', 'at:5', 'at:4', 'at:3', 'at:2', 'at:1', 'at:0']);
  assert.equal(await page.locator('#head-slot').textContent(), '3 min', 'the header slot follows the item');
  // One item: no Previous, no Next, no label, no footer.
  await page.keyboard.press('Escape');
  await page.locator('#single').click();
  assert.equal(await page.locator('.sheet-foot').isHidden(), true);
  assert.equal(await page.locator('.sheet-head-slot').isHidden(), true);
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
  assert.equal(await active(page), 'ask-from-sheet', 'Tab goes on to the next control in the sheet');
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

test('an ask() opened from the sheet shows above it and closes first on Esc; a modal dialog opened from it too', async () => {
  const { page, context, errors } = await demo();
  await page.locator('#row-2').click();
  await page.locator('#ask-from-sheet').click();
  const onTop = (sel) => page.locator(sel).evaluate((b) => { const r = b.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === b; });
  await page.waitForSelector('#ask-btns button');
  assert.equal(await onTop('#ask-btns button >> nth=0'), true, 'the ask() buttons are on top of the sheet');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#ask').isHidden(), true, 'Esc closed the ask()');
  assert.equal(await isOpen(page), true, 'the sheet is still open');
  assert.equal(await active(page), 'ask-from-sheet');
  await page.locator('#modal-from-sheet').click();
  assert.equal(await onTop('#dlg2-close'), true, 'the modal dialog is on top of the sheet');
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => window.dlg2.isOpen()), false, 'Esc closed the modal dialog first');
  assert.equal(await isOpen(page), true);
  assert.equal(await active(page), 'modal-from-sheet');
  assert.equal(await page.locator('.sheet-wrap').getAttribute('data-under'), null, 'the sheet is back on top');
  await page.keyboard.press('Escape');
  assert.equal(await isOpen(page), false);
  assert.equal(await active(page), 'row-2');
  assert.deepEqual(await page.evaluate(() => window.log), ['ask:false', 'closed:esc:2']);
  assert.deepEqual(errors, []);
  await context.close();
});

test('a tap on the dim layer closes the sheet without tapping the row under it', async () => {
  const { page, context } = await demo({ width: 390, height: 800 });
  await page.locator('#row-0').tap();
  const r = await page.locator('#row-1').boundingBox();
  await page.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 2);
  assert.equal(await isOpen(page), false);
  await page.waitForTimeout(100);
  assert.equal(await isOpen(page), false, 'the row under the tap did not open a new sheet');
  assert.deepEqual(await page.evaluate(() => window.log), ['closed:backdrop:0']);
  await context.close();
});

test('refresh(), setItems(), a footer slot, and an opener given as a function', async () => {
  const { page, context } = await demo();
  await page.locator('#row-2').click();
  await page.locator('#foot-edit').click();
  assert.deepEqual(await page.evaluate(() => window.log), ['edit:2']);
  await page.evaluate(() => { window.ITEMS[2].name = 'Changed'; window.current.refresh(); });
  assert.equal(await title(page), 'Changed');
  assert.equal(await page.evaluate(() => Boolean(document.activeElement.closest('.sheet'))), true, 'focus stays in the sheet');
  await page.evaluate(() => window.current.setItems(window.ITEMS.slice(1)));
  assert.equal(await title(page), 'Changed', 'the same item stays');
  assert.equal(await pos(page), '2 of 5');
  await page.evaluate(() => window.current.setItems(window.ITEMS.slice(0, 2), 0));
  assert.equal(await pos(page), '1 of 2');
  assert.equal(await page.evaluate(() => window.current.item().name), 'Opening speech');
  await page.keyboard.press('Escape');
  // The list redraws while the sheet is open: an opener function finds the new row at close time.
  await page.evaluate(() => {
    const { openSheet } = window.TabulaCore.sheet;
    window.current = openSheet({ title: 'Redraw', items: [1, 2], opener: () => document.getElementById('row-3'), behind: '#page', document });
    const old = document.getElementById('row-3'); const fresh = old.cloneNode(true); old.replaceWith(fresh);
  });
  await page.keyboard.press('Escape');
  assert.equal(await isOpen(page), false);
  assert.equal(await active(page), 'row-3', 'focus went to the redrawn row');
  await context.close();
});

test('the default inert rule makes the page inert even when it holds a live region', async () => {
  const { page, context } = await demo();
  await page.locator('#far').click();
  assert.equal(await page.locator('#page').evaluate((n) => n.inert), true);
  assert.equal(await page.locator('#ask').evaluate((n) => n.inert), false, 'the ask() layer stays usable');
  await page.keyboard.press('Escape');
  await context.close();
});

test('closing the sheet closes a menu left open inside it, so the next Esc reaches the next layer', async () => {
  const { page, context } = await demo();
  await page.locator('#row-2').click();
  await page.locator('#more').focus(); await page.keyboard.press('ArrowDown');
  assert.equal(await page.locator('[role="menu"]').count(), 1);
  await page.evaluate(() => window.current.close());
  assert.equal(await page.locator('#more').count(), 0);
  await page.locator('#open-dialog').focus(); await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => window.dlg.isOpen()), false, 'one Esc closes the dialog');
  await context.close();
});

test('Tab skips controls with a negative tabindex and stops once on a radio group', async () => {
  const { page, context } = await demo();
  await page.evaluate(() => {
    const { openSheet } = window.TabulaCore.sheet;
    window.current = openSheet({ title: 'Stops', behind: '#page', render: (el) => {
      for (const n of ['a', 'b']) { const b = document.createElement('button'); b.id = 'roving-' + n; b.tabIndex = n === 'a' ? 0 : -1; b.textContent = n; el.append(b); }
      for (const n of ['1', '2', '3']) { const r = document.createElement('input'); r.type = 'radio'; r.name = 'pick'; r.id = 'radio-' + n; r.checked = n === '2'; el.append(r); }
    } });
  });
  const seen = [];
  for (let i = 0; i < 4; i++) { await page.keyboard.press('Tab'); seen.push(await active(page)); }
  assert.deepEqual(seen, ['sheet-close', 'roving-a', 'radio-2', 'sheet-close']);
  await context.close();
});

test('a render() that throws on Next leaves the sheet on its item, and a sheet whose render() throws opens nothing', async () => {
  const { page, context } = await demo();
  const r = await page.evaluate(() => {
    const { openSheet } = window.TabulaCore.sheet;
    document.getElementById('row-0').focus();
    const s = openSheet({ title: (x) => 'Item ' + x, items: [1, 2], behind: '#page', render: (el, x) => { if (x === 2) throw new Error('bad'); el.textContent = 'ok ' + x; } });
    let threw = false;
    try { s.step(1); } catch { threw = true; }
    const state = { threw, index: s.index(), title: document.querySelector('.sheet-title').textContent, pos: document.querySelector('.sheet-pos').textContent, body: document.querySelector('.sheet-body').textContent, next: document.querySelector('.sheet-next').disabled };
    let threw2 = false;
    try { openSheet({ title: 'Broken', behind: '#page', render: () => { throw new Error('bad'); } }); } catch { threw2 = true; }
    state.threw2 = threw2; state.stillOpen = s.isOpen(); state.wraps = document.querySelectorAll('.sheet-wrap').length;
    return state;
  });
  assert.deepEqual(r, { threw: true, index: 0, title: 'Item 1', pos: '1 of 2', body: 'ok 1', next: false, threw2: true, stillOpen: true, wraps: 1 });
  await context.close();
});

test('focus that leaves the sheet comes back; a re-render keeps focus in it; a sheet opened from a sheet returns to the first opener', async () => {
  const { page, context } = await demo();
  await page.locator('#row-2').click();
  await page.evaluate(() => { document.getElementById('page').inert = false; }); // so a script can move focus out
  await page.evaluate(() => document.getElementById('row-4').focus());
  assert.equal(await page.evaluate(() => Boolean(document.activeElement.closest('.sheet'))), true, 'focus came back into the sheet');
  await page.locator('#note-2').focus();
  await page.evaluate(() => window.current.refresh());
  assert.equal(await page.evaluate(() => document.activeElement.classList.contains('sheet')), true, 'the removed field gave focus to the panel');
  await page.locator('#foot-edit').focus();
  await page.evaluate(() => { const { openSheet } = window.TabulaCore.sheet; window.current = openSheet({ title: 'Second', behind: '#page' }); });
  assert.equal(await title(page), 'Second');
  assert.equal(await page.locator('.sheet-wrap').count(), 1, 'the first sheet closed');
  await page.keyboard.press('Escape');
  assert.equal(await active(page), 'row-2', 'focus went back to the first opener');
  await context.close();
});

