import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';
import { loadEventData } from './js/data.js';
import { createRoom } from './js/room.js';
import { serve } from './tools/serve.mjs';
const require = createRequire(import.meta.url);
const ROOT = new URL('../', import.meta.url).pathname;
const hash = '#/practice-feedback?team=program_1234&student=student_1234';

async function harness(browser, opts = {}) {
  const context = await browser.newContext({ viewport: { width: opts.width || 1440, height: 1000 }, serviceWorkers: 'block' });
  const sent = []; let fail = Boolean(opts.fail);
  // Test seam: the school-account switch served as on, so this screen runs in the real page.
  await context.route('**/events/js/account-flags.js', (route) => route.fulfill({ contentType: 'text/javascript', body: 'export const SCHOOL_ACCOUNT_ON = true;\n' }));
  await context.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/practice-feedback') && route.request().method() === 'POST') {
      sent.push(JSON.parse(route.request().postData()));
      if (opts.delay) await new Promise((resolve) => setTimeout(resolve, 500));
      if (fail) { fail = false; return route.abort('failed'); }
      return route.fulfill({ json: { id: 'feedback_1234', taskId: 'followup_1234', studentId: 'student_1234', replayed: sent.length > 1 } });
    }
    let data = {};
    if (path === '/api/v1/me') data = { id: 'coach_1234' };
    else if (path === '/api/v1/me/profile') data = { programs: [{ id: 'program_1234', name: 'Synthetic school', role: 'coach' }] };
    else if (path.endsWith('/practice-feedback/students')) {
      if (opts.refused) return route.fulfill({ status: 403, json: { error: 'not_allowed' } });
      data = { students: [{ id: 'student_1234', name: 'Maya Chen', practiceBallots: opts.opted !== false }], season: opts.noSeason ? null : { id: 'season_1234', ...(opts.noRetention ? {} : { cleanupAt: Date.UTC(2027, 6, 15) }) }, retention: opts.noSeason || opts.noRetention ? null : { policyVersion: 1, accessEndsAt: Date.UTC(2027, 5, 15), purgeBy: Date.UTC(2027, 6, 15), previewToken: 'synthetic-local-preview' } };
    }
    return route.fulfill({ json: data });
  });
  const page = await context.newPage();
  return { context, page, sent };
}
// Why: coaches need the same explicit, retry-safe send on phone and laptop; a preview must not send by itself.
test('coach opens real timer, previews, cancels, retries exact saved feedback and starts a new attempt', { timeout: 120000 }, async () => {
  const server = await serve(ROOT); const { chromium } = require('playwright'); const browser = await chromium.launch();
  try {
    for (const width of [390, 768, 1440]) {
      const { context, page, sent } = await harness(browser, { width, fail: true, delay: true });
      const errors = []; page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(server.url + '/events/' + hash);
      await page.getByRole('button', { name: 'Start practice timer' }).click();
      await page.locator('[data-key="startstop"]').first().click();
      await page.waitForTimeout(1100);
      await page.locator('[data-key="startstop"]').first().click();
      const oldTimerUrl = page.url();
      assert.equal(await page.getByRole('link', { name: 'Review practice feedback' }).getAttribute('href'), '#/practice-feedback');
      await page.getByRole('link', { name: 'Review practice feedback' }).click();
      await page.getByLabel('What worked', { exact: true }).fill('The main point came first.');
      // The old link's ids leave the address and its history entry once the screen holds the selection.
      assert.equal(page.url(), server.url + '/events/#/practice-feedback');
      await page.getByLabel('One thing to improve', { exact: true }).fill('Pause before the example.');
      await page.getByLabel('Next practice task', { exact: true }).fill('Repeat the opening with a pause.');
      await page.getByRole('button', { name: 'Review before sending' }).click();
      // CHANGED 2026-12-06 because both retention lines now give one plain date. Old line: assert.match(await page.locator('#practice-retention').textContent(), /Earlier school, removal, or deletion rules may apply/);
      assert.match(await page.locator('#practice-retention').textContent(), /^Tabula keeps this until .*2027\.$/);
      assert.equal(sent.length, 0);
      await page.getByRole('button', { name: 'Cancel', exact: true }).click();
      assert.equal(sent.length, 0);
      await page.getByRole('button', { name: 'Review before sending' }).click();
      await page.getByLabel('What worked', { exact: true }).fill('The opening was clear and direct.');
      assert.equal(await page.locator('#practice-preview').isVisible(), false, 'editing invalidates the old preview');
      await page.getByRole('button', { name: 'Review before sending' }).click();
      if (process.env.PRACTICE_SCREENSHOTS) { mkdirSync(process.env.PRACTICE_SCREENSHOTS, { recursive: true }); await page.screenshot({ path: process.env.PRACTICE_SCREENSHOTS + '/practice-preview-' + width + '.png', fullPage: true }); }
      await page.getByRole('button', { name: 'Send to your team', exact: true }).click();
      assert.equal(await page.locator('#practice-worked').isDisabled(), true, 'in-flight feedback cannot change');
      await page.getByText('Delivery was not confirmed.', { exact: false }).waitFor();
      await page.reload();
      await page.getByRole('button', { name: 'Review and retry' }).click();
      assert.equal(await page.locator('#practice-worked').isDisabled(), true);
      await page.getByRole('button', { name: 'Send to your team', exact: true }).click();
      await page.getByText('Sent. This student and the team’s coaches can see the feedback and the next task.', { exact: true }).waitFor();
      assert.deepEqual(sent[0], sent[1]);
      assert.equal(sent[0].worked, 'The opening was clear and direct.');
      assert.equal(Object.keys(sent[0]).includes('notes'), false);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      if (process.env.PRACTICE_SCREENSHOTS) await page.screenshot({ path: process.env.PRACTICE_SCREENSHOTS + '/practice-sent-' + width + '.png', fullPage: true });
      await page.getByRole('button', { name: 'New practice', exact: true }).click();
      assert.equal(await page.getByLabel('What worked', { exact: true }).inputValue(), '');
      assert.equal(page.url(), server.url + '/events/#/practice-feedback');
      await page.goto(oldTimerUrl);
      await page.getByRole('link', { name: 'Review practice feedback' }).click();
      await page.getByText('Sent. This student and the team’s coaches can see the feedback and the next task.', { exact: true }).waitFor();
      assert.equal(await page.locator('#practice-worked').inputValue(), 'The opening was clear and direct.');
      assert.deepEqual(errors, []);
      await context.close();
    }
  } finally { await browser.close(); await server.close(); }
});
// Why: missing consent, a closed season or the wrong role must never offer a successful send.
test('permission and consent errors remain explicit and cannot send', { timeout: 120000 }, async () => {
  const server = await serve(ROOT); const { chromium } = require('playwright'); const browser = await chromium.launch();
  try {
    for (const opts of [{ opted: false }, { noSeason: true }, { refused: true }, { noRetention: true }]) {
      const { context, page, sent } = await harness(browser, opts);
      await page.goto(server.url + '/events/' + hash);
      await page.locator(opts.refused ? '#screen [role=alert]' : '#practice-status').waitFor();
      // CHANGED 2026-12-06 because the no-season and no-retention texts now use plain team words. Old line: assert.match(await page.locator(opts.refused ? '#screen [role=alert]' : '#practice-status').textContent(), opts.refused ? /Only an authorized coach/ : opts.noSeason ? /current season/ : opts.noRetention ? /retention schedule could not be loaded/ : /practice ballots are off/);
      assert.match(await page.locator(opts.refused ? '#screen [role=alert]' : '#practice-status').textContent(), opts.refused ? /Only an authorized coach/ : opts.noSeason ? /Your team has no season yet\./ : opts.noRetention ? /We could not check how long Tabula keeps this\./ : /practice ballots are off/);
      if (!opts.refused) assert.equal(await page.getByRole('button', { name: 'Review before sending' }).isDisabled(), true);
      assert.equal(sent.length, 0); await context.close();
    }
  } finally { await browser.close(); await server.close(); }
});

