// Why: if the "⋯" click on a round with no card saves a card, or "Not today" drops focus, or the rows grow past their size, a judge gets a phantom ballot, a lost screen-reader place, or a list that no longer fits a phone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, extname } from 'node:path';
import { build } from '../build-events.mjs';
import { loadEventData } from './js/data.js';
import { createRoom } from './js/room.js';
import { densitySeed } from './density-seed.mjs';
import { ROOMS_KEY, CARDS_KEY } from './js/store.js';
import { KEEP_BANNER_KEY } from './js/install-sheet.js';
import { dayOf } from './js/rooms.js';

// Set MYDAY_SHOTS=<folder> to keep screenshots (390 and 1280, light and dark) for a review.
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const HOST = 'https://events.tabulaspeech.dev';
const SEED_PAGE = '/__myday-seed';
const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const DATA = await loadEventData(async (p) => JSON.parse(readFileSync(new URL(p, import.meta.url))));
const SHOTS = process.env.MYDAY_SHOTS || '';

// The density seed's busy day, plus (second: true) a round started today at another tournament with no card yet, and
// (copied: true) the seed's DI round at Review with its ranks copied (a "Ranks copied" row).
async function fixture(t, { second = false, copied = false } = {}) {
  const temp = mkdtempSync(join(tmpdir(), 'events-myday-'));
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
  const storage = Object.assign({}, seed.storage);
  if (second) {
    let n = 0;
    const lone = createRoom({ event: DATA.events.get('duo'), profile: DATA.profiles.get('nsda-district'), entries: [{ code: 'A1' }, { code: 'B2' }], tournament: 'Second Cup', round: 'Round 1', now: now - 30 * 60000, makeId: (p) => p + 'lone' + (++n) });
    storage[ROOMS_KEY] = [...storage[ROOMS_KEY], lone];
  }
  if (copied) storage[ROOMS_KEY] = storage[ROOMS_KEY].map((r) => (r.eventId === 'di' && r.state === 'ranking' ? Object.assign({}, r, { state: 'review', ranksCopiedAt: now - 60000 }) : r));
  await page.goto(HOST + SEED_PAGE);
  await page.evaluate((items) => { localStorage.clear(); for (const [k, v] of Object.entries(items)) localStorage.setItem(k, JSON.stringify(v)); }, storage);
  return { page, errors, now };
}

async function openMyDay(page, width, scheme = 'light') {
  await page.setViewportSize({ width, height: 844 });
  await page.emulateMedia({ colorScheme: scheme });
  await page.goto('about:blank');
  await page.goto(HOST + '/#/');
  await page.locator('html[data-ready="true"]').waitFor();
  await page.locator('#md-start').waitFor();
}

// full: false for a sheet or a menu (fixed to the viewport).
async function shot(page, name, full = true) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  if (!full) await page.waitForTimeout(400); // the sheet slides in and the menu fades in
  await page.screenshot({ path: join(SHOTS, name + '.png'), fullPage: full });
}

const cardCount = (page, key) => page.evaluate((k) => (JSON.parse(localStorage.getItem(k) || '[]') || []).length, key);

test('My day: "⋯" on a round with no card opens the shared menu and saves no card; Esc puts focus back', { timeout: 120000 }, async (t) => {
  const { page, errors } = await fixture(t, { second: true });
  await openMyDay(page, 390);
  const before = await cardCount(page, CARDS_KEY);
  // Two tournaments: two folds, open.
  assert.equal(await page.locator('details.md-fold[open]').count(), 2);
  const lone = page.locator('.md-row[data-item^="r:"]');
  assert.equal(await lone.count(), 1, 'the round with no card is a row');
  const more = lone.locator('[data-act="menu"]');
  // Scroll first: a page scroll closes an open core/menu.js menu, and the scroll event comes a frame after the scroll.
  await more.scrollIntoViewIfNeeded();
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await more.click();
  const menu = page.getByRole('menu');
  await menu.waitFor();
  assert.deepEqual(await menu.getByRole('menuitem').allTextContents(), ['Mark submitted', 'Change room', 'Cancel round'], 'a round with no card reads as judging');
  assert.equal(await more.getAttribute('aria-expanded'), 'true');
  assert.equal(await cardCount(page, CARDS_KEY), before, 'opening the menu saved no card');
  await shot(page, 'menu-390-light', false);
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => document.activeElement.dataset.act), 'menu', 'focus is back on "⋯"');
  assert.equal(await cardCount(page, CARDS_KEY), before);
  // A fold closes and opens; its summary is the one control.
  await page.locator('details.md-fold summary').nth(1).click();
  assert.equal(await page.locator('details.md-fold[open]').count(), 1);
  await shot(page, 'two-tournaments-390-light');
  if (SHOTS) for (const scheme of ['light', 'dark']) for (const w of [390, 1280]) { await openMyDay(page, w, scheme); await shot(page, `two-tournaments-${w}-${scheme}`); }
  assert.deepEqual(errors, []);
});

test('My day: the "Back up rounds" chip opens a sheet; "Not today" closes it for the day and puts focus on the title', { timeout: 120000 }, async (t) => {
  const { page, errors, now } = await fixture(t);
  await openMyDay(page, 390);
  const chip = page.locator('#md-backup-chip');
  assert.equal(await chip.textContent(), 'Back up rounds');
  await shot(page, 'busy-day-390-light');
  await chip.click();
  const sheet = page.getByRole('dialog', { name: 'Back up your rounds' });
  await sheet.waitFor();
  assert.equal(await sheet.getByRole('button', { name: 'Download a backup' }).isVisible(), true);
  assert.equal(await sheet.getByRole('button', { name: 'Not today' }).isVisible(), true);
  await shot(page, 'sheet-390-light', false);
  await sheet.getByRole('button', { name: 'Not today' }).click();
  await sheet.waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => document.activeElement.id), 'screen-title');
  assert.equal(await chip.count(), 0, 'the chip is gone for today');
  assert.equal(await page.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEEP_BANNER_KEY), dayOf(now));
  assert.deepEqual(errors, []);
});

