// Why: the room keeps its main work in view and puts rare actions in a "Room options" menu and a "Speaker details" fold; this checks both still work, by mouse and keyboard.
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
const SEED_PAGE = '/__room-menu-seed';
const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const DATA = await loadEventData(async (p) => JSON.parse(readFileSync(new URL(p, import.meta.url))));
// The room's own controls on a 390 px phone before this change (density.browser-test.mjs, origin/main 2026-11-30).
const ROOM_390_BEFORE = 54;

async function fixture(t) {
  const temp = mkdtempSync(join(tmpdir(), 'events-room-menu-'));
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
  const room = seed.screens.find((s) => s.name === 'room');
  return { page, errors, room };
}

async function openRoom(page, room, width) {
  await page.setViewportSize({ width, height: 844 });
  await page.goto('about:blank');
  await page.goto(HOST + '/' + room.hash);
  await page.locator('html[data-ready="true"]').waitFor();
  await page.locator(room.ready).waitFor();
}

// The room's own visible controls (header excluded; not inside a closed fold), as the density check counts them, simply.
const ownControls = (page) => page.evaluate(() => [...document.querySelectorAll('#screen button, #screen a[href], #screen input:not([type="hidden"]), #screen textarea, #screen select, #screen summary')]
  .filter((el) => {
    if (!el.checkVisibility() || el.getBoundingClientRect().width <= 1) return false;
    for (let d = el.parentElement && el.parentElement.closest('details'); d; d = d.parentElement && d.parentElement.closest('details')) {
      if (!d.open && !d.querySelector(':scope > summary').contains(el)) return false;
    }
    return true;
  }).length);

