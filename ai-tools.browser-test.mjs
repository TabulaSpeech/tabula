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
import { debateRecord } from './test-caps.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');
let temp, server, browser;
before(async () => { temp = mkdtempSync(join(tmpdir(), 'ai-tools-test-')); server = await serve(build(join(temp, 'app'))); browser = await chromium.launch(); });
after(async () => { await browser?.close(); await server?.close(); if (temp) rmSync(temp, { recursive: true, force: true }); });

// settings: what this device saved before (null: a first start).
// width: 375 is a phone. api: answers for '/api/v1/...' paths, else 401.
// CHANGED: AI is off unless the server allows it, so every test here starts signed in with a record that allows it (was: signed out).
// These tests are about the judge's own switch; ai-off.browser-test.mjs has the server's "off".
const signedInApi = () => ({ '/api/v1/me/capabilities': debateRecord(), '/api/v1/me/profile': { displayName: 'Test Judge', paradigm: '', programs: [] } });
async function withPage(settings, fn, { width = 1280, api = {} } = {}) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, serviceWorkers: 'block' });
  await context.route('**/api/**', (r) => { const got = { ...signedInApi(), ...api }[new URL(r.request().url()).pathname]; return r.fulfill(got ? { status: 200, json: got } : { status: 401, json: {} }); });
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
// CHANGED: d2NoteShown now counts as "used AI before", so the one-time AI tools note is seen here too (was: no aiToolsNote).
const SEEN = { setupDone: true, tourOffered: true, d2NoteShown: true, aiToolsNote: 'shown' };

// WHY: a judge who never asked for AI must not meet it on their first round.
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
      // CHANGED: the card with the switch is gated too now (it hides unless the server allows AI), so it counts here. Old value: [] on every tab.
      assert.deepEqual(await visibleAi(page), tab === 'ai' ? ['ai-tools-card'] : [], tab);
    }
    assert.equal(await page.locator('#ai-tools-on').isChecked(), false);
    assert.equal(await page.locator('#ai-tools-on').isVisible(), true, 'the switch shows in Settings');
    assert.equal(await page.locator('#ai-tool-ticks').isVisible(), false);
    assert.equal(await page.evaluate(() => R.tab), 'ai');
  });
});

// WHY: a judge must not start recording debaters because of an old default.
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

// WHY: a judge must get the tools they ticked, and no others.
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

// WHY: a judge must know where the audio goes before the first recording.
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

// WHY: the microphone must not stay on after a judge says no AI.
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

// WHY: a judge's own map must work with no AI.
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

// WHY: a judge whose AI tools hide needs one word why, once; a new judge does not.
test('a device that used AI before sees the AI tools note once; a new device never does', { timeout: 60000 }, async () => {
  // CHANGED: the note says that each tool needs a tick and that Transcribe is unticked. Old value: 'AI tools are now off until you turn them on. Settings > AI tools.'
  const WORDS = 'AI tools are now off. To use them, turn on AI tools in Settings, then tick each tool you want. Transcribe is unticked too.';
  // A device that ticked Transcribe before the switch existed (no note decided yet).
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
  await context.route('**/api/**', (r) => { const got = signedInApi()[new URL(r.request().url()).pathname]; return r.fulfill(got ? { json: got } : { status: 401, json: {} }); });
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
  // CHANGED: SEEN has d2NoteShown, which only a device with AI ready ever saves (was: [null, SEEN]).
  for (const settings of [null, { setupDone: true, tourOffered: true }]) {
    await withPage(settings, async (page) => {
      await page.waitForTimeout(500);
      assert.equal(await page.getByText(WORDS, { exact: true }).count(), 0);
      assert.equal(await page.evaluate(() => S.aiToolsNote), 'none');
    });
  }
});

// WHY: AI's view of the round must not reach a ballot the judge wants free of AI.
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

// WHY: old AI text must not print on a ballot the judge wants free of AI.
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

