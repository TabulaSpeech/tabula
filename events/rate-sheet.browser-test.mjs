// Why: rating moved into a detail sheet; this checks in a real browser that a row opens it, a digit rates without moving on, Enter moves on, the app keys wait, and focus comes back to the row.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, extname } from 'node:path';
import { build } from '../build-events.mjs';
import { loadEventData } from './js/data.js';
import { densitySeed } from './density-seed.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const HOST = 'https://events.tabulaspeech.dev';
const SEED_PAGE = '/__rate-sheet-seed';
const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const DATA = await loadEventData(async (p) => JSON.parse(readFileSync(new URL(p, import.meta.url))));

async function fixture(t) {
  const temp = mkdtempSync(join(tmpdir(), 'events-rate-sheet-'));
  const out = build(join(temp, 'build'));
  const browser = await chromium.launch();
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const errors = [];
  context.on('page', (page) => { page.on('pageerror', (e) => errors.push(e.message)); });
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== HOST) return route.fulfill({ contentType: 'text/html', body: '<h1>Elsewhere</h1>' });
    if (url.pathname === SEED_PAGE) return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>seed</title>' });
    const file = join(out, url.pathname === '/' ? 'index.html' : url.pathname);
    if (!existsSync(file)) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ contentType: MIME[extname(file)] || 'application/octet-stream', body: readFileSync(file) });
  });
  t.after(async () => { await browser.close(); rmSync(temp, { recursive: true, force: true }); });
  const page = await context.newPage();
  const now = new Date().setHours(12, 0, 0, 0);
  await page.clock.setFixedTime(now);
  const seed = densitySeed(DATA, now);
  await page.goto(HOST + SEED_PAGE);
  await page.evaluate((items) => { localStorage.clear(); for (const [k, v] of Object.entries(items)) localStorage.setItem(k, JSON.stringify(v)); }, seed.storage);
  return { page, errors, rate: seed.screens.find((s) => s.name === 'rate') };
}

async function openRate(page, rate, width) {
  await page.setViewportSize({ width, height: 844 });
  await page.goto('about:blank');
  await page.goto(HOST + '/' + rate.hash);
  await page.locator('html[data-ready="true"]').waitFor();
  await page.locator(rate.ready).first().waitFor();
}

// The sheet's visible controls (the dialog only).
const sheetControls = (page) => page.evaluate(() => [...document.querySelectorAll('.sheet button, .sheet a[href], .sheet input, .sheet textarea, .sheet select')]
  .filter((el) => el.checkVisibility() && el.getBoundingClientRect().width > 1).length);
// The Rate screen's own visible controls (header excluded).
const screenControls = (page) => page.evaluate(() => [...document.querySelectorAll('#screen button, #screen a[href], #screen input, #screen textarea, #screen select, #screen summary')]
  .filter((el) => el.checkVisibility() && el.getBoundingClientRect().width > 1).length);

