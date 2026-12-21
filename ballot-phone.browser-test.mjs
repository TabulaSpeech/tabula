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
import { answerAccount, debateRecord } from './test-caps.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');
let temp, server, browser;
before(async () => { temp = mkdtempSync(join(existsSync('/Volumes/cre-scratch') ? '/Volumes/cre-scratch' : tmpdir(), 'ballot-phone-test-')); server = await serve(build(join(temp, 'app'))); browser = await chromium.launch(); });
after(async () => { await browser?.close(); await server?.close(); if (temp) rmSync(temp, { recursive: true, force: true }); });

async function ballotPage(fn, viewport = { width: 375, height: 812 }) {
  const mobile = viewport.width < 820;
  const context = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, colorScheme: 'dark' });
  // CHANGED: the AI tools switch starts off and hides every AI control; these checks are about the AI switches, so it is on.
  // CHANGED: these saved settings are of a device that used AI, so the one-time AI tools note counts as seen too, or its
  // dialog covers the page under test (was: no aiToolsNote).
  await context.addInitScript(() => { if (!localStorage.getItem('policyJudge.settings.v1')) localStorage.setItem('policyJudge.settings.v1', JSON.stringify({ setupDone: true, tourOffered: true, d2NoteShown: true, aiToolsNote: 'shown', aiTools: true })); });
  await answerAccount(context, debateRecord()); // CHANGED: AI is off unless the server allows it, so it does here (was: no server)
  const page = await context.newPage(), errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(10000);
  try {
    await page.goto(server.url);
    await page.evaluate(() => acctBoot);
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
      // A small switch may draw a larger hit area with ::after; its inset is from the padding box, so read its real size.
      const big = after.content !== 'none' && after.position === 'absolute';
      return { name: el.id || el.dataset.protect || el.dataset.step || el.className || el.tagName, w: Math.max(r.width, big ? parseFloat(after.width) : 0), h: Math.max(r.height, big ? parseFloat(after.height) : 0) };
    })
    .filter((x) => x.w < 44 || x.h < 44));
  assert.deepEqual(small, []);
  // A big hit area is no use if another control's hit area covers it: points across a 44x44 box centred on each
  // control must reach that control (elementFromPoint), so an overlap, such as the help button over the Winner
  // switch, fails here. The corner points sit a little inside the box, for rounded corners; points off the screen
  // cannot be tapped and are skipped.
  const names = await page.evaluate(() => [...document.querySelectorAll('#tab-ballot button, #tab-ballot select, #tab-ballot input:not([type="radio"]), #tab-ballot textarea, #tab-ballot .win-card')]
    .filter((el) => el.offsetParent !== null).map((el, i) => { el.dataset.probe = i; return i; }));
  const missed = [];
  for (const i of names) {
    missed.push(...await page.evaluate((i) => {
      const el = document.querySelector(`[data-probe="${i}"]`);
      el.scrollIntoView({ block: 'center' });
      const r = el.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2, h = 21.5, c = 16;
      const hits = (x, y) => { const t = document.elementFromPoint(x, y); return t && (el.contains(t) || (el.tagName === 'LABEL' && el.control === t)); };
      return [[0, 0], [-c, -c], [c, -c], [-c, c], [c, c], [0, -h], [0, h], [-h, 0], [h, 0]]
        .filter(([dx, dy]) => cx + dx >= 0 && cx + dx < innerWidth && cy + dy >= 0 && cy + dy < innerHeight)
        .filter(([dx, dy]) => !hits(cx + dx, cy + dy))
        .map(([dx, dy]) => (el.id || el.dataset.protect || el.dataset.step || el.className || el.tagName) + ' at ' + dx + ',' + dy + ' hits ' + (document.elementFromPoint(cx + dx, cy + dy) || {}).className);
    }, i));
  }
  assert.deepEqual(missed, []);
}));

// Why: SPEC 4.1 says a laptop judge sees Winner, all four speakers and the top of the RFD with no scroll; the phone layout must not cost the desktop that.
test('at 1366x650 the winner, all 4 speaker rows and the top of the RFD show with no scroll', () => ballotPage(async (page) => {
  const v = await page.evaluate(() => {
    const bar = document.querySelector('.ballot-bar').getBoundingClientRect().top;
    const fits = (el) => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= bar; };
    const rfd = document.querySelector('#b-rfd').getBoundingClientRect();
    return { y: scrollY, winner: [...document.querySelectorAll('.win-card, .b-legend')].every(fits), rows: [...document.querySelectorAll('#pts-body tr')].map(fits), rfdTop: rfd.top + 24 <= bar };
  });
  assert.deepEqual(v, { y: 0, winner: true, rows: [true, true, true, true], rfdTop: true });
  // The laptop winner stays one line, as before: legend, switch, and the two choices with visible radio dots.
  const tops = await page.locator('.b-legend, .win-card').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top + e.getBoundingClientRect().height / 2)));
  assert.ok(Math.max(...tops) - Math.min(...tops) < 6, 'one line: ' + tops);
  assert.equal(await page.locator('input[name="winner"][value="aff"]').evaluate((el) => getComputedStyle(el).opacity), '1');
}, { width: 1366, height: 650 }));

// Why: the desktop ballot keeps its rank radio grid; only the per-field switches and the check list changed there.
test('at 1280 px the rank radio grid stays and the switches are in the section headers', () => ballotPage(async (page) => {
  assert.equal(await page.locator('input[name="rank-1A"]').first().isVisible(), true);
  assert.equal(await page.locator('[data-rank-sel="1A"]').isVisible(), false);
  assert.equal(await page.locator('#tab-ballot .b-tag-btn').count(), 4);
}, { width: 1280, height: 800 }));
