require('./core/ai-preferences.js');
// Tests for the hosted AI caller: AI features call the Tabula server (POST /api/v1/ai/<task>) when the account has
// hosted access. Spec: the server API's app client contract. Run with: node --test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const L = require('./logic.js');
const P = require('./providers.js');

const AI_SRC = ['js/ai.js', 'js/limits.js'].map((f) => fs.readFileSync(path.join(__dirname, f), 'utf8')).join('\n');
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

// A round with real student, team and tournament names. None of them may reach the server.
function round() {
  return {
    id: 'round-7f3a9c21', programId: PROG, tournament: 'Lincoln State Finals', roundName: 'Octos', judge: 'Pat Judge',
    topic: 'Resolved: the federal government should expand fusion research.',
    aff: { team: 'Lincoln AB', d1: 'Alice', d2: 'Bobby' }, neg: { team: 'Central CD', d1: 'Carol', d2: 'Dmitri' },
    transcripts: { '1AC': 'Alice reads the plan. Fusion solves warming.', '1NC': 'Carol runs a DA.' },
    flows: [{ name: 'Case', cells: { 0: 'Plan: fund fusion' } }], aiFlows: [], ai: { paradigm: 'tab' },
  };
}

// Why: hosted calls spend the judge's credits or the school's pool. If the rule is wrong, a "Just me" judge with no
// plan gets server errors instead of their own key, or a school-paid judge never gets the AI the school bought.
test('hostedOn: only a round record with hosted credits, or a school that pays for the feature, runs hosted', () => {
  assert.equal(L.hostedOn(gate(null, null), 'aiFlow'), false, 'no record: no hosted AI');
  assert.equal(L.hostedOn(gate(record(ALL_SELF, false)), 'aiFlow'), false, 'record, own payer, no credits: own key');
  assert.equal(L.hostedOn(gate(record(ALL_SELF, true)), 'aiFlow'), true, 'own credits');
  assert.equal(L.hostedOn(gate(record({ aiFlow: { payer: 'program' } }, false)), 'aiFlow'), true, 'the school pays');
  assert.equal(L.hostedOn(gate(record({ aiFlow: { payer: 'program' } }, false)), 'liveEval'), false, 'a feature the record removes');
  assert.equal(L.hostedOn(gate(record(ALL_SELF, true)), 'aiFlow') && L.hostedAny(gate(null, null)), false);
  assert.equal(L.hostedAny(gate(record({ analysis: { payer: 'program' } }, false))), true, 'the device is ready without a key');
});

// Why: the server refuses a call without X-Tabula (CSRF) or the session cookie, and keys the round budget on roundId and
// the school's pool on programId. A wrong header or id means every call fails or is charged to the wrong account.
test('hostedRequest: the task route, the CSRF header, the cookie, and the round id and school from the round', () => {
  const r = round();
  const req = L.hostedRequest(r, 'flow', { speech: '1AC' }, 'call-0001aaaa');
  assert.equal(req.url, '/api/v1/ai/flow.update');
  assert.equal(req.init.method, 'POST');
  assert.equal(req.init.credentials, 'same-origin');
  assert.equal(req.init.headers['x-tabula'], '1');
  assert.equal(req.init.headers['content-type'], 'application/json');
  const body = JSON.parse(req.init.body);
  assert.deepEqual(body, { callId: 'call-0001aaaa', format: 'policy-hs', formatVersion: 1, state: { speech: '1AC' }, roundId: r.id, programId: PROG });
  assert.equal(JSON.parse(L.hostedRequest({ ...r, programId: null }, 'eval', {}, 'call-0002bbbb').init.body).programId, null, 'Just me');
  const tasks = Object.fromEntries(Object.keys(L.HOSTED_TASKS).map((j) => [j, L.hostedRequest(r, j, {}, 'call-0003cccc').url]));
  assert.deepEqual(tasks, { flow: '/api/v1/ai/flow.update', eval: '/api/v1/ai/eval.live', lens: '/api/v1/ai/analysis.lens', impacts: '/api/v1/ai/analysis.impact', map: '/api/v1/ai/analysis.map', ballot: '/api/v1/ai/ballot.fill' });
  assert.throws(() => L.hostedRequest(r, 'deep.ballot', {}, 'call-0004dddd'), /unknown hosted job/);
});

// Why: round content stays on the device except what a task needs (roles plan rule), and the server bills the live flow
// only for new words of the speech id it gets (§3a). Sending other speeches costs the judge; dropping the speech id
// or part of the speech makes the server bill the whole speech again or flow the wrong column.
test('hostedState: the live flow sends its speech id, that whole speech and the earlier flow; nothing else', () => {
  const r = round();
  const st = L.hostedState('flow', r, [], { speech: '1AC' });
  assert.deepEqual(Object.keys(st).sort(), ['flow', 'speech', 'transcript']);
  assert.equal(st.speech, '1AC');
  assert.equal(st.transcript, 'Alice reads the plan. Fusion solves warming.');
  r.transcripts['1AC'] += ' Second advantage: jobs.';
  assert.equal(L.hostedState('flow', r, [], { speech: '1AC' }).transcript, 'Alice reads the plan. Fusion solves warming. Second advantage: jobs.', 'the whole speech so far on each pass');
  assert.ok(!JSON.stringify(st).includes('Carol runs'), 'another speech is not sent');
});

// Why: the round-wide jobs need the transcripts, flow and paradigm, but never the tournament, the judge's name or team
// names (the page swaps student names for roles before the call; these fields are simply not needed).
test('hostedState: round-wide jobs send transcripts, flow and the judge notes, never tournament, judge or team names', () => {
  const r = round();
  for (const job of ['eval', 'lens', 'impacts', 'map', 'ballot']) {
    const st = L.hostedState(job, r, [], job === 'ballot' ? { judgeInput: 'Aff on the DA.' } : job === 'lens' ? { paradigm: 'Policymaker.' } : {});
    const all = JSON.stringify(st);
    for (const name of ['Lincoln State Finals', 'Pat Judge', 'Lincoln AB', 'Central CD', 'Octos']) assert.ok(!all.includes(name), job + ' sends ' + name);
    assert.match(st.transcript, /Carol runs a DA/);
    assert.match(st.flow, /Plan: fund fusion/);
    assert.match(st.notes, /Resolved: the federal government/);
  }
  assert.match(L.hostedState('ballot', r, [], { judgeInput: 'Aff on the DA.' }).notes, /Aff on the DA\./);
  assert.match(L.hostedState('lens', r, [], { paradigm: 'Policymaker.' }).notes, /Judge paradigm: Policymaker\./);
});

