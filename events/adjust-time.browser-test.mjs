// Why: a modal sheet that stops the clock or loses the primary breaks a live round.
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
const SEED_PAGE = '/__adjust-seed';
const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const DATA = await loadEventData(async (p) => JSON.parse(readFileSync(new URL(p, import.meta.url))));
// Measured on origin/main fd06b86 (2026-11-30) with the same seed: the controls in the timer box (the card and its
// buttons, not the sticky bar), and the speaker chips fully in view at 390 px.
const CARD_BEFORE = { room: 4, 'room-pcc': 4, 'room-imp': 5 };
const CHIPS_BEFORE = { room: 3, 'room-pcc': 3 };

async function fixture(t) {
  const temp = mkdtempSync(join(tmpdir(), 'events-adjust-'));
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
  await page.clock.install({ time: now });
  const seed = densitySeed(DATA, now);
  const storage = seed.storage;
  const screen = (name) => seed.screens.find((s) => s.name === name);
  return { page, errors, storage, screen };
}

async function openRoom(f, name, width) {
  const { page, storage, screen } = f;
  await page.setViewportSize({ width, height: 844 });
  await page.goto(HOST + SEED_PAGE);
  await page.evaluate((items) => { localStorage.clear(); for (const [k, v] of Object.entries(items)) localStorage.setItem(k, JSON.stringify(v)); }, storage);
  await page.goto('about:blank');
  await page.goto(HOST + '/' + screen(name).hash);
  await page.locator('html[data-ready="true"]').waitFor();
  await page.locator('#timer-card').waitFor();
}

// The visible controls in an element (buttons, fields, links), as a person can reach them.
const controls = (page, sel) => page.evaluate((s) => [...document.querySelectorAll(s)].flatMap((root) => [...root.querySelectorAll('button, input:not([type="hidden"]), select, textarea, a[href]')])
  .filter((el) => !el.closest('#timer-mini') && el.checkVisibility() && el.getBoundingClientRect().width > 1).length, sel);
const sheetPanel = '.sheet-wrap .sheet.adjust-sheet';

