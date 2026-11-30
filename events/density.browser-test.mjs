// Why: Speech Events screens should show fewer controls on first paint; this measures each screen so cleanups stay honest.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, extname } from 'node:path';
import { build } from '../build-events.mjs';
import { loadEventData } from './js/data.js';
import { densitySeed } from './density-seed.mjs';

// The table prints in the test output. The JSON goes to the test's temp folder, which is removed at the end; set
// EVENTS_DENSITY_OUT=<file> to keep a copy, and EVENTS_DENSITY_EVIDENCE=<folder> for full-page screenshots with each
// counted control outlined.
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const HOST = 'https://events.tabulaspeech.dev';
const SEED_PAGE = '/__density-seed';
const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const DATA = await loadEventData(async (p) => JSON.parse(readFileSync(new URL(p, import.meta.url))));
const WIDTHS = [390, 1280];
const HEIGHT = 844;
const NARROW = 320;

// Control budgets per screen on first paint. A budget compares to the `screen` column: every control on the page
// (swipe-away controls included) minus the shared app header, which is the same on every screen and judged on its own.
// REPORT-ONLY until the cleanup lands: the test prints them beside the measured counts and never fails on them.
// The owner turns them into a gate later.
//   Room (prepared event, mid-round) 15 or fewer; Rate 12; Review 12; Settings 8, and 8 on each Settings page; Setup 8;
//   My day 10, plus 2 for each round after the first on the day (the seed has 4 rounds, one not started: 10 + 2 x 3
//   = 16). History and the picker have no budget yet.
export const BUDGETS = Object.freeze({ room: 15, rate: 12, review: 12, settings: 8, 'settings-timer': 8, 'settings-rounds': 8, 'settings-ai': 8, 'settings-about': 8, setup: 8, myday: Object.freeze({ base: 10, perExtraRound: 2 }) });
const budgetFor = (name, rounds) => (name === 'myday' ? BUDGETS.myday.base + BUDGETS.myday.perExtraRound * Math.max(0, rounds - 1) : BUDGETS[name] ?? null);

// What counts as a control a person can use. A <label> is not counted (its input is).
const CONTROLS = ['button', 'a[href]', 'input:not([type="hidden"])', 'select', 'textarea', 'summary', '[contenteditable=""]', '[contenteditable="true"]',
  ...['button', 'menuitem', 'tab', 'link', 'checkbox', 'radio', 'switch', 'combobox', 'slider', 'option'].map((r) => `[role="${r}"]`)].join(', ');

// Runs in the page. Marks each control a person can reach with data-density-i and returns the counts.
// Reachable means: checkVisibility() is true; no aria-hidden="true" or inert ancestor; not inside a closed <details>
// (its own summary stays); a box larger than 1 x 1 px (sr-only text is clipped to 1 px); and at least half of the box
// shows after clipping by the page width, the top of the page and every ancestor that clips (overflow not visible).
// A control that is mostly clipped by a scroller (overflow auto or scroll, with more content than fits) is one swipe
// away: it counts, and is also counted in `swipe`. One clipped by a box that does not scroll cannot be reached and
// does not count. Anywhere down the page counts: a person scrolls the page. "In view" is the part of the count that
// shows in the first screen, before any scroll. A checkbox or radio drawn by its label uses the label's box. A control
// inside another counted control (a link in a summary) is one thing to tap, so only the outer one counts.
function markControls(selector) {
  document.querySelectorAll('[data-density-i]').forEach((el) => { el.removeAttribute('data-density-i'); el.removeAttribute('data-density-header'); });
  const width = document.documentElement.clientWidth;
  const inClosedDetails = (el) => {
    for (let d = el.parentElement?.closest('details'); d; d = d.parentElement?.closest('details')) {
      if (d.open) continue;
      const summary = d.querySelector(':scope > summary');
      if (!summary || !summary.contains(el)) return true;
    }
    return false;
  };
  // 'seen', 'swipe' or null.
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
  let swipe = 0, fold = 0;
  for (const el of document.querySelectorAll(selector)) {
    if (el.closest('[aria-hidden="true"], [inert]') || inClosedDetails(el)) continue;
    if (counted.some((outer) => outer.contains(el))) continue;
    const drawnBy = /^(checkbox|radio)$/.test(el.type) && !reach(el) ? el.labels?.[0] : null;
    const how = reach(drawnBy || el);
    if (!how) continue;
    el.setAttribute('data-density-i', String(counted.length));
    if (el.closest('body > header')) el.setAttribute('data-density-header', '');
    if (how === 'swipe') swipe++;
    else if ((drawnBy || el).getBoundingClientRect().top + scrollY < innerHeight) fold++;
    counted.push(el);
  }
  return { controls: counted.length, swipe, fold, header: document.querySelectorAll('[data-density-header]').length };
}

