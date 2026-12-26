// Why: a judge edited a comment on Review, went back to the room and wrote more. The room still showed the text from
// before the edit, and the new words never reached the ballot. One comment for each student, the same on every screen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from '../build-events.mjs';
import { serve } from './tools/serve.mjs';
import { loadEventData } from './js/data.js';
import { densitySeed } from './density-seed.mjs';
import { createRoom } from './js/room.js';
import { ROOMS_KEY } from './js/store.js';
import { printModel, copyAllText } from './js/ballot.js';

const { chromium } = createRequire(import.meta.url)('playwright');
const DATA = await loadEventData(async (p) => JSON.parse(readFileSync(new URL(p, import.meta.url))));

test('a comment edited on Review is the text of the room, Rank, Review, the copy, the print and the backup', { timeout: 90000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'one-comment-')), server = await serve(build(join(temp, 'build'))), browser = await chromium.launch();
  t.after(async () => { await browser.close(); await server.close(); rmSync(temp, { recursive: true, force: true }); });
  const now = Date.now(), seed = densitySeed(DATA, now); let n = 0;
  const room = createRoom({ event: DATA.events.get('oo'), profile: DATA.profiles.get('nsda-district'), level: 'prelim', tournament: 'Example Invitational', round: 'One', entries: ['A12', 'B07', 'C31'].map((code) => ({ code, name: '' })), now, makeId: (p) => p + 'oc' + (++n) });
  // B07: a round saved by an older version of the app, edited on Review and then written on in the room.
  Object.assign(room.entries[1], { notes: 'Written in the room later.', comment: 'Edited on Review.' });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block', acceptDownloads: true });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await context.addInitScript((list) => { window.print = () => {}; if (localStorage.getItem('seeded')) return; localStorage.setItem('seeded', '1'); for (const [k, v] of Object.entries(list)) localStorage.setItem(k, JSON.stringify(v)); }, Object.assign({}, seed.storage, { [ROOMS_KEY]: [room] }));
  const page = await context.newPage(), errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(server.url + '/'); await page.locator('html[data-ready="true"]').waitFor();
  const go = async (stage, ready) => { await page.evaluate((h) => { location.hash = h; }, '#/round/' + room.id + '/' + stage); await page.locator(ready).first().waitFor(); };
  const entry = (i) => page.evaluate(([k, x]) => JSON.parse(localStorage.getItem(k))[0].entries[x], [ROOMS_KEY, i]);
  const pick = async (i) => { await go('judge', '#notes'); await page.locator(`[data-key="pick-${room.entries[i].id}"]`).click(); await page.locator('#stage-code', { hasText: room.entries[i].code }).waitFor(); };
  const box = page.locator('#notes'), id = room.entries[0].id;

  await pick(0); await box.fill('Room words.');
  await go('review', '#review-comments'); await page.locator(`[data-key="open-${id}"]`).click(); await page.getByRole('dialog').getByRole('button', { name: /^Edit/ }).click(); await page.locator('#edit-' + id).fill('Edited words.'); await page.keyboard.press('Escape');
  await pick(0); assert.equal(await box.inputValue(), 'Edited words.');
  await box.press('End'); await page.keyboard.type(' And more.');
  // A tag writes its sentence into the same text, and takes it out again.
  await page.locator('#sheet .tag-chip').first().click(); await page.locator('.menu[role="menu"] [role^="menuitem"]').first().click();
  const tagged = await box.inputValue(); assert.match(tagged, /^Edited words\. And more\. \S/); assert.equal((await entry(0)).comment, tagged); assert.equal((await entry(0)).tags.length, 1);
  await page.reload(); await box.waitFor(); assert.equal(await box.inputValue(), tagged);
  await go('rank', '.board-row'); assert.match(await page.locator('.board-row', { hasText: 'A12' }).textContent(), /Edited words\./);
  await go('review', '#review-comments'); assert.match(await page.locator('#review-comments').textContent(), /Edited words\. And more\./); assert.doesNotMatch(await page.locator('#review-comments').textContent(), /Room words/);
  await page.locator(`[data-key="copy-${id}"]`).first().click(); await page.waitForFunction((x) => navigator.clipboard.readText().then((v) => v === x), tagged);
  const saved = await page.evaluate((k) => JSON.parse(localStorage.getItem(k))[0], ROOMS_KEY), event = DATA.events.get('oo');
  for (const out of [JSON.stringify(printModel(saved, event)), copyAllText(saved, event)]) { assert.ok(out.includes(tagged)); assert.ok(!out.includes('Room words')); }
  assert.equal((await entry(0)).notes, 'Room words.', 'the text from before the edit stays in the saved round');

  // The round of the older version: the room shows the ballot's text, and both texts are kept.
  await pick(1); assert.equal(await box.inputValue(), 'Edited on Review.'); await box.press('End'); await page.keyboard.type(' New.');
  assert.deepEqual([(await entry(1)).comment, (await entry(1)).notes], ['Edited on Review. New.', 'Written in the room later.']);
  // Emptied in the room: empty everywhere, and still in the backup.
  await box.fill(''); await go('review', '#review-comments'); assert.doesNotMatch(await page.locator('#review-comments').textContent(), /Written in the room|Edited on Review/);
  await pick(1); assert.equal(await box.inputValue(), '');
  await page.evaluate(() => { location.hash = '#/settings/rounds'; }); const wait = page.waitForEvent('download'); await page.locator('#set-backup-now').click(); const file = readFileSync(await (await wait).path(), 'utf8');
  for (const words of ['Edited words. And more.', 'Room words.', 'Written in the room later.']) assert.ok(file.includes(words), words);
  // Copied, then a tag in the room, never edited on Review: Review asks for the copy again.
  const last = room.entries[2].id; await pick(2); await box.fill('Plain.'); await go('review', '#review-comments'); await page.locator(`[data-key="copy-${last}"]`).first().click();
  await page.waitForFunction(([k]) => JSON.parse(localStorage.getItem(k))[0].entries[2].commentCopiedAt, [ROOMS_KEY]);
  await pick(2); await page.locator('#sheet .tag-chip').first().click(); await page.locator('.menu[role="menu"] [role^="menuitem"]').first().click(); assert.equal((await entry(2)).commentCopiedAt, null);
  // A student with no edit on Review keeps the room's notes, as before.
  await pick(2); await box.fill('Plain notes.'); assert.deepEqual([(await entry(2)).notes, (await entry(2)).comment], ['Plain notes.', null]);
  assert.deepEqual(errors, []);
});