test('Rate: one row per speaker; the sheet rates by tap, digit and Enter; app keys wait; focus returns', { timeout: 120000 }, async (t) => {
  const { page, errors, rate } = await fixture(t);
  for (const width of [390, 1280]) {
    await openRate(page, rate, width);
    const rows = page.locator('#rate-list .rate-row');
    assert.equal(await rows.count(), 5);
    // Back + 5 rows + the footer's 2 + Room notes.
    assert.equal(await screenControls(page), 9, `@${width}: the Rate screen's own controls`);
    const firstRowBox = await rows.first().locator('.rate-open').boundingBox();
    assert.ok(firstRowBox.height >= 56, `@${width}: a row is at least 56 px tall`);
    assert.equal(await page.locator('#ballot-foot').getByRole('button', { name: 'Go to first unrated' }).count(), 1);
    assert.equal(await page.locator('#bf-progress').textContent(), '2 of 5 rated');

    // The footer link opens the first unrated speaker (the 3rd in the seed).
    await page.locator('#ballot-foot .bf-go').click();
    const sheet = page.getByRole('dialog');
    await sheet.waitFor();
    assert.equal(await sheet.locator('.sheet-pos').textContent(), '3 of 5');
    assert.match(await sheet.locator('.sheet-title').textContent(), /^[A-Z]\d+ · \d+:\d\d$/);
    assert.equal(await sheet.locator('.rs-label').textContent(), 'Your rating');
    assert.equal(await sheetControls(page), 13, `@${width}: 10 cells + Previous + Next + Close`);
    assert.equal(await sheet.locator('[role="radio"], [role="radiogroup"]').count(), 0);
    for (const b of await sheet.locator('.rate-cell').all()) {
      const box = await b.boundingBox();
      assert.ok(box.width >= 44 && box.height >= 44, `@${width}: a cell is 44 px`);
    }
    const rowsOfCells = new Set(await sheet.locator('.rate-cell').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top))));
    assert.equal(rowsOfCells.size, width >= 560 ? 1 : 2, `@${width}: ${width >= 560 ? 'one row of 10' : '2 rows of 5'}`);

    // A digit rates and stays; Enter moves on; 0 is 10.
    const hash = await page.evaluate(() => location.hash);
    await page.keyboard.press('6');
    assert.equal(await sheet.locator('.rs-figure').textContent(), '6');
    assert.equal(await sheet.locator('.sheet-pos').textContent(), '3 of 5', 'a digit does not move on');
    assert.equal(await sheet.locator('.rs-saved').textContent(), 'Saved');
    assert.equal(await sheet.locator('.rate-cell.on').getAttribute('aria-pressed'), 'true');
    await page.keyboard.press('Enter');
    assert.equal(await sheet.locator('.sheet-pos').textContent(), '4 of 5');
    await page.keyboard.press('0');
    assert.equal(await sheet.locator('.rs-figure').textContent(), '10');
    // Enter on a focused cell moves on and does not also press the cell.
    await sheet.locator('.rate-cell[data-rcell="5"]').click();
    assert.equal(await sheet.locator('.rs-figure').textContent(), '5');
    assert.equal(await page.evaluate(() => document.activeElement.dataset.rcell), '5', 'focus stays on the tapped cell');
    await page.keyboard.press('Enter');
    assert.equal(await sheet.locator('.sheet-pos').textContent(), '5 of 5');
    assert.equal(await page.locator('#rate-list .rate-row').nth(3).locator('.rv.on').textContent(), '5', 'Enter did not toggle the cell off');
    // [ and ] are Previous and Next.
    await page.keyboard.press('[');
    assert.equal(await sheet.locator('.sheet-pos').textContent(), '4 of 5');
    // The app keymap waits: ⌘K / Ctrl+K does not open the palette over the sheet.
    await page.keyboard.press('Control+k');
    assert.equal(await page.locator('#pal-input').filter({ visible: true }).count(), 0, 'the palette stays shut');
    assert.equal(await page.evaluate(() => location.hash), hash, 'no screen change while the sheet is open');

    // Esc closes; focus is back on the row the sheet showed last (the 4th).
    await page.keyboard.press('Escape');
    await sheet.waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => document.activeElement.closest('.rate-row') && [...document.querySelectorAll('.rate-row')].indexOf(document.activeElement.closest('.rate-row'))), 3);
    await page.keyboard.press('Control+k');
    assert.equal(await page.locator('#pal-input').filter({ visible: true }).count(), 1, 'with the sheet shut, the palette key works again');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#rate-list .rv.on').count(), 4);
    assert.equal(await page.locator('#rate-list .rv.open').count(), 1);

    // Clear the two ratings again for the next width.
    for (const i of [2, 3]) {
      await page.locator('#rate-list .rate-open').nth(i).click();
      const on = sheet.locator('.rate-cell.on');
      await on.click();
      await page.keyboard.press('Escape');
      await sheet.waitFor({ state: 'detached' });
    }
    assert.equal(await page.locator('#rate-list .rv.open').count(), 3);
  }
  assert.deepEqual(errors, []);
});