// Why: the answer arrives in network chunks that can split an event anywhere. A parser that drops a split event loses
// words of the ballot; one that misses the error frame shows a half answer as if it were whole.
test('readSse and sseStep: events split across chunks, the done frame, and the error frame', () => {
  const wire = 'data: {"t":"Hel"}\n\ndata: {"t":"lo"}\n\ndata: {"done":true,"charged":3000}\n\n';
  let acc = L.sseStep({}, {}), buf = '';
  for (let i = 0; i < wire.length; i += 7) {
    const got = L.readSse(buf + wire.slice(i, i + 7));
    buf = got.rest;
    for (const ev of got.events) acc = L.sseStep(acc, ev);
  }
  assert.deepEqual(acc, { text: 'Hello', done: true, error: '', round: null });
  let bad = L.sseStep({}, { t: 'part' });
  bad = L.sseStep(bad, { error: 'provider_error' });
  assert.equal(bad.done, false);
  assert.equal(bad.error, 'provider_error');
  assert.equal(L.sseStep(bad, { t: 'more' }).text, 'part', 'nothing is added after the end');
  assert.deepEqual(L.readSse('data: not json\n\n: comment\n\ndata: {"t":"x"}').events, [], 'bad lines are skipped; a part event waits');
});

// Why: each server refusal needs a different reaction (the server API's error table). A wrong mapping shows an
// error for a policy change that must be quiet, blocks a judge whose own key would work, or hides the account link.
test('hostedError: what the app does with each server refusal', () => {
  const e = (s, c) => L.hostedError(s, c);
  assert.deepEqual([e(401, 'signed_out').signOut, e(401, 'signed_out').fallback], [true, true]);
  assert.equal(e(402, 'no_credits').link.url, 'https://tabulaspeech.com/account/');
  // CHANGED: the app no longer tells a judge to buy. Old: link label 'Buy rounds' (here and for plan_required below).
  assert.equal(e(402, 'no_credits').link.label, 'See your account');
  assert.equal(e(402, 'no_credits').fallback, false, 'out of rounds: no silent switch to a paid key');
  assert.equal(e(402, 'plan_required').link.label, 'See your account');
  assert.equal(e(402, 'round_cap').kind, 'roundCap');
  assert.equal(e(402, 'day_cap').kind, 'dayCap');
  assert.deepEqual([e(403, 'billing_hold').kind, e(403, 'billing_hold').fallback], ['billingHold', true]);
  assert.equal(e(403, 'policyOff').quiet, true);
  assert.equal(e(409, 'duplicate_call').quiet, true);
  assert.equal(e(403, 'bad_origin').kind, 'notAllowed');
  const refused = e(403, 'not_member'); // never the own key: that would be the judge's own call, outside the school's rule
  assert.deepEqual([refused.kind, refused.fallback, refused.retryable], ['notMember', false, false]);
  const ended = e(403, 'school_round');
  assert.deepEqual([ended.kind, ended.fallback, ended.retryable], ['schoolRound', false, false]);
  assert.deepEqual([e(429, 'slow_down').kind, e(429, 'slow_down').retryable], ['slowDown', true]);
  assert.equal(e(429, 'too_many_rounds').kind, 'tooManyRounds');
  assert.equal(e(413, 'prompt_too_large').kind, 'tooLarge');
  assert.deepEqual([e(503, 'busy').kind, e(503, 'busy').fallback], ['busy', true]);
  assert.equal(e(409, 'reload_app').kind, 'reload');
  assert.equal(e(0, 'provider_error').kind, 'noAnswer');
  for (const k of Object.keys(L.HOSTED_TEXT)) assert.doesNotMatch(L.HOSTED_TEXT[k], /\b(40\d|50\d|error code|_)\b/, k + ' shows a code');
});

// ---------- the page caller (js/ai.js), run with stubs ----------
const constLine = (name) => {
  const m = AI_SRC.match(new RegExp('^const ' + name + ' = .*$', 'm'));
  if (!m) throw new Error('no const ' + name);
  return m[0];
};
// fnSource matches braces from the first "{", which is the parameter list for a function that takes { ... }. This one
// starts after ") {", and keeps an "async" in front.
function pageFn(name) {
  const at = AI_SRC.indexOf('function ' + name + '(');
  if (at < 0) throw new Error('no function ' + name);
  let i = AI_SRC.indexOf(') {', at) + 2, depth = 0;
  for (; i < AI_SRC.length; i++) {
    if (AI_SRC[i] === '{') depth++;
    else if (AI_SRC[i] === '}' && --depth === 0) break;
  }
  return (AI_SRC.slice(at - 6, at) === 'async ' ? 'async ' : '') + AI_SRC.slice(at, i + 1);
}
const PAGE = 'let hostedLimits = null, hostedResume = false, rendered = 0;\nfunction renderHostedRound() { rendered++; }\nfunction refreshLimits() {}\nfunction renderRoundsLeft() {}\n'
  + ['STOPPED', 'anonDocs', 'providerName', 'useHosted', 'newCallId', 'hostedNow', 'thisRound'].map(constLine).join('\n') + '\n'
  // CHANGED: callAI also joins the "AI tools" switch-off signal, so joinStops and aiOff are here too (was: not needed).
  + 'let aiOff = new AbortController();\n' + ['joinStops', 'withStop', 'aiError', 'asAIError', 'hostedFail', 'setHostedRound', 'callHosted', 'hostedResult', 'callAI'].map(pageFn).join('\n');