// Why: a judge copied the ranks and then moved a speaker: Review still said "Copied".
test('a speaker moved after the ranks were copied: Review asks for the copy again, and Undo of the move does not', { timeout: 60000 }, async (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'ranks-again-')), server = await serve(build(join(temp, 'build'))), browser = await chromium.launch();
  t.after(async () => { await browser.close(); await server.close(); rmSync(temp, { recursive: true, force: true }); });
  let n = 0; const room = createRoom({ event: DATA.events.get('oo'), profile: DATA.profiles.get('nsda-district'), level: 'prelim', tournament: 'Example Invitational', round: 'One', entries: ['A12', 'B07', 'C31'].map((code) => ({ code, name: '' })), now: Date.now(), makeId: (p) => p + 'ra' + (++n) });
  Object.assign(room, { orderSet: true, state: 'ranking' }); room.entries.forEach((e, i) => Object.assign(e, { status: 'done', rank: String(i + 1) }));
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' }); await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await context.addInitScript(([k, v]) => { if (!localStorage.getItem(k)) localStorage.setItem(k, v); }, [ROOMS_KEY, JSON.stringify([room])]);
  const page = await context.newPage(); const go = async (stage, ready) => { await page.goto(server.url + '/#/round/' + room.id + '/' + stage); await page.locator(ready).first().waitFor(); };
  const button = page.locator('[data-key="copy-ranks"]'), said = async () => (await button.textContent()).trim();
  await go('review', '#review-comments'); await button.click(); await page.locator('[data-key="copy-ranks"]', { hasText: 'again' }).waitFor();
  await go('rank', '.board-row'); await page.locator('[data-key="down-' + room.entries[0].id + '"]').click();
  await go('review', '#review-comments'); assert.equal(await said(), 'Copy ranks'); assert.doesNotMatch(await page.locator('#review-ranks').textContent(), /Copied/);
  await go('rank', '.board-row'); await page.locator('[data-key="up-' + room.entries[0].id + '"]').click();
  await go('review', '#review-comments'); assert.equal(await said(), 'Copy ranks again');
});
