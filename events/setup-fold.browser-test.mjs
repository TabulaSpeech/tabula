// Why: if Start scrolls away on a phone or Ctrl+Enter does nothing, a judge with a long paste cannot start the round quickly.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, extname } from 'node:path';
import { build } from '../build-events.mjs';
import { loadEventData } from './js/data.js';
import { densitySeed } from './density-seed.mjs';
import { ROOMS_KEY, CARDS_KEY } from './js/store.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const HOST = 'https://events.tabulaspeech.dev';
const SEED_PAGE = '/__setup-seed';
const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const DATA = await loadEventData(async (p) => JSON.parse(readFileSync(new URL(p, import.meta.url))));
const HEIGHT = 844;
const BUDGET = 8;
// A long paste: 12 lines (a header, 8 entries and three lines the parser leaves out or asks about).
const LONG = ['Round 2 Room 214', ...['A12 Ava', 'B07 Ben', 'C33 Cara', 'D41 Dev', 'E18 Eli', 'F22 Fay', 'G09 Gus', 'H30 Hana'], 'Judge: J. Doe', 'Posted 9:00', 'Good luck'].join('\n');
const SHORT = '1. A12\n2. B07\n3. C33';

// The control count of density.browser-test.mjs, copied (markControls is not exported there): the same selector and
// the same rules (visible, not inside a closed <details>, not clipped away), but without the shared app header
// (body > header), so a header change on another row does not move this count.
const CONTROLS = ['button', 'a[href]', 'input:not([type="hidden"])', 'select', 'textarea', 'summary', '[contenteditable=""]', '[contenteditable="true"]',
  ...['button', 'menuitem', 'tab', 'link', 'checkbox', 'radio', 'switch', 'combobox', 'slider', 'option'].map((r) => `[role="${r}"]`)].join(', ');
function countControls(selector) {
  const width = document.documentElement.clientWidth;
  const inClosedDetails = (el) => {
    for (let d = el.parentElement?.closest('details'); d; d = d.parentElement?.closest('details')) {
      if (d.open) continue;
      const summary = d.querySelector(':scope > summary');
      if (!summary || !summary.contains(el)) return true;
    }
    return false;
  };
  const reach = (el) => {
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return null;
    const r = el.getBoundingClientRect();
    if (r.width <= 1 || r.height <= 1) return null;
    let box = { l: r.left, r: r.right, t: r.top, b: r.bottom };
    let scroller = false;
    for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
      const cs = getComputedStyle(a);
      if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
      const ar = a.getBoundingClientRect();
      const clips = r.left < ar.left || r.right > ar.right || r.top < ar.top || r.bottom > ar.bottom;
      const scrolls = /auto|scroll/.test(cs.overflowX + cs.overflowY) && (a.scrollWidth > a.clientWidth || a.scrollHeight > a.clientHeight);
      if (clips && scrolls) scroller = true;
      box = { l: Math.max(box.l, ar.left), r: Math.min(box.r, ar.right), t: Math.max(box.t, ar.top), b: Math.min(box.b, ar.bottom) };
    }
    box = { l: Math.max(box.l, 0), r: Math.min(box.r, width), t: Math.max(box.t, -scrollY), b: box.b };
    const shown = Math.max(0, box.r - box.l) * Math.max(0, box.b - box.t);
    if (shown >= 0.5 * r.width * r.height) return 'seen';
    return scroller ? 'swipe' : null;
  };
  const counted = [];
  for (const el of document.querySelectorAll(selector)) {
    if (el.closest('body > header')) continue;
    if (el.closest('[aria-hidden="true"], [inert]') || inClosedDetails(el)) continue;
    if (counted.some((outer) => outer.contains(el))) continue;
    const drawnBy = /^(checkbox|radio)$/.test(el.type) && !reach(el) ? el.labels?.[0] : null;
    if (!reach(drawnBy || el)) continue;
    counted.push(el);
  }
  return counted.map((el) => el.id || el.tagName.toLowerCase() + (el.getAttribute('href') ? '[href="' + el.getAttribute('href') + '"]' : ''));
}

