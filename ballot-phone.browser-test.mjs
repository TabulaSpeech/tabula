// The ballot on a phone (375 px, dark), through the real built app with no provider calls: one row per speaker, one
// AI switch per section, the winner as two halves side by side, a one-line check, and 44 px touch targets.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { build } from './build-app.mjs';
import { serve } from './events/tools/serve.mjs';
import { answerAccount, debateRecord } from './test-caps.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');
let temp, server, browser;
before(async () => { temp = mkdtempSync(join(existsSync('/Volumes/cre-scratch') ? '/Volumes/cre-scratch' : tmpdir(), 'ballot-phone-test-')); server = await serve(build(join(temp, 'app'))); browser = await chromium.launch(); });
after(async () => { await browser?.close(); await server?.close(); if (temp) rmSync(temp, { recursive: true, force: true }); });

async function ballotPage(fn, viewport = { width: 375, height: 812 }, forcedColors = 'none') {
  const mobile = viewport.width < 820;
  const context = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, colorScheme: 'dark', forcedColors });
  // CHANGED: the AI tools switch starts off and hides every AI control; these checks are about the AI switches, so it is on.
  // CHANGED: these saved settings are of a device that used AI, so the one-time AI tools note counts as seen too, or its
  // dialog covers the page under test (was: no aiToolsNote).
  await context.addInitScript(() => { if (!localStorage.getItem('policyJudge.settings.v1')) localStorage.setItem('policyJudge.settings.v1', JSON.stringify({ setupDone: true, tourOffered: true, d2NoteShown: true, aiToolsNote: 'shown', aiTools: true })); });
  await answerAccount(context, debateRecord()); // CHANGED: AI is off unless the server allows it, so it does here (was: no server)
  const page = await context.newPage(), errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(10000);
  try {
    await page.goto(server.url);
    await page.evaluate(() => acctBoot);
    await page.locator('#start-flow').click();
    await page.evaluate(() => showTab('ballot'));
    await fn(page);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}

// Why: the smallest phones have the least room; a code that is cut off could put points on the wrong speaker.
test('on a 320 px phone too, each speaker is one row and the speaker code fits', () => ballotPage(async (page) => {
  const rows = await page.locator('#pts-body tr[data-speaker]').evaluateAll((trs) => trs.map((tr) => ({ h: tr.getBoundingClientRect().height, cell: tr.querySelector('.sp-cell').getBoundingClientRect().width, code: tr.querySelector('.sp-cell strong').getBoundingClientRect().width })));
  for (const r of rows) assert.ok(r.h < 64 && r.code <= r.cell + 1, JSON.stringify(r));
}, { width: 320, height: 568 }));

// Why: on a phone each speaker took two or three stacked lines inside its own card; the owner could not use it.
test('on a 375 px phone each speaker is one row: label, points stepper and rank', () => ballotPage(async (page) => {
  const rows = await page.locator('#pts-body tr[data-speaker]').evaluateAll((trs) => trs.map((tr) => {
    const box = (sel) => tr.querySelector(sel).getBoundingClientRect();
    const r = tr.getBoundingClientRect(), lab = box('.sp-cell strong'), step = box('.stepper'), sel = box('select');
    return { h: r.height, radius: getComputedStyle(tr).borderRadius, mids: [lab, step, sel].map((b) => b.top + b.height / 2), right: sel.right };
  }));
  assert.equal(rows.length, 4);
  for (const r of rows) {
    assert.ok(Math.max(...r.mids) - Math.min(...r.mids) < 8, 'label, stepper and rank share one line: ' + r.mids);
    assert.ok(r.h < 64, 'one row is under 64 px high: ' + r.h);
    assert.equal(r.radius, '0px', 'a speaker row is not a card');
    assert.ok(r.right <= 375, 'the rank select fits on the screen');
  }
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll');
}));

