// Why: a clock that goes off screen on a laptop, or a link that leaves the room, breaks a live round.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, extname } from 'node:path';
import { build } from '../build-events.mjs';
import { loadEventData } from './js/data.js';
import { densitySeed } from './density-seed.mjs';
import { createRoom } from './js/room.js';
import { ROOMS_KEY } from './js/store.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const HOST = 'https://events.tabulaspeech.dev';
const SEED_PAGE = '/__laptop-clock-seed';
const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const DATA = await loadEventData(async (p) => JSON.parse(readFileSync(new URL(p, import.meta.url))));

// The density seed, plus one elim extemp room with cross-ex on (elim-large: cross-ex 2:00). Built here, not in the
// seed, so the density counts do not move.
function seedOf(now) {
  const seed = densitySeed(DATA, now);
  let n = 0;
  const cx = createRoom({ event: DATA.events.get('ix'), profile: DATA.profiles.get('elim-large'), level: 'elim', tournament: 'Example Invitational', round: 'Final',
    entries: [['A12', 'Example Speaker One'], ['B07', 'Example Speaker Two'], ['C31', 'Example Speaker Three']].map(([code, name]) => ({ code, name })),
    now: now - 10 * 60000, makeId: (p) => p + 'lclk' + (++n) });
  const storage = Object.assign({}, seed.storage, { [ROOMS_KEY]: [...seed.storage[ROOMS_KEY], cx] });
  const screens = [...seed.screens, { name: 'room-cx', hash: '#/round/' + cx.id + '/judge', ready: '#timer-card' }];
  return { storage, screens };
}

async function fixture(t) {
  const temp = mkdtempSync(join(tmpdir(), 'events-laptop-clock-'));
  const out = build(join(temp, 'build'));
  const browser = await chromium.launch();
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const errors = [];
  context.on('page', (page) => {
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  });
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== HOST) return route.fulfill({ contentType: 'text/html', body: '<h1>Elsewhere</h1>' });
    if (url.pathname === '/api/v1/me/capabilities') return route.fulfill({ status: 200, json: {} }); // CHANGED: the page asks this at each start (AI is off without it); this answer allows nothing
    if (url.pathname === '/api/v1/meets') return route.fulfill({ contentType: 'text/html', body: readFileSync(join(out, 'index.html')) }); // CHANGED: a page asks this too (assigned rounds are on); the address has no such call yet and gives the page
    if (url.pathname === SEED_PAGE) return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>seed</title>' });
    const file = join(out, url.pathname === '/' ? 'index.html' : url.pathname);
    if (!existsSync(file)) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ contentType: MIME[extname(file)] || 'application/octet-stream', body: readFileSync(file) });
  });
  t.after(async () => { await browser.close(); rmSync(temp, { recursive: true, force: true }); });
  const page = await context.newPage();
  const now = new Date().setHours(12, 0, 0, 0);
  await page.clock.install({ time: now });
  const seed = seedOf(now);
  return { page, errors, storage: seed.storage, screen: (name) => seed.screens.find((s) => s.name === name) };
}

async function open(f, name, width, height, scheme) {
  const { page, storage, screen } = f;
  await page.emulateMedia({ colorScheme: scheme || 'light' });
  await page.setViewportSize({ width, height });
  await page.goto(HOST + SEED_PAGE);
  await page.evaluate((items) => { localStorage.clear(); for (const [k, v] of Object.entries(items)) localStorage.setItem(k, JSON.stringify(v)); }, storage);
  await page.goto('about:blank');
  await page.goto(HOST + '/' + screen(name).hash);
  await page.locator('html[data-ready="true"]').waitFor();
  await page.locator(screen(name).ready).first().waitFor();
}

// Screens for the review, only when asked: EVENTS_CLOCK_EVIDENCE=<folder>.
async function shot(page, name) {
  if (!process.env.EVENTS_CLOCK_EVIDENCE) return;
  mkdirSync(process.env.EVENTS_CLOCK_EVIDENCE, { recursive: true });
  await page.waitForTimeout(400); // the menu's open animation runs on the real clock
  await page.screenshot({ path: join(process.env.EVENTS_CLOCK_EVIDENCE, name + '.png') });
}