// ---------- turning the switch off while AI works ----------
const ALL_ON = { ...SEEN, recReset: true, aiTools: true, aiTicks: { liveEval: true, lens: true, impact: true, map: true } };
// A key, and a provider that answers only when the test calls provider.answer(body). provider.asked: requests so far.
async function heldProvider(page) {
  const waiting = [];
  const provider = { asked: 0, answer: async (json) => { for (const r of waiting.splice(0)) await r.fulfill({ json, headers: { 'access-control-allow-origin': '*' } }).catch(() => {}); } };
  await page.route('https://api.openai.com/**', (r) => {
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    provider.asked++; waiting.push(r);
  });
  await page.evaluate(() => {
    keys.openai = 'sk-test'; S.aiEngine = 'openai'; S.modelChoice.openai = { ai: 'gpt-test', deep: 'gpt-test', transcribe: 'gpt-test' };
    R.transcripts['1AC'] = 'The plan solves the harms.'; R.started = true; save(); renderConnections();
  });
  provider.wait = async (n = 1) => { for (let i = 0; i < 100 && provider.asked < n; i++) await page.waitForTimeout(50); assert.equal(provider.asked, n, 'the AI call started'); };
  return provider;
}
const says = (o) => ({ output_text: JSON.stringify(o) });
const DRAFT = { winner: 'neg', confidence: 'high', points: { '1A': 28, '2A': 28, '1N': 29, '2N': 29 }, ranks: { '1A': 4, '2A': 3, '1N': 2, '2N': 1 }, rfd: 'WRITTEN BY AI', aff_comments: 'AI', neg_comments: 'AI', points_reasoning: 'AI' };
const switchOff = async (page) => { await page.evaluate(() => showTab('ai')); await page.locator('#ai-tools-on').uncheck(); };

// WHY: a judge who turned AI off would find a winner and a reason on the ballot that they did not write.
test('a refill that runs when AI tools go off never writes the ballot', { timeout: 60000 }, async () => {
  for (const width of [375, 1280]) for (const off of [true, false]) await withPage({ ...ALL_ON, autoBallot: true }, async (page) => {
    const provider = await heldProvider(page);
    await page.evaluate(() => { window.__done = false; runAutoRefill().then(() => { window.__done = true; }); });
    await provider.wait();
    if (off) await switchOff(page);
    await provider.answer(says(DRAFT));
    await page.waitForFunction(() => window.__done);
    const b = await page.evaluate(() => ({ winner: R.ballot.winner, rfd: R.ballot.rfd, review: Boolean(R.ballotReview), draft: Boolean(LV().ballotDraft) }));
    if (off) assert.deepEqual(b, { winner: '', rfd: '', review: false, draft: false }, 'at ' + width);
    else assert.deepEqual([b.winner, b.rfd], ['neg', 'WRITTEN BY AI'], 'with the switch on, the same answer fills the ballot');
  }, { width });
});

// WHY: any AI answer that lands after "off" is AI in a round where the judge said no AI.
test('no other running AI call writes its answer after AI tools go off', { timeout: 90000 }, async () => {
  const jobs = {
    draft: [() => runDraft({ picks: draftGroupsNow().map((g) => g.id) }), DRAFT, () => LV().ballotDraft || R.ballotReview],
    liveEval: [() => runEval(), { summary: 'AI', issues: [], feedback: [] }, () => LV().liveEval],
    lens: [() => runTool('lens', L.LENS_TASK, L.LENS_SCHEMA, { paradigm: 'x' }, (v) => { R.analysis.lens.x = v; }), { winner: 'aff', rfd: 'AI' }, () => R.analysis.lens.x],
    impact: [() => runTool('impacts', L.IMPACT_TASK, L.IMPACT_SCHEMA, null, (v) => { LV().impacts = v; }), { net: 'aff', impacts: [] }, () => LV().impacts],
    flow: [() => { S.liveFlow = true; R.itemFlow = {}; return runFlow('1AC', false); }, { sheets: [{ sheet: 'Case', brief: 'AI', standard: 'AI', detailed: 'AI' }] }, () => (R.aiFlows || []).length],
    map: [() => runTool('map', L.MAP_TASK, L.promptsFor(FMT()).mapSchema, null, (v) => { R.analysis.map = v; }), { nodes: [], edges: [] }, () => R.analysis.map],
  };
  for (const [name, [run, answer, written]] of Object.entries(jobs)) {
    for (const off of [true, false]) await withPage(ALL_ON, async (page) => {
      const provider = await heldProvider(page);
      await page.evaluate((src) => { window.__done = false; Promise.resolve((0, eval)(src)()).then(() => { window.__done = true; }); }, String(run));
      await provider.wait();
      if (off) await switchOff(page);
      await provider.answer(says(answer));
      await page.waitForFunction(() => window.__done);
      assert.equal(await page.evaluate((src) => Boolean((0, eval)(src)()), String(written)), !off, name + (off ? ' wrote after off' : ' writes while on'));
    });
  }
});