test('My day rows at 390 px: one line at most 56 px, two lines at most 76 px; at 320 px line 1 never wraps and nothing scrolls sideways', { timeout: 120000 }, async (t) => {
  const { page, errors } = await fixture(t, { copied: true });
  const sizes = (p) => p.evaluate(() => [...document.querySelectorAll('.md-grp .md-row')].map((li) => {
    const one = li.querySelector('.md-row-1'), kids = [...one.children].map((k) => k.getBoundingClientRect());
    const top = Math.min(...kids.map((r) => r.top)), bottom = Math.max(...kids.map((r) => r.bottom));
    return { lines: li.querySelector('.md-row-2') ? 2 : 1, h: li.getBoundingClientRect().height, oneLine: bottom - top <= one.getBoundingClientRect().height + 0.5, label: li.getAttribute('aria-label') };
  }));
  await openMyDay(page, 390);
  const rows = await sizes(page);
  assert.ok(rows.some((r) => r.lines === 1) && rows.some((r) => r.lines === 2), 'both kinds of row: ' + JSON.stringify(rows));
  assert.ok(rows.some((r) => /Ranks copied/.test(r.label)), 'a "Ranks copied" row is measured');
  for (const r of rows) assert.ok(r.h <= (r.lines === 1 ? 56 : 76), r.label + ': ' + r.h + ' px');
  console.log('# row heights at 390 px: ' + rows.map((r) => r.label + ' = ' + r.h + ' px (' + r.lines + ' line' + (r.lines > 1 ? 's' : '') + ')').join('; '));
  await openMyDay(page, 320);
  for (const r of await sizes(page)) assert.ok(r.oneLine, r.label + ': line 1 fits on one line at 320 px');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, 'no sideways scroll at 320 px');
  await shot(page, 'ranks-in-row-320-light');
  if (SHOTS) {
    for (const scheme of ['light', 'dark']) for (const w of [390, 1280]) {
      await openMyDay(page, w, scheme); await shot(page, `busy-day-${w}-${scheme}`);
      await page.locator('#md-backup-chip').click(); await page.getByRole('dialog').waitFor(); await shot(page, `sheet-${w}-${scheme}`, false);
      await page.keyboard.press('Escape'); await page.getByRole('dialog').waitFor({ state: 'detached' });
      const more = page.locator('.md-row [data-act="menu"]').first();
      await more.scrollIntoViewIfNeeded(); await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      await more.click(); await page.getByRole('menu').waitFor(); await shot(page, `menu-${w}-${scheme}`, false); await page.keyboard.press('Escape');
    }
  }
  assert.deepEqual(errors, []);
});

const frames = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

test('My day: "Download a backup" saves a file, hides the chip for today and focuses the title; "How to keep it" comes back to the chip', { timeout: 120000 }, async (t) => {
  const { page, errors, now } = await fixture(t);
  await openMyDay(page, 1280);
  await page.locator('#md-backup-chip').click();
  const sheet = page.getByRole('dialog', { name: 'Back up your rounds' });
  await sheet.waitFor();
  // "How to keep it" shows only when this browser has an install hint.
  const how = sheet.getByRole('button', { name: 'How to keep it' });
  if (await how.count()) {
    await how.click();
    await sheet.waitFor({ state: 'detached' });
    const ins = page.locator('.ins-card');
    await ins.waitFor();
    await ins.getByRole('button', { name: 'Got it' }).click();
    await ins.waitFor({ state: 'hidden' });
    assert.equal(await page.evaluate(() => document.activeElement.id), 'md-backup-chip', 'focus is back on the chip');
    await page.locator('#md-backup-chip').click();
    await sheet.waitFor();
  }
  const [download] = await Promise.all([page.waitForEvent('download'), sheet.getByRole('button', { name: 'Download a backup' }).click()]);
  assert.ok(download.suggestedFilename(), 'a backup file');
  await sheet.waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => document.activeElement.id), 'screen-title');
  assert.equal(await page.locator('#md-backup-chip').count(), 0);
  assert.equal(await page.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEEP_BANNER_KEY), dayOf(now));
  assert.deepEqual(errors, []);
});

test('My day: "Cancel round" from a row\'s "⋯" cancels that round only, and focus stays on that round', { timeout: 120000 }, async (t) => {
  const { page, errors } = await fixture(t);
  await openMyDay(page, 390);
  const row = page.locator('.md-grp .md-row[data-item^="c:"]').last();
  const key = await row.getAttribute('data-item');
  const more = row.locator('[data-act="menu"]');
  await more.scrollIntoViewIfNeeded();
  await frames(page);
  await more.click();
  await page.getByRole('menuitem', { name: 'Cancel round' }).click();
  const id = key.slice(2);
  const states = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).map((c) => [c.id, c.status]), CARDS_KEY);
  assert.deepEqual(states.filter(([, st]) => st === 'cancelled').map(([cid]) => cid), [id], 'only that round is cancelled');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.item), key, 'focus stays on the round');
  assert.deepEqual(errors, []);
});

