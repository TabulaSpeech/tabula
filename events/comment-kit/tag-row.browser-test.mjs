// Why: the one Tags row must work on the real page: the menu, the + and - keys, the saved data and the two-line limit, at phone and desk widths.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { serve } from '../tools/a11y/serve.mjs';
import { tapChip } from '../js/comments.js';
import { newRoom, ready, settle } from '../tools/a11y/drivers.mjs';

const HI = JSON.parse(readFileSync(new URL('../defs/hi.v1.json', import.meta.url)));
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

async function inRoom(run, { viewport = { width: 390, height: 844 }, hasTouch = false } = {}) {
  const context = await browser.newContext({ viewport, hasTouch });
  try {
    const page = await context.newPage();
    await page.goto(server.url + '/events/');
    await ready(page);
    await page.evaluate(() => localStorage.setItem('tabulaEvents.help.v1', JSON.stringify({ walkSeen: true })));
    await page.reload();
    await ready(page);
    const id = await newRoom(page, 'hi', 'A12\nB7');
    await run(page, id);
  } finally { await context.close(); }
}
const saved = (page, id) => page.evaluate((id) => {
  const rooms = JSON.parse(localStorage.getItem('tabulaEvents.rooms.v1') || '[]');
  const r = (Array.isArray(rooms) ? rooms : Object.values(rooms)).find((x) => x && x.id === id);
  const e = r && r.entries.find((x) => x.id === r.current);
  return e ? { tags: e.tags || [], notes: e.notes || '' } : null;
}, id);
const chip = (page, t) => page.locator(`.tag-row .tag-chip[data-tag="${t.id}"]`);

test('one row of N chips; Strength and To work on from the menu save what the old chips saved; Remove takes it back', async () => {
  for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 900 }]) {
    await inRoom(async (page, id) => {
      assert.equal(await page.locator('.tag-row .tag-chip').count(), HI.tags.length);
      assert.equal(await page.locator('.zone-ballot .chip-title', { hasText: /^Strengths$/ }).count(), 0);
      const t = HI.tags[0];
      await chip(page, t).click();
      const menu = page.locator('.menu[role="menu"]');
      await menu.waitFor();
      assert.deepEqual(await menu.locator('.menu-label').allTextContents(), ['Strength', 'To work on']);
      await menu.locator('.menu-item', { hasText: 'Strength' }).click();
      assert.equal(await menu.count(), 0);
      assert.equal(await page.evaluate(() => document.activeElement.dataset.tag), t.id, 'the focus goes back to the chip');
      assert.match(await chip(page, t).getAttribute('class'), /\bon\b/);
      assert.equal(await chip(page, t).getAttribute('aria-label'), t.label + ', strength');
      assert.equal((await chip(page, t).textContent()).trim(), '+' + t.label);
      assert.equal(await page.locator('#notes').inputValue(), t.strength);
      assert.deepEqual(await saved(page, id), { tags: ['strength:' + t.id], notes: t.strength });
      // Switch: the strength sentence goes (unchanged), the tip goes in, one mark.
      await chip(page, t).click();
      await menu.locator('.menu-item', { hasText: 'To work on' }).click();
      assert.deepEqual(await saved(page, id), { tags: ['toWork:' + t.id], notes: t.toWork });
      // Remove: quiet, last, set apart.
      await chip(page, t).click();
      assert.deepEqual(await menu.locator('.menu-label').allTextContents(), ['Strength', 'To work on', 'Remove']);
      assert.equal(await menu.locator('.menu-sep').count(), 1);
      await menu.locator('.menu-item', { hasText: 'Remove' }).click();
      assert.deepEqual(await saved(page, id), { tags: [], notes: '' });
      assert.doesNotMatch(await chip(page, t).getAttribute('class'), /\bon\b/);
    }, { viewport });
  }
});

