import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { serve } from './tools/serve.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');
const root = new URL('../', import.meta.url).pathname;
const hash = '#/practice-feedback?team=program_1234&student=student_1234';

// Why: in the real page, a coach who signs in as someone else mid-practice must not send or keep the earlier account's feedback, and every team request must name the account it was made for.
test('account header on every team request; a changed account clears the practice draft without a retry', { timeout: 60000 }, async () => {
  const server = await serve(root), browser = await chromium.launch();
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const requests = [], errors = [];
  let signedIn = 'coach_1234';
  // Test seam: the school-account switch served as on, so this screen runs in the real page.
  await context.route('**/events/js/account-flags.js', (route) => route.fulfill({ contentType: 'text/javascript', body: 'export const SCHOOL_ACCOUNT_ON = true;\n' }));
  await context.route('**/api/v1/**', async (route) => {
    const req = route.request(), path = new URL(req.url()).pathname, header = req.headers()['x-tabula-account'] ?? null;
    requests.push({ path, method: req.method(), header });
    if (path === '/api/v1/me') return route.fulfill({ json: { id: signedIn } });
    if (header !== signedIn) return route.fulfill({ status: 409, json: { error: 'account_changed' } });
    if (path === '/api/v1/me/profile') return route.fulfill({ json: { programs: [{ id: 'program_1234', name: 'Synthetic school', role: 'coach' }] } });
    if (path.endsWith('/practice-feedback/students')) return route.fulfill({ json: { students: [{ id: 'student_1234', name: 'Synthetic student', practiceBallots: true }], season: { id: 'season_1234' }, retention: { policyVersion: 1, accessEndsAt: Date.UTC(2027, 5, 15), purgeBy: Date.UTC(2027, 6, 15), previewToken: 'synthetic-preview' } } });
    return route.fulfill({ json: { id: 'feedback_1234', taskId: 'followup_1234', studentId: 'student_1234' } });
  });
  const page = await context.newPage(); page.on('pageerror', (e) => errors.push(e.message));
  try {
    await page.goto(server.url + '/events/' + hash);
    await page.getByLabel('What worked', { exact: true }).fill('Synthetic opening.');
    await page.getByLabel('One thing to improve', { exact: true }).fill('Pause first.');
    await page.getByLabel('Next practice task', { exact: true }).fill('Repeat it.');
    await page.getByRole('button', { name: 'Review before sending', exact: true }).click();
    await page.locator('#practice-preview').waitFor({ state: 'visible' });
    // CHANGED 2026-12-06 because saved drafts moved to a neutral key prefix. Old line: const keys = () => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('tabulaEvents.programPractice.v1.')));
    const keys = () => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('tabulaEvents.practiceFeedback.v1.')));
    assert.ok((await keys()).length >= 2, 'the draft and its pointer are on the device');
    signedIn = 'coach_5678';
    await page.getByRole('button', { name: 'Send to your team', exact: true }).click();
    await page.getByText('You signed in with a different account. Start again.', { exact: true }).waitFor();
    assert.deepEqual(await keys(), []);
    // CHANGED: the page's own question about AI (/me/capabilities) is no team request. Old: requests.filter((r) => r.path !== '/api/v1/me')
    // CHANGED: nor is its question about assigned rounds (/meets).
    const OWN = ['/api/v1/me', '/api/v1/me/capabilities', '/api/v1/meets'], team = requests.filter((r) => !OWN.includes(r.path));
    assert.ok(team.length >= 4);
    for (const r of team) assert.equal(r.header, 'coach_1234', r.path);
    assert.equal(requests.filter((r) => r.path === '/api/v1/me').every((r) => r.header === null), true);
    assert.equal(requests.filter((r) => r.method === 'POST').length, 1, 'no retry with the old id');
    await page.getByRole('button', { name: 'Try again', exact: true }).click();
    await page.getByLabel('What worked', { exact: true }).waitFor();
    assert.equal(await page.getByLabel('What worked', { exact: true }).inputValue(), '', 'the new account starts with an empty draft');
    assert.equal(requests.filter((r) => !OWN.includes(r.path)).slice(team.length).every((r) => r.header === 'coach_5678'), true);
    assert.deepEqual(errors, []);
  } finally { await context.close(); await browser.close(); await server.close(); }
});