// WHY: unticking one tool is the same "no" as the switch: its late answer must not be saved for the ballot printout.
test('unticking a tool while it runs drops its answer', { timeout: 60000 }, async () => {
  await withPage(ALL_ON, async (page) => {
    const provider = await heldProvider(page);
    await page.evaluate(() => { window.__done = false; runEval().then(() => { window.__done = true; }); showTab('ai'); });
    await provider.wait();
    await page.locator('[data-ai-tick="liveEval"]').uncheck();
    await provider.answer(says({ summary: 'AI', issues: [], feedback: [] }));
    await page.waitForFunction(() => window.__done);
    assert.equal(await page.evaluate(() => Boolean(LV().liveEval)), false);
  });
});

// WHY: recorded words would be lost without a word, or typed into the transcript after "off"; the judge must see and choose.
test('audio that waits when AI tools go off stays, says so, and can be deleted', { timeout: 60000 }, async () => {
  for (const width of [375, 1280]) await withPage(ALL_ON, async (page) => {
    const provider = await heldProvider(page);
    await page.evaluate(() => { activeEngine = 'openai'; queueClip(new Blob([new Uint8Array(4000)], { type: 'audio/wav' }), '1AC', true, false, 30); });
    await provider.wait();
    await switchOff(page);
    await provider.answer({ text: 'late words' });
    await page.waitForFunction(() => CQ.state().held);
    assert.equal(await page.evaluate(() => R.transcripts['1AC']), 'The plan solves the harms.', 'the late text is not written');
    assert.equal(await page.evaluate(() => CQ.state().backlog), 1, 'the audio is kept');
    // Under the switch in Settings at every width; on a wide screen in the round bar too (a phone has no round bar).
    const waits = page.locator(width === 375 ? '#audio-waits-set' : '#audio-waits');
    if (width !== 375) { assert.equal(await page.locator('#audio-waits-set').isVisible(), true); await page.evaluate(() => showTab('flow')); }
    assert.equal(await page.locator('#rec-on').isVisible(), false);
    await waits.getByText('30 s of audio waits. Turn on AI tools to get its text.', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no sideways scroll');
    if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/waits-' + width + '.png' });
    await waits.getByRole('button', { name: 'Discard waiting audio', exact: true }).click();
    await page.getByRole('button', { name: 'Delete audio', exact: true }).click();
    await waits.waitFor({ state: 'hidden' });
    assert.equal(await page.locator('#audio-waits-set').isVisible(), false);
    assert.equal(await page.evaluate(() => CQ.state().backlog), 0);
  }, { width });
});

// ---------- the hand map with AI cards hidden ----------
const AI_MAP = () => {
  R.analysis.map = { data: { nodes: [{ id: 'a1', speech: '1AC', label: 'Drawn by AI', status: 'open' }, { id: 'u1', speech: '1AC', label: 'My own card', status: 'open', user: true },
    { id: 'a2', speech: '1NC', label: 'AI answer', status: 'open' }], edges: [{ from: 'a2', to: 'u1', kind: 'answers' }] }, at: Date.now(), through: [] };
  showTab('analysis');
};
// WHY: a judge would link to a card they cannot see, and then lose their own link.
test('with the switch off, the map editor offers only cards on screen, and the judge\'s links stay', { timeout: 60000 }, async () => {
  await withPage(SEEN, async (page) => {
    await page.evaluate(AI_MAP);
    const targets = () => page.locator('#ne-target option').allTextContents();
    await page.locator('#map-add').click();
    assert.deepEqual(await targets(), ['Nothing (a new argument)', '1AC: My own card']);
    await page.locator('#ne-cancel').click();
    // "+" in a row: the hidden AI answer in 1NC is not the target.
    await page.evaluate(() => { R.timeLeft = { '1AC': 0, '1NC': 0, '2AC': 0 }; renderAnalysis(); });
    await page.locator('[data-add-speech="2AC"]').click();
    assert.equal(await page.locator('#ne-target').inputValue(), 'u1');
    assert.deepEqual(await targets(), ['Nothing (a new argument)', '1AC: My own card']);
    await page.locator('#ne-label').fill('My answer');
    await page.locator('#ne-save').click();
    await page.locator('#map-out').getByText('↩ answers').waitFor();
    assert.deepEqual(await page.locator('#map-out .lbl').allTextContents(), ['My own card', 'My answer']);
    // The AI's cards and link are still saved for when the tick comes back.
    assert.equal(await page.evaluate(() => R.analysis.map.data.nodes.length), 4);
    assert.equal(await page.evaluate(() => R.analysis.map.data.edges.length), 2);
  });
});

// WHY: a judge who fixes a word on their card must not delete, unseen, a link that is hidden from them.
test('editing a card keeps a hidden AI link, unless the judge picks a new target', { timeout: 60000 }, async () => {
  await withPage(SEEN, async (page) => {
    await page.evaluate(() => {
      R.analysis.map = { data: { nodes: [{ id: 'a1', speech: '1AC', label: 'AI', status: 'open' }, { id: 'u0', speech: '1AC', label: 'Mine 1', status: 'open', user: true }, { id: 'e1', speech: '1NC', label: 'Edited', status: 'open', edited: true }], edges: [{ from: 'e1', to: 'a1', kind: 'answers' }] }, at: Date.now(), through: [] };
      showTab('analysis');
    });
    const edges = () => page.evaluate(() => R.analysis.map.data.edges.map((x) => x.from + '>' + x.to));
    await page.locator('[data-node="e1"]').click();
    await page.locator('#ne-label').fill('Edited again');
    await page.locator('#ne-save').click();
    assert.deepEqual(await edges(), ['e1>a1']);
    await page.locator('[data-node="e1"]').click();
    await page.locator('#ne-target').selectOption('u0');
    await page.locator('#ne-save').click();
    assert.deepEqual(await edges(), ['e1>u0']);
  });
});

// ---------- the note, two tabs, the welcome ----------
// WHY: a judge who used Transcribe or a one-visit key would think their AI tools broke.
test('a judge who only pressed "Record" sees the note, and "Open Settings" lands on the switch', { timeout: 60000 }, async () => {
  for (const width of [375, 1280]) await withPage({ setupDone: true, tourOffered: true, recConsentAt: 5 }, async (page) => {
    await page.getByRole('button', { name: 'Open Settings', exact: true }).click();
    await page.waitForFunction(() => document.activeElement && document.activeElement.id === 'ai-tools-on');
    assert.equal(await page.evaluate(() => R.tab), 'ai');
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('policyJudge.settings.v1')).aiToolsNote), 'shown');
  }, { width });
});

