// Why: on a phone the question "Clear this device?" opened with its red button under the finger. The second tap of a
// double tap on the row deleted every round. The same press can go through a chain of questions.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from '../build-events.mjs';
import { serve } from './tools/serve.mjs';
import { loadEventData } from './js/data.js';
import { densitySeed } from './density-seed.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');
const DATA = await loadEventData(async (p) => JSON.parse(readFileSync(new URL(p, import.meta.url))));
const SEED = densitySeed(DATA, new Date().setHours(12, 0, 0, 0)).storage;
let temp, server, browser;
before(async () => { temp = mkdtempSync(join(tmpdir(), 'opening-tap-')); server = await serve(build(join(temp, 'events'))); browser = await chromium.launch(); });
after(async () => { await browser?.close(); await server?.close(); if (temp) rmSync(temp, { recursive: true, force: true }); });

async function settings(t, height = 664) {
  const context = await browser.newContext({ viewport: { width: 390, height }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  t.after(() => context.close());
  await context.addInitScript((seed) => { if (!localStorage.getItem('tabulaEvents.rooms.v1')) for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, JSON.stringify(v)); }, SEED);
  const page = await context.newPage(), errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(server.url + '/#/settings/rounds'); await page.locator('#set-clear').waitFor(); await page.waitForTimeout(400);
  const rounds = () => page.evaluate(() => JSON.parse(localStorage.getItem('tabulaEvents.rooms.v1') || '[]').length);
  const row = async (sel) => { await page.locator(sel).scrollIntoViewIfNeeded(); return page.locator(sel).boundingBox(); };
  const title = () => page.locator('#ask').isVisible().then((v) => (v ? page.locator('#ask-title').textContent() : ''));
  const cdp = await context.newCDPSession(page); // the taps of a finger that does not wait for the page
  const finger = async (x, y) => { cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] }); await wait(30); cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); };
  return { page, errors, rounds, row, title, finger, tap: (x, y) => page.touchscreen.tap(x, y) };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const middle = (b) => [b.x + b.width / 2, b.y + b.height / 2];
const under = (page, at) => page.evaluate(([x, y]) => document.elementFromPoint(x, y).closest('button')?.textContent || '', at);

test('a double tap on Clear this device asks and deletes nothing', { timeout: 60000 }, async (t) => {
  let red = 0;
  for (const [fx, fy, gap] of [[0.75, 0.5, 120], [0.75, 0.25, 300], [0.75, 0.75, 450], [0.25, 0.5, 200]]) {
    const { page, errors, rounds, row, title, tap } = await settings(t); const n = await rounds(); assert.ok(n > 0);
    const b = await row('#set-clear'), at = [b.x + b.width * fx, b.y + b.height * fy], first = Date.now();
    await tap(...at); await page.locator('#ask').waitFor(); if ((await under(page, at)) === 'Clear this device') red++;
    await page.waitForTimeout(Math.max(0, gap - (Date.now() - first))); await tap(...at); await page.waitForTimeout(150);
    assert.equal(await rounds(), n, `second tap after ${gap} ms at ${fx}, ${fy}`); assert.equal(await title(), 'Clear this device?'); assert.deepEqual(errors, []);
  }
  assert.ok(red > 0, 'the red button stands under the finger, or this test shows nothing');
});

test('a double tap in Wrap up the season never answers the next question', { timeout: 60000 }, async (t) => {
  const { page, errors, rounds, row, title, tap } = await settings(t); const n = await rounds();
  await tap(...middle(await row('#set-wrap'))); await page.locator('#ask').waitFor(); await page.waitForTimeout(700);
  const skip = middle(await page.locator('#ask-btns button', { hasText: 'Skip the backup' }).boundingBox());
  // The next question's red button is moved to the finger: words and phones differ, so the place must not matter.
  await page.addStyleTag({ content: '#ask-btns .danger { position: fixed; z-index: 9; left: ' + (skip[0] - 60) + 'px; top: ' + (skip[1] - 22) + 'px; width: 120px; }' });
  await tap(...skip); await page.waitForFunction(() => document.querySelector('#ask-title').textContent === 'Clear this device?');
  assert.equal(await under(page, skip), 'Clear this device'); await tap(...skip); await page.waitForTimeout(150);
  assert.equal(await rounds(), n); assert.equal(await title(), 'Clear this device?'); assert.deepEqual(errors, []);
});