// Why: while school accounts are off, an old practice link must not reach the team service or keep a student id in the address, and a saved practice room must not offer the feedback link.
test('with the switch off the practice screen, its link and its team calls are gone', { timeout: 60000 }, async () => {
  const server = await serve(ROOT); const { chromium } = require('playwright'); const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    const calls = []; await context.route('**/api/v1/**', (route) => { calls.push(route.request().url()); return route.fulfill({ status: 500, json: {} }); });
    const page = await context.newPage(); const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(server.url + '/events/' + hash);
    await page.locator('#screen-title').waitFor();
    assert.equal(await page.locator('#screen-title').textContent(), 'My day');
    assert.equal(page.url(), server.url + '/events/#/');
    assert.equal(await page.locator('#practice-form').count(), 0);
    // Nothing from the old link is kept on the device.
    const kept = await page.evaluate(() => [localStorage, sessionStorage].flatMap((store) => Object.keys(store).map((k) => k + '=' + store.getItem(k))));
    assert.equal(kept.some((entry) => /program_1234|student_1234|practiceSelection/.test(entry)), false, JSON.stringify(kept));
    // A practice room saved while the switch was on keeps its timer but shows no feedback link.
    const data = await loadEventData(async (path) => JSON.parse(readFileSync(new URL(path, import.meta.url))));
    const room = createRoom({ event: data.events.get('oo'), profile: data.profiles.get('nsda-district'), entries: [{ code: 'OO1' }], round: 'Practice', now: Date.now() });
    room.purpose = 'practice'; room.practiceFeedback = { program: 'program_1234', student: 'student_1234', task: null, attempt: null };
    await page.evaluate((room) => localStorage.setItem('tabulaEvents.rooms.v1', JSON.stringify([room])), room);
    await page.goto(server.url + '/events/#/round/' + room.id + '/judge');
    await page.locator('#notes').waitFor();
    assert.equal(await page.getByRole('link', { name: 'Review practice feedback' }).count(), 0);
    // CHANGED: each load asks one question, does the server allow AI. No call goes to a team. Old: assert.deepEqual(calls, []);
    const caps = server.url + '/api/v1/me/capabilities?v=2&product=events';
    // CHANGED: and one about assigned rounds (/meets), the same way: no answer (500 here), so the second load may ask again.
    const meets = server.url + '/api/v1/meets', n = (x) => calls.filter((url) => url === x).length;
    assert.deepEqual(calls.filter((url) => url !== caps && url !== meets), []); assert.ok(n(caps) <= 2 && n(meets) <= 2, 'one question of each kind for each of the two loads'); assert.deepEqual(errors, []);
    await context.close();
  } finally { await browser.close(); await server.close(); }
});

