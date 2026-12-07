// Why: if the "?" menu or the shortcut sheet breaks, keyboard and screen-reader judges cannot find help.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, extname } from 'node:path';
import { build } from '../build-events.mjs';
import { loadEventData } from './js/data.js';
import { densitySeed } from './density-seed.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const HOST = 'https://events.tabulaspeech.dev';
const SEED_PAGE = '/__help-menu-seed';
const ROOMS_KEY = 'tabulaEvents.rooms.v1';
const SETTINGS_KEY = 'tabulaEvents.settings.v1';
const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const DATA = await loadEventData(async (p) => JSON.parse(readFileSync(new URL(p, import.meta.url))));

// One built page, served from memory, with the density seed (a room, a Rate round, My day). No request leaves.
async function fixture(t) {
  const temp = mkdtempSync(join(tmpdir(), 'events-help-menu-'));
  const out = build(join(temp, 'build'));
  const browser = await chromium.launch();
  const context = await browser.newContext({ serviceWorkers: 'block' });
  // CHANGED 2026-12-01 because the key hints ("Ctrl+K" vs "⌘K") and Ctrl+Enter follow the device: the page now always
  // reports a Linux platform, so this test gives the same result on a Mac as in CI. Old line: none (no pin).
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'platform', { get: () => 'Linux x86_64' });
    if ('userAgentData' in navigator) Object.defineProperty(navigator, 'userAgentData', { get: () => undefined });
  });
  const errors = [], outside = [];
  context.on('page', (page) => page.on('pageerror', (e) => errors.push(e.message)));
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== HOST) { outside.push(url.href); return route.fulfill({ contentType: 'text/html', body: '<h1>Elsewhere</h1>' }); }
    if (url.pathname === SEED_PAGE) return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>seed</title>' });
    const file = join(out, url.pathname === '/' ? 'index.html' : url.pathname);
    if (!existsSync(file)) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ contentType: MIME[extname(file)] || 'application/octet-stream', body: readFileSync(file) });
  });
  t.after(async () => { await browser.close(); rmSync(temp, { recursive: true, force: true }); });
  const page = await context.newPage();
  const now = new Date().setHours(12, 0, 0, 0);
  const seed = densitySeed(DATA, now);
  await page.goto(HOST + SEED_PAGE);
  await page.evaluate((items) => {
    localStorage.clear();
    for (const [k, v] of Object.entries(items)) localStorage.setItem(k, JSON.stringify(v));
    localStorage.setItem('tabulaEvents.help.v1', JSON.stringify({ walkSeen: true }));
  }, seed.storage);
  const screen = (name) => seed.screens.find((s) => s.name === name);
  return { page, errors, outside, screen };
}

async function open(page, s, width = 1280, height = 844) {
  await page.setViewportSize({ width, height });
  await page.goto('about:blank');
  await page.goto(HOST + '/' + s.hash);
  await page.locator('html[data-ready="true"]').waitFor();
  await page.locator(s.ready).first().waitFor();
}
async function shot(page, name) {
  if (!process.env.EVENTS_HELP_EVIDENCE) return;
  mkdirSync(process.env.EVENTS_HELP_EVIDENCE, { recursive: true });
  await page.screenshot({ path: join(process.env.EVENTS_HELP_EVIDENCE, name + '.png') });
}
const activeId = (page) => page.evaluate(() => document.activeElement && document.activeElement.id);
const activeText = (page) => page.evaluate(() => document.activeElement && document.activeElement.querySelector('.menu-label')?.textContent);
const menuLabels = (page) => page.locator('.help-menu .menu-label').allTextContents();
const blur = (page) => page.evaluate(() => document.activeElement && document.activeElement.blur());
// The seeded room's current speaker and whether a clock runs in it.
const roomState = (page, id) => page.evaluate(([key, id]) => {
  const r = JSON.parse(localStorage.getItem(key)).find((x) => x.id === id);
  return { current: r.current, running: r.entries.some((e) => (e.timing && (e.timing.run || e.timing.prepRun)) || (e.cx && e.cx.run)) };
}, [ROOMS_KEY, id]);
const roomId = (s) => s.hash.split('/')[2];

