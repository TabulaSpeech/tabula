// Why: the speech sheet must keep the clock, the points and the menu reachable at phone and desktop width.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, extname } from 'node:path';
import { build } from '../build-events.mjs';
import { loadEventData } from './js/data.js';
import { densitySeed } from './density-seed.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const HOST = 'https://events.tabulaspeech.dev';
const SEED_PAGE = '/__congress-tidy-seed';
const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const DATA = await loadEventData(async (p) => JSON.parse(readFileSync(new URL(p, import.meta.url))));

async function fixture(t) {
  const temp = mkdtempSync(join(tmpdir(), 'events-congress-tidy-'));
  const out = build(join(temp, 'build'));
  const browser = await chromium.launch();
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const errors = [];
  context.on('page', (page) => { page.on('pageerror', (e) => errors.push(e.message)); });
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== HOST) return route.fulfill({ contentType: 'text/html', body: '<h1>Elsewhere</h1>' });
    if (url.pathname === SEED_PAGE) return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>seed</title>' });
    const file = join(out, url.pathname === '/' ? 'index.html' : url.pathname);
    if (!existsSync(file)) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ contentType: MIME[extname(file)] || 'application/octet-stream', body: readFileSync(file) });
  });
  t.after(async () => { await browser.close(); rmSync(temp, { recursive: true, force: true }); });
  const page = await context.newPage();
  const seed = densitySeed(DATA, new Date().setHours(12, 0, 0, 0));
  const reseed = async () => {
    await page.goto(HOST + SEED_PAGE);
    await page.evaluate((items) => { localStorage.clear(); for (const [k, v] of Object.entries(items)) localStorage.setItem(k, JSON.stringify(v)); }, seed.storage);
  };
  return { page, errors, seed, reseed };
}

async function open(page, hash, ready, width) {
  await page.setViewportSize({ width, height: 844 });
  await page.goto('about:blank');
  await page.goto(HOST + '/' + hash);
  await page.locator('html[data-ready="true"]').waitFor();
  await page.locator(ready).first().waitFor();
}

// The visible controls inside a part of the page.
const controls = (page, root) => page.evaluate((r) => [...document.querySelectorAll(['button', 'a[href]', 'input', 'textarea', 'select', 'summary'].map((x) => r + ' ' + x).join(', '))]
  .filter((el) => el.checkVisibility() && el.getBoundingClientRect().width > 1).length, root);

