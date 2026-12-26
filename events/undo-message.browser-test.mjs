// Why: two deletes within 10 seconds shared one message that kept the first Undo. Undo brought back the first thing, and
// the second one was gone for good. The message and its button are shared by both apps (core/ui.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build as buildDebate } from '../build-app.mjs';
import { build as buildEvents } from '../build-events.mjs';
import { serve } from './tools/serve.mjs';
import { loadEventData } from './js/data.js';
import { densitySeed } from './density-seed.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const DATA = await loadEventData(async (p) => JSON.parse(readFileSync(new URL(p, import.meta.url))));

async function open(t, build, items) {
  const temp = mkdtempSync(join(tmpdir(), 'undo-message-')), server = await serve(build(join(temp, 'build'))), browser = await chromium.launch();
  t.after(async () => { await browser.close(); await server.close(); rmSync(temp, { recursive: true, force: true }); });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
  await context.addInitScript((list) => { if (location.protocol === 'about:' || localStorage.getItem('seeded')) return; localStorage.setItem('seeded', '1'); for (const [k, v] of Object.entries(list)) localStorage.setItem(k, JSON.stringify(v)); }, items);
  const page = await context.newPage(), errors = []; page.on('pageerror', (e) => errors.push(e.message));
  return { page, errors, url: server.url, undo: () => page.locator('.toast-act', { hasText: 'Undo' }) };
}
const DEBATE = { 'policyJudge.settings.v1': { setupDone: true, tourOffered: true, d2NoteShown: true, aiToolsNote: 'shown', recOn: false } };

test('Debate: Undo brings back what was deleted last, and a message without a button never shows an old Undo', { timeout: 90000 }, async (t) => {
  const { page, errors, url, undo } = await open(t, buildDebate, DEBATE);
  await page.goto(url); await page.evaluate(() => acctBoot); await page.locator('#start-flow').click();
  // Saved ballots.
  await page.evaluate(() => { store.set(LOG, ['One', 'Two', 'Three'].map((aff, i) => ({ savedAt: 1e12 - i * 1e6, aff, neg: 'N' }))); renderLog(); });
  const saved = () => page.evaluate(() => store.get(LOG, []).map((x) => x.aff));
  const del = () => page.locator('[data-del="0"]').evaluate((b) => b.click());
  await del(); await del(); assert.deepEqual(await saved(), ['Three']); assert.equal(await undo().count(), 1);
  await undo().click(); assert.deepEqual(await saved(), ['Two', 'Three']);
  // Entries in the flow, by the keyboard: Delete moves on to the next entry, so two quick deletes are easy.
  await page.evaluate(() => { R = freshRound(); R.started = true; const A = L.atomicFlow, f = A.migrate(R), g = f.sheets[0].groups[0]; for (const title of ['First', 'Second', 'Third']) A.addItem(f, g, '1AC', { title }); save(); showTab('flow'); renderFlow(); });
  const items = () => page.evaluate(() => FlowItems.flow().items.filter((i) => !i.removed).map((i) => i.title));
  await page.locator('[data-entry] .item-text').first().focus(); await page.keyboard.press('Delete'); await page.keyboard.press('Delete');
  assert.deepEqual(await items(), ['Third']);
  assert.match(await undo().getAttribute('aria-label'), /Second/, 'the button names the entry it brings back');
  await undo().click(); assert.deepEqual(await items(), ['Second', 'Third']);
  // A clock reset twice: the second one has nothing to bring back, so the time from before the first comes back.
  await page.evaluate(() => { R.timeLeft[sp().id] = 100; document.querySelector('#cv-reset').click(); document.querySelector('#cv-reset').click(); });
  await undo().click(); assert.equal(await page.evaluate(() => R.timeLeft[sp().id]), 100);
  // A plain message with the same key or the same words, while an Undo waits.
  await page.evaluate(() => { window.did = []; toast('Thing removed.', { key: 'k', action: { label: 'Undo', name: 'Undo: thing', run: () => window.did.push('thing') } }); toast('Something else.', { key: 'k' }); toast('Thing removed.'); });
  const rows = await page.locator('.toast').evaluateAll((els) => els.map((e) => [e.querySelector('.toast-msg').textContent, Boolean(e.querySelector('.toast-act'))]));
  assert.ok(rows.some(([m, b]) => m === 'Something else.' && !b)); assert.equal(rows.filter(([, b]) => b).length, 1); assert.deepEqual(rows.find(([, b]) => b), ['Thing removed.', true]);
  await undo().click(); assert.deepEqual(await page.evaluate(() => window.did), ['thing']); assert.deepEqual(errors, []);
});

