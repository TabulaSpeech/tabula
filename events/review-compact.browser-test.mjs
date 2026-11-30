// Why: on the real page a row tap must open the full comment with Previous / Next, rare actions must sit in "⋯", and what lands on the clipboard must match the text from before this change.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { build } from '../build-events.mjs';
import { serve } from './tools/serve.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const FX = JSON.parse(readFileSync(new URL('./fixtures/review-copy.json', import.meta.url), 'utf8'));
const KEY = 'tabulaEvents.rooms.v1';
let server, browser, out;
before(async () => { out = mkdtempSync(join(tmpdir(), 'events-review-')); server = await serve(build(out)); browser = await chromium.launch(); });
after(async () => { await browser?.close(); await server?.close(); if (out) rmSync(out, { recursive: true, force: true }); });

async function visit(fn, width = 1280, theme = 'light') {
  const context = await browser.newContext({ viewport: { width, height: 844 }, colorScheme: theme, reducedMotion: 'reduce', serviceWorkers: 'block' });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: server.url });
  await context.addInitScript(([key, room]) => { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify([room])); }, [KEY, FX.room]);
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  try {
    await page.goto(server.url + '/#/review/fixture-room');
    await page.locator('#review-status').waitFor();
    await fn(page);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}
const clip = (page) => page.evaluate(() => navigator.clipboard.readText());
const saved = (page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k)).find((r) => r.id === 'fixture-room'), KEY);
const sheet = (page) => page.locator('.review-sheet');

test('Copy ranks is the one main button, and each row has one Copy', () => visit(async (page) => {
  assert.equal(await page.locator('#screen .b.primary').count(), 1);
  assert.match(await page.locator('#screen .b.primary').innerText(), /Copy ranks/);
  for (const row of await page.locator('.review-row').all()) assert.ok(await row.locator('[data-vact="copy"]').count() <= 1);
  assert.equal(await page.locator('#screen [data-vact="edit"], #screen [data-vact="copyall"], #screen .order-toggle').count(), 0);
  assert.equal(await page.locator('#screen [data-vact^="clean"], #screen [data-vact^="room-"]').count(), 0, 'no AI control without a key');
}));

test('a row tap opens the full comment; Previous / Next walk the rows in rank order; Esc returns to the row', () => visit(async (page) => {
  await page.locator('[data-key="open-' + FX.room.entries.find((e) => e.code === 'C33').id + '"]').click();
  await sheet(page).waitFor();
  assert.equal(await sheet(page).getAttribute('aria-modal'), 'true');
  assert.match(await sheet(page).innerText(), /Comment · C33[\s\S]*Clear structure\. Ranked first because of the close\.[\s\S]*Says why this rank[\s\S]*Copy comment[\s\S]*1 of 4/);
  await sheet(page).getByRole('button', { name: 'Next' }).click();
  assert.match(await sheet(page).innerText(), /Comment · A12[\s\S]*Strong open\.\nNext time, slow the close\.[\s\S]*2 of 4/);
  await page.keyboard.press('ArrowRight');
  assert.match(await sheet(page).innerText(), /Comment · B07[\s\S]*3 of 4/);
  await page.keyboard.press(']');
  assert.match(await sheet(page).innerText(), /Reason for rank[\s\S]*C33 held the room[\s\S]*4 of 4/);
  await sheet(page).getByRole('button', { name: 'Previous' }).click();
  assert.match(await sheet(page).innerText(), /Comment · B07/);
  await page.keyboard.press('Escape');
  await sheet(page).waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => document.activeElement.dataset.vact), 'open');
}));

test('Edit in the sheet saves, and the row and the checks follow', () => visit(async (page) => {
  const b07 = FX.room.entries.find((e) => e.code === 'B07').id;
  await page.locator(`[data-key="open-${b07}"]`).click();
  await sheet(page).getByRole('button', { name: 'Edit' }).click();
  const box = sheet(page).locator('textarea[data-vfield="comment"]');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.vfield), 'comment');
  await box.fill('Good energy.\nNext time, slow down.');
  assert.match(await page.locator(`[data-row="${b07}"]`).innerText(), /Good energy\./);
  assert.match(await page.locator('#review-checks').innerText(), /All checks met\./);
  assert.equal((await saved(page)).entries.find((e) => e.id === b07).comment, 'Good energy.\nNext time, slow down.');
  await sheet(page).getByRole('button', { name: 'Close' }).click();
  await sheet(page).waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => document.activeElement.dataset.key), 'open-' + b07, 'focus goes back to the row after an edit');
}));