// Why: a sparkle button on every field cluttered the phone ballot; each section header has one switch now.
test('the phone ballot has one AI switch per section header', () => ballotPage(async (page) => {
  const keys = await page.locator('#tab-ballot .b-tag-btn').evaluateAll((bs) => bs.map((b) => b.dataset.protect));
  assert.deepEqual(keys, ['winner', 'speakers', 'rfd', 'comments']);
  await page.locator('[data-protect="speakers"]').click();
  assert.equal(await page.locator('[data-protect="speakers"]').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.evaluate(() => Object.keys(R.ballot.touched).length), 8);
}));

// Why: the winner must be a compact pair, side by side, with a picked state that does not depend on colour alone.
test('the winner is two halves side by side with a clear picked state', () => ballotPage(async (page) => {
  const halves = page.locator('.win-seg .win-card');
  assert.equal(await halves.count(), 2);
  const [a, n] = [await halves.nth(0).boundingBox(), await halves.nth(1).boundingBox()];
  assert.ok(Math.abs(a.y - n.y) < 1 && a.x + a.width <= n.x + 1, 'side by side');
  await halves.nth(1).click();
  assert.equal(await page.evaluate(() => R.ballot.winner), 'neg');
  assert.equal(await page.locator('input[name="winner"][value="neg"]').isChecked(), true);
  const mark = await halves.nth(1).locator('.win-word').evaluate((el) => getComputedStyle(el, '::before').content);
  assert.equal(mark, '"✓ "');
}));

// Why: a ten-line check list pushed the Save bar off a phone screen; one line says what is still missing.
test('the check is one line that counts what is still needed', () => ballotPage(async (page) => {
  const check = page.locator('#ballot-check');
  assert.equal(await check.getAttribute('role'), 'status');
  assert.equal((await check.textContent()).trim(), 'Still needed: winner, 4 points, 4 ranks, RFD');
  await page.evaluate(() => { R.ballot.winner = 'aff'; R.ballot.pts = { '1A': '28', '2A': '27.5' }; renderBallot(); });
  assert.equal((await check.textContent()).trim(), 'Still needed: 2 points, 4 ranks, RFD');
}));

// Why: smaller controls must still be easy to tap; every ballot control keeps a 44 px target (WCAG 2.5.5 on a phone).
test('every ballot control on a phone has a touch target of at least 44 px', () => ballotPage(async (page) => {
  const small = await page.evaluate(() => [...document.querySelectorAll('#tab-ballot button, #tab-ballot select, #tab-ballot input:not([type="radio"]), #tab-ballot textarea, #tab-ballot .win-card')]
    .filter((el) => el.offsetParent !== null)
    .map((el) => {
      const r = el.getBoundingClientRect(), after = getComputedStyle(el, '::after');
      // A small switch may draw a larger hit area with ::after; its inset is from the padding box, so read its real size.
      const big = after.content !== 'none' && after.position === 'absolute';
      return { name: el.id || el.dataset.protect || el.dataset.step || el.className || el.tagName, w: Math.max(r.width, big ? parseFloat(after.width) : 0), h: Math.max(r.height, big ? parseFloat(after.height) : 0) };
    })
    .filter((x) => x.w < 44 || x.h < 44));
  assert.deepEqual(small, []);
  // A big hit area is no use if another control's hit area covers it: points across a 44x44 box centred on each
  // control must reach that control (elementFromPoint), so an overlap, such as the help button over the Winner
  // switch, fails here. The corner points sit a little inside the box, for rounded corners; points off the screen
  // cannot be tapped and are skipped.
  const names = await page.evaluate(() => [...document.querySelectorAll('#tab-ballot button, #tab-ballot select, #tab-ballot input:not([type="radio"]), #tab-ballot textarea, #tab-ballot .win-card')]
    .filter((el) => el.offsetParent !== null).map((el, i) => { el.dataset.probe = i; return i; }));
  const missed = [];
  for (const i of names) {
    missed.push(...await page.evaluate((i) => {
      const el = document.querySelector(`[data-probe="${i}"]`);
      el.scrollIntoView({ block: 'center' });
      const r = el.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2, h = 21.5, c = 16;
      const hits = (x, y) => { const t = document.elementFromPoint(x, y); return t && (el.contains(t) || (el.tagName === 'LABEL' && el.control === t)); };
      return [[0, 0], [-c, -c], [c, -c], [-c, c], [c, c], [0, -h], [0, h], [-h, 0], [h, 0]]
        .filter(([dx, dy]) => cx + dx >= 0 && cx + dx < innerWidth && cy + dy >= 0 && cy + dy < innerHeight)
        .filter(([dx, dy]) => !hits(cx + dx, cy + dy))
        .map(([dx, dy]) => (el.id || el.dataset.protect || el.dataset.step || el.className || el.tagName) + ' at ' + dx + ',' + dy + ' hits ' + (document.elementFromPoint(cx + dx, cy + dy) || {}).className);
    }, i));
  }
  assert.deepEqual(missed, []);
}));

