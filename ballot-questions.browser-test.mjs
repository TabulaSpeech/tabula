// "Questions to ask yourself" on the ballot, through the real built app: closed at first, opened by key or tap, and
// never a part of the ballot (no save, no request, no print, no copy).
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { build } from './build-app.mjs';
import { serve } from './events/tools/serve.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');
let temp, server, browser;
before(async () => { temp = mkdtempSync(join(tmpdir(), 'ballot-questions-test-')); server = await serve(build(join(temp, 'app'))); browser = await chromium.launch(); });
after(async () => { await browser?.close(); await server?.close(); if (temp) rmSync(temp, { recursive: true, force: true }); });

const FIRST = 'What was the main fight in the last speeches?';
const GUIDES = 'https://tabulaspeech.com/learn/debate/';
async function ballotPage(fn, { width = 390, height = 844, scheme = 'light', aiTools = false } = {}) {
  const mobile = width < 820;
  const context = await browser.newContext({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile, colorScheme: scheme });
  await context.addInitScript((ai) => { if (!localStorage.getItem('policyJudge.settings.v1')) localStorage.setItem('policyJudge.settings.v1', JSON.stringify({ setupDone: true, tourOffered: true, d2NoteShown: true, aiToolsNote: 'shown', aiTools: ai })); }, aiTools);
  // The guide is on the public site: the test answers for it, so it needs no internet.
  await context.route(GUIDES + '**', (r) => r.fulfill({ contentType: 'text/html', body: '<h2 id="after-the-round-deciding">Guide</h2>' }));
  const page = await context.newPage(), errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(10000);
  try {
    await page.goto(server.url);
    await page.locator('#start-flow').click();
    await page.evaluate(() => showTab('ballot'));
    await fn(page, context);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}
const isOpen = (page) => page.locator('#b-ask').evaluate((d) => d.open);
const saved = (page) => page.evaluate(() => JSON.stringify({ ballot: R.ballot, local: Object.entries(localStorage).sort(), session: Object.entries(sessionStorage).sort() }));

// Why: a judge in a hurry must not scroll past help text, and must find it closed again in the next round.
test('closed at first, directly above the reason for decision, with AI tools on or off, and closed again after a reload', async () => {
  for (const aiTools of [false, true]) await ballotPage(async (page) => {
    assert.equal(await isOpen(page), false);
    assert.equal(await page.locator('#b-ask summary').isVisible(), true);
    assert.equal(await page.getByText(FIRST).isVisible(), false);
    assert.equal(await page.locator('#b-ask').evaluate((d) => Boolean(d.nextElementSibling.querySelector('#b-rfd'))), true);
    await page.locator('#b-ask summary').click();
    assert.equal(await page.getByText(FIRST).isVisible(), true);
    await page.reload();
    await page.evaluate(() => showTab('ballot'));
    assert.equal(await isOpen(page), false);
  }, { aiTools });
});

// Why: a judge who works by keyboard must be able to open it, read it, and go on to the reason with Tab.
test('Enter and Space open and close it; the focus stays; Tab goes to the link and on to the ballot', () => ballotPage(async (page) => {
  const summary = page.locator('#b-ask summary');
  await summary.focus();
  for (const [key, open] of [['Enter', true], ['Enter', false], ['Space', true]]) {
    await page.keyboard.press(key);
    assert.equal(await isOpen(page), open, key);
    assert.equal(await summary.evaluate((el) => document.activeElement === el), true, 'focus stays after ' + key);
  }
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Read the full guide ↗');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => Boolean(document.activeElement.closest('.ballot-card')) && !document.activeElement.closest('#b-ask')), true);
}, { width: 1280, height: 800 }));

// Why: a judge who tabs to the guide link must see where they are; the sticky bar at the bottom covered it at these sizes.
test('the focused line and link are never behind the bottom bar', async () => {
  for (const [width, height] of [[1366, 650], [390, 844], [320, 568], [640, 400]]) await ballotPage(async (page) => {
    // From the control before the panel, by Tab only: a direct focus() would scroll in its own way.
    await page.evaluate(() => { window.scrollTo(0, 0); const all = [...document.querySelectorAll('#pts-body input, #pts-body select, #pts-body button')].filter((el) => el.offsetParent); all.at(-1).focus({ preventScroll: true }); });
    const clear = () => page.evaluate(() => { const r = document.activeElement.getBoundingClientRect(); return r.top >= 0 && r.bottom <= document.querySelector('.ballot-bar').getBoundingClientRect().top; });
    for (let i = 0; i < 5 && !await page.evaluate(() => document.activeElement.matches('#b-ask summary')); i++) await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.matches('#b-ask summary')), true);
    assert.equal(await clear(), true, `the line at ${width}x${height}`);
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.matches('#b-ask a')), true);
    assert.equal(await clear(), true, `the link at ${width}x${height}`);
  }, { width, height });
});