const box = (page, sel) => page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width }; }, sel);
const noSideScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
// Scroll until the big card is above the top of the window, then wait for the bar.
async function scrollPastCard(page) {
  await page.evaluate(() => { const r = document.querySelector('#timer-card').getBoundingClientRect(); window.scrollBy(0, r.bottom + 40); });
  await page.locator('#timer-mini.is-on').waitFor({ state: 'visible' });
}
async function edgesMatch(page, label) {
  // placeBar runs from a ResizeObserver, so in the next real frame. CHANGED: this waited for two requestAnimationFrame
  // calls, but the installed clock makes those timers: on a busy computer both came before any real frame. Now it waits
  // until the edges match, for 2 seconds at most; a bar that never follows still fails below.
  await page.waitForFunction(() => {
    const [bar, stage] = ['#timer-mini', '#stage'].map((s) => document.querySelector(s).getBoundingClientRect());
    return Math.abs(bar.left - stage.left) <= 1 && Math.abs(bar.right - stage.right) <= 1;
  }, null, { timeout: 2000, polling: 20 }).catch((e) => { if (e.name !== 'TimeoutError') throw e; });
  const bar = await box(page, '#timer-mini');
  const stage = await box(page, '#stage');
  assert.ok(Math.abs(bar.left - stage.left) <= 1, `${label}: left ${bar.left} vs ${stage.left}`);
  assert.ok(Math.abs(bar.right - stage.right) <= 1, `${label}: right ${bar.right} vs ${stage.right}`);
  assert.ok(bar.top >= 0, `${label}: top ${bar.top}`);
}
// The labels of the open menu. A late scroll after a redraw closes a menu (core/menu.js); then it is opened again.
const TRIGGER = { 'Room options': '#room-more', Help: '#help-btn' };
async function menuLabels(page, name) {
  for (let i = 0; i < 3; i++) {
    const m = page.getByRole('menu', { name });
    if (await m.count()) {
      const labels = await m.locator('.menu-label').allTextContents();
      if (labels.length) return labels;
    }
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    if (!(await m.count())) await page.locator(TRIGGER[name]).click();
    await m.waitFor();
  }
  return page.getByRole('menu', { name }).locator('.menu-label').allTextContents();
}

