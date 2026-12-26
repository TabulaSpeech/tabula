// Why: on a phone every open starter is one more button per speaker, so the starters must stay closed until the judge writes, and still open when wanted.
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

// settings: saved before the room opens (the stored settings value). walk: keep the first-room walk (else marked seen).
async function inRoom(run, { settings, walk = false, viewport = { width: 390, height: 844 } } = {}) {
  const context = await browser.newContext({ viewport });
  try {
    const page = await context.newPage();
    await page.goto(server.url + '/events/');
    await ready(page);
    await page.evaluate(({ settings, walk }) => {
      if (settings) localStorage.setItem('tabulaEvents.settings.v1', JSON.stringify(settings));
      if (!walk) localStorage.setItem('tabulaEvents.help.v1', JSON.stringify({ walkSeen: true }));
    }, { settings, walk });
    await page.reload();
    await ready(page);
    await newRoom(page, 'oo', 'A12\nB7');
    // The private note (the control these tests use as "outside the comment area") sits in the room's closed
    // "Speaker details" fold; open it first, as a judge would, so the note can take the focus.
    await page.locator('#speaker-details > summary').click();
    await page.locator('#private-note').waitFor();
    await run(page);
  } finally { await context.close(); }
}
const fold = (page) => page.locator('details.kit-starters');
const isOpen = (page) => fold(page).evaluate((d) => d.open);
const chipsShown = (page) => page.locator('.kit-chip:visible').count();

test('closed on first paint; focus opens 3 + More; More shows the rest; leaving the comment area closes them', async () => {
  for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 900 }]) {
    await inRoom(async (page) => {
      assert.equal(await isOpen(page), false);
      assert.equal(await chipsShown(page), 0);
      // A tap into the box opens the starters under it: the box itself does not move under the finger.
      await page.locator('#notes').scrollIntoViewIfNeeded();
      const y0 = (await page.locator('#notes').boundingBox()).y;
      await page.locator('#notes').click();
      assert.equal(await isOpen(page), true);
      assert.equal((await page.locator('#notes').boundingBox()).y, y0, 'the box stays where it was');
      assert.equal(await chipsShown(page), 3);
      const more = page.locator('.kit-more');
      await more.click();
      assert.equal(await more.isVisible(), false, '"More" goes once the rest show');
      assert.ok(await chipsShown(page) > 3);
      assert.equal(await page.evaluate(() => document.activeElement.matches('.kit-chip[data-kit-more]')), true, 'the focus moves to the first new starter');
      // A starter tap writes and keeps the fold open (the tap is inside the comment area).
      await page.locator('.kit-chip:visible').first().click();
      assert.match(await page.locator('#notes').inputValue(), /\S/);
      assert.equal(await isOpen(page), true);
      // The private note is outside "On the ballot": the fold closes after the tap, and comes back with 3 + More.
      await page.locator('#private-note').click();
      assert.equal(await isOpen(page), true, 'not at once: nothing moves under the finger');
      await page.waitForFunction(() => !document.querySelector('details.kit-starters').open);
      await page.locator('#notes').focus();
      assert.equal(await chipsShown(page), 3);
      // The keyboard: Tab through the starters and out of the area closes them too.
      for (let i = 0; i < 12 && await isOpen(page); i++) await page.keyboard.press('Tab');
      assert.equal(await isOpen(page), false);
      assert.equal(await page.evaluate(() => Boolean(document.activeElement.closest('.zone-ballot'))), false);
    }, { viewport });
  }
});

test('opened by hand, the starters stay open when the focus leaves', async () => {
  await inRoom(async (page) => {
    await page.locator('details.kit-starters > summary').click();
    assert.equal(await isOpen(page), true);
    await page.locator('#private-note').click();
    await page.waitForTimeout(50);
    assert.equal(await isOpen(page), true);
  });
});

test('closed by hand while writing, the starters stay closed until the judge leaves the area', async () => {
  await inRoom(async (page) => {
    await page.locator('#notes').focus();
    await page.locator('details.kit-starters > summary').click();
    assert.equal(await isOpen(page), false);
    await page.locator('#notes').click();
    assert.equal(await isOpen(page), false, 'a tap back into the box does not reopen them');
    await page.keyboard.press('Shift+Tab');
    await page.locator('#private-note').focus();
    await page.locator('#notes').focus();
    assert.equal(await isOpen(page), true, 'after leaving, the box opens them again');
  });
});

test('dragging a text selection out of the box keeps the starters open', async () => {
  await inRoom(async (page) => {
    const notes = page.locator('#notes');
    await notes.fill('one two three four five');
    const a = await notes.boundingBox(), b = await page.locator('#private-note').boundingBox();
    await page.mouse.move(a.x + 10, a.y + 10);
    await page.mouse.down();
    await page.mouse.move(b.x + 10, b.y + 10, { steps: 5 });
    await page.mouse.up();
    await page.waitForTimeout(500);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'notes');
    assert.equal(await isOpen(page), true);
  });
});

test('the setting "Always open" keeps them open on first paint and after the focus leaves', async () => {
  await inRoom(async (page) => {
    assert.equal(await isOpen(page), true);
    assert.equal(await chipsShown(page), 3);
    await page.locator('#notes').focus();
    await page.locator('#private-note').click();
    await page.waitForTimeout(50);
    assert.equal(await isOpen(page), true);
  }, { settings: { commentStarters: 'open' } });
});

