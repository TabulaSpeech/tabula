// Tests for the shared AI gate, core/policy.js. Run with: node --test
// Debate's gate rules keep their tests (ai-gate.test.mjs, ai-gate-dom.test.mjs, caps.test.js); they run through this file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
require('./policy.js'); // a head file: it sets the global
const P = globalThis.TabulaCore.policy;
const EVENTS = { product: 'events', featureKeys: ['cleanup', 'coachSummary'] };
const NOW = 1_800_000_000_000;
const record = (product, features, extra) => Object.assign({ v: 2, product, features, subject: { role: 'judge', programId: 'p1' }, aiSetup: true, account: { hosted: false }, expiresAt: NOW + 60_000 }, extra);

// Why: Speech Events asks the same server for its own record; if the request said product=debate, it would get the
// debate answer and show or hide the wrong tools.
test('product=events: the request names events and a program when given', () => {
  assert.equal(P.capsRequest('events', null).url, '/api/v1/me/capabilities?v=2&product=events');
  assert.equal(P.capsRequest('events', 'p 1').url, '/api/v1/me/capabilities?v=2&product=events&programId=p%201');
});

// Why: a record is for one product only; reading a debate record as an events record would turn on tools the school
// never allowed for speech.
test('product=events: an events record is read with its own keys, and a debate record is refused', () => {
  const rec = P.parseCaps(record('events', { cleanup: { payer: 'program' }, aiFlow: { payer: 'self' } }), EVENTS);
  assert.deepEqual(rec.features, { cleanup: { payer: 'program' } }, 'a key outside the events contract is dropped');
  assert.equal(rec.product, 'events');
  assert.equal(P.parseCaps(record('debate', { cleanup: { payer: 'program' } }), EVENTS), null);
  assert.deepEqual(P.capsOutcome(200, record('debate', {}), EVENTS), { state: 'unknown' });
  assert.equal(P.capsOutcome(200, record('events', {}), EVENTS).state, 'in');
  assert.throws(() => P.parseCaps(record('events', {}), { product: 'events' }), /needs \{ product, featureKeys \}/, 'a missing argument names itself, not a TypeError deep inside');
  assert.throws(() => P.offTokens(P.gateFor({}), false), /needs the app/);
});

// Why: the gate decides what a speech judge sees; it must give the same answers for events as it does for debate.
test('product=events: the gate, setup and the data-ai-off words work over the events features', () => {
  const rec = P.parseCaps(record('events', { cleanup: { payer: 'program' } }), EVENTS);
  const gate = P.gateFor({ record: rec, live: true, programId: 'p1', now: NOW }); // CHANGED: live, a record counts only when the server gave it now
  assert.equal(gate.mode, 'record');
  assert.equal(P.canUse(gate, 'cleanup'), true);
  assert.equal(P.canUse(gate, 'coachSummary'), false);
  assert.equal(P.payerOf(gate, 'cleanup'), 'program');
  assert.deepEqual(P.offTokens(gate, false, EVENTS.featureKeys), ['coachSummary']);
  assert.deepEqual(P.offTokens(P.gateFor({ off: true }), false, EVENTS.featureKeys), ['cleanup', 'coachSummary', 'any', 'setup', 'invite']);
  assert.equal(P.keyNoticeDue({ gate: P.gateFor({ record: P.parseCaps(record('events', {}), EVENTS), live: true, programId: 'p1', now: NOW }), programId: 'p1', hasSavedKey: true }, EVENTS.featureKeys), true);
});

// Why: debate's tests check the gate through PolicyLogic; a second copy there would let them pass on code the shared
// gate does not run.
test('PolicyLogic uses the shared gate functions', () => {
  const L = require('../logic.js');
  for (const k of ['gateFor', 'canUse', 'payerOf', 'setupAllowed', 'showSetupFor', 'visibleTourSteps']) assert.equal(L[k], P[k], k);
  assert.equal(L.capsRequest(null).url, '/api/v1/me/capabilities?v=2&product=debate');
});

