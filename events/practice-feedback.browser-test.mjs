import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { serve } from './tools/serve.mjs';
const require = createRequire(import.meta.url);
const ROOT = new URL('../', import.meta.url).pathname;
const hash = '#/practice-feedback?team=program_1234&student=student_1234';

async function harness(browser, opts = {}) {
  const context = await browser.newContext({ viewport: { width: opts.width || 1440, height: 1000 }, serviceWorkers: 'block' });
  const sent = []; let fail = Boolean(opts.fail);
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
    else if (path === '/api/v1/me/profile') data = { programs: [{ id: 'program_1234', name: 'Pilot school', role: 'coach' }] };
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
      await page.getByRole('link', { name: 'Review practice feedback' }).click();
      await page.getByLabel('What worked', { exact: true }).fill('The main point came first.');
      await page.getByLabel('One thing to improve', { exact: true }).fill('Pause before the example.');
      await page.getByLabel('Next practice task', { exact: true }).fill('Repeat the opening with a pause.');
      await page.getByRole('button', { name: 'Review before sending' }).click();
      assert.match(await page.locator('#practice-retention').textContent(), /Earlier school, removal, or deletion rules may apply/);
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
      assert.match(await page.locator(opts.refused ? '#screen [role=alert]' : '#practice-status').textContent(), opts.refused ? /Only an authorized coach/ : opts.noSeason ? /current season/ : opts.noRetention ? /retention schedule could not be loaded/ : /practice ballots are off/);
      if (!opts.refused) assert.equal(await page.getByRole('button', { name: 'Review before sending' }).isDisabled(), true);
      assert.equal(sent.length, 0); await context.close();
    }
  } finally { await browser.close(); await server.close(); }
});
