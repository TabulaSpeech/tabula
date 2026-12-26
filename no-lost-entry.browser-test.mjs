// A click, the wheel or a key on a laptop must not change a choice or lose words without a message (Debate). Run with: node --test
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
before(async () => { temp = mkdtempSync(join(tmpdir(), 'no-lost-entry-')); server = await serve(build(join(temp, 'app'))); browser = await chromium.launch(); });
after(async () => { await browser?.close(); await server?.close(); if (temp) rmSync(temp, { recursive: true, force: true }); });

async function open(t, { started = true, ...options } = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 640 }, ...options }); t.after(() => context.close());
  await context.addInitScript(() => { if (!localStorage.getItem('policyJudge.settings.v1')) localStorage.setItem('policyJudge.settings.v1', JSON.stringify({ setupDone: true, tourOffered: true, d2NoteShown: true, aiToolsNote: 'shown', recOn: false })); });
  const page = await context.newPage(), errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(server.url); await page.evaluate(() => acctBoot);
  if (started) await page.evaluate(() => { R.started = true; save(); });
  return { page, errors };
}

// Why: the judge clicked the winner with the mouse and pressed an arrow key to scroll. The key picked the other side, with no message.
test('after a mouse click on the winner or a rank, an arrow key scrolls and changes nothing; the keyboard still picks', async (t) => {
  const { page, errors } = await open(t); await page.evaluate(() => { showTab('ballot'); scrollTo(0, 0); });
  const winner = () => page.evaluate(() => R.ballot.winner), ranks = () => page.evaluate(() => JSON.stringify(R.ballot.ranks)), y = () => page.evaluate(() => scrollY);
  await page.locator('.win-card', { hasText: 'Aff' }).click(); assert.equal(await winner(), 'aff');
  const from = await y(); await page.keyboard.press('ArrowDown'); await page.waitForFunction((n) => scrollY > n, from); await page.keyboard.press('ArrowRight'); assert.equal(await winner(), 'aff');
  const cell = page.locator('input[type="radio"][data-rank]').nth(1); await cell.click(); const was = await ranks(); assert.notEqual(was, '{}');
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowLeft'); assert.equal(await ranks(), was);
  // The keyboard goes on from there and still picks, also when the mouse was used before it.
  await page.locator('input[name="winner"][value="aff"]').focus(); await page.keyboard.press('ArrowDown'); assert.equal(await winner(), 'neg');
  assert.equal(await page.evaluate(() => document.activeElement.value), 'neg', 'a key keeps the focus');
  assert.deepEqual(errors, []);
});

// Why: the judge typed points and turned the wheel to scroll on. The wheel changed 27.9 to 27.7, with no message.
test('the wheel over a points box scrolls the page and leaves the points', async (t) => {
  const { page, errors } = await open(t); await page.evaluate(() => { showTab('ballot'); scrollTo(0, 0); });
  const box = page.locator('.pts-cell input[type="number"]').first(); await box.scrollIntoViewIfNeeded(); await box.click(); await page.keyboard.type('27.9');
  const from = await page.evaluate(() => scrollY);
  for (let i = 0; i < 3; i++) await page.mouse.wheel(0, 60);
  await page.waitForFunction((n) => scrollY > n, from);
  assert.deepEqual([await box.inputValue(), await page.evaluate(() => Object.values(R.ballot.pts)), errors], ['27.9', ['27.9'], []]);
});