const sse = (frames) => {
  const bytes = new TextEncoder().encode(frames.map((f) => 'data: ' + JSON.stringify(f) + '\n\n').join(''));
  return { ok: true, status: 200, body: { getReader: () => { let sent = false; return { read: async () => (sent ? { done: true } : (sent = true, { value: bytes, done: false })), cancel: async () => {} }; } } };
};
const refusal = (status, error) => ({ ok: false, status, json: async () => ({ error }), body: null });

// A page world: the gate, an optional own key (the subscription helper path), a fetch stub, and the toasts shown.
function world({ g, ownKey = false, answers, host, consent = true, docs = [], durableDocs = docs }) {
  const calls = [], toasts = [], opened = [];
  let cleared = 0, signedOut = 0;
  const S = { aiEngine: ownKey ? 'claude-cli' : '', helper: { 'claude-cli': ownKey } };
  const R = round();
  const fetch = async (url, init) => {
    calls.push({ url, init });
    if (url === '/api/ai') return { ok: true, status: 200, json: async () => ({ text: 'own key answer' }) };
    return answers.shift();
  };
  // demoOn: the page is not the staged demo (js/demo.js), so callAI takes its real path.
  const make = new Function('L', 'P', 'S', 'R', 'DOCS', 'flowDocuments', 'capsGate', 'can', 'aiReady', 'noAiText', 'aiFetch', 'toast', 'clearCaps', 'navigator', 'window', 'console', 'location', 'demoOn', 'roundConsent', 'acctSignedOut', 'requestPreferences', 'AI_PREFERENCES',
    PAGE + '\nreturn [callAI, () => hostedLimits, (v) => { hostedLimits = v; }];');
  // CHANGED: the world has the real request door, and clearCaps() closes its gate as js/caps.js does (was: a bare fetch, and
  // a gate that stayed open after a sign-out). aiReady: an own key counts only while the server allows own AI.
  let live = g;
  const door = L.createAiDoor({ gate: () => live, online: () => true });
  const aiFetch = async (need, url, init) => door.start(need, () => fetch(url, init));
  const [callAI, limits, setLimits] = make(L, P, S, R, docs, () => durableDocs, g, (f) => L.canUse(live, f), () => ownKey && L.ownKeyAllowed(live), () => L.NO_AI, aiFetch,
    (msg, o) => toasts.push({ msg, o }), () => { cleared++; live = L.gateFor(null); }, { onLine: true }, { open: (u) => opened.push(u) }, { warn() {} }, { host: host || 'debate.tabulaspeech.com' }, false, async () => consent, () => { signedOut++; }, (feature) => globalThis.TabulaCore['ai-preferences'].resolvePreferences(S.aiPreferences, feature, feature !== 'aiFlow'), globalThis.TabulaCore['ai-preferences']); // the round question's answer (default yes; consent tests: round-consent.test.js)
  return { callAI, calls, toasts, opened, R, S, cleared: () => cleared, signedOut: () => signedOut, limits, setLimits };
}
const EVAL_CALL = { feature: 'liveEval', system: 'sys', prompt: 'p', schema: L.EVAL_SCHEMA, hosted: { job: 'eval' } };

// Why: the core promise of hosted AI. Names must not leave the device, the server's answer must come back as the JSON
// the feature draws (with names put back), and every call of a round must carry the same round id (the server's round
// budget keys on it) but a new call id (the server refuses a repeated one as a duplicate).
test('callAI with hosted access calls the server, sends no names, and returns the parsed answer', async () => {
  const answer = { leaning: '1A is ahead', summary: 's', key_issues: [], watch_for: [], aff_needs: '', neg_needs: '', feedback: [] };
  const w = world({ g: gate(record(ALL_SELF, true)), answers: [sse([{ t: JSON.stringify(answer).slice(0, 20) }, { t: JSON.stringify(answer).slice(20) }, { done: true, charged: 3000 }]), sse([{ t: '{}' }, { done: true, charged: 1 }])] });
  const out = await w.callAI(EVAL_CALL);
  assert.equal(out.leaning, 'Alice is ahead', 'roles go back to names on the device');
  await w.callAI(EVAL_CALL);
  assert.equal(w.calls.length, 2);
  assert.ok(w.calls.every((c) => c.url === '/api/v1/ai/eval.live'), 'never a provider');
  const [a, b] = w.calls.map((c) => JSON.parse(c.init.body));
  for (const name of ['Alice', 'Bobby', 'Carol', 'Dmitri', 'Lincoln AB', 'Central CD', 'Lincoln State Finals', 'Pat Judge']) {
    assert.ok(!w.calls[0].init.body.includes(name), 'the server got ' + name);
  }
  assert.match(a.state.transcript, /1A reads the plan/);
  assert.equal(a.roundId, w.R.id);
  assert.equal(b.roundId, a.roundId, 'one round id per round');
  assert.notEqual(b.callId, a.callId, 'a new call id per call');
  assert.equal(a.programId, PROG, 'the "Judging for" school');
});

// Why: a hosted evaluation must still use the judge's text context and must send only the names of attached PDFs.
test('hosted evaluation includes text context and keeps PDF contents on the device with item flow', async () => {
  const body = 'The private PDF text belongs only in its document.';
  const answer = sse([{ t: '{}' }, { done: true, charged: 1 }]);
  const docs = [
    { name: 'Context.md', kind: 'text', speech: '', data: 'My judging context.' },
    { name: 'Marked evidence.pdf', kind: 'pdf', speech: '1AC', data: 'encoded-PDF-fixture', extractedText: body },
  ];
  const w = world({ g: gate(record(ALL_SELF, true)), answers: [answer], docs });
  L.atomicFlow.migrate(w.R);
  await w.callAI(EVAL_CALL);
  const { state } = JSON.parse(w.calls[0].init.body);
  assert.match(state.docs, /My judging context\./);
  assert.match(state.docs, /Marked evidence\.pdf/);
  assert.ok(!w.calls[0].init.body.includes('encoded-PDF-fixture'));
  assert.ok(!w.calls[0].init.body.includes(body));
});