test('the "?" button opens the Help menu by keyboard at 1440, 390 and 320; arrows move; Esc gives focus back', { timeout: 120000 }, async (t) => {
  const { page, errors, outside, screen } = await fixture(t);
  for (const [width, height] of [[1440, 900], [390, 740], [320, 568]]) {
    await open(page, screen('myday'), width, height);
    const btn = page.locator('#help-btn');
    assert.equal(await btn.getAttribute('aria-label'), 'Help');
    assert.equal(await btn.getAttribute('aria-haspopup'), 'menu');
    const bar = await page.locator('header.bar').boundingBox(), box = await btn.boundingBox();
    assert.ok(box.y >= bar.y && box.y + box.height <= bar.y + bar.height && box.x + box.width <= width, 'the button stays in the bar at ' + width);
    assert.ok(box.width >= 44 && box.height >= 44, 'a 44 px target');
    if (width <= 390) assert.ok(bar.height <= 60, 'the phone header stays one row: ' + bar.height);
    for (const s of ['#nav-myday', '#nav-history']) {
      const b = await page.locator(s).boundingBox();
      assert.ok(b.y >= bar.y && b.y + b.height <= bar.y + bar.height, s + ' stays on the one header row at ' + width);
    }
    // Tab reaches it from the header links, and keyboard focus shows the tooltip.
    await page.locator('#nav-history').focus();
    for (let i = 0; i < 4 && (await activeId(page)) !== 'help-btn'; i++) await page.keyboard.press('Tab');
    assert.equal(await activeId(page), 'help-btn', 'Tab reaches the Help button at ' + width);
    await page.locator('#help-tip:not([hidden])').waitFor();
    assert.equal(await page.locator('#help-tip').textContent(), 'Help');
    await page.keyboard.press('Enter');
    const menu = page.getByRole('menu', { name: 'Help' });
    await menu.waitFor();
    assert.equal(await page.locator('#help-tip').isVisible(), false, 'the tip goes when the menu opens');
    assert.deepEqual(await menuLabels(page), ['Try a sample round', 'Show tips again', 'Search and commands', 'Keyboard shortcuts']);
    assert.equal(await activeText(page), 'Try a sample round');
    await page.keyboard.press('ArrowDown');
    assert.equal(await activeText(page), 'Show tips again');
    await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowUp');
    assert.equal(await activeText(page), 'Keyboard shortcuts', 'the arrows wrap');
    const m = await menu.boundingBox();
    assert.ok(m.x >= 0 && m.x + m.width <= width && m.y + m.height <= height, 'the menu fits at ' + width);
    await shot(page, `menu-myday-${width}`);
    await page.keyboard.press('Escape');
    assert.equal(await menu.count(), 0);
    assert.equal(await activeId(page), 'help-btn', 'Esc gives focus back to the button');
    assert.equal(await page.locator('#help-tip').isVisible(), false, 'no tip pops up when focus comes back');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no sideways scroll at ' + width);
  }
  // In a room the guide comes first and goes to the type page.
  await open(page, screen('room'), 1280);
  await page.locator('#help-btn').click();
  assert.deepEqual(await menuLabels(page), ['Guide for this event', 'Try a sample round', 'Show tips again', 'Search and commands', 'Keyboard shortcuts']);
  assert.deepEqual(await page.locator('.help-menu .menu-hint').allTextContents(), ['Ctrl+K', '?']);
  await shot(page, 'menu-room-1280');
  await page.getByRole('menuitem', { name: 'Guide for this event' }).click();
  await page.waitForFunction(() => location.hash.startsWith('#/type/'));
  // Search and commands opens the palette; Show tips again says when the tips show.
  await page.locator('#help-btn').click();
  await page.getByRole('menuitem', { name: 'Search and commands' }).click();
  await page.locator('#palette:not([hidden])').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('#help-btn').click();
  await page.getByRole('menuitem', { name: 'Show tips again' }).click();
  await page.getByText('The tips show in the next room you open.').first().waitFor();
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('tabulaEvents.help.v1')).walkSeen), false);
  assert.deepEqual(outside, []);
  assert.deepEqual(errors, []);
});

