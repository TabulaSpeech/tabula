// Why: a judge who wrote a comment, clicked Stop with the mouse and wrote on lost those words without a sign, and the
// next space started the clock again. After a mouse click on a clock button the cursor goes back into the text.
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

const { chromium } = createRequire(import.meta.url)('playwright');
const DATA = await loadEventData(async (p) => JSON.parse(readFileSync(new URL(p, import.meta.url))));

async function fixture(t, options = {}) {
  const temp = mkdtempSync(join(tmpdir(), 'events-writing-'));
  const server = await serve(build(join(temp, 'build')));
  const browser = await chromium.launch();
  t.after(async () => { await browser.close(); await server.close(); rmSync(temp, { recursive: true, force: true }); });
  const now = Date.now();
  const seed = densitySeed(DATA, now);
  const room = (event, profile, level, n) => createRoom({ event: DATA.events.get(event), profile: DATA.profiles.get(profile), level, tournament: 'Example Invitational', round: 'Final',
    entries: [['A12', 'Example Speaker One'], ['B07', 'Example Speaker Two']].map(([code, name]) => ({ code, name })), now, makeId: (p) => p + 'wr' + n + (++id) });
  let id = 0;
  const rooms = { plain: room('oo', 'nsda-district', 'prelim', 'a'), crossEx: room('ix', 'elim-large', 'elim', 'b') };
  const context = await browser.newContext(Object.assign({ viewport: { width: 1280, height: 720 }, serviceWorkers: 'block' }, options));
  await context.addInitScript((items) => { if (!localStorage.getItem('seeded')) { for (const [k, v] of Object.entries(items)) localStorage.setItem(k, JSON.stringify(v)); localStorage.setItem('seeded', '1'); } },
    Object.assign({}, seed.storage, { [ROOMS_KEY]: [...seed.storage[ROOMS_KEY], ...Object.values(rooms)] }));
  const page = await context.newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  const open = async (hash, ready) => { await page.goto(server.url + '/' + hash); await page.locator('html[data-ready="true"]').waitFor(); await page.locator(ready).first().waitFor(); };
  const judge = (r) => open('#/round/' + r.id + '/judge', '#timer-card');
  // What the judge sees: the text, and the word and the running state of the clock.
  const text = (sel) => page.locator(sel).inputValue();
  const word = () => page.locator('#timer-word').textContent();
  return { page, errors, rooms, seed, open, judge, text, word };
}
// The cursor stands after "Clear", so a wrong place shows in the words.
async function write(page, sel) {
  await page.locator(sel).click(); await page.keyboard.type('Clear start.');
  await page.locator(sel).evaluate((el) => el.setSelectionRange(5, 5));
}

test('the room clock: after a mouse click on Start, Stop and Resume the judge writes on at the same place', { timeout: 60000 }, async (t) => {
  const { page, errors, rooms, judge, text, word } = await fixture(t);
  await judge(rooms.plain); await write(page, '#notes');
  await page.locator('#timer-box .timer-go').click(); // Start
  await page.keyboard.type(' and 1');
  assert.deepEqual([await text('#notes'), await word()], ['Clear and 1 start.', 'Speaking']);
  await page.waitForTimeout(1100);
  await page.locator('#timer-box [data-key="startstop"]').click(); // Stop
  await page.keyboard.type(' 2');
  assert.equal(await text('#notes'), 'Clear and 1 2 start.');
  assert.match(await word(), /^Done/, 'the space did not start the clock');
  await page.locator('#timer-box button:visible', { hasText: 'Resume' }).click();
  await page.keyboard.type(' 3');
  assert.deepEqual([await text('#notes'), await word()], ['Clear and 1 2 3 start.', 'Speaking']);
  // A selection comes back too, and the comment is saved as typed.
  await page.locator('#notes').evaluate((el) => el.setSelectionRange(0, 5));
  await page.locator('#timer-box [data-key="startstop"]').click();
  assert.deepEqual(await page.evaluate(() => { const a = document.activeElement; return [a.id, a.selectionStart, a.selectionEnd]; }), ['notes', 0, 5]);
  await page.reload(); await page.locator('#notes').waitFor();
  assert.deepEqual([await text('#notes'), errors], ['Clear and 1 2 3 start.', []]);
});

