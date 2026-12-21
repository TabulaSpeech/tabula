// Why: a practice clock that loses a run or shows rank or AI fails the student mid-practice.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, extname } from 'node:path';
import { build } from '../build-events.mjs';
import { loadEventData } from './js/data.js';
import { densitySeed } from './density-seed.mjs';
import { PRACTICE_KEY } from './practice/practice-api.js';
import { DRAFT_KEY } from './practice/practice-draft.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const HOST = 'https://events.tabulaspeech.dev';
const SEED_PAGE = '/__practice-seed';
const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const DATA = await loadEventData(async (p) => JSON.parse(readFileSync(new URL(p, import.meta.url))));
const LABELS = ['A Quiet Room', 'Paper Boats', 'Starting cut', 'Second cut', 'quiet', 'boats'];

let out = null;
async function fixture(t, { seed = false, clock = null } = {}) {
  if (!out) { const temp = mkdtempSync(join(tmpdir(), 'events-practice-')); out = build(join(temp, 'build')); }
  const browser = await chromium.launch();
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const errors = [], requests = [], urls = [];
  context.on('page', (page) => {
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('request', (r) => requests.push(r.url()));
    page.on('framenavigated', (f) => { if (f === page.mainFrame()) urls.push(f.url()); });
  });
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== HOST) return route.fulfill({ contentType: 'text/html', body: '<h1>Elsewhere</h1>' });
    if (url.pathname === SEED_PAGE) return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>seed</title>' });
    const file = join(out, url.pathname === '/' ? 'index.html' : url.pathname);
    if (!existsSync(file)) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ contentType: MIME[extname(file)] || 'application/octet-stream', body: readFileSync(file) });
  });
  t.after(() => browser.close());
  const page = await context.newPage();
  const now = new Date().setHours(12, 0, 0, 0);
  if (clock) await page.clock.install({ time: now }); else await page.clock.setFixedTime(now);
  await page.goto(HOST + SEED_PAGE);
  const storage = seed ? densitySeed(DATA, now).storage : {};
  await page.evaluate((items) => { localStorage.clear(); for (const [k, v] of Object.entries(items)) localStorage.setItem(k, JSON.stringify(v)); }, storage);
  return { page, errors, requests, urls, now };
}

async function open(page, hash, width) {
  if (width) await page.setViewportSize({ width, height: 844 });
  await page.goto('about:blank');
  await page.goto(HOST + '/' + hash);
  await page.locator('html[data-ready="true"]').waitFor();
}
const screen = (page) => page.locator('#screen');
const btn = (page, name) => screen(page).getByRole('button', { name, exact: true });

// The screen's own visible controls (the shared header left out), as the density check counts them. The sticky bar's
// button counts too when the bar has one (it shows once the card scrolls away on a phone).
const ownControls = (page) => page.evaluate(() => {
  const vis = (el) => el.checkVisibility() && el.getBoundingClientRect().width > 1;
  const sel = 'button, a[href], input:not([type="hidden"]), textarea, select, summary';
  const own = [...document.querySelectorAll('#screen ' + sel.split(', ').join(', #screen '))].filter((el) => vis(el) && !el.closest('#pr-mini')).length;
  return own + document.querySelectorAll('#pr-mini button').length;
});
const sheetControls = (page) => page.evaluate(() => [...document.querySelectorAll('.sheet button, .sheet a[href], .sheet input, .sheet select')].filter((el) => el.checkVisibility() && el.getBoundingClientRect().width > 1).length);
// Text a person reads, plus the aria-label, title and placeholder attributes.
const readable = (page, root) => page.evaluate((r) => {
  const els = [...document.querySelectorAll(r)];
  return els.map((el) => el.innerText + ' ' + [...el.querySelectorAll('[aria-label], [title], [placeholder]')].concat([el]).map((x) => ['aria-label', 'title', 'placeholder'].map((a) => x.getAttribute(a) || '').join(' ')).join(' ')).join(' ');
}, root);
const BARE_OF = /(?<![\d:])\d+ of \d+(?!:)/;