test('Adjust: a dialog on a wide screen and a bottom sheet on a phone; the clock runs; the footer Stop stops it; Esc goes back to Adjust; Space never moves on', { timeout: 120000 }, async (t) => {
  const f = await fixture(t);
  const { page } = f;
  for (const width of [1280, 390]) {
    await openRoom(f, 'room', width);
    // The card holds no fix, and at least 2 controls fewer than on main.
    assert.equal(await page.locator('#timer-box [data-tact="minus"], #timer-box [data-tact="plus"], #timer-box [data-tact="set"], #timer-box [data-tact="reset"]').count(), 0, `@${width}: no −10 s, +10 s, Set time or Reset on the card`);
    assert.ok(await controls(page, '#timer-box') <= CARD_BEFORE.room - 2, `@${width}: the card has at least 2 controls fewer`);
    const code = await page.locator('#stage-code').innerText();

    await page.locator('#timer-box .timer-go').click(); // Start
    await page.clock.runFor(2000);
    await page.locator('#timer-adjust').click();
    const sheet = page.locator(sheetPanel);
    await sheet.waitFor();
    assert.equal(await page.locator('.sheet-wrap').getAttribute('data-layout'), width >= 820 ? 'dialog' : 'sheet', `@${width}: the layout`);
    assert.equal(await sheet.getAttribute('role'), 'dialog');
    assert.equal(await sheet.locator('.sheet-title').innerText(), 'Adjust time for ' + code);
    assert.equal(await sheet.locator('.sheet-prev:visible, .sheet-next:visible').count(), 0, 'no Previous / Next');
    assert.ok(await controls(page, sheetPanel) <= 7, `@${width}: at most 7 controls in the sheet (${await controls(page, sheetPanel)})`);

    // The clock keeps running while the sheet is open: the big digits move on.
    const digits = sheet.locator('[data-adjust="digits"]');
    const before = await digits.innerText();
    await page.clock.runFor(3000);
    assert.notEqual(await digits.innerText(), before, `@${width}: the digits tick while the sheet is open`);
    // The footer holds the live primary: Stop stops the clock, and the label changes in place.
    const primary = sheet.locator('[data-adjust="primary"]');
    assert.equal(await primary.innerText(), 'Stop');
    await primary.click();
    assert.equal(await primary.innerText(), 'Next speaker', `@${width}: after the stop the footer says the next step`);
    const stopped = await digits.innerText();
    await page.clock.runFor(3000);
    assert.equal(await digits.innerText(), stopped, `@${width}: the clock is stopped`);

    // Esc closes the sheet and the focus goes back to Adjust.
    await page.keyboard.press('Escape');
    await sheet.waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.id), 'timer-adjust', `@${width}: focus is back on Adjust`);
    assert.match(await page.locator('#timer-word').innerText(), /^Done/);
    // Space after the stop does not move to the next speaker (on Adjust it opens the sheet again; Esc closes it).
    await page.keyboard.press('Space');
    assert.equal(await page.locator('#stage-code').innerText(), code, `@${width}: Space did not move on`);
    if (await sheet.count()) { await page.keyboard.press('Escape'); await sheet.waitFor({ state: 'detached' }); }
    // On the card, Space only resumes and stops: the focus sits on the startstop button, never on Next speaker.
    await page.locator('#timer-box [data-key="startstop"]').focus();
    await page.keyboard.press('Space');
    assert.equal(await page.locator('#stage-code').innerText(), code);
    assert.doesNotMatch(await page.locator('#timer-word').innerText(), /^Done/, 'Space resumed the clock');
    await page.keyboard.press('Space');
    assert.equal(await page.locator('#stage-code').innerText(), code, `@${width}: Space never moves the room on`);
    assert.match(await page.locator('#timer-word').innerText(), /^Done/, 'Space stopped the clock');
    assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.dataset.key), 'startstop', 'the focus stays on the startstop button');
  }
  assert.deepEqual(f.errors, []);
});

test('Adjust: the sheet has at most 7 controls for PCC and 9 for a prep event; the cards lose at least 2; the chips fit as before', { timeout: 120000 }, async (t) => {
  const f = await fixture(t);
  const { page } = f;
  for (const width of [1280, 390]) {
    for (const [name, max, radios] of [['room-pcc', 7, 0], ['room-imp', 9, 2]]) {
      await openRoom(f, name, width);
      assert.ok(await controls(page, '#timer-box') <= CARD_BEFORE[name] - 2, `${name} @${width}: the card has at least 2 controls fewer`);
      await page.locator('#timer-adjust').click();
      const sheet = page.locator(sheetPanel);
      await sheet.waitFor();
      assert.ok(await controls(page, sheetPanel) <= max, `${name} @${width}: at most ${max} controls (${await controls(page, sheetPanel)})`);
      assert.equal(await sheet.locator('input[type="radio"][name="adjust-target"]').count(), radios, `${name}: ${radios} radios`);
      await page.keyboard.press('Escape');
      await sheet.waitFor({ state: 'detached' });
    }
  }
  // The speaker chips fully in view at 390 px: the same as on main, or more.
  for (const name of ['room', 'room-pcc']) {
    await openRoom(f, name, 390);
    const n = await page.evaluate(() => {
      const strip = document.querySelector('.strip');
      const sr = strip.getBoundingClientRect();
      return [...strip.querySelectorAll('.strip-pill')].filter((c) => { const b = c.getBoundingClientRect(); return b.width > 0 && b.left >= sr.left - 0.5 && b.right <= sr.right + 0.5; }).length;
    });
    assert.ok(n >= CHIPS_BEFORE[name], `${name}: ${n} chips in view (main: ${CHIPS_BEFORE[name]})`);
  }
  assert.deepEqual(f.errors, []);
});