test('two runs: after a mouse click on the button that starts the next run the judge writes on', { timeout: 60000 }, async (t) => {
  const { page, errors, seed, open, text, word } = await fixture(t);
  const two = seed.screens.find((s) => s.name === 'room-pcc');
  await open(two.hash, two.ready);
  if (!/Speaking/.test(await word())) await page.locator('#timer-box .timer-go').click();
  await page.locator('#notes').fill(''); await write(page, '#notes');
  await page.locator('[data-ract="next"]:visible').first().click();
  await page.keyboard.type(' and 1');
  assert.deepEqual([await text('#notes'), await word(), errors], ['Clear and 1 start.', 'Speaking', []]);
});

// Why: with a cursor in the text a phone or a tablet opens its keyboard over the clock.
const inText = (page) => page.evaluate(() => /^(TEXTAREA|INPUT)$/.test(document.activeElement.tagName));
test('the room clock: a touch does not put the cursor back into the text', { timeout: 60000 }, async (t) => {
  const { page, errors, rooms, judge, word } = await fixture(t, { hasTouch: true });
  await judge(rooms.plain); await write(page, '#notes');
  await page.locator('#timer-box .timer-go').tap();
  assert.deepEqual([await word(), await inText(page), errors], ['Speaking', false, []]);
});

// Why: a judge who moves with Tab must stay on the button, and Space must still work the clock when no text has the cursor.
test('a key press on a clock button stays there, a click with no text open stays there, and Space works the clock', { timeout: 60000 }, async (t) => {
  const { page, errors, rooms, judge, word } = await fixture(t);
  const at = () => page.evaluate(() => document.activeElement.dataset.key || document.activeElement.id);
  await judge(rooms.plain); await write(page, '#notes');
  await page.locator('#timer-box .timer-go').click(); await page.waitForTimeout(1100);
  await page.locator('#timer-box [data-key="startstop"]').focus(); await page.keyboard.press('Enter'); // Stop
  assert.deepEqual([await at(), /^Done/.test(await word())], ['startstop', true]);
  await page.keyboard.press('Space'); // Resume, on the button
  assert.deepEqual([await at(), await word()], ['startstop', 'Speaking']);
  await page.locator('#timer-box [data-key="startstop"]').click(); // no text had the cursor
  assert.equal(await at(), 'startstop');
  await page.evaluate(() => document.activeElement.blur()); await page.keyboard.press('Space'); // the clock's own key
  assert.equal(await word(), 'Speaking');
  // The mouse goes down on the button and leaves it, then a key presses it: the judge stays on the button.
  await page.locator('#notes').evaluate((el) => { el.focus({ preventScroll: true }); scrollTo(0, 0); });
  const box = await page.locator('#timer-box [data-key="startstop"]').boundingBox();
  assert.equal(await page.evaluate(([x, y]) => document.elementFromPoint(x, y).closest('button').dataset.key, [box.x + 9, box.y + 9]), 'startstop', 'the mouse is on the button');
  await page.mouse.move(box.x + 9, box.y + 9); await page.mouse.down(); await page.mouse.move(box.x + 9, box.y - 300); await page.mouse.up();
  await page.waitForTimeout(1100);
  await page.locator('#timer-box [data-key="startstop"]').focus(); await page.keyboard.press('Enter');
  assert.deepEqual([await at(), errors], ['startstop', []]);
});

test('the clock bar at the top of a long page: after a mouse click on Stop the judge writes on', { timeout: 60000 }, async (t) => {
  const { page, errors, rooms, judge, text } = await fixture(t, { viewport: { width: 1280, height: 480 } });
  await judge(rooms.plain); await page.locator('#timer-box .timer-go').click(); await page.waitForTimeout(1100);
  await page.locator('#notes').evaluate((el) => el.scrollIntoView({ block: 'end' }));
  await page.locator('#timer-mini.is-on').waitFor(); await write(page, '#notes');
  await page.locator('#timer-mini [data-tact="startstop"]').click();
  await page.keyboard.type(' and 1');
  assert.deepEqual([await text('#notes'), errors], ['Clear and 1 start.', []]);
});

