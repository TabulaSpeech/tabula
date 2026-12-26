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

// Why: a judge wrote only on the ballot, with no winner yet, and picked another format. Everything went, with no question.
test('points, ranks or words on the ballot count as work: another format asks first', async (t) => {
  for (const ballot of [{ pts: { '1A': '28' } }, { ranks: { '1A': 1 } }, { rfd: 'Clear.' }, { negFb: 'Good.' }]) {
    const { page, errors } = await open(t, { started: false }); await page.evaluate((b) => { Object.assign(R.ballot, b); save(); showTab('setup'); }, ballot);
    const kept = await page.evaluate(() => JSON.stringify(R.ballot)), id = await page.evaluate(() => R.id);
    await page.locator('input[name="format"][value="ld"]').evaluate((el) => el.click()); await page.getByText('Start a new').first().waitFor({ timeout: 5000 });
    await page.keyboard.press('Escape'); assert.deepEqual([await page.evaluate(() => JSON.stringify(R.ballot)), await page.evaluate(() => R.id), errors], [kept, id, []]);
  }
});

// Why: the judge pressed Start with the mouse while an entry box was open and typed on. The words were lost, and a space pressed the button.
test('a mouse press on Start, Pause or a prep clock leaves the cursor in the open entry box', async (t) => {
  const { page, errors } = await open(t); await page.evaluate(() => { showTab('flow'); FlowItems.startEntry(); });
  const title = page.locator('.item-editor [name="title"]'); await title.waitFor(); await page.keyboard.type('one');
  const run = () => page.evaluate(() => Boolean(R.run)), prep = () => page.evaluate(() => Boolean(R.prepRun));
  await page.locator('#t-start').click(); assert.equal(await run(), true); await page.keyboard.type(' two'); assert.equal(await run(), true, 'a space types');
  await page.locator('#t-start').click(); assert.equal(await run(), false); await page.keyboard.type(' three'); assert.equal(await run(), false);
  const clock = page.locator('.rb-prep [data-prep="aff"]'); await clock.click(); assert.equal(await prep(), true); await page.keyboard.type(' four'); assert.deepEqual([await title.inputValue(), await prep()], ['one two three four', true]);
  // With no box open the button takes the focus as before.
  await page.keyboard.press('Escape'); await clock.click(); assert.equal(await page.evaluate(() => document.activeElement.dataset.prep), 'aff');
  assert.deepEqual(errors, []);
});

// Why: below 820 px the same press took the cursor out of the open Add form, and the next space started or stopped the clock.
test('a narrow window: a mouse press on Start or Pause leaves the cursor in the open Add form', async (t) => {
  const { page, errors } = await open(t, { viewport: { width: 700, height: 800 } }); await page.evaluate(() => { showTab('flow'); FlowMobile.panel('add'); });
  const title = page.locator('#mobile-analytic'), run = () => page.evaluate(() => Boolean(R.run)); await title.click(); await page.keyboard.type('one');
  await page.locator('#t-start').click(); assert.equal(await run(), true); await page.keyboard.type(' two'); assert.equal(await run(), true, 'a space types');
  await page.locator('#t-start').click(); assert.equal(await run(), false); await page.keyboard.type(' three');
  assert.deepEqual([await title.inputValue(), await run(), errors], ['one two three', false, []]);
});

// Why: after a pick with the mouse in a rank list, or in "Speaks first", an arrow key to scroll picked another one, with no message.
test('after a mouse pick in a rank list or in "Speaks first", an arrow key changes nothing; the keyboard still picks', async (t) => {
  const { page, errors } = await open(t, { viewport: { width: 390, height: 800 } }); await page.evaluate(() => showTab('ballot'));
  const rank = page.locator('[data-rank-sel]').first(), value = () => rank.inputValue();
  await rank.waitFor(); await rank.click(); await rank.selectOption('2'); await page.waitForTimeout(50);
  await page.keyboard.press('ArrowDown'); await page.waitForTimeout(50); assert.equal(await value(), '2');
  await rank.focus(); await page.keyboard.press('Tab'); await rank.focus(); await rank.selectOption('3'); await page.waitForTimeout(50);
  assert.equal(await page.evaluate(() => 'rankSel' in document.activeElement.dataset), true, 'picked with the keyboard: the focus stays');
  const pf = await open(t, { started: false }); await Promise.all([pf.page.waitForEvent('load'), pf.page.evaluate(() => { showTab('setup'); switchFormat('pf'); })]); await pf.page.evaluate(() => acctBoot); await pf.page.evaluate(() => showTab('setup'));
  const first = pf.page.locator('#first-side'); await first.waitFor(); const other = (await first.inputValue()) === 'aff' ? 'neg' : 'aff';
  await first.click(); await first.selectOption(other); await pf.page.waitForTimeout(50); for (const k of ['ArrowDown', 'ArrowUp']) await pf.page.keyboard.press(k);
  assert.deepEqual([await first.inputValue(), await pf.page.evaluate(() => document.activeElement.id === 'first-side'), errors, pf.errors], [other, false, [], []]);
});

// Why: an entry needs a title. With notes and no title, Save closed the box and the notes were gone, with no message.
test('Save with notes and no title keeps the box open at Title; every other way out keeps the words too', async (t) => {
  const { page, errors } = await open(t); await page.evaluate(() => { showTab('flow'); FlowItems.startEntry(); });
  const box = page.locator('.item-editor'), title = box.locator('[name="title"]'), notes = box.locator('[name="notes"]'), at = () => page.evaluate(() => document.activeElement.name), items = () => page.evaluate(() => FlowItems.flow().items.filter((i) => !i.removed).map((i) => [i.title, i.notes || '']));
  await notes.fill('Link turn'); await box.getByRole('button', { name: 'Save' }).click(); assert.deepEqual([await notes.inputValue(), await at(), await items()], ['Link turn', 'title', []]);
  await notes.focus(); await page.keyboard.press('Enter'); assert.deepEqual([await notes.inputValue(), await at()], ['Link turn', 'title'], 'Enter saves too');
  // Esc, another box, another speech, another sheet and a reload: the same box opens with the notes.
  const again = async (why) => { await page.evaluate(() => FlowItems.startEntry()); await title.waitFor(); assert.equal(await notes.inputValue(), 'Link turn', why); };
  await page.keyboard.press('Escape'); await again('Esc');
  await page.locator('[data-item-action="new"]').nth(1).click(); assert.equal(await notes.inputValue(), ''); await again('another box');
  await page.evaluate(() => { selectSpeech(2); selectSpeech(0); }); await again('another speech');
  await page.reload(); await page.evaluate(() => acctBoot); await again('a reload');
  await page.keyboard.type('Heg'); await page.keyboard.press('Enter'); assert.deepEqual(await items(), [['Heg', 'Link turn']]);
  // An empty box closes as before, and so does an old entry whose title is emptied: it keeps its title.
  await page.keyboard.press('Escape'); await page.evaluate(() => FlowItems.startEntry()); await box.getByRole('button', { name: 'Save' }).click(); await box.waitFor({ state: 'detached' });
  await page.locator('.item-text').first().focus(); await page.keyboard.press('F2'); await title.fill(''); await page.keyboard.press('Enter'); assert.deepEqual(await items(), [['Heg', 'Link turn']]);
  assert.deepEqual(errors, []);
});