async function fixture(t) {
  const temp = mkdtempSync(join(tmpdir(), 'events-setup-fold-'));
  const out = build(join(temp, 'build'));
  const browser = await chromium.launch();
  const context = await browser.newContext({ serviceWorkers: 'block' });
  // CHANGED 2026-12-01 because the key hints ("Ctrl+K" vs "⌘K") and Ctrl+Enter follow the device: the page now always
  // reports a Linux platform, so this test gives the same result on a Mac as in CI. Old line: none (no pin).
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'platform', { get: () => 'Linux x86_64' });
    if ('userAgentData' in navigator) Object.defineProperty(navigator, 'userAgentData', { get: () => undefined });
  });
  const errors = [];
  context.on('page', (page) => {
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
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
  await page.clock.setFixedTime(now);
  const seed = densitySeed(DATA, now);
  const card = seed.screens.find((s) => s.name === 'setup-card');
  assert.ok(card, 'the density seed has the setup-card screen');
  // Seed (again) on a blank page of the same origin before the app runs, so each check starts from the same data.
  const reseed = async (storage = seed.storage) => {
    await page.goto('about:blank');
    await page.goto(HOST + SEED_PAGE);
    await page.evaluate((items) => { localStorage.clear(); for (const [k, v] of Object.entries(items)) localStorage.setItem(k, JSON.stringify(v)); }, storage);
  };
  const open = async (hash) => {
    await page.goto('about:blank');
    await page.goto(HOST + '/' + hash);
    await page.locator('html[data-ready="true"]').waitFor();
    await page.locator('#setup-paste').waitFor();
    await page.evaluate(() => navigator.storage?.persisted?.().catch(() => null));
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  };
  return { page, errors, reseed, open, seed, cardHash: card.hash };
}

const inView = (page) => page.locator('#setup-start').evaluate((el) => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.height > 0; });