// WHY: a judge says "no AI" in one tab, and a forgotten tab turns it on again or keeps recording and drafting.
test('off in one tab holds: the other tab follows, stops its AI, and cannot turn it on again', { timeout: 60000 }, async () => {
  await withPage({ ...ALL_ON, autoBallot: true }, async (page) => {
    const other = await page.context().newPage();
    await other.goto(server.url);
    await other.evaluate(() => acctBoot);
    const provider = await heldProvider(other);
    const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('policyJudge.settings.v1')));
    await other.evaluate(() => { window.__done = false; runAutoRefill().then(() => { window.__done = true; }); recWanted = true; });
    await provider.wait();
    await switchOff(page);
    await other.waitForFunction(() => !S.aiTools && !can('ballotDraft'));
    await provider.answer(says(DRAFT));
    await other.waitForFunction(() => window.__done);
    assert.equal(await other.evaluate(() => R.ballot.winner), '');
    assert.equal(await other.evaluate(() => recWanted), false, 'its recording stopped');
    assert.deepEqual(await visibleAi(other), []);
    await other.evaluate(() => { S.hideLeft = true; saveSettings(); });
    assert.equal((await saved()).aiTools, false);
    assert.equal((await saved()).hideLeft, true, 'its other settings still save');
  });
});

// WHY: a tab that was asleep missed the message; its next save must not bring AI back.
test('a stale tab that never heard "off" does not save AI on again, and turns its own AI off', { timeout: 60000 }, async () => {
  await withPage(ALL_ON, async (page) => {
    // Write the other tab's choice from this page: a page gets no storage event for its own write.
    const out = await page.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('policyJudge.settings.v1'));
      localStorage.setItem('policyJudge.settings.v1', JSON.stringify({ ...s, aiTools: false }));
      const before = S.aiTools;
      S.hideLeft = true; saveSettings();
      return { before, saved: JSON.parse(localStorage.getItem('policyJudge.settings.v1')).aiTools };
    });
    assert.deepEqual(out, { before: true, saved: false });
    await page.waitForFunction(() => !can('ballotDraft'));
    // The person can still turn it on again here, on purpose.
    await page.evaluate(() => showTab('ai'));
    await page.locator('#ai-tools-on').check();
    assert.equal(await page.evaluate(() => { saveSettings(); return JSON.parse(localStorage.getItem('policyJudge.settings.v1')).aiTools; }), true);
  });
});

