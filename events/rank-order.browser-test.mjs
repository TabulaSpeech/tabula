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

async function fixture(t, context_ = {}) {
  const temp = mkdtempSync(join(tmpdir(), 'events-rank-order-'));
  const out = build(join(temp, 'build'));
  const browser = await chromium.launch();
  const context = await browser.newContext({ serviceWorkers: 'block', ...context_ });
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

// Four speakers and optional points from 70 to 100 (number boxes with - and +), opened on the Rank screen.
const CODES = ['A12', 'B07', 'C33', 'D41'];
async function openPoints(t, width = 1280, more = {}) {
  const f = await fixture(t, { viewport: { width, height: 844 }, ...(width < 820 ? { isMobile: true, hasTouch: true } : {}) });
  await f.page.evaluate(([key, rid, codes, extra]) => {
    const list = JSON.parse(localStorage.getItem(key)), r = list.find((x) => x.id === rid);
    r.profile = { ...r.profile, rating: { min: 70, max: 100, step: 1 }, ratingOptional: true, ...extra };
    r.entries = r.entries.slice(0, 4).map((e, i) => ({ ...e, code: codes[i], rank: '', rating: null }));
    localStorage.setItem(key, JSON.stringify(list));
  }, [ROOMS_KEY, f.roomId, CODES, more]);
  await openRank(f.page, f.roomId);
  await f.page.locator('.rate-num').nth(3).waitFor();
  return f;
}
const boxValues = (page) => page.locator('.rate-num').evaluateAll((els) => els.map((e) => e.value));
const savedRatings = async (page, id) => (await savedRoom(page, id)).entries.map((e) => String(e.rating ?? ''));
// A real press at the middle of a control: down, a human pause, up.
async function press(page, loc, hold) {
  await loc.scrollIntoViewIfNeeded();
  const b = await loc.boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  if (hold) await page.waitForTimeout(hold);
  await page.mouse.up();
}

// Why: a judge typed 95, pressed the next box, typed 92: every second value was lost, because leaving a box redrew the
// whole board during the press. A judge does not see that at once.
for (const [how, hold, delay] of [['at human speed', 90, 40], ['fast', 0, 0]]) {
  test('Rank points with the mouse, ' + how + ': each value stays, and one press on "Review and copy" works', async (t) => {
    const { page, errors, roomId } = await openPoints(t);
    const boxes = page.locator('.rate-num');
    await page.locator('#keep-order').click();
    for (const [i, v] of ['95', '92', '90', '88'].entries()) {
      await press(page, boxes.nth(i), hold);
      assert.equal(await boxes.nth(i).evaluate((e) => e === document.activeElement), true, 'the focus is in box ' + (i + 1));
      await page.keyboard.type(v, { delay });
    }
    assert.deepEqual(await boxValues(page), ['95', '92', '90', '88']);
    await press(page, page.locator('#go-review'), hold);
    await page.waitForFunction(() => location.hash.startsWith('#/review/'));
    assert.deepEqual(await savedRatings(page, roomId), ['95', '92', '90', '88']);
    assert.deepEqual(errors, []);
  });
}

// Why: going on with the keyboard after a value sent the focus to the top of the page, so the next value went over the first one.
test('Rank points with the keyboard: Tab goes on to the next control, back and forth, and no value is lost', async (t) => {
  const { page, errors, roomId } = await openPoints(t);
  const at = () => page.evaluate(() => document.activeElement.dataset.key || document.activeElement.id || document.activeElement.nodeName);
  const ids = await page.locator('.rate-num').evaluateAll((els) => els.map((e) => e.dataset.id));
  await page.locator('.rate-num').first().focus();
  for (const [i, v] of ['95', '92', '90', '88'].entries()) {
    assert.equal(await at(), 'num-' + ids[i]);
    await page.keyboard.type(v);
    await page.keyboard.press('Tab');
    assert.equal(await at(), 'plus-' + ids[i], 'Tab goes to the + beside the box');
    if (i < 3) for (let n = 0; n < 8 && (await at()) !== 'num-' + ids[i + 1]; n++) await page.keyboard.press('Tab');
  }
  await page.keyboard.press('Shift+Tab');
  assert.equal(await at(), 'num-' + ids[3]);
  await page.keyboard.type('87'); // the focus selected the old value, so typing replaces it
  await page.keyboard.press('Shift+Tab');
  assert.equal(await at(), 'minus-' + ids[3]);
  assert.deepEqual(await boxValues(page), ['95', '92', '90', '87']);
  assert.deepEqual(await savedRatings(page, roomId), ['95', '92', '90', '87']);
  // At the end of the range + is off, but not under the focus.
  await page.locator('.rate-num').first().focus();
  await page.keyboard.type('100');
  await page.keyboard.press('Tab');
  await page.waitForTimeout(50);
  assert.equal(await at(), 'plus-' + ids[0]);
  assert.deepEqual(errors, []);
});

// Why: the same redraw also ate the press on the control the judge went to: a + or -, a move arrow, "Go to" a speaker.
// The error and "Not ready" must still follow, but only after the press, so nothing moves under the finger.
test('Rank points: the press that leaves a box works on +, on a move arrow and on "Before you review"; the notes follow', async (t) => {
  const { page, errors, roomId } = await openPoints(t);
  const boxes = page.locator('.rate-num');
  await page.locator('#keep-order').click();
  await press(page, boxes.nth(0), 80); await page.keyboard.type('100');
  await press(page, boxes.nth(1), 80); // box 1 is at the top of the range now: its + is off
  assert.equal(await page.locator('[data-ract="plus"]').nth(0).isDisabled(), true);
  assert.match(await page.locator('#problems').innerText(), /Not ready/);
  await press(page, boxes.nth(0), 80); await page.keyboard.press('Control+A'); await page.keyboard.type('90');
  await press(page, page.locator('[data-ract="plus"]').nth(0), 80);
  assert.equal(await boxes.nth(0).inputValue(), '91', 'one press on + after typing');
  await press(page, boxes.nth(1), 80); await page.keyboard.type('20');
  await press(page, page.locator('[data-ract="minus"]').nth(2), 80);
  assert.notEqual(await boxes.nth(2).inputValue(), '', 'one press on - in the next row, though an error line came');
  assert.match(await page.locator('.rate-err').nth(1).innerText(), /70/);
  assert.equal(await boxes.nth(1).getAttribute('aria-invalid'), 'true');
  const codes = () => page.locator('#board .code').allInnerTexts();
  await press(page, boxes.nth(1), 80); await page.keyboard.press('Control+A'); await page.keyboard.type('92');
  await press(page, page.locator('[data-ract="up"]').nth(3), 80);
  assert.deepEqual(await codes(), ['A12', 'B07', 'D41', 'C33'], 'one press on the arrow moves the row');
  assert.equal(await boxes.nth(1).inputValue(), '92');
  assert.equal(await page.locator('.rate-err').nth(1).innerText(), '');
  await press(page, boxes.nth(1), 80); await page.keyboard.press('Control+A'); await page.keyboard.type('93');
  const jump = page.locator('.prob-jump', { hasText: 'D41' });
  await press(page, jump, 80);
  assert.equal(await page.evaluate(() => document.activeElement.querySelector('.code')?.textContent), 'D41');
  assert.deepEqual(errors, []);
});

// Why: most judges type on a phone. A tap must not lose a value either.
test('Rank points on a phone: taps from box to box keep each value, and the last tap opens Review', async (t) => {
  const { page, errors, roomId } = await openPoints(t, 390);
  const boxes = page.locator('.rate-num');
  await page.locator('#keep-order').tap();
  for (const [i, v] of ['95', '92', '90', '88'].entries()) { await boxes.nth(i).tap(); await page.keyboard.type(v, { delay: 20 }); }
  assert.deepEqual(await boxValues(page), ['95', '92', '90', '88']);
  await page.locator('#go-review').tap();
  await page.waitForFunction(() => location.hash.startsWith('#/review/'));
  assert.deepEqual(errors, []);
});

// Why: a press on "Go to" or on Fix right after typing must do what the button said, not what it says once the typed
// value is in: another speaker, or a number the judge never saw. The focus on a note must stay while the notes follow.
test('Rank points: "Go to" and Fix act on what the judge pressed, and a note keeps the focus', async (t) => {
  const { page, errors, roomId } = await openPoints(t, 1280, { rankRatingRule: true });
  const boxes = page.locator('.rate-num');
  await page.locator('#keep-order').click();
  await press(page, boxes.nth(1), 80); await page.keyboard.type('20');
  await press(page, boxes.nth(2), 80); await page.keyboard.type('20');
  await press(page, boxes.nth(1), 80); await page.keyboard.press('Control+A'); await page.keyboard.type('90'); // solves the note above the next one
  await press(page, page.locator('.prob-jump', { hasText: 'C33' }).first(), 80);
  assert.equal(await page.evaluate(() => document.activeElement.querySelector('.code')?.textContent), 'C33');
  await press(page, boxes.nth(2), 80); await page.keyboard.press('Control+A'); await page.keyboard.type('80');
  await press(page, boxes.nth(0), 80); await page.keyboard.type('85');
  await press(page, boxes.nth(3), 80); // A12 has 85 over B07 with 90: Fix shows
  const fix = page.locator('[data-ract="fix"]').first(), said = await fix.innerText();
  const before = await savedRatings(page, roomId), row = await fix.evaluate((b) => [...document.querySelectorAll('.rate-num')].findIndex((x) => x.dataset.id === b.dataset.id));
  const other = row === 0 ? 1 : 0;
  await press(page, boxes.nth(other), 80); await page.keyboard.press('Control+A'); await page.keyboard.type(other ? '88' : '87');
  await press(page, fix, 80);
  const want = [...before]; want[other] = other ? '88' : '87';
  assert.deepEqual(await savedRatings(page, roomId), want, 'the button said ' + said + ', which is not right any more: nothing else changes');
  await press(page, page.locator('[data-ract="fix"]').first(), 80);
  assert.notEqual((await savedRatings(page, roomId))[row], want[row], 'the next press on the new number works');
  await press(page, boxes.nth(3), 80); await page.keyboard.type('20');
  await page.locator('.prob-jump').first().evaluate((b) => { window.note = b; });
  await page.keyboard.press('Tab');
  await page.waitForTimeout(50);
  assert.equal(await page.evaluate(() => window.note.isConnected), true, 'the notes stay the same elements');
  assert.deepEqual(errors, []);
});