test('cross-ex: after a mouse click on Start and Stop cross-ex the judge writes on, and Space does not start the speech clock', { timeout: 60000 }, async (t) => {
  const { page, errors, rooms, judge, text, word } = await fixture(t);
  await judge(rooms.crossEx);
  await page.locator('#timer-box .timer-go').click(); await page.waitForTimeout(1100); await page.locator('#timer-box [data-key="startstop"]').click();
  await write(page, '#notes'); const before = await word();
  await page.locator('[data-cxact="startstop"]').click();
  await page.keyboard.type(' and 1');
  assert.deepEqual([await text('#notes'), await word()], ['Clear and 1 start.', before]);
  await page.waitForTimeout(1100);
  await page.locator('[data-cxact="startstop"]', { hasText: 'Stop cross-ex' }).click();
  await page.keyboard.type(' 2');
  assert.deepEqual([await text('#notes'), await word()], ['Clear and 1 2 start.', before]);
  await page.locator('[data-cxact="startstop"]', { hasText: 'Resume cross-ex' }).waitFor();
  // Refused while the speech clock runs: the judge writes on all the same.
  await page.locator('#timer-box button:visible', { hasText: 'Resume' }).first().click();
  await page.locator('[data-cxact="startstop"]').click(); await page.getByText('Stop the speech clock first').first().waitFor();
  await page.keyboard.type(' 3');
  assert.deepEqual([await text('#notes'), await word()], ['Clear and 1 2 3 start.', 'Speaking']);
  assert.deepEqual(errors, []);
});

test('cross-ex: a touch does not put the cursor back into the text', { timeout: 60000 }, async (t) => {
  const { page, errors, rooms, judge } = await fixture(t, { hasTouch: true });
  await judge(rooms.crossEx);
  await page.locator('#timer-box .timer-go').click(); await page.waitForTimeout(1100); await page.locator('#timer-box [data-key="startstop"]').click();
  await write(page, '#notes'); await page.locator('[data-cxact="startstop"]').tap();
  await page.locator('[data-cxact="startstop"]', { hasText: 'Stop cross-ex' }).waitFor();
  assert.deepEqual([await inText(page), errors], [false, []]);
});

test('Congress: after a mouse click on Start questions and End speech the judge writes on in the comment', { timeout: 60000 }, async (t) => {
  const { page, errors, seed, open, text } = await fixture(t);
  const log = seed.screens.find((s) => s.name === 'congress');
  await open(log.hash, log.ready);
  await page.locator('[data-cact="next"]').click(); await page.locator('.cg-pick').first().click();
  await page.locator('#cg-comment').waitFor(); await write(page, '#cg-comment');
  await page.locator('.cg-sheet [data-key="go"]', { hasText: 'Start questions' }).click();
  await page.keyboard.type(' and 1');
  assert.equal(await text('#cg-comment'), 'Clear and 1 start.');
  assert.equal(await page.locator('.cg-sheet [data-key="go"]').textContent(), 'End speech', 'the space did not end the speech');
  await page.locator('.cg-sheet [data-key="go"]', { hasText: 'End speech' }).click();
  await page.keyboard.type(' 2');
  assert.deepEqual([await text('#cg-comment'), errors], ['Clear and 1 2 start.', []]);
});

test('Congress: a touch on Start questions does not put the cursor back into the comment', { timeout: 60000 }, async (t) => {
  const { page, errors, seed, open } = await fixture(t, { hasTouch: true });
  const log = seed.screens.find((s) => s.name === 'congress');
  await open(log.hash, log.ready);
  await page.locator('[data-cact="next"]').click(); await page.locator('.cg-pick').first().click();
  await page.locator('#cg-comment').waitFor(); await write(page, '#cg-comment');
  await page.locator('.cg-sheet [data-key="go"]').tap();
  await page.locator('.cg-sheet [data-key="go"]', { hasText: 'End speech' }).waitFor();
  assert.deepEqual([await inText(page), errors], [false, []]);
});

