// Why: a finish button that loses focus, adds a second solid fill, or undoes the wrong card breaks the last step of a round.
// The real page: Review offers "Mark submitted" after the ranks are copied, with Undo from any screen; History opens a
// copied round on Review; Up next picks the room with a speaker left. Set REVIEW_FINISH_SHOTS=<folder> to keep
// screenshots (390 and 1280, light and dark).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, extname } from 'node:path';
import { build } from '../build-events.mjs';
import { loadEventData } from './js/data.js';
import { densitySeed } from './density-seed.mjs';
import { ROOMS_KEY, CARDS_KEY } from './js/store.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const HOST = 'https://events.tabulaspeech.dev';
const SEED_PAGE = '/__finish-seed';
const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const DATA = await loadEventData(async (p) => JSON.parse(readFileSync(new URL(p, import.meta.url))));
const SHOTS = process.env.REVIEW_FINISH_SHOTS || '';

// The density seed's busy day. allCopied: every round of today has every speaker done and its ranks copied.
async function fixture(t, { allCopied = false } = {}) {
  const temp = mkdtempSync(join(tmpdir(), 'events-finish-'));
  const out = build(join(temp, 'build'));
  const browser = await chromium.launch();
  const context = await browser.newContext({ serviceWorkers: 'block' });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: HOST });
  const errors = [];
  context.on('page', (page) => { page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); }); });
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
  const storage = Object.assign({}, seed.storage);
  const today = (r) => r.createdAt > now - 12 * 3600000;
  if (allCopied) storage[ROOMS_KEY] = storage[ROOMS_KEY].map((r) => (r.entries && today(r) ? Object.assign({}, r, { state: 'review', ranksCopiedAt: now - 60000, entries: r.entries.map((e) => Object.assign({}, e, { status: 'done' })) }) : r));
  await page.goto(HOST + SEED_PAGE);
  await page.evaluate((items) => { localStorage.clear(); for (const [k, v] of Object.entries(items)) localStorage.setItem(k, JSON.stringify(v)); }, storage);
  const rounds = storage[ROOMS_KEY].filter((r) => r.entries);
  return { page, errors, now, seed, review: rounds.find((r) => r.eventId === 'di' && today(r)), live: rounds.find((r) => r.eventId === 'hi' && today(r)), older: rounds.find((r) => r.state === 'done') };
}

async function open(page, hash, ready, width, scheme = 'light') {
  await page.setViewportSize({ width, height: 844 });
  await page.emulateMedia({ colorScheme: scheme });
  await page.goto('about:blank');
  await page.goto(HOST + '/' + hash);
  await page.locator('html[data-ready="true"]').waitFor();
  await page.locator(ready).first().waitFor();
}

async function shot(page, name, full = true) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  if (!full) await page.waitForTimeout(400);
  await page.screenshot({ path: join(SHOTS, name + '.png'), fullPage: full });
}

const cards = (page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) || '[]'), CARDS_KEY);
const focusKey = (page) => page.evaluate(() => (document.activeElement && document.activeElement.dataset.key) || '');
const primaries = (page) => page.locator('#screen .b.primary').count();
// The controls on the screen a judge can reach: buttons, links, fields and summaries that show.
const controls = (page) => page.evaluate(() => [...document.querySelectorAll('#screen button, #screen a[href], #screen input, #screen select, #screen textarea, #screen summary')].filter((el) => el.getClientRects().length && !el.closest('[hidden]')).length);