test('clipboard text matches the fixture: ranks, a row, the sheet and Copy all from the menu', () => visit(async (page) => {
  await page.locator('[data-vact="copy"][data-what="ranks"]').click();
  await page.waitForFunction((k) => JSON.parse(localStorage.getItem(k))[0].ranksCopiedAt, KEY);
  assert.equal(await clip(page), FX.ranks);
  const a12 = FX.room.entries.find((e) => e.code === 'A12').id;
  await page.locator(`[data-vact="copy"][data-what="${a12}"]`).click();
  await page.waitForFunction(([k, id]) => JSON.parse(localStorage.getItem(k))[0].entries.find((e) => e.id === id).commentCopiedAt, [KEY, a12]);
  assert.equal(await clip(page), FX.comments[a12]);
  await page.locator('[data-key="open-reason"]').click();
  await sheet(page).getByRole('button', { name: /Copy reason/ }).click();
  await page.waitForFunction((k) => JSON.parse(localStorage.getItem(k))[0].reasonCopiedAt, KEY);
  assert.equal(await clip(page), FX.reason);
  assert.equal(await sheet(page).count(), 1, 'the sheet stays open after a copy');
  await page.keyboard.press('Escape');
  await page.locator('#review-more').click();
  const menu = page.getByRole('menu');
  assert.deepEqual(await menu.getByRole('menuitem').allInnerTexts(), ['Copy all', 'Print', 'Show speaking order\nNow: rank order']);
  await menu.getByRole('menuitem', { name: 'Copy all' }).click();
  await page.waitForFunction((t) => navigator.clipboard.readText().then((x) => x === t), FX.copyAll);
  assert.equal(await clip(page), FX.copyAll);
}));

test('the menu switches the rows to speaking order and back', () => visit(async (page) => {
  const codes = () => page.locator('.review-row .code').allInnerTexts();
  assert.deepEqual(await codes(), ['C33', 'A12', 'B07']);
  await page.locator('#review-more').click();
  await page.getByRole('menuitem', { name: 'Show speaking order' }).click();
  assert.deepEqual(await codes(), ['A12', 'B07', 'C33']);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'review-more', 'focus goes back to the menu button');
  await page.keyboard.press('Enter');
  await page.getByRole('menuitem', { name: 'Show rank order' }).click();
  assert.deepEqual(await codes(), ['C33', 'A12', 'B07']);
}));

test('phone: 44 px targets, no sideways scroll, and the sheet is a bottom sheet', () => visit(async (page) => {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  for (const el of await page.locator('.review-open, .review-row [data-vact="copy"], #review-more').all()) {
    const b = await el.boundingBox();
    assert.ok(b.height >= 44 && b.width >= 44, JSON.stringify(b));
  }
  await page.locator('.review-open').first().click();
  await sheet(page).waitFor();
  const box = await sheet(page).boundingBox();
  assert.ok(Math.abs(box.y + box.height - 844) <= 2, 'pinned to the bottom');
}, 390, 'dark'));

// The comment area is class "cmt-sheet" now (core/sheet.css owns "sheet"); it must still sit in the page flow.
test('the shared sheet styles leave the Room comment area (class "cmt-sheet") in the page flow', () => visit(async (page) => {
  await page.goto(server.url + '/#/new/oo');
  await page.locator('#setup-paste').fill('A12\nB07');
  await page.locator('#setup-start').click();
  await page.locator('#sheet.cmt-sheet').waitFor({ state: 'attached' });
  const s = await page.locator('#sheet.cmt-sheet').evaluate((el) => { const cs = getComputedStyle(el); return [cs.position, cs.display, cs.boxShadow, cs.borderTopWidth]; });
  assert.deepEqual(s, ['static', 'grid', 'none', '0px']);
}, 390));