for (const width of [390, 1280]) {
  test(`practice at ${width} px: start, mark, stop, note, save, and the run is on home`, { timeout: 120000 }, async (t) => {
    const { page, errors, urls } = await fixture(t, { clock: true });
    await open(page, '#/practice', width);
    assert.equal(await btn(page, 'Start practice').isVisible(), true);
    assert.match(await screen(page).innerText(), /Practice a piece on your own\./);
    assert.ok(await ownControls(page) <= 6, 'home controls');
    await btn(page, 'Start practice').click();
    await page.getByRole('dialog', { name: 'Pick the event' }).getByRole('button', { name: /Humorous Interpretation/ }).click();
    await page.locator('#pr-timer').waitFor();
    assert.match(page.url(), /#\/practice\/hi$/);
    assert.match(await screen(page).innerText(), /Tap Mark section at each new part\./);
    assert.ok(await ownControls(page) <= 6, 'ready controls');
    assert.equal(await btn(page, 'Mark section').count(), 0);

    await btn(page, 'Start').click();
    await page.clock.runFor(30500);
    assert.ok(await ownControls(page) <= 6, 'running controls');
    assert.equal(await page.locator('#pr-word').innerText(), 'Running');
    // M works with the focus on the Stop button (no blur needed).
    await page.keyboard.press('m');
    await page.locator('#toasts').getByText('Marked 0:30').waitFor();
    // A second tap in the same second adds no empty section.
    await page.keyboard.press('m');
    assert.equal((await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).marks.length, DRAFT_KEY)), 1);
    // Undo takes the mark off again.
    await page.locator('#toasts').getByRole('button', { name: 'Undo: mark at 0:30' }).click();
    assert.equal((await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).marks.length, DRAFT_KEY)), 0);
    await page.keyboard.press('m');
    await page.clock.runFor(60000);
    await btn(page, 'Mark section').click();
    await page.clock.runFor(45000);
    await btn(page, 'Stop').click();
    assert.equal(await page.locator('#pr-digits').innerText(), '2:15');
    assert.ok(await ownControls(page) <= 6, 'stopped controls');
    await screen(page).getByRole('textbox', { name: 'Note' }).fill('Hold the pause after the turn');
    await btn(page, 'Save run').click();
    await page.locator('#toasts').getByText('Run saved.').waitFor();
    assert.equal(await page.locator('#pr-word').innerText(), 'Ready');
    const saved = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).runs, PRACTICE_KEY);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].durationMs, 135000);
    assert.deepEqual(saved[0].marks.map((m) => m.atMs), [30000, 90000]);
    assert.equal(saved[0].note, 'Hold the pause after the turn');

    await open(page, '#/practice');
    const home = await screen(page).innerText();
    assert.match(home, /Recent runs/);
    assert.match(home, /2:15/);
    assert.doesNotMatch(home, /stored on this device/, 'the storage line goes after the first saved run');
    // The run sheet: the sections as ranges, the note, no "3 of 50", at most 8 controls.
    await screen(page).locator('button[data-run]').first().click();
    const sheet = page.locator('.sheet');
    await sheet.waitFor();
    const text = await sheet.innerText();
    for (const s of ['0:00–0:30', '0:30–1:30', '1:30–2:15', 'Hold the pause after the turn', '2:15']) assert.ok(text.includes(s), s);
    assert.doesNotMatch(text, BARE_OF);
    assert.doesNotMatch(await page.locator('#sr-status').innerText(), BARE_OF);
    assert.ok(await sheetControls(page) <= 8, 'run sheet controls');
    await sheet.getByRole('button', { name: 'Done' }).click();
    for (const u of urls) for (const l of LABELS) assert.ok(!decodeURIComponent(u).toLowerCase().includes(l.toLowerCase()), 'a label in ' + u);
    assert.deepEqual(errors, []);
  });
}

