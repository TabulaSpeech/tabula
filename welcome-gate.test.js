// The first-time welcome and hosted plans (staging QA 2026-11-22, finding 3): a signed-in paid judge got the "Connect
// an AI key" welcome, because the welcome read a stub (hasHostedPlan() was always false) and opened before the
// capabilities answer came back. Spec: docs/design/SPEC.md 2.1 (Q11). Run with: node --test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const L = require('./logic.js');
const { fnSource } = require('./test-fn-source.js');

const read = (f) => fs.readFileSync(path.join(__dirname, f), 'utf8');
const PROG = 'prog_lincoln01';

// A capability record (the server's v2 shape) for a round judged for PROG. hosted: the account's own credits.
function record(features, hosted) {
  return L.parseCaps({
    v: 2, product: 'debate', edition: 'judge', aiSetup: true,
    subject: { role: 'judge', programId: PROG, managed: false },
    features, account: { plan: hosted ? 'paid' : 'free', hosted: Boolean(hosted) },
    issuedAt: 1, expiresAt: Date.now() + 3600e3,
  });
}
// CHANGED: a record opens the gate only when the server gave it now (live: true); no record means AI is off, not the solo app.
const gate = (rec, programId = PROG) => L.gateFor({ record: rec, live: true, now: Date.now(), programId });
const ALL_SELF = { aiFlow: { payer: 'self' }, liveEval: { payer: 'self' }, analysis: { payer: 'self' }, ballotDraft: { payer: 'self' } };
const ALL_SCHOOL = { aiFlow: { payer: 'program' }, liveEval: { payer: 'program' }, analysis: { payer: 'program' }, ballotDraft: { payer: 'program' } };

// ---------- the pure rule ----------

// Why: a paid judge who is shown the key welcome thinks they bought nothing and may paste a key they do not need.
test('hasHostedPlan: true for a paid account and for a school that pays; false with no record or a free account', () => {
  assert.equal(L.hasHostedPlan(gate(record(ALL_SELF, true))), true, 'own credits (plan paid, hosted true)');
  assert.equal(L.hasHostedPlan(gate(record(ALL_SCHOOL, false))), true, 'the school pays');
  assert.equal(L.hasHostedPlan(gate(record(ALL_SELF, false))), false, 'a free account still sets up its own AI');
  assert.equal(L.hasHostedPlan(gate(null, null)), false, 'no record: AI is off');
  assert.equal(L.hasHostedPlan(null), false);
});

// Why: the paid judge from the QA report (capabilities 200, plan paid, hosted true) must start with no welcome at all.
test('shouldShowWelcome with the real gate: a paid judge on a new device gets no welcome; a free judge still does', () => {
  assert.equal(L.shouldShowWelcome({ setupDone: false, hostedPlan: L.hasHostedPlan(gate(record(ALL_SELF, true))) }), false);
  assert.equal(L.shouldShowWelcome({ setupDone: false, hostedPlan: L.hasHostedPlan(gate(record(ALL_SELF, false))) }), true);
  assert.equal(L.shouldShowWelcome({ setupDone: false, hostedPlan: L.hasHostedPlan(gate(null, null)) }), true);
});