// Why: a second tap is seldom at the same point, a busy page hands over both taps late, and a hurried judge taps on.
test('a second tap 40 px away, two taps on a busy page and a row of quick taps delete nothing', { timeout: 60000 }, async (t) => {
  const hurry = {
    '40 px to the left': async (s, x, y) => { await s.finger(x, y); await wait(150); await s.finger(x - 40, y); },
    'the page is busy before the question opens': async (s, x, y) => { s.page.evaluate(() => { setTimeout(() => { const from = performance.now(); while (performance.now() - from < 600); }); }); await wait(60); await s.finger(x, y); await wait(120); await s.finger(x, y); },
    'the page is busy after the question opened': async (s, x, y) => {
      await s.page.evaluate(() => { new MutationObserver((l, o) => { if (document.querySelector('#ask').hidden) return; o.disconnect(); setTimeout(() => { const from = performance.now(); while (performance.now() - from < 800); }); }).observe(document.querySelector('#ask'), { attributes: true }); });
      await s.finger(x, y); await wait(170); await s.finger(x, y);
    },
    'a long press by mouse, then a quick second one': async (s, x, y) => { await s.page.mouse.move(x, y); await s.page.mouse.down(); await wait(1300); await s.page.mouse.up(); await wait(150); await s.page.mouse.click(x, y); },
    'six quick taps': async (s, x, y) => { for (let i = 0; i < 6; i++) { await s.finger(x, y); await wait(170); } },
  };
  for (const [name, act] of Object.entries(hurry)) {
    const s = await settings(t), n = await s.rounds(), b = await s.row('#set-clear'); assert.ok(n > 0);
    await act(s, b.x + b.width * 0.75, b.y + b.height / 2); await wait(300); await s.page.evaluate(() => 0); await wait(200);
    assert.equal(await s.rounds(), n, name); assert.equal(await s.title(), 'Clear this device?', name); assert.deepEqual(s.errors, []);
  }
});

// Why: the pause must never cost a judge a press that they mean.
test('a question takes a press elsewhere at once, in the same spot after 0.6 s, and from the keyboard at once', { timeout: 60000 }, async (t) => {
  const { page, errors, rounds, row, title, tap } = await settings(t); const n = await rounds();
  const open = async () => { const b = await row('#set-clear'), at = [b.x + b.width * 0.75, b.y + b.height / 2]; await tap(...at); await page.locator('#ask').waitFor(); return at; };
  const cancel = page.locator('#ask-btns button', { hasText: 'Cancel' });
  let at = await open(); const c = middle(await cancel.boundingBox()); assert.ok(Math.hypot(c[0] - at[0], c[1] - at[1]) > 48);
  await tap(...c); await page.locator('#ask').waitFor({ state: 'hidden' }); assert.equal(await rounds(), n, 'Cancel at once');
  // The question is closed: the row under the finger works again at once, after Cancel and after Esc.
  await tap(...at); await page.locator('#ask').waitFor({ timeout: 3000 }); await page.keyboard.press('Escape'); await page.locator('#ask').waitFor({ state: 'hidden' });
  await tap(...at); await page.locator('#ask').waitFor({ timeout: 3000 }); await tap(...c); await page.locator('#ask').waitFor({ state: 'hidden' });
  await page.waitForTimeout(700); await open(); await cancel.focus(); await page.keyboard.press('Enter'); await page.locator('#ask').waitFor({ state: 'hidden' });
  await page.waitForTimeout(700); await open(); await cancel.evaluate((x) => x.click()); await page.locator('#ask').waitFor({ state: 'hidden' }); // a screen reader's press has no pointer
  // Opened by a key: nothing is held, not even where the last tap was.
  await page.locator('#set-clear').focus(); await page.keyboard.press('Enter'); await page.locator('#ask').waitFor(); await tap(...middle(await cancel.boundingBox())); await page.locator('#ask').waitFor({ state: 'hidden' });
  await page.waitForTimeout(700); at = await open(); assert.equal(await under(page, at), 'Clear this device');
  await page.waitForTimeout(700); await tap(...at); await page.waitForFunction(() => !JSON.parse(localStorage.getItem('tabulaEvents.rooms.v1') || '[]').length); assert.equal(await title(), ''); assert.deepEqual(errors, []);
});

// Why: the pause compares the time of a press with the page's clock. Where the two do not agree, the button must not stay
// blocked, and the second tap must still be held.
test('a browser whose press times are a minute off holds the second tap and blocks nothing later', { timeout: 60000 }, async (t) => {
  for (const off of [-60000, 60000]) {
    const { page, errors, rounds, row, title, tap } = await settings(t), n = await rounds(); assert.ok(n > 0);
    await page.evaluate((ms) => { const real = Object.getOwnPropertyDescriptor(Event.prototype, 'timeStamp').get; Object.defineProperty(Event.prototype, 'timeStamp', { configurable: true, get() { return real.call(this) + ms; } }); }, off);
    const b = await row('#set-clear'), at = [b.x + b.width * 0.75, b.y + b.height / 2];
    await tap(...at); await page.locator('#ask').waitFor(); assert.equal(await under(page, at), 'Clear this device');
    await tap(...at); await page.waitForTimeout(150); assert.equal(await rounds(), n, `second tap, ${off}`); assert.equal(await title(), 'Clear this device?');
    await page.waitForTimeout(700); await tap(...at);
    await page.waitForFunction(() => !JSON.parse(localStorage.getItem('tabulaEvents.rooms.v1') || '[]').length, null, { timeout: 5000 }); assert.deepEqual(errors, []);
  }
});