// Why: AI must be off unless the server allows it now. Any one of these letting a record through turns AI on for a judge
// the server never allowed, or no longer allows.
test('the gate fails closed: only a live, unexpired record for this round opens it', () => {
  const rec = P.parseCaps(record('events', { ballotDraft: { payer: 'self' } }), { product: 'events', featureKeys: ['ballotDraft'] });
  const ok = { record: rec, live: true, programId: 'p1', now: NOW };
  assert.equal(P.canUse(P.gateFor(ok), 'ballotDraft'), true);
  const shut = { 'no state': undefined, 'no record': { ...ok, record: null }, 'a saved record': { ...ok, live: false }, 'live not said': { ...ok, live: undefined },
    'another round': { ...ok, programId: 'p2' }, 'an own round': { ...ok, programId: null }, expired: { ...ok, now: NOW + 60_000 }, 'the switch is off': { ...ok, off: true }, 'no clock': { ...ok, now: undefined } };
  for (const [name, st] of Object.entries(shut)) {
    const g = P.gateFor(st);
    assert.equal(g.mode, 'none', name);
    assert.equal(P.canUse(g, 'ballotDraft'), false, name);
    assert.equal(P.payerOf(g, 'ballotDraft'), null, name);
    assert.equal(P.ownKeyAllowed(g), false, name);
    assert.equal(P.setupAllowed(g), false, name);
  }
  // A gate the page made up, with no server record, allows nothing.
  for (const g of [null, undefined, {}, { mode: 'solo', features: null }, { mode: 'solo', features: { ballotDraft: { payer: 'self' } } }]) assert.equal(P.canUse(g, 'ballotDraft'), false);
  assert.equal(P.canUse({ mode: 'record', features: {} }, 'constructor'), false, 'not a word every object has');
});

// Why: a judge's key must not send a request the server did not allow, and a refused request must not start at all.
test('the door: a request starts only while the server allows its feature, and own AI needs aiSetup too', () => {
  let gate = null, online = true, sent = 0;
  const door = P.createAiDoor({ gate: () => gate, online: () => online });
  const go = (need) => { const before = sent; try { door.start(need, () => { sent++; }); } catch (err) { assert.equal(err.kind, 'stopped'); } return sent - before; };
  const open = (features, more) => Object.assign({ mode: 'record', features, aiSetup: true, hosted: false, expiresAt: Date.now() + 60_000 }, more);
  const own = { feature: 'ballotDraft', own: true }, hosted = { feature: 'ballotDraft', own: false };
  assert.deepEqual([go(own), go(hosted)], [0, 0], 'no gate');
  gate = open({ ballotDraft: { payer: 'self' } });
  assert.deepEqual([go(own), go(hosted), go({ feature: 'any', own: true })], [1, 1, 1]);
  assert.deepEqual([go({ feature: 'analysis', own: true }), go({}), go(undefined)], [0, 0, 0], 'a feature the record leaves out, or none named');
  gate = open({ ballotDraft: { payer: 'program' } }, { aiSetup: false });
  assert.deepEqual([go(own), go({ feature: 'ballotDraft' }), go(hosted)], [0, 0, 1], 'no own AI: the key stays shut, and "own" is the default');
  gate = open({}, {});
  assert.deepEqual([go({ feature: 'any', own: true }), go({ feature: 'any', own: false })], [0, 0], 'a record that allows nothing');
  gate = open({ ballotDraft: { payer: 'self' } }, { expiresAt: Date.now() - 1 });
  assert.equal(go(own), 0, 'the record ran out while the page was open');
  gate = open({ ballotDraft: { payer: 'self' } }); online = false;
  assert.equal(go(own), 0, 'offline');
});

// Why: mid-round, a tool the judge was told is off must not appear, and one the server just closed must go.
test('narrowGate: a new answer mid-round can close a tool, never open one', () => {
  const g = (features, aiSetup = true) => ({ mode: 'record', features, aiSetup, hosted: false, expiresAt: NOW });
  const a = { payer: 'self' };
  assert.deepEqual(P.narrowGate(g({ x: a, y: a }), g({ x: a })).features, { x: a });
  assert.deepEqual(P.narrowGate(g({ x: a }), g({ x: a, y: a })).features, { x: a });
  assert.equal(P.narrowGate(g({ x: a }), g({ x: a }, false)).aiSetup, false);
  assert.equal(P.narrowGate(P.gateFor(null), g({ x: a })).mode, 'none');
  assert.deepEqual(P.narrowGate(g({ x: a }), null).features, { x: a }, 'the first answer of the round stands');
});
