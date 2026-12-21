// AI is off in both built apps unless the server allows it for this person now. The page runs under a website's name, not
// localhost, because the developer switches must not work there. Each case starts with everything that once meant "on":
// saved keys, the judge's own switch and ticks, and an old saved answer. Then it looks for AI words and for requests, also
// when the page's own AI functions are called by hand. Run with: node --test
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { extname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { build as buildDebate } from './build-app.mjs';
import { build as buildEvents } from './build-events.mjs';
import { loadEventData } from './events/js/data.js';
import { densitySeed } from './events/density-seed.mjs';
import { debateRecord, eventsRecord } from './test-caps.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');

const DATA = await loadEventData(async (path) => JSON.parse(readFileSync(new URL('./events/' + path, import.meta.url), 'utf8')));
const SITE = 'judge.example.test';
const HOST = 'https://' + SITE;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
let temp, browser;
const built = {};
before(async () => {
  temp = mkdtempSync(join(tmpdir(), 'ai-off-test-'));
  built.debate = buildDebate(join(temp, 'debate')); built.events = buildEvents(join(temp, 'events'));
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); if (temp) rmSync(temp, { recursive: true, force: true }); });

const KEY = 'sk-test-0123456789abcdef0123456789abcdef';
const ALL_KEYS = { openai: KEY, anthropic: 'sk-ant-' + KEY, google: KEY, xai: KEY, openrouter: KEY };
const TICKS = { liveEval: true, lens: true, impact: true, map: true };
const DEBATE_SEED = () => ({
  'policyJudge.settings.v1': { setupDone: true, tourOffered: true, d2NoteShown: true, aiToolsNote: 'due', recReset: true, recOn: true, recConsentAt: 1, rememberKeys: true, aiTools: true, aiTicks: TICKS, liveFlow: true, autoEval: true, autoBallot: true, aiEngine: 'openai', modelChoice: { openai: { ai: 'm', deep: 'm', transcribe: 'm' } } },
  'policyJudge.keys.v1': ALL_KEYS,
  'tabula.caps.v2': debateRecord(),
});
const eventsSeed = () => {
  const seed = densitySeed(DATA, Date.now());
  return { seed, storage: { ...seed.storage, 'tabulaEvents.aiKeys.v1': ALL_KEYS, 'tabula.caps.v2': eventsRecord(), 'tabula.caps.events.v2': eventsRecord() } };
};

// caps(route): how the account server answers the question about AI. signedIn: what it says about the person. Everything the page asks for is kept in `requests`.
async function open(app, { caps, storage, width = 1280, query = '', offline = false, signedIn = true, clock = false }) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, serviceWorkers: 'block', acceptDownloads: true });
  const requests = [], errors = [];
  await context.route((url) => url.hostname !== SITE, (r) => r.fulfill({ status: 200, json: {}, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } }));
  await context.route(HOST + '/**', (r) => {
    const path = new URL(r.request().url()).pathname, file = join(built[app], path.endsWith('/') ? path + 'index.html' : path);
    return existsSync(file) ? r.fulfill({ contentType: TYPES[extname(file)] || 'application/octet-stream', body: readFileSync(file) }) : r.fulfill({ status: 404, body: '' });
  });
  await context.route('**/api/**', (r) => r.fulfill({ status: 401, json: {} }));
  await context.route('**/api/v1/me/profile*', (r) => (signedIn ? r.fulfill({ json: { displayName: 'Test Judge', paradigm: '', programs: [] } }) : r.fulfill({ status: 401, json: {} })));
  await context.route('**/api/v1/me/capabilities*', caps);
  context.on('request', (r) => requests.push(r.url()));
  await context.addInitScript(({ storage, offline }) => {
    if (!sessionStorage.getItem('test-seeded')) { for (const [k, v] of Object.entries(storage)) localStorage.setItem(k, JSON.stringify(v)); sessionStorage.setItem('test-seeded', '1'); }
    if (offline) Object.defineProperty(navigator, 'onLine', { get: () => false });
    window.__heard = [];
    window.SpeechRecognition = window.webkitSpeechRecognition = class { start() { window.__heard.push('speech'); setTimeout(() => this.onstart?.(), 0); } stop() { window.__heard.push('speech stopped'); setTimeout(() => this.onend?.(), 0); } abort() { this.stop(); } };
    if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = async () => { window.__heard.push('microphone'); throw new Error('no microphone in this test'); };
    const beacon = navigator.sendBeacon.bind(navigator); navigator.sendBeacon = (u, b) => { window.__heard.push('beacon ' + u); return beacon(u, b); };
  }, { storage, offline });
  const page = await context.newPage();
  if (clock) await page.clock.install();
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(15000);
  await page.goto(HOST + '/' + query);
  return { context, page, requests, errors };
}
// A request about AI: any other host, or this site's own AI, transcription and helper addresses.
const aiRequests = (urls) => urls.filter((u) => { const url = new URL(u); return url.protocol.startsWith('http') && (url.hostname !== SITE || /^\/api\/(?!v1\/me\/)/.test(url.pathname)); });

