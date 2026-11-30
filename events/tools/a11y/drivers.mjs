// The a11y runner's drivers: how to reach each screen in events/tools/a11y/screens.mjs with a Playwright page. Each
// driver starts from an empty device (the runner clears the saved data first) and leaves the page on its screen.
// This file never imports Playwright; run.mjs hands each driver its page. Only the keyboard and clicks a judge would
// use drive the app: no app module is called from here.

const PASTE = '1. A12 Ann Lee\n2. B07 Bo Chan\n3. C33 Cy Diaz\n4. D41 Di Evans';
// Interp: the title and author ride on the line (parse.js reads them into the preview).
const PASTE_INTERP = '1. A12 Ann Lee - The Raven by Edgar Allan Poe\n2. B07 Bo Chan\n3. C33 Cy Diaz';
const PASTE_DUO = '1. A12 Ann Lee & Bo Chan\n2. B07 Cy Diaz & Di Evans\n3. C33 Ed Fox & Flo Gray';

export const ready = (page) => page.waitForSelector('html[data-ready="true"]');
export const settle = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
// A detail sheet slides in: wait until its animation ends, so axe does not read colours mid fade.
const sheetIn = (page) => page.evaluate(() => Promise.all(document.querySelectorAll('.sheet').length ? [...document.querySelectorAll('.sheet')].flatMap((el) => el.getAnimations().map((a) => a.finished)) : []));

async function go(page, hash) {
  await page.evaluate((h) => { location.hash = h; }, hash);
  await settle(page);
}

// Set up a room from #/new/<event> and open it. profile: a rules profile id (the Rules select), or none.
export async function newRoom(page, eventId, paste = PASTE, profile = '') {
  await go(page, '#/new/' + eventId);
  await page.waitForSelector('#setup-paste');
  if (profile) { await page.evaluate(() => { document.querySelector('#setup-more').open = true; }); await page.selectOption('#setup-profile', profile); }
  await page.fill('#setup-paste', paste);
  await page.click('#setup-start');
  await page.waitForSelector('#stage');
  await settle(page);
  return page.evaluate(() => location.hash.split('/')[2]);
}

// Mark each speaker done: pick, start, stop, next. Uses the room's own buttons.
async function hearAll(page) {
  const picks = page.locator('.strip-pill:visible, #roster .row-pick:visible');
  const n = await picks.count();
  for (let i = 0; i < n; i++) {
    await picks.nth(i).click();
    await settle(page);
    const start = page.locator('#stage button:visible', { hasText: /^Start$/ }).first();
    if (await start.count()) { await start.click(); await page.waitForTimeout(1100); }
    const stop = page.locator('#stage button:visible', { hasText: /^Stop$/ }).first();
    if (await stop.count()) await stop.click();
    if (await page.locator('#notes').count()) await page.fill('#notes', 'Clear structure, strong close. Work on eye contact in the middle.');
  }
  await settle(page);
}

