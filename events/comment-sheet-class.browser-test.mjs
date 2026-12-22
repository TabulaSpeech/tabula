// Why: core/sheet.css owns class "sheet" (the shared detail sheet, a floating panel); the room's comment area must keep its in-page layout and no other Speech Events element may take that class.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, extname } from 'node:path';
import { build } from '../build-events.mjs';
import { loadEventData } from './js/data.js';
import { densitySeed } from './density-seed.mjs';

import { eventsRecord } from '../test-caps.mjs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const HOST = 'https://events.tabulaspeech.dev';
const SEED_PAGE = '/__cmt-sheet-seed';
const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const DATA = await loadEventData(async (p) => JSON.parse(readFileSync(new URL(p, import.meta.url))));

// The computed values the floating sheet rules would change, as they were on origin/main (2026-11-30) at both widths.
const STYLE = {"position":"static","display":"grid","row-gap":"12px","margin-top":"16px","max-height":"none","background-color":"rgba(0, 0, 0, 0)","border-top-width":"0px","border-radius":"0px","box-shadow":"none","font-size":"16px","line-height":"24px","z-index":"auto","animation-name":"none"};
// The old setup, rebuilt in the page: class "sheet" (core/sheet.css) with the old scoped override. Adding "cmt-sheet"
// too brings back the old events rules, which moved from .sheet to .cmt-sheet unchanged. The box must not move.
const OLD_OVERRIDE = '#sheet.sheet { position: static; box-sizing: content-box; width: auto; max-height: none; background: none; color: inherit; border: 0; border-radius: 0; box-shadow: none; font-size: inherit; line-height: inherit; animation: none; }';

async function fixture(t) {
  const temp = mkdtempSync(join(tmpdir(), 'events-cmt-sheet-'));
  const out = build(join(temp, 'build'));
  const browser = await chromium.launch();
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const errors = [];
  context.on('page', (page) => { page.on('pageerror', (e) => errors.push(e.message)); });
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== HOST) return route.fulfill({ contentType: 'text/html', body: '<h1>Elsewhere</h1>' });
    if (url.pathname === '/api/v1/me/capabilities') return route.fulfill({ status: 200, json: eventsRecord({ now: new Date().setHours(12, 0, 0, 0) }) }); // the page's clock stands at noon. CHANGED: the page asks this at each start (AI is off without it). AI on, so the AI screens are checked too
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
  return { page, errors, seed };
}

async function open(page, screen, width) {
  await page.setViewportSize({ width, height: 844 });
  await page.goto('about:blank');
  await page.goto(HOST + '/' + screen.hash);
  await page.locator('html[data-ready="true"]').waitFor();
  await page.locator(screen.ready).first().waitFor();
}

// The comment area's box and the computed values the floating sheet rules would change. box-sizing is left out: the
// old override set content-box and the page default is border-box, which draws the same box here (no padding, no border).
const layout = (page) => page.locator('#sheet').evaluate((el) => {
  const cs = getComputedStyle(el), r = el.getBoundingClientRect(), round = (n) => Math.round(n * 10) / 10;
  const keys = ['position', 'display', 'row-gap', 'margin-top', 'max-height', 'background-color', 'border-top-width', 'border-radius', 'box-shadow', 'font-size', 'line-height', 'z-index', 'animation-name'];
  return { x: round(r.left + scrollX), y: round(r.top + scrollY), width: round(r.width), height: round(r.height), ...Object.fromEntries(keys.map((k) => [k, cs.getPropertyValue(k)])) };
});

// The source check for the same rule is in shared-parts.test.mjs.
// Every element with class "sheet" on the page that is not the shared detail sheet (core/sheet.js builds it as a
// role="dialog" panel straight inside .sheet-wrap).
const strangers = (page) => page.evaluate(() => [...document.querySelectorAll('.sheet')]
  .filter((el) => !(el.parentElement?.classList.contains('sheet-wrap') && el.getAttribute('role') === 'dialog'))
  .map((el) => el.outerHTML.slice(0, 120)));

test('room comment area: same in-page layout as before the rename, at 390 and 1280 px', { timeout: 120000 }, async (t) => {
  const { page, errors, seed } = await fixture(t);
  const room = seed.screens.find((s) => s.name === 'room');
  for (const width of [390, 1280]) {
    await open(page, room, width);
    assert.equal(await page.locator('#sheet').getAttribute('class'), 'cmt-sheet');
    const box = await layout(page);
    const { x, y, width: w, height, ...style } = box;
    assert.deepEqual(style, STYLE, `comment area @${width}: computed style`);
    await page.addStyleTag({ content: OLD_OVERRIDE });
    await page.locator('#sheet').evaluate((el) => { el.className = 'sheet cmt-sheet'; });
    assert.deepEqual(await layout(page), box, `comment area @${width}: same box and style as with the old class and override`);
    await page.locator('#sheet').evaluate((el) => { el.className = 'cmt-sheet'; });
  }
  assert.deepEqual(errors, []);
});