// Why: SPEC 4.1 says a laptop judge sees Winner, all four speakers and the top of the RFD with no scroll; the phone layout must not cost the desktop that.
test('at 1366x650 the winner, all 4 speaker rows and the top of the RFD show with no scroll', () => ballotPage(async (page) => {
  const v = await page.evaluate(() => {
    const bar = document.querySelector('.ballot-bar').getBoundingClientRect().top;
    const fits = (el) => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= bar; };
    const rfd = document.querySelector('#b-rfd').getBoundingClientRect();
    return { y: scrollY, winner: [...document.querySelectorAll('.win-card, .b-legend')].every(fits), rows: [...document.querySelectorAll('#pts-body tr')].map(fits), rfdTop: rfd.top + 24 <= bar };
  });
  assert.deepEqual(v, { y: 0, winner: true, rows: [true, true, true, true], rfdTop: true });
  // The laptop winner stays one line, as before: legend, switch, and the two choices with visible radio dots.
  const tops = await page.locator('.b-legend, .win-card').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top + e.getBoundingClientRect().height / 2)));
  assert.ok(Math.max(...tops) - Math.min(...tops) < 6, 'one line: ' + tops);
  assert.equal(await page.locator('input[name="winner"][value="aff"]').evaluate((el) => getComputedStyle(el).opacity), '1');
}, { width: 1366, height: 650 }));

// Why: the desktop ballot keeps its rank radio grid; only the per-field switches and the check list changed there.
test('at 1280 px the rank radio grid stays and the switches are in the section headers', () => ballotPage(async (page) => {
  assert.equal(await page.locator('input[name="rank-1A"]').first().isVisible(), true);
  assert.equal(await page.locator('[data-rank-sel="1A"]').isVisible(), false);
  assert.equal(await page.locator('#tab-ballot .b-tag-btn').count(), 4);
}, { width: 1280, height: 800 }));

// Why: a judge who reads with large text must not have to slide the page sideways to reach the ranks.
test('with all text at 200% the ballot does not scroll sideways, and every control in a speaker row stays on the screen', async () => {
  for (const width of [320, 390]) await ballotPage(async (page) => {
    const v = await page.evaluate(() => {
      const all = [...document.querySelectorAll('body *')], sizes = all.map((el) => parseFloat(getComputedStyle(el).fontSize));
      all.forEach((el, i) => el.style.setProperty('font-size', sizes[i] * 2 + 'px', 'important'));
      const right = Math.max(...[...document.querySelectorAll('#pts-body input, #pts-body select, #pts-body button')].filter((el) => el.offsetParent).map((el) => el.getBoundingClientRect().right));
      return { page: document.documentElement.scrollWidth, right };
    });
    assert.ok(v.page <= width, width + ': the page is ' + v.page + ' px wide');
    assert.ok(v.right <= width, width + ': a control ends at ' + v.right);
  }, { width, height: 812 });
});