// Why: a transcript-triggered hosted flow pass must not turn an unsaved attachment into saved flow text.
test('hosted item flow leaves page-only documents out while evaluation can use them as context', async () => {
  const durable = { name: 'Stored.md', kind: 'text', speech: '', data: 'Stored judging context.' };
  const pageOnly = { name: 'Temporary.md', kind: 'text', speech: '1AC', data: 'Temporary evidence.' };
  const answer = sse([{ t: '{}' }, { done: true, charged: 1 }]);
  const w = world({ g: gate(record(ALL_SELF, true)), answers: [answer, answer], docs: [durable, pageOnly], durableDocs: [durable] });
  L.atomicFlow.migrate(w.R);
  await w.callAI({ ...EVAL_CALL, feature: 'aiFlow', hosted: { job: 'flow', extra: { speech: '1AC' } } });
  assert.equal(w.calls[0].url, '/api/v1/ai/flow.update');
  const { state } = JSON.parse(w.calls[0].init.body);
  assert.match(state.transcript, /1A reads the plan/);
  assert.match(state.docs, /Stored judging context\./);
  assert.ok(!w.calls[0].init.body.includes(pageOnly.data));
  await w.callAI(EVAL_CALL);
  assert.match(JSON.parse(w.calls[1].init.body).state.docs, /Temporary evidence\./);
});

// Why: a judge out of rounds must see plain words and a way to their account, and must not be switched to a paid key in
// silence. Without the link, the judge has no path from the round to their account page.
test('callAI out of credits: a plain error and a link to the account page', async () => {
  const w = world({ g: gate(record(ALL_SCHOOL, true)), ownKey: true, answers: [refusal(402, 'no_credits')] });
  await assert.rejects(w.callAI(EVAL_CALL), (err) => err.message === L.HOSTED_TEXT.noCredits && err.hosted === 'noCredits');
  assert.equal(w.calls.length, 1, 'no fallback call to the own key');
  assert.equal(w.toasts.length, 1);
  // CHANGED: the app no longer tells a judge to buy. Old: 'Buy rounds'.
  assert.equal(w.toasts[0].o.action.label, 'See your account');
  assert.equal(w.toasts[0].msg, 'Tabula AI cannot run on this account now.');
  w.toasts[0].o.action.run();
  assert.deepEqual(w.opened, ['https://tabulaspeech.com/account/']);
});

// Why: when the session ends, the app must act signed out: forget the record, and send nothing more, the own key included.
// CHANGED: signed out means AI is off (owner decision of 2026-12-21). Was: "uses the own key when there is one", with the
// answer 'own key answer' and a second call to '/api/ai'.
test('callAI signed out: forgets the record and makes no other request, also with an own key', async () => {
  const w = world({ g: gate(record(ALL_SCHOOL, false)), ownKey: true, answers: [refusal(401, 'signed_out')] });
  await assert.rejects(w.callAI({ ...EVAL_CALL, schema: null }), (err) => err.message === L.HOSTED_TEXT.signedOut);
  assert.equal(w.cleared(), 1);
  assert.deepEqual(w.calls.map((c) => c.url), ['/api/v1/ai/eval.live']);
  await assert.rejects(w.callAI({ ...EVAL_CALL, schema: null }), (err) => err.kind === 'stopped');
  assert.equal(w.calls.length, 1, 'the next call does not start');
  const n = world({ g: gate(record(ALL_SELF, true)), answers: [refusal(401, 'signed_out')] });
  await assert.rejects(n.callAI(EVAL_CALL), (err) => err.message === L.HOSTED_TEXT.signedOut);
});

// Why: a school that turns a feature off mid-round must not put an error in front of the judge (AI-POLICY §6a); the
// callers treat "stopped" as quiet. A billing hold must not block a judge whose own key works (§3 error table).
test('callAI: policyOff stops quietly; billing_hold, slow_down and stream errors give plain words', async () => {
  const g = gate(record(ALL_SELF, true));
  await assert.rejects(world({ g, answers: [refusal(403, 'policyOff')] }).callAI(EVAL_CALL), (err) => err.kind === 'stopped');
  const hold = world({ g: gate(record(ALL_SCHOOL, false)), ownKey: true, answers: [refusal(403, 'billing_hold')] });
  assert.equal(await hold.callAI({ ...EVAL_CALL, schema: null }), 'own key answer');
  await assert.rejects(world({ g, answers: [refusal(403, 'billing_hold')] }).callAI(EVAL_CALL), (err) => err.message === L.HOSTED_TEXT.billingHold);
  await assert.rejects(world({ g, answers: [refusal(429, 'slow_down')] }).callAI(EVAL_CALL), (err) => err.message === L.HOSTED_TEXT.slowDown && err.retryable);
  await assert.rejects(world({ g, answers: [sse([{ t: '{"lea' }, { error: 'provider_error' }])] }).callAI(EVAL_CALL), (err) => err.message === L.HOSTED_TEXT.noAnswer && err.retryable);
  await assert.rejects(world({ g, answers: [sse([{ t: 'not json' }, { done: true, charged: 1 }])] }).callAI(EVAL_CALL), (err) => err.message === L.HOSTED_TEXT.badReply);
  const big = world({ g, answers: [refusal(413, 'prompt_too_large')] });
  await assert.rejects(big.callAI(EVAL_CALL), (err) => err.status === 413, 'the live flow turns itself off on a 413');
});

// Why: own-key judges must keep today's app (the task brief). With no hosted access, nothing may go to the Tabula
// server; a call there would fail and could look like Tabula reads their rounds.
test('callAI without hosted access uses the own key and never calls the server', async () => {
  // CHANGED: the first world has the server's record for an own round (was: no record at all).
  const own = L.parseCaps({ ...record(ALL_SELF, false), subject: { role: 'judge', programId: null, managed: false } });
  for (const g of [gate(own, null), gate(record(ALL_SELF, false))]) {
    assert.equal(g.mode, 'record');
    const w = world({ g, ownKey: true, answers: [] });
    assert.equal(await w.callAI({ ...EVAL_CALL, schema: null }), 'own key answer');
    assert.deepEqual(w.calls.map((c) => c.url), ['/api/ai']);
  }
});