for (const width of [390, 1280]) {
  test(`Review at ${width}: copy the ranks, Mark submitted, Undo, and My day agrees`, { timeout: 120000 }, async (t) => {
    const { page, errors, review } = await fixture(t);
    const before = (await cards(page)).length;
    await open(page, '#/round/' + review.id + '/review', '#review-status', width);
    assert.equal(await page.locator('#review-submit button').count(), 0, 'no finish step before the copy');
    assert.equal(await primaries(page), 1, 'one solid button before the copy');
    const n0 = await controls(page);
    await page.locator('[data-key="copy-ranks"]').click();
    const btn = page.locator('#review-submit [data-key="mark-submitted"]');
    await btn.waitFor();
    assert.match(await page.locator('#review-submit').innerText(), /Copied\. Paste it into the tournament site and submit there\./);
    assert.equal(await primaries(page), 1, 'one solid button after the ranks copy (comments open)');
    assert.doesNotMatch(await btn.getAttribute('class'), /primary/);
    assert.ok(await controls(page) <= n0 + 1, 'at most 1 control more after the copy');
    for (const scheme of ['light', 'dark']) { await page.emulateMedia({ colorScheme: scheme }); await shot(page, `review-after-copy-${width}-${scheme}`); }
    await page.emulateMedia({ colorScheme: 'light' });

    await btn.click();
    await page.locator('[data-key="submitted-line"]').waitFor();
    assert.equal(await focusKey(page), 'submitted-line', 'focus on the "Marked submitted." line');
    assert.equal(await page.locator('#review-submit button').count(), 0);
    assert.ok(await controls(page) <= n0, 'back to the count before the copy');
    const undo = page.locator('.toast .toast-act', { hasText: 'Undo' });
    await undo.waitFor();
    assert.match(await page.locator('.toast').last().innerText(), /Marked submitted: Round 1, Example Invitational\./);
    for (const scheme of ['light', 'dark']) { await page.emulateMedia({ colorScheme: scheme }); await shot(page, `review-submitted-${width}-${scheme}`, false); }
    await page.emulateMedia({ colorScheme: 'light' });
    assert.equal((await cards(page)).length, before, 'no second card');

    // Undo brings the button back, with focus on it.
    await undo.click();
    await btn.waitFor();
    assert.equal(await focusKey(page), 'mark-submitted');
    assert.equal((await cards(page)).find((c) => c.roundId === review.id).submittedAt, null);

    // Submit again, then My day shows "Submitted" for that round, and still one card for it.
    await btn.click();
    await page.locator('[data-key="submitted-line"]').waitFor();
    await open(page, '#/', '#md-start', width);
    const row = page.locator('[data-item]', { has: page.locator('.md-row-main', { hasText: 'Round 1' }) }).filter({ hasText: 'DI' });
    assert.match(await row.first().getAttribute('aria-label'), /, Submitted$/);
    assert.equal((await cards(page)).filter((c) => c.roundId === review.id).length, 1);
    assert.equal((await cards(page)).length, before);
    // Back on Review, copy every comment and the reason: still one solid button (Save as PDF).
    await open(page, '#/round/' + review.id + '/review', '#review-status', width);
    for (let i = 0; i < 20; i++) {
      const key = await page.evaluate(() => { const b = document.querySelector('#review-comments [data-vact="copy"].primary'); return b ? b.dataset.key : ''; });
      if (!key) break;
      await page.locator(`[data-key="${key}"]`).evaluate((b) => b.click()); // a row button can sit under the toast
      await page.waitForFunction((k) => !document.querySelector(`[data-key="${k}"].primary`), key);
    }
    assert.equal(await primaries(page), 1, 'one solid button after all copies');
    assert.equal(await page.locator('[data-key="print-save"].primary').count(), 1);
    assert.equal(await page.locator('[data-key="submitted-line"]').count(), 1);
    assert.deepEqual(errors, []);
  });
}

test('Mark submitted on Review, then Undo from My day: no error, the card is back', { timeout: 120000 }, async (t) => {
  const { page, errors, review } = await fixture(t);
  await open(page, '#/round/' + review.id + '/review', '#review-status', 390);
  await page.locator('[data-key="copy-ranks"]').click();
  await page.locator('[data-key="mark-submitted"]').click();
  await page.locator('[data-key="submitted-line"]').waitFor();
  await page.evaluate(() => { location.hash = '#/'; });
  await page.locator('#md-start').waitFor();
  await page.locator('.toast .toast-act', { hasText: 'Undo' }).click();
  await page.locator('.toast', { hasText: 'Change undone.' }).waitFor();
  assert.equal((await cards(page)).find((c) => c.roundId === review.id).submittedAt, null);
  // My day redraws: the row no longer says Submitted.
  const row = page.locator('[data-item]', { has: page.locator('.md-row-main', { hasText: 'Round 1' }) }).filter({ hasText: 'DI' });
  assert.doesNotMatch(await row.first().getAttribute('aria-label'), /Submitted/);
  assert.deepEqual(errors, []);
});