// Why: a name with one letter on each line, or a code under the minus button, makes it easy to score the wrong debater.
test('at 320 px names have room, and with text at 200% no code runs under the points buttons, in every format', () => ballotPage(async (page) => {
  const long = await page.evaluate(() => { R.aff.d1 = 'Ana Lee'; R.aff.d2 = 'Alexandria Montgomery-Fitzgerald'; renderBallot(); return [...document.querySelectorAll('#pts-body .sp-cell')].slice(0, 2).map((el) => el.getBoundingClientRect().width); });
  for (const w of long) assert.ok(w >= 56, 'the name has ' + w + ' px');
  for (const format of ['policy-hs', 'ld', 'pf']) {
    const over = await page.evaluate((format) => {
      R.format = format; renderBallot();
      const all = [...document.querySelectorAll('#tab-ballot *')]; all.forEach((el) => el.style.removeProperty('font-size'));
      const sizes = all.map((el) => parseFloat(getComputedStyle(el).fontSize)); all.forEach((el, i) => el.style.setProperty('font-size', sizes[i] * 2 + 'px', 'important'));
      const out = [...document.querySelectorAll('#pts-body tr[data-speaker]')].filter((tr) => { const a = tr.querySelector('.sp-cell strong').getBoundingClientRect(), b = tr.querySelector('.stepper').getBoundingClientRect(); return a.right > b.left && a.bottom > b.top && a.top < b.bottom; }).length;
      return { over: out, wide: document.documentElement.scrollWidth };
    }, format);
    assert.deepEqual(over, { over: 0, wide: 320 }, format);
  }
}, { width: 320, height: 568 }));

// Why: 360 px is a common phone; a second line for every speaker would push the reason box off the first screen.
test('at 360 px a speaker with a short name is still one row', () => ballotPage(async (page) => {
  const heights = await page.evaluate(() => { R.aff.d1 = 'Ana Lee'; R.aff.d2 = 'Smith'; renderBallot(); return [...document.querySelectorAll('#pts-body tr[data-speaker]')].map((tr) => tr.getBoundingClientRect().height); });
  for (const h of heights) assert.ok(h < 64, 'row heights: ' + heights);
}, { width: 360, height: 740 }));

// Why: a narrow points box that shows 27.25 as "27.2" makes the judge send the wrong points.
test('the points box shows a score with two decimals in full on every phone', async () => {
  for (const width of [320, 360, 390]) await ballotPage(async (page) => {
    const v = await page.evaluate(() => {
      const el = document.querySelector('.stepper input'), css = getComputedStyle(el), probe = document.createElement('span');
      probe.textContent = '27.25'; probe.style.cssText = 'position:absolute;white-space:nowrap;font-family:' + css.fontFamily + ';font-size:' + css.fontSize + ';font-weight:' + css.fontWeight;
      document.body.append(probe); const need = probe.getBoundingClientRect().width; probe.remove();
      return { need, room: el.offsetWidth - ['paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth'].reduce((sum, k) => sum + parseFloat(css[k]), 0) };
    });
    assert.ok(v.need > 20 && v.need <= v.room, width + ' px: ' + JSON.stringify(v));
  }, { width, height: 740 });
});

// Why: a judge who changes the browser tab with Ctrl+Tab and comes back must find the page where they left it.
test('Ctrl+Tab does not move the ballot', () => ballotPage(async (page) => {
  const moved = await page.evaluate(() => {
    document.querySelector('#b-negFb').focus({ preventScroll: true }); scrollTo(0, 0);
    document.activeElement.dispatchEvent(new KeyboardEvent('keyup', { key: 'Tab', ctrlKey: true, bubbles: true }));
    return scrollY;
  });
  assert.equal(moved, 0);
}, { width: 1366, height: 650 }));

// Why: closing a dialog puts the focus back on the bar; the page must not slide away under the judge.
test('Print, Copy and Tab on the bottom bar leave the page where it is', () => ballotPage(async (page) => {
  await page.locator('#copy-btn').click();
  await page.keyboard.press('Escape');
  await page.locator('#copy-btn').focus();
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => scrollY), 0);
}, { width: 1366, height: 650 }));

