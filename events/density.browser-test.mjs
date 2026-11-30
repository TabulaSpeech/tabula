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

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const HOST = 'https://events.tabulaspeech.dev';
const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const DATA = await loadEventData(async (p) => JSON.parse(readFileSync(new URL(p, import.meta.url))));
const WIDTHS = [390, 1280];
const NARROW = 320;

// Control budgets per screen on first paint, counted over the whole page (header included).
// REPORT-ONLY until the cleanup lands: the test prints them beside the measured counts and never fails on them.
// The owner turns them into a gate later.
//   Room (prepared event, mid-round) 15 or fewer; Rate 12; Review 12; Settings 8; Setup 8;
//   My day 10, plus 2 for each round after the first on the day. History and the picker have no budget yet.
export const BUDGETS = Object.freeze({ room: 15, rate: 12, review: 12, settings: 8, setup: 8, myday: Object.freeze({ base: 10, perExtraRound: 2 }) });
const budgetFor = (name, rounds) => (name === 'myday' ? BUDGETS.myday.base + BUDGETS.myday.perExtraRound * Math.max(0, rounds - 1) : BUDGETS[name] ?? null);

// What counts as a control a person can use. A <label> is not counted (its input is).
const CONTROLS = 'button, a[href], input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="menuitem"], [role="tab"]';

// Runs in the page: marks each visible control with data-density-i (and data-density-header inside the app header)
// and returns how many there are. Visible means: checkVisibility() is true, no aria-hidden="true" or inert ancestor,
// not inside a closed <details> (its own summary stays visible), and a box larger than 1 x 1 px (skip links and
// sr-only text are clipped to 1 px) that is inside the page width. Anywhere down the page counts: a person scrolls.
// "In view" is the part of the count inside the first 844 px screen, before any scroll.
// A checkbox or radio drawn by its label uses the label's box. A control inside another counted control (a link in
// a summary) is one thing to tap, so only the outer one counts.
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
  const shows = (el) => {
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    const r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1 && r.right > 0 && r.left < width;
  };
  const counted = [];
  for (const el of document.querySelectorAll(selector)) {
    if (el.closest('[aria-hidden="true"], [inert]') || inClosedDetails(el)) continue;
    if (counted.some((outer) => outer.contains(el))) continue;
    const drawnBy = /^(checkbox|radio)$/.test(el.type) && !shows(el) ? el.labels?.[0] : null;
    if (!shows(drawnBy || el)) continue;
    el.setAttribute('data-density-i', String(counted.length));
    if (el.closest('body > header')) el.setAttribute('data-density-header', '');
    counted.push(el);
  }
  const fold = counted.filter((el) => el.getBoundingClientRect().top + scrollY < innerHeight).length;
  return { controls: counted.length, header: document.querySelectorAll('[data-density-header]').length, fold };
}

// Role and accessible name of each marked control, from Chromium's own accessibility tree. A control with no name
// keeps a slice of its HTML so a failure says which one.
async function namedControls(cdp) {
  const { root } = await cdp.send('DOM.getDocument', { depth: 0 });
  const { nodeIds } = await cdp.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: '[data-density-i]' });
  const out = [];
  for (const nodeId of nodeIds) {
    const { nodes } = await cdp.send('Accessibility.getPartialAXTree', { nodeId, fetchRelatives: false });
    const name = String(nodes[0]?.name?.value || '').trim();
    out.push(name ? { role: nodes[0].role?.value || '', name } : { role: nodes[0]?.role?.value || '', name, html: (await cdp.send('DOM.getOuterHTML', { nodeId })).outerHTML.slice(0, 160) });
  }
  return out;
}

async function fixture(t) {
  const temp = mkdtempSync(join(tmpdir(), 'events-density-'));
  const out = build(join(temp, 'build'));
  const browser = await chromium.launch();
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const errors = [];
  context.on('page', (page) => page.on('pageerror', (e) => errors.push(e.message)));
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== HOST) return route.fulfill({ contentType: 'text/html', body: '<h1>Elsewhere</h1>' });
    const file = join(out, url.pathname === '/' ? 'index.html' : url.pathname);
    if (!existsSync(file)) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ contentType: MIME[extname(file)] || 'application/octet-stream', body: readFileSync(file) });
  });
  t.after(async () => { await browser.close(); rmSync(temp, { recursive: true, force: true }); });
  return { temp, errors, page: await context.newPage() };
}