test('Rank: a row detail opens in the same sheet, with Edit comment, Move up, Move down, Previous, Next, Close', { timeout: 120000 }, async (t) => {
  const { page, errors } = await fixture(t);
  // The seed's Review round is ranked and has a comment on every row; open its Rank stage.
  const hash = await page.evaluate(() => { const rooms = JSON.parse(Object.entries(localStorage).find(([k]) => /rooms/i.test(k))[1]); return '#/round/' + rooms[1].id + '/rank'; });
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('about:blank');
    await page.goto(HOST + '/' + hash);
    await page.locator('html[data-ready="true"]').waitFor();
    await page.locator('.board-row').first().waitFor();
    await page.locator('.board-row').nth(1).locator('.board-comment').click();
    const sheet = page.getByRole('dialog');
    await sheet.waitFor();
    assert.equal(await sheet.locator('.sheet-pos').textContent(), '2 of 6');
    assert.match(await sheet.locator('.sheet-title').textContent(), / · Rank 2$/);
    assert.match(await sheet.locator('.sheet-body').textContent(), /Thoughtful cutting; work on pacing\./);
    const names = await sheet.locator('a[href], button').evaluateAll((els) => els.filter((e) => e.checkVisibility()).map((e) => (e.getAttribute('aria-label') || e.textContent).replace(/[‹›]/g, '').trim()));
    for (const name of ['Edit comment', 'Move up', 'Move down', 'Previous', 'Next', 'Close']) assert.ok(names.includes(name), `@${width}: ${name} is there (${names.join(', ')})`);
    if (width < 820) for (const b of await sheet.locator('.row-sheet-acts .b').all()) assert.ok((await b.boundingBox()).height >= 44, '44 px on a phone');
    const code = (await sheet.locator('.sheet-title').textContent()).split(' · ')[0];
    await sheet.getByRole('button', { name: 'Move down' }).click();
    assert.match(await sheet.locator('.sheet-title').textContent(), / · Rank 3$/, 'the same speaker, one rank lower');
    assert.equal(await sheet.locator('.sheet-pos').textContent(), '3 of 6', 'Previous and Next follow the board order');
    assert.equal(await page.evaluate(() => document.activeElement.dataset.dmove), 'down', 'focus stays on Move down');
    await sheet.getByRole('button', { name: 'Move up' }).click();
    assert.match(await sheet.locator('.sheet-title').textContent(), / · Rank 2$/);
    await page.keyboard.press('ArrowRight');
    assert.equal(await sheet.locator('.sheet-pos').textContent(), '3 of 6');
    await page.keyboard.press('Escape');
    await sheet.waitFor({ state: 'detached' });
    assert.ok(await page.evaluate(() => Boolean(document.activeElement.closest('.board-row'))), 'focus is back on the board');
    assert.equal(await page.locator('.board-row').nth(1).locator('.code').textContent(), code, 'the board is as it was');
  }
  assert.deepEqual(errors, []);
});