// WHY: a judge with a plan who gets the first-start welcome thinks they bought nothing.
test('a first start with a plan, or in an assigned round, shows no welcome', { timeout: 60000 }, async () => {
  const now = Date.now(), pay = { payer: 'self' };
  const plan = { v: 2, product: 'debate', edition: 'judge', aiSetup: true, subject: { role: 'judge', programId: null, managed: false },
    features: { transcription: pay, aiFlow: pay, liveEval: pay, analysis: pay, ballotDraft: pay }, account: { plan: 'paid', hosted: true }, issuedAt: now, expiresAt: now + 3600e3 };
  await withPage(null, async (page) => {
    await page.waitForTimeout(500);
    assert.equal(await page.evaluate(() => Boolean(capsRecord)), true, 'the plan is known');
    assert.equal(await page.getByRole('button', { name: 'Start judging', exact: true }).count(), 0);
    assert.equal(await page.evaluate(() => S.setupDone), true);
  }, { api: { '/api/v1/me/capabilities': plan, '/api/v1/me/profile': { id: 'u1', name: 'Judge', programs: [] } } });
  await withPage(null, async (page) => {
    await page.getByRole('button', { name: 'Start judging', exact: true }).click();
    const opened = await page.evaluate(async () => {
      R.assigned = { panelId: 'p1' }; applyCapabilities(); S.setupDone = false;
      await welcomeWhenKnown(Promise.resolve()); await new Promise((r) => setTimeout(r, 200));
      const was = askIsOpen(); delete R.assigned; return was;
    });
    assert.equal(opened, false, 'an assigned round');
  });
});

// ---------- Settings: no empty list, no locked-in key ----------
// WHY: a heading with nothing under it looks broken; one line must say why no tool shows.
test('"Show these tools" never shows empty: one line says why', { timeout: 60000 }, async () => {
  await withPage(SEEN, async (page) => {
    await page.evaluate(() => { R.timeLeft = { '1AC': 0 }; showTab('ai'); });
    await page.locator('#ai-tools-on').check();
    assert.equal(await page.locator('#ai-tool-ticks').isVisible(), false);
    assert.equal(await page.locator('#ai-tools-status').textContent(), 'AI tools turn on when the next round starts or the page reloads.');
    await page.evaluate(() => { R.timeLeft = {}; R.assigned = { panelId: 'p1' }; applyCapabilities(); });
    assert.equal(await page.locator('#ai-tool-ticks').isVisible(), false);
    assert.equal(await page.locator('#ai-tools-status').textContent(), 'Your account or this round does not allow Live Eval or the Analysis tools.');
    await page.evaluate(() => { delete R.assigned; applyCapabilities(); });
    assert.equal(await page.locator('#ai-tool-ticks').isVisible(), true);
    assert.equal(await page.locator('#ai-tools-status').textContent(), '');
  });
});

// WHY: on a shared computer a judge must be able to take their key away without turning AI on first.
test('with the switch off, a saved key can be removed', { timeout: 60000 }, async () => {
  await withPage({ ...SEEN, rememberKeys: true }, async (page) => {
    await page.evaluate(() => { keys.openai = 'sk-test'; saveKeys(); renderConnections(); showTab('ai'); });
    assert.equal(await page.locator('#conn-card').isVisible(), false);
    await page.getByRole('button', { name: 'Remove the OpenAI key', exact: true }).click();
    await page.locator('#ask').getByRole('button', { name: 'Remove key', exact: true }).click();
    await page.locator('#saved-keys').waitFor({ state: 'hidden' });
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('policyJudge.keys.v1') || '{}')), {});
  });
});