// Why: help that changed the ballot, its "Still needed" line or the saved round could cost a judge a ballot.
test('opening it changes no saved data, sends nothing, and leaves the typed reason and the check line alone', () => ballotPage(async (page) => {
  await page.locator('#b-rfd').pressSequentially('Aff wins on cost.');
  await page.keyboard.press('Tab'); // the judge leaves the box: the check line follows that, not the panel
  await page.locator('#ballot-check', { hasText: /4 ranks$/ }).waitFor();
  await page.locator('#b-rfd').evaluate((el) => el.setSelectionRange(3, 3));
  await page.waitForTimeout(800); // the round's own save after typing
  const before = await saved(page), check = await page.locator('#ballot-check').textContent();
  const requests = [];
  page.on('request', (r) => requests.push(r.url()));
  await page.locator('#b-ask summary').click();
  assert.equal(await isOpen(page), true);
  await page.waitForTimeout(800);
  assert.equal(await saved(page), before);
  assert.equal(await page.locator('#ballot-check').textContent(), check);
  assert.deepEqual(requests, []);
  assert.deepEqual(await page.locator('#b-rfd').evaluate((el) => [el.value, el.selectionStart]), ['Aff wins on cost.', 3]);
}));

// Why: the debaters and the tab room get the ballot; the judge's help text must not be in it.
test('open, it is not in the print sheet, not on the printed page, and not in the copy text', () => ballotPage(async (page) => {
  await page.locator('#b-ask summary').click();
  const out = await page.evaluate(() => ({ print: JSON.stringify(currentPrintModel({})), copy: JSON.stringify(L.tournamentBlocks(R, { tips: true })) }));
  for (const [name, text] of Object.entries(out)) assert.doesNotMatch(text, /main fight|ask yourself/i, name);
  await page.evaluate(() => dispatchEvent(new Event('beforeprint')));
  await page.emulateMedia({ media: 'print' });
  assert.equal(await page.locator('#b-ask').isVisible(), false);
  assert.doesNotMatch(await page.locator('#print-sheet').innerText(), /main fight|ask yourself/i);
}));

// Why: a judge who opens the guide in the middle of a reason, also with no internet, must find the ballot as they left it.
test('the guide opens in a new tab, online and offline, and the ballot keeps its text', () => ballotPage(async (page, context) => {
  await page.locator('#b-rfd').fill('Half a reason');
  await page.locator('#b-ask summary').click();
  const link = page.locator('#b-ask a');
  const [guide] = await Promise.all([context.waitForEvent('page'), link.click()]);
  await guide.waitForLoadState();
  assert.equal(guide.url(), GUIDES + 'policy/first-round-judge/#after-the-round-deciding');
  await guide.close();
  await context.setOffline(true);
  const [none] = await Promise.all([context.waitForEvent('page'), link.click()]);
  await none.close();
  assert.equal(await page.getByText(FIRST).isVisible(), true, 'the questions still read offline');
  assert.equal(await page.locator('#b-rfd').inputValue(), 'Half a reason');
}));

// Why: a judge of an LD or PF round must not be sent to the policy guide, which teaches a different round.
test('the link follows the format of the round', () => ballotPage(async (page) => {
  const hrefs = await page.evaluate(() => ['policy-hs', 'ld', 'pf'].map((format) => { R.format = format; showTab('ballot'); return document.querySelector('#b-ask a').href; }));
  assert.deepEqual(hrefs, [GUIDES + 'policy/first-round-judge/#after-the-round-deciding', GUIDES + 'lincoln-douglas/first-round-judge/', GUIDES + 'public-forum/first-round-judge/']);
}));

// Why: judges hold a phone in one hand; a small target or a page that slides sideways makes the help useless there.
test('at 320 and 390 px, light and dark: 44 px targets, no sideways scroll, readable text, and the reason box follows', async () => {
  for (const width of [320, 390]) for (const scheme of ['light', 'dark']) await ballotPage(async (page) => {
    const at = width + ' ' + scheme;
    await page.locator('#b-ask summary').click();
    const m = await page.evaluate(() => {
      const box = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return { h: r.height, top: r.top, bottom: r.bottom, right: r.right }; };
      const rgb = (c) => c.match(/[\d.]+/g).slice(0, 3).map(Number);
      const lum = (c) => { const [r, g, b] = rgb(c).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const back = getComputedStyle(document.body).backgroundColor;
      const contrast = (s) => { const [a, b] = [lum(getComputedStyle(document.querySelector(s)).color), lum(back)].sort((x, y) => y - x); return (a + 0.05) / (b + 0.05); };
      return { sum: box('#b-ask summary'), link: box('#b-ask a'), li: box('#b-ask li'), rfd: box('#b-rfd'), panel: box('#b-ask'), wide: document.documentElement.scrollWidth, contrast: ['#b-ask summary', '#b-ask li', '#b-ask a'].map(contrast) };
    });
    assert.ok(m.sum.h >= 44 && m.link.h >= 44, at + ' targets: ' + m.sum.h + ', ' + m.link.h);
    assert.ok(m.wide <= width && m.li.right <= width, at + ' no sideways scroll');
    assert.ok(m.rfd.top >= m.panel.bottom, at + ' the reason box is below the open panel');
    for (const c of m.contrast) assert.ok(c >= 4.5, at + ' contrast ' + c.toFixed(2));
  }, { width, scheme });
});