test('History: a done and a review row open Review, by the link and by the row click', { timeout: 120000 }, async (t) => {
  const { page, errors, review, older } = await fixture(t);
  // Make the seed's DI round a "review" round (ranks copied, comments open).
  await open(page, '#/round/' + review.id + '/review', '#review-status', 1280);
  await page.locator('[data-key="copy-ranks"]').click();
  await page.locator('[data-key="mark-submitted"]').waitFor();
  for (const r of [older, review]) {
    for (const width of [390, 1280]) {
      await open(page, '#/history', '#screen-title', width);
      const link = width < 820 ? page.locator(`.hist-list a[href="#/round/${r.id}/review"]`) : page.locator(`.hist-table a[href="#/round/${r.id}/review"]`);
      assert.equal(await link.count(), 1, `the ${r.state} row links to Review at ${width}`);
      await link.click();
      await page.locator('#review-status').waitFor();
      assert.equal(new URL(page.url()).hash, '#/round/' + r.id + '/review');
      if (r === older && width === 390) for (const scheme of ['light', 'dark']) { await page.emulateMedia({ colorScheme: scheme }); await shot(page, `history-done-lands-review-${scheme}`); }
    }
    // The table row click (not on the link) opens Review too.
    await open(page, '#/history', '#screen-title', 1280);
    await page.locator(`tr[data-id="${r.id}"] td[data-col="state"]`).click();
    await page.locator('#review-status').waitFor();
    assert.equal(new URL(page.url()).hash, '#/round/' + r.id + '/review');
  }
  assert.deepEqual(errors, []);
});

test('Up next on the density seed is the room with a speaker left, not a round with every speaker done', { timeout: 120000 }, async (t) => {
  const { page, errors, live } = await fixture(t);
  for (const width of [390, 1280]) {
    await open(page, '#/', '#md-start', width);
    const go = page.locator('.md-next-card .md-go');
    assert.equal(await go.getAttribute('href'), '#/round/' + live.id);
    assert.match(await go.innerText(), /Continue/);
    for (const scheme of ['light', 'dark']) { await page.emulateMedia({ colorScheme: scheme }); await shot(page, `myday-upnext-${width}-${scheme}`); }
  }
  assert.deepEqual(errors, []);
});

// Measure every visible text fragment, including nested labels. A range over the whole link
// also returns the SVG box, whose top can differ from the text even on a single line.
function labelLayout(el) {
  const r = el.getBoundingClientRect();
  const nodes = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  const lines = new Set();
  let clipped = false;
  for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
    if (!node.textContent.trim()) continue;
    range.selectNodeContents(node);
    for (const rect of range.getClientRects()) {
      if (!rect.width) continue;
      lines.add(Math.round(rect.top));
      if (rect.left < r.left || rect.right > r.right || rect.top < r.top || rect.bottom > r.bottom) clipped = true;
    }
  }
  const card = el.closest('.md-next-card').getBoundingClientRect();
  return { right: r.right, cardRight: card.right, vw: innerWidth, scroll: el.scrollWidth - el.clientWidth,
    lines: lines.size, clipped, docScroll: document.documentElement.scrollWidth - innerWidth };
}

// Why: counting an offset arrow as a line hides real wrapping regressions among false alarms.
test('the line measurement distinguishes icons, wrapped words and clipped labels', async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.setContent(`<div class="md-next-card">
    <a style="display:inline-flex;align-items:center"><span>Review and copy</span><svg width="12" height="30"></svg></a>
  </div>`);
  const link = page.locator('a');
  assert.equal((await link.evaluate(labelLayout)).lines, 1);
  await link.locator('span').evaluate(s => { s.style.width = '7ch'; });
  assert.ok((await link.evaluate(labelLayout)).lines > 1);
  await link.evaluate(a => { a.style.cssText = 'display:block;width:7ch;overflow:hidden;white-space:nowrap'; });
  assert.ok((await link.evaluate(labelLayout)).clipped);
});

