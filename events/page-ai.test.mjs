// Tests for the events page's AI gate, events/js/page-ai.js: the real file, with a stand-in browser and server.
// Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import '../core/policy.js';
import { createStore } from '../core/store.js';
import { createPageAI } from './js/page-ai.js';
import { KEYS_KEY } from './js/ai-key.js';
import { cleanupMessages } from './js/cleanup.js';
import { eventsRecord } from '../test-caps.mjs';

const P = globalThis.TabulaCore.policy;
const box = (init = {}) => { const m = new Map(Object.entries(init)); return { m, get length() { return m.size; }, key: (i) => [...m.keys()][i], getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) }; };
const MSG = cleanupMessages({ id: 'r1', entries: [{ id: 'e1', code: 'A12', order: 1, status: 'done', comment: 'a comment' }] }, { name: 'Original Oratory' }, ['e1']);
const realTimeout = globalThis.setTimeout;
const flush = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); };

// A page with a stored key. answer(url): what the account server does (a Response-like object, or a throw).
async function page(t, answer, { search = '', demo = false, demoAi = false, assigned = () => false, online = true } = {}) {
  const calls = [], on = {}, onDoc = {};
  const net = { onLine: online };
  const local = box({ [KEYS_KEY]: JSON.stringify({ openai: 'sk-fake-test' }) });
  const globals = {
    location: { search }, navigator: net, sessionStorage: box(), document: { hidden: false, addEventListener: (n, f) => { onDoc[n] = f; } },
    addEventListener: (n, f) => { on[n] = f; }, setInterval: () => 0,
    setTimeout: (f, ms) => { const timer = realTimeout(f, ms); timer.unref(); return timer; }, // the page's timer for a running-out answer must not hold the test process
    fetch: async (url) => { calls.push(String(url)); if (String(url).startsWith('/api/v1/')) return answer(url); return { ok: true, status: 200, json: async () => ({ data: [{ id: 'gpt-6-mini' }], output_text: '{"comments":[]}' }), text: async () => '' }; },
  };
  const old = Object.fromEntries(Object.keys(globals).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  for (const [k, v] of Object.entries(globals)) Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  t.after(() => { for (const [k, d] of Object.entries(old)) { if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; } });
  const store = { ...createStore({ prefixes: ['tabulaEvents.'], storage: local }), writer: { assertHeld() {} } };
  const ai = createPageAI(store, { assignedOpen: assigned, demo, demoAi });
  let changes = 0;
  ai.onChange(() => { changes++; });
  const first = ai.gate.mode;
  await flush();
  const providers = () => calls.filter((u) => !u.startsWith('/api/v1/'));
  // Tries every AI request the app has, with the gate the screen would pass and with one from before.
  const old_ = P.gateFor({ record: P.parseCaps(eventsRecord(), { product: 'events', featureKeys: ['ballotDraft', 'analysis'] }), live: true, programId: null, now: Date.now() });
  const tryAll = async () => { for (const g of [ai.gate, old_]) for (const run of [() => ai.own.cleanup(g, MSG), () => ai.own.compareRoom(g, MSG), () => ai.own.connect('sk-fake-new', false)]) await run().catch(() => {}); };
  return { ai, calls, providers, tryAll, first, changes: () => changes, on, onDoc, net, local };
}
const ok = (body, status = 200) => ({ ok: status === 200, status, json: async () => body });

// Why: a judge the server allows must get their tools, and the page must not show them before the server said so.
test('off at the first paint, on only once the server allows it', async (t) => {
  const p = await page(t, () => ok(eventsRecord()));
  assert.equal(p.first, 'none');
  assert.equal(p.ai.gate.mode, 'record');
  assert.equal(p.changes(), 1, 'the open screen is told once');
  assert.deepEqual(p.calls, ['/api/v1/me/capabilities?v=2&product=events']);
  await p.tryAll();
  assert.ok(p.providers().length > 0, 'the check below can fail: with a yes, these calls do leave');
});

// Why: the owner's rule. A stored key must send nothing and show nothing when the server does not clearly say yes.
const NO = {
  'signed out (401)': () => ok({ error: 'signed_out' }, 401), 'not allowed (403)': () => ok({ error: 'not_member' }, 403), 'a server error': () => ok({}, 500),
  'no such route (404)': () => ok(null, 404), 'no network or a timeout': () => { throw new TypeError('no net'); }, 'not JSON': () => ({ ok: true, status: 200, json: async () => { throw new Error('html'); } }),
  'a yes with nothing in it': () => ok({}), 'an old record': () => ok(eventsRecord({ expiresAt: Date.now() - 1 })), 'the other app\'s record': () => ok({ ...eventsRecord(), product: 'debate' }),
  'a school\'s record, not this person\'s own rounds': () => ok(eventsRecord({ subject: { role: 'coach', programId: 'p1', managed: false } })), 'no feature allowed': () => ok(eventsRecord({ features: {} })),
};
for (const [name, answer] of Object.entries(NO)) for (const search of ['', '?ai=on']) {
  test(`off, with a stored key: ${name}${search ? ' with ' + search : ''}`, async (t) => {
    const p = await page(t, answer, { search });
    for (const f of ['ballotDraft', 'analysis']) assert.equal(P.canUse(p.ai.gate, f), false, f);
    await p.tryAll();
    assert.deepEqual(p.providers(), []);
    assert.ok(p.local.m.has(KEYS_KEY), 'the key stays stored');
  });
}

// Why: a tablet with a wrong clock gets answers that look run out. Asking again at once, without end, would drain it in a round.
test('an answer that has run out when it comes, or lives very short, is not asked again in a loop', async (t) => {
  for (const [life, most] of [[-3600e3, 1], [undefined, 1], [30, 1]]) {
    await t.test(String(life), async (t2) => {
      const p = await page(t2, () => ok(eventsRecord(life === undefined ? { expiresAt: undefined } : { expiresAt: Date.now() + life })));
      await new Promise((r) => realTimeout(r, 300));
      assert.ok(p.calls.length <= most, p.calls.length + ' questions');
      assert.equal(p.ai.gate.mode, 'none');
    });
  }
});

// Why: when another call of the page finds the session ended, AI must not stay on for the next check.
test('signedOut closes AI at once and asks again', async (t) => {
  let answer = ok(eventsRecord());
  const p = await page(t, () => answer);
  answer = ok({}, 401);
  p.ai.signedOut();
  assert.equal(p.ai.gate.mode, 'none', 'before the new answer');
  await flush();
  assert.equal(p.calls.length, 2);
  await p.tryAll();
  assert.deepEqual(p.providers(), []);
});

// Why: a judge must not keep AI, or see its buttons, after the server's answer ran out.
test('an answer that runs out closes AI, tells the screen and asks again', async (t) => {
  let ms = 0;
  t.mock.method(performance, 'now', () => ms);
  let answer = ok(eventsRecord({ expiresAt: Date.now() + 300 }));
  const p = await page(t, () => answer);
  assert.equal(p.ai.gate.mode, 'record');
  answer = ok({}, 401);
  ms = 31000; // a normal answer lives long
  await new Promise((r) => realTimeout(r, 500)); await flush();
  assert.equal(p.ai.gate.mode, 'none');
  assert.equal(p.changes(), 2, 'on, then off');
  assert.equal(p.calls.length, 2, 'it asked again');
  await p.tryAll();
  assert.deepEqual(p.providers(), []);
});

// Why: a tournament room loses its internet and gets it back. AI must close at once, and come back only with a new yes.
test('offline closes AI at once; back online asks again', async (t) => {
  let answer = () => ok(eventsRecord());
  const p = await page(t, () => answer());
  p.net.onLine = false; p.on.offline();
  assert.equal(p.ai.gate.mode, 'none');
  await p.tryAll();
  assert.deepEqual(p.providers(), []);
  answer = () => ok({}, 500); p.net.onLine = true; p.on.online(); await flush();
  assert.equal(p.ai.gate.mode, 'none', 'online, but no yes');
  answer = () => ok(eventsRecord()); p.on.online(); await flush();
  assert.equal(p.ai.gate.mode, 'record');
});

// Why: the answers can arrive out of order. An old yes that lands after a newer no would turn AI back on.
test('a late answer to an old question does not count', async (t) => {
  const waiting = [];
  const p = await page(t, () => new Promise((r) => waiting.push(r)));
  p.on.online(); await flush();
  waiting[1](ok({}, 401)); await flush();
  waiting[0](ok(eventsRecord())); await flush();
  assert.equal(p.ai.gate.mode, 'none');
});

// Why: a page brought back by the Back button holds an old yes.
test('a page restored by the browser is off until the server answers again', async (t) => {
  let n = 0;
  const p = await page(t, () => (n++ ? new Promise(() => {}) : ok(eventsRecord())));
  assert.equal(p.ai.gate.mode, 'record');
  p.on.pageshow({ persisted: true }); await flush();
  assert.equal(p.ai.gate.mode, 'none');
});

// Why: an assigned round has no AI, whatever the server allows this person elsewhere.
test('an assigned round has no AI and sends nothing', async (t) => {
  let assigned = true;
  const p = await page(t, () => ok(eventsRecord()), { assigned: () => assigned });
  assert.equal(p.ai.gate.mode, 'none');
  await p.tryAll();
  assert.deepEqual(p.providers(), []);
  assigned = false;
  assert.equal(p.ai.gate.mode, 'record', 'the same page, another round');
});

// Why: the sample round and the no-AI look must not call any server at all.
test('the sample round and ?ai=off ask nothing and stay off', async (t) => {
  for (const o of [{ demo: true }, { search: '?ai=off' }]) {
    const p = await page(t, () => ok(eventsRecord()), o);
    await p.tryAll();
    assert.equal(p.ai.gate.mode, 'none');
    assert.deepEqual(p.calls, []);
  }
});

// Why: the sample round may show its saved example, but it must never open the way to a provider.
test('the sample round with its saved example on still cannot send a request', async (t) => {
  const p = await page(t, () => ok(eventsRecord()), { demo: true, demoAi: true });
  assert.equal(P.canUse(p.ai.gate, 'ballotDraft'), true, 'the example shows');
  await p.tryAll();
  assert.deepEqual(p.calls, []);
});
