// Why: if opening Rank changes the saved room or hides the caution, My day and History disagree and a false Ready returns.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, extname } from 'node:path';
import { build } from '../build-events.mjs';
import { loadEventData } from './js/data.js';
import { densitySeed } from './density-seed.mjs';
import { ROOMS_KEY } from './js/store.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const HOST = 'https://events.tabulaspeech.dev';
const SEED_PAGE = '/__rank-order-seed';
const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const DATA = await loadEventData(async (p) => JSON.parse(readFileSync(new URL(p, import.meta.url))));

async function fixture(t) {
  const temp = mkdtempSync(join(tmpdir(), 'events-rank-order-'));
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
  // The prepared-event HI room: 6 speakers, 3 with time, state 'judging'.
  const roomId = seed.screens.find((s) => s.name === 'room').hash.split('/')[2];
  const rateId = seed.screens.find((s) => s.name === 'rate').hash.split('/')[2];
  return { page, errors, roomId, rateId };
}

// The saved room, as the app stored it (the rooms list may sit in a wrapper object).
async function savedRoom(page, id) {
  return page.evaluate(([key, rid]) => {
    const raw = JSON.parse(localStorage.getItem(key));
    const list = Array.isArray(raw) ? raw : (raw && (raw.rooms || raw.items)) || [];
    return list.find((r) => r.id === rid) || null;
  }, [ROOMS_KEY, id]);
}

async function openRank(page, id) {
  await page.goto('about:blank');
  await page.goto(HOST + '/#/round/' + id + '/rank');
  await page.locator('html[data-ready="true"]').waitFor();
  await page.locator('#board .board-row').first().waitFor();
}

const caution = (page) => page.locator('#problems .problems.caution');
const ready = (page) => page.locator('#problems .problems.ok');
const keep = (page) => page.locator('#keep-order');

test('Rank: no Ready in speaking order; Keep this order, a tap or a move sets it; opening Rank keeps the saved state', { timeout: 120000 }, async (t) => {
  const { page, errors, roomId } = await fixture(t);
  await page.setViewportSize({ width: 390, height: 844 });
  const before = await savedRoom(page, roomId);
  assert.equal(before.state, 'judging');

  await openRank(page, roomId);
  assert.equal((await savedRoom(page, roomId)).state, 'judging', 'opening Rank never writes the state');
  await caution(page).waitFor();
  assert.match(await caution(page).innerText(), /Still in speaking order\./);
  assert.equal(await keep(page).isVisible(), true);
  assert.equal(await ready(page).count(), 0, 'no Ready in speaking order');
  assert.match(await page.locator('#no-time').innerText(), /3 speakers have no time yet\. Set the time in the room\./);
  assert.match(await page.locator('#bf-progress').innerText(), /Ranks not set/);

  // Tap in order, then Done tapping with no tap: the order is still not set.
  await page.locator('#tap-toggle').click();
  assert.equal(await keep(page).count(), 0, 'no order line while tapping');
  await page.locator('#tap-toggle').click();
  await caution(page).waitFor();
  assert.equal(await keep(page).isVisible(), true, 'Done tapping with no tap keeps the caution');
  assert.equal(await ready(page).count(), 0);

  // Keep this order: Ready, the button goes, focus on Tap in order; a reload keeps it.
  await keep(page).click();
  await ready(page).waitFor();
  assert.equal(await keep(page).count(), 0);
  assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.id), 'tap-toggle');
  assert.equal((await savedRoom(page, roomId)).orderSet, true);
  await openRank(page, roomId);
  assert.equal(await ready(page).count(), 1, 'a reload keeps it');
  assert.equal(await caution(page).count(), 0);

  // Start again: the caution is back. Undo: it goes.
  await page.locator('#restart').click();
  await page.locator('#ask-card').getByRole('button', { name: 'Start again' }).click();
  await caution(page).waitFor();
  assert.equal(await keep(page).isVisible(), true);
  await page.locator('.toast-act', { hasText: 'Undo' }).click();
  await ready(page).waitFor();
  assert.equal(await caution(page).count(), 0);

  // Start again, then Up on a row, then a reload: no caution.
  await page.locator('#restart').click();
  await page.locator('#ask-card').getByRole('button', { name: 'Start again' }).click();
  await caution(page).waitFor();
  await page.locator('#board .board-row').nth(1).locator('[data-ract="up"]').click();
  await ready(page).waitFor();
  await openRank(page, roomId);
  assert.equal(await caution(page).count(), 0, 'a move sets the order');
  assert.equal(await ready(page).count(), 1);
  assert.equal((await savedRoom(page, roomId)).state, 'judging', 'still judging: only a copy moves the state');

  // A tap in order with one tap, then Done tapping: set.
  await page.locator('#restart').click();
  await page.locator('#ask-card').getByRole('button', { name: 'Start again' }).click();
  await caution(page).waitFor();
  await page.locator('#tap-toggle').click();
  await page.locator('#board [data-ract="tap"]').nth(2).click();
  await page.locator('#tap-toggle').click();
  await ready(page).waitFor();
  assert.equal(await caution(page).count(), 0, 'one tap sets the order');

  // Start again, tap one speaker and tap them again to clear, then Done tapping: not set.
  const restart = async () => { await page.locator('#restart').click(); await page.locator('#ask-card').getByRole('button', { name: 'Start again' }).click(); await caution(page).waitFor(); };
  await restart();
  await page.locator('#tap-toggle').click();
  await page.locator('#board [data-ract="tap"]').nth(2).click();
  await page.locator('#board [data-ract="tap"]', { hasText: 'tap to clear' }).click();
  await page.locator('#tap-toggle').click();
  await caution(page).waitFor();
  assert.equal(await keep(page).isVisible(), true, 'a cleared tap is no tap');

  // Tap in order, then Undo: the board and the flag go back (not set here).
  await page.locator('#tap-toggle').click();
  await page.locator('.toast-act', { hasText: 'Undo' }).click();
  await caution(page).waitFor();
  assert.equal(await keep(page).isVisible(), true, 'Undo of Tap in order restores the flag');

  // Tap every speaker in reverse: the last tap ends tap mode and sets the order; a reload keeps it.
  await page.locator('#tap-toggle').click();
  const ids = await page.locator('#board [data-ract="tap"]').evaluateAll((els) => els.map((el) => el.dataset.id));
  for (const id of ids.reverse()) await page.locator(`#board [data-ract="tap"][data-id="${id}"]`).click();
  await ready(page).waitFor();
  assert.equal(await page.locator('#tap-toggle').innerText(), 'Tap in order', 'the last tap ends tap mode');
  await openRank(page, roomId);
  assert.equal(await ready(page).count(), 1, 'a full tap-through sets the order');
  assert.equal(await caution(page).count(), 0);
  assert.deepEqual(errors, []);
});