// Why: the judge must be able to read the whole next action on a small phone.
test('At 320 px the Up next card with "Review and copy" does not wrap or clip', { timeout: 120000 }, async (t) => {
  const { page, errors } = await fixture(t, { allCopied: true });
  await open(page, '#/', '#md-start', 320);
  const go = page.locator('.md-next-card .md-go');
  assert.match(await go.innerText(), /Review and copy/);
  assert.match(await go.getAttribute('href'), /\/review$/);
  const m = await go.evaluate(labelLayout);
  assert.ok(m.lines > 0 && !m.clipped, 'the label is present and fits inside the button');
  assert.ok(m.right <= m.cardRight + 0.5 && m.right <= m.vw, 'the button stays inside the card and the page');
  assert.ok(m.scroll <= 0, 'no clipped text');
  assert.ok(m.lines <= 1, 'one line of text');
  assert.ok(m.docScroll <= 0, 'no side scroll');
  for (const scheme of ['light', 'dark']) { await page.emulateMedia({ colorScheme: scheme }); await shot(page, `myday-upnext-320-${scheme}`); }
  assert.deepEqual(errors, []);
});

// Double text size: each type token (core/tokens.css) is doubled before the app draws, so later parts are large too.
const largeText = (page) => page.addInitScript(() => addEventListener('DOMContentLoaded', () => {
  const root = document.documentElement, css = getComputedStyle(root), sizes = [1, 2, 3, 4, 5].map((i) => [i, css.getPropertyValue('--fs-' + i).trim()]);
  for (const [i, v] of sizes) root.style.setProperty('--fs-' + i, `calc(2 * (${v}))`);
}));

// Why: a judge who reads with large text saw half of "My day", and had to push every page sideways to read it.
test('with text at 200% on a phone the header shows both links and no screen scrolls sideways', { timeout: 120000 }, async (t) => {
  const { page, errors, seed, review } = await fixture(t);
  await largeText(page);
  const hash = (name) => seed.screens.find((s) => s.name === name).hash;
  const screens = [['#/', '.md-next-card'], ['#/pick', '#pk-search'], ['#/new', '#setup-start'], ['#/history', '#screen h1'], ['#/settings', '#screen h1'], [hash('rate'), '#rank-reason'], [hash('room'), '#room-comments'], ['#/round/' + review.id + '/rank', '.board-row'], ['#/round/' + review.id + '/review', '.review-open'], [hash('congress'), '.cg-steps'], [hash('practice-room'), '#screen h1']];
  for (const width of [320, 390]) for (const [address, ready] of screens) {
    await open(page, address, ready, width);
    const v = await page.evaluate(() => { const bar = document.querySelector('header.bar').getBoundingClientRect(), links = [...document.querySelectorAll('.bar-nav a')].filter((a) => a.checkVisibility()).map((a) => a.getBoundingClientRect()); return { size: parseFloat(getComputedStyle(document.querySelector('#nav-myday')).fontSize), page: document.documentElement.scrollWidth, cut: links.some((r) => r.top < bar.top - 0.5 || r.bottom > bar.bottom + 0.5) }; });
    // The speaker code is one word on one line, not one character per line beside the Comments button.
    const code = await page.evaluate(() => { const el = document.querySelector('.stage-code'); if (!el) return 1; const g = document.createRange(); g.selectNodeContents(el); return new Set([...g.getClientRects()].map((r) => Math.round(r.top))).size; });
    assert.equal(code, 1, address + ' the speaker code at ' + width);
    assert.ok(v.size >= 26, 'the text is large'); assert.equal(v.cut, false, address + ' header at ' + width); assert.ok(v.page <= width, address + ' at ' + width + ': ' + v.page);
    // One more link ("My rounds") is there while assigned rounds are on (help-menu.css).
    await page.evaluate(() => document.querySelector('#nav-myday').insertAdjacentHTML('afterend', '<a class="b quiet" id="nav-meet" href="#/meet">My rounds</a>'));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth) <= width, address + ' with My rounds at ' + width);
    assert.equal(await page.evaluate(() => { const bar = document.querySelector('header.bar').getBoundingClientRect(); return [...document.querySelectorAll('.bar-nav a')].some((a) => a.checkVisibility() && a.getBoundingClientRect().bottom > bar.bottom + 0.5); }), false, 'all links are in the header');
    await page.evaluate(() => document.querySelector('#nav-meet').remove());
    // The menu at the right opens just under the header, however tall the header is.
    if (address === '#/') {
      await page.locator('.account-navigation summary').first().click();
      const gap = await page.evaluate(() => document.querySelector('.account-navigation .account-nav-panel').getBoundingClientRect().top - document.querySelector('header.bar').getBoundingClientRect().bottom);
      assert.ok(Math.abs(gap) <= 2, 'the menu opens under the header: ' + gap);
    }
  }
  assert.deepEqual(errors, []);
});