test('room: the main work shows, rare actions sit in "Room options", details fold closed', { timeout: 120000 }, async (t) => {
  const { page, errors, room } = await fixture(t);
  await openRoom(page, room, 390);
  const screen = page.locator('#screen');

  // What stays on first paint.
  for (const name of ['Start', 'Next speaker', 'Add reason for rank', 'Show all (4)']) await assert.doesNotReject(screen.getByRole('button', { name, exact: true }).first().waitFor({ state: 'visible', timeout: 2000 }), name);
  assert.equal(await screen.getByRole('textbox', { name: 'Comments for D04' }).isVisible(), true);
  assert.equal(await screen.getByRole('link', { name: /Rank the room/ }).isVisible(), true);
  assert.equal(await screen.getByRole('button', { name: 'Room options' }).isVisible(), true);
  // What moved one tap deeper.
  assert.equal(await screen.getByRole('link', { name: 'About Humorous Interpretation' }).count(), 0, 'the event pill left the header');
  assert.equal(await screen.getByRole('button', { name: 'Roster', exact: true }).count(), 0);
  assert.equal(await screen.getByRole('button', { name: 'Speaker view' }).isVisible(), false);
  assert.equal(await screen.getByRole('textbox', { name: 'Private note' }).isVisible(), false);
  assert.equal(await screen.getByRole('textbox', { name: 'Author' }).isVisible(), false);
  assert.equal(await page.locator('#help-listen').count(), 0, '"What to listen for" left the page for the menu');
  assert.equal(await page.locator('#typed-delivery').count(), 0, 'the timing fold left the page for the menu');
  // The first-room walk (shown once per device) ends by pointing to the menu.
  await page.locator('[data-hact="next"]').click();
  await page.locator('[data-hact="next"]').click();
  assert.match(await page.locator('#help-walk').innerText(), /More help is in Room options/);
  await page.locator('[data-hact="done"]').click();
  const count = await ownControls(page);
  assert.ok(count < ROOM_390_BEFORE, `the room shows fewer controls than before (${count} < ${ROOM_390_BEFORE})`);

  // Keyboard: Tab reaches the menu button right after the title; Esc closes the menu through the page's Esc stack.
  await page.locator('#screen-title').focus();
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'room-more');
  await page.keyboard.press('Enter');
  const menu = page.getByRole('menu', { name: 'Room options' });
  await menu.waitFor();
  // CHANGED 2026-11-30: Delete moved here from the History row; it is the last item, set apart. Old line:
  // assert.deepEqual(await menu.getByRole('menuitem').allInnerTexts(), ['Speaker view', 'What to listen for', 'Show roster', 'Add entry', 'Timing: Live timer', 'About this event']);
  assert.deepEqual(await menu.getByRole('menuitem').allInnerTexts(), ['Speaker view', 'What to listen for', 'Show roster', 'Add entry', 'Timing: Live timer', 'About this event', 'Delete round']);
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => document.activeElement.id), 'room-more');

  // "What to listen for" opens in the shared sheet (a bottom sheet on a phone); Esc closes it, the focus comes back.
  await page.keyboard.press('Enter');
  await menu.getByRole('menuitem', { name: 'What to listen for' }).click();
  const sheet = page.getByRole('dialog', { name: 'What to listen for' });
  await sheet.waitFor();
  assert.ok((await sheet.locator('li').count()) > 0, 'the bullets show');
  await page.keyboard.press('Escape');
  await sheet.waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => document.activeElement.id), 'room-more');

  // Speaker view opens from the menu; closing it gives the focus back to the menu button.
  await page.keyboard.press('Enter');
  await menu.getByRole('menuitem', { name: 'Speaker view' }).click();
  await page.locator('.speaker-view').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('.speaker-view').waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => document.activeElement.id), 'room-more');

  // Show roster opens the full rows and moves the focus to the speaker who is up.
  await page.locator('#room-more').click();
  await menu.getByRole('menuitem', { name: 'Show roster' }).click();
  assert.equal(await page.locator('#roster-full').isVisible(), true);
  assert.match(await page.evaluate(() => document.activeElement.textContent), /D04/);
  await page.locator('#room-more').click();
  await menu.getByRole('menuitem', { name: 'Hide roster' }).click();
  assert.equal(await page.locator('#roster-full').isVisible(), false);

  // Add entry asks for the code and adds the speaker.
  await page.locator('#room-more').click();
  await menu.getByRole('menuitem', { name: 'Add entry' }).click();
  await page.getByRole('textbox', { name: 'Entry code' }).fill('G33');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.locator('.strip-pill', { hasText: 'G33' }).waitFor();

  // The "Speaker details" fold: closed, its value line says what is set, and a flag shows in it at once.
  const fold = page.locator('#speaker-details');
  assert.equal(await fold.evaluate((d) => d.open), false);
  assert.equal(await page.locator('#speaker-details-value').innerText(), 'Title set');
  await fold.locator(':scope > summary').click();
  assert.equal(await screen.getByRole('textbox', { name: 'Private note' }).isVisible(), true);
  assert.match(await page.locator('#speaker-details .piece-line').innerText(), /Night Shift/);
  const chk = page.locator('#speaker-details details.chk-group');
  if (!(await chk.evaluate((d) => d.open))) await chk.locator('summary').click();
  await page.locator('#speaker-details [data-cact="check"]').first().click();
  await page.waitForFunction(() => /1 flagged/.test(document.querySelector('#speaker-details-value').textContent));
  assert.equal(await page.locator('#speaker-details-value').innerText(), 'Title set · 1 flagged');

  // The room keys still work: a number picks a speaker, Space starts the clock.
  await page.locator('#screen-title').focus();
  await page.keyboard.press('2');
  await page.waitForFunction(() => document.querySelector('#stage-code').textContent === 'B07');
  await page.keyboard.press('4');
  await page.waitForFunction(() => document.querySelector('#stage-code').textContent === 'D04');
  assert.equal(await fold.evaluate((d) => d.open), false, 'the fold starts closed for each speaker');
  await page.evaluate(() => document.activeElement.blur()); // Space is the clock's key only when nothing has focus
  await page.keyboard.press('Space');
  await page.waitForFunction(() => /Stop/.test(document.querySelector('[data-key="startstop"]').textContent));

  // The round's timing: the item opens its two choices in the sheet; a choice changes the card and the item's label.
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('Space'); // stop the clock again: a running clock cannot switch to typed times
  await page.locator('#room-more').click();
  await menu.getByRole('menuitem', { name: 'Timing: Live timer' }).click();
  const timing = page.getByRole('dialog', { name: 'Recorded or online round?' });
  await timing.waitFor();
  await timing.getByRole('radio', { name: /Type the time/ }).click();
  await timing.waitFor({ state: 'detached' });
  await page.locator('#typed-box').waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.id), 'room-more');
  await page.locator('#room-more').click();
  await menu.getByRole('menuitem', { name: 'Timing: Type the time' }).click();
  await page.getByRole('dialog', { name: 'Recorded or online round?' }).getByRole('radio', { name: /Live timer/ }).click();
  await page.locator('#timer-card').waitFor();

  // About this event opens the type page.
  await page.locator('#room-more').click();
  await menu.getByRole('menuitem', { name: 'About this event' }).click();
  await page.waitForFunction(() => location.hash === '#/type/hi');
  assert.deepEqual(errors, []);
});

test('room on a wide screen: no Roster item (the roster pane always shows)', { timeout: 60000 }, async (t) => {
  const { page, errors, room } = await fixture(t);
  await openRoom(page, room, 1280);
  await page.locator('#room-more').click();
  const menu = page.getByRole('menu', { name: 'Room options' });
  // CHANGED 2026-11-30: Delete moved here from the History row; it is the last item, set apart. Old line:
  // assert.deepEqual(await menu.getByRole('menuitem').allInnerTexts(), ['Speaker view', 'What to listen for', 'Add entry', 'Timing: Live timer', 'About this event']);
  assert.deepEqual(await menu.getByRole('menuitem').allInnerTexts(), ['Speaker view', 'What to listen for', 'Add entry', 'Timing: Live timer', 'About this event', 'Delete round']);
  await page.mouse.click(5, 400);
  await menu.waitFor({ state: 'detached' });
  assert.equal(await page.locator('#roster').getByRole('button', { name: 'Add entry' }).count(), 0, 'Add entry moved to the menu');
  assert.deepEqual(errors, []);
});
