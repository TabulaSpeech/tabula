// Why: a stopped run lost on reload or on a tap away is practice the student cannot get back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, extname } from 'node:path';
import { build } from '../build-events.mjs';
import { PRACTICE_KEY } from './practice/practice-api.js';
import { DRAFT_KEY } from './practice/practice-draft.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const HOST = 'https://events.tabulaspeech.dev';
const SEED_PAGE = '/__practice-leave-seed';
const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };

let out = null;
let temp = null;
async function fixture(t) {
  if (!out) { temp = mkdtempSync(join(tmpdir(), 'events-practice-leave-')); out = build(join(temp, 'build')); }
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
  t.after(() => browser.close());
  const page = await context.newPage();
  await page.clock.install({ time: new Date().setHours(12, 0, 0, 0) });
  await page.goto(HOST + SEED_PAGE);
  await page.evaluate(() => localStorage.clear());
  return { page, errors };
}
test.after(() => { if (temp) rmSync(temp, { recursive: true, force: true }); });

async function open(page, hash, width) {
  if (width) await page.setViewportSize({ width, height: 844 });
  await page.goto('about:blank');
  await page.goto(HOST + '/' + hash);
  await page.locator('html[data-ready="true"]').waitFor();
}
const screen = (page) => page.locator('#screen');
const btn = (page, name) => screen(page).getByRole('button', { name, exact: true });
const draftOf = (page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k)), DRAFT_KEY);
const runsOf = (page) => page.evaluate((k) => (JSON.parse(localStorage.getItem(k) || 'null') || { runs: [] }).runs.length, PRACTICE_KEY);
const leaveAsk = (page) => page.getByRole('alertdialog', { name: 'Save this run?' });
const anyAsk = (page) => page.locator('#ask:not([hidden])');
// Go to a hash the way a link does, then let the queued ask (one task later) run on the fake clock.
async function go(page, hash) {
  await page.evaluate((h) => { location.hash = h; }, hash);
  await page.clock.runFor(50);
}
async function stoppedRun(page, sec) {
  await btn(page, 'Start').click();
  await page.clock.runFor(sec * 1000);
  await btn(page, 'Stop').click();
}
// The error colour as the page computes it, and every element under a root that shows it (text, fill or border).
const errorTinted = (page, root) => page.evaluate((sel) => {
  const probe = document.createElement('span');
  probe.style.color = 'var(--error)';
  document.body.append(probe);
  const err = getComputedStyle(probe).color;
  probe.remove();
  const out = [];
  for (const el of document.querySelectorAll(sel + ', ' + sel + ' *')) {
    if (!el.checkVisibility()) continue;
    const cs = getComputedStyle(el);
    const hit = [cs.backgroundColor, cs.borderTopColor, el.childElementCount === 0 && el.textContent.trim() ? cs.color : ''].some((c) => c === err);
    if (hit) out.push(el.id || el.className || el.tagName);
  }
  return out;
}, root);

