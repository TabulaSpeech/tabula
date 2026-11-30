// Why: the event picker shows one button per event and opens its confirm sheet on the shared core/sheet.js; this checks the real page by mouse and keyboard at phone and desktop widths.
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
const SEED_PAGE = '/__picker-seed';
const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const DATA = await loadEventData(async (p) => JSON.parse(readFileSync(new URL(p, import.meta.url))));
// The picker's own controls on a 390 px phone before this change (density.browser-test.mjs, origin/main 2026-11-30).
const PICKER_390_BEFORE = 47;

async function fixture(t) {
  const temp = mkdtempSync(join(tmpdir(), 'events-picker-'));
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
  const now = new Date().setHours(12, 0, 0, 0);
  await page.clock.setFixedTime(now);
  const seed = densitySeed(DATA, now);
  await page.goto(HOST + SEED_PAGE);
  await page.evaluate((items) => { localStorage.clear(); for (const [k, v] of Object.entries(items)) localStorage.setItem(k, JSON.stringify(v)); }, seed.storage);
  return { page, errors };
}

async function openPicker(page, width) {
  await page.setViewportSize({ width, height: 844 });
  await page.goto('about:blank');
  await page.goto(HOST + '/#/pick');
  await page.locator('html[data-ready="true"]').waitFor();
  await page.locator('.pk-pick').first().waitFor();
}

// Recent is checked for order (newest first) in picker-trim.test.mjs.
const ownControls = (page) => page.evaluate(() => [...document.querySelectorAll('#screen button, #screen a[href], #screen input:not([type="hidden"]), #screen summary')]
  .filter((el) => el.checkVisibility() && el.getBoundingClientRect().width > 1).length);

test('picker: one button per event, Recent at most 3 rows, details on a search hit', { timeout: 120000 }, async (t) => {
  const { page, errors } = await fixture(t);
  await openPicker(page, 390);
  const screen = page.locator('#screen');
  const count = await ownControls(page);
  assert.ok(count <= 30, `about 27 controls plus up to 3 Recent rows (now ${count}, was ${PICKER_390_BEFORE})`);
  assert.ok((await page.locator('#pk-h-recent + .pk-list > li').count()) <= 3);
  assert.equal(await screen.getByRole('link', { name: /^Guide/ }).count(), 0, 'no per-row Guide link');
  assert.equal(await screen.locator('.pk-line:visible').count(), 0, 'no description on first paint');
  // Every row is at least 44 px tall on a phone.
  const small = await page.locator('.pk-pick').evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().height < 44).length);
  assert.equal(small, 0);

  await page.fill('#pk-search', 'funny');
  await assert.doesNotReject(screen.getByRole('button', { name: /Humorous Interpretation HI 10:00 A student performs a funny cutting/ }).waitFor());
  await page.fill('#pk-search', 'LD');
  await assert.doesNotReject(page.locator('#pk-list').getByRole('link', { name: /^Judge this round in / }).first().waitFor({ timeout: 2000 }), 'the debate hand-off card shows');
  assert.deepEqual(errors, []);
});

test('picker: the confirm sheet opens, closes with Esc, returns focus, and saves for later', { timeout: 120000 }, async (t) => {
  const { page, errors } = await fixture(t);
  for (const width of [390, 1280]) {
    await openPicker(page, width);
    const row = page.locator('button.pk-pick[data-id="oo"]').first();
    await row.click();
    const dialog = page.getByRole('dialog', { name: 'Original Oratory' });
    await dialog.waitFor();
    assert.equal(await page.locator('.sheet-wrap').getAttribute('data-layout'), width < 820 ? 'sheet' : 'dialog');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'cf-room', 'focus starts in Room');
    assert.equal(await page.locator('main').evaluate((m) => m.inert), true, 'the page behind is inert');
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => document.activeElement.dataset.id), 'oo', 'focus goes back to the row');
    // Keyboard: Enter on the row opens it again.
    await page.keyboard.press('Enter');
    await dialog.waitFor();
    await page.keyboard.type('204');
    // An empty round keeps the sheet open, says why and puts focus on Round.
    await dialog.getByRole('textbox', { name: 'Round' }).fill('');
    await dialog.getByRole('button', { name: 'Save for later' }).click();
    await assert.doesNotReject(dialog.getByText('Type the round, for example Round 2.').waitFor());
    assert.equal(await page.evaluate(() => document.activeElement.id), 'cf-round');
    await dialog.getByRole('textbox', { name: 'Round' }).fill('Round 9');
    await dialog.getByRole('button', { name: 'Save for later' }).click();
    await dialog.waitFor({ state: 'detached' });
    await page.waitForFunction(() => location.hash === '#/' || location.hash === '');
    await assert.doesNotReject(page.getByText('Saved for later: Round 9.').first().waitFor());
  }
  // Paste the room makes the card and opens its setup.
  await openPicker(page, 390);
  await page.locator('button.pk-pick[data-id="hi"]').first().click();
  const dialog = page.getByRole('dialog', { name: 'Humorous Interpretation' });
  await dialog.getByRole('button', { name: 'Paste the room' }).click();
  await dialog.waitFor({ state: 'detached' });
  await page.waitForFunction(() => /^#\/start\/./.test(location.hash));
  await page.locator('#setup-paste').waitFor();
  assert.equal(await page.locator('main').evaluate((m) => m.inert), false, 'nothing left inert');
  assert.deepEqual(errors, []);
});