// Why: at some sizes the sticky bar or header covered the control a keyboard judge had just reached, so they typed blind.
test('Tab and Shift+Tab through the ballot never leave the focus behind the bar or the header', async () => {
  for (const [width, height, big] of [[1366, 650], [1366, 768], [390, 844], [320, 568], [640, 400], [390, 844, true]]) await ballotPage(async (page) => {
    if (big) await page.evaluate(() => { const all = [...document.querySelectorAll('body *')], sizes = all.map((el) => parseFloat(getComputedStyle(el).fontSize)); all.forEach((el, i) => el.style.setProperty('font-size', sizes[i] * 2 + 'px', 'important')); });
    // The top of a tall text box is enough: the judge sees the box and its first line.
    const hidden = () => page.evaluate(() => {
      const el = document.activeElement;
      if (!el.closest('#tab-ballot') || el.closest('.ballot-bar') || el.matches('[type="radio"]')) return '';
      const r = el.getBoundingClientRect(), top = document.querySelector('header').getBoundingClientRect().bottom, bar = document.querySelector('.ballot-bar').getBoundingClientRect().top;
      const seen = Math.min(r.bottom, bar) - Math.max(r.top, top);
      return seen >= Math.min(r.height, 24) - 1 ? '' : (el.id || el.dataset.protect || el.dataset.step || el.tagName) + ' ' + Math.round(r.top) + '-' + Math.round(r.bottom) + ', header ' + Math.round(top) + ', bar ' + Math.round(bar);
    });
    const bad = [];
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.locator('.b-tag-btn').first().focus();
    for (const key of ['Tab', 'Shift+Tab']) for (let i = 0; i < 26; i++) { await page.keyboard.press(key); const h = await hidden(); if (h) bad.push(key + ' ' + h); }
    assert.deepEqual(bad, [], width + 'x' + height + (big ? ' with text at 200%' : ''));
  }, { width, height });
});

// Why: a page that jumps while the judge types the reason, or works in the draft panel, loses their place.
test('at 1366x650 starting to type a reason and using the draft panel do not move the page', () => ballotPage(async (page) => {
  // A plain mouse click on the first line: locator.click() may scroll the page by itself and hide a jump.
  const box = await page.locator('#b-rfd').boundingBox();
  await page.mouse.click(box.x + 20, box.y + 12);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'b-rfd');
  await page.keyboard.press('A'); // the first key: a longer reason may scroll, as in any text box
  const typed = await page.evaluate(() => scrollY);
  assert.ok(typed <= 8, 'typing moved the page ' + typed + ' px');
  await page.evaluate(() => { scrollTo(0, 0); $('#draft-open').disabled = false; });
  await page.locator('#draft-open').click();
  await page.locator('#ballot-input').focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => Boolean(document.activeElement.closest('#draft-panel'))), true);
  const tabbed = await page.evaluate(() => scrollY);
  assert.ok(tabbed <= 24, 'Tab in the draft panel moved the page ' + tabbed + ' px');
}, { width: 1366, height: 650 }));

// Why: in a high-contrast mode the plus and minus vanished, so nothing showed that the line opens.
test('the plus and minus of a fold still show in forced colours', () => ballotPage(async (page) => {
  await page.evaluate(() => showTab('setup'));
  const summary = page.locator('#paste-round > summary');
  const inked = async () => {
    const box = await summary.boundingBox();
    const shot = await page.screenshot({ clip: { x: box.x, y: box.y, width: 16, height: box.height } });
    return page.evaluate(async (b64) => {
      const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const x = c.getContext('2d'); x.drawImage(img, 0, 0);
      const d = x.getImageData(0, 0, c.width, c.height).data; let n = 0;
      for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - d[0]) + Math.abs(d[i + 1] - d[1]) + Math.abs(d[i + 2] - d[2]) > 200) n++;
      return n;
    }, shot.toString('base64'));
  };
  await summary.scrollIntoViewIfNeeded();
  const plus = await inked();
  assert.ok(plus >= 10, 'the plus is drawn: ' + plus + ' pixels');
  await summary.click();
  const minus = await inked();
  assert.ok(minus >= 5 && minus < plus, 'the minus is drawn, with less ink than the plus: ' + minus);
}, { width: 1280, height: 800 }, 'active'));