// Why: with school accounts on, a reload or a copied address must never show a student's id, so the ids leave the address before the first draw, the sign-in link or any request.
test('with the switch on an old link loses its ids before the first render or request', { timeout: 60000 }, async () => {
  const server = await serve(ROOT); const { chromium } = require('playwright'); const browser = await chromium.launch();
  try {
    const { context, page } = await harness(browser);
    await page.addInitScript(() => {
      window.__seen = [];
      const note = (what) => window.__seen.push(what + ' ' + location.href);
      const fetch = window.fetch; window.fetch = (...args) => { note('fetch'); return fetch(...args); };
      new MutationObserver((list, observer) => { const screen = document.getElementById('screen'); if (screen && screen.childNodes.length) { note('render'); observer.disconnect(); } }).observe(document, { childList: true, subtree: true });
    });
    await page.goto(server.url + '/events/' + hash);
    await page.getByLabel('What worked', { exact: true }).waitFor();
    const seen = await page.evaluate(() => window.__seen);
    assert.ok(seen.some((s) => s.startsWith('render')) && seen.some((s) => s.startsWith('fetch')), JSON.stringify(seen));
    for (const entry of seen) assert.equal(/program_1234|student_1234|\?team=/.test(entry), false, entry);
    assert.equal(page.url(), server.url + '/events/#/practice-feedback');
    assert.equal(/program_1234|student_1234/.test(await page.locator('[data-events-signin]').getAttribute('href')), false);
    await page.reload(); await page.getByLabel('What worked', { exact: true }).waitFor();
    assert.equal(page.url(), server.url + '/events/#/practice-feedback');
    await context.close();
  } finally { await browser.close(); await server.close(); }
});