test('laptop: the small clock stays at the top of the right pane while the judge types; it ticks, clears the caret and follows the pane', { timeout: 180000 }, async (t) => {
  const f = await fixture(t);
  const { page } = f;
  for (const scheme of ['light', 'dark']) {
    await open(f, 'room', 1280, 800, scheme);
    assert.equal(await page.locator('#timer-mini').isVisible(), false, `${scheme}: no bar on load`);
    await page.locator('#timer-box .timer-go').click(); // Start
    await page.clock.runFor(1000);
    await scrollPastCard(page);
    await page.locator('#notes').focus();
    await page.locator('#notes').press('End');
    for (let i = 1; i <= 12; i++) await page.keyboard.type(`Line ${i} of the comment.\n`);
    const bar = page.locator('#timer-mini.is-on');
    assert.equal(await bar.isVisible(), true, `${scheme}: the bar shows while typing`);
    await edgesMatch(page, `${scheme} 1280`);
    const before = await page.locator('#tm-digits').textContent();
    await page.clock.runFor(2000);
    assert.notEqual(await page.locator('#tm-digits').textContent(), before, `${scheme}: the bar ticks`);
    // The typed line sits below the bar: the caret is not under it.
    const caret = await page.evaluate(() => { const n = document.querySelector('#notes'); const r = n.getBoundingClientRect(); const lh = parseFloat(getComputedStyle(n).lineHeight) || 20; return r.bottom - lh; });
    const barBox = await box(page, '#timer-mini');
    assert.ok(caret >= barBox.bottom, `${scheme}: the last line (${caret}) is at or below the bar (${barBox.bottom})`);
    // Put the box's top under the bar, then jump to the beginning. The page must scroll the caret into view below
    // the bar (scroll-padding-top), not under it.
    // Room below the page, so the box's top can scroll up under the bar (the page ends close below the comment box).
    await page.evaluate(() => { document.body.style.paddingBottom = '100vh'; const r = document.querySelector('#notes').getBoundingClientRect(); window.scrollBy(0, r.top - 10); });
    assert.ok((await box(page, '#notes')).top < 20, 'the box top is under the bar before the jump');
    await page.locator('#timer-mini.is-on').waitFor({ state: 'visible' });
    // Chromium on macOS leaves the insertion point at the end on Control+Home.
    const startKey = process.platform === 'darwin' ? 'Meta+ArrowUp' : 'Control+Home';
    const notes = page.locator('#notes');
    assert.ok(await notes.evaluate(n => n.selectionStart > 0), 'the caret starts away from the first character');
    await page.keyboard.press(startKey);
    const first = await notes.evaluate(n => ({
      start: n.selectionStart, end: n.selectionEnd, focused: n === document.activeElement,
      top: n.getBoundingClientRect().top + parseFloat(getComputedStyle(n).paddingTop) - n.scrollTop,
    }));
    assert.ok(first.focused && first.start === 0 && first.end === 0, startKey + ' moved the caret to the first character');
    assert.equal(await bar.isVisible(), true, 'the clock stays visible after the jump');
    assert.ok(first.top >= (await box(page, '#timer-mini')).bottom, `${scheme}: the first line (${first.top}) is below the bar after ${startKey}`);
    assert.ok(first.top < page.viewportSize().height, 'the first line is on screen');
    await page.evaluate(() => { document.body.style.paddingBottom = ''; });
    assert.equal(await noSideScroll(page), true, `${scheme}: no sideways scroll`);
    await shot(page, `clock-typing-1280-${scheme}`);

    // The pane changes width (a narrower roster column; a wide screen has no roster toggle): the bar follows.
    await page.evaluate(() => { document.querySelector('.room-grid').style.gridTemplateColumns = '200px minmax(0, 1fr)'; });
    await edgesMatch(page, `${scheme} roster column`);
    await page.evaluate(() => { document.querySelector('.room-grid').style.gridTemplateColumns = ''; });
    await edgesMatch(page, `${scheme} roster column back`);
    // A narrower window.
    await page.setViewportSize({ width: 1024, height: 768 });
    await scrollPastCard(page);
    await edgesMatch(page, `${scheme} 1024`);
    await shot(page, `clock-typing-1024-${scheme}`);
    // A window wider than the page's widest layout moves the pane without changing its width.
    await page.setViewportSize({ width: 1440, height: 800 });
    await scrollPastCard(page);
    await edgesMatch(page, `${scheme} 1440`);
    await page.setViewportSize({ width: 1280, height: 800 });
    await scrollPastCard(page);

    // Stop in the bar stops the clock.
    await page.locator('#timer-mini.is-on [data-tact="startstop"]').click();
    assert.match(await page.locator('#timer-word').textContent(), /^Done /, `${scheme}: Stop in the bar stopped the clock`);
    const stopped = await page.locator('#tm-digits').textContent();
    await page.clock.runFor(2000);
    assert.equal(await page.locator('#tm-digits').textContent(), stopped, `${scheme}: nothing ticks after Stop`);
    // Back at the top the bar hides.
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForFunction(() => !document.querySelector('#timer-mini').classList.contains('is-on'));
    assert.equal(await page.locator('#timer-mini').isVisible(), false, `${scheme}: the bar hides at the top`);
  }

  // At 390 px the bar is unchanged: full width across the top, from app.css.
  await open(f, 'room', 390, 844);
  await page.locator('#timer-box .timer-go').click();
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.locator('#timer-mini.is-on').waitFor({ state: 'visible' });
  const phone = await box(page, '#timer-mini');
  assert.equal(phone.left, 0);
  assert.equal(phone.top, 0);
  assert.equal(Math.round(phone.width), await page.evaluate(() => document.documentElement.clientWidth));
  assert.equal(await page.evaluate(() => document.querySelector('#timer-mini').style.getPropertyValue('--tm-left')), '', 'no pane position on a phone');
  assert.equal(await noSideScroll(page), true);
  await shot(page, 'clock-typing-390-light');
  assert.deepEqual(f.errors, []);
});

