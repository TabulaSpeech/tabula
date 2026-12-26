import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { serve } from '../tools/a11y/serve.mjs';
import { newRoom, ready } from '../tools/a11y/drivers.mjs';

let server, browser;
before(async () => {
  server = await serve(fileURLToPath(new URL('../../', import.meta.url)));
  const { chromium } = createRequire(import.meta.url)('playwright');
  browser = await chromium.launch();
});
after(async () => {
  if (browser) await browser.close();
  if (server) await server.close();
});

async function inRoom(run, options = {}) {
  const context = await browser.newContext(options);
  try {
    const page = await context.newPage();
    await page.goto(server.url + '/events/');
    await ready(page);
    await newRoom(page, 'oo', 'A12');
    await page.clock.install();
    await page.clock.pauseAt(new Date(Date.now() + 1000));
    await run(page);
  } finally { await context.close(); }
}

// Why: a comment with any word stays as the judge wrote it, with no note, no question and nothing read out.
test('no word brings up a note beside a comment, on the Room screen or in the reason for rank', async () => {
  await inRoom(async (page) => {
    await page.locator('#notes').fill('It was boring and ugly. ');
    await page.locator('#screen-title').focus(); await page.clock.runFor(1000);
    assert.equal(await page.locator('.kit-note, [data-kit-act="keep"]').count(), 0);
    assert.equal(await page.locator('#notes').inputValue(), 'It was boring and ugly. ');
    assert.doesNotMatch(await page.locator('body').innerText(), /can hurt|Words to check/);
    assert.doesNotMatch(await page.locator('#sr-status').innerText(), /Check this comment/);
    await page.locator('#notes').fill('x'.repeat(500)); assert.equal(await page.locator('.kit-count:visible').first().innerText(), '500 characters');
  });
});

async function focusedStarter(page, kind, index) {
  const view = await page.evaluate(() => {
    const button = document.activeElement;
    const strip = button.closest('.chips');
    const b = button.getBoundingClientRect(), s = strip.getBoundingClientRect();
    const left = s.left + strip.clientLeft;
    const text = document.createRange();
    text.selectNodeContents(button);
    return { kind: button.dataset.kitKind, index: Number(button.dataset.kitI), left: b.left, right: b.right, top: b.top, bottom: b.bottom, clipLeft: left, clipRight: left + strip.clientWidth,
      textRects: [...text.getClientRects()].map((r) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom })) };
  });
  assert.equal(view.kind, kind);
  assert.equal(view.index, index);
  assert.ok(view.left >= view.clipLeft - 1 && view.right <= view.clipRight + 1, 'The focused starter must be fully readable: ' + JSON.stringify(view));
  assert.ok(view.textRects.length > 0 && view.textRects.every((r) => r.left >= view.left - 1 && r.right <= view.right + 1 && r.top >= view.top - 1 && r.bottom <= view.bottom + 1), 'The complete starter label must fit inside its button: ' + JSON.stringify(view));
}

async function walkStarters(page, kind) {
  const buttons = page.locator(`[data-kit-kind="${kind}"]`);
  const count = await buttons.count();
  assert.ok(count > 1);
  await buttons.first().focus();
  await focusedStarter(page, kind, 0);
  for (let i = 1; i < count; i++) {
    await page.keyboard.press('Tab');
    await focusedStarter(page, kind, i);
  }
  for (let i = count - 2; i >= 0; i--) {
    await page.keyboard.press('Shift+Tab');
    await focusedStarter(page, kind, i);
  }
  await page.keyboard.press('Tab');
  await focusedStarter(page, kind, 1);
}

for (const viewport of [{ width: 390, height: 667 }, { width: 1366, height: 768 }]) for (const wideFont of [false, true]) {
  // Why: a keyboard judge cannot choose a useful starter if focus moves to a clipped label or insertion loses the writing cursor.
  test(`focused starters stay readable and activate at ${viewport.width} pixels${wideFont ? ' with a wide fallback font' : ''}`, async () => {
    await inRoom(async (page) => {
      // Updated on purpose: the starters now start closed and show 3 before "More". This test walks every starter
      // with the keyboard, so it opens the fold (focus in the comment box) and taps "More" first.
      await page.locator('#notes').focus();
      await page.locator('.kit-more').click();
      if (wideFont) {
        await page.addStyleTag({ content: '.kit-chip { font-family: monospace; }' });
        const shortLines = await page.locator('[data-kit-kind="strength"]').nth(1).evaluate((button) => {
          const range = document.createRange(); range.selectNodeContents(button); return range.getClientRects().length;
        });
        assert.equal(shortLines, 1, 'A short starter keeps its single-line shape.');
      }
      const notes = page.locator('#notes');
      await notes.fill('Clear open. Clear close.');
      await notes.evaluate((box) => box.setSelectionRange(12, 12));
      await walkStarters(page, 'strength');
      await page.keyboard.press('Enter');
      assert.equal(await notes.inputValue(), 'Clear open. Your best example was  Clear close.');
      assert.equal(await notes.evaluate((box) => document.activeElement === box && box.selectionStart === box.selectionEnd), true);
      await page.keyboard.type('the first example.');
      assert.equal(await notes.inputValue(), 'Clear open. Your best example was the first example. Clear close.');

      await notes.evaluate((box) => box.setSelectionRange(box.value.length, box.value.length));
      await walkStarters(page, 'toWork');
      await page.keyboard.press('Enter');
      assert.match(await notes.inputValue(), /Try adding a source for $/);
      assert.equal(await notes.evaluate((box) => document.activeElement === box && box.selectionStart === box.selectionEnd), true);

      const y = await page.evaluate(() => scrollY);
      await page.locator('[data-kit-kind="strength"]').first().evaluate((button) => button.focus({ preventScroll: true }));
      await focusedStarter(page, 'strength', 0);
      assert.equal(await page.evaluate(() => scrollY), y, 'Refocusing reveals only the horizontal strip.');

      await page.locator('[data-cact="reason-open"]').click();
      const reason = page.locator('#reason');
      await reason.fill('A12 had the clearer close.');
      await reason.evaluate((box) => box.setSelectionRange(box.value.length, box.value.length));
      await walkStarters(page, 'reason');
      await page.keyboard.press('Enter');
      // CHANGED: the whole room reads the reason for rank, so its starters speak to the room. Old words: "What set you apart was".
      assert.equal(await reason.inputValue(), 'A12 had the clearer close. What set the top speakers apart was ');
      assert.equal(await reason.evaluate((box) => document.activeElement === box && box.selectionStart === box.selectionEnd), true);
    }, { viewport });
  });
}