test('Speech Events: Undo brings back what was removed last, and a second Reset keeps the time that can come back', { timeout: 90000 }, async (t) => {
  const seed = densitySeed(DATA, Date.now()), { page, errors, url, undo } = await open(t, buildEvents, seed.storage);
  const go = async (hash, ready) => { await page.goto('about:blank'); await page.goto(url + '/' + hash); await page.locator('html[data-ready="true"]').waitFor(); await page.locator(ready).first().waitFor(); };
  const stored = (key) => page.evaluate((k) => JSON.parse(localStorage.getItem(k)), key);
  const [congressKey] = Object.keys(seed.storage).filter((k) => /congress/.test(k)), roomsKey = Object.keys(seed.storage).find((k) => /rooms/.test(k));
  // Congress: two speeches removed.
  const session = seed.storage[congressKey].sessions[0], ids = session.speeches.map((s) => s.id);
  await go('#/round/' + session.id + '/log', `[data-key="cell-${ids[0]}"]`);
  for (const id of ids.slice(0, 2)) {
    await page.locator(`[data-key="cell-${id}"]`).click(); const sheet = page.getByRole('dialog'); await sheet.waitFor();
    await sheet.locator('[data-key="more"]').click(); await page.getByRole('menuitem', { name: /Remove this speech/ }).click(); await sheet.waitFor({ state: 'detached' });
  }
  const left = async () => (await stored(congressKey)).sessions[0].speeches.map((s) => s.id);
  assert.deepEqual(await left(), ids.slice(2)); await undo().click(); assert.deepEqual(await left(), ids.slice(1));
  // The room clock, reset twice.
  const review = seed.storage[roomsKey].find((r) => r.reasonForRank), used = async () => { const r = (await stored(roomsKey)).find((x) => x.id === review.id); return r.entries.find((e) => e.id === r.current).timing.usedMs; };
  await go('#/round/' + review.id + '/judge', '#timer-adjust'); const before = await used(); assert.ok(before > 0);
  await page.locator('#timer-adjust').click(); for (let i = 0; i < 2; i++) await page.getByRole('dialog').locator('[data-adjust="reset"]').click();
  assert.equal(await used(), 0); await page.keyboard.press('Escape'); await undo().click(); assert.equal(await used(), before);
  // Rank: Start again twice, then Tap in order begun, ended with no tap and begun again.
  const ranks = async () => (await stored(roomsKey)).find((r) => r.id === review.id).entries.map((e) => e.rank).join();
  await go('#/round/' + review.id + '/rank', '.board-row');
  await page.locator('.board-row').nth(1).locator('[data-ract="up"]').click(); const mine = await ranks(); assert.equal(mine, '2,1,3,4,5,6');
  for (let i = 0; i < 2; i++) { await page.locator('#restart').click(); await page.locator('#ask-card').getByRole('button', { name: 'Start again' }).click(); await page.locator('#ask-card').waitFor({ state: 'hidden' }); }
  assert.equal(await ranks(), '1,2,3,4,5,6'); await undo().click(); assert.equal(await ranks(), mine);
  for (let i = 0; i < 3; i++) await page.locator('#tap-toggle').click();
  assert.equal(await ranks(), ',,,,,'); await undo().click(); assert.equal(await ranks(), mine); assert.deepEqual(errors, []);
});