// Runs in the page at 320 px: what sticks out sideways. Both scroll widths, and each visible element whose right edge
// passes the page edge with no clipping ancestor (so an html or body overflow-x rule cannot hide cut-off content).
function sideways() {
  const view = document.documentElement.clientWidth;
  const out = [];
  const scroll = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth);
  if (scroll > view) out.push(`page is ${scroll} px wide in a ${view} px view`);
  for (const el of document.body.querySelectorAll('*')) {
    const r = el.getBoundingClientRect();
    if (r.right <= view + 1 || r.width <= 1 || r.height <= 1 || !el.checkVisibility({ visibilityProperty: true })) continue;
    let clipped = false;
    for (let a = el.parentElement; a && a !== document.body && !clipped; a = a.parentElement) {
      const cs = getComputedStyle(a);
      clipped = cs.overflowX !== 'visible' || cs.position === 'fixed';
    }
    if (!clipped && getComputedStyle(el).position !== 'fixed') out.push(`<${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).join('.') : ''}> ends at ${Math.round(r.right)} px`);
  }
  return out.slice(0, 10);
}

// Role and accessible name of each marked control, from Chromium's own accessibility tree. A name must hold a letter
// or a digit: a glyph alone ("x", "★") says nothing to a screen reader user. A failing control keeps a slice of HTML.
async function namedControls(cdp) {
  const { root } = await cdp.send('DOM.getDocument', { depth: 0 });
  const { nodeIds } = await cdp.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: '[data-density-i]' });
  const out = [];
  for (const nodeId of nodeIds) {
    const { nodes } = await cdp.send('Accessibility.getPartialAXTree', { nodeId, fetchRelatives: false });
    const name = String(nodes[0]?.name?.value || '').trim();
    const ok = /[\p{L}\p{N}]/u.test(name);
    out.push(ok ? { role: nodes[0].role?.value || '', name } : { role: nodes[0]?.role?.value || '', name, html: (await cdp.send('DOM.getOuterHTML', { nodeId })).outerHTML.slice(0, 160) });
  }
  return out;
}

async function fixture(t) {
  const temp = mkdtempSync(join(tmpdir(), 'events-density-'));
  const out = build(join(temp, 'build'));
  const browser = await chromium.launch();
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const errors = [];
  context.on('page', (page) => {
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  });
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== HOST) return route.fulfill({ contentType: 'text/html', body: '<h1>Elsewhere</h1>' });
    if (url.pathname === SEED_PAGE) return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>seed</title>' });
    const file = join(out, url.pathname === '/' ? 'index.html' : url.pathname);
    if (!existsSync(file)) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ contentType: MIME[extname(file)] || 'application/octet-stream', body: readFileSync(file) });
  });
  t.after(async () => { await browser.close(); rmSync(temp, { recursive: true, force: true }); });
  return { temp, errors, page: await context.newPage() };
}

const frames = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

// Open a screen from a fresh page load, so each count is a real first paint (no menu or fold left open), and count
// once the screen has settled.
async function openAndCount(page, screen) {
  await page.goto('about:blank');
  await page.goto(HOST + '/' + screen.hash);
  await page.locator('html[data-ready="true"]').waitFor();
  // A round opens after its workspace loads: wait for an element only this screen draws.
  await page.locator(screen.ready).first().waitFor();
  // The sample guide marks #screen data-routing="true" while it moves (#71). Ordinary screens never set it; the wait
  // is kept so a guided screen added here later is not counted mid-move.
  await page.waitForFunction(() => document.querySelector('#screen')?.dataset.routing !== 'true');
  // My day redraws once the browser answers whether it keeps the saved data; let that answer land first.
  await page.evaluate(() => navigator.storage?.persisted?.().catch(() => null));
  // Then count until two reads a moment apart agree, so a late redraw is never half counted.
  let last = null;
  for (let i = 0; i < 10; i++) {
    await frames(page);
    const read = await page.evaluate(markControls, CONTROLS);
    if (last && JSON.stringify(read) === JSON.stringify(last)) break;
    last = read;
    await page.waitForTimeout(100);
  }
  assert.equal(new URL(page.url()).hash, screen.hash, `${screen.name} stayed on its own address`);
  return last;
}