// Why: a keyboard judge typed room notes into a box that the bar at the bottom covered.
test('Tab on Rate and Rank never leaves the focused control behind the bottom bar, and typing does not move the page', { timeout: 120000 }, async (t) => {
  const { page, errors, seed, review } = await fixture(t);
  for (const [address, ready] of [[seed.screens.find((s) => s.name === 'rate').hash, '#rank-reason'], ['#/round/' + review.id + '/rank', '.board-row']]) {
    await open(page, address, ready, 1366); await page.setViewportSize({ width: 1366, height: 768 });
    let stops = 0;
    for (const key of ['Tab', 'Shift+Tab']) for (let i = 0; i < 45; i++) {
      await page.keyboard.press(key);
      const v = await page.evaluate(() => { const el = document.activeElement, bar = document.querySelector('.ballot-foot'); if (!el.closest('#screen') || bar.contains(el)) return null; const r = el.getBoundingClientRect(); return { name: el.id || el.textContent.trim().slice(0, 30), seen: Math.min(r.bottom, bar.getBoundingClientRect().top) - Math.max(r.top, 0), need: Math.min(r.height, 44) }; });
      if (v) { stops++; assert.ok(v.seen >= v.need - 1, address + ' ' + key + ': ' + JSON.stringify(v)); }
    }
    assert.ok(stops > 10, 'the walk went through the screen');
    await page.locator('#rank-reason').focus();
    await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Tab');
    const at = await page.evaluate(() => scrollY); await page.keyboard.type('Clear and calm'); await page.waitForTimeout(150);
    assert.equal(await page.evaluate(() => scrollY), at, 'typing never moves the page');
  }
  assert.deepEqual(errors, []);
});

// Why: in a room the clock is pinned to the top, and Shift+Tab put the focus on a chip behind it.
test('Tab in a room never leaves the focused control behind the clock', { timeout: 120000 }, async (t) => {
  const { page, errors, live } = await fixture(t);
  for (const width of [390, 768]) {
    await open(page, '#/round/' + live.id, '#timer-box', width);
    let stops = 0;
    for (const key of ['Tab', 'Shift+Tab']) for (let i = 0; i < 60; i++) {
      await page.keyboard.press(key);
      // CHANGED: measured once the page has drawn the move. At the top of the page the clock at the top goes, one frame
      // after the scroll. A control that stays behind the clock still fails.
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 0)))));
      const v = await page.evaluate(() => { const el = document.activeElement, clock = document.querySelector('#timer-box > .timer-mini.is-on'); if (!clock || !el.closest('#screen') || clock.contains(el)) return null; const r = el.getBoundingClientRect(); return { name: el.id || el.textContent.trim().slice(0, 30), seen: Math.min(r.bottom, innerHeight) - Math.max(r.top, clock.getBoundingClientRect().bottom), need: Math.min(r.height, 44) }; });
      if (v) { stops++; assert.ok(v.seen >= v.need - 1, key + ' at ' + width + ': ' + JSON.stringify(v)); }
    }
    assert.ok(stops > 5, 'the clock was over the room during the walk');
  }
  assert.deepEqual(errors, []);
});