test('Settings saves the choice, and an old device with no choice reads "Open when I tap the comment box"', async () => {
  await inRoom(async (page) => {
    await page.evaluate(() => { location.hash = '#/settings/timer'; });
    const select = page.locator('#set-starters');
    assert.equal(await select.inputValue(), 'focus');
    await select.selectOption('open');
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('tabulaEvents.settings.v1')));
    assert.equal(saved.commentStarters, 'open');
    assert.equal(saved.theme, 'dark', 'the other settings stay');
  }, { settings: { theme: 'dark', mode: 'judge' }, viewport: { width: 1280, height: 900 } });
});

test('the first-room walk step 2 opens the starters once to show them, and step 3 closes them', async () => {
  await inRoom(async (page) => {
    assert.equal(await page.locator('#help-walk').getAttribute('data-step'), '0');
    assert.equal(await isOpen(page), false);
    await page.locator('#help-walk [data-hact="next"]').click();
    assert.equal(await isOpen(page), true, 'step 2 shows them');
    assert.equal(await chipsShown(page), 3);
    await page.locator('#help-walk [data-hact="next"]').click();
    assert.equal(await isOpen(page), false, 'step 3 puts them away');
    await page.locator('#help-walk [data-hact="back"]').click();
    assert.equal(await isOpen(page), true);
    // Skip tips on step 2: the starters go away with the walk.
    await page.locator('#help-walk [data-hact="skip"]').click();
    await page.waitForFunction(() => !document.querySelector('details.kit-starters').open);
  }, { walk: true });
});

// Why: in a judge's first room the tips pushed Start off a small phone, so the first speaker began with no clock.
test('the first-room tips sit under Start: Start is in view on small phones, and no step moves it or the page', async () => {
  for (const [width, height] of [[390, 664], [360, 640], [320, 640]]) await inRoom(async (page) => {
    const at = () => page.evaluate(() => {
      const box = (q) => document.querySelector(q).getBoundingClientRect(), go = box('.timer-go');
      return { top: Math.round(go.top + scrollY), bottom: go.bottom, card: box('#help-walk').top, y: scrollY, wide: document.documentElement.scrollWidth };
    });
    await page.evaluate(() => scrollTo(0, 0)); // inRoom opened a fold further down
    const first = await at(), name = width + 'x' + height;
    assert.ok(first.bottom <= height, 'Start is in view at ' + name + ': ' + first.bottom);
    assert.ok(first.card > first.bottom && first.card < height, 'the card starts under Start, in view, at ' + name + ': ' + first.card);
    // The arrow, the title and "..." share one row; a long title wraps with its end (the round) in view.
    const head = await page.evaluate(() => {
      const h = document.querySelector('#screen-title'), old = h.textContent; h.textContent = 'United States Extemporaneous Speaking · Round 12';
      const box = (q) => document.querySelector(q).getBoundingClientRect(), back = box('.room-head > .back'), t = box('#screen-title'), more = box('#room-more');
      const v = { row: back.right <= t.left && t.right <= more.left && t.top < back.bottom && back.top < more.bottom, back: [back.width, back.height], cut: h.scrollWidth > h.clientWidth || getComputedStyle(h).textOverflow === 'ellipsis' };
      h.textContent = old; return v;
    });
    assert.deepEqual(head, { row: true, back: [44, 44], cut: false }, name);
    assert.equal(await page.getByRole('link', { name: 'My day', exact: true }).and(page.locator('.back')).count(), 1);
    // Tab: Start, the card's two buttons, then Adjust.
    await page.locator('.timer-go').focus(); const order = [];
    for (let i = 0; i < 3; i++) { await page.keyboard.press('Tab'); order.push(await page.evaluate(() => document.activeElement.dataset.hact || document.activeElement.id)); }
    assert.deepEqual(order, ['skip', 'next', 'timer-adjust']); await page.evaluate(() => scrollTo(0, 0));
    // A press from the script: Playwright's own click would scroll the page first.
    for (const act of ['next', 'next', 'back']) {
      await page.evaluate((a) => document.querySelector(`#help-walk [data-hact="${a}"]`).click(), act);
      const now = await at();
      assert.deepEqual([now.top, now.y], [first.top, first.y], act + ' moves nothing at ' + name);
      assert.ok(now.wide <= width, name);
    }
    // The stage is drawn again when the clock starts and when another speaker is picked: the same card stays, at its step.
    await page.locator('.timer-go').click();
    assert.equal(await page.locator('#help-walk').getAttribute('data-step'), '1');
    await page.locator('.timer-go').click(); await page.locator('.strip-pill').nth(1).click();
    assert.deepEqual([await page.locator('#help-walk').count(), await page.locator('#help-walk').getAttribute('data-step')], [1, '1']);
    await page.evaluate(() => document.querySelector('#help-walk [data-hact="skip"]').click());
    assert.equal(await page.locator('.help-room').count(), 0);
  }, { walk: true, viewport: { width, height } });
});

test('in the walk, a judge who goes into the box keeps the starters until leaving the area', async () => {
  await inRoom(async (page) => {
    await page.locator('#help-walk [data-hact="next"]').click();
    assert.equal(await isOpen(page), true);
    // The judge goes into the box: from then on the fold behaves as if the box opened it.
    await page.locator('#notes').focus();
    await page.locator('#private-note').focus();
    assert.equal(await isOpen(page), false);
  }, { walk: true });
});