test('the shortcut sheet: "?" and Settings open it, the search filters, Esc gives focus back', { timeout: 90000 }, async (t) => {
  const { page, errors, screen } = await fixture(t);
  await open(page, screen('myday'), 1280);
  await page.locator('#help-btn').focus();
  await page.keyboard.press('Enter');
  await page.getByRole('menuitem', { name: 'Keyboard shortcuts' }).press('Enter');
  const sheet = page.locator('.sheet.ks-sheet');
  await sheet.waitFor();
  assert.equal(await page.getByRole('dialog', { name: 'Keyboard shortcuts' }).count(), 1);
  // CHANGED 2026-12-07 because the practice room adds a 'Practice' group (Space and M) after 'Room'. Old line:
  //   assert.deepEqual(await sheet.locator('h3').allTextContents(), ['Timer', 'Room', 'Rate', 'Congress', 'Setup', 'Anywhere']);
  assert.deepEqual(await sheet.locator('h3').allTextContents(), ['Timer', 'Room', 'Practice', 'Rate', 'Congress', 'Setup', 'Anywhere']);
  const w = (await sheet.boundingBox()).width;
  assert.ok(w > 500 && w <= 570, 'about 560 px wide: ' + w);
  await page.locator('#ks-search').fill('speaker');
  assert.ok((await sheet.locator('.ks-row dt').allTextContents()).includes('Pick speaker 1'));
  assert.equal(await sheet.getByText('Search and commands').count(), 0, 'the search filters the rows');
  await page.locator('#ks-search').fill('zzzz');
  await sheet.getByText('No match.').waitFor();
  await page.keyboard.press('Escape');
  await sheet.waitFor({ state: 'detached' });
  assert.equal(await activeId(page), 'help-btn', 'focus goes back to the Help button');
  // "?" from the page opens it too.
  await blur(page);
  await page.keyboard.press('Shift+Slash');
  await sheet.waitFor();
  await page.keyboard.press('Escape');
  await sheet.waitFor({ state: 'detached' });
  // Settings "Shortcuts" opens the same sheet.
  await open(page, screen('settings-timer'), 1280);
  await page.locator('#set-keys-open').click();
  await sheet.waitFor();
  assert.equal(await sheet.locator('#ks-single').count(), 1);
  assert.deepEqual(errors, []);
});

test('a running clock: "?" opens no sheet and says why, and Space still stops the clock', { timeout: 90000 }, async (t) => {
  const { page, errors, screen } = await fixture(t);
  const room = screen('room');
  await open(page, room, 1280);
  await page.locator('[data-tact="startstop"]').first().click();
  await page.waitForFunction(([key, id]) => JSON.parse(localStorage.getItem(key)).find((x) => x.id === id).entries.some((e) => e.timing && e.timing.run), [ROOMS_KEY, roomId(room)]);
  await blur(page);
  await page.keyboard.press('Shift+Slash');
  await page.getByText('Stop the clock to see all shortcuts.').first().waitFor();
  assert.equal(await page.locator('.ks-sheet').count(), 0, 'no sheet while the clock runs');
  await page.locator('#help-btn').click();
  await page.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));
  await page.getByRole('menuitem', { name: 'Keyboard shortcuts' }).click();
  await page.getByText('Stop the clock to see all shortcuts.').first().waitFor();
  assert.equal(await page.locator('.help-menu').count(), 0, 'the menu closed');
  assert.equal(await page.locator('.ks-sheet').count(), 0, 'the menu item opens no sheet either');
  assert.equal((await roomState(page, roomId(room))).running, true);
  await blur(page);
  await page.keyboard.press('Space');
  await page.waitForFunction(([key, id]) => !JSON.parse(localStorage.getItem(key)).find((x) => x.id === id).entries.some((e) => e.timing && e.timing.run), [ROOMS_KEY, roomId(room)]);
  assert.equal((await roomState(page, roomId(room))).running, false, 'Space stopped the clock');
  assert.deepEqual(errors, []);
});