// Why: forced colours remove the tints, and the open page then looked like the other one.
test('in forced colours the open page and the Congress step on now look different from the others', { timeout: 60000 }, async (t) => {
  const { page, seed } = await fixture(t);
  await page.emulateMedia({ forcedColors: 'active' });
  // Filled with the system's highlight colour, and the other one is not.
  const differs = (a, b) => page.evaluate(([x, y]) => { const probe = document.createElement('i'); probe.style.cssText = 'forced-color-adjust:none;color:Highlight'; document.body.append(probe); const fill = getComputedStyle(probe).color; probe.remove(); const bg = (s) => getComputedStyle(document.querySelector(s)).backgroundColor; return bg(x) === fill && bg(y) !== fill; }, [a, b]);
  await open(page, '#/', '.md-next-card', 390); await page.emulateMedia({ forcedColors: 'active' });
  assert.equal(await differs('#nav-myday', '#nav-history'), true);
  await open(page, seed.screens.find((s) => s.name === 'congress').hash, '.cg-steps', 390); await page.emulateMedia({ forcedColors: 'active' });
  assert.equal(await differs('.cg-steps li.on', '.cg-steps li:not(.on)'), true);
  // The focus ring is drawn on the fill, so it has the colour of the words there.
  await page.locator('.cg-steps li.on a').focus(); await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Tab');
  assert.deepEqual(await page.evaluate(() => { const a = document.activeElement, css = getComputedStyle(a), probe = document.createElement('i'); probe.style.cssText = 'forced-color-adjust:none;color:HighlightText'; document.body.append(probe); const want = getComputedStyle(probe).color; probe.remove(); return [Boolean(a.closest('.cg-steps li.on')), css.outlineStyle !== 'none', css.outlineColor === want]; }), [true, true, true]);
});

// Why: in a room with two runs the Stop button of the clock at the top was off the screen on a phone.
test('every button of the clock at the top is on the screen on a phone and a small laptop, also with text at 200%', { timeout: 120000 }, async (t) => {
  const { page, errors, seed, live } = await fixture(t);
  const rooms = ['#/round/' + live.id, seed.screens.find((s) => s.name === 'room-pcc').hash, seed.screens.find((s) => s.name === 'room-imp').hash];
  const names = [];
  for (const large of [false, true]) {
    if (large) await largeText(page);
    for (const width of [320, 375, 390, 821]) for (const address of rooms) {
      await open(page, address, '#timer-box', width);
      await page.locator('#timer-box [data-key="startstop"]').first().waitFor();
      const start = page.locator('#timer-box [data-key="startstop"]:visible', { hasText: /^\s*(Start|Speech started)/ });
      while (await start.count()) await start.first().click(); // prep first where the event has it, then the speech
      await page.waitForFunction(() => { scrollTo(0, document.documentElement.scrollHeight); return document.querySelector('#timer-box > .timer-mini.is-on'); }, null, { polling: 100 });
      names.push(...await page.locator('#timer-box > .timer-mini.is-on button:visible').allTextContents());
      const out = await page.locator('#timer-box > .timer-mini.is-on button:visible').evaluateAll((els) => els.map((b) => ({ name: b.textContent.trim(), ...b.getBoundingClientRect().toJSON() })).filter((b) => b.left < 0 || b.right > innerWidth || b.top < 0));
      assert.deepEqual(out.map((b) => b.name), [], `${address} at ${width}, large text: ${large}`);
      // Stop must not change places with "start Con" when the clock's word or time gets longer: a tap would start a run.
      if (width < 400) assert.equal(...await page.evaluate(() => {
        const bar = document.querySelector('#timer-box > .timer-mini.is-on'), word = bar.querySelector('.tm-word'), old = word.textContent;
        const at = (text) => { word.textContent = text; const top = bar.querySelector('.b').offsetTop; return JSON.stringify([...bar.querySelectorAll('.b')].map((b) => [b.offsetLeft, b.offsetTop - top])); };
        const two = bar.querySelectorAll('.b').length > 1, all = [at('On'), at('1 minute left now')]; word.textContent = old;
        return two ? all : ['', ''];
      }), `${address} at ${width}: the buttons stay in place`);
    }
  }
  assert.ok(names.some((n) => /start Con/.test(n)) && names.some((n) => /Stop/.test(n)), 'the long button and Stop were there: ' + names);
  assert.deepEqual(errors, []);
});