test('practice: a reload mid-run resumes; Space starts and stops; a signal shows at 1:00 left; the sticky bar on a phone', { timeout: 120000 }, async (t) => {
  const { page, errors } = await fixture(t, { clock: true });
  await open(page, '#/practice/hi', 390);
  await page.locator('#pr-timer').waitFor();
  // Space works at once: the room opens with the focus on its one primary.
  await page.keyboard.press('Space');
  assert.equal(await page.locator('#pr-word').innerText(), 'Running');
  await page.clock.runFor(2000);
  await page.keyboard.press('Space');
  assert.equal(await page.locator('#pr-word').innerText(), 'Stopped');
  await screen(page).getByRole('button', { name: 'Practice options' }).click();
  await page.getByRole('menuitem', { name: 'Adjust', exact: true }).click();
  await page.locator('.adjust-sheet').getByRole('button', { name: 'Reset time' }).click();
  await page.keyboard.press('Escape');
  // A short limit of 1:30, so the 1:00 signal comes after 30 s. (The chip keeps the focus, so blur before Space.)
  await screen(page).locator('[data-pr="event"]').click();
  await page.locator('#pr-limit').fill('1:30');
  await page.getByRole('button', { name: 'Set limit' }).click();
  assert.match(await page.locator('#pr-sub').innerText(), /of 1:30/);
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  const beforeStart = await page.evaluate(() => Date.now());
  await page.keyboard.press('Space');
  const afterStart = await page.evaluate(() => Date.now());
  assert.equal(await page.locator('#pr-word').innerText(), 'Running');
  await page.clock.runFor(30400);
  assert.equal(await page.locator('#pr-chip').innerText(), 'Show 1');
  assert.equal(await page.locator('#pr-chip').isVisible(), true);
  await page.reload();
  await page.locator('html[data-ready="true"]').waitFor();
  await page.locator('#pr-timer').waitFor();
  assert.equal(await page.locator('#pr-word').innerText(), 'Running', 'the clock runs on after a reload');
  // CHANGED: the page's test clock also moves with real time, so a slow reload on a busy machine added seconds and the old
  // fixed range failed though the app was right. The digits must now match the page's own clock, stopped while they are
  // read. Old lines:
  //   await page.clock.runFor(5000);
  //   assert.match(await page.locator('#pr-digits').innerText(), /^0:3[56]$/);
  const stopAt = await page.evaluate(() => Date.now()) + 5000;
  await page.clock.pauseAt(stopAt);
  await page.clock.runFor(200); // one more clock tick, so the digits are of this moment
  const digits = await page.locator('#pr-digits').innerText(), seconds = Number(digits.split(':')[0]) * 60 + Number(digits.split(':')[1]);
  const readAt = await page.evaluate(() => Date.now());
  const least = Math.floor((readAt - afterStart - 200) / 1000), most = Math.floor((readAt - beforeStart) / 1000);
  assert.ok(least >= 35, 'the run is at least 35 seconds long: ' + least);
  assert.ok(seconds >= least && seconds <= most, `the digits ${digits} are the page's own time, ${least} to ${most} seconds`);
  await page.clock.resume();
  // The sticky bar shows once the card is out of view.
  await page.evaluate(() => { document.body.style.paddingBottom = '2000px'; window.scrollTo(0, 1200); });
  await page.locator('#pr-mini.is-on').waitFor();
  assert.equal(await page.locator('#pr-mini').getByRole('button', { name: 'Stop' }).isVisible(), true);
  await page.evaluate(() => { window.scrollTo(0, 0); document.activeElement && document.activeElement.blur(); });
  await page.keyboard.press('Space');
  assert.equal(await page.locator('#pr-word').innerText(), 'Stopped');
  // After Stop the focus is in the note box, so Space types there; from the page, Space resumes. Over the limit only the
  // digits tint.
  assert.equal(await page.evaluate(() => document.activeElement.id), 'pr-note');
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('Space');
  assert.equal(await page.locator('#pr-word').innerText(), 'Running');
  await page.clock.runFor(60000);
  assert.equal(await page.locator('#pr-digits.is-over').count(), 1);
  assert.doesNotMatch(await page.locator('#pr-card').getAttribute('class'), /stage-|over/, 'the card itself keeps its neutral fill');
  assert.deepEqual(errors, []);
});

test('practice: another room asks first while a run waits; Delete stops the clock and clears the draft', { timeout: 120000 }, async (t) => {
  const { page, errors } = await fixture(t, { clock: true });
  await open(page, '#/practice/hi', 1280);
  await page.locator('#pr-timer').waitFor();
  await btn(page, 'Start').click();
  await page.clock.runFor(12000);
  await page.evaluate(() => { location.hash = '#/practice/oo'; });
  await page.clock.runFor(1000);
  const ask = page.getByRole('alertdialog', { name: 'Save or discard the run for HI?' });
  await ask.waitFor();
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await page.waitForFunction(() => location.hash === '#/practice/hi');
  await page.locator('#pr-timer').waitFor();
  assert.equal(await page.locator('#pr-word').innerText(), 'Running', 'Cancel keeps the draft room and its clock');
  // The event chip asks too, once the run is stopped.
  await btn(page, 'Stop').click();
  await screen(page).locator('[data-pr="event"]').click();
  await page.getByRole('dialog', { name: 'Event' }).getByRole('button', { name: /Original Oratory/ }).click();
  await page.clock.runFor(1000);
  await ask.waitFor();
  await ask.getByRole('button', { name: 'Discard' }).click();
  await page.waitForFunction(() => location.hash === '#/practice/oo');
  await page.locator('#pr-timer').waitFor();
  assert.equal(await page.locator('#pr-word').innerText(), 'Ready');
  // Delete my practice data while a run goes.
  await btn(page, 'Start').click();
  await page.clock.runFor(3000);
  await open(page, '#/practice');
  await screen(page).getByRole('button', { name: 'More practice actions' }).click();
  await page.getByRole('menuitem', { name: 'Delete my practice data' }).click();
  await page.getByRole('alertdialog', { name: 'Delete my practice data?' }).getByRole('button', { name: 'Delete practice data' }).click();
  await page.locator('#toasts').getByText('Practice data deleted from this device.').waitFor();
  assert.deepEqual(await page.evaluate(([a, b]) => [localStorage.getItem(a), localStorage.getItem(b)], [DRAFT_KEY, PRACTICE_KEY]), [null, null]);
  await open(page, '#/practice/oo');
  await page.locator('#pr-timer').waitFor();
  assert.equal(await page.locator('#pr-word').innerText(), 'Ready');
  assert.equal(await page.locator('#pr-digits').innerText(), '0:00');
  assert.deepEqual(errors, []);
});