// ---------- the start-up timing (js/help.js welcomeWhenKnown), run with stubs ----------
// A page world: the record starts as the first paint saw it (no cache: none), the account check may change it.
// CHANGED: the world takes the record, not a ready-made gate, and runs the real capsGateNow (js/caps.js) with the real
// first-start settings, where the "AI tools" switch is off. (Was: world(gate) set capsGate by hand to a gate that this
// default state never makes, so a judge with a plan passed here and still got the welcome in the app.)
function world(first, round = { programId: PROG }) {
  const out = { opened: 0, noted: 0, saved: 0, button: { hidden: false } };
  const S = { setupDone: false, ...L.aiToolsSettings({}) };
  out.S = S;
  const env = {
    schoolAllowsAI: () => true, // CHANGED: the gate asks it too; this judge is in the round's school
    L, S, R: round, capsOff: false, demoOn: false, navigator: { onLine: true }, capsFixture: null, store: { get: (k, d) => d }, $: (sel) => (sel === '#show-welcome' ? out.button : null),
    saveSettings: () => { out.saved++; },
    openWelcome: (signedOut) => { out.opened++; out.signedOut = signedOut; }, maybeD2Note: () => { out.noted++; },
    // CHANGED: welcomeWhenKnown also offers the one-time AI tools note before the D2 note; here there is none to show.
    maybeAiToolsNote: async () => {},
    acctOut: false, // what js/account.js knows: false = not known to be signed out
  };
  const src = 'async ' + fnSource(read('js/help.js'), 'welcomeWhenKnown');
  const run = new Function(...Object.keys(env), 'capsRecord', 'let capsGate;\n' + fnSource(read('js/caps.js'), 'aiSettings') + '\n' + fnSource(read('js/caps.js'), 'capsGateNow')
    + '\ncapsGate = capsGateNow();\nreturn [' + src + ', (r) => { capsRecord = r; capsGate = capsGateNow(); }, () => capsGate];');
  const [welcomeWhenKnown, setRecord, gateNow] = run(...Object.values(env), first);
  return { out, welcomeWhenKnown, setRecord, gateNow };
}
const flush = () => new Promise((r) => setImmediate(r));

// Why: capabilities arrive after the first paint; opening at once flashed the key welcome at a paid judge.
test('welcomeWhenKnown waits for the account check, and a paid answer means no welcome', async () => {
  const w = world(null);
  let answer;
  const settled = new Promise((r) => { answer = r; });
  const done = w.welcomeWhenKnown(settled);
  await flush();
  assert.equal(w.out.opened, 0, 'nothing opens before the account check answers');
  w.setRecord(record(ALL_SELF, true));
  assert.equal(w.gateNow().mode, 'none', 'the switch is off, so the gate itself shows no AI');
  answer();
  await done;
  assert.equal(w.out.opened, 0, 'a paid judge never sees the key welcome');
  assert.equal(w.out.noted, 1, 'the one-time AI note path runs instead');
});

// Why: a free or signed-out judge must still get the welcome, or they never learn AI is optional (spec 2.1).
test('welcomeWhenKnown opens the welcome for a free judge once the check answers', async () => {
  const w = world(null);
  await w.welcomeWhenKnown(Promise.resolve());
  assert.equal(w.out.opened, 1);
});

// Why: if a paid judge's cached record later expires offline, an unset setupDone would pop the first-run welcome
// mid-season, and the "show again" button would offer a key setup they do not need (spec 2.1).
test('welcomeWhenKnown with a plan sets setupDone and hides "Show the first-time setup again"', async () => {
  const w = world(record(ALL_SELF, true));
  await w.welcomeWhenKnown(Promise.resolve());
  assert.equal(w.out.S.setupDone, true);
  assert.equal(w.out.saved, 1);
  assert.equal(w.out.button.hidden, true);
  const free = world(null);
  await free.welcomeWhenKnown(Promise.resolve());
  assert.equal(free.out.button.hidden, false, 'a free judge keeps the button');
  assert.equal(free.out.S.setupDone, false, 'the welcome itself sets it when the judge picks a choice');
});

// Why: the welcome waits on the account check with no timer of its own, so that check must always end, or a free
// judge offline would never see the welcome.
test('the account check always ends: both start-up fetches have a timeout and catch network errors', () => {
  const acct = fnSource(read('js/account.js'), 'refreshProfile');
  const caps = fnSource(read('js/caps.js'), 'refreshCaps');
  for (const src of [acct, caps]) {
    assert.match(src, /AbortSignal\.timeout\(\d+\)/);
    assert.match(src, /catch \{ out = \{ state: 'unknown' \}; \}/);
  }
});

// ---------- the wiring ----------

// Why: if the start-up check resolved before the capabilities answer, the welcome would still read the old gate.
test('the start-up account check resolves only after the capabilities answer, and app.js waits on it', () => {
  const acct = read('js/account.js');
  assert.match(fnSource(acct, 'refreshProfile'), /await refreshCaps\(/);
  assert.match(acct, /^const acctBoot = refreshProfile\(\);$/m);
  const app = read('app.js');
  assert.match(app, /welcomeWhenKnown\(acctBoot\)/);
  assert.doesNotMatch(app, /openWelcome\(\)/, 'app.js no longer opens the welcome before the answer');
});