test('Rate: opening it keeps the saved state', { timeout: 120000 }, async (t) => {
  const { page, errors, rateId } = await fixture(t);
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal((await savedRoom(page, rateId)).state, 'judging');
  await page.goto(HOST + '/#/round/' + rateId + '/rank');
  await page.locator('html[data-ready="true"]').waitFor();
  await page.locator('.rate-row').first().waitFor();
  assert.equal((await savedRoom(page, rateId)).state, 'judging', 'opening Rate never writes the state');
  assert.equal(await keep(page).count(), 0, 'a Rate round has no order to set');
  assert.deepEqual(errors, []);
});

test('Rank: an old saved room (no flag, moved ranks, state ranking) opens byte-equal and Ready', { timeout: 120000 }, async (t) => {
  const { page, errors, roomId } = await fixture(t);
  await page.setViewportSize({ width: 390, height: 844 });
  // Write the old room: ranks moved from speaking order (6..1), state 'ranking', no orderSet field.
  await page.evaluate(([key, rid]) => {
    const raw = JSON.parse(localStorage.getItem(key));
    const list = Array.isArray(raw) ? raw : raw.rooms || raw.items;
    const r = list.find((x) => x.id === rid);
    r.entries.forEach((e, i) => { e.rank = String(r.entries.length - i); });
    r.state = 'ranking';
    delete r.orderSet;
    localStorage.setItem(key, JSON.stringify(raw));
  }, [ROOMS_KEY, roomId]);
  const before = await savedRoom(page, roomId);
  await openRank(page, roomId);
  const after = await savedRoom(page, roomId);
  assert.equal(JSON.stringify(after.entries.map((e) => e.rank)), JSON.stringify(before.entries.map((e) => e.rank)), 'ranks unchanged');
  assert.equal(after.state, 'ranking', 'state unchanged');
  assert.equal('orderSet' in after, false, 'no migration write');
  assert.equal(await ready(page).count(), 1, 'moved ranks read as set');
  assert.equal(await caution(page).count(), 0);
  assert.deepEqual(errors, []);
});

// Why: when Review covers the focused comment or arrow, a judge can move the wrong speaker.
test('Tab through the ranking board clears the sticky footer', async (t) => {
  const { page, roomId } = await fixture(t);
  for (const [width, height] of [[320, 568], [390, 844], [1280, 800]]) {
    await page.setViewportSize({ width, height });
    await openRank(page, roomId);
    await page.locator('#restart').focus();
    const controls = page.locator('#board button:enabled:visible');
    const count = await controls.count();
    assert.ok(count >= 13, 'three comments and ten enabled move buttons');
    for (let i = 0; i < count; i++) {
      await page.keyboard.press('Tab');
      const visible = await controls.nth(i).evaluate(el => {
        const r = el.getBoundingClientRect();
        return el === document.activeElement && r.top >= 0 &&
          r.bottom <= document.querySelector('#ballot-foot').getBoundingClientRect().top &&
          el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      });
      assert.ok(visible, width + 'px: visible focus on board control ' + (i + 1));
    }
  }
});

// Why: Enter on "Move down" draws the board again; with the button behind the bar the judge moves a speaker blind.
test('Enter on Move down keeps the button clear of the sticky footer', async (t) => {
  const { page, roomId } = await fixture(t);
  for (const [width, height] of [[320, 568], [390, 844], [768, 600], [1280, 600]]) {
    await page.setViewportSize({ width, height });
    await openRank(page, roomId);
    await page.locator('#board [data-key^="down-"]:enabled').first().focus();
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press('Enter');
      const v = await page.evaluate(async () => {
        await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
        const el = document.activeElement, r = el.getBoundingClientRect(), bar = document.querySelector('#ballot-foot').getBoundingClientRect();
        return { onBoard: Boolean(el.closest('#board')), bottom: r.bottom, bar: bar.top };
      });
      assert.ok(v.onBoard && v.bottom <= v.bar, width + 'x' + height + ' press ' + (i + 1) + ': ' + JSON.stringify(v));
    }
  }
});