test('practice: with an AI key saved, no AI and no other host; no "rank" anywhere; Duo has the partner field', { timeout: 120000 }, async (t) => {
  const { page, errors, requests } = await fixture(t, { seed: true });
  await page.evaluate(() => localStorage.setItem('tabulaEvents.aiKeys.v1', JSON.stringify({ anthropic: 'sk-ant-example-0000' })));
  const seed = densitySeed(DATA, Date.now());
  const pieceHash = seed.screens.find((s) => s.name === 'practice-piece').hash.replace(/pieces\/.*/, 'pieces/');
  const pieceId = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).pieces.find((p) => p.event === 'hi').id, PRACTICE_KEY);
  const texts = [];
  for (const [hash, ready] of [['#/practice', '#pr-start'], ['#/practice/hi', '#pr-timer'], ['#/practice/runs', '#pr-runs'], ['#/practice/pieces', '#pr-pieces'], [pieceHash + pieceId, '#pr-versions']]) {
    await open(page, hash, 1280);
    await page.locator(ready).waitFor();
    assert.equal(await page.locator('[data-ai-layer], .ai-sparkle').count(), 0, hash);
    texts.push(await readable(page, '#screen'));
  }
  // The Adjust sheet and the Speaker view of the room.
  await open(page, '#/practice/hi');
  await page.locator('#pr-timer').waitFor();
  await screen(page).getByRole('button', { name: 'Practice options' }).click();
  await page.getByRole('menuitem', { name: 'Adjust', exact: true }).click();
  await page.locator('.adjust-sheet').waitFor();
  texts.push(await readable(page, '.sheet'));
  assert.ok(['Start', 'Stop', 'Resume'].includes((await page.locator('[data-adjust="primary"]').innerText()).trim()));
  await page.keyboard.press('Escape');
  await screen(page).getByRole('button', { name: 'Practice options' }).click();
  await page.getByRole('menuitem', { name: 'Speaker view' }).click();
  await page.locator('.speaker-view').waitFor();
  texts.push(await readable(page, '.speaker-view'));
  await page.keyboard.press('Escape');
  // The run sheet, and a new Duo piece.
  await open(page, '#/practice/runs');
  await screen(page).locator('button[data-run]').first().click();
  await page.locator('.sheet').waitFor();
  texts.push(await readable(page, '.sheet'));
  assert.doesNotMatch(await page.locator('.sheet').innerText(), BARE_OF);
  await page.keyboard.press('Escape');
  await open(page, '#/practice/pieces');
  await btn(page, 'New piece').click();
  const form = page.getByRole('dialog', { name: 'New piece' });
  await form.getByLabel('Event').selectOption('duo');
  assert.equal(await form.getByLabel('Partner code').isVisible(), true);
  assert.equal(await form.getByLabel('Partner code').getAttribute('maxlength'), '12');
  await form.getByLabel('Event').selectOption('hi');
  assert.equal(await form.getByLabel('Partner code').isVisible(), false);
  texts.push(await readable(page, '.sheet'));
  for (const s of texts) {
    assert.doesNotMatch(s, /rank/i);
    assert.doesNotMatch(s, /\bAI\b/);
  }
  assert.deepEqual(requests.filter((u) => new URL(u).origin !== HOST && !u.startsWith('about:')), []);
  assert.deepEqual(errors, []);
});

