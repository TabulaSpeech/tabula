// WHY: a first start must show no AI until the person turns on "AI tools" in Settings, and then only the tools they tick.
// Runs the real built app in a browser with no provider or server calls.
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
before(async () => { temp = mkdtempSync(join(tmpdir(), 'ai-tools-test-')); server = await serve(build(join(temp, 'app'))); browser = await chromium.launch(); });
after(async () => { await browser?.close(); await server?.close(); if (temp) rmSync(temp, { recursive: true, force: true }); });

// settings: what this device saved before (null: a first start).
async function withPage(settings, fn) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
  await context.route('**/api/**', (r) => r.fulfill({ status: 401, json: {} }));
  if (settings) await context.addInitScript((s) => { if (!localStorage.getItem('policyJudge.settings.v1')) localStorage.setItem('policyJudge.settings.v1', s); }, JSON.stringify(settings));
  const page = await context.newPage(), errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(10000);
  try {
    await page.goto(server.url);
    await page.evaluate(() => acctBoot);
    await fn(page);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}
// Every gated node the CSS leaves on screen (data-ai, data-ai-setup, data-ai-tool), by id or tag.
const visibleAi = (page) => page.evaluate(() => [...document.querySelectorAll('[data-ai], [data-ai-setup], [data-ai-tool]')]
  .filter((n) => getComputedStyle(n).display !== 'none' && n.getClientRects().length > 0).map((n) => n.id || n.tagName));
const SEEN = { setupDone: true, tourOffered: true, d2NoteShown: true };

test('a first start shows no AI control, and the welcome has no "Set it up" link', { timeout: 60000 }, async () => {
  await withPage(null, async (page) => {
    const dialog = page.locator('#ask');
    await page.getByRole('button', { name: 'Start judging', exact: true }).waitFor();
    assert.equal(await dialog.getByText('Set it up', { exact: true }).count(), 0);
    await page.getByRole('button', { name: 'Start judging', exact: true }).click();
    await page.locator('#tour-offer-no').click();
    assert.deepEqual(await visibleAi(page), [], 'Flow');
    assert.equal(await page.locator('#rec-on').isVisible(), false);
    for (const tab of ['eval', 'analysis', 'ballot', 'ai']) {
      await page.evaluate((t) => showTab(t), tab);
      assert.deepEqual(await visibleAi(page), [], tab);
    }
    assert.equal(await page.locator('#ai-tools-on').isChecked(), false);
    assert.equal(await page.locator('#ai-tools-on').isVisible(), true, 'the switch shows in Settings');
    assert.equal(await page.locator('#ai-tool-ticks').isVisible(), false);
    assert.equal(await page.evaluate(() => R.tab), 'ai');
  });
});

test('Transcribe is unticked after the one-time reset', { timeout: 60000 }, async () => {
  await withPage({ ...SEEN, aiTools: true, recOn: true, recConsentAt: 1 }, async (page) => {
    await page.locator('#rec-on').waitFor();
    assert.equal(await page.locator('#rec-on').isVisible(), true);
    assert.equal(await page.locator('#rec-on').isChecked(), false);
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('policyJudge.settings.v1')));
    assert.equal(saved.recOn, false);
    assert.equal(saved.recReset, true);
    assert.equal(saved.recConsentAt, null);
  });
  // After the reset, the person's own tick stays.
  await withPage({ ...SEEN, aiTools: true, recOn: true, recReset: true, recConsentAt: 1 }, async (page) => {
    await page.locator('#rec-on').waitFor();
    assert.equal(await page.locator('#rec-on').isChecked(), true);
  });
});