export const DRIVERS = {
  async myday(page) {
    // A day with one round started, so its row, Up next and the row menu show.
    await newRoom(page, 'oo');
    await go(page, '#/');
    await page.waitForSelector('#md-start');
  },
  async 'myday-offline'(page, ctx) {
    await ctx.context.setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    await go(page, '#/');
    // On a phone the header tucks the chip into a utility menu, so it is on the page but out of sight until the
    // judge opens that menu. Open the menu that holds the chip, whichever it is, then wait for the chip to show.
    await page.waitForSelector('#offline-chip:not([hidden])', { state: 'attached' });
    if (!(await page.isVisible('#offline-chip'))) {
      const menu = page.locator('details:has(#offline-chip) > summary').last(); // the closest details holding the chip
      if (await menu.count()) await menu.click();
    }
    await page.waitForSelector('#offline-chip:not([hidden])');
  },
  async picker(page) {
    await go(page, '#/pick');
    await page.waitForSelector('.pk-pick');
  },
  async 'picker-confirm'(page) {
    await go(page, '#/pick');
    await page.locator('.pk-pick').first().click();
    await page.waitForSelector('.cf-sheet #cf-room');
  },
  async 'setup-paste'(page) {
    await go(page, '#/new/hi');
    await page.fill('#setup-paste', PASTE);
    await page.locator('#setup-more summary').click();
    await settle(page);
  },
  async 'setup-typed'(page) {
    await go(page, '#/new');
    await page.fill('#setup-paste', 'A12\nB07\nthis line is not a code at all, is it?\nC33');
    await page.click('#setup-start'); // no event picked: the error line shows
    await settle(page);
  },
  async 'room-speech'(page) { await newRoom(page, 'oo'); },
  async 'room-interp'(page) {
    await newRoom(page, 'poi', PASTE_INTERP);
    await page.click('#speaker-details > summary'); // the piece fields sit in the closed "Speaker details" fold
    await page.fill('#piece-title', 'The Raven');
    await page.fill('#piece-author', 'Edgar Allan Poe');
  },
  async 'room-duo'(page) { await newRoom(page, 'duo', PASTE_DUO); },
  async 'room-extemp'(page) {
    await newRoom(page, 'usx');
    const q = page.locator('#stage', { hasText: 'Question drawn' }).locator('input, textarea').first();
    await q.fill('Will the Fed cut rates before spring?'); // fails if the question box moves
  },
  async 'room-impromptu'(page) {
    await newRoom(page, 'imp');
    await page.locator('#stage button.timer-go:visible').first().click(); // starts the prep clock
    await page.waitForSelector('#stage button:visible >> text=Speech started');
  },
  async 'room-roster'(page) {
    await newRoom(page, 'oo');
    // On a phone the full roster opens from "Room options" (the header's Roster button moved into that menu).
    if (!(await page.locator('#roster .row-more').first().isVisible())) { await page.click('#room-more'); await page.click('[role="menuitem"]:has-text("Show roster")'); }
    await page.locator('#roster .row-more').first().click();
    await settle(page);
  },
  async 'room-speaker'(page) {
    await newRoom(page, 'oo');
    await page.click('#room-more'); // Speaker view sits in "Room options"
    await page.click('[role="menuitem"]:has-text("Speaker view")');
    await page.waitForSelector('.speaker-view [data-sv="main"]');
    await page.click('.speaker-view [data-sv="main"]'); // starts the clock from the speaker view
    await page.waitForTimeout(1100);
    await settle(page);
  },
  async rank(page) {
    const id = await newRoom(page, 'oo');
    await hearAll(page);
    await go(page, '#/round/' + id + '/rank');
    await page.waitForSelector('#board');
  },
  async 'rate-points'(page) {
    const id = await newRoom(page, 'oo', PASTE, 'rate-only');
    await hearAll(page);
    await go(page, '#/round/' + id + '/rank');
    await page.waitForSelector('#rate-list');
  },
  async 'rate-words'(page) {
    // No shipped rules profile has a word scale yet (league drafts do), so this run gives the saved round one: the
    // same shape a draft profile file has (rating.words).
    const id = await newRoom(page, 'oo', PASTE, 'rate-only');
    await hearAll(page);
    await page.evaluate((rid) => {
      const key = 'tabulaEvents.rooms.v1';
      const rooms = JSON.parse(localStorage.getItem(key));
      const room = rooms.find((r) => r.id === rid);
      room.profile.rating = { words: ['Superior', 'Excellent', 'Good', 'Fair'] };
      localStorage.setItem(key, JSON.stringify(rooms));
    }, id);
    await page.reload();
    await ready(page);
    await go(page, '#/round/' + id + '/rank');
    await page.waitForSelector('#rate-list');
    // The word cells live in the rating sheet (one row per speaker opens it): open the first and pick a word.
    await page.locator('.rate-open').first().click();
    await page.waitForSelector('.rate-cells.words');
    await page.locator('.rate-cell').first().click();
    await sheetIn(page);
  },
  async 'rate-sheet'(page) {
    const id = await newRoom(page, 'oo', PASTE, 'rate-only');
    await hearAll(page);
    await go(page, '#/round/' + id + '/rank');
    await page.waitForSelector('#rate-list');
    await page.locator('.rate-open').first().click();
    await page.waitForSelector('.rate-cells');
    await page.keyboard.press('7'); // a rating, "Saved" and the hint
    await sheetIn(page);
  },
  async 'rank-detail'(page) {
    const id = await newRoom(page, 'oo');
    await hearAll(page);
    await go(page, '#/round/' + id + '/rank');
    await page.waitForSelector('#board');
    const note = page.locator('.board-comment').first();
    if (await note.count()) await note.click();
    else await page.evaluate(() => document.querySelector('[data-ract="up"], [data-ract="down"]')?.focus());
    await sheetIn(page);
  },
  async 'rate-rubric'(page) {
    const id = await newRoom(page, 'oo', PASTE, 'rubric-five');
    await hearAll(page);
    await go(page, '#/round/' + id + '/rank');
    await page.waitForSelector('#board, #rate-list');
  },
  async 'review-ranks'(page) {
    const id = await newRoom(page, 'oo');
    await go(page, '#/round/' + id + '/review'); // ranks not done yet: stage 1 shows what blocks the copy
    await page.waitForSelector('#screen-title');
  },
  async 'review-comments'(page) {
    const id = await newRoom(page, 'oo');
    await hearAll(page);
    await go(page, '#/round/' + id + '/rank');
    await page.waitForSelector('#board');
    await go(page, '#/round/' + id + '/review');
    await page.waitForSelector('#screen-title');
    const copy = page.locator('#screen button', { hasText: /Copy ranks/ }).first();
    if (await copy.count()) await copy.click();
    await settle(page);
  },
  async print(page) {
    const id = await newRoom(page, 'oo');
    await hearAll(page);
    await go(page, '#/round/' + id + '/review');
    await page.waitForSelector('#screen-title');
    await page.evaluate(() => { window.print = () => {}; }); // no print dialog in the runner
    // Review prints from "Save as PDF" (step 3); Print is also in the page's "⋯" menu.
    await page.locator('[data-key="print-save"]').click();
    await page.emulateMedia({ media: 'print' });
    await settle(page);
  },
  async history(page) {
    await newRoom(page, 'oo');
    await newRoom(page, 'hi');
    await go(page, '#/history');
    await page.waitForSelector('#hist-table');
    // Delete moved into the round's "Room options" menu; the open Export sheet is the deepest History layer.
    await page.locator('#hist-export').click();
    await page.waitForSelector('.hist-sheet');
  },
  // Settings: the root, then each page one tap in (#/settings/<page>), with every fold open.
  async settings(page) {
    await go(page, '#/settings');
    await page.waitForSelector('#set-go-about');
    await settle(page);
  },
  async 'settings-timer'(page) {
    await go(page, '#/settings/timer');
    await page.waitForSelector('#set-due');
    await settle(page);
  },
  async 'settings-rounds'(page) {
    await go(page, '#/settings/rounds');
    await page.waitForSelector('#set-offline');
    await page.evaluate(() => { for (const d of document.querySelectorAll('#screen details')) d.open = true; });
    await settle(page);
  },
  async 'settings-ai'(page) {
    await go(page, '#/settings/ai');
    await page.waitForSelector('#set-edit-default');
    await page.evaluate(() => { for (const d of document.querySelectorAll('#screen details')) d.open = true; });
    await settle(page);
  },
  async 'settings-about'(page) {
    await go(page, '#/settings/about');
    await page.waitForSelector('#set-release');
    await settle(page);
  },
  async keyboard(page) {
    await go(page, '#/settings/timer');
    await page.waitForSelector('#set-keys-open');
    await page.locator('#set-keys-open').click();
    await page.waitForSelector('.set-sheet');
    await settle(page);
  },
  async type(page) {
    await newRoom(page, 'hi');
    await go(page, '#/type/hi');
    await page.waitForSelector('#ty-start');
    await page.evaluate(() => { for (const d of document.querySelectorAll('#screen details')) d.open = true; });
    await settle(page);
  },
  async palette(page) {
    await newRoom(page, 'oo');
    await go(page, '#/');
    await page.keyboard.press('Control+k');
    await page.waitForSelector('#palette:not([hidden])');
    await page.keyboard.type('h');
    await settle(page);
  },
  async 'dialog-ask'(page) {
    const id = await newRoom(page, 'oo');
    await go(page, '#/round/' + id + '/rank');
    await page.click('#restart');
    await page.waitForSelector('#ask:not([hidden])');
  },
  async 'dialog-input'(page) {
    await newRoom(page, 'oo');
    await go(page, '#/');
    await page.locator('#screen [data-act="menu"]').first().click();
    await page.locator('#screen [data-act="room"]').first().click();
    await page.waitForSelector('#ask:not([hidden]) #ask-input');
    await page.fill('#ask-input', '');
    await page.press('#ask-input', 'Enter');
    await settle(page); // the empty field shows its error line
  },
  async 'toast-undo'(page) {
    const id = await newRoom(page, 'oo');
    await go(page, '#/round/' + id + '/judge');
    await page.locator('#room-more').click();
    await page.locator('.menu-item', { hasText: 'Delete round' }).click();
    if (await page.locator('#ask:not([hidden])').count()) await page.locator('#ask-btns button').last().click();
    await page.waitForSelector('.toasts .toast, #toasts > *');
  },
};
