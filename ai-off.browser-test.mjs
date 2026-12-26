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
import { debateRecord, eventsRecord, fixtureFile } from './test-caps.mjs';
import { sessionMarkOf } from './core/assigned.js';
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
    window.SpeechRecognition = window.webkitSpeechRecognition = class { start() { window.__heard.push('speech'); setTimeout(() => this.onstart?.(), 0); } stop() { window.__heard.push('speech stopped'); setTimeout(() => this.onend?.(), 0); } abort() { window.__heard.push('speech aborted'); this.stop(); } };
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
const aiRequests = (urls) => urls.filter((u) => { const url = new URL(u); return url.protocol.startsWith('http') && (url.hostname !== SITE || /^\/api\/(?!v1\/me\/|v1\/meets$)/.test(url.pathname)); }); // CHANGED: v1/meets is the page's one question about assigned rounds, not about AI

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
  'a school that turned AI off for its judges, and that answer ran out': { caps: (r, rec) => r.fulfill({ json: { ...fixtureFile().fixtures['judge-off-solo'].record, product: rec.product, issuedAt: Date.now() - 7200e3, expiresAt: Date.now() - 1000 } }) },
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

// WHY: a judge whose sign-in ended, or a second judge on the same device, must not go on with the first judge's AI after
// My rounds saw it. Assigned rounds are off in the shipped app, so this page gets the switch turned on.
const PERSON = (x) => ({ json: { displayName: x, paradigm: '', programs: [], account_mark: 'mark-person-' + x + '-0001' } });
for (const [name, next, asks, first, kept = {}] of [['signed out', { status: 401, json: {} }, 401, PERSON('A')], ['another person signed in', PERSON('B'), 200, PERSON('A')],
  // B's mark is on the device from an earlier day, so the mark alone does not show the change.
  ['another person signed in after a check with no answer', PERSON('B'), 200, { status: 500, json: {} }, { 'tabulaEvents.assignedSession.v1': { mark: sessionMarkOf(PERSON('B').json) } }],
  ['another person signed in after a check that found no connection', PERSON('B'), 200, null, { 'tabulaEvents.assignedSession.v1': { mark: sessionMarkOf(PERSON('B').json) } }]]) {
  test(`Speech Events, My rounds sees that the session changed (${name}): AI is off at once`, { timeout: 60000 }, async () => {
    const asked = [], held = [], { storage } = eventsSeed();
    let changed = false;
    const { context, page, errors } = await open('events', { storage: { ...storage, 'tabulaEvents.assignedMeet.v1': { meetId: 'meet-0001' }, ...kept }, clock: true, caps: (r) => { asked.push(1); return changed ? held.push(r) : r.fulfill({ json: eventsRecord() }); } });
    try {
      await context.route('**/js/assigned-flags.js', (r) => r.fulfill({ contentType: 'text/javascript', body: readFileSync(join(built.events, 'js/assigned-flags.js'), 'utf8').replace('ASSIGNED_ROUNDS_ON = false', 'ASSIGNED_ROUNDS_ON = true') }));
      await context.route('**/api/v1/me/profile*', (r) => changed ? r.fulfill(next) : first ? r.fulfill(first) : r.abort());
      await page.reload();
      await page.locator('#nav-meet').waitFor();
      await page.evaluate(() => { location.hash = '#/settings/ai'; });
      await page.waitForFunction(() => /\bAI\b/.test(document.querySelector('#screen').innerText));
      await page.waitForTimeout(300);
      const before = asked.length;
      if (first?.json.account_mark) { // the same person again: AI stays on and nothing is asked
        await page.clock.fastForward(6000);
        await page.locator('#nav-meet').click();
        await page.waitForTimeout(300);
        assert.equal(asked.length, before);
        await page.evaluate(() => { location.hash = '#/settings/ai'; });
        await page.waitForFunction(() => /\bAI\b/.test(document.querySelector('#screen').innerText));
      }
      changed = true;
      await page.clock.fastForward(6000); // less than a minute: the AI part does not ask by itself yet
      await page.locator('#nav-meet').click();
      assert.ok(await count(asked, before + 1) > before, 'the page asks again for the person who is here now');
      await page.evaluate(() => { location.hash = '#/settings/ai'; });
      await page.waitForTimeout(300);
      assert.deepEqual(await aiWords(page), [], 'AI is closed before the new answer is here');
      for (const r of held) await (asks === 401 ? r.fulfill({ status: 401, json: {} }) : r.fulfill({ json: eventsRecord() })).catch(() => {});
      if (asks === 200) await page.waitForFunction(() => /\bAI\b/.test(document.querySelector('#screen').innerText));
      else { await page.waitForTimeout(300); assert.deepEqual(await aiWords(page), []); }
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
}

// WHY: the answer belongs to one person and one round. When either changes, a judge's words must not go out under the old
// yes while the page waits for the new answer.
const SCHOOL = 'school_12345678';
const profileOf = (displayName, programs) => ({ displayName, paradigm: '', programs });
const JUDGE = [{ id: SCHOOL, name: 'Example School', role: 'judge' }];
async function allowed(fn, { programs = JUDGE, clock = false, record = () => debateRecord() } = {}) {
  const state = { profile: { json: profileOf('Judge A', programs) }, caps: { json: record() }, asked: [], calls: [] };
  const d = await open('debate', { caps: (r) => { state.asked.push(r.request().url()); return state.caps ? r.fulfill(state.caps) : undefined; }, storage: DEBATE_SEED(), clock });
  try {
    await d.context.route('**/api/v1/me/profile*', (r) => r.fulfill(state.profile));
    await d.context.route('https://api.openai.com/**', (r) => { state.calls.push(r.request().method()); return r.fulfill({ json: {}, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } }); });
    await d.page.reload(); await d.page.locator('#start-flow').click(); await d.page.evaluate(() => acctBoot);
    assert.equal(await d.page.evaluate(() => can('analysis')), true, 'AI is on at first');
    await fn(d.page, state);
    assert.deepEqual(d.errors, []);
  } finally { await d.context.close(); }
}
async function closed(page, state, why) {
  assert.equal(await page.evaluate(() => AI_DOOR.allows({ feature: 'any', own: false })), false, why + ': the door');
  const calls = state.calls.length;
  await page.evaluate(() => { window.__heard.length = 0; });
  assert.deepEqual(await pushDebate(page), [], why + ': no microphone or speech service');
  assert.equal(state.calls.length, calls, why + ': no request');
  await page.evaluate(() => showTab('analysis'));
  assert.deepEqual(await aiWords(page), [], why + ': no AI word');
}
test('Debate, "Judging for" changes: AI is off until the answer for that school is here', { timeout: 60000 }, () => allowed(async (page, state) => {
  state.caps = null;
  await page.evaluate(() => showTab('setup'));
  await page.locator('select[data-judging]:visible').first().selectOption(SCHOOL);
  await closed(page, state, 'the new answer is on its way');
}));
test('Debate, the session ended elsewhere and a save says so: AI is off at once', { timeout: 60000 }, () => allowed(async (page, state) => {
  state.profile = { status: 401, json: {} };
  await page.evaluate(() => putParadigm('My paradigm'));
  await closed(page, state, 'signed out');
}));
// WHY: a judge who reads "You are signed out" must not have AI still running on the old session's yes.
test('Debate, the practice send sheet or the limits call says signed out: AI is off at once', { timeout: 60000 }, () => allowed(async (page, state) => {
  for (const call of ["slotCall('open', { code: 'ABCD2345' })", 'refreshLimits()']) {
    state.caps = { json: debateRecord(call.startsWith('refresh') ? { account: { hosted: true, balance: null } } : {}) };
    await page.evaluate(() => refreshCaps(R.programId));
    if (!call.startsWith('refresh')) assert.equal(await page.evaluate(() => can('analysis')), true);
    state.caps = null;
    await page.evaluate((c) => { (0, eval)(c); }, call);
    await page.waitForFunction(() => !can('analysis'));
    await closed(page, state, call);
  }
}));
// WHY: a judge's words must not leave in the moment before the page has drawn that AI is off.
test('Debate, the door asks the live rule itself, also when the drawn page is behind', { timeout: 60000 }, () => allowed(async (page, state) => {
  await page.evaluate((id) => { R.programId = id; }, SCHOOL); // nothing redrew: the drawn gate still says yes
  assert.equal(await page.evaluate(() => capsGate.mode), 'record');
  assert.equal(await page.evaluate(() => AI_DOOR.allows({ feature: 'any', own: false })), false);
  await page.evaluate(() => callAI({ feature: 'analysis', system: 's', prompt: 'p', schema: { type: 'object', properties: {} } }).catch(() => {}));
  assert.deepEqual(state.calls, []);
}));
test('Debate, another person signed in: the first one\'s answer is not used', { timeout: 60000 }, () => allowed(async (page, state) => {
  state.profile = { json: profileOf('Judge B', JUDGE) }; state.caps = null;
  await page.evaluate(() => { refreshProfile(); });
  await page.waitForFunction(() => acctProfile && acctProfile.displayName === 'Judge B');
  await closed(page, state, 'the second person has no answer yet');
}));
test('Debate, the school left the account: its answer ends, and the page asks for the judge\'s own round', { timeout: 60000 }, () => allowed(async (page, state) => {
  await page.evaluate(() => showTab('setup'));
  state.caps = { json: debateRecord({ subject: { role: 'judge', programId: SCHOOL, managed: false } }) };
  await page.locator('select[data-judging]:visible').first().selectOption(SCHOOL);
  await page.waitForFunction(() => can('analysis'));
  state.profile = { json: profileOf('Judge A', []) }; state.caps = null;
  const asked = state.asked.length;
  await page.evaluate(() => putParadigm('My paradigm'));
  assert.equal(await count(state.asked, asked + 1), asked + 1, 'it asks again');
  assert.doesNotMatch(state.asked.at(-1), /programId=school/);
  await closed(page, state, 'the own round has no answer yet');
}));
// WHY: a laptop with a wrong clock gets answers that look run out. Asking again at once, without end, would drain it in a
// round and load the server.
test('both apps: an answer that has run out when it comes, or lives very short, is not asked again in a loop', { timeout: 90000 }, async () => {
  for (const [app, record] of [['debate', debateRecord], ['events', eventsRecord]]) for (const life of [-3600e3, undefined, 50]) {
    let asked = 0;
    const { context, page } = await open(app, { storage: {}, caps: (r) => { asked++; return r.fulfill({ json: record({ expiresAt: life === undefined ? undefined : Date.now() + life }) }); } });
    try {
      await page.waitForTimeout(1500);
      assert.ok(asked >= 1 && asked <= 2, app + ' ' + life + ': ' + asked + ' questions');
    } finally { await context.close(); }
  }
});
// WHY: a laptop corrects its clock now and then. A judge's microphone must still stop when the answer runs out.
test('Debate, the clock was set back a little before the answer runs out: the recording still stops', { timeout: 60000 }, () => allowed(async (page, state) => {
  await page.evaluate(() => { S.trEngine = 'browser'; });
  await page.locator('#t-start').click();
  await page.waitForFunction(() => window.__heard.includes('speech'));
  state.caps = null;
  await page.evaluate(() => { const now = Date.now; Date.now = () => now() - 5000; });
  await page.clock.fastForward(61000);
  assert.equal(await page.evaluate(() => recWanted), true, 'not run out yet');
  await page.clock.fastForward(8000);
  await page.waitForFunction(() => !recWanted);
  await closed(page, state, 'the answer ran out');
}, { clock: true, record: () => debateRecord({ expiresAt: Date.now() + 60000 }) }));
test('Debate, the answer runs out during a recording: the recording stops and the page asks again', { timeout: 60000 }, () => allowed(async (page, state) => {
  await page.evaluate(() => { S.trEngine = 'browser'; });
  await page.locator('#t-start').click();
  await page.waitForFunction(() => window.__heard.includes('speech'));
  state.caps = null;
  const asked = state.asked.length;
  await page.clock.fastForward(61000);
  await page.waitForFunction(() => !recWanted);
  assert.equal(await page.evaluate(() => window.__heard.includes('speech aborted')), true, 'words the speech service still holds are dropped');
  assert.equal(await page.evaluate(() => window.__heard.at(-1)), 'speech stopped');
  assert.equal(await count(state.asked, asked + 1), asked + 1);
  await closed(page, state, 'the answer ran out');
}, { clock: true, record: () => debateRecord({ expiresAt: Date.now() + 60000 }) }));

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
      await page.evaluate(() => showTab('log')); // the row is on History
      assert.equal(await page.locator('#backup-card').isVisible(), true);
      assert.equal(await page.locator('#backup-keys-row').isVisible(), false);
      assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('policyJudge.keys.v1') || '{}')), {});
      assert.equal(await page.evaluate(() => R.transcripts['1AC']), 'SAVED WORDS');
      assert.deepEqual(aiRequests(requests), []); assert.deepEqual(errors, []);
    } finally { await context.close(); }
  }
});
// WHY: a judge with nothing saved should not meet a choice about keys, transcripts or AI notes in the backup, the print
// dialog or the page tours.
test('Debate with AI off and nothing saved: backup, print and tours name no AI', { timeout: 60000 }, async () => {
  for (const width of [375, 1280]) {
    const { context, page, errors } = await open('debate', { caps: answer(401, {}), storage: { 'policyJudge.settings.v1': { setupDone: true, tourOffered: true } }, width, signedIn: false });
    try {
      await page.locator('#start-flow').click();
      await page.evaluate(() => showTab('log'));
      assert.equal(await page.locator('#backup-card').isVisible(), true);
      for (const id of ['#backup-keys-row']) assert.equal(await page.locator(id).isVisible(), false, id);
      await page.evaluate(() => { showTab('ballot'); openPrintDialog(); });
      await page.locator('#print-go').waitFor();
      for (const id of ['#print-tr', '#print-ai']) assert.equal(await page.locator(id).isVisible(), false, id);
      assert.deepEqual(await aiWords(page), []);
      const words = await page.evaluate(() => Object.values(TOURS.TOURS).flatMap((t) => L.visibleTourSteps(t.steps, () => false)).map((s) => s.title + ' ' + s.body).join('\n'));
      assert.doesNotMatch(words, new RegExp(WORDS.source, 'i'));
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  }
});
// WHY: weak Wi-Fi drops and returns during a speech. If that moves the cursor, the judge's words are lost, and a space
// bar press lands on the page and pauses the speech clock.
for (const [who, signedIn, answers, round] of [['no account', false, answer(401, {})], ['AI allowed', true, 'yes'],
  ['AI allowed, an older round saved on the AI flow', true, 'yes', { flowView: 'ai', aiFlows: [{ name: 'Case', cells: { 0: 'An older point' } }] }]]) {
  test('Debate, the connection drops and returns while the judge types (' + who + '): cursor, words and clock stay', { timeout: 90000 }, async () => {
    const { context, page, errors } = await open('debate', { caps: (r) => (answers === 'yes' ? r.fulfill({ json: debateRecord() }) : answers(r)), storage: signedIn ? { ...DEBATE_SEED(), ...(round && { 'policyJudge.round.v1': round }) } : { 'policyJudge.settings.v1': { setupDone: true, tourOffered: true } }, signedIn });
    try {
      if (!round) await page.locator('#start-flow').click();
      await page.evaluate(() => acctBoot);
      assert.equal(await page.evaluate(() => can('aiFlow')), signedIn);
      await page.locator('#t-start').click();
      if (round) { // it opens with the connection down, and AI comes back while the judge types
        await page.evaluate(() => dispatchEvent(new Event('offline')));
        await page.evaluate(() => { R.flowView = 'ai'; });
        await page.locator('#tab-flow').getByRole('button', { name: /entry/i }).first().click();
      }
      const box = page.locator('#tab-flow textarea:visible').first();
      await box.click(); await page.keyboard.type('No impact');
      let text = 'No impact';
      for (const event of round ? ['online', 'offline', 'tab return', 'a failed answer'] : ['offline', 'online', 'tab return', 'a failed answer']) {
        await page.evaluate((e) => {
          if (e === 'tab return') { acctCheckedAt = 0; document.dispatchEvent(new Event('visibilitychange')); }
          else if (e === 'a failed answer') clearCaps();
          else dispatchEvent(new Event(e));
        }, event);
        await page.waitForTimeout(300);
        await page.keyboard.type(' or x'); text += ' or x';
        assert.equal(await page.evaluate(() => document.activeElement.value), text, event);
        assert.equal(await page.evaluate(() => Boolean(R.run)), true, event + ': the clock runs');
        // The AI parts of the flow go at once all the same.
        if (event === 'offline') assert.deepEqual(await page.locator('#flow-tabs [data-view="ai"]:visible, #ai-flow-status:visible, #flow-doc-ai:visible').count(), 0);
      }
      await page.waitForFunction((t) => JSON.stringify(R).includes(t), text);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
}
// WHY: one bad answer from the server must not end AI for the rest of the round for a judge who is allowed to use it.
test('both apps ask again after one failed check, and an old failure does not undo a newer yes', { timeout: 90000 }, async () => {
  let bad = false, asked = 0;
  const reply = (record) => (r) => { asked++; return bad ? r.fulfill({ status: 500, json: {} }) : r.fulfill({ json: record() }); };
  const d = await open('debate', { caps: reply(debateRecord), storage: DEBATE_SEED(), clock: true });
  try {
    await d.page.evaluate(() => acctBoot); assert.equal(await d.page.evaluate(() => can('analysis')), true);
    bad = true; await d.page.clock.fastForward(5 * 60000 + 1000);
    await d.page.waitForFunction(() => !can('analysis'));
    bad = false; await d.page.clock.fastForward(5 * 60000 + 1000);
    await d.page.waitForFunction(() => can('analysis'));
    // The first profile question answers last, with an error.
    let late, first = true;
    await d.context.route('**/api/v1/me/profile*', (r) => { if (first) { first = false; late = r; return undefined; } return r.fulfill({ json: { displayName: 'Test Judge', paradigm: '', programs: [] } }); });
    await d.page.evaluate(() => { window.__old = refreshProfile(); });
    while (!late) await d.page.waitForTimeout(20);
    await d.page.evaluate(() => refreshProfile());
    await late.fulfill({ status: 500, json: {} }); await d.page.evaluate(() => window.__old);
    assert.equal(await d.page.evaluate(() => can('analysis')), true, 'the newer yes stays');
  } finally { await d.context.close(); }
  const { storage } = eventsSeed();
  asked = 0;
  const e = await open('events', { caps: reply(eventsRecord), storage, clock: true });
  try {
    assert.equal(await count({ get length() { return asked; } }, 1), 1);
    bad = true; await e.page.clock.fastForward(5 * 60000 + 1000);
    assert.equal(await count({ get length() { return asked; } }, 2), 2);
    bad = false; await e.page.waitForTimeout(200); await e.page.clock.fastForward(5 * 60000 + 1000);
    assert.equal(await count({ get length() { return asked; } }, 3), 3, 'it asks again after the failure');
  } finally { await e.context.close(); }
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

// ----- The round's school ("Judging for") -----
// A round keeps the school it was judged for, or the school's AI rule no longer counts. When the page does not know the
// school, AI is off; it never becomes the judge's own round.
const TEAM = 'school_team01', OTHER_TEAM = 'school_other1';
const member = (...ids) => ({ displayName: 'Test Judge', paradigm: '', programs: ids.map((id) => ({ id, name: id === TEAM ? 'North High' : 'South High', role: 'judge' })) });
// The server: it answers for the person who is signed in now (state.profile), and says yes to AI for every round it knows.
async function openTeamRound(t, state, storage = DEBATE_SEED()) {
  const asked = [];
  const o = await open('debate', { storage, signedIn: !state.wait, caps: (r) => {
    asked.push(r.request().url());
    const id = new URL(r.request().url()).searchParams.get('programId');
    if (!state.profile) return r.fulfill({ status: 401, json: {} });
    if (id && !state.profile.programs.some((p) => p.id === id)) return r.fulfill({ status: 403, json: { error: 'not_member' } });
    return r.fulfill({ json: debateRecord({ subject: { role: 'judge', programId: id, managed: false }, ...state.record }) });
  } });
  t.after(() => o.context.close());
  await o.context.unroute('**/api/v1/me/profile*');
  await o.context.route('**/api/v1/me/profile*', async (r) => { if (state.wait) await state.wait; return state.profile ? r.fulfill({ json: state.profile }) : r.fulfill({ status: 401, json: {} }); });
  if (state.limits) await o.context.route(/\/api\/v1\/[^?]*limits/, (r) => r.fulfill(state.limits));
  if (!state.wait) await o.page.evaluate(() => refreshProfile());
  return { ...o, asked };
}
const roundNow = (page) => page.evaluate(() => ({ school: R.programId, saved: JSON.parse(localStorage.getItem('policyJudge.round.v1')).programId, ai: can('liveEval'), door: AI_DOOR.allows({ feature: 'liveEval', own: true }) }));
const speak = (page) => page.evaluate(() => { R.timeLeft = { '1AC': 100 }; R.started = true; save(); });
const sees = (page) => page.evaluate(() => [R.programId, can('liveEval'), schoolNow()]);
const signIn = async (page, state, profile) => { state.profile = profile; await page.evaluate(() => refreshProfile()); };

// Why: a session that ended in the middle of a round took the school off the round, so the school's AI rule no longer counted.
test('signed out in the middle of a round: the round keeps its school, and AI is on again only for a member', { timeout: 60000 }, async (t) => {
  const state = { profile: member(TEAM) };
  const { page, errors, asked } = await openTeamRound(t, state, { ...DEBATE_SEED(), 'tabula.judgingFor.v1': TEAM });
  assert.deepEqual(await roundNow(page), { school: TEAM, saved: TEAM, ai: true, door: true });
  await speak(page);
  state.profile = null; await page.evaluate(() => acctSignedOut());
  assert.deepEqual(await roundNow(page), { school: TEAM, saved: TEAM, ai: false, door: false });
  await page.reload(); await page.evaluate(() => acctBoot);
  assert.deepEqual(await roundNow(page), { school: TEAM, saved: TEAM, ai: false, door: false });
  // Someone else on a shared computer, with no school or with another one: no AI, one line why, and never their own round.
  for (const other of [member(), member(OTHER_TEAM)]) {
    asked.length = 0; await signIn(page, state, other);
    assert.deepEqual(await roundNow(page), { school: TEAM, saved: TEAM, ai: false, door: false });
    assert.deepEqual(asked, [], 'the page does not ask about AI for a round of its own');
    assert.equal(await page.locator('#judging-help').textContent(), 'This round is for a school that is not on this account, so AI is not available in it.');
    assert.equal(await page.locator('#judging-for').isHidden(), true);
  }
  await signIn(page, state, member(TEAM));
  assert.deepEqual(await roundNow(page), { school: TEAM, saved: TEAM, ai: true, door: true });
  assert.deepEqual(errors, []);
});

// Why: each of these ended with a school's round as somebody's own round, with AI on, or gave a round to another school.
test('the round keeps its school in every other way it could be lost', { timeout: 90000 }, async (t) => {
  const seed = { ...DEBATE_SEED(), 'tabula.judgingFor.v1': TEAM };
  await t.test('signed out before the first speech, then a judge with no school', async (t) => {
    const state = { profile: member(TEAM) }, { page } = await openTeamRound(t, state, seed);
    await signIn(page, state, null); await speak(page); await signIn(page, state, member());
    assert.deepEqual(await sees(page), [TEAM, false, 'notMember']);
    await signIn(page, state, member(TEAM)); assert.deepEqual(await sees(page), [TEAM, true, 'school']);
  });
  await t.test('a judge\'s own round is not given to the last school on the device', async (t) => {
    const state = { profile: member() }, { page } = await openTeamRound(t, state, seed);
    await speak(page); await signIn(page, state, member(TEAM)); await signIn(page, state, member());
    assert.deepEqual(await sees(page), [null, true, 'own']);
  });
  await t.test('Reset after work in the round', async (t) => {
    const state = { profile: member(TEAM) }, { page } = await openTeamRound(t, state, seed);
    await page.evaluate(() => { startSpeech(); R.transcripts['1AC'] = 'The plan solves.'; pauseSpeech(); resetSpeechClock(); });
    await signIn(page, state, null); await signIn(page, state, member());
    assert.deepEqual(await sees(page), [TEAM, false, 'notMember']);
  });
  await t.test('only a reason for decision, and no clock yet', async (t) => {
    const state = { profile: member(TEAM) }, { page } = await openTeamRound(t, state, seed);
    await page.evaluate(() => { R.ballot.rfd = 'Aff won the framework.'; save(); showTab('setup'); });
    for (const other of [member(), member(OTHER_TEAM)]) {
      await signIn(page, state, null); await signIn(page, state, other);
      assert.deepEqual(await sees(page), [TEAM, false, 'notMember']);
      assert.equal(await page.locator('[data-judging-set]:visible').count(), 0, 'nothing to choose in another judge\'s round');
    }
    await signIn(page, state, member(TEAM)); assert.deepEqual(await sees(page), [TEAM, true, 'school']);
    assert.equal(await page.locator('#judging-for').isEnabled(), true, 'the judge can still change it before the first speech');
  });
  await t.test('an own round with text and no clock yet stays the judge\'s own', async (t) => {
    const state = { profile: member() }, { page } = await openTeamRound(t, state, seed);
    await page.evaluate(() => { R.transcripts['1AC'] = 'The plan solves.'; save(); });
    await signIn(page, state, member(TEAM)); await signIn(page, state, member());
    assert.deepEqual(await sees(page), [null, true, 'own']);
  });
  await t.test('Reset in an empty round leaves the choice open, as before', async (t) => {
    const state = { profile: member(TEAM) }, { page } = await openTeamRound(t, state, seed);
    await page.evaluate(() => { startSpeech(); pauseSpeech(); resetSpeechClock(); renderJudging(); });
    assert.equal(await page.locator('#judging-for').isEnabled(), true);
  });
  await t.test('a waiting Home link does not change a started round', async (t) => {
    const state = { profile: member(TEAM) }, { page } = await openTeamRound(t, state, seed);
    await page.evaluate((id) => { requestedJudging = id; }, OTHER_TEAM);
    await speak(page); await signIn(page, state, member(TEAM, OTHER_TEAM));
    assert.deepEqual(await sees(page), [TEAM, true, 'school']);
  });
  await t.test('another tab ran the first speech', async (t) => {
    const state = { profile: member(TEAM) }, { page, context } = await openTeamRound(t, state, DEBATE_SEED());
    await page.evaluate(() => save());
    const two = await context.newPage(); await two.goto(HOST + '/'); await two.evaluate(() => acctBoot);
    await page.evaluate(async (id) => { chooseJudging(id); startSpeech(); await new Promise((ok) => setTimeout(ok, 20)); pauseSpeech(); }, TEAM); // the newer clock has a later time
    await two.waitForFunction(() => Object.keys(R.timeLeft).length > 0);
    assert.equal(await two.evaluate(() => { save(); return R.programId; }), TEAM);
    await two.waitForFunction(() => can('liveEval') && schoolNow() === 'school');
    await page.reload(); await page.evaluate(() => acctBoot);
    assert.deepEqual(await sees(page), [TEAM, true, 'school']);
  });
  await t.test('chosen in one tab, and the clock started in the other', async (t) => {
    const state = { profile: member(TEAM) }, { page, context } = await openTeamRound(t, state, DEBATE_SEED());
    await page.evaluate(() => save());
    const two = await context.newPage(); await two.goto(HOST + '/'); await two.evaluate(() => acctBoot);
    await page.evaluate((id) => chooseJudging(id), TEAM);
    await two.waitForFunction((id) => R.programId === id, TEAM);
    await two.evaluate(() => startSpeech());
    await page.waitForFunction(() => R.run);
    for (const p of [page, two]) assert.equal((await sees(p))[0], TEAM);
  });
  await t.test('AI ended for the round in one tab: it ends in the other tab too, and no save brings it back', async (t) => {
    const state = { profile: member(TEAM) }, { page, context } = await openTeamRound(t, state, DEBATE_SEED());
    await page.evaluate(() => chooseJudging('')); await speak(page);
    const two = await context.newPage(); await two.goto(HOST + '/'); await two.evaluate(() => acctBoot);
    assert.deepEqual(await sees(two), [null, true, 'own']);
    await page.evaluate(() => { R.schoolEnded = true; save(); clearCaps(); renderJudging(); }); // js/ai.js after school_round
    await two.waitForFunction(() => schoolNow() === 'ended' && !can('liveEval'));
    await two.evaluate(() => save()); await page.reload(); await page.evaluate(() => acctBoot);
    assert.deepEqual(await sees(page), [null, false, 'ended']);
  });
  await t.test('a tab with an older version of the app: its words stay, and so does the school', async (t) => {
    const state = { profile: member(TEAM) }, { page, context } = await openTeamRound(t, state, DEBATE_SEED());
    await page.evaluate((id) => { chooseJudging(id); R.schoolEnded = true; save(); }, TEAM);
    const old = await context.newPage(); await old.goto(HOST + '/no-such-page'); // same site, no app: it saves as an older version does
    await old.evaluate(() => { const k = 'policyJudge.round.v1', r = JSON.parse(localStorage.getItem(k)); for (const f of ['programKnown', 'programAt', 'programFixed', 'schoolEnded']) delete r[f]; localStorage.setItem(k, JSON.stringify({ ...r, programId: null, transcripts: { '1AC': 'Typed in the old tab.' }, timeLeft: { '1AC': 90 }, savedAt: Date.now() + 5 })); });
    await page.waitForFunction(() => R.timeLeft['1AC'] === 90);
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('policyJudge.round.v1')).schoolEnded === true);
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('policyJudge.round.v1')));
    assert.deepEqual([saved.programId, saved.schoolEnded, saved.transcripts['1AC']], [TEAM, true, 'Typed in the old tab.']);
    assert.equal(await page.evaluate(() => R.programId), TEAM);
  });
  await t.test('the device clock was set back: the last choice still counts', async (t) => {
    const state = { profile: member(TEAM, OTHER_TEAM) }, { page, context } = await openTeamRound(t, state, DEBATE_SEED());
    await page.evaluate((id) => { chooseJudging(id); R.programAt = Date.now() + 86400000; save(); }, TEAM);
    const two = await context.newPage(); await two.goto(HOST + '/'); await two.evaluate(() => acctBoot);
    await page.evaluate((id) => chooseJudging(id), OTHER_TEAM);
    await two.waitForFunction((id) => R.programId === id, OTHER_TEAM);
    await two.evaluate(() => { showTab('setup'); }); await page.evaluate(() => startSpeech());
    await two.waitForFunction(() => R.run);
    assert.equal(await two.locator('#judging-for').isDisabled(), true, 'the picker in the other tab is set too');
    for (const p of [page, two]) assert.equal((await sees(p))[0], OTHER_TEAM);
  });
  await t.test('the server goes on refusing: one line, not read again at every check, and gone when it says yes', async (t) => {
    let no = true; const state = { profile: member(TEAM, OTHER_TEAM) }, { page, context } = await openTeamRound(t, state, seed);
    await context.route('**/api/v1/me/capabilities*', (r) => (no ? r.fulfill({ status: 403, json: { error: 'not_member' } }) : r.fallback()));
    await page.evaluate(() => { showTab('setup'); return refreshCaps(R.programId); });
    await page.locator('#judging-for').selectOption(OTHER_TEAM);
    await page.evaluate(() => { window.__said = []; new MutationObserver(() => window.__said.push(document.querySelector('#judging-help').textContent)).observe(document.querySelector('#judging-help'), { childList: true }); });
    await page.evaluate(() => refreshProfile()); await page.evaluate(() => refreshProfile());
    assert.deepEqual(await page.evaluate(() => window.__said), []);
    assert.equal(await page.locator('#judging-for').inputValue(), OTHER_TEAM, 'the choice before its button stays');
    await page.evaluate(() => startSpeech());
    assert.equal(await page.locator('#judging-for + [data-judging-set]').isHidden(), true, 'a speech runs: nothing to choose any more');
    assert.deepEqual(await sees(page), [TEAM, false, 'notMember']);
    no = false; await page.evaluate(() => refreshProfile());
    assert.deepEqual(await sees(page), [TEAM, true, 'school']);
  });
  await t.test('the server refuses the school before the first speech: the judge chooses again', async (t) => {
    const state = { profile: member(TEAM, OTHER_TEAM) }, { page, context, asked } = await openTeamRound(t, state, seed);
    await context.route('**/api/v1/me/capabilities*', (r) => { asked.push(r.request().url()); return new URL(r.request().url()).searchParams.get('programId') === TEAM ? r.fulfill({ status: 403, json: { error: 'not_member' } }) : r.fallback(); });
    asked.length = 0; await page.evaluate(() => { showTab('setup'); return refreshCaps(R.programId); });
    assert.deepEqual(await sees(page), [TEAM, false, 'notMember']); assert.equal(asked.length, 1);
    await page.locator('#judging-for').selectOption(OTHER_TEAM); await page.locator('#judging-for + [data-judging-set]').click();
    await page.waitForFunction(() => can('liveEval'));
    assert.deepEqual(await sees(page), [OTHER_TEAM, true, 'school']);
  });
});

// Why: the server can know that a judge left the school before the page does; the round then became the judge's own.
test('the server says the judge is not in the school of a started round: AI is off and the round keeps its school', { timeout: 60000 }, async (t) => {
  const state = { profile: member(TEAM) };
  const { page } = await openTeamRound(t, state, { ...DEBATE_SEED(), 'tabula.judgingFor.v1': TEAM });
  await speak(page);
  await page.context().unroute('**/api/v1/me/capabilities*'); let asked = 0;
  await page.context().route('**/api/v1/me/capabilities*', (r) => { asked++; return r.fulfill({ status: 403, json: { error: 'not_member' } }); });
  await page.evaluate(() => refreshCaps(R.programId)); await page.waitForTimeout(200);
  assert.deepEqual(await roundNow(page), { school: TEAM, saved: TEAM, ai: false, door: false });
  assert.equal(asked, 1, 'asked once, not in a loop and not about an own round');
});

// Why: a judge who left the school in the middle of a round got the round as "Just me", with AI on.
test('the judge leaves the school in the middle of a round: the round keeps it, AI is off, and one line says why', { timeout: 60000 }, async (t) => {
  const state = { profile: member(TEAM, OTHER_TEAM) };
  const { page, asked } = await openTeamRound(t, state, { ...DEBATE_SEED(), 'tabula.judgingFor.v1': TEAM });
  await speak(page); asked.length = 0;
  await signIn(page, state, member(OTHER_TEAM)); // the next profile read no longer has the school
  assert.deepEqual(await roundNow(page), { school: TEAM, saved: TEAM, ai: false, door: false });
  assert.deepEqual(asked, [], 'no question for another school or an own round');
  assert.equal(await page.locator('#judging-help').textContent(), 'This round is for a school that is not on this account, so AI is not available in it.');
});

// Why: a refused call sent again without the school would be the judge's own call, outside the school's AI rule.
test('the server refuses an AI call for the round\'s school: the call is not sent again, also not with the own key', { timeout: 60000 }, async (t) => {
  // The school pays, so the call goes to this site although a key is saved on the device.
  const state = { profile: member(TEAM), record: { features: { liveEval: { payer: 'program' }, analysis: { payer: 'program' } } } };
  const seed = DEBATE_SEED(); Object.assign(seed['policyJudge.settings.v1'], { autoEval: false, autoBallot: false, liveFlow: false }); // only the call below
  state.limits = { status: 500, json: {} }; // the round limits read: a 401 would mean signed out
  const { page, context, requests, asked } = await openTeamRound(t, state, { ...seed, 'tabula.judgingFor.v1': TEAM });
  const sent = [];
  await context.route('**/api/v1/ai/**', (r) => { if (r.request().method() !== 'POST') return r.fallback(); sent.push(r.request().postDataJSON().programId); return r.fulfill({ status: 403, json: { error: 'not_member' } }); });
  await speak(page); asked.length = 0; requests.length = 0;
  const why = await page.evaluate(() => { R.transcripts['1AC'] = 'The plan solves.'; return callAI({ feature: 'liveEval', system: 's', prompt: 'p', schema: null, hosted: { job: 'eval' } }).then(() => 'no error', (e) => [e.hosted, e.fallback, e.retryable, e.message]); });
  assert.deepEqual(why, ['notMember', false, false, 'AI did not run: the school this round is for is not on this account.']);
  assert.deepEqual(await roundNow(page), { school: TEAM, saved: TEAM, ai: false, door: false });
  assert.equal(await page.evaluate(() => capsGate.mode), 'none', 'the drawn page shows no AI either');
  await page.waitForTimeout(300);
  assert.deepEqual(sent, [TEAM], 'one call, with the school');
  // CHANGED: because a late question about the limits of the round counted as a second call at times. It is no AI call; the next test leaves it out too. Old line:
  // assert.equal(aiRequests(requests).length, 1, 'and none to another AI service');
  assert.equal(aiRequests(requests).filter((u) => !u.includes('/limits')).length, 1, 'and none to another AI service');
  assert.deepEqual(asked, [], 'no new question for an own round');
});

// Why: a school's round must not go on as the judge's own because this copy of the app does not have the school.
test('the server says that it is a school\'s round: AI is off for the round, also after a reload, and nothing is sent again', { timeout: 60000 }, async (t) => {
  const state = { profile: member(TEAM), limits: { status: 500, json: {} }, record: { account: { plan: 'free', hosted: true } } };
  const seed = DEBATE_SEED(); Object.assign(seed['policyJudge.settings.v1'], { autoEval: false, autoBallot: false, liveFlow: false });
  const { page, context, requests } = await openTeamRound(t, state, seed);
  let sent = 0;
  await context.route('**/api/v1/ai/**', async (r) => { if (r.request().method() !== 'POST') return r.fallback(); sent++; await new Promise((ok) => setTimeout(ok, 100)); return r.fulfill({ status: 403, json: { error: 'school_round' } }); });
  await page.evaluate(() => { chooseJudging(''); R.aiConsent = 'yes'; }); await speak(page); requests.length = 0; // the judge said yes to a round of AI
  // The sides are swapped while the call runs: it is still the same round.
  const why = await page.evaluate(() => { R.transcripts['1AC'] = 'The plan solves.'; setTimeout(() => { R = L.swapSides(R); }, 0); return callHosted({ job: 'eval', extra: {}, feature: 'liveEval' }).then(() => 'no error', (e) => [e.hosted, e.fallback, e.retryable, e.message]); });
  assert.deepEqual(why, ['schoolRound', false, false, 'AI has ended for this round. The clock, flow and ballot keep working.']);
  assert.equal(sent, 1); assert.equal(aiRequests(requests).filter((u) => !u.includes('/limits')).length, 1, 'no other AI service');
  for (const step of ['now', 'after a reload']) {
    if (step !== 'now') { await page.reload(); await page.evaluate(() => acctBoot); }
    assert.deepEqual(await sees(page), [null, false, 'ended'], step);
    assert.equal(await page.locator('#judging-help').textContent(), 'AI has ended for this round. The clock, flow and ballot keep working.');
  }
});

// Why: a round file lost its school on opening, so saving and opening a round was a way around the school's AI rule.
test('a round file keeps its school: AI for a member, none for others, and no school in the file is as before', { timeout: 90000 }, async (t) => {
  for (const [name, school, started, who, want] of [
    ['a member', TEAM, true, member(TEAM), { school: TEAM, ai: true }], ['a member, before the first speech', TEAM, false, member(TEAM), { school: TEAM, ai: true }],
    ['not a member', TEAM, true, member(OTHER_TEAM), { school: TEAM, ai: false }], ['not a member, before the first speech', TEAM, false, member(), { school: TEAM, ai: false }],
    ['no school in the file', null, true, member(TEAM), { school: null, ai: true }],
  ]) {
    const state = { profile: who };
    const { page } = await openTeamRound(t, state);
    const file = await page.evaluate(([id, on]) => { const r = { ...R, programId: id, timeLeft: on ? { '1AC': 100 } : {}, started: true }; delete r.programKnown; return JSON.stringify(L.buildRoundFile(r, [])); }, [school, started]);
    await Promise.all([page.waitForEvent('load'), page.locator('#round-open').setInputFiles({ name: 'round.tab', mimeType: 'application/json', buffer: Buffer.from(file) })]);
    await page.evaluate(() => acctBoot);
    const now = await roundNow(page);
    assert.deepEqual({ school: now.school, ai: now.ai }, want, name); assert.equal(now.door, want.ai, name);
  }
});

// Why: on a new device the first speech can start before the account answers; the round was then "Just me" for good.
test('a first speech before the first answer about the account: AI waits until the judge chooses', { timeout: 60000 }, async (t) => {
  let go; const state = { profile: member(TEAM), wait: new Promise((ok) => { go = ok; }) };
  const { page, asked } = await openTeamRound(t, state, DEBATE_SEED());
  await page.reload(); await speak(page); asked.length = 0;
  go(); await page.evaluate(() => acctBoot);
  assert.deepEqual(await roundNow(page), { school: null, saved: null, ai: false, door: false });
  assert.deepEqual(asked, [], 'no question for an own round');
  const pick = page.locator('#judging-for');
  assert.equal(await pick.isEnabled(), true);
  assert.equal(await page.locator('#judging-help').textContent(), 'Choose who you judge this round for. Until then AI is not available in it.');
  // With the keyboard: an arrow key changes a closed list at once, so the choice counts only with the button.
  await page.evaluate(() => showTab('setup')); await pick.focus(); await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown');
  assert.deepEqual(await roundNow(page), { school: null, saved: null, ai: false, door: false });
  await page.evaluate(() => renderJudging());
  await pick.selectOption(TEAM); await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Use for this round');
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'judging-help', 'focus goes to the line that says it is set');
  await page.waitForFunction(() => can('liveEval'));
  assert.equal((await roundNow(page)).school, TEAM);
  assert.equal(await pick.isDisabled(), true, 'the choice is made once');
});