test('cross-ex: the bar shows the cross-ex clock, with no buttons, and stays on while it ticks', { timeout: 120000 }, async (t) => {
  const f = await fixture(t);
  const { page } = f;
  for (const [width, height, scheme] of [[1280, 800, 'light'], [1024, 768, 'dark'], [390, 844, 'dark']]) {
    await open(f, 'room-cx', width, height, scheme);
    await page.locator('#timer-box .timer-go').click(); // Start the speech
    await page.clock.runFor(5000);
    await page.locator('#timer-box [data-key="startstop"]').click(); // Stop it
    await page.locator('#crossex [data-cxact="startstop"]').click(); // Start cross-ex
    await page.clock.runFor(1000);
    if (width > 820) await scrollPastCard(page);
    else { await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight)); await page.locator('#timer-mini.is-on').waitFor({ state: 'visible' }); }
    const bar = page.locator('#timer-mini');
    assert.equal(await page.locator('#tm-word').textContent(), 'Cross-ex', `${width}: the word`);
    assert.equal(await bar.evaluate((n) => n.classList.contains('is-cx')), true);
    assert.equal(await page.locator('#timer-mini .b').evaluateAll((bs) => bs.filter((b) => b.checkVisibility()).length), 0, `${width}: no visible button in the bar`);
    let digits = await page.locator('#tm-digits').textContent();
    assert.match(digits, /\/ 2:00$/, `${width}: the cross-ex digits`);
    for (let i = 0; i < 3; i++) {
      await page.clock.runFor(1000);
      assert.equal(await bar.evaluate((n) => n.classList.contains('is-on')), true, `${width}: is-on stays on, tick ${i + 1}`);
      const next = await page.locator('#tm-digits').textContent();
      assert.notEqual(next, digits, `${width}: the digits change, tick ${i + 1}`);
      digits = next;
    }
    assert.equal(await page.locator('#tm-digits').textContent(), await page.locator('#cx-digits').textContent(), `${width}: the same digits as the cross-ex block`);
    if (width > 820) await edgesMatch(page, `cross-ex ${width}`);
    else assert.equal((await box(page, '#timer-mini')).left, 0);
    assert.equal(await noSideScroll(page), true);
    await shot(page, `clock-crossex-${width}-${scheme}`);
    if (width === 1280) {
      // A reload while cross-ex runs: the bar shows the cross-ex clock at once.
      await page.reload();
      await page.locator('#timer-card').waitFor();
      await scrollPastCard(page);
      assert.equal(await page.locator('#tm-word').textContent(), 'Cross-ex', 'after a reload');
      assert.equal(await bar.evaluate((n) => n.classList.contains('is-cx')), true, 'is-cx after a reload');
      // Over the 2:00 limit: the error tint and the word say so.
      await page.clock.runFor(121000);
      assert.equal(await bar.evaluate((n) => n.classList.contains('stage-over') && !n.classList.contains('stage-speaking') && n.classList.contains('is-on')), true, 'over: stage-over, still on');
      assert.equal(await page.locator('#tm-word').textContent(), 'Cross-ex over');
      await shot(page, `clock-crossex-over-1280-${scheme}`);
    }
    // Stop cross-ex in its own block: the bar goes back to the speech.
    await page.locator('#crossex [data-cxact="startstop"]').click();
    await page.waitForFunction(() => !document.querySelector('#timer-mini').classList.contains('is-cx'));
    assert.match(await page.locator('#tm-word').textContent(), /^Done /);
  }
  assert.deepEqual(f.errors, []);
});