// Open a screen from a fresh page load, so each count is a real first paint (no menu or fold left open).
async function open(page, screen) {
  await page.goto('about:blank');
  await page.goto(HOST + '/' + screen.hash);
  await page.locator('html[data-ready="true"]').waitFor();
  // A round opens after its workspace loads: wait for the screen's own element, then for any guided route to settle
  // (the sample guide marks #screen data-routing="true" while it moves; see #71), then two frames for layout.
  await page.locator(screen.ready).first().waitFor();
  await page.waitForFunction(() => document.querySelector('#screen')?.dataset.routing !== 'true');
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}

test('Speech Events screen density: controls on first paint, page height, no sideways scroll at 320 px', { timeout: 120000 }, async (t) => {
  const { temp, errors, page } = await fixture(t);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('DOM.enable'); await cdp.send('Accessibility.enable');
  await page.goto(HOST + '/');
  await page.locator('html[data-ready="true"]').waitFor();
  const seed = densitySeed(DATA, Date.now());
  await page.evaluate((items) => { localStorage.clear(); for (const [k, v] of Object.entries(items)) localStorage.setItem(k, JSON.stringify(v)); }, seed.storage);
  const evidence = process.env.EVENTS_DENSITY_EVIDENCE;
  if (evidence) mkdirSync(evidence, { recursive: true });

  const rows = [], wide = [], unnamed = [];
  for (const screen of seed.screens) {
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 844 });
      await open(page, screen);
      const { controls, header, fold } = await page.evaluate(markControls, CONTROLS);
      const list = await namedControls(cdp);
      for (const c of list) if (!c.name) unnamed.push(`${screen.name} @${width}: ${c.html}`);
      const height = await page.evaluate(() => document.documentElement.scrollHeight);
      const budget = budgetFor(screen.name, seed.rounds);
      rows.push({ screen: screen.name, width, controls, header, fold, height, budget, overBudget: budget != null && controls > budget, list });
      if (evidence) {
        await page.addStyleTag({ content: '[data-density-i]{outline:2px solid #d0021b!important;outline-offset:-1px}' });
        await page.screenshot({ path: join(evidence, `${screen.name}-${width}.png`), fullPage: true });
      }
    }
    await page.setViewportSize({ width: NARROW, height: 640 });
    await open(page, screen);
    const sideways = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, view: document.documentElement.clientWidth }));
    if (sideways.scroll > sideways.view) wide.push(`${screen.name}: ${sideways.scroll} px wide in a ${sideways.view} px view`);
  }

  const cols = (...v) => v[0].padEnd(10) + v.slice(1).map((x) => String(x).padStart(9)).join('');
  t.diagnostic(cols('screen', 'width', 'controls', 'header', 'in view', 'budget', 'height') + '   (budgets are report-only)');
  for (const r of rows) t.diagnostic(cols(r.screen, r.width, r.controls, r.header, r.fold, r.budget ?? '-', r.height) + (r.overBudget ? '   over' : ''));
  const report = JSON.stringify({ measuredAt: new Date().toISOString(), budgetsReportOnly: true, budgets: BUDGETS, rounds: seed.rounds, rows }, null, 2);
  writeFileSync(join(temp, 'density.json'), report);
  if (process.env.EVENTS_DENSITY_OUT) writeFileSync(process.env.EVENTS_DENSITY_OUT, report);

  // Hard checks: these hold today and must keep holding.
  assert.deepEqual(wide, [], 'no screen scrolls sideways at 320 px');
  assert.deepEqual(unnamed, [], 'every counted control has an accessible name');
  for (const r of rows) assert.ok(r.controls > r.header, `${r.screen} @${r.width} drew its own controls`);
  assert.deepEqual(errors, []);
});