// Why: in the other app a press or a Tab that left a points box was lost, and with it every second value. The debate
// ballot must never do that: real presses and Tab, not fill().
test('points typed with the mouse and with Tab: each value stays, and the press that leaves a box works', () => ballotPage(async (page) => {
  const ids = await page.evaluate(() => FMT().speakerIds);
  const box = (s) => page.locator(`[data-bind="ballot.pts.${s}"]`);
  const press = async (loc) => { await loc.scrollIntoViewIfNeeded(); const b = await loc.boundingBox(); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down(); await page.waitForTimeout(80); await page.mouse.up(); };
  const type = async (v) => { await page.keyboard.press('Control+A'); await page.keyboard.type(v, { delay: 20 }); };
  const values = () => page.evaluate((list) => list.map((s) => String(R.ballot.pts[s] ?? '')), ids);
  for (const [i, v] of ['29', '28.5', '28', '27.5'].entries()) { await press(box(ids[i])); await type(v); }
  assert.deepEqual(await values(), ['29', '28.5', '28', '27.5']);
  await press(page.locator(`.step[data-sp="${ids[0]}"][data-step="1"]`));
  assert.deepEqual(await values(), ['29.1', '28.5', '28', '27.5'], 'one press on + right after typing');
  await box(ids[0]).focus();
  for (const [i, v] of ['27', '26', '28', '29'].entries()) {
    for (let n = 0; n < 10 && !(await box(ids[i]).evaluate((e) => e === document.activeElement)); n++) await page.keyboard.press('Tab');
    await type(v);
  }
  assert.deepEqual(await values(), ['27', '26', '28', '29']);
  for (const [i, v] of ['27', '26', '28', '29'].entries()) assert.equal(await box(ids[i]).inputValue(), v);
}, { width: 1280, height: 900 }));

// Why: "Fix it", the way back from Flow and "Change" for the format put the focus on a winner, a rank, a points box or the
// format. The next arrow key, pressed to scroll, changed it, and nothing said so.
test('where the page puts the focus, an arrow key or the wheel changes no winner, rank, points or format; typing still works', () => ballotPage(async (page) => {
  const is = () => page.evaluate(() => JSON.stringify([R.ballot.winner || '', R.ballot.ranks || {}, R.ballot.pts || {}, R.format]));
  const press = async (why) => { const was = await is(); for (const key of ['ArrowDown', 'ArrowUp', 'ArrowDown']) await page.keyboard.press(key); await page.mouse.move(600, 400); await page.mouse.wheel(0, 200); await page.waitForTimeout(100); assert.equal(await is(), was, why); };
  const fix = () => page.evaluate(() => focusBallotProblem());
  await fix(); await press('no winner yet');
  for (let i = 0; i < 2 && !await page.evaluate(() => document.activeElement.name === 'winner'); i++) await page.keyboard.press('Tab'); // the AI lock comes first
  assert.equal(await page.evaluate(() => document.activeElement.name), 'winner', 'Tab goes on into the field');
  const s = await page.evaluate(() => { const ids = FMT().speakerIds; R.ballot.winner = 'aff'; R.ballot.pts = Object.fromEntries(ids.map((x) => [x, '28'])); R.ballot.pts[ids[1]] = '45'; R.ballot.ranks = {}; save(); renderBallot(); return ids; });
  await fix(); await press('points out of range');
  await page.keyboard.press('ControlOrMeta+a'); await page.keyboard.type('28.5'); await page.keyboard.press('ArrowUp');
  assert.equal(await page.evaluate((x) => R.ballot.pts[x], s[1]), '28.6', 'after typing, the arrow keys step the points as before');
  await fix(); await press('no rank yet');
  for (const field of ['input[name="winner"][value="aff"]', `[data-bind="ballot.pts.${s[0]}"]`, `[data-rank="${s[0]}"][value="1"]`]) {
    if (field.startsWith('[data-rank')) await page.evaluate((x) => { R.ballot.ranks = { [x]: '1' }; save(); renderBallot(); }, s[0]);
    await page.locator(field).focus();
    await page.evaluate(() => { showTab('flow'); jumpPlace(); });
    await press('back from Flow: ' + field);
  }
  await page.locator('#format-chip').click(); await press('the format');
  assert.equal(await page.locator('#dlg').isVisible(), false, 'no question either');
}, { width: 1280, height: 800 }));