test('turning the switch on shows the controls, and each tick shows only its own tool and preferences', { timeout: 60000 }, async () => {
  await withPage(SEEN, async (page) => {
    await page.evaluate(() => showTab('ai'));
    await page.locator('#ai-tools-on').check();
    assert.equal(await page.locator('#ai-tool-ticks').isVisible(), true);
    for (const id of ['conn-card', 'audio-card', 'writing-settings']) assert.equal(await page.locator('#' + id).isVisible(), true, id);
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('policyJudge.settings.v1')));
    assert.equal(saved.aiTools, true);
    const scopes = () => page.locator('#pref-device-scope option').evaluateAll((o) => o.map((x) => x.value));
    assert.deepEqual(await scopes(), ['defaults', 'aiFlow', 'ballotDraft'], 'no tick: no Live Eval or Analysis preferences');
    await page.evaluate(() => showTab('flow'));
    assert.equal(await page.locator('#rec-on').isVisible(), true, 'Transcribe shows');
    assert.equal(await page.locator('#rec-on').isChecked(), false, 'and starts unticked');
    assert.equal(await page.locator('#insights').isVisible(), false, 'Insights waits for its tick');

    const where = { liveEval: ['#tab-eval'], lens: ['#lens-card'], impact: ['#impact-card'], map: ['#map-go'] };
    for (const tool of Object.keys(where)) {
      await page.evaluate(() => showTab('ai'));
      for (const box of await page.locator('[data-ai-tick]').all()) await box.setChecked((await box.getAttribute('data-ai-tick')) === tool);
      assert.deepEqual(await scopes(), tool === 'liveEval' ? ['defaults', 'aiFlow', 'liveEval', 'ballotDraft'] : ['defaults', 'aiFlow', 'analysis', 'ballotDraft'], tool);
      await page.evaluate((t) => showTab(t === 'liveEval' ? 'eval' : 'analysis'), tool);
      for (const [other, sels] of Object.entries(where)) for (const sel of sels) {
        if (other === 'liveEval' && tool !== 'liveEval') continue; // another tab: checked below by the tab it opens
        assert.equal(await page.locator(sel).isVisible(), other === tool, sel + ' with only ' + tool + ' ticked');
      }
      assert.equal(await page.evaluate(() => R.tab), tool === 'liveEval' ? 'eval' : 'analysis', 'Live Eval opens only when ticked');
    }
    // Unticking Live Eval while its tab is open moves to the ballot.
    await page.evaluate(() => showTab('ai'));
    for (const box of await page.locator('[data-ai-tick]').all()) await box.setChecked(false);
    await page.evaluate(() => showTab('eval'));
    assert.equal(await page.evaluate(() => R.tab), 'ballot');
    assert.equal(await page.locator('#subnav [data-tab="eval"]').isVisible(), false);

    // Turning the switch off hides everything again at once.
    await page.evaluate(() => showTab('ai'));
    await page.locator('#ai-tools-on').uncheck();
    await page.evaluate(() => showTab('flow'));
    assert.deepEqual(await visibleAi(page), []);
  });
});

test('ticking Transcribe shows the notice: the browser may send the audio to its maker, with two equal choices', { timeout: 60000 }, async () => {
  await withPage({ ...SEEN, aiTools: true }, async (page) => {
    await page.locator('#rec-on').check();
    const dialog = page.locator('#ask');
    await dialog.getByText('your browser may send the audio to the company that makes the browser', { exact: false }).waitFor();
    const no = dialog.getByRole('button', { name: "Don't record", exact: true }), yes = dialog.getByRole('button', { name: 'Record', exact: true });
    assert.equal(await no.getAttribute('class'), await yes.getAttribute('class'), 'both choices look the same');
    assert.equal(await page.evaluate(() => document.activeElement.textContent), "Don't record", '"Don\'t record" has the first focus');
    await no.click();
    assert.equal(await page.locator('#rec-on').isChecked(), false);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('policyJudge.settings.v1')).recOn), false);
  });
});

test('turning the switch off during a recording stops the microphone', { timeout: 60000 }, async () => {
  await withPage({ ...SEEN, aiTools: true, recOn: true, recReset: true, recConsentAt: 1 }, async (page) => {
    await page.locator('#rec-on').waitFor();
    // Stand in for a running recording; userStopRec is the real stop path.
    await page.evaluate(() => { window.__stops = 0; const real = userStopRec; userStopRec = () => { window.__stops++; real(); }; recWanted = true; });
    await page.evaluate(() => showTab('ai'));
    await page.locator('#ai-tools-on').uncheck();
    assert.equal(await page.evaluate(() => window.__stops), 1);
    assert.equal(await page.evaluate(() => recWanted), false);
  });
});

test('with the switch off, the hand-drawn Round Map works and no Run button shows', { timeout: 60000 }, async () => {
  await withPage(SEEN, async (page) => {
    await page.evaluate(() => {
      // A saved map with one card the AI drew: it stays hidden while the Round Map tick is off.
      R.analysis.map = { data: { nodes: [{ id: 'a1', speech: '1AC', label: 'Drawn by AI', status: 'open' }], edges: [] }, at: Date.now(), through: [] };
      showTab('analysis');
    });
    assert.equal(await page.locator('#map-card').isVisible(), true);
    assert.equal(await page.locator('#glance-card').isVisible(), true);
    assert.equal(await page.locator('#map-go').isVisible(), false, 'no Run button');
    assert.equal(await page.locator('#map-status').isVisible(), false, 'no AI status line');
    assert.equal(await page.locator('#map-out').getByText('Drawn by AI').count(), 0, 'no AI-drawn card');
    await page.locator('#map-add').click();
    await page.locator('#ne-label').fill('My own card');
    await page.locator('#ne-status').selectOption('dropped');
    await page.locator('#ne-save').click();
    await page.locator('#map-out').getByText('My own card').waitFor();
    assert.equal(await page.locator('#glance-moments').getByText('My own card', { exact: false }).count(), 1, 'Round at a glance reads the hand map');
    assert.equal(await page.locator('#map-out').getByText('Drawn by AI').count(), 0);
  });
});