// Every AI word a person can see or a screen reader can read now. The saved-key row is the one place that may name a provider.
const WORDS = /\bAI\b|artificial intelligence|transcri(?!pt\b)|microphone|\bAPI key|OpenAI|Anthropic|Claude|ChatGPT|Gemini|Grok|OpenRouter|Live Eval|Paradigm Lens|Impact Calculus|Whisper/i;
const aiWords = (page) => page.evaluate((src) => {
  const re = new RegExp(src, 'i'), found = [];
  const seen = (el) => el.checkVisibility({ visibilityProperty: true }) && el.getClientRects().length > 0 && !el.closest('#saved-keys, #backup-keys-row, .set-item:has(#set-key-remove)');
  for (const el of document.body.querySelectorAll('*')) {
    if (/^(SCRIPT|STYLE|TEMPLATE)$/.test(el.tagName) || !seen(el)) continue;
    const own = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' ');
    const attrs = ['aria-label', 'title', 'placeholder', 'data-tip', 'alt'].map((a) => el.getAttribute(a) || '');
    // A rule about students' own writing, not a tool of this app.
    for (const t of [own, ...attrs]) if (re.test(t.replace('No sign of AI-written text', ''))) found.push((el.id || el.tagName) + ': ' + t.trim().replace(/\s+/g, ' ').slice(0, 90));
  }
  return [...new Set(found)];
}, WORDS.source);
const sideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

