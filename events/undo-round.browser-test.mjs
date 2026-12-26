// Why: the Undo message stays when the judge opens another page or round. It then did nothing (a removed speaker with
// every note was gone), or it wrote one round's speaker or order into another round. An Undo belongs to its own round.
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
import { createRoom } from './js/room.js';
import { ROOMS_KEY } from './js/store.js';
import { CONGRESS_KEY } from './congress/store.js';

const { chromium } = createRequire(import.meta.url)('playwright');
const DATA = await loadEventData(async (p) => JSON.parse(readFileSync(new URL(p, import.meta.url))));

async function open(t, build, items) {
  const temp = mkdtempSync(join(tmpdir(), 'undo-round-')), server = await serve(build(join(temp, 'build'))), browser = await chromium.launch();
  t.after(async () => { await browser.close(); await server.close(); rmSync(temp, { recursive: true, force: true }); });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
  await context.addInitScript((list) => { if (localStorage.getItem('seeded')) return; localStorage.setItem('seeded', '1'); for (const [k, v] of Object.entries(list)) localStorage.setItem(k, JSON.stringify(v)); }, items);
  const page = await context.newPage(), errors = []; page.on('pageerror', (e) => errors.push(e.message));
  return { page, errors, url: server.url, undo: () => page.locator('.toast-act', { hasText: 'Undo' }) };
}

async function events(t) {
  const now = Date.now(), seed = densitySeed(DATA, now); let id = 0;
  const room = (name, event, profile, level, codes) => { const r = createRoom({ event: DATA.events.get(event), profile: DATA.profiles.get(profile), level, tournament: 'Example Invitational', round: name, entries: codes.map((code) => ({ code, name: '' })), now, makeId: (p) => p + 'ur' + (++id) }); r.entries[0].notes = 'Words about ' + codes[0] + '.'; return r; };
  const one = room('One', 'oo', 'nsda-district', 'prelim', ['A12', 'B07', 'C31']), two = room('Two', 'oo', 'nsda-district', 'prelim', ['F22', 'G08', 'H19']), cx = room('Cross', 'ix', 'elim-large', 'elim', ['K10', 'M44', 'P51']);
  one.entries[0].timing = Object.assign({}, one.entries[0].timing, { usedMs: 61000 }); one.entries[0].status = 'done';
  cx.entries[0].cx = { by: null, ms: 42000, run: null };
  const app = await open(t, buildEvents, Object.assign({}, seed.storage, { [ROOMS_KEY]: [...seed.storage[ROOMS_KEY], one, two, cx] })), { page, url } = app;
  await page.goto(url + '/'); await page.locator('html[data-ready="true"]').waitFor();
  const go = async (r, stage, ready) => { await page.evaluate((h) => { location.hash = h; }, '#/round/' + r.id + '/' + stage); await page.locator(ready).first().waitFor(); };
  const saved = (r) => page.evaluate(([k, i]) => JSON.parse(localStorage.getItem(k)).find((x) => x.id === i), [ROOMS_KEY, r.id]);
  const words = async (r) => { const s = await saved(r); return JSON.stringify([s.current, s.orderSet, s.entries]); };
  const row = async (r, i, action) => { await page.locator(`[data-key="menu-${r.entries[i].id}"]`).click(); await page.getByRole('menuitem', { name: action }).click(); };
  return Object.assign(app, { one, two, cx, seed, go, saved, words, row });
}