for (const width of [390, 1280]) {
  test(`practice leave at ${width} px: a stopped run stays after a reload, and leaving asks "Save this run?"`, { timeout: 180000 }, async (t) => {
    const { page, errors } = await fixture(t);
    await open(page, '#/practice/hi', width);
    await page.locator('#pr-timer').waitFor();
    // A limit of the student's own, kept through Save run.
    await screen(page).locator('[data-pr="event"]').click();
    await page.locator('#pr-limit').fill('7:00');
    await page.getByRole('button', { name: 'Set limit' }).click();

    // Start, 20 s, Stop, a note, reload: the run is still there.
    await stoppedRun(page, 20);
    await screen(page).getByRole('textbox', { name: 'Note' }).fill('Slow the ending');
    await page.reload();
    await page.locator('html[data-ready="true"]').waitFor();
    await page.locator('#pr-timer').waitFor();
    assert.equal(await page.locator('#pr-word').innerText(), 'Stopped');
    assert.equal(await page.locator('#pr-digits').innerText(), '0:20');
    assert.equal(await screen(page).getByRole('textbox', { name: 'Note' }).inputValue(), 'Slow the ending');
    assert.equal(await btn(page, 'Save run').isVisible(), true);

    // Leave for Practice home: the ask. Cancel goes back to the room, and the draft stays.
    await go(page, '#/practice');
    await leaveAsk(page).waitFor();
    assert.match(await leaveAsk(page).innerText(), /Stays on this device\./);
    await leaveAsk(page).getByRole('button', { name: 'Cancel' }).click();
    await page.waitForFunction(() => location.hash === '#/practice/hi');
    await page.locator('#pr-timer').waitFor();
    assert.equal(await page.locator('#pr-digits').innerText(), '0:20');
    assert.equal((await draftOf(page)).timing.usedMs, 20000);
    assert.equal(await runsOf(page), 0);

    // Esc on the ask is Cancel: back to the room, the draft kept.
    await go(page, '#/practice');
    await leaveAsk(page).waitFor();
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => location.hash === '#/practice/hi');
    await page.locator('#pr-timer').waitFor();
    assert.equal((await draftOf(page)).timing.usedMs, 20000);

    // A save the device refuses: the error toast, the draft kept, the address not touched.
    await go(page, '#/practice');
    await page.evaluate((k) => { const set = Storage.prototype.setItem; Storage.prototype.setItem = function (key, v) { if (key === k) throw new Error('full'); return set.call(this, key, v); }; window.__unblock = () => { Storage.prototype.setItem = set; }; }, PRACTICE_KEY);
    await leaveAsk(page).getByRole('button', { name: 'Save run' }).click();
    await page.locator('#toasts').getByText('The run was not saved. The device storage is full or blocked.').waitFor();
    await page.evaluate(() => window.__unblock());
    assert.equal(await runsOf(page), 0);
    assert.equal((await draftOf(page)).timing.usedMs, 20000);
    assert.equal(await page.evaluate(() => location.hash), '#/practice');

    // A cleaned address ("#/practice/" becomes "#/practice") still asks.
    await open(page, '#/practice/hi');
    await page.locator('#pr-timer').waitFor();
    await go(page, '#/practice/');
    await leaveAsk(page).waitFor();
    // Save run: one more run, no time in the draft, the limit kept; the focus stays on the page.
    await leaveAsk(page).getByRole('button', { name: 'Save run' }).click();
    await page.locator('#toasts').getByText('Run saved.').waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.id), 'screen-title', 'the focus goes to the title of the redrawn page');
    assert.equal(await runsOf(page), 1);
    let d = await draftOf(page);
    assert.equal(d.timing.usedMs, 0);
    assert.equal(d.note, '');
    assert.equal(d.customLimit, 420);
    assert.equal(page.url().endsWith('#/practice'), true);
    assert.match(await screen(page).innerText(), /0:20/, 'Practice home shows the new run');

    // The next run: Discard adds no run; Undo brings the draft back.
    await open(page, '#/practice/hi');
    await page.locator('#pr-timer').waitFor();
    await stoppedRun(page, 5);
    await go(page, '#/practice');
    await leaveAsk(page).getByRole('button', { name: 'Discard' }).click();
    await page.locator('#toasts').getByText('Run discarded.').waitFor();
    assert.equal(await runsOf(page), 1);
    assert.equal((await draftOf(page)).timing.usedMs, 0);
    await page.locator('#toasts').getByRole('button', { name: 'Undo: discard run' }).click();
    d = await draftOf(page);
    assert.equal(d.timing.usedMs, 5000);
    assert.equal(d.customLimit, 420);

    // The waiting view (another tab holds the data) marks the page: no ask over it.
    await open(page, '#/practice/hi');
    await page.locator('#pr-timer').waitFor();
    await page.evaluate(() => { document.documentElement.dataset.writer = 'waiting'; location.hash = '#/practice'; });
    await page.clock.runFor(200);
    assert.equal(await anyAsk(page).count(), 0, 'no ask over the waiting view');
    await page.evaluate(() => { document.documentElement.dataset.writer = 'held'; });
    assert.equal((await draftOf(page)).timing.usedMs, 5000);

    // The header link My day asks too (on a phone the header link may sit in a menu: follow its address).
    await open(page, '#/practice/hi');
    await page.locator('#pr-timer').waitFor();
    const myday = page.locator('#nav-myday');
    if (await myday.isVisible()) await myday.click(); else await go(page, await myday.getAttribute('href'));
    await page.clock.runFor(50);
    await leaveAsk(page).waitFor();
    await leaveAsk(page).getByRole('button', { name: 'Cancel' }).click();
    await page.waitForFunction(() => location.hash === '#/practice/hi');
    await page.locator('#pr-timer').waitFor();

    // Back while the ask is open: the ask closes, the address is not forced to the room, and the draft stays.
    await go(page, '#/practice');
    await leaveAsk(page).waitFor();
    await page.goBack();
    await page.clock.runFor(50);
    await page.waitForFunction(() => location.hash === '#/practice/hi');
    assert.equal(await anyAsk(page).count(), 0, 'Back closes the ask');
    assert.equal((await draftOf(page)).timing.usedMs, 5000);
    // An address that moves on while the ask is open (not to the room): the ask goes and the address stays.
    await go(page, '#/practice');
    await leaveAsk(page).waitFor();
    await page.evaluate(() => { location.hash = '#/practice/runs'; });
    await page.clock.runFor(200);
    assert.equal(await anyAsk(page).count(), 0);
    assert.equal(await page.evaluate(() => location.hash), '#/practice/runs', 'the address is not forced to the room');
    assert.equal((await draftOf(page)).timing.usedMs, 5000);
    assert.equal(await runsOf(page), 1);

    // Room to another room: one ask only, with the old title.
    await open(page, '#/practice/hi');
    await page.locator('#pr-timer').waitFor();
    await go(page, '#/practice/oo');
    await page.clock.runFor(500);
    const roomAsk = page.getByRole('alertdialog', { name: 'Save or discard the run for HI?' });
    await roomAsk.waitFor();
    assert.equal(await leaveAsk(page).count(), 0);
    await roomAsk.getByRole('button', { name: 'Cancel' }).click();
    await page.waitForFunction(() => location.hash === '#/practice/hi');
    await page.locator('#pr-timer').waitFor();
    await page.clock.runFor(500);
    assert.equal(await anyAsk(page).count(), 0, 'no second ask after Cancel');

    // A running clock: leave with no ask (the clock runs on).
    await btn(page, 'Save run').click();
    await btn(page, 'Start').click();
    await page.clock.runFor(3000);
    await go(page, '#/practice');
    await page.clock.runFor(500);
    assert.equal(await anyAsk(page).count(), 0, 'no ask while the clock runs');
    assert.ok((await draftOf(page)).timing.run, 'the clock runs on');
    assert.deepEqual(errors, []);
  });

  test(`practice over time at ${width} px: only the digits tint; no grace in the track labels`, { timeout: 180000 }, async (t) => {
    const { page, errors } = await fixture(t);
    await open(page, '#/practice/hi', width);
    await page.locator('#pr-timer').waitFor();
    await btn(page, 'Start').click();
    await page.clock.runFor(11 * 60 * 1000);
    assert.equal(await page.locator('#pr-sub').innerText(), 'of 10:00');
    assert.deepEqual(await errorTinted(page, '#pr-card'), ['pr-digits']);
    assert.deepEqual(await errorTinted(page, '#pr-track'), []);
    assert.equal(await page.locator('#pr-track .track-zone.z-over, #pr-track .track-zone.z-grace').count(), 0);
    assert.doesNotMatch(await page.locator('#pr-track .track-img').getAttribute('aria-label'), /grace/i);
    assert.match(await page.locator('#pr-track .track-img').getAttribute('aria-label'), /1:00 over the limit/);
    // The sticky bar: on a phone it shows once the card scrolls away; on a laptop it stays hidden.
    await page.evaluate(() => { document.body.style.paddingBottom = '2000px'; window.scrollTo(0, 1200); });
    await page.clock.runFor(500);
    if (width < 820) {
      await page.locator('#pr-mini.is-on').waitFor();
      assert.deepEqual(await errorTinted(page, '#pr-mini'), ['pr-mini-digits']);
    } else assert.equal(await page.locator('#pr-mini').isVisible(), false, 'no sticky bar on a laptop');
    await page.evaluate(() => { document.body.style.paddingBottom = ''; window.scrollTo(0, 0); });
    // The speaker view: neutral, the digits alone tinted, "Over time" in words.
    await screen(page).getByRole('button', { name: 'Practice options' }).click();
    await page.getByRole('menuitem', { name: 'Speaker view', exact: true }).click();
    const sv = page.locator('.speaker-view');
    await sv.waitFor();
    await page.clock.runFor(1000);
    assert.match(await sv.getAttribute('class'), /stage-practice-over/);
    assert.deepEqual(await errorTinted(page, '.speaker-view'), ['sv-digits']);
    assert.match(await page.locator('#sv-phase').innerText(), /Over time/);
    assert.equal(await page.locator('#sv-sub').innerText(), 'of 10:00');
    assert.doesNotMatch(await page.locator('#sv-track .track-img').getAttribute('aria-label'), /grace/i);
    assert.doesNotMatch(await sv.innerText(), /grace/i);
    assert.deepEqual(errors, []);
  });
}
