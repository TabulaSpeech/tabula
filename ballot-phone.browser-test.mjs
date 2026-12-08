// The ballot on a phone (375 px, dark), through the real built app with no provider calls: one row per speaker, one
// AI switch per section, the winner as two halves side by side, a one-line check, and 44 px touch targets.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { build } from './build-app.mjs';
import { serve } from './events/tools/serve.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');
let temp, server, browser;
before(async () => { temp = mkdtempSync(join(existsSync('/Volumes/cre-scratch') ? '/Volumes/cre-scratch' : tmpdir(), 'ballot-phone-test-')); server = await serve(build(join(temp, 'app'))); browser = await chromium.launch(); });
after(async () => { await browser?.close(); await server?.close(); if (temp) rmSync(temp, { recursive: true, force: true }); });

async function ballotPage(fn, viewport = { width: 375, height: 812 }) {
  const mobile = viewport.width < 820;
  const context = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, colorScheme: 'dark' });
  await context.addInitScript(() => { if (!localStorage.getItem('policyJudge.settings.v1')) localStorage.setItem('policyJudge.settings.v1', JSON.stringify({ setupDone: true, tourOffered: true, d2NoteShown: true })); });
  const page = await context.newPage(), errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(10000);
  try {
    await page.goto(server.url);
    await page.locator('#start-flow').click();
    await page.evaluate(() => showTab('ballot'));
    await fn(page);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}

// Why: on a phone each speaker took two or three stacked lines inside its own card; the owner could not use it.
test('on a 375 px phone each speaker is one row: label, points stepper and rank', () => ballotPage(async (page) => {
  const rows = await page.locator('#pts-body tr[data-speaker]').evaluateAll((trs) => trs.map((tr) => {
    const box = (sel) => tr.querySelector(sel).getBoundingClientRect();
    const r = tr.getBoundingClientRect(), lab = box('.sp-cell strong'), step = box('.stepper'), sel = box('select');
    return { h: r.height, radius: getComputedStyle(tr).borderRadius, mids: [lab, step, sel].map((b) => b.top + b.height / 2), right: sel.right };
  }));
  assert.equal(rows.length, 4);
  for (const r of rows) {
    assert.ok(Math.max(...r.mids) - Math.min(...r.mids) < 8, 'label, stepper and rank share one line: ' + r.mids);
    assert.ok(r.h < 64, 'one row is under 64 px high: ' + r.h);
    assert.equal(r.radius, '0px', 'a speaker row is not a card');
    assert.ok(r.right <= 375, 'the rank select fits on the screen');
  }
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll');
}));

// Why: a sparkle button on every field cluttered the phone ballot; each section header has one switch now.
test('the phone ballot has one AI switch per section header', () => ballotPage(async (page) => {
  const keys = await page.locator('#tab-ballot .b-tag-btn').evaluateAll((bs) => bs.map((b) => b.dataset.protect));
  assert.deepEqual(keys, ['winner', 'speakers', 'rfd', 'comments']);
  await page.locator('[data-protect="speakers"]').click();
  assert.equal(await page.locator('[data-protect="speakers"]').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.evaluate(() => Object.keys(R.ballot.touched).length), 8);
}));

// Why: the winner must be a compact pair, side by side, with a picked state that does not depend on colour alone.
test('the winner is two halves side by side with a clear picked state', () => ballotPage(async (page) => {
  const halves = page.locator('.win-seg .win-card');
  assert.equal(await halves.count(), 2);
  const [a, n] = [await halves.nth(0).boundingBox(), await halves.nth(1).boundingBox()];
  assert.ok(Math.abs(a.y - n.y) < 1 && a.x + a.width <= n.x + 1, 'side by side');
  await halves.nth(1).click();
  assert.equal(await page.evaluate(() => R.ballot.winner), 'neg');
  assert.equal(await page.locator('input[name="winner"][value="neg"]').isChecked(), true);
  const mark = await halves.nth(1).locator('.win-word').evaluate((el) => getComputedStyle(el, '::before').content);
  assert.equal(mark, '"✓ "');
}));

// Why: a ten-line check list pushed the Save bar off a phone screen; one line says what is still missing.
test('the check is one line that counts what is still needed', () => ballotPage(async (page) => {
  const check = page.locator('#ballot-check');
  assert.equal(await check.getAttribute('role'), 'status');
  assert.equal((await check.textContent()).trim(), 'Still needed: winner, 4 points, 4 ranks, RFD');
  await page.evaluate(() => { R.ballot.winner = 'aff'; R.ballot.pts = { '1A': '28', '2A': '27.5' }; renderBallot(); });
  assert.equal((await check.textContent()).trim(), 'Still needed: 2 points, 4 ranks, RFD');
}));

// Why: smaller controls must still be easy to tap; every ballot control keeps a 44 px target (WCAG 2.5.5 on a phone).
test('every ballot control on a phone has a touch target of at least 44 px', () => ballotPage(async (page) => {
  const small = await page.evaluate(() => [...document.querySelectorAll('#tab-ballot button, #tab-ballot select, #tab-ballot input:not([type="radio"]), #tab-ballot textarea, #tab-ballot .win-card')]
    .filter((el) => el.offsetParent !== null)
    .map((el) => {
      const r = el.getBoundingClientRect(), after = getComputedStyle(el, '::after');
      // A small switch may draw a larger hit area with ::after (inset below 0).
      const grow = after.content !== 'none' && after.position === 'absolute' ? -2 * parseFloat(after.top) : 0;
      return { name: el.id || el.dataset.protect || el.dataset.step || el.className || el.tagName, w: r.width + Math.max(0, grow), h: r.height + Math.max(0, grow) };
    })
    .filter((x) => x.w < 44 || x.h < 44));
  assert.deepEqual(small, []);
}));

// Why: the desktop ballot keeps its rank radio grid; only the per-field switches and the check list changed there.
test('at 1280 px the rank radio grid stays and the switches are in the section headers', () => ballotPage(async (page) => {
  assert.equal(await page.locator('input[name="rank-1A"]').first().isVisible(), true);
  assert.equal(await page.locator('[data-rank-sel="1A"]').isVisible(), false);
  assert.equal(await page.locator('#tab-ballot .b-tag-btn').count(), 4);
}, { width: 1280, height: 800 }));