test('Speech Events: Undo works on its own round after a change of page or round, and leaves the other round alone', { timeout: 120000 }, async (t) => {
  const { page, errors, undo, one, two, cx, go, saved, words, row } = await events(t);
  const codes = async (r) => (await saved(r)).entries.map((e) => e.code).join();
  // Removed in the room, taken back on Rank: the board on screen shows the speaker again.
  await go(one, 'judge', '#timer-card'); await row(one, 0, /^Remove/); assert.equal(await codes(one), 'B07,C31');
  await go(one, 'rank', '.board-row'); assert.equal(await page.locator('.board-row').count(), 2);
  await undo().click(); await page.waitForFunction(() => document.querySelectorAll('.board-row').length === 3);
  assert.equal(await codes(one), 'A12,B07,C31'); assert.equal((await saved(one)).entries[0].notes, 'Words about A12.');
  // Removed in one round, taken back in the room of another.
  await go(one, 'judge', '#timer-card'); await row(one, 0, /^Remove/); await go(two, 'judge', '#timer-card'); await page.locator('#stage-code', { hasText: 'F22' }).waitFor();
  let other = await words(two); await undo().click(); assert.equal(await codes(one), 'A12,B07,C31'); assert.equal(await words(two), other); assert.equal((await page.locator('#stage-code').textContent()).includes('F22'), true, 'the open round stays on screen');
  // The time reset in one round, taken back from My day.
  await go(one, 'judge', '#timer-adjust'); await page.locator(`[data-key="pick-${one.entries[0].id}"]`).click(); await page.locator('#timer-adjust').click(); await page.getByRole('dialog').locator('[data-adjust="reset"]').click(); await page.keyboard.press('Escape');
  assert.equal((await saved(one)).entries[0].timing.usedMs, 0); await page.evaluate(() => { location.hash = '#/'; }); await page.locator('#md-start').waitFor();
  await undo().click(); assert.equal((await saved(one)).entries[0].timing.usedMs, 61000); assert.equal((await saved(one)).entries[0].status, 'done');
  // Cross-ex time and cross-entered, taken back in another round.
  await go(cx, 'judge', '[data-cxact="reset"]'); await page.locator('[data-cxact="reset"]').click(); assert.equal((await saved(cx)).entries[0].cx.ms, 0);
  await go(two, 'judge', '#timer-card'); await page.locator('#stage-code', { hasText: 'F22' }).waitFor(); other = await words(two); await undo().click(); assert.equal((await saved(cx)).entries[0].cx.ms, 42000); assert.equal(await words(two), other);
  // No show, moved and cross-entered, taken back in another round; and a question that is still open when the round changes.
  const start = await words(cx);
  for (const action of [/no show/i, /^Move down/, /^Cross-entered/]) {
    await go(cx, 'judge', '#timer-card'); await page.locator('#stage-code', { hasText: 'K10' }).waitFor(); await row(cx, 1, action);
    if (String(action).includes('Cross')) await page.locator('#ask-card').getByRole('button', { name: 'Mark cross-entered' }).click();
    await page.waitForFunction(([k, i, was]) => { const s = JSON.parse(localStorage.getItem(k)).find((x) => x.id === i); return JSON.stringify([s.current, s.orderSet, s.entries]) !== was; }, [ROOMS_KEY, cx.id, start]);
    await go(two, 'judge', '#timer-card'); await page.locator('#stage-code', { hasText: 'F22' }).waitFor(); other = await words(two); await undo().click();
    const e = (await saved(cx)).entries; assert.deepEqual([e.map((x) => x.code).join(), e[1].status], ['K10,M44,P51', 'waiting'], String(action)); assert.equal(await words(two), other);
  }
  await go(cx, 'judge', '#timer-card'); await page.locator('#stage-code', { hasText: 'K10' }).waitFor(); const kept = await words(cx); await row(cx, 1, /^Cross-entered/); await page.locator('#ask-card').waitFor();
  await page.evaluate((h) => { location.hash = h; }, '#/round/' + two.id + '/judge'); await page.locator('#stage-code', { hasText: 'F22' }).waitFor(); await page.locator('#ask-card').getByRole('button', { name: 'Mark cross-entered' }).click();
  assert.equal(await words(cx), kept); assert.equal(await words(two), other);
  // Start again and Tap in order, taken back in another round's Rank.
  await go(one, 'rank', '.board-row'); await page.locator('.board-row').nth(1).locator('[data-ract="up"]').click(); const mine = await words(one);
  await page.locator('#restart').click(); await page.locator('#ask-card').getByRole('button', { name: 'Start again' }).click(); await page.locator('#ask-card').waitFor({ state: 'hidden' });
  await go(two, 'rank', '.board-row'); await page.locator('.board-row', { hasText: 'F22' }).waitFor(); other = await words(two); await undo().click(); assert.equal(await words(one), mine); assert.equal(await words(two), other, 'Start again');
  await go(one, 'rank', '.board-row'); await page.locator('.board-row', { hasText: 'A12' }).waitFor(); await page.locator('#tap-toggle').click(); await go(two, 'rank', '.board-row'); await page.locator('.board-row', { hasText: 'F22' }).waitFor(); other = await words(two);
  await undo().click(); assert.equal(await words(one), mine); assert.equal(await words(two), other, 'Tap in order');
  // The judge goes back while the question is open: the answer changes nothing in the round that shows then.
  await page.locator('#restart').click(); await page.locator('#ask-card').waitFor(); await page.evaluate((h) => { location.hash = h; }, '#/round/' + one.id + '/rank'); await page.locator('.board-row', { hasText: 'A12' }).waitFor();
  await page.locator('#ask-card').getByRole('button', { name: 'Start again' }).click(); assert.equal(await words(one), mine);
  assert.deepEqual(errors, []);
});