test('keyboard: Enter opens the menu, S and T jump, Esc gives the focus back; + and - (and U+2212) mark the focused chip', async () => {
  await inRoom(async (page, id) => {
    const t = HI.tags[1];
    await chip(page, t).focus();
    await page.keyboard.press('Enter');
    await page.locator('.menu[role="menu"]').waitFor();
    await page.keyboard.press('t');
    assert.equal(await page.evaluate(() => document.activeElement.textContent), 'To work on' + '− ' + HI.tags[1].toWork);
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(() => document.activeElement.dataset.tag), t.id);
    await page.keyboard.press('+');
    assert.deepEqual((await saved(page, id)).tags, ['strength:' + t.id]);
    await page.keyboard.press('-');
    assert.deepEqual((await saved(page, id)).tags, ['toWork:' + t.id]);
    await page.keyboard.press('-');
    assert.deepEqual((await saved(page, id)).tags, [], 'the same key again takes the mark off');
    await page.evaluate(() => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: '−', bubbles: true })));
    assert.deepEqual((await saved(page, id)).tags, ['toWork:' + t.id], 'the minus sign counts too');
    // In the comment box the keys type.
    await page.locator('#notes').focus();
    await page.keyboard.type('+-');
    assert.match(await page.locator('#notes').inputValue(), /\+-$/);
    assert.deepEqual((await saved(page, id)).tags, ['toWork:' + t.id]);
  }, { viewport: { width: 1280, height: 900 } });
});

test('a coarse pointer (touch): + and - do nothing on a chip; the menu is the way', async () => {
  await inRoom(async (page, id) => {
    const t = HI.tags[2];
    await chip(page, t).focus();
    await page.evaluate(() => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: '+', bubbles: true })));
    assert.deepEqual((await saved(page, id)).tags, []);
  }, { hasTouch: true });
});

test('at 390 px the chips wrap to two lines at most; with more tags the last chip is "More (N)", and its sheet lists used tags first', async () => {
  await inRoom(async (page) => {
    const lines = await page.$$eval('.tag-row .tag-chips > :not([hidden])', (els) => new Set(els.map((e) => e.offsetTop)).size);
    assert.ok(lines <= 2, lines + ' lines');
    assert.equal(await page.locator('.tag-more').isVisible(), false, 'five short tags fit');
    // Make the row hold many long tags (as a long event file would): the row stops at two lines.
    await page.evaluate(() => {
      const row = document.querySelector('.tag-row .tag-chips');
      for (const c of row.querySelectorAll('.tag-chip')) c.textContent += ' with a much longer label';
      // The row fits again when its width changes (a ResizeObserver; no window resize event).
      row.closest('.tag-row').style.width = (row.clientWidth - 1) + 'px';
    });
    await page.waitForFunction(() => !document.querySelector('.tag-more').hidden);
    const more = page.locator('.tag-more');
    assert.equal(await more.isVisible(), true);
    const shown = await page.locator('.tag-row .tag-chip:visible').count();
    assert.equal(await more.textContent(), 'More (' + (HI.tags.length - shown) + ')');
    const lines2 = await page.$$eval('.tag-row .tag-chips > :not([hidden])', (els) => new Set(els.map((e) => e.offsetTop)).size);
    assert.ok(lines2 <= 2, lines2 + ' lines with More');
    // Mark the first tag, then open the sheet: "Used in this room" first, no search for 5 tags.
    await page.locator('.tag-row .tag-chip').first().click();
    await page.locator('.menu .menu-item', { hasText: 'Strength' }).click();
    // Marking makes the chip wider (the glyph, bold): the row is counted again and still stops at two lines.
    // The last chip on the second line: marked by key, without the test moving the focus again. If it no longer
    // fits it hides, and the focus moves to "More" (never to the page).
    // ("-": a switch on chip 0 when it is the only chip shown keeps a mark either way.)
    await page.locator('.tag-row .tag-chip:visible').nth(shown - 1).focus();
    await page.keyboard.press('-');
    assert.equal(await page.evaluate(() => document.activeElement.matches('.tag-chip:not([hidden]), .tag-more')), true, 'the focus stays on a control');
    const lines3 = await page.$$eval('.tag-row .tag-chips > :not([hidden])', (els) => new Set(els.map((e) => e.offsetTop)).size);
    assert.ok(lines3 <= 2, lines3 + ' lines after marking');
    await more.click();
    const sheet = page.locator('.sheet.tag-sheet[role="dialog"]');
    await sheet.waitFor();
    assert.deepEqual(await sheet.locator('.chip-title').allTextContents(), ['Used in this room', 'Other tags']);
    assert.equal(await sheet.locator('input[type="search"]').count(), 0);
    assert.equal(await sheet.locator('.tag-chip').count(), HI.tags.length);
    // A chip in the sheet opens the same menu, above the sheet.
    await sheet.locator('.tag-chip').nth(1).click();
    assert.equal(await sheet.locator('.menu[role="menu"]').count(), 1);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await sheet.waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => document.activeElement.classList.contains('tag-more')), true, 'the focus goes back to More');
  });
});