test('Speech Events screen density: controls on first paint, page height, no sideways scroll at 320 px', { timeout: 120000 }, async (t) => {
  const { temp, errors, page } = await fixture(t);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('DOM.enable'); await cdp.send('Accessibility.enable');
  // One fixed clock for the seed and the page: noon today, so a run near midnight measures the same day.
  const now = new Date().setHours(12, 0, 0, 0);
  await page.clock.setFixedTime(now);
  const seed = densitySeed(DATA, now);
  // Seed on a blank page of the same origin before the app ever runs, so no app writer holds the data.
  await page.goto(HOST + SEED_PAGE);
  await page.evaluate((items) => { localStorage.clear(); for (const [k, v] of Object.entries(items)) localStorage.setItem(k, JSON.stringify(v)); }, seed.storage);
  const evidence = process.env.EVENTS_DENSITY_EVIDENCE;
  if (evidence) mkdirSync(evidence, { recursive: true });

  const rows = [], wide = [], unnamed = [];
  for (const screen of seed.screens) {
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: HEIGHT });
      const { controls, swipe, fold, header } = await openAndCount(page, screen);
      const list = await namedControls(cdp);
      assert.equal(list.length, controls, `${screen.name} @${width}: the name check saw every counted control`);
      for (const c of list) if (c.html !== undefined) unnamed.push(`${screen.name} @${width}: "${c.name}" ${c.html}`);
      const height = await page.evaluate(() => document.documentElement.scrollHeight);
      const budget = budgetFor(screen.name, seed.rounds);
      const own = controls - header;
      rows.push({ screen: screen.name, width, controls, header, own, swipe, inView: fold, height, budget, overBudget: budget != null && own > budget, list });
      if (evidence) {
        await page.addStyleTag({ content: '[data-density-i]{outline:2px solid #d0021b!important;outline-offset:-1px}' });
        await page.screenshot({ path: join(evidence, `${screen.name}-${width}.png`), fullPage: true });
      }
    }
    await page.setViewportSize({ width: NARROW, height: 640 });
    await openAndCount(page, screen);
    for (const line of await page.evaluate(sideways)) wide.push(`${screen.name}: ${line}`);
  }

  const cols = (...v) => v[0].padEnd(16) + v.slice(1).map((x) => String(x).padStart(9)).join('');
  t.diagnostic(cols('screen', 'width', 'controls', 'header', 'screen', 'swipe', 'in view', 'budget', 'height') + '   (budgets are report-only)');
  for (const r of rows) t.diagnostic(cols(r.screen, r.width, r.controls, r.header, r.own, r.swipe, r.inView, r.budget ?? '-', r.height) + (r.overBudget ? '   over' : ''));
  const report = JSON.stringify({ measuredAt: new Date().toISOString(), budgetsReportOnly: true, budgets: BUDGETS, rounds: seed.rounds, rows }, null, 2);
  const file = join(temp, 'density.json');
  writeFileSync(file, report);
  t.diagnostic('JSON written to ' + file + (process.env.EVENTS_DENSITY_OUT ? ' and ' + process.env.EVENTS_DENSITY_OUT : ' (removed at the end; set EVENTS_DENSITY_OUT to keep it)'));
  if (process.env.EVENTS_DENSITY_OUT) writeFileSync(process.env.EVENTS_DENSITY_OUT, report);

  // Hard checks: these hold today and must keep holding.
  assert.deepEqual(wide, [], 'no screen sticks out sideways at 320 px');
  assert.deepEqual(unnamed, [], 'every counted control has an accessible name with a letter or digit');
  for (const r of rows) assert.ok(r.controls > r.header, `${r.screen} @${r.width} drew its own controls`);
  assert.deepEqual(errors, []);
});