// WHY: a draft must not use Live Eval's words in a round where the judge left Live Eval out.
test('the draft panel offers Live Eval feedback only while Live Eval is ticked', { timeout: 60000 }, async () => {
  for (const liveEval of [true, false]) await withPage({ ...ALL_ON, aiTicks: { ...ALL_ON.aiTicks, liveEval } }, async (page) => {
    const n = await page.evaluate(() => { LV().liveEval = { data: { feedback: [{ to: '1A', text: 'x' }] }, at: 1, through: [] }; showTab('ballot'); openDraftPanel(); return evalFeedback().length; });
    assert.equal(n, liveEval ? 1 : 0);
    assert.equal(await page.locator('#dp-feedback').isVisible(), liveEval);
  });
});

// WHY: a forgotten tab on an old copy of the round would wipe the decision the judge just typed in the other tab.
test('a tab that follows "off" never saves its older round over the newer one', { timeout: 60000 }, async () => {
  for (const state of ['eval', 'aiView', 'drafting', 'recording']) await withPage(ALL_ON, async (page) => {
    const other = await page.context().newPage();
    await other.goto(server.url);
    await other.evaluate(() => acctBoot);
    const provider = await heldProvider(other);
    await other.evaluate((s) => {
      window.__done = s !== 'drafting';
      if (s === 'eval') showTab('eval');
      if (s === 'aiView') { showTab('flow'); R.flowView = 'ai'; save(); }
      if (s === 'drafting') runAutoRefillLike();
      if (s === 'recording') { R.run = { id: '1AC', endAt: Date.now() + 60000, rec: true }; recWanted = true; recSpeechId = '1AC'; }
      function runAutoRefillLike() { runDraft({ picks: draftGroupsNow().map((g) => g.id) }).then(() => { window.__done = true; }); }
    }, state);
    if (state === 'drafting') await provider.wait();
    await page.evaluate(() => { R.ballot.rfd = 'MY REASON FOR DECISION'; save(); });
    await switchOff(page);
    await other.waitForFunction(() => !can('ballotDraft') && window.__done);
    await other.waitForTimeout(200);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('policyJudge.round.v1')).ballot.rfd), 'MY REASON FOR DECISION', state);
  });
});

// WHY: the last seconds of a speech must not leave the device after the judge said no AI.
test('turning AI tools off during a recording sends no new request', { timeout: 60000 }, async () => {
  for (const loud of [true, false]) await withPage(ALL_ON, async (page) => {
    const provider = await heldProvider(page);
    const waiting = await page.evaluate((on) => {
      S.liveFlow = true; activeEngine = 'openai'; recWanted = true; recSpeechId = '1AC';
      const node = { port: {}, disconnect() {} };
      stream = { speechId: '1AC', ctx: { close: async () => {} }, src: { disconnect() {} }, node, sr: 16000, pending: [new Float32Array(32000).fill(on ? 0.2 : 0)], pendingLen: 32000, fresh: 32000, first: true, got: 32000 };
      showTab('ai'); $('#ai-tools-on').click();
      return CQ.state().backlog;
    }, loud);
    await page.waitForTimeout(400);
    assert.equal(provider.asked, 0, loud ? 'the last clip was sent' : 'an AI flow call was sent');
    assert.equal(waiting, loud ? 1 : 0, 'the last clip is kept on the device');
    assert.equal(await page.evaluate(() => recWanted || flowBusy), false);
  });
});