// The states that all mean off. waits: the answer never comes while the page is in use.
const answer = (status, json) => (r) => r.fulfill({ status, json });
const OFF = {
  'signed out': { caps: answer(401, { error: 'signed_out' }), signedIn: false },
  'signed out, and an old page of the server says yes': { caps: 'yes', signedIn: false, only: 'debate' },
  'forbidden': { caps: answer(403, {}) },
  'a server error': { caps: answer(500, {}) },
  'no answer yet': { caps: () => {} },
  'no connection to the server': { caps: (r) => r.abort() },
  'offline, with an old saved answer': { caps: (r) => r.abort(), offline: true },
  'offline, and the server would say yes': { caps: 'yes', offline: true },
  'an answer that is no JSON': { caps: (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Hello</h1>' }) },
  'an answer with a missing part': { caps: (r, rec) => { const { issuedAt, ...rest } = rec; return r.fulfill({ json: { ...rest, features: 'all' } }); } },
  'an answer that ran out': { caps: (r, rec) => r.fulfill({ json: { ...rec, issuedAt: Date.now() - 7200e3, expiresAt: Date.now() - 1000 } }) },
  'an answer for the other app': { caps: (r, rec) => r.fulfill({ json: { ...rec, product: rec.product === 'debate' ? 'events' : 'debate' } }) },
  'a yes to nothing': { caps: (r, rec) => r.fulfill({ json: { ...rec, features: {}, aiSetup: false } }) },
  'signed out with ?ai=on': { caps: answer(401, {}), signedIn: false, query: '?ai=on' },
  'signed out with ?caps=': { caps: answer(401, {}), signedIn: false, query: '?caps=solo' },
};
const capsFor = (state, record) => (r) => (state.caps === 'yes' ? r.fulfill({ json: record() }) : state.caps(r, record()));

// Calls every way the debate page can start AI or transcription, and waits for each to end.
const pushDebate = (page) => page.evaluate(async () => {
  const quiet = async (fn) => { try { await Promise.race([fn(), new Promise((ok) => setTimeout(ok, 1500))]); } catch {} };
  R.transcripts['1AC'] = 'The plan solves the harms.'; R.started = true;
  activeEngine = 'openai';
  await Promise.all([
    () => runEval(), () => runDraft({ picks: draftGroupsNow().map((g) => g.id) }), () => runAutoRefill(), () => runFlow('1AC', false),
    () => runTool('lens', L.LENS_TASK, L.LENS_SCHEMA, { paradigm: 'x' }, () => {}), () => runTool('impacts', L.IMPACT_TASK, L.IMPACT_SCHEMA, null, () => {}),
    () => runTool('map', L.MAP_TASK, L.promptsFor(FMT()).mapSchema, null, () => {}),
    () => queueClip(new Blob([new Uint8Array(4000)], { type: 'audio/wav' }), '1AC', true, false, 30), () => CQ.retryNow(),
    () => connectKey('sk-test-0123456789abcdef0123456789abcdef'), () => refreshLimits(),
    ...['openai', 'anthropic', 'google', 'xai', 'openrouter'].map((id) => () => { S.aiEngine = id; return runEval(); }),
    ...['ballotDraft', 'transcription', 'liveEval', 'analysis', 'aiFlow', 'any'].flatMap((feature) => [true, false].map((own) => () => aiFetch({ feature, own }, 'https://api.openai.com/v1/models'))),
  ].map(quiet));
  const rec = document.querySelector('#rec-on'); rec.checked = true; rec.dispatchEvent(new Event('change', { bubbles: true }));
  document.querySelector('#t-start').click();
  await new Promise((ok) => setTimeout(ok, 300));
  return window.__heard;
});

// WHY: a judge whose school or own choice says "no AI" must be able to trust that nothing about the round, spoken or
// written, goes to an AI company, whatever is still saved on the device.
for (const [name, state] of Object.entries(OFF)) test(`Debate, ${name}: no AI word and no AI request`, { timeout: 90000 }, async () => {
  const { context, page, requests, errors } = await open('debate', { ...state, caps: capsFor(state, debateRecord), storage: DEBATE_SEED(), width: name === 'signed out' ? 375 : 1280 });
  try {
    await page.locator('#start-flow').waitFor();
    if (name !== 'no answer yet') await page.evaluate(() => acctBoot);
    for (const tab of ['setup', 'flow', 'eval', 'analysis', 'ballot', 'log', 'ai']) {
      await page.evaluate((t) => showTab(t), tab);
      assert.deepEqual(await aiWords(page), [], tab);
      assert.ok(await sideways(page) <= 0, tab + ' does not scroll sideways');
    }
    await page.evaluate(() => { showTab('flow'); openHelpMenu(document.querySelector('#help-btn')); });
    assert.deepEqual(await aiWords(page), [], 'help menu');
    await page.evaluate(() => { closeHelpMenu(); openPalette(); });
    for (const q of ['', 'ai', 'transcri', 'key', 'draft']) { await page.locator('#pal-input').fill(q); assert.deepEqual((await aiWords(page)), [], 'commands for "' + q + '"'); }
    await page.keyboard.press('Escape');
    assert.deepEqual(await pushDebate(page), [], 'no microphone and no speech service');
    assert.deepEqual(aiRequests(requests), []);
    assert.deepEqual(JSON.parse(await page.evaluate(() => localStorage.getItem('policyJudge.keys.v1'))), ALL_KEYS, 'the keys are still on the device');
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

const pushEvents = (page) => page.evaluate(async () => {
  const [{ createStore }, { createPageAI }] = await Promise.all([import('/core/store.js'), import('/js/page-ai.js')]);
  // A second AI part on the same page, held open as the app's own is, asked for every feature.
  const store = { ...createStore({ prefixes: ['tabulaEvents.'], storage: localStorage }), writer: { assertHeld() {} } };
  const ai = createPageAI(store);
  await new Promise((ok) => setTimeout(ok, 500));
  // The caller's own gate says yes to everything: the door must still ask the server's answer.
  const gate = { mode: 'record', features: { ballotDraft: { payer: 'self' }, analysis: { payer: 'self' } }, aiSetup: true, hosted: false, expiresAt: Infinity };
  const msg = { system: 'x', user: 'y', messages: [] }, out = [];
  for (const run of [() => ai.own.cleanup(gate, msg), () => ai.own.compareRoom(gate, msg), () => ai.own.connect('sk-test-0123456789abcdef0123456789abcdef', false)]) { try { await run(); out.push('done'); } catch (e) { out.push(e.kind || e.message); } }
  return out;
});
// WHY: the same promise for speakers' names and comments.
for (const [name, state] of Object.entries(OFF).filter(([, x]) => x.only !== 'debate')) test(`Speech Events, ${name}: no AI word and no AI request`, { timeout: 90000 }, async () => {
  const { seed, storage } = eventsSeed();
  const { context, page, requests, errors } = await open('events', { ...state, caps: capsFor(state, eventsRecord), storage, width: name === 'signed out' ? 375 : 1280 });
  try {
    await page.locator('html[data-ready="true"]').waitFor();
    for (const screen of seed.screens.filter((s) => s.name !== 'settings-ai')) {
      await page.evaluate((h) => { location.hash = h; }, screen.hash);
      await page.locator(screen.ready).first().waitFor();
      assert.deepEqual(await aiWords(page), [], screen.name);
      assert.ok(await sideways(page) <= 0, screen.name + ' does not scroll sideways');
    }
    await page.evaluate(() => { location.hash = '#/settings/ai'; });
    await page.waitForTimeout(200);
    assert.deepEqual(await aiWords(page), [], 'the old address of the AI settings');
    assert.deepEqual(aiRequests(requests), []);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

// WHY: ?demo= links are out there; they must open the app a judge can use, with their own rounds, and no AI.
test('?demo= on a website opens the normal Debate app, and the Speech Events sample has no AI', { timeout: 90000 }, async () => {
  for (const demo of ['policy', 'ld', 'pf']) {
    const { context, page, requests } = await open('debate', { caps: answer(401, {}), storage: DEBATE_SEED(), query: '?demo=' + demo });
    try {
      await page.locator('#start-flow').waitFor();
      assert.equal(await page.evaluate(() => window.TabulaDemo), null);
      assert.equal(await page.locator('#demo-chapter').isVisible(), false);
      assert.deepEqual(await aiWords(page), []);
      assert.deepEqual(aiRequests(requests), []);
    } finally { await context.close(); }
  }
  const { context, page, requests } = await open('events', { caps: (r) => r.fulfill({ json: eventsRecord() }), storage: {}, query: '?demo=events' });
  try {
    await page.locator('#demo-heading').waitFor();
    const chapters = await page.locator('[data-chapters] option:not([disabled])').count();
    for (let i = 0; i < chapters; i++) { await page.locator('[data-chapters]').selectOption(String(i)); await page.waitForTimeout(150); assert.deepEqual(await aiWords(page), [], 'chapter ' + (i + 1)); }
    assert.deepEqual(requests.filter((u) => /\/api\//.test(u)), [], 'the sample asks no server');
  } finally { await context.close(); }
});

// WHY: a check that finds nothing proves nothing unless it finds AI where the server allows it.
test('when the server allows it, the same checks find the AI tools and their requests', { timeout: 90000 }, async () => {
  const d = await open('debate', { caps: (r) => r.fulfill({ json: debateRecord() }), storage: DEBATE_SEED() });
  try {
    await d.page.locator('#start-flow').waitFor(); await d.page.evaluate(() => acctBoot);
    await d.page.evaluate(() => { S.aiToolsNote = 'shown'; showTab('ai'); });
    assert.ok((await aiWords(d.page)).length > 5);
    await pushDebate(d.page);
    assert.ok(aiRequests(d.requests).some((u) => u.startsWith('https://api.openai.com/')), 'an own-key request starts');
    // The answer is gone: the next one does not.
    await d.page.evaluate(() => { stopAI(); clearCaps(); });
    await d.page.waitForTimeout(300);
    const before = aiRequests(d.requests).length;
    await pushDebate(d.page);
    assert.equal(aiRequests(d.requests).length, before);
    await d.page.evaluate(() => showTab('ai'));
    assert.deepEqual(await aiWords(d.page), []);
  } finally { await d.context.close(); }
  const { storage } = eventsSeed();
  const e = await open('events', { caps: (r) => r.fulfill({ json: eventsRecord() }), storage, query: '#/settings/ai' });
  try {
    await e.page.locator('#event-ai-preferences').first().waitFor();
    assert.ok((await aiWords(e.page)).length > 2);
    assert.equal((await pushEvents(e.page)).includes('off'), false);
    assert.ok(aiRequests(e.requests).length >= 3, 'each of the three calls starts a request');
  } finally { await e.context.close(); }
});
// WHY: a request started past the screens would send a speaker's comments out while the judge sees no AI at all.
test('the same Speech Events calls are refused at the door when the server says no', { timeout: 60000 }, async () => {
  const { storage } = eventsSeed();
  const e = await open('events', { caps: answer(401, {}), storage });
  try {
    await e.page.locator('html[data-ready="true"]').waitFor();
    assert.deepEqual(await pushEvents(e.page), ['off', 'off', 'off']);
    assert.deepEqual(aiRequests(e.requests), []);
  } finally { await e.context.close(); }
});

// The off answer in the server's own shape: the same record with no features, no own-key setup and a life of one hour.
const offAnswer = (rec) => ({ ...rec, features: {}, aiSetup: false, issuedAt: Date.now(), expiresAt: Date.now() + 3600e3 });
const count = async (list, n) => { for (let i = 0; i < 100 && list.length < n; i++) await new Promise((ok) => setTimeout(ok, 50)); return list.length; };
// WHY: when the server turns AI off, a judge's open page must obey without a reload: the microphone and a running call end,
// and nothing that comes back late lands in the round. The page finds out by its own next question, five minutes later.
test('Debate, signed in and allowed, then the next answer says off: AI closes in the open page, recording and a call stop', { timeout: 90000 }, async () => {
  let say = debateRecord();
  const asked = [];
  const { context, page, errors } = await open('debate', { caps: (r) => { asked.push(1); return r.fulfill({ json: say }); }, storage: DEBATE_SEED(), clock: true });
  try {
    const started = [], ended = [], held = [];
    await context.route('https://api.openai.com/**', (r) => { if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } }); started.push(1); held.push(r); });
    page.on('requestfailed', (r) => { if (r.url().startsWith('https://api.openai.com/')) ended.push(1); });
    await page.locator('#start-flow').click(); await page.evaluate(() => acctBoot);
    await page.evaluate(() => { S.trEngine = 'browser'; }); // the browser's own speech service, faked above
    await page.locator('#t-start').click();
    await page.waitForFunction(() => window.__heard.includes('speech'));
    assert.equal(await page.evaluate(() => recWanted), true, 'the recording runs');
    await page.evaluate(() => { R.transcripts['1AC'] = 'The plan solves the harms.'; window.__late = null; runTool('impacts', L.IMPACT_TASK, L.IMPACT_SCHEMA, null, (v) => { window.__late = v; }); });
    assert.equal(await count(started, 1), 1, 'a call runs');
    say = offAnswer(debateRecord());
    const before = asked.length;
    await page.clock.fastForward(5 * 60000 + 1000);
    assert.ok(await count(asked, before + 1) > before, 'the page asked again by itself');
    await page.waitForFunction(() => !recWanted);
    assert.equal(await page.evaluate(() => window.__heard.at(-1)), 'speech stopped');
    assert.equal(await count(ended, 1), 1, 'the running call is cut');
    for (const r of held) await r.fulfill({ json: { output_text: '{"net":"aff","impacts":[]}' }, headers: { 'access-control-allow-origin': '*' } }).catch(() => {});
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(() => window.__late), null, 'no late answer');
    for (const tab of ['flow', 'analysis', 'ballot', 'ai']) { await page.evaluate((t) => showTab(t), tab); assert.deepEqual(await aiWords(page), [], tab); }
    const calls = started.length;
    await pushDebate(page);
    assert.equal(started.length, calls, 'no new call');
    assert.equal(await page.evaluate(() => window.__heard.at(-1)), 'speech stopped', 'no new recording');
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});
test('Speech Events, signed in and allowed, then the next answer says off: AI closes in the open page and a call stops', { timeout: 90000 }, async () => {
  let say = eventsRecord();
  const asked = [], { seed, storage } = eventsSeed();
  const { context, page, errors } = await open('events', { caps: (r) => { asked.push(1); return r.fulfill({ json: say }); }, storage: { ...storage, 'tabulaEvents.aiKeys.v1': { openai: KEY }, 'tabulaEvents.aiModels.v1': { openai: 'm' } }, clock: true, query: seed.screens.find((x) => x.name === 'review').hash });
  try {
    const started = [], ended = [], held = [];
    await context.route('https://api.openai.com/**', (r) => { if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } }); started.push(1); held.push(r); });
    page.on('requestfailed', (r) => { if (r.url().startsWith('https://api.openai.com/')) ended.push(1); });
    await page.locator('[data-vact="clean"]').first().click();
    assert.equal(await count(started, 1), 1, 'a call runs');
    say = offAnswer(eventsRecord());
    const before = asked.length;
    await page.clock.fastForward(5 * 60000 + 1000);
    assert.ok(await count(asked, before + 1) > before, 'the page asked again by itself');
    await page.locator('[data-vact="clean"]').first().waitFor({ state: 'detached' });
    assert.equal(await count(ended, 1), 1, 'the running call is cut');
    for (const r of held) await r.fulfill({ json: {}, headers: { 'access-control-allow-origin': '*' } }).catch(() => {});
    await page.waitForTimeout(300);
    assert.equal(await page.locator('[data-clean-panel]').count(), 0);
    assert.deepEqual(await aiWords(page), []);
    assert.equal(started.length, 1, 'no new call');
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

// WHY: work a judge already has must not vanish with the tools: it opens, prints and exports. The key can be taken away.
test('Debate with AI off keeps saved work readable, printable and in the backup, and the key can be removed', { timeout: 90000 }, async () => {
  for (const width of [375, 1280]) {
    const { context, page, requests, errors } = await open('debate', { caps: answer(401, {}), storage: DEBATE_SEED(), width });
    try {
      await page.locator('#start-flow').click();
      await page.evaluate(() => {
        R.transcripts['1AC'] = 'SAVED WORDS'; R.started = true; R.ballot.rfd = 'MY REASON';
        R.analysis.lens.policymaker = { data: { winner: 'aff', rfd: 'SAVED DECISION', confidence: 'high', deciding_factors: ['One'], lens_effect: 'Two' }, at: Date.now() };
        LV().impacts = { data: { net: 'aff', impacts: [], weighing_done: 'SAVED WEIGHING', comparison: '' }, at: Date.now() };
        save();
      });
      await page.reload(); await page.evaluate(() => acctBoot);
      await page.evaluate(() => showTab('analysis'));
      await page.locator('#saved-notes').getByText('SAVED DECISION').waitFor();
      assert.equal(await page.locator('#saved-notes').getByText('SAVED WEIGHING').isVisible(), true);
      assert.deepEqual(await aiWords(page), [], 'plain names');
      if (process.env.SHOTS) { mkdirSync(process.env.SHOTS, { recursive: true }); await page.screenshot({ path: join(process.env.SHOTS, `saved-notes-${width}.png`), fullPage: true }); }
      const model = await page.evaluate(() => JSON.stringify(currentPrintModel({ aiNotes: true, transcripts: true })));
      for (const words of ['SAVED DECISION', 'SAVED WEIGHING', 'SAVED WORDS', 'MY REASON']) assert.match(model, new RegExp(words));
      assert.doesNotMatch(await page.evaluate(() => JSON.stringify(currentPrintModel({ aiNotes: false, transcripts: true }))), /SAVED DECISION/, 'only when picked');
      // Settings: the key row, and the backup.
      await page.evaluate(() => showTab('ai'));
      const row = page.locator('#saved-keys');
      await row.getByRole('button', { name: 'Remove the OpenAI key', exact: true }).waitFor();
      if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `settings-${width}.png`), fullPage: true });
      for (const name of await row.getByRole('button').evaluateAll((bs) => bs.map((b) => b.dataset.provDel))) {
        await row.locator(`[data-prov-del="${name}"]`).click();
        await page.locator('#ask').getByRole('button', { name: 'Remove key', exact: true }).click();
        await row.locator(`[data-prov-del="${name}"]`).waitFor({ state: 'detached' });
      }
      assert.equal(await row.isVisible(), false);
      assert.equal(await page.locator('#backup-keys-row').isVisible(), false);
      assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('policyJudge.keys.v1') || '{}')), {});
      assert.equal(await page.evaluate(() => R.transcripts['1AC']), 'SAVED WORDS');
      assert.deepEqual(aiRequests(requests), []); assert.deepEqual(errors, []);
    } finally { await context.close(); }
  }
});
// WHY: a key nobody can see or remove would stay on a shared computer.
test('Speech Events with AI off shows the saved key and removes it', { timeout: 60000 }, async () => {
  for (const width of [375, 1280]) {
    const { storage } = eventsSeed();
    const { context, page } = await open('events', { caps: answer(401, {}), storage, width, query: '#/settings/rounds' });
    try {
      const remove = page.getByRole('button', { name: 'Remove the saved key', exact: true });
      await remove.waitFor();
      if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `events-settings-${width}.png`), fullPage: true });
      await remove.click();
      await page.locator('#ask').getByRole('button', { name: /Remove|Forget/ }).click();
      await remove.waitFor({ state: 'detached' });
      assert.equal(await page.evaluate(() => /sk-/.test(localStorage.getItem('tabulaEvents.aiKeys.v1') || '')), false);
    } finally { await context.close(); }
  }
});