// Why: a stored key must not send one request when the server gave no answer, or allows no own AI.
test('callAI with a stored key and no server answer, or no own AI, makes no request', async () => {
  const noOwn = L.parseCaps({ ...record(ALL_SELF, false), aiSetup: false });
  for (const g of [L.gateFor(null), gate(null, null), gate(noOwn)]) {
    const w = world({ g, ownKey: true, answers: [] });
    await assert.rejects(w.callAI({ ...EVAL_CALL, schema: null }));
    assert.deepEqual(w.calls, []);
  }
});

// Why: "own key stays as it is when chosen" (task brief). A judge who connected their own key and pays for AI
// themselves must not have credits spent behind their back; a school that pays still runs hosted, since it pays.
test('callAI: an own key the judge connected wins over their own credits, not over a school that pays', async () => {
  const mine = world({ g: gate(record(ALL_SELF, true)), ownKey: true, answers: [] });
  assert.equal(await mine.callAI({ ...EVAL_CALL, schema: null }), 'own key answer');
  assert.deepEqual(mine.calls.map((c) => c.url), ['/api/ai'], 'no credits spent');
  assert.equal(L.useHosted(gate(record(ALL_SELF, true)), 'liveEval', false), true, 'no key: own credits are used');
  const school = world({ g: gate(record(ALL_SCHOOL, false)), ownKey: true, answers: [sse([{ t: 'school answer' }, { done: true }])] });
  assert.equal(await school.callAI({ ...EVAL_CALL, schema: null }), 'school answer');
  assert.deepEqual(school.calls.map((c) => c.url), ['/api/v1/ai/eval.live']);
});