// WHY: a judge with a plan has no key on the device, so their AI tools would hide with no word about it.
// CHANGED: a saved plan is no permission, so with no server answer the note, which names AI tools, must wait (was: the note
// shows offline). It shows, once, at the next start where the server allows AI.
test('a device with a saved plan sees the note', { timeout: 60000 }, async () => {
  const now = Date.now(), pay = { payer: 'self' };
  const plan = { v: 2, product: 'debate', edition: 'judge', aiSetup: true, subject: { role: 'judge', programId: null, managed: false },
    features: { ballotDraft: pay }, account: { plan: 'paid', hosted: true }, issuedAt: now, expiresAt: now + 3600e3 };
  const context = await browser.newContext({ serviceWorkers: 'block' });
  try {
    let online = false;
    await context.route('**/api/**', (r) => { const got = online && { ...signedInApi(), '/api/v1/me/capabilities': plan }[new URL(r.request().url()).pathname]; return got ? r.fulfill({ json: got }) : r.abort(); });
    await context.addInitScript((rec) => { if (localStorage.getItem('policyJudge.settings.v1')) return; localStorage.setItem('tabula.caps.v2', rec); localStorage.setItem('policyJudge.settings.v1', JSON.stringify({ setupDone: true, tourOffered: true })); }, JSON.stringify(plan));
    const page = await context.newPage();
    await page.goto(server.url);
    await page.evaluate(() => acctBoot);
    await page.waitForTimeout(500);
    assert.equal(await page.locator('#ask').getByText('AI tools', { exact: false }).count(), 0, 'no note without a server answer');
    online = true; await page.reload();
    await page.locator('#ask').getByText('AI tools are now off.', { exact: false }).waitFor({ timeout: 10000 });
  } finally { await context.close(); }
});

// WHY: the note tells the judge to tick each tool; the switch and the ticks must be on screen when they turn it on.
test('turning the switch on keeps it, and its ticks, on screen', { timeout: 60000 }, async () => {
  for (const width of [375, 1280]) await withPage(SEEN, async (page) => {
    await page.evaluate(() => showTab('ai'));
    const y = () => page.locator('#ai-tools-on').evaluate((n) => Math.round(n.getBoundingClientRect().top));
    const before = await y();
    await page.locator('#ai-tools-on').check();
    assert.equal(await y(), before, 'the switch did not move');
    assert.equal(await page.locator('[data-ai-tick="map"]').evaluate((n) => n.getBoundingClientRect().bottom < innerHeight), true);
    if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + '/on2-' + width + '.png' });
  }, { width });
});

// WHY: on slow wifi the model lookup can take seconds; the debaters' audio must not leave the device after "off".
test('off while the model is looked up sends no audio and no prompt, also in a browser with no AbortSignal.any', { timeout: 60000 }, async () => {
  for (const noAny of [false, true]) await withPage(ALL_ON, async (page) => {
    if (noAny) await page.evaluate(() => { AbortSignal.any = undefined; });
    const provider = await heldProvider(page);
    const urls = [];
    page.on('request', (r) => { if (/api\.openai\.com/.test(r.url()) && r.method() === 'POST') urls.push(r.url()); });
    await page.evaluate(() => {
      S.modelChoice.openai = {}; S.models.openai = {}; activeEngine = 'openai'; window.__done = false;
      queueClip(new Blob([new Uint8Array(4000)], { type: 'audio/wav' }), '1AC', true, false, 30);
      runDraft({ picks: draftGroupsNow().map((g) => g.id) }).then(() => { window.__done = true; });
    });
    await provider.wait(2); // both wait for the model list
    await switchOff(page);
    await provider.answer({ data: [{ id: 'gpt-5-mini' }, { id: 'whisper-1' }] });
    await page.waitForFunction(() => window.__done && CQ.state().held);
    await page.waitForTimeout(200);
    assert.deepEqual(urls, []);
    assert.equal(await page.evaluate(() => CQ.state().backlog), 1, 'the audio is kept');
  });
});

// WHY: a judge who taps the switch off and on again would lose the words of the clip that was being sent.
test('a quick off and on keeps the clip that was cut and gets its text', { timeout: 60000 }, () => withPage(ALL_ON, async (page) => {
  const provider = await heldProvider(page);
  await page.evaluate(() => {
    R.started = false; R.transcripts = {}; S.modelChoice.openai = {}; S.models.openai = {}; activeEngine = 'openai';
    queueClip(new Blob([new Uint8Array(4000)], { type: 'audio/wav' }), '1AC', true, false, 30);
  });
  await provider.wait(1); // the clip waits for the model list
  await switchOff(page);
  await page.locator('#ai-tools-on').check();
  assert.equal(await page.evaluate(() => can('transcription')), true, 'the switch is on again at once');
  const end = Date.now() + 20000;
  while (Date.now() < end && !(await page.evaluate(() => R.transcripts['1AC']))) {
    await provider.answer({ data: [{ id: 'whisper-1' }], text: 'we affirm' });
    await page.waitForTimeout(100);
  }
  assert.match(await page.evaluate(() => R.transcripts['1AC'] || ''), /we affirm/i);
}));