test('the real choice path saves what the old taps saved: the cursor mid-text, a switch, Remove on both marks, a choice in the sheet', async () => {
  await inRoom(async (page, id) => {
    const [a, b] = HI.tags;
    const text = 'First part. Second part.';
    await page.locator('#notes').fill(text);
    await page.locator('#notes').evaluate((el) => { el.focus(); el.setSelectionRange(11, 11); el.blur(); });
    await chip(page, a).click();
    await page.locator('.menu .menu-item', { hasText: 'Strength' }).click();
    let want = tapChip({ notes: text, tags: [] }, a, 'strength', 11);
    assert.deepEqual(await saved(page, id), { tags: want.entry.tags, notes: want.entry.notes });
    // Switch: two old taps in a row (the strength off, then the tip on), the cursor passed along.
    await chip(page, a).click();
    await page.locator('.menu .menu-item', { hasText: 'To work on' }).click();
    const off = tapChip(want.entry, a, 'strength', want.cursor);
    want = tapChip(off.entry, a, 'toWork', off.cursor);
    assert.deepEqual(await saved(page, id), { tags: want.entry.tags, notes: want.entry.notes });
    // An old entry with both marks on one tag: Remove takes out both sentences and both marks.
    await chip(page, b).focus();
    await page.keyboard.press('+');
    const both = await saved(page, id);
    const old = tapChip(Object.assign({}, both), b, 'toWork', both.notes.length).entry;
    await page.evaluate(({ id, e }) => {
      const key = 'tabulaEvents.rooms.v1';
      const raw = JSON.parse(localStorage.getItem(key));
      const list = Array.isArray(raw) ? raw : Object.values(raw);
      const r = list.find((x) => x && x.id === id);
      Object.assign(r.entries.find((x) => x.id === r.current), e);
      localStorage.setItem(key, JSON.stringify(raw));
    }, { id, e: { tags: old.tags, notes: old.notes } });
    await page.reload();
    await ready(page);
    await page.locator('.tag-row').waitFor();
    assert.equal(await chip(page, b).getAttribute('aria-label'), b.label + ', strength and to work on');
    await chip(page, b).click();
    assert.deepEqual(await page.locator('.menu .menu-hint').allTextContents(), ['Marked. + ' + b.strength, 'Marked. \u2212 ' + b.toWork, 'Both marks']);
    await page.locator('.menu .menu-item', { hasText: 'Remove' }).click();
    let gone = tapChip(old, b, 'strength', 0).entry;
    gone = tapChip(gone, b, 'toWork', 0).entry;
    assert.deepEqual(await saved(page, id), { tags: gone.tags, notes: gone.notes });
    // A choice from the "More" sheet runs the same path and paints the row's chip too.
    await page.evaluate(() => {
      const row = document.querySelector('.tag-row .tag-chips');
      for (const c of row.querySelectorAll('.tag-chip')) c.lastChild.textContent += ' with a much longer label';
      row.closest('.tag-row').style.width = (row.clientWidth - 1) + 'px';
    });
    await page.waitForFunction(() => !document.querySelector('.tag-more').hidden);
    const last = HI.tags[HI.tags.length - 1];
    await page.locator('.tag-more').click();
    const sheet = page.locator('.tag-sheet[role="dialog"]');
    await sheet.locator(`.tag-chip[data-tag="${last.id}"]`).click();
    await sheet.locator('.menu .menu-item', { hasText: 'Strength' }).click();
    const before = gone;
    const fromSheet = tapChip(before, last, 'strength', before.notes.length).entry;
    assert.deepEqual(await saved(page, id), { tags: fromSheet.tags, notes: fromSheet.notes });
    assert.equal(await sheet.locator(`.tag-chip[data-tag="${last.id}"]`).getAttribute('aria-label'), last.label + ', strength');
  }, { viewport: { width: 390, height: 844 } });
});