// Why: the same loss after a mouse click on a tag: the next words went nowhere, and a space opened the tag's menu again.
// A scroll closes a menu, so the page stands still before the press.
const still = async (page, loc) => { await loc.scrollIntoViewIfNeeded(); await page.waitForTimeout(150); return loc; };
const pickTag = async (page, press = 'click') => { await (await still(page, page.locator('#sheet .tag-chip:visible').first()))[press](); await page.locator('.menu[role="menu"] [role^="menuitem"]').first()[press](); };
test('a tag: after a mouse click the judge writes on after its sentence, also from the sheet with more tags', { timeout: 60000 }, async (t) => {
  const { page, errors, rooms, judge, text } = await fixture(t);
  await judge(rooms.plain); await write(page, '#notes');
  await pickTag(page); const tagged = await text('#notes'), at = await page.locator('#notes').evaluate((el) => el.selectionStart);
  assert.ok(tagged.length > 'Clear start.'.length);
  await page.keyboard.type(' and 1');
  assert.equal(await text('#notes'), tagged.slice(0, at) + ' and 1' + tagged.slice(at));
  await page.reload(); await page.locator('#notes').waitFor(); assert.match(await text('#notes'), / and 1/, 'saved');
  await page.setViewportSize({ width: 320, height: 800 }); // narrow: some tags are behind "More"
  const more = page.locator('#sheet .tag-more'); await more.waitFor();
  await page.locator('#notes').click(); await page.keyboard.press('Control+End');
  await (await still(page, more)).click(); await (await still(page, page.locator('.tag-sheet .tag-chip').last())).click(); await page.locator('.menu[role="menu"] [role^="menuitem"]').first().click();
  assert.equal(await page.evaluate(() => Boolean(document.activeElement.closest('.tag-sheet'))), true, 'the open sheet keeps the focus');
  await page.locator('.tag-sheet').getByRole('button', { name: 'Close' }).click();
  await page.keyboard.type(' and 2');
  assert.match(await text('#notes'), / and 2/); assert.deepEqual(errors, []);
});
test('a tag: a finger press goes back to the text, a key press and a press with no cursor in the text do not', { timeout: 60000 }, async (t) => {
  const { page, errors, rooms, judge } = await fixture(t, { hasTouch: true });
  const chip = () => page.evaluate(() => document.activeElement.classList.contains('tag-chip'));
  await judge(rooms.plain); await write(page, '#notes');
  await pickTag(page, 'tap'); assert.equal(await inText(page), true);
  await page.locator('#sheet .tag-chip:visible').first().focus(); await page.keyboard.press('Enter'); await page.keyboard.press('Enter');
  assert.equal(await chip(), true, 'keys only');
  await pickTag(page); assert.equal(await chip(), true, 'no cursor in the text before the click');
  await page.locator('#notes').click(); await page.locator('#sheet .tag-chip:visible').first().click(); await page.keyboard.press('Escape');
  assert.deepEqual([await chip(), errors], [true, []], 'Esc closes the menu');
});

// Why: the same loss after a click on the points beside the comment.
for (const press of ['click', 'tap']) test('Congress: after a ' + press + ' on the points the judge writes on in the comment', { timeout: 60000 }, async (t) => {
  const { page, errors, seed, open, text } = await fixture(t, { hasTouch: press === 'tap' });
  const log = seed.screens.find((s) => s.name === 'congress');
  await open(log.hash, log.ready);
  await page.locator('[data-cact="next"]').click(); await page.locator('.cg-pick').first().click();
  await page.locator('#cg-comment').waitFor(); await write(page, '#cg-comment');
  const on = () => page.locator('.cg-sheet .cg-pt.on').getAttribute('data-value');
  await page.locator('.cg-sheet .cg-pt').nth(2)[press](); const first = await on();
  await page.keyboard.type(' and 1');
  assert.deepEqual([await text('#cg-comment'), await on()], ['Clear and 1 start.', first], 'the space did not take the points away');
  await page.locator('.cg-sheet .cg-pt').nth(3).focus(); await page.keyboard.press('Enter');
  assert.deepEqual([await inText(page), errors], [false, []], 'a key press stays on the points');
});

// Why: after a choice from the item, side or type menu the focus stayed on that button: the next letters were lost, Q started
// the questions and E ended the speech.
for (const press of ['click', 'tap']) test('Congress: after a ' + press + ' in the item, side, type and "…" menus the judge writes on, and no letter works the speech', { timeout: 60000 }, async (t) => {
  const { page, errors, seed, open, text } = await fixture(t, { hasTouch: press === 'tap' });
  const log = seed.screens.find((s) => s.name === 'congress');
  await open(log.hash, log.ready);
  await page.locator('[data-cact="next"]').click(); await page.locator('.cg-pick').first().click();
  await page.locator('#cg-comment').waitFor(); await write(page, '#cg-comment');
  const go = page.locator('.cg-sheet [data-key="go"]'), item = (name) => page.locator('.menu[role="menu"] [role^="menuitem"]', name ? { hasText: name } : {}).last();
  let want = 'Clear';
  for (const [key, name] of [['chip-itemId'], ['chip-side'], ['chip-type'], ['more', 'Wrong side'], ['more', 'Wrong side']]) {
    await (await still(page, page.locator(`.cg-sheet [data-key="${key}"]`)))[press](); await item(name)[press]();
    await page.keyboard.type('qen'); want += 'qen';
    assert.deepEqual([await text('#cg-comment'), await go.textContent()], [want + ' start.', 'Start questions'], key);
  }
  // Keys only: the focus stays on the button.
  await page.locator('.cg-sheet [data-key="chip-side"]').focus(); await page.keyboard.press('Enter'); await page.keyboard.press('Enter');
  assert.deepEqual([await page.evaluate(() => document.activeElement.dataset.key), errors], ['chip-side', []]);
});