test('no Speech Events element but the shared detail sheet carries class "sheet" (every screen, and with the sheet open)', { timeout: 120000 }, async (t) => {
  const { page, errors, seed } = await fixture(t);
  const found = [];
  for (const screen of seed.screens) {
    for (const width of [390, 1280]) {
      await open(page, screen, width);
      for (const html of await strangers(page)) found.push(`${screen.name} @${width}: ${html}`);
    }
  }
  // With the shared sheet open on the room ("Room options", then "What to listen for"), only that panel has the class.
  await open(page, seed.screens.find((s) => s.name === 'room'), 390);
  await page.getByRole('button', { name: 'Room options' }).click();
  await page.getByRole('menuitem', { name: 'What to listen for' }).click();
  await page.getByRole('dialog', { name: 'What to listen for' }).waitFor();
  assert.equal(await page.locator('.sheet').count(), 1, 'one shared sheet open');
  for (const html of await strangers(page)) found.push(`room with the sheet open: ${html}`);
  assert.deepEqual(found, []);
  assert.deepEqual(errors, []);
});


// Why: searching for the ballot while a speaker is talking can cost the judge both a note and sight of the clock.
test('Comments reaches the current ballot and leaves the live clock in reach', async (t) => {
  const { page, seed } = await fixture(t);
  await open(page, seed.screens.find(s => s.name === 'room'), 390);
  await page.getByText('Skip tips', { exact: true }).click();
  await page.locator('.timer-go').click();
  await page.locator('#room-comments').press('Enter');
  await page.locator('#timer-mini.is-on').waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.id), 'notes');
  assert.equal(await page.locator('#timer-mini [data-tact="startstop"]').innerText(), 'Stop');
  await page.keyboard.type('Hold the pause.');
  await page.reload();
  await page.locator('#notes').waitFor();
  assert.equal(await page.locator('#notes').inputValue(), 'Hold the pause.');
});

// Why: on a phone the fixed clock covered the line that the judge typed, so they wrote without seeing the words.
test('typing brings the line out from under the running clock on a phone and a tablet', async (t) => {
  const { page, seed } = await fixture(t);
  for (const [width, height] of [[390, 844], [768, 600]]) {
    await open(page, seed.screens.find(s => s.name === 'room'), width);
    await page.setViewportSize({ width, height });
    const tips = page.getByText('Skip tips', { exact: true });
    if (await tips.isVisible()) await tips.click();
    if (await page.locator('.timer-go').innerText() !== 'Stop') await page.locator('.timer-go').click();
    await page.locator('#room-comments').press('Enter');
    await page.locator('#timer-mini.is-on').waitFor();
    // The first line of the box goes under the clock, then the judge types there.
    await page.evaluate(() => { document.body.style.paddingBottom = '100vh'; const n = document.querySelector('#notes'); n.setSelectionRange(0, 0); window.scrollBy(0, n.getBoundingClientRect().top - 10); });
    await page.keyboard.type('Hold');
    const v = await page.evaluate(() => { const n = document.querySelector('#notes'); return { line: n.getBoundingClientRect().top + parseFloat(getComputedStyle(n).paddingTop), clock: document.querySelector('#timer-mini').getBoundingClientRect().bottom }; });
    assert.ok(v.line >= v.clock, width + 'x' + height + ': ' + JSON.stringify(v));
  }
});

// Why: a clipped code can lead a keyboard user to choose the wrong speaker.
test('Tab reveals the full next code without changing the active speaker', async (t) => {
  const { page, seed } = await fixture(t);
  await open(page, seed.screens.find(s => s.name === 'room'), 320);
  await page.locator('.strip-pill.is-current').focus();
  const next = page.locator('.strip-pill.is-current + .strip-pill');
  assert.ok(await next.evaluate(el => {
    const strip = el.parentElement, edge = strip.getBoundingClientRect().right;
    strip.scrollLeft += el.getBoundingClientRect().left - edge + 12;
    const r = el.getBoundingClientRect();
    return r.left < edge && r.right > edge;
  }), 'the next speaker starts partly clipped');
  await page.keyboard.press('Tab');
  const chip = page.locator('.strip-pill:focus');
  assert.equal(await chip.locator('.code').innerText(), 'E19');
  assert.ok(await chip.evaluate(el => {
    const r = el.getBoundingClientRect(), strip = el.parentElement.getBoundingClientRect();
    return r.left >= strip.left && r.right <= strip.right;
  }));
  assert.equal(await page.locator('#stage-code').innerText(), 'D04');
});

// Why: a judge moving back from live notes must see the focused tag or Stop button below the pinned clock.
test('Shift+Tab from Comments keeps every control visible up to the main Stop button', async (t) => {
  const { page, seed } = await fixture(t);
  const room = seed.screens.find(s => s.name === 'room');
  for (const [width, height] of [[320, 568], [390, 844]]) {
    await open(page, room, width);
    await page.setViewportSize({ width, height });
    const tips = page.getByText('Skip tips', { exact: true });
    if (await tips.isVisible()) await tips.click();
    await page.locator('.timer-go').press('Enter');
    await page.locator('#room-comments').press('Enter');
    await page.locator('#timer-mini.is-on').waitFor();
    await page.keyboard.type('Pause.');
    for (let i = 0; i < 20; i++) {
      await page.keyboard.press('Shift+Tab');
      const focus = await page.evaluate(async () => {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const el = document.activeElement, r = el.getBoundingClientRect();
        const bar = document.querySelector('#timer-mini');
        return {
          label: el.id || el.innerText, main: el.matches('.timer-go'),
          visible: (bar.contains(el) || r.top >= bar.getBoundingClientRect().bottom) &&
            el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)),
        };
      });
      assert.ok(focus.visible, width + 'px: ' + focus.label + ' is visible');
      if (focus.main) break;
    }
    assert.equal(await page.locator('.timer-go:focus').innerText(), 'Stop');
    await page.keyboard.press('Enter');
  }
});
