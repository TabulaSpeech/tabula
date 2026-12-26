// Why: on a phone a double tap on the × of "Copy for the tournament ballot" closed the sheet and then pressed "Neg wins"
// behind it. The winner changed without a word and without Undo.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from './build-app.mjs';
import { serve } from './events/tools/serve.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');
let temp, server, browser;
before(async () => { temp = mkdtempSync(join(tmpdir(), 'second-tap-')); server = await serve(build(join(temp, 'app'))); browser = await chromium.launch(); });
after(async () => { await browser?.close(); await server?.close(); if (temp) rmSync(temp, { recursive: true, force: true }); });

// A ballot with Aff picked and the copy sheet open, on a phone.
async function ballot(t, viewport = { width: 390, height: 844 }) {
  const context = await browser.newContext({ viewport, isMobile: true, hasTouch: true });
  t.after(() => context.close());
  await context.addInitScript(() => { if (!localStorage.getItem('policyJudge.settings.v1')) localStorage.setItem('policyJudge.settings.v1', JSON.stringify({ setupDone: true, tourOffered: true, d2NoteShown: true, aiToolsNote: 'shown', recOn: false })); });
  const page = await context.newPage(), errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(server.url); await page.evaluate(() => acctBoot);
  await page.locator('#start-flow').tap(); await page.evaluate(() => showTab('ballot'));
  await page.locator('.win-card', { hasText: 'Aff' }).tap();
  const openCopy = async () => { await page.locator('#copy-btn').evaluate((b) => b.click()); await page.locator('#copy-card').waitFor(); await page.evaluate(() => scrollTo(0, 0)); };
  const middle = async (sel) => { const b = await page.locator(sel).first().boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
  const winner = () => page.evaluate(() => R.ballot.winner);
  const tap = ([x, y]) => page.touchscreen.tap(x, y);
  return { page, errors, openCopy, middle, winner, tap };
}

test('a double tap on the × of the copy sheet does not change the winner behind it', { timeout: 60000 }, async (t) => {
  for (const viewport of [{ width: 360, height: 800 }, { width: 390, height: 844 }, { width: 430, height: 932 }]) {
    const { page, errors, openCopy, middle, winner, tap } = await ballot(t, viewport);
    assert.equal(await winner(), 'aff');
    for (const gap of [150, 400]) {
      await openCopy(); const x = await middle('#copy-card .ask-x');
      const first = Date.now(); await tap(x); await page.locator('#copy-card').waitFor({ state: 'hidden' });
      // The tap would reach the page: what stands there is the other winner.
      if (gap === 150) assert.match(await page.evaluate(([a, b]) => document.elementFromPoint(a, b).closest('.win-card')?.textContent || '', x), /Neg/, 'at ' + viewport.width);
      await page.waitForTimeout(Math.max(0, gap - (Date.now() - first))); await tap(x);
      assert.equal(await winner(), 'aff', viewport.width + ' px, second tap after ' + gap + ' ms');
    }
    assert.deepEqual(errors, []);
  }
});

// Why: a phone sets its clock back by itself at times. The spot must not stay blocked until the clock has caught up.
test('a clock that is set back does not keep the spot blocked', { timeout: 60000 }, async (t) => {
  const { page, openCopy, middle, winner, tap } = await ballot(t);
  await openCopy(); const x = await middle('#copy-card .ask-x'); await tap(x);
  await page.evaluate(() => { const real = Date.now; Date.now = () => real() - 3600000; });
  await page.waitForTimeout(650); await tap(x); assert.equal(await winner(), 'neg');
});

// Why: the guard must never cost a judge a press that they mean.
test('after the sheet closes everything else works at once, and the spot too after 0.6 s', { timeout: 60000 }, async (t) => {
  const { page, errors, openCopy, middle, winner, tap } = await ballot(t);
  // Another place on "Neg wins", at once.
  await openCopy(); let x = await middle('#copy-card .ask-x');
  const neg = await page.locator('.win-card', { hasText: 'Neg' }).boundingBox(), far = [neg.x + 12, neg.y + neg.height / 2];
  assert.ok(Math.abs(far[0] - x[0]) > 24);
  await tap(x); await tap(far); assert.equal(await winner(), 'neg');
  // The same spot, after 0.6 s.
  await page.locator('.win-card', { hasText: 'Aff' }).tap(); assert.equal(await winner(), 'aff');
  await openCopy(); x = await middle('#copy-card .ask-x');
  await tap(x); await page.waitForTimeout(650); await tap(x); assert.equal(await winner(), 'neg');
  // The keyboard and a screen reader's press (a click with no pointer), at once, on what stands in the spot.
  await page.locator('.win-card', { hasText: 'Aff' }).tap(); await openCopy(); x = await middle('#copy-card .ask-x');
  await tap(x); await page.locator('input[name="winner"][value="neg"]').focus(); await page.keyboard.press('Space'); assert.equal(await winner(), 'neg', 'keyboard');
  await page.locator('.win-card', { hasText: 'Aff' }).tap(); await openCopy(); x = await middle('#copy-card .ask-x');
  await tap(x); await page.evaluate(([a, b]) => document.elementFromPoint(a, b).closest('.win-card').click(), x); assert.equal(await winner(), 'neg', 'a press with no pointer');
  assert.deepEqual(errors, []);
});

// CHANGED: a dialog that opens under the finger holds that spot for 0.6 s too. The second tap of a double tap on "Clear
// this device" deleted every round (events/opening-tap.browser-test.mjs). Every other place in the new dialog works at once.
test('a dialog that opens at once holds the same spot for 0.6 s and takes a press elsewhere, and a dialog closed with a key leaves no guard', { timeout: 60000 }, async (t) => {
  const { page, errors, openCopy, middle, tap } = await ballot(t);
  await openCopy(); let x = await middle('#copy-card .ask-x');
  await tap(x); await page.evaluate(() => printDlg.open());
  await page.evaluate(([a, b]) => { const b2 = document.createElement('button'); b2.id = 'here'; b2.style.cssText = `position:fixed;z-index:9;left:${a - 20}px;top:${b - 20}px;width:40px;height:40px`; b2.onclick = () => { window.pressed = true; }; document.querySelector('#print-card').append(b2); }, x);
  await tap(x); assert.equal(await page.evaluate(() => window.pressed), undefined, 'the second tap');
  await page.waitForTimeout(650); await tap(x); assert.equal(await page.evaluate(() => window.pressed), true, 'modalDialog');
  await page.evaluate(() => { document.querySelector('#here').remove(); printDlg.close(); });
  // ask() after the sheet: a button away from the finger is at once ready. Its × stands under the finger, so it waits too.
  await page.waitForTimeout(1300); await openCopy(); x = await middle('#copy-card .ask-x'); await tap(x); // the copy sheet is opened by the test, not by a press
  await page.evaluate(() => { ask({ title: 'Placeholder?', body: 'Placeholder.' }).then(() => { window.answered = true; }); });
  await page.locator('#ask-x').waitFor(); const ok = await middle('#ask-btns button'); assert.ok(Math.hypot(ok[0] - x[0], ok[1] - x[1]) > 48);
  const x2 = await middle('#ask-x'); assert.ok(Math.hypot(x2[0] - x[0], x2[1] - x[1]) < 24); await tap(x2); assert.equal(await page.evaluate(() => window.answered), undefined, 'the × under the finger');
  await tap(ok); await page.waitForFunction(() => window.answered, null, { timeout: 5000 });
  // A tap in the sheet and then Esc: the key closed it, so the next press in the same spot counts.
  await openCopy(); x = await middle('#copy-title');
  await tap(x); await page.keyboard.press('Escape'); await page.locator('#copy-card').waitFor({ state: 'hidden' });
  await page.evaluate(() => { window.presses = 0; document.addEventListener('pointerdown', () => { window.presses++; }); });
  await tap(x); assert.equal(await page.evaluate(() => window.presses), 1); assert.deepEqual(errors, []);
});