test('Congress: Undo of a removed speech shows on the Rank page of the same session', { timeout: 60000 }, async (t) => {
  const { page, errors, undo, seed } = await events(t), session = seed.storage[CONGRESS_KEY].sessions[0], speech = session.speeches[0].id;
  await page.evaluate((h) => { location.hash = h; }, '#/round/' + session.id + '/log'); await page.locator(`[data-key="cell-${speech}"]`).click(); const sheet = page.getByRole('dialog');
  await sheet.locator('[data-key="more"]').click(); await page.getByRole('menuitem', { name: /Remove this speech/ }).click(); await sheet.waitFor({ state: 'detached' });
  await page.evaluate((h) => { location.hash = h; }, '#/round/' + session.id + '/review'); await page.getByRole('heading', { name: 'Review and copy' }).waitFor(); const without = await page.locator('.cg-screen').textContent();
  await undo().click(); await page.waitForFunction((was) => document.querySelector('.cg-screen').textContent !== was, without);
  assert.equal(await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).sessions[0].speeches.length, CONGRESS_KEY), session.speeches.length); assert.deepEqual(errors, []);
});

test('Debate: an Undo of one round never changes the round opened after it', { timeout: 60000 }, async (t) => {
  const { page, errors, url, undo } = await open(t, buildDebate, { 'policyJudge.settings.v1': { setupDone: true, tourOffered: true, d2NoteShown: true, aiToolsNote: 'shown', recOn: false } });
  await page.goto(url); await page.evaluate(() => acctBoot); await page.locator('#start-flow').click();
  const next = () => page.evaluate(() => { R = freshRound(); R.started = true; R.aff.team = 'Second AB'; R.timeLeft[sp().id] = 200; L.atomicFlow.migrate(R); save(); window.was = JSON.stringify(R); });
  for (const act of [
    () => { R.timeLeft[sp().id] = 100; document.querySelector('#cv-reset').click(); },
    () => { R.aff.team = 'First AB'; R.neg.team = 'First CD'; document.querySelector('#paste-round-swap').click(); },
    () => { R.prepLeft[L.prepClocks(FMT())[0].id] = 60; const p = document.querySelector('#prep-min'); p.value = '3'; p.dispatchEvent(new Event('change')); },
  ]) {
    await page.evaluate(() => { R = freshRound(); R.started = true; save(); }); await page.evaluate(act); await undo().waitFor(); await next();
    const text = await page.locator('.toast-msg').allTextContents(); await undo().click(); assert.deepEqual(await page.evaluate(() => Object.keys(R).filter((k) => JSON.stringify(R[k]) !== JSON.stringify(JSON.parse(window.was)[k]))), [], text.join()); assert.equal(await page.locator('.toast').count(), 0, 'and no line says that it did');
  }
  // News of an assigned round makes a new object of the same round: the deleted entry still comes back.
  await page.evaluate(() => { const A = L.atomicFlow, f = A.migrate(R); A.addItem(f, f.sheets[0].groups[0], '1AC', { title: 'First' }); save(); showTab('flow'); renderFlow(); });
  await page.locator('[data-entry] .item-text').first().focus(); await page.keyboard.press('Delete'); await page.evaluate(() => { R = { ...R }; }); await undo().click();
  assert.equal(await page.evaluate(() => FlowItems.flow().items.filter((i) => !i.removed).length), 1); assert.deepEqual(errors, []);
});

// Why: the speaker on screen was removed by mistake, the judge wrote for the next one and then pressed Undo. The page went back to
// the first speaker, and the words written on went to that student.
test('Speech Events: Undo of a removal stays on the next speaker when the judge has written for them', { timeout: 120000 }, async (t) => {
  const { page, errors, undo, one, go, saved, row } = await events(t), notes = page.locator('#notes');
  const words = async () => { const r = await saved(one); return [r.entries.find((e) => e.id === r.current).code, r.entries.map((e) => e.code).join(), ...r.entries.map((e) => e.notes)]; };
  const was = one.entries.map((e) => e.notes);
  await go(one, 'judge', '#notes'); await page.locator(`[data-key="pick-${one.entries[0].id}"]`).click(); await row(one, 0, /^Remove/); await page.locator('#stage-code', { hasText: 'B07' }).waitFor();
  await notes.fill('For B07'); await undo().click(); await page.locator(`[data-key="pick-${one.entries[0].id}"]`).waitFor();
  await notes.press('Control+End'); await page.keyboard.type(' and more');
  assert.deepEqual(await words(), ['B07', 'A12,B07,C31', was[0], 'For B07 and more', was[2]]);
  // Nothing done in between: the speaker comes back on screen, as before.
  await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(100); // a scroll closes the row menu
  await row(one, 1, /^Remove/); await page.locator('#stage-code', { hasText: 'C31' }).waitFor(); await undo().click(); await page.locator('#stage-code', { hasText: 'B07' }).waitFor();
  assert.deepEqual([(await words())[0], await notes.inputValue(), errors], ['B07', 'For B07 and more', []]);
});