test('setup: sticky Start on a phone, Ctrl+Enter starts, the event chip, the elim fold, and at most 8 controls', { timeout: 120000 }, async (t) => {
  const { page, errors, reseed, open, seed, cardHash } = await fixture(t);
  await reseed();

  await t.test('at 390 px Start stays in the view at the top and the bottom of a long page; at 1280 px it is inline', async () => {
    await page.setViewportSize({ width: 390, height: HEIGHT });
    await open('#/new/hi');
    await page.fill('#setup-paste', LONG);
    assert.ok(await page.evaluate(() => document.documentElement.scrollHeight > innerHeight * 1.5), 'the long paste makes the page scroll');
    await page.evaluate(() => scrollTo(0, 0));
    assert.equal(await inView(page), true, 'Start shows at the top of the page');
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    assert.equal(await inView(page), true, 'Start shows at the bottom of the page');
    assert.equal(await page.locator('#setup-form .setup-btns').evaluate((el) => getComputedStyle(el).position), 'sticky');
    assert.equal(await page.locator('#setup-err').evaluate((el) => el.closest('.setup-btns') !== null), true, 'the status line is in the bar');
    assert.notEqual(await page.locator('#setup-err').evaluate((el) => getComputedStyle(el).display), 'none', 'the empty status line stays rendered for screen readers');
    await page.setViewportSize({ width: 1280, height: HEIGHT });
    assert.equal(await page.locator('#setup-form .setup-btns').evaluate((el) => getComputedStyle(el).position), 'static');
  });

  await t.test('Ctrl+Enter in the paste box starts the room from #/new/hi and from #/start/<card>', async () => {
    await page.setViewportSize({ width: 1280, height: HEIGHT });
    for (const hash of ['#/new/hi', cardHash]) {
      await reseed();
      await open(hash);
      await page.fill('#setup-paste', SHORT);
      await page.focus('#setup-paste');
      await page.keyboard.press('Control+Enter');
      await page.waitForFunction(() => /^#\/round\//.test(location.hash), null, { timeout: 5000 });
      assert.match(new URL(page.url()).hash, /^#\/round\//, hash + ' opened the round');
      const rounds = await page.evaluate((k) => JSON.parse(localStorage.getItem(k) || '[]').length, ROOMS_KEY);
      assert.equal(rounds, seed.storage[ROOMS_KEY].length + 1, hash + ': exactly one round was saved');
    }
    await reseed();
  });

  await t.test('on #/start/<card> the chip says "HI · Humorous Interpretation" and Change shows the focused select', async () => {
    await page.setViewportSize({ width: 390, height: HEIGHT });
    await open(cardHash);
    assert.equal((await page.locator('#setup-event-chip .setup-chip').textContent()).trim(), 'HI · Humorous Interpretation');
    assert.equal(await page.locator('#setup-event').isVisible(), false);
    await page.getByRole('button', { name: 'Change event', exact: true }).click();
    assert.equal(await page.locator('#setup-event').isVisible(), true);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'setup-event');
    assert.equal(await page.locator('#setup-event-chip').isVisible(), false);
    assert.equal(await page.locator('#setup-event').inputValue(), 'hi');
  });

  await t.test('a pasted "Semifinal" opens the fold once, sets Elim in bold, and the fold stays closed after the judge closes it', async () => {
    await page.setViewportSize({ width: 1280, height: HEIGHT });
    await open('#/new/hi');
    assert.equal(await page.locator('#setup-more').evaluate((d) => d.open), false);
    await page.fill('#setup-paste', 'Semifinal Room 12\n' + SHORT);
    assert.equal(await page.locator('#setup-more').evaluate((d) => d.open), true, 'the fold opened');
    assert.equal(await page.locator('#setup-level').inputValue(), 'elim');
    assert.equal(await page.locator('#setup-more-value').textContent(), 'NSDA district rules · Elim · Only me');
    assert.equal(await page.locator('#setup-more-value').evaluate((el) => getComputedStyle(el).fontWeight), '600', 'bold, not a tint');
    await page.locator('#setup-more > summary').click();
    assert.equal(await page.locator('#setup-more').evaluate((d) => d.open), false);
    await page.focus('#setup-paste');
    await page.keyboard.press('End');
    await page.keyboard.type('4');
    assert.equal(await page.locator('#setup-more').evaluate((d) => d.open), false, 'it stays closed on the next keystroke');
    assert.equal(await page.locator('#setup-more-value').textContent(), 'NSDA district rules · Elim · Only me');
    // Typing an elim round by hand does the same: the summary never says "Prelim" under "Final".
    await open('#/new/hi');
    await page.fill('#setup-round', 'Final');
    assert.equal(await page.locator('#setup-level').inputValue(), 'elim');
    assert.equal(await page.locator('#setup-more-value').textContent(), 'NSDA district rules · Elim · Only me');
    assert.equal(await page.locator('#setup-more').evaluate((d) => d.open), false, 'a typed round sets the stage but does not open the fold');
    // A prelim summary is not bold.
    await open('#/new/hi');
    assert.equal(await page.locator('#setup-more-value').evaluate((el) => getComputedStyle(el).fontWeight), '500');
  });

  await t.test('Rules, Flight and Judges update the summary; a changed Rules choice is bold; the start key shows with a mouse', async () => {
    await page.setViewportSize({ width: 1280, height: HEIGHT });
    await open('#/new/hi');
    const value = page.locator('#setup-more-value');
    const weight = () => value.evaluate((el) => getComputedStyle(el).fontWeight);
    assert.equal(await page.locator('#setup-key').textContent(), 'Ctrl+Enter', 'a fine pointer shows the start key on Linux');
    assert.equal(await page.locator('#setup-key').isVisible(), true);
    await page.evaluate(() => { document.querySelector('#setup-more').open = true; });
    await page.fill('#setup-flight', 'B');
    assert.equal(await value.textContent(), 'NSDA district rules · Prelim · Only me · Flight B');
    assert.equal(await weight(), '500', 'a flight alone is not bold');
    await page.selectOption('#setup-panel', '3');
    assert.equal(await value.textContent(), 'NSDA district rules · Prelim · Panel of 3 · Flight B');
    await page.selectOption('#setup-panel', '1');
    const other = await page.locator('#setup-profile option').evaluateAll((os) => os.map((o) => ({ v: o.value, t: o.textContent })).find((o) => o.v !== 'nsda-district'));
    await page.selectOption('#setup-profile', other.v);
    assert.equal(await value.textContent(), other.t + ' · Prelim · Only me · Flight B');
    assert.equal(await weight(), '600', 'rules the judge changed are bold');
    await page.selectOption('#setup-profile', 'nsda-district');
    assert.equal(await weight(), '500', 'back to the default rules is not bold');
  });

  await t.test('an elim card with a flight opens the fold; a Custom card shows its chip with the custom fields open', async () => {
    await page.setViewportSize({ width: 1280, height: HEIGHT });
    const cards = seed.storage[CARDS_KEY].map((c) => ({ ...c }));
    const id = cardHash.split('/').pop();
    const i = cards.findIndex((c) => c.id === id);
    cards[i] = { ...cards[i], level: 'elim', flight: 'B' };
    await reseed({ ...seed.storage, [CARDS_KEY]: cards });
    await open(cardHash);
    assert.equal(await page.locator('#setup-more').evaluate((d) => d.open), true, 'an elim card opens the fold');
    assert.equal(await page.locator('#setup-more-value').textContent(), 'NSDA district rules · Elim · Only me · Flight B');
    cards[i] = { ...cards[i], level: 'prelim', flight: '', eventKey: 'custom' };
    await reseed({ ...seed.storage, [CARDS_KEY]: cards });
    await open(cardHash);
    assert.equal((await page.locator('#setup-event-chip .setup-chip').textContent()).trim(), 'Custom event');
    assert.equal(await page.locator('#setup-custom').isVisible(), true, 'the custom fields stay open');
    assert.equal(await page.locator('#setup-more').evaluate((d) => d.open), false);
    await reseed();
  });

  await t.test('on a phone an error shows inside the sticky bar, in view', async () => {
    await page.setViewportSize({ width: 390, height: HEIGHT });
    await open('#/new');
    await page.fill('#setup-paste', LONG);
    await page.evaluate(() => scrollTo(0, 0));
    await page.focus('#setup-paste');
    await page.keyboard.press('Control+Enter');
    const err = page.locator('#setup-err');
    assert.match(await err.textContent(), /\S/, 'an error is written');
    assert.equal(await err.evaluate((el) => { const r = el.getBoundingClientRect(); const bar = el.closest('.setup-btns').getBoundingClientRect(); return r.height > 0 && r.top >= bar.top && r.bottom <= bar.bottom && bar.bottom <= innerHeight; }), true);
  });

  await t.test(`hard density check: at most ${BUDGET} controls on #/new and #/start/<card> at 390 and 1280 px`, async () => {
    const rows = [];
    for (const [name, hash] of [['setup', '#/new'], ['setup-card', cardHash]]) {
      for (const width of [390, 1280]) {
        await page.setViewportSize({ width, height: HEIGHT });
        await open(hash);
        const list = await page.evaluate(countControls, CONTROLS);
        rows.push({ name, width, n: list.length, list });
      }
    }
    for (const r of rows) t.diagnostic(`${r.name.padEnd(12)}${String(r.width).padStart(6)}${String(r.n).padStart(4)}   ${r.list.join(', ')}`);
    for (const r of rows) assert.ok(r.n <= BUDGET, `${r.name} @${r.width}: ${r.n} controls (${r.list.join(', ')})`);
  });

  assert.deepEqual(errors, []);
});