test('the single-key switch off: Space, a digit, Enter and [ ] in the rating sheet, and + on a tag do nothing', { timeout: 120000 }, async (t) => {
  const { page, errors, screen } = await fixture(t);
  await open(page, screen('myday'), 1280);
  await blur(page);
  await page.keyboard.press('Shift+Slash');
  const sheet = page.locator('.sheet.ks-sheet');
  await sheet.waitFor();
  await sheet.locator('label[for="ks-single"]').click();
  await page.waitForFunction((key) => JSON.parse(localStorage.getItem(key)).singleKeys === false, SETTINGS_KEY);
  assert.equal(await page.locator('#ks-single').isChecked(), false);
  const off = await sheet.locator('.ks-row.is-off dt').allTextContents();
  for (const label of ['Start or stop the clock', 'Pick speaker 1', 'Keyboard shortcuts', 'Rate 1', 'Next speech', 'Mark the focused tag as a strength']) assert.ok(off.includes(label), label + ' is marked off');
  assert.equal(await sheet.locator('.ks-row:not(.is-off)').filter({ hasText: 'Search and commands' }).count(), 1, '⌘K stays on');
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(page, 'sheet-switch-off-390');
  await page.keyboard.press('Escape');
  await sheet.waitFor({ state: 'detached' });
  await blur(page);
  await page.keyboard.press('Shift+Slash');
  assert.equal(await sheet.count(), 0, '"?" is a single key too');

  // The room: Space and a digit do nothing; + on a focused tag chip marks nothing.
  const room = screen('room');
  await open(page, room, 1280);
  const before = await roomState(page, roomId(room));
  await blur(page);
  await page.keyboard.press('Space');
  await page.keyboard.press('1');
  await page.waitForTimeout(150);
  assert.deepEqual(await roomState(page, roomId(room)), before, 'Space and 1 changed nothing');
  const chip = page.locator('.tag-chip[data-tag]:visible').first();
  await chip.focus();
  await page.keyboard.press('+');
  await page.waitForTimeout(150);
  assert.equal(await chip.evaluate((c) => c.classList.contains('on')), false, '+ marked no tag');

  // The rating sheet: a digit, Enter, [ and ] do nothing.
  await open(page, screen('rate'), 1280);
  await page.locator('.rate-open').first().click();
  const rs = page.locator('.sheet.rate-sheet');
  await rs.waitFor();
  const title = () => rs.locator('.sheet-title').textContent();
  const figure = () => rs.locator('.rs-figure').textContent();
  const [t0, f0] = [await title(), await figure()];
  // Each key alone: ] then [ would move there and back and hide a move.
  for (const k of ['3', 'Enter', ']', 'BracketLeft']) {
    await page.keyboard.press(k); await page.waitForTimeout(100);
    assert.equal(await title(), t0, k + ': the same speaker');
    assert.equal(await figure(), f0, k + ': the same rating');
  }
  // Arrow Left and Right are not single-character keys: they still move the sheet with the switch off.
  const moves = async (k, to) => { await page.keyboard.press(k); await page.waitForFunction(([want, t0]) => (document.querySelector('.sheet.rate-sheet .sheet-title').textContent === t0) === (want === 'back'), [to, t0]); };
  await moves('ArrowRight', 'next');
  await moves('ArrowLeft', 'back');
  await page.keyboard.press('Escape');

  // Back on: the same keys work again, so the checks above are not empty.
  await page.evaluate((key) => { const s = JSON.parse(localStorage.getItem(key)); s.singleKeys = true; localStorage.setItem(key, JSON.stringify(s)); }, SETTINGS_KEY);
  await page.locator('.rate-open').first().click();
  await rs.waitFor();
  for (const [k, to] of [[']', 'next'], ['BracketLeft', 'back'], ['ArrowRight', 'next'], ['ArrowLeft', 'back']]) await moves(k, to);
  await page.keyboard.press('3');
  await page.waitForFunction((f0) => document.querySelector('.sheet.rate-sheet .rs-figure').textContent !== f0, f0);
  await page.keyboard.press('Escape');
  await open(page, room, 1280);
  await blur(page);
  await page.keyboard.press('Space');
  await page.waitForFunction(([key, id]) => JSON.parse(localStorage.getItem(key)).find((x) => x.id === id).entries.some((e) => e.timing && e.timing.run), [ROOMS_KEY, roomId(room)]);
  const chipOn = page.locator('.tag-chip[data-tag]:visible').first();
  await chipOn.focus();
  await page.keyboard.press('+');
  await page.waitForFunction(() => document.querySelector('.tag-chip[data-tag]').classList.contains('on'));
  assert.deepEqual(errors, []);
});