test('a device that used AI before sees the AI tools note once; a new device never does', { timeout: 60000 }, async () => {
  const WORDS = 'AI tools are now off until you turn them on. Settings > AI tools.';
  // A device that ticked Transcribe before the switch existed (no note decided yet).
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
  await context.route('**/api/**', (r) => r.fulfill({ status: 401, json: {} }));
  await context.addInitScript(() => { if (!localStorage.getItem('policyJudge.settings.v1')) localStorage.setItem('policyJudge.settings.v1', JSON.stringify({ setupDone: true, tourOffered: true, d2NoteShown: true, recOn: true })); });
  try {
    const page = await context.newPage();
    await page.goto(server.url);
    const dialog = page.locator('#ask');
    await dialog.getByText(WORDS, { exact: true }).waitFor();
    await dialog.getByRole('button', { name: 'OK', exact: true }).click();
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('policyJudge.settings.v1')).aiToolsNote), 'shown');
    await page.reload();
    await page.evaluate(() => acctBoot);
    await page.waitForTimeout(500);
    assert.equal(await page.getByText(WORDS, { exact: true }).count(), 0, 'never again');
  } finally { await context.close(); }
  // A new device (and one with nothing of AI saved): no note.
  for (const settings of [null, SEEN]) {
    await withPage(settings, async (page) => {
      await page.waitForTimeout(500);
      assert.equal(await page.getByText(WORDS, { exact: true }).count(), 0);
      assert.equal(await page.evaluate(() => S.aiToolsNote), 'none');
    });
  }
});

test('with the switch off, the ballot key moments show only the judge\'s own cards', { timeout: 60000 }, async () => {
  await withPage(SEEN, async (page) => {
    const km = await page.evaluate(() => {
      R.analysis.map = { data: { nodes: [
        { id: 'a1', speech: '1AC', label: 'Drawn by AI', status: 'dropped' },
        { id: 'u1', speech: '1AC', label: 'My own card', status: 'dropped', user: true },
      ], edges: [] }, at: Date.now(), through: [] };
      showTab('ballot');
      const model = currentPrintModel({ aiNotes: true });
      return JSON.stringify(model);
    });
    assert.match(km, /My own card/);
    assert.doesNotMatch(km, /Drawn by AI/);
  });
});

test('with the switch off, the ballot printout has no saved Paradigm Lens, Impact Calculus or Live Eval answer', { timeout: 60000 }, async () => {
  const saved = () => {
    const key = L.lensKey(R.ai.paradigm || 'policymaker', myParadigm()) + (lvl() === 'expert' ? '' : '|' + lvl());
    R.analysis.lens[key] = { data: { rfd: 'SAVED LENS ANSWER' }, at: Date.now() };
    LV().impacts = { data: { weighing_done: 'SAVED IMPACT ANSWER', comparison: 'SAVED IMPACT COMPARISON' }, at: Date.now() };
    LV().liveEval = { data: { leaning: 'SAVED LIVE EVAL', summary: 'SAVED LIVE EVAL', issues: [], needs: {}, feedback: [] }, at: Date.now() };
    showTab('ballot');
    return JSON.stringify(currentPrintModel({ aiNotes: true }));
  };
  await withPage(SEEN, async (page) => {
    const model = await page.evaluate(saved);
    assert.doesNotMatch(model, /SAVED LENS ANSWER|SAVED IMPACT|SAVED LIVE EVAL/);
  });
  // The same saved answers print while the switch and their ticks are on.
  await withPage({ ...SEEN, aiTools: true, aiTicks: { liveEval: true, lens: true, impact: true, map: true } }, async (page) => {
    const model = await page.evaluate(saved);
    assert.match(model, /SAVED LENS ANSWER/);
    assert.match(model, /SAVED IMPACT ANSWER/);
    assert.match(model, /SAVED LIVE EVAL/);
  });
});