test('menus: no "About this event" and no "Guide for this event" while a clock runs in the room; both come back after Stop', { timeout: 120000 }, async (t) => {
  const f = await fixture(t);
  const { page } = f;
  for (const [width, height, scheme] of [[1280, 800, 'light'], [1024, 768, 'dark'], [390, 844, 'light'], [390, 844, 'dark']]) {
    await open(f, 'room', width, height, scheme);
    const hash = await page.evaluate(() => location.hash);
    await page.locator('#timer-box .timer-go').click(); // Start
    await page.locator('#room-more').click();
    assert.equal((await menuLabels(page, 'Room options')).includes('About this event'), false, `${width}: no About while the clock runs`);
    await shot(page, `menu-room-running-${width}-${scheme}`);
    await page.keyboard.press('Escape');
    await page.locator('#help-btn').click();
    assert.equal((await menuLabels(page, 'Help')).includes('Guide for this event'), false, `${width}: no Guide while the clock runs`);
    await shot(page, `menu-help-running-${width}-${scheme}`);
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => location.hash), hash);
    // Stop: both come back.
    await page.locator('#timer-box [data-key="startstop"]').click();
    await page.locator('#room-more').click();
    assert.equal((await menuLabels(page, 'Room options')).includes('About this event'), true, `${width}: About is back`);
    await page.keyboard.press('Escape');
    await page.locator('#help-btn').click();
    assert.equal((await menuLabels(page, 'Help'))[0], 'Guide for this event', `${width}: Guide is back, first`);
    await page.keyboard.press('Escape');
    assert.equal(await noSideScroll(page), true);
  }

  // A room menu opened before Start keeps its row. Start by key (Space, with the focus off the menu), then About:
  // the judge stays in the room and a toast says why.
  await open(f, 'room', 1280, 800);
  const hash = await page.evaluate(() => location.hash);
  await page.locator('#room-more').click();
  assert.equal((await menuLabels(page, 'Room options')).includes('About this event'), true);
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('Space');
  assert.notEqual(await page.locator('#timer-word').textContent(), 'Ready', 'Space started the clock');
  await page.getByRole('menuitem', { name: 'About this event' }).click();
  await page.getByText('Stop the clock first.').first().waitFor();
  assert.equal(await page.evaluate(() => location.hash), hash, 'still in the room');
  // The same for the Help menu's guide row.
  await open(f, 'room', 1280, 800);
  await page.locator('#help-btn').click();
  assert.equal((await menuLabels(page, 'Help'))[0], 'Guide for this event');
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('Space');
  assert.notEqual(await page.locator('#timer-word').textContent(), 'Ready', 'Space started the clock');
  await page.getByRole('menuitem', { name: 'Guide for this event' }).click();
  await page.getByText('Stop the clock first.').first().waitFor();
  assert.equal(await page.evaluate(() => location.hash), hash, 'still in the room after Guide');

  // A clock saved in another room does not hide the guide here.
  await open(f, 'room', 1280, 800);
  await page.locator('#timer-box .timer-go').click(); // the "room" round runs
  await page.goto('about:blank');
  await page.goto(HOST + '/' + f.screen('room-cx').hash);
  await page.locator('#timer-card').waitFor();
  await page.locator('#help-btn').click();
  assert.equal((await menuLabels(page, 'Help'))[0], 'Guide for this event', 'a run in another room keeps the guide');
  await page.keyboard.press('Escape');
  await page.locator('#room-more').click();
  assert.equal((await menuLabels(page, 'Room options')).includes('About this event'), true, 'a run in another room keeps About');
  assert.deepEqual(f.errors, []);
});

test('the Congress bar and the practice bar stay hidden on a wide screen', { timeout: 120000 }, async (t) => {
  const f = await fixture(t);
  const { page } = f;
  for (const scheme of ['light', 'dark']) {
    await open(f, 'congress', 1280, 800, scheme);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.clock.runFor(500);
    // Turn the bar on by hand, as its own screen does on a phone: on a wide screen it stays hidden.
    // The chamber draws its bar while a speech is live; with none live, add one the way congress/views.js draws it.
    await page.evaluate(() => { if (!document.querySelector('.cg-mini')) document.querySelector('.cg-screen').insertAdjacentHTML('beforeend', '<div class="timer-mini cg-mini" id="timer-mini"><span class="tm-word">Speaking</span><button class="b" type="button">Stop</button></div>'); });
    assert.equal(await page.evaluate(() => [...document.querySelectorAll('.cg-mini')].every((n) => { n.classList.add('is-on', 'is-cx'); return getComputedStyle(n).display === 'none'; })), true, `${scheme}: the Congress bar`);
    await open(f, 'practice-room', 1280, 800, scheme);
    assert.equal(await page.locator('#pr-mini').count(), 1, 'the practice screen has its bar');
    assert.equal(await page.evaluate(() => [...document.querySelectorAll('#pr-mini')].every((n) => { n.classList.add('is-on', 'is-cx'); return getComputedStyle(n).display === 'none'; })), true, `${scheme}: the practice bar`);
  }
  assert.deepEqual(f.errors, []);
});

// Why: a judge who reads with large text had to scroll sideways on a phone to see the cross-ex room.
test('cross-ex: the room fits a phone with text at 200%', { timeout: 60000 }, async (t) => {
  const f = await fixture(t);
  await f.page.addInitScript(() => addEventListener('DOMContentLoaded', () => { const css = getComputedStyle(document.documentElement); for (const n of [1, 2, 3, 4, 5]) { const now = css.getPropertyValue('--fs-' + n).trim(); if (now) document.documentElement.style.setProperty('--fs-' + n, 'calc(2 * ' + now + ')'); } }));
  for (const width of [320, 390]) {
    await open(f, 'room-cx', width, 800, 'light');
    await f.page.locator('#timer-box .timer-go').click(); await f.page.clock.runFor(5000);
    await f.page.locator('#timer-box [data-key="startstop"]').click(); await f.page.clock.runFor(1000); // cross-ex comes next
    const field = f.page.locator('#cx-school');
    assert.equal(await field.isVisible(), true);
    assert.equal(await f.page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, `at ${width}`);
  }
});