// Why: every AI feature must say which hosted job it is. A caller with no hosted job would ignore the judge's credits
// and say "No AI is connected" to a judge who paid.
test('every AI feature passes its hosted job to callAI', () => {
  const src = ['js/flow.js', 'js/insights.js', 'js/decide.js'].map((f) => fs.readFileSync(path.join(__dirname, f), 'utf8')).join('\n');
  const calls = [...src.matchAll(/callAI\(\{[\s\S]*?\}\);/g)].map((m) => m[0]);
  assert.ok(calls.length >= 4);
  for (const c of calls) assert.match(c, /hosted: \{ job: /, c.slice(0, 80));
});

// ---------- round limits (Terms §6.4: "The app shows the current limits") ----------
const ROUND = (o) => L.parseRound(Object.assign({ state: 'active', firstSpeechAt: 1, endsAt: null, idleAt: null, freeReason: null, draftsLeft: { ballot: true, decision: true } }, o));

// Why: the Terms promise the app shows the current limits, and the limits may change. Numbers baked into the app would
// show old limits after a change; a missing route must show nothing rather than made-up limits.
test('limitsLines shows exactly the limits the server sent, and nothing without an answer', () => {
  const a = L.parseLimits({ v: 1, now: 1000, limits: { timeLimitMin: 90, idleMin: 10, coverRounds: 2 }, round: null }, 400);
  assert.equal(a.skew, 600);
  const text = L.limitsLines(a.limits).join(' ');
  assert.match(text, /up to 1 hour 30 minutes from the first recorded speech/);
  assert.match(text, /after 10 minutes with no new speech/);
  assert.match(text, /up to 2 more rounds/);
  assert.match(text, /clock, flow and ballot keep working/);
  assert.equal(L.parseLimits({ error: 'not_found' }, 1), null);
  assert.equal(L.parseLimits({ v: 1, limits: {} }, 1), null);
  assert.deepEqual(L.limitsLines(null), []);
});

// Why: a guard. The limits live in server config (round budget spec). A stopgap number written into the app would be
// shown as "the current limit" even after the owner changes it.
test('the app source has no limit values of its own', () => {
  const src = ['js/ai.js', 'js/limits.js', 'logic/hosted.js', 'logic/limits.js', 'index.html'].map((f) => fs.readFileSync(path.join(__dirname, f), 'utf8')).join('\n');
  for (const re of [/3 hours/, /20 minutes/, /\b180\b/, /ROUND_IDLE|ROUND_TIME_LIMIT|ABSORB_CAP/]) assert.doesNotMatch(src, re);
});

// Why: the judge must see where the round stands (Terms §6.4): time left, a pause they can lift with one tap, or a
// reached limit with the free tools named. A wrong state hides the resume tap or claims AI is on when it is not.
test('roundLine: time left, paused with a tap, limit reached, ended', () => {
  const now = 1_000_000;
  assert.deepEqual(L.roundLine(ROUND({ endsAt: now + 125 * 60000 }), now), { text: 'AI: 2 hours 5 minutes left this round', resume: false });
  assert.equal(L.roundLine(ROUND({ state: 'open' }), now), null, 'before the first speech: nothing');
  assert.deepEqual(L.roundLine(ROUND({ endsAt: now + 3600e3, idleAt: now - 1 }), now), { text: 'AI paused: no new speech for a while', resume: true }, 'a pause shows when it starts');
  assert.match(L.roundLine(ROUND({ endsAt: now - 1 }), now).text, /AI time is up for this round/, 'the time limit shows when it passes');
  assert.match(L.roundLine(ROUND({ state: 'free' }), now).text, /Clock, flow and ballot keep working\. The ballot draft still runs once\./);
  assert.doesNotMatch(L.roundLine(ROUND({ state: 'free', draftsLeft: { ballot: false, decision: false } }), now).text, /still runs once/);
  assert.match(L.roundLine(ROUND({ state: 'closed' }), now).text, /AI has ended for this round/);
});

// Why: after a limit only the ballot draft may run, once (Terms §6.4). Sending other calls wastes requests the server
// refuses; blocking the ballot draft breaks a promise in the Terms.
test('roundBlocks: a pause blocks all AI; after a limit only the ballot draft runs, once', () => {
  const now = 5;
  assert.equal(L.roundBlocks('flow', ROUND({}), now), '');
  assert.equal(L.roundBlocks('flow', null, now), '', 'no limits answer: the server decides');
  assert.equal(L.roundBlocks('ballot', ROUND({ state: 'idle' }), now), 'round_idle');
  assert.equal(L.roundBlocks('eval', ROUND({ state: 'free' }), now), 'free_mode');
  assert.equal(L.roundBlocks('ballot', ROUND({ state: 'free' }), now), '');
  assert.equal(L.roundBlocks('ballot', ROUND({ state: 'free', draftsLeft: { ballot: false, decision: false } }), now), 'free_mode');
  assert.equal(L.roundBlocks('ballot', ROUND({ state: 'closed' }), now), '');
  const e = L.hostedError(409, 'round_idle');
  assert.deepEqual([e.kind, e.roundState, e.fallback], ['roundIdle', 'idle', true]);
  assert.deepEqual([L.hostedError(409, 'free_mode').roundState, L.hostedError(409, 'round_closed').roundState], ['free', 'closed']);
  assert.equal(L.hostedError(402, 'extras_spent').kind, 'extrasSpent', 'not "out of rounds"');
  assert.equal(L.hostedError(402, 'extras_spent').link, null);
});

// Why: the server lifts an idle pause only when the call says the judge tapped. Without the flag the tap does nothing;
// with it on every call, the idle limit never pauses anything.
test('hostedRequest sends resume only when the judge tapped', () => {
  const r = round();
  assert.equal(JSON.parse(L.hostedRequest(r, 'flow', {}, 'call-0005eeee').init.body).resume, undefined);
  assert.equal(JSON.parse(L.hostedRequest(r, 'flow', {}, 'call-0006ffff', true).init.body).resume, true);
});

// Why: the bar must follow the server: the round state on the last frame updates it, an idle refusal shows the pause,
// and while paused the app sends nothing more until the tap.
test('callAI keeps the round state from the server and stops asking while paused', async () => {
  const g = gate(record(ALL_SCHOOL, false));
  const w = world({ g, answers: [sse([{ t: 'ok' }, { done: true, round: { state: 'active', endsAt: Date.now() + 3600e3, draftsLeft: {} } }]), refusal(409, 'round_idle')] });
  await w.callAI({ ...EVAL_CALL, schema: null });
  assert.equal(w.limits().round.state, 'active');
  await assert.rejects(w.callAI({ ...EVAL_CALL, schema: null }), (err) => err.message === L.HOSTED_TEXT.roundIdle);
  assert.equal(w.limits().round.state, 'idle');
  await assert.rejects(w.callAI({ ...EVAL_CALL, schema: null }), (err) => err.message === L.HOSTED_TEXT.roundIdle);
  assert.equal(w.calls.length, 2, 'no request while paused');
  const free = world({ g, answers: [sse([{ t: 'draft' }, { done: true }])] });
  free.setLimits({ limits: {}, skew: 0, round: ROUND({ state: 'free' }) });
  await assert.rejects(free.callAI({ ...EVAL_CALL, schema: null }), (err) => err.message === L.HOSTED_TEXT.freeMode);
  assert.equal(await free.callAI({ feature: 'ballotDraft', system: 's', prompt: 'p', schema: null, hosted: { job: 'ballot', extra: {} } }), 'draft', 'the ballot draft still runs once');
});

// Why: after "Not this round" the request must never leave the device, or the server would reserve the round anyway.
test('callAI with the round question answered no sends no request and stops quietly', async () => {
  const w = world({ g: gate(record(ALL_SELF, true)), answers: [sse([{ t: 'x' }, { done: true }])], consent: false });
  await assert.rejects(w.callAI({ ...EVAL_CALL, schema: null }), (err) => err.kind === 'stopped');
  assert.equal(w.calls.length, 0);
});

// Why: the resume tap must lift only the pause. If it hid a reached limit, the judge would be told AI is back when the
// server will refuse; if it kept a predicted pause, the tap would do nothing on screen.
test('resumedRound clears only a pause; roundAfterRefusal follows the server', () => {
  const now = 10;
  const paused = L.resumedRound(ROUND({ endsAt: now + 3600e3, idleAt: now - 1 }));
  assert.match(L.roundLine(paused, now).text, /left this round/, 'a pause shown from idleAt is lifted');
  assert.equal(L.resumedRound(ROUND({ state: 'idle' })).state, 'active');
  assert.equal(L.resumedRound(ROUND({ state: 'free' })).state, 'free', 'a reached limit stays');
  assert.equal(L.roundBlocks('flow', ROUND({ endsAt: now + 3600e3, idleAt: now - 1 })), '', 'a predicted pause still asks the server');
  assert.equal(L.roundAfterRefusal(ROUND({ endsAt: 99 }), 'free', { round: { state: 'closed', draftsLeft: { ballot: true } } }).state, 'closed', 'the server round wins');
  assert.deepEqual([L.roundAfterRefusal(ROUND({ endsAt: 99 }), 'idle', {}).state, L.roundAfterRefusal(ROUND({ endsAt: 99 }), 'idle', {}).endsAt], ['idle', 99]);
  assert.equal(L.roundAfterRefusal(null, '', {}), null);
  assert.match(L.roundLine(ROUND({ state: 'free', freeReason: 'cover' }), now).text, /used all the AI we cover\. The live AI flow, Live Eval and Analysis are off\./);
});

// Why: a test purchase on the staging site must open the staging account page (Stripe test mode). A link to the live
// page from staging would take a tester's real card; a staging link in production would send real buyers to a test page.
test('the account link follows the site the app runs on', async () => {
  assert.equal(L.accountUrl('debate.tabulaspeech.com'), 'https://tabulaspeech.com/account/');
  assert.equal(L.accountUrl('debate.tabulaspeech.dev'), 'https://tabulaspeech.dev/account/');
  assert.equal(L.accountUrl('localhost:8765'), 'https://tabulaspeech.com/account/', 'anything else: production');
  assert.equal(L.accountUrl('evil-tabulaspeech.dev'), 'https://tabulaspeech.com/account/', 'only the real domain or its subdomains');
  const w = world({ g: gate(record(ALL_SCHOOL, true)), answers: [refusal(402, 'no_credits')], host: 'debate.tabulaspeech.dev' });
  await assert.rejects(w.callAI(EVAL_CALL));
  w.toasts[0].o.action.run();
  assert.deepEqual(w.opened, ['https://tabulaspeech.dev/account/']);
  assert.equal(L.hostedError(402, 'age_required', L.accountUrl('debate.tabulaspeech.dev')).link.url, 'https://tabulaspeech.dev/account/', 'Open account too');
});

// Why: a judge with no own key whose session ends mid-round must get a one-click way back to the rounds they bought,
// on the staging or live site they are on; a "get more rounds" toast or a Buy link would send them to pay again.
test('signed out with no own key: the toast offers Sign in on the same site', async () => {
  const w = world({ g: gate(record(ALL_SELF, true)), answers: [refusal(401, 'signed_out')], host: 'debate.tabulaspeech.dev' });
  await assert.rejects(w.callAI(EVAL_CALL));
  assert.equal(w.toasts.length, 1);
  assert.match(w.toasts[0].msg, /^Sign in to use your Tabula rounds again\.$/);
  assert.equal(w.toasts[0].o.action.label, 'Sign in');
  w.toasts[0].o.action.run();
  assert.deepEqual(w.opened, [L.signinUrl('debate.tabulaspeech.dev')]);
  assert.equal(w.signedOut(), 1, 'the top-bar Sign in was not told the session ended');
});

// ---------- reading level and points range (the server API's AI reply contract, v1) ----------

// Why: the server writes in plain words only if the app sends the reading key, and scores points on the tournament's
// scale only if it gets the range. Without them a plain-words judge gets expert text, and a 1-30 tournament gets
// 25-30 points. The live flow needs neither, so sending them there would only add noise.
test('hostedState sends the reading key and the points range only to the jobs that use them', () => {
  const r = { ...round(), ptsRange: { min: 20, max: 30 } };
  const ballot = L.hostedState('ballot', r, [], { reading: 'plain' });
  assert.equal(ballot.reading, 'plain');
  assert.deepEqual(ballot.pointsRange, { min: 20, max: 30 });
  assert.deepEqual(L.hostedState('eval', r, [], { reading: 'expert' }).pointsRange, { min: 20, max: 30 });
  assert.equal(L.hostedState('lens', r, [], { reading: 'plain' }).pointsRange, undefined);
  assert.equal(L.hostedState('lens', r, [], { reading: 'plain' }).reading, 'plain');
  assert.equal(L.hostedState('map', r, [], { reading: null }).reading, undefined, 'no level: the server uses expert');
  assert.equal(L.hostedState('eval', r, [], { reading: 'READING LEVEL: plain ...' }).reading, undefined, 'never guide text');
  const flow = L.hostedState('flow', r, [], { speech: '1AC', reading: 'plain' });
  assert.deepEqual(Object.keys(flow).sort(), ['flow', 'speech', 'transcript']);
  assert.deepEqual(L.hostedState('ballot', { ...r, ptsRange: { min: 30, max: 25 } }, [], {}).pointsRange, { min: 25, max: 30 }, 'a bad range: the default');
});

// Why: the ballot draft must keep what the judge set by hand and follow a redo or Live Eval feedback, as with an own
// key. Without these notes the hosted draft overwrites the judge's own points and ignores "redo the RFD".
test('the hosted ballot notes carry the hand-set fields, the judge input, a redo and Live Eval feedback', () => {
  const r = { ...round(), ballot: { winner: 'aff', touched: { winner: true } } };
  const ask = {
    judgeInput: 'Aff on the DA.', only: ['rfd'], redraft: { fields: ['rfd'], previous: { rfd: 'Old reason.' } },
    liveEvalFeedback: [{ speaker: '1A', strength: 'Clear plan text.', fix: 'Slow down.' }],
  };
  const notes = L.hostedState('ballot', r, [], ask).notes;
  assert.match(notes, /winner = aff/);
  assert.match(notes, /Aff on the DA\./);
  assert.match(notes, /REDO/);
  assert.match(notes, /Old reason\./);
  assert.ok(notes.includes(L.buildBallotPrompt(r, [], 'Aff on the DA.', { only: ['rfd'] }).split('\n').find((l) => l.startsWith('THE JUDGE WANTS NEW TEXT'))), 'the same words as the own-key prompt');
});

// Why: the page swaps names in the state before the call. If it also turned the points range into text, the server
// would reject it and use 25-30; and the reading level the judge picked must reach the server from callAI.
test('callAI sends the reading level and keeps the points range an object', async () => {
  const w = world({ g: gate(record(ALL_SCHOOL, false)), answers: [sse([{ t: 'ok' }, { done: true }])] });
  w.R.ptsRange = { min: 20, max: 30 };
  await w.callAI({ ...EVAL_CALL, schema: null, reading: 'plain' });
  const state = JSON.parse(w.calls[0].init.body).state;
  assert.equal(state.reading, 'plain');
  assert.deepEqual(state.pointsRange, { min: 20, max: 30 });
});

// Why: the own-key ballot prompt was split so the hosted notes can share its request lines. If the parts moved, the
// own-key AI would read the judge's request after the round instead of before it, and drafts would get worse.
test('the own-key ballot prompt keeps its parts in order after the split', () => {
  const r = { aff: {}, neg: {}, ballot: { winner: 'aff', touched: { winner: true } } };
  const p = L.buildBallotPrompt(r, [], 'Judge says aff.', { only: ['rfd'], redraft: { fields: ['rfd'], previous: { rfd: 'old' } }, range: { min: 20, max: 30 } });
  const at = (s) => { const i = p.indexOf(s); assert.ok(i >= 0, s); return i; };
  const order = [L.BALLOT_TASK.split('\n')[0], 'Speaker points must mean something', 'This tournament uses 20', 'THE JUDGE ALREADY SET THESE BY HAND', "THE JUDGE'S OWN INPUT", 'THE JUDGE WANTS NEW TEXT', 'REDO:', 'ROUND INFO'].map(at);
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
});

// WHY: hosted AI calls build the round text with the same helpers as the own-key prompt. If those helpers fall back to
// policy speeches and columns, the server judges a Lincoln-Douglas round from the wrong speeches and an empty flow.
test('hostedState: a Lincoln-Douglas round sends its own speeches and flow columns', () => {
  const r = { id: 'round-ld1', programId: PROG, format: 'ld', formatVersion: 1, topic: 'Resolved: justice requires X.',
    transcripts: { AC: 'Value is justice.' }, flows: [{ name: 'Framework', cells: { 1: 'NC answers the value.' } }], aiFlows: [] };
  const st = L.hostedState('ballot', r, [], { judgeInput: '' });
  assert.match(st.transcript, /^--- AC \(AFF, Aff debater\) ---\nValue is justice\.$/);
  assert.match(st.flow, /\[NC\]\nNC answers the value\./);
  assert.doesNotMatch(st.transcript + st.flow, /1AC|1NC/);
  assert.equal(L.hostedState('flow', r, [], { speech: 'AC' }).transcript, 'Value is justice.');
});

// Why: an account on the under-13 hold (BUY-FIRST-SPEC §7.2) may do nothing but sign out. If the app read the 403 as
// "AI not allowed for this round" or offered the judge's own key, a held child could go on using AI tools in the app.
test('the under-13 hold sends the person to the account page, with no own-key fallback and no word about age', () => {
  const page = L.accountUrl('debate.tabulaspeech.com');
  const held = L.hostedError(403, 'age_hold', page);
  assert.equal(held.kind, 'accountHold');
  assert.deepEqual([held.link.label, held.link.url, held.fallback, held.retryable], ['Open account', page, false, false]);
  assert.doesNotMatch(held.text, /\b(13|age|aged|child|birth)\b/i);
  assert.equal(L.hostedError(403, 'billing_hold', page).kind, 'billingHold', 'the billing hold is unchanged');
});

// Why: under the new Terms (§3, 2026-11-21) a teen may use hosted AI once a date of birth is on the account, and a state
// may later need a parent's consent. If the app read either refusal as "buy rounds", a teen would be pushed to pay for
// something they cannot buy, and an account with no date of birth would never be sent to the page that asks for it.
test('the age refusals send the judge to the account page or explain the parent rule, never to buying', () => {
  const page = L.accountUrl('debate.tabulaspeech.com');
  const age = L.hostedError(402, 'age_required', page);
  assert.equal(age.kind, 'ageRequired');
  assert.match(age.text, /date of birth/);
  assert.deepEqual([age.link.label, age.fallback], ['Open account', true]);
  const parent = L.hostedError(402, 'parent_consent_required', page);
  assert.equal(parent.kind, 'parentConsent');
  assert.match(parent.text, /parent or guardian/);
  assert.deepEqual([parent.link, parent.fallback], [null, true]);
});

// Why: custom settings must reach each request path with names scrubbed, and Flow must never receive judging instructions.
test('saved preferences reach hosted and helper requests with safe tool scope', async () => {
  const prefs = { defaults: { mode: 'custom', style: 'Brief for Alice', guidance: 'Explain weighing for Carol' } };
  const hosted = world({ g: gate(record(ALL_SELF, true)), answers: [sse([{ t: '{}' }, { done: true }]), sse([{ t: '{}' }, { done: true }])] });
  hosted.S.aiPreferences = prefs;
  await hosted.callAI(EVAL_CALL);
  let body = JSON.parse(hosted.calls[0].init.body);
  assert.match(body.state.notes, /Explain weighing for 1N/);
  assert.match(body.state.notes, /Brief for 1A/);
  assert.doesNotMatch(JSON.stringify(body), /Alice|Carol/);
  await hosted.callAI({ ...EVAL_CALL, feature: 'aiFlow', hosted: { job: 'flow', extra: { speech: '1AC' } } });
  body = JSON.parse(hosted.calls[1].init.body);
  assert.match(body.state.notes, /Brief for 1A/);
  assert.doesNotMatch(body.state.notes, /weighing|evaluation_guidance/);
  const own = world({ g: gate(record(ALL_SELF, false)), ownKey: true, answers: [] });
  own.S.aiPreferences = prefs;
  await own.callAI({ ...EVAL_CALL, schema: null });
  body = JSON.parse(own.calls[0].init.body);
  assert.match(JSON.stringify(body), /Explain weighing for 1N/);
  assert.doesNotMatch(JSON.stringify(body), /Alice|Carol/);
  own.R.aiPreferences = { defaults: { mode: 'off' } };
  await own.callAI({ ...EVAL_CALL, schema: null });
  assert.match(own.calls[1].init.body, /OPTIONAL USER PREFERENCES/, 'legacy round settings do not override saved general settings');
  own.S.aiPreferences = { defaults: { mode: 'off' } };
  await own.callAI({ ...EVAL_CALL, schema: null });
  assert.doesNotMatch(own.calls[2].init.body, /OPTIONAL USER PREFERENCES/);
});

// Why: a judge in the middle of a round needs to know what still works; other words on the ballot screen are only in the way.
test('the refusal words, the demo links and the page never tell a judge to buy', () => {
  assert.equal(L.HOSTED_TEXT.noCredits, 'You are out of rounds. The clock, flow and ballot still work.');
  assert.equal(L.HOSTED_TEXT.planRequired, 'This account has no rounds. The clock, flow and ballot still work.');
  const page = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8').replace(/<(style|script)[\s\S]*?<\/\1>|<!--[\s\S]*?-->|<[^>]+>/g, ' ');
  for (const t of [...Object.values(L.HOSTED_TEXT), ...Object.values(L.DEMO_CTA), page]) assert.doesNotMatch(t, /\b(buy|bought|purchase|see plans)\b/i);
});