// Why: "Edit comment" on Rank opened the room at the speaker used last, so a judge could write on another student's ballot.
test('Rank: Edit comment opens the room at the speaker of that comment', { timeout: 180000 }, async (t) => {
  const { page, errors } = await fixture(t);
  const id = await page.evaluate(() => JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => /rooms/i.test(k))))[1].id);
  const saved = () => page.evaluate((rid) => JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => /rooms/i.test(k)))).find((r) => r.id === rid), id);
  // The round as a judge left it: change it in the store, then load Rank fresh.
  async function rank(width, fn, arg) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(HOST + SEED_PAGE);
    await page.evaluate(([rid, src, a]) => {
      const key = Object.keys(localStorage).find((k) => /rooms/i.test(k)), rooms = JSON.parse(localStorage.getItem(key));
      (0, eval)(src)(rooms.find((r) => r.id === rid), a); localStorage.setItem(key, JSON.stringify(rooms));
    }, [id, '(' + fn + ')', arg]);
    await page.goto(HOST + '/#/round/' + id + '/rank');
    await page.locator('html[data-ready="true"]').waitFor(); await page.locator('.board-row').first().waitFor();
  }
  const open = async (code) => { await page.locator('.board-row', { has: page.locator('.code', { hasText: code }) }).locator('.board-comment').click(); await page.getByRole('dialog').waitFor(); };
  const edit = () => page.getByRole('dialog').getByRole('link', { name: 'Edit comment' });
  const inRoom = async (code, words) => {
    await page.locator('#notes').waitFor();
    assert.equal((await page.locator('#stage-code').textContent()).includes(code), true, words + ': the room is at ' + code + ', not ' + await page.locator('#stage-code').textContent());
    assert.match(await page.locator('#stage').textContent(), new RegExp('Comments for ' + code), words);
  };
  const used = (r, code) => { r.current = r.entries.find((e) => e.code === code).id; for (const e of r.entries) e.status = 'done'; };
  for (const width of [390, 1280]) {
    // D04 was the last one in the room. The comment is B07's, and what the judge types lands there.
    await rank(width, used.toString(), 'D04'); await open('B07'); await edit().click(); await inRoom('B07', '@' + width);
    await page.locator('#notes').fill('Words for B07 at ' + width);
    let r = await saved(); assert.equal(r.entries.find((e) => e.code === 'B07').notes, 'Words for B07 at ' + width);
    assert.equal(r.entries.find((e) => e.code === 'D04').notes, 'Thoughtful cutting; work on pacing.');
    await page.reload(); await page.locator('html[data-ready="true"]').waitFor(); await inRoom('B07', '@' + width + ' after a reload');
    // Next in the sheet: the speaker who shows now, not the one it opened with.
    await rank(width, used.toString(), 'D04'); await open('B07'); await page.keyboard.press('ArrowRight');
    const now = (await page.getByRole('dialog').locator('.sheet-title').textContent()).split(' ')[0]; assert.equal(now, 'C31');
    await edit().focus(); await page.keyboard.press('Enter'); await inRoom('C31', '@' + width + ' after Next, by keyboard');
    // Nobody was opened yet, and the speaker used last is a no show now.
    await rank(width, '(r) => { r.current = null; }'); await open('E19'); await edit().click(); await inRoom('E19', '@' + width + ' nobody opened yet');
    await rank(width, '(r) => { const d = r.entries.find((e) => e.code === "D04"); r.current = d.id; d.status = "noShow"; }'); await open('B07'); await edit().click(); await inRoom('B07', '@' + width + ' the last one is a no show');
  }
  const store = (src) => page.evaluate(([rid, f]) => { const key = Object.keys(localStorage).find((k) => /rooms/i.test(k)), rooms = JSON.parse(localStorage.getItem(key)); (0, eval)(f)(rooms.find((r) => r.id === rid)); localStorage.setItem(key, JSON.stringify(rooms)); }, [id, src]);
  // A browser that cannot save: the judge stays on Rank, and no other speaker opens.
  await rank(390, used.toString(), 'D04'); await open('B07'); await page.evaluate(() => { Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); }; });
  await edit().click(); await page.waitForTimeout(200); const at = await page.locator('#stage-code').count() ? await page.locator('#stage-code').textContent() : 'Rank'; assert.equal(at, 'Rank');
  // The middle button opens a new tab: the speaker is picked there too.
  await rank(1280, used.toString(), 'D04'); await open('B07'); { const tab = page.context().waitForEvent('page'); await edit().click({ button: 'middle' }); await (await tab).close(); }
  { const r = await saved(); assert.equal(r.current, r.entries.find((e) => e.code === 'B07').id); assert.match(page.url(), /\/rank$/); }
  // The speaker left the round while the sheet was open: no other speaker opens; the sheet closes and the board follows.
  await rank(390, used.toString(), 'D04'); await open('B07'); await store('(r) => { r.entries = r.entries.filter((e) => e.code !== "B07"); }');
  await edit().click(); await page.getByRole('dialog').waitFor({ state: 'detached' });
  assert.match(page.url(), /\/rank$/); assert.equal(await page.locator('.board-row').count(), 5); assert.equal((await saved()).entries.length, 5);
  assert.deepEqual(errors, []);
});

test('Rate, wide scale: Tab leaves the number box for the next control, Enter on + raises it, Esc shows the row', { timeout: 120000 }, async (t) => {
  const { page, errors, rate } = await fixture(t);
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => /rooms/i.test(k));
    const rooms = JSON.parse(localStorage.getItem(key));
    rooms[0].profile = Object.assign({}, rooms[0].profile, { rating: { min: 70, max: 100, step: 1 } });
    for (const e of rooms[0].entries) delete e.rating;
    localStorage.setItem(key, JSON.stringify(rooms));
  });
  await openRate(page, rate, 390);
  await page.setViewportSize({ width: 390, height: 400 });
  await page.locator('.rate-open').first().click();
  const sheet = page.getByRole('dialog');
  await sheet.locator('.rate-num').fill('85');
  assert.equal(await sheet.locator('.rs-figure').textContent(), '85', 'the figure follows the typing');
  await page.keyboard.press('Tab');
  await page.waitForTimeout(50);
  assert.equal(await page.evaluate(() => document.activeElement.dataset.ract), 'plus', 'Tab reaches + after the redraw');
  await page.keyboard.press('Enter');
  assert.equal(await sheet.locator('.sheet-pos').textContent(), '1 of 5', 'Enter on + does not move on');
  assert.equal(await sheet.locator('.rs-figure').textContent(), '86');
  await sheet.locator('.sheet-next').click();
  for (let i = 0; i < 3; i++) await sheet.locator('.sheet-next').click();
  assert.equal(await sheet.locator('.sheet-pos').textContent(), '5 of 5');
  await page.keyboard.press('Escape');
  await sheet.waitFor({ state: 'detached' });
  const top = await page.evaluate(() => document.activeElement.getBoundingClientRect().bottom <= innerHeight);
  assert.equal(top, true, 'the row focus came back to is in view');
  assert.deepEqual(errors, []);
});