test('Congress: the setup fold, the speech sheet with one menu, the sticky bar, at 390 and 1280 px', { timeout: 180000 }, async (t) => {
  const { page, errors, seed, reseed } = await fixture(t);
  const log = seed.screens.find((s) => s.name === 'congress');
  for (const width of [390, 1280]) {
    await reseed();
    // Setup: the rules sit in one closed fold.
    await open(page, '#/chamber/new', '#cg-setup', width);
    assert.equal(await controls(page, '#screen'), 9, `@${width}: setup has the back link and 8 form controls`);
    assert.equal(await page.locator('#cg-rules').evaluate((d) => d.open), false, 'the fold starts closed');
    assert.equal(await page.locator('#cg-rules-value').textContent(), 'NSDA district · 1 to 8 · PO 4 to 8 · check 3 rules');
    await page.locator('#cg-rules summary').click();
    await page.locator('#cg-profile').selectOption('ncfl');
    assert.equal(await page.locator('#cg-rules-value').textContent(), 'NCFL Grand Nationals · Ranks only · check 3 rules', 'the summary follows the rules');

    // The Log: a pick opens the sheet on the live speech; the mount opens none.
    await open(page, log.hash, log.ready, width);
    assert.equal(await page.getByRole('dialog').count(), 0, 'the mount opens no sheet');
    await page.locator('[data-cact="next"]').click();
    await page.locator('.cg-pick').first().click();
    const sheet = page.getByRole('dialog');
    await sheet.waitFor();
    assert.equal(await page.locator('.sheet[role="dialog"]').count(), 1);
    assert.equal(await sheet.locator('.sheet-pos').textContent(), '4 of 4', 'the footer says where this speech is');
    assert.match(await sheet.locator('.sheet-title').textContent(), /^\d{4} · speech \d$/);
    assert.equal(await sheet.locator('.timer-go').textContent(), 'Start questions');
    // The body: the main button, Adjust, 8 cells, Comment, ⋯ and Done (13 against the budget) plus the 3 chips.
    assert.equal(await controls(page, '.sheet-body'), 16, `@${width}: the sheet body's controls`);
    assert.equal(await controls(page, '.sheet'), 19, `@${width}: plus Close, Previous and Next`);

    // Adjust swaps the body in the same sheet: +10 s adds time used, Back comes back, the main button stays.
    await sheet.locator('.cg-adjust').click();
    await sheet.locator('[data-adjust="plus"]').waitFor();
    assert.equal(await page.locator('.sheet[role="dialog"]').count(), 1, 'Adjust keeps one dialog');
    assert.equal(await sheet.locator('.timer-go').textContent(), 'Start questions');
    const before = await sheet.locator('[data-adjust="digits"]').textContent();
    await sheet.locator('[data-adjust="plus"]').click();
    const after = await sheet.locator('[data-adjust="digits"]').textContent();
    const sec = (x) => { const [m, s] = x.split(':').map(Number); return m * 60 + s; };
    assert.ok(sec(after) - sec(before) >= 10 && sec(after) - sec(before) <= 11, `+10 s: ${before} -> ${after}`);
    await sheet.locator('[data-cact="adjust-back"]').click();
    await sheet.locator('.cg-adjust').waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.dataset.key), 'adjust', 'Back puts the focus on Adjust');
    assert.equal(await controls(page, '.sheet-body'), 16);
    assert.equal(await sheet.locator('.cg-chip').count(), 3);

    // The cells: two rows on a phone, one on a desktop dialog; each at least 44 px.
    const boxes = await sheet.locator('.cg-pt').evaluateAll((list) => list.map((b) => { const r = b.getBoundingClientRect(); return { top: Math.round(r.top), w: r.width, h: r.height }; }));
    assert.equal(boxes.length, 8);
    assert.equal(new Set(boxes.map((b) => b.top)).size, width === 390 ? 2 : 1, `@${width}: rows of cells`);
    for (const b of boxes) assert.ok(b.w >= 44 && b.h >= 44, `@${width}: a cell is ${b.w}x${b.h}`);
    if (width === 390) {
      // A turn or resize measures the cells again: one row in the wide dialog, two again on the phone.
      const rows = () => page.evaluate(() => new Set([...document.querySelectorAll('.sheet .cg-pt')].map((x) => Math.round(x.getBoundingClientRect().top))).size);
      await page.setViewportSize({ width: 1280, height: 844 });
      await page.waitForFunction(() => getComputedStyle(document.querySelector('.cg-pt-grid')).getPropertyValue('--cols').trim() === '8');
      assert.equal(await rows(), 1, 'resized wide: one row');
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForFunction(() => getComputedStyle(document.querySelector('.cg-pt-grid')).getPropertyValue('--cols').trim() === '4');
      assert.equal(await rows(), 2, 'back on the phone: two rows');
    }
    // A cell sets the points (solid) and tapping it again clears them; the focus stays on the cell.
    await sheet.locator('.cg-pt', { hasText: '6' }).click();
    assert.equal(await sheet.locator('.cg-pt.on').textContent(), '6');
    assert.equal(await page.evaluate(() => document.activeElement.dataset.key), 'pt-6');
    await sheet.locator('.cg-pt.on').click();
    assert.equal(await sheet.locator('.cg-pt.on').count(), 0);

    // A chip opens its menu inside the sheet; a choice saves and the chip says so.
    await sheet.locator('[data-key="chip-side"]').click();
    await sheet.getByRole('menuitem', { name: 'Neutral' }).click();
    assert.equal(await sheet.locator('[data-key="chip-side"]').getAttribute('aria-label'), 'Side: Neutral');

    // The ⋯ menu: End speech first while the speech runs, Remove last.
    // Scroll the button into view first: a scroll closes an open menu (core/menu.js), and the scroll a click makes
    // arrives after the menu has opened.
    await sheet.locator('.cg-more').evaluate((b) => b.scrollIntoView({ block: 'nearest' }));
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await sheet.locator('.cg-more').click();
    await page.getByRole('menuitem').last().waitFor();
    const items = await page.getByRole('menuitem').allTextContents();
    assert.match(items[0], /^End speech/);
    assert.match(items[items.length - 1], /^Remove this speech…/);
    await page.keyboard.press('Escape');
    await page.getByRole('menu').waitFor({ state: 'detached' });
    assert.equal(await page.locator('.sheet[role="dialog"]').count(), 1, 'Esc closed the menu, not the sheet');

    // Done while live: the Open button holds the spot; on a phone, scrolled, the sticky bar shows.
    await sheet.locator('[data-cact="close"]').click();
    assert.equal(await page.locator('.sheet[role="dialog"]').count(), 0);
    const openBtn = page.locator('[data-cact="open"]');
    assert.match(await openBtn.textContent(), /^Open \d{4} · \d:\d\d$/);
    if (width === 390) {
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await page.locator('#timer-mini.is-on').waitFor({ state: 'visible' });
      assert.equal(await page.locator('#timer-mini .b').textContent(), 'Start questions');
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.locator('#timer-mini.is-on').waitFor({ state: 'detached' }).catch(() => {});
      assert.equal(await page.locator('#timer-mini').isVisible(), false, 'back at the top the bar hides');
    } else {
      assert.equal(await page.locator('#timer-mini').isVisible(), false, 'no sticky bar on a wide screen');
    }

    // Reopen: Q starts questions, E ends the speech and the comment box gets the focus.
    await openBtn.click();
    await sheet.waitFor();
    await page.keyboard.press('q');
    assert.equal(await sheet.locator('.timer-go').textContent(), 'End speech', 'Q started questions');
    await page.keyboard.press('e');
    await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'cg-comment');
    assert.equal(await sheet.locator('.timer-go').count(), 0, 'E ended the speech');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.sheet[role="dialog"]').count(), 0);
    assert.equal(await page.locator('#timer-mini').count(), 0, 'no live speech: no bar');
    assert.equal(await page.locator('[data-cact="next"]').count(), 1);
  }
  assert.deepEqual(errors, []);
});
