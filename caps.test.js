// Tests for the AI gate's pure rules (platform phase 1B). Spec: the server API contracts (§2 and §5),
// the server's plan for phase 1B, and docs/design/AI-POLICY.md §3 and §6. Run with: node --test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const L = require('./logic.js');
const K = require('./keys.js');

// The server API's contract file (made by the real resolver): fixtures.<name> = { note, record }.
const FIX = Object.fromEntries(Object.entries(JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/platform-v2.json'), 'utf8')).fixtures).map(([k, v]) => [k, v.record]));
const rec = (name) => L.parseCaps(FIX[name]);
const NOW = 1795300000000;
const P = FIX['judge-self'].subject.programId;
// CHANGED: a record opens the gate only when the server gave it now, so each case here says live: true.
const gateOf = (name, over) => L.gateFor(Object.assign({ record: rec(name), live: true, programId: name === 'solo' ? null : P, now: NOW }, over));

// Why: the app must ask the v2 contract for its own product and school, or the server answers for the wrong one.
test('capsRequest: v=2, product=debate, and programId only for a school round', () => {
  assert.equal(L.capsRequest(null).url, '/api/v1/me/capabilities?v=2&product=debate');
  assert.equal(L.capsRequest(P).url, '/api/v1/me/capabilities?v=2&product=debate&programId=' + P);
  assert.equal(L.capsRequest(P).init.credentials, 'same-origin');
});

// Why: an absent key means hidden (no false, no reason field); a parser that kept unknown or bad keys could show a removed tool.
test('parseCaps: keeps only known keys with a real payer; refuses another version or product', () => {
  const r = L.parseCaps({ ...FIX['judge-self'], features: { liveEval: { payer: 'self' }, madeUp: { payer: 'self' }, aiFlow: { payer: 'nobody' }, analysis: false } });
  assert.deepEqual(r.features, { liveEval: { payer: 'self' } });
  assert.equal(L.parseCaps({ ...FIX['judge-self'], v: 1 }), null);
  assert.equal(L.parseCaps({ ...FIX['judge-self'], product: 'events' }), null);
  assert.equal(L.parseCaps(null), null);
});

// Why: only a 401 signs out and only not_member drops the school; any other answer is 'unknown', and then AI is off until a new one.
test('capsOutcome: 200 in, 401 out, 403 not_member, anything else unknown', () => {
  assert.equal(L.capsOutcome(200, FIX.solo).state, 'in');
  assert.deepEqual(L.capsOutcome(401, null), { state: 'out' });
  assert.deepEqual(L.capsOutcome(403, { error: 'not_member' }), { state: 'notMember' });
  assert.deepEqual(L.capsOutcome(403, { error: 'bad_origin' }), { state: 'unknown' });
  assert.deepEqual(L.capsOutcome(500, null), { state: 'unknown' });
  assert.deepEqual(L.capsOutcome(200, { v: 1 }), { state: 'unknown' });
});

// Why: AI is off unless the server allows it. With no record at all, no judge may see or start any AI.
// CHANGED: was "no record and a 'Just me' round is solo, and solo allows everything" (owner decision of 2026-12-21).
test('gateFor: no record allows nothing, and only the server\'s own-round record opens a "Just me" round', () => {
  const g = L.gateFor({ record: null, live: true, programId: null, now: NOW });
  assert.equal(g.mode, 'none');
  for (const f of L.APP_FEATURES) { assert.equal(L.canUse(g, f), false); assert.equal(L.payerOf(g, f), null); }
  const allowed = gateOf('solo');
  for (const f of L.APP_FEATURES) assert.equal(L.canUse(allowed, f), true);
  assert.equal(L.payerOf(allowed, 'liveEval'), 'self');
});

// Why: a record for this round is the whole answer; an absent key must hide the tool and the payer must match the record.
test('gateFor: a fresh record for this round is the answer', () => {
  const pool = gateOf('judge-pool');
  assert.equal(pool.mode, 'record');
  assert.equal(L.canUse(pool, 'ballotDraft'), true);
  assert.equal(L.payerOf(pool, 'ballotDraft'), 'program');
  const hidden = gateOf('coach-hidden');
  for (const f of L.APP_FEATURES) assert.equal(L.canUse(hidden, f), false, f);
  assert.equal(L.payerOf(hidden, 'liveEval'), null);
});

// Why: a record is one round's answer. Used for another round, it would show AI in a school that never allowed it.
// CHANGED: with no usable record every role is off (was: a judge fell back to the solo app).
test('gateFor: no usable record in a school round hides all AI, for every role', () => {
  assert.equal(L.gateFor({ record: null, live: true, programId: P, now: NOW }).mode, 'none');
  // A record for another round (the other school, or the own round) is not this round's answer.
  assert.equal(gateOf('judge-self', { programId: 'prog_other0001' }).mode, 'none');
  assert.equal(gateOf('judge-self', { programId: null }).mode, 'none');
  assert.equal(gateOf('solo', { programId: P }).mode, 'none');
});

// Why: the managed-expired fixture is a managed student with an expired record; showing AI there would let a student use
// tools the school removed.
test('gateFor: an expired record hides all AI, in any round', () => {
  assert.equal(gateOf('managed-expired').mode, 'none');
  assert.equal(gateOf('managed-expired', { programId: null }).mode, 'none');
  // CHANGED: an expired own record is off too (was: it fell back to the solo app).
  assert.equal(gateOf('solo', { record: { ...rec('solo'), expiresAt: NOW - 1 } }).mode, 'none');
});

// Why: when a school turned AI off for its judges, that answer must not turn into the judge's own AI once it is old.
test('gateFor: a school\'s "off" for its judges stays off when it is new, old or offline, in every round and in both apps', () => {
  const policy = globalThis.TabulaCore.policy, LATER = FIX['judge-off'].expiresAt + 1;
  for (const [name, own] of [['judge-off', P], ['judge-off-solo', null]]) for (const product of ['debate', 'events']) {
    const record = policy.parseCaps({ ...FIX[name], product }, { product, featureKeys: [...L.APP_FEATURES] });
    assert.ok(record, name);
    for (const live of [true, false]) for (const now of [NOW, LATER]) for (const programId of [own, P, null, 'prog_other0001']) {
      const g = policy.gateFor({ record, live, programId, now }), at = [name, product, live, now, programId].join(' ');
      for (const f of L.APP_FEATURES) assert.equal(L.canUse(g, f), false, at);
      assert.equal(L.setupAllowed(g), false, at); assert.equal(L.ownKeyAllowed(g), false, at);
    }
  }
  // And an old "on" is no answer either: it does not open the judge's own key.
  assert.equal(gateOf('judge-self', { now: LATER }).mode, 'none');
  assert.equal(gateOf('solo', { live: false }).mode, 'none');
});

// Why: a managed student has no picker, so its own round must use its school's fresh record; ignoring it would hide
// AI the school allows, and an expired one must still fail closed.
test('gateFor: a managed account\'s fresh record covers its own round', () => {
  const g = gateOf('managed-allowed', { programId: null });
  assert.equal(g.mode, 'record');
  assert.equal(L.canUse(g, 'aiFlow'), true);
  // A managed record that allows only some tools shows only those.
  const some = gateOf('managed-allowed', { record: L.parseCaps({ ...FIX['managed-allowed'], features: { aiFlow: { payer: 'self' } } }), programId: null });
  assert.equal(L.canUse(some, 'aiFlow'), true);
  assert.equal(L.canUse(some, 'liveEval'), false);
  assert.equal(gateOf('managed-expired', { programId: null }).mode, 'none');
});

// Why: ?ai=off is the dev switch that proves the Flow-only look; it must hide everything whatever the record says.
test('gateFor: off hides all AI', () => {
  assert.equal(gateOf('judge-pool', { off: true }).mode, 'none');
});

// Why: the key card must show to a judge who pays with their own key (also once a key is in, to manage it) and never
// when the school pays or hides AI; the Connect AI invite shows only while the device is not ready.
test('setupAllowed and showSetupFor: own AI only, and the invite only before a key', () => {
  assert.equal(L.setupAllowed(gateOf('judge-self')), true);
  assert.equal(L.showSetupFor(gateOf('judge-self'), false), true);
  assert.equal(L.showSetupFor(gateOf('judge-self'), true), false, 'a key is connected');
  assert.equal(L.setupAllowed(gateOf('judge-pool')), false, 'the school pays');
  assert.equal(L.setupAllowed(gateOf('coach-hidden')), false);
  assert.equal(L.showSetupFor(gateOf('coach-hidden'), false), false);
  assert.equal(L.setupAllowed(gateOf('solo')), true, 'an own round the server allows');
  // CHANGED: no record, no setup (was: true, the solo app).
  assert.equal(L.setupAllowed(L.gateFor({ record: null, live: true, programId: null, now: NOW })), false, 'no record');
  assert.equal(L.ownKeyAllowed(gateOf('judge-self')), true);
  assert.equal(L.ownKeyAllowed(gateOf('judge-pool')), false, 'a stored key is not used where the server allows no own AI');
  assert.equal(L.setupAllowed({ ...gateOf('judge-self'), hosted: true }), false, 'a hosted plan never sees key setup');
});

// Why: these words drive the CSS that removes parts; a wrong word leaves a removed tool on screen or hides an allowed one.
test('offTokens: the features that are off, plus any, setup and invite', () => {
  assert.deepEqual(L.offTokens(gateOf('coach-hidden'), false), [...L.APP_FEATURES, 'any', 'setup', 'invite', 'offer', 'transcript']); // CHANGED: + 'offer', 'transcript'
  assert.deepEqual(L.offTokens(gateOf('coach-hidden'), false, { offered: true, transcript: true }), [...L.APP_FEATURES, 'any', 'setup', 'invite'], 'the server allows some AI, and the round has saved text');
  assert.deepEqual(L.offTokens(gateOf('judge-pool'), false), ['setup', 'invite']);
  assert.deepEqual(L.offTokens(gateOf('judge-self'), false), []);
  assert.deepEqual(L.offTokens(gateOf('judge-self'), true), ['invite']);
  assert.deepEqual(L.offTokens({ mode: 'record', features: { ballotDraft: { payer: 'self' } }, aiSetup: true, hosted: false }, true),
    ['transcription', 'aiFlow', 'liveEval', 'analysis', 'invite', 'transcript']);
});

// Why: with Live Eval removed, Insights must leave no pane and no edge (R2); a Connect AI edge there is a taunt.
test('insightsMode: none when Live Eval is removed or no invite may show; old callers unchanged', () => {
  assert.equal(L.insightsMode({ allowed: false, aiReady: true, hideRight: false }), 'none');
  assert.equal(L.insightsMode({ allowed: true, setup: false, aiReady: false }), 'none');
  assert.equal(L.insightsMode({ allowed: true, setup: true, aiReady: false }), 'edge-connect');
  assert.equal(L.insightsMode({ aiReady: false }), 'edge-connect');
  assert.equal(L.insightsMode({ aiReady: true, hideRight: true }), 'edge-show');
});

// Why: a tour step on a removed tool names it (R3); a step that only mentions one must lose those words, not the step.
test('visibleTourSteps: drops steps on removed parts and rewords steps that mention them', () => {
  const steps = [{ title: 'A', body: 'x' }, { title: 'B', feature: 'liveEval', body: 'y' }, { title: 'C', mentions: 'aiFlow', body: 'AI words', plainBody: 'plain' }];
  const none = () => false, all = () => true;
  assert.deepEqual(L.visibleTourSteps(steps, none).map((s) => [s.title, s.body]), [['A', 'x'], ['C', 'plain']]);
  assert.deepEqual(L.visibleTourSteps(steps, all).map((s) => [s.title, s.body]), [['A', 'x'], ['B', 'y'], ['C', 'AI words']]);
});

// Why: with every tour filtered by an empty gate, no step may still be on or about an AI part.
test('the real tours under an all-off gate keep no AI step or AI words', () => {
  const T = require('./tour.js');
  for (const [name, tour] of Object.entries(T.TOURS)) {
    // CHANGED: the title is checked too (was: st.body only).
    for (const st of L.visibleTourSteps(tour.steps, () => false)) assert.doesNotMatch(st.title + ' ' + st.body, /\bAI\b|transcri|Live Eval|Connect/i, name + ': ' + st.title);
  }
});

// Why: the palette and the shortcut sheet must not offer a removed tool (R3); the rest must stay.
test('buildCommands and shortcutRows: rows with a feature that is off are left out', () => {
  const ctx = { place: 'flow', cur: 0, sheets: ['Case'], sheetIdx: 0, speeches: [], insights: 'none', flowView: 'mine', online: true };
  const ids = (can) => K.buildCommands(Object.assign({}, ctx, { can })).map((r) => r.id);
  const off = ids(() => false), on = ids(() => true);
  for (const id of ['go.eval', 'transcript', 'flow.view', 'pane.insights', 'ballot.draft']) { assert.ok(on.includes(id), id); assert.ok(!off.includes(id), id); }
  assert.ok(off.includes('go.ballot') && off.includes('clock.toggle'));
  const keys = (can) => K.shortcutRows(true, true, '', can).flatMap((g) => g.rows.map((r) => r.id));
  assert.ok(keys(() => true).includes('pane.insights'));
  assert.ok(!keys(() => false).includes('pane.insights'));
});

// Why: if this fails, the app nags people about their own key or names a removed tool. The notice shows once, at join,
// only for a role whose AI is all hidden and who has a saved key, and its words name no feature.
test('keyNoticeDue and KEY_NOTICE: once per program, hidden roles with a saved key only, no feature named', () => {
  const st = { gate: gateOf('coach-hidden'), programId: P, hasSavedKey: true, shown: [] };
  assert.equal(L.keyNoticeDue(st), true);
  assert.equal(L.keyNoticeDue({ ...st, shown: [P] }), false, 'never again');
  assert.equal(L.keyNoticeDue({ ...st, hasSavedKey: false }), false);
  assert.equal(L.keyNoticeDue({ ...st, gate: gateOf('judge-pool') }), false, 'the school pays: AI is not hidden');
  assert.equal(L.keyNoticeDue({ ...st, gate: L.gateFor(null) }), false, 'no answer from the server');
  const text = L.KEY_NOTICE('Lincoln HS Debate');
  assert.equal(text, 'Your saved key is paused in Lincoln HS Debate rounds. It stays on this device.');
  assert.doesNotMatch(text, /transcri|flow|eval|analysis|ballot|draft|\bAI\b/i);
});