test('practice: Undo after leaving, Reset Undo on the same run only, Adjust drops late marks, no label in the address', { timeout: 120000 }, async (t) => {
  const { page, errors, urls } = await fixture(t, { seed: true, clock: true });
  // Delete a run from the runs page, leave for the room, then Undo: the room stays drawn and the run is back.
  await open(page, '#/practice/runs', 390);
  const before = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).runs.length, PRACTICE_KEY);
  await screen(page).locator('button[data-run]').first().click();
  const sheet = page.locator('.sheet');
  await sheet.waitFor();
  // Next and Previous walk the runs with no "N of M" anywhere.
  await sheet.getByRole('button', { name: 'Next' }).click();
  await sheet.getByRole('button', { name: 'Previous' }).click();
  await page.clock.runFor(200);
  assert.doesNotMatch(await sheet.innerText(), BARE_OF);
  assert.doesNotMatch(await page.locator('#sr-status').innerText(), BARE_OF);
  await sheet.getByRole('button', { name: 'Run options' }).click();
  await page.getByRole('menuitem', { name: 'Delete run' }).click();
  await page.evaluate(() => { location.hash = '#/practice/hi'; });
  await page.locator('#pr-timer').waitFor();
  await page.locator('#toasts').getByRole('button', { name: 'Undo: delete run' }).click();
  assert.equal(await page.locator('#pr-timer').count(), 1, 'the room is still on screen');
  assert.equal(await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).runs.length, PRACTICE_KEY), before);

  // Adjust down drops the marks past the new time.
  await btn(page, 'Start').click();
  await page.clock.runFor(30200);
  await btn(page, 'Mark section').click();
  await page.clock.runFor(30000);
  await btn(page, 'Mark section').click();
  await screen(page).getByRole('button', { name: 'Practice options' }).click();
  await page.getByRole('menuitem', { name: 'Adjust', exact: true }).click();
  const adjust = page.locator('.adjust-sheet');
  await adjust.getByRole('textbox').fill('0:45');
  await adjust.getByRole('button', { name: 'Set', exact: true }).click();
  assert.deepEqual(await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).marks.map((m) => m.atMs), DRAFT_KEY), [30000]);
  // Reset time while running, then Undo: the clock runs again with its time and marks.
  await adjust.getByRole('button', { name: 'Reset time' }).click();
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#pr-word').innerText(), 'Ready');
  await page.locator('#toasts').getByRole('button', { name: 'Undo: reset time' }).click();
  await page.clock.runFor(1000);
  assert.equal(await page.locator('#pr-word').innerText(), 'Running');
  assert.equal((await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).marks.length, DRAFT_KEY)), 1);
  // Reset again, go to another event, then Undo: nothing lands on the other event's run.
  await screen(page).getByRole('button', { name: 'Practice options' }).click();
  await page.getByRole('menuitem', { name: 'Adjust', exact: true }).click();
  await page.locator('.adjust-sheet').getByRole('button', { name: 'Reset time' }).click();
  await page.keyboard.press('Escape');
  await page.evaluate(() => { location.hash = '#/practice/oo'; });
  await page.locator('#pr-timer').waitFor();
  await page.locator('#toasts').getByRole('button', { name: 'Undo: reset time' }).click();
  assert.equal(await page.locator('#pr-digits').innerText(), '0:00');
  assert.equal(await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).event, DRAFT_KEY), 'oo');

  // "Practice this" and a new piece: the address holds event codes and ids, never a label.
  await open(page, '#/practice/pieces');
  await screen(page).getByRole('link', { name: /A Quiet Room/ }).click();
  await page.locator('#pr-versions').waitFor();
  await btn(page, 'Practice this').click();
  await page.locator('#pr-timer').waitFor();
  assert.match(await screen(page).innerText(), /A Quiet Room/);
  await open(page, '#/practice/pieces');
  await btn(page, 'New piece').click();
  const form = page.getByRole('dialog', { name: 'New piece' });
  await form.getByLabel('Label', { exact: true }).fill('Small Hours');
  await form.getByRole('button', { name: 'Save piece' }).click();
  await page.locator('#pr-versions').waitFor();
  // A label typed after #/practice/ falls back to home, and the address is cleaned.
  await page.evaluate(() => { location.hash = '#/practice/small-hours'; });
  await page.locator('#pr-start').waitFor();
  assert.equal(new URL(page.url()).hash, '#/practice');
  const seen = urls.filter((u) => !u.includes('small-hours'));
  for (const u of seen) for (const l of LABELS.concat(['Small Hours'])) assert.ok(!decodeURIComponent(u).toLowerCase().includes(l.toLowerCase()), 'a label in ' + u);
  assert.deepEqual(errors, []);
});