test('any shared sheet stops the app keys: Ctrl+K does not open the palette over the picker confirm sheet', { timeout: 120000 }, async (t) => {
  const { page, errors } = await fixture(t);
  await page.setViewportSize({ width: 1280, height: 844 });
  await page.goto(HOST + '/#/pick');
  await page.locator('html[data-ready="true"]').waitFor();
  await page.locator('.pk-pick').first().click();
  await page.locator('.sheet-wrap').waitFor();
  await page.keyboard.press('Control+k');
  assert.equal(await page.locator('#pal-input').filter({ visible: true }).count(), 0, 'the palette stays shut');
  assert.equal(await page.locator('.sheet-wrap').count(), 1, 'the sheet stays open');
  await page.keyboard.press('Escape');
  await page.locator('.sheet-wrap').waitFor({ state: 'detached' });
  await page.keyboard.press('Control+k');
  assert.equal(await page.locator('#pal-input').filter({ visible: true }).count(), 1, 'with no sheet open, Ctrl+K opens the palette');
  assert.deepEqual(errors, []);
});

// Why: leaving a box in the rating sheet redrew the sheet during the press, so the press on - or + did nothing, and a
// judge had to press again.
test('Rate sheet: number boxes for the rating and the rubric keep each value and each press', { timeout: 60000 }, async (t) => {
  const { page, errors, rate } = await fixture(t);
  const id = rate.hash.split('/')[2];
  // Wide ranges, so the sheet shows boxes with - and + (no profile of the app has both on the Rate screen).
  await page.evaluate((rid) => {
    for (const k of Object.keys(localStorage)) {
      const v = JSON.parse(localStorage.getItem(k));
      const r = Array.isArray(v) && v.find((x) => x && x.id === rid && x.profile);
      if (!r) continue;
      Object.assign(r.profile, { rating: { min: 70, max: 100, step: 1 }, rubric: [{ id: 'voice', label: 'Voice', min: 0, max: 40 }, { id: 'body', label: 'Body', min: 0, max: 40 }] });
      for (const e of r.entries) { e.rating = null; delete e.rubric; }
      localStorage.setItem(k, JSON.stringify(v));
    }
  }, id);
  await openRate(page, rate, 1280);
  await page.locator('#rate-list .rate-open').first().click();
  const sheet = page.locator('.rate-sheet'), num = sheet.locator('.rate-num'), rub = sheet.locator('.rub-num');
  await num.waitFor();
  const press = async (loc) => { const b = await loc.boundingBox(); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down(); await page.waitForTimeout(80); await page.mouse.up(); };
  await press(num); await page.keyboard.type('95');
  await press(rub.nth(0)); await page.keyboard.type('30');
  await press(sheet.locator('[data-rub="plus"]').nth(0));
  assert.equal(await rub.nth(0).inputValue(), '31', 'the press that leaves the box works on +');
  await press(rub.nth(1)); await page.keyboard.type('20');
  await press(sheet.locator('[data-ract="minus"]'));
  assert.equal(await num.inputValue(), '94', 'and on - of another box');
  await press(rub.nth(0)); await page.keyboard.press('Control+A'); await page.keyboard.type('25');
  for (let n = 0; n < 4 && !(await rub.nth(1).evaluate((e) => e === document.activeElement)); n++) await page.keyboard.press('Tab');
  await page.keyboard.press('Control+A'); await page.keyboard.type('22');
  assert.deepEqual([await num.inputValue(), await rub.nth(0).inputValue(), await rub.nth(1).inputValue()], ['94', '25', '22']);
  await press(num); await page.keyboard.press('Control+A'); await page.keyboard.type('20');
  await page.keyboard.press('Tab');
  await sheet.locator('.rate-err', { hasText: '70' }).first().waitFor();
  assert.match(await sheet.locator('.rate-err').first().innerText(), /70/, 'the error shows when the box is left');
  // At the end of the range + turns off, but not under the focus: it must stay in the sheet.
  await num.focus(); await page.keyboard.press('Control+A'); await page.keyboard.type('100');
  await page.keyboard.press('Tab');
  await page.waitForTimeout(50);
  assert.equal(await page.evaluate(() => document.activeElement.dataset.ract), 'plus');
  assert.deepEqual(errors, []);
});
