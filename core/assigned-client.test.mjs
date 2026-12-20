// The shared assigned-rounds client (core/assigned-client.js), run with both apps' adapters: one like Debate's (a
// profile path of its own, kept rounds in a drafts key) and one like Speech Events' (no profile path, kept rounds in a
// list). Each test runs once per adapter. Fake window, server and storage; fictional data only. Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { createAssignedClient } from './assigned-client.js';
import * as A from './assigned.js';

const MEET = 'meet-0001', OTHER = 'meet-0002', TOKEN = 'L'.repeat(40), DEVICE = 'D'.repeat(40);
const STATEMENT = { version: 'test-1', text: 'Placeholder statement.' };
const ROUND = (id) => ({ schema_version: 2, panel_id: id, panel_version: 1, round: 'Round 1', start: 0, event: { id: 'x', name: 'Fictional event' }, rules: { points: { min: 1, max: 10, step: 1 } }, state: 'open' });
const ROUNDS = { schema_version: 2, statement: STATEMENT, meet_ends: null, rounds: [ROUND('panel-0001'), ROUND('panel-0002')] };
const settle = async (n = 4) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0)); };

// A fake browser window: the server answers through route(path, init) -> { status, body }, or a promise of one.
function fakeWindow(route) {
  const listeners = {}, docListeners = {}, calls = [];
  const loc = { href: 'https://app.example/#/', pathname: '/', search: '', hash: '#/' };
  const w = {
    calls, listeners, location: loc,
    history: { replaceState: (s, t, url) => { const u = new URL(url, 'https://app.example'); loc.pathname = u.pathname; loc.search = u.search; loc.hash = u.hash; loc.href = u.href; } },
    navigator: { onLine: true, clipboard: { writeText: async (t) => { w.copied = t; } },
      serviceWorker: { getRegistration: async () => w.reg } },
    Notification: { permission: 'default', requestPermission: async () => { w.asked = (w.asked || 0) + 1; w.Notification.permission = 'granted'; return 'granted'; } },
    reg: { pushManager: { getSubscription: async () => w.sub, subscribe: async () => { w.sub = { endpoint: 'https://push.example/new', keys: { p256dh: 'p', auth: 'a' } }; return w.sub; } }, getNotifications: async () => [] },
    sub: { endpoint: 'https://push.example/one', keys: { p256dh: 'p', auth: 'a' } },
    document: { visibilityState: 'visible', addEventListener: (t, f) => { docListeners[t] = f; } },
    addEventListener: (t, f) => { listeners[t] = f; },
    setTimeout: () => 0, clearTimeout: () => {},
    crypto: { randomUUID: () => 'cb-' + (++w.ids) }, ids: 0,
    fetch: async (url, init) => {
      const path = new URL(url, 'https://app.example').pathname;
      const call = { path, method: (init && init.method) || 'GET', headers: (init && init.headers) || {}, body: init && init.body ? JSON.parse(init.body) : null, credentials: init && init.credentials };
      calls.push(call);
      const r = await route(path, call);
      return { status: r.status, json: async () => (r.body === undefined ? {} : r.body) };
    },
  };
  w.fire = (t, e) => listeners[t] && listeners[t](e || {});
  return w;
}
function memStore() {
  const m = new Map();
  return { m, get: (k, d) => (m.has(k) ? JSON.parse(m.get(k)) : d), set: (k, v) => { m.set(k, JSON.stringify(v)); return true; }, del: (k) => { m.delete(k); } };
}
const KEYS = { meet: 'x.meet', device: 'x.device', accepted: 'x.accepted', outbox: 'x.outbox', meets: 'x.meets', push: 'x.push', hidden: 'x.hidden', session: 'x.session' };

// The two adapters. The Debate-like one sends a new signed-in state through its own profile path (as js/account.js
// applyProfile does); the Speech Events-like one lets the client handle it.
const ADAPTERS = {
  debate: (store, extra) => ({ kind: 'debate', lockPrefix: 'tabula-assigned', keptMeets: () => Object.values(store.get('x.drafts', null) || {}).map((r) => r.meetId), applyProfile: (p) => { extra.applied.push(p); extra.client.sessionSeen(p); } }),
  speech: (store) => ({ kind: 'speech', lockPrefix: 'tabula-events-assigned', keptMeets: () => (store.get('x.list', []) || []).map((r) => r.meetId) }),
};

// A client with a fake window and server. server: { path: (call) => answer } overrides; profile: the profile answer.
function rig(kind, { on = true, server = {}, profile = { state: 'out' } } = {}) {
  const store = memStore();
  const state = { accepted: false, profile };
  const route = (path, call) => {
    for (const [p, f] of Object.entries(server)) if (path.endsWith(p)) return f(call);
    if (path === '/api/v1/meets') return { status: 200, body: { meets: [{ id: MEET }] } };
    if (path.endsWith('/device')) return { status: 200, body: { device_token: DEVICE } };
    if (path.endsWith('/accept')) { state.accepted = true; return { status: 200 }; }
    if (path.endsWith('/my-rounds')) return state.accepted ? { status: 200, body: ROUNDS } : { status: 403, body: { error: 'statement_required', statement: STATEMENT } };
    if (path.endsWith('/push/key')) return { status: 200, body: { key: Buffer.from(Uint8Array.from({ length: 65 }, (_, i) => (i ? i : 4))).toString('base64url') } };
    if (path.endsWith('/push') || path.endsWith('/check-in') || path.endsWith('/renew')) return { status: 204 };
    if (path.endsWith('/ballots')) return { status: 200, body: { state: 'submitted' } };
    return { status: 404 };
  };
  const w = fakeWindow(route);
  const extra = { applied: [], hidden: [], dropped: 0, toasts: [], linked: [] };
  const own = ADAPTERS[kind](store, extra);
  const client = createAssignedClient({
    store, keys: KEYS, on, now: () => 1_000_000, win: w, workerScope: '/', pointsFallback: { min: 1, max: 10, step: 1 },
    readProfile: async () => state.profile, fallbackMark: (p) => 'h-' + p.displayName,
    hidden: (ids) => extra.hidden.push(ids), dropped: () => { extra.dropped++; }, toast: (t) => extra.toasts.push(t), linked: (m) => extra.linked.push(m),
    ...own,
  });
  extra.client = client;
  return { client, store, w, state, extra };
}
const each = (name, fn) => { for (const kind of Object.keys(ADAPTERS)) test(name + ' [' + kind + ']', () => fn(kind)); };

// Why: the link token is a one-time secret: nothing may be sent before Continue, the exchange stores only the device
// token (never the link token), frees held ballots, registers push for the meet and tells the app.
each('link page: nothing before Continue; the exchange keeps only the device token', async (kind) => {
  const { client, store, w, extra } = rig(kind);
  client.startLink({ meetId: MEET, token: TOKEN });
  await settle();
  assert.equal(w.calls.filter((c) => c.path.endsWith('/device')).length, 0);
  await client.continueLink(); await settle();
  assert.deepEqual(w.calls.find((c) => c.path.endsWith('/device')).body, { link_token: TOKEN });
  assert.equal(client.link(), null);
  assert.deepEqual(store.get(KEYS.device, null), { [MEET]: DEVICE });
  assert.equal([...store.m.values()].join('').includes(TOKEN), false, 'the link token is never stored');
  assert.deepEqual(extra.linked, [MEET]);
  assert.ok(client.statement(), 'the statement comes first');
});

// Why: after link_invalid the page keeps the token for exactly one "Ask for a new link" call, then drops it.
each('link page: link_invalid, then one renew call with only the token', async (kind) => {
  const { client, w } = rig(kind, { server: { '/device': () => ({ status: 403, body: { error: 'link_invalid' } }) } });
  client.startLink({ meetId: MEET, token: TOKEN });
  await client.continueLink();
  assert.ok(client.link() && client.link().canRenew());
  await client.renewLink();
  assert.deepEqual(w.calls.find((c) => c.path.endsWith('/links/renew')).body, { token: TOKEN });
  assert.equal(client.link(), null);
});

// Why: the statement is accepted before rounds show; then only what the call returned is shown again, and the ballot
// carries this app's kind.
each('accept, then rounds; a ballot carries the kind of the app', async (kind) => {
  const { client, w, store } = rig(kind);
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET });
  await client.load();
  assert.equal(client.statement().version, 'test-1');
  await client.accept();
  assert.equal(client.rounds().length, 2);
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { a: 1 });
  await settle();
  assert.equal(w.calls.find((c) => c.path.endsWith('/ballots')).body.kind, kind);
});

// Why: 403 not_available on my-rounds, accept or check-in is a gated answer: the meet's content is hidden, the server's
// text shows, and a round of the old list can no longer be opened.
each('gated answers hide the meet and show the server text', async (kind) => {
  let gated = false;
  const { client, store, extra } = rig(kind, { server: { '/my-rounds': () => (gated ? { status: 403, body: { error: 'not_available', text: 'Placeholder gate text.' } } : { status: 200, body: ROUNDS }) } });
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET }); store.set(KEYS.accepted, { [MEET]: 'test-1' });
  await client.load();
  assert.ok(client.listed('panel-0001'));
  gated = true;
  await client.load();
  assert.equal(client.message(), 'Placeholder gate text.');
  assert.equal(client.isHidden(MEET, 'panel-0001'), true);
  assert.equal(client.listed('panel-0001'), null);
  assert.ok(extra.hidden.some((ids) => ids.includes(MEET)));
});

// Why: a session change hides every meet, frees held ballots and registers push again with the meet-free call first;
// a rounds answer to a call sent before the change is not shown.
each('a session change hides every meet; a late rounds answer is not shown', async (kind) => {
  let release;
  const { client, store, w } = rig(kind, { server: { '/my-rounds': () => new Promise((r) => { release = () => r({ status: 200, body: ROUNDS }); }) } });
  store.set(KEYS.device, { [MEET]: DEVICE, [OTHER]: DEVICE }); store.set(KEYS.meet, { meetId: MEET }); store.set(KEYS.accepted, { [MEET]: 'test-1' });
  await client.start(); await settle();
  client.sessionSeen({ displayName: 'A' });
  const loading = client.load(); await settle();
  client.sessionSeen({ displayName: 'B' }); // the session changes while the call is out
  release(); await loading; await settle();
  assert.equal(client.isHidden(MEET, 'panel-0001'), true, 'the late answer showed nothing');
  assert.equal(client.isHidden(OTHER, 'panel-0009'), true);
  const pushes = w.calls.filter((c) => c.path.endsWith('/push')).map((c) => c.path);
  assert.ok(pushes.includes('/api/v1/meets/push'), 'the meet-free call went');
  assert.ok(pushes.lastIndexOf('/api/v1/meets/push') < pushes.lastIndexOf('/api/v1/meets/meet-0001/push'), 'the meet-free call first');
});

// Why: another open page that sees a session change writes the mark; a call out in this page must not show its answer.
each('a session change seen by another page stops a late answer here', async (kind) => {
  let release;
  const { client, store, w } = rig(kind, { server: { '/my-rounds': () => new Promise((r) => { release = () => r({ status: 200, body: ROUNDS }); }) } });
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET }); store.set(KEYS.accepted, { [MEET]: 'test-1' });
  client.hideMeets([MEET]);
  const loading = client.load(); await settle();
  store.set(KEYS.session, { mark: 'in:other' }); w.fire('storage', { key: KEYS.session });
  release(); await loading;
  assert.equal(client.isHidden(MEET, 'panel-0001'), true);
  assert.equal(client.rounds(), null);
});

// Why: with the switch off nothing is sent, but a session change still hides (nothing stays readable on a shared
// device), and an old worker record is emptied only where push was used.
each('switch off: a session change hides and sends nothing; no listener', async (kind) => {
  const { client, store, w } = rig(kind, { on: false });
  store.set(KEYS.device, { [MEET]: DEVICE });
  client.sessionSeen({ displayName: 'A' });
  client.sessionSeen({ displayName: 'B' });
  await client.start(); await client.load(); await client.meetsCall(); await settle();
  assert.deepEqual(w.calls, []);
  assert.equal(store.get(KEYS.push, null), null, 'nothing is queued either');
  assert.equal(client.isHidden(MEET, 'panel-0001'), true);
  // assert.deepEqual(Object.keys(w.listeners), ['pagehide'], 'only the pagehide that drops a link token'); // CHANGED: another page's hide and a back-forward restore are watched with the switch off too (they send nothing)
  assert.deepEqual(Object.keys(w.listeners).sort(), ['pagehide', 'pageshow', 'storage'], 'no online listener: nothing is sent');
  client.startLink({ meetId: MEET, token: TOKEN });
  assert.equal(client.link(), null, 'no link page with the switch off');
});

// Why: the worker fetches a notice only when the page saw a live session; offline, the last known state stays and no
// live session is claimed. A new signed-in state goes through the app's own profile path when it has one.
each('live check: sessionOk only from a live answer; a change goes through the app\'s profile path', async (kind) => {
  const { client, state, extra } = rig(kind, { profile: { state: 'in', profile: { displayName: 'A' } } });
  await client.liveCheck();
  assert.equal(client.sessionOk(), true);
  state.profile = { state: 'unknown' };
  await client.liveCheck();
  assert.equal(client.sessionOk(), false);
  state.profile = { state: 'in', profile: { displayName: 'B' } };
  await client.liveCheck();
  assert.equal(extra.applied.length, kind === 'debate' ? 1 : 0);
  assert.equal(client.isHidden(MEET, 'x'), false, 'no meet held, nothing to hide');
});

// Why: the app never asks for notification permission by itself; on the tap it asks once and registers every meet.
each('alerts: no ask at start; one ask on the tap; every meet registers with the new subscription', async (kind) => {
  const { client, store, w } = rig(kind);
  w.sub = null;
  await client.start(); await settle();
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET }); // held after the start: only the tap registers it
  assert.equal(w.asked || 0, 0);
  assert.equal(client.alertsOffer(), true);
  await client.turnOnAlerts(); await settle();
  assert.equal(w.asked, 1);
  const push = w.calls.find((c) => c.path === '/api/v1/meets/meet-0001/push');
  assert.deepEqual(push.body.push_token, { endpoint: 'https://push.example/new', keys: { p256dh: 'p', auth: 'a' } });
  assert.equal(client.alertsOffer(), false);
});

// Why: a tapped notification opens My rounds only for a meet the device holds.
each('useMeet: only a meet the device holds', (kind) => {
  const { client, store } = rig(kind);
  store.set(KEYS.device, { [MEET]: DEVICE });
  assert.equal(client.useMeet('meet-9999'), false);
  assert.equal(client.useMeet(MEET), true);
  assert.equal(client.meet(), MEET);
});

// Why: the link token must not outlive the page, with the switch on or off.
each('pagehide drops the link token', (kind) => {
  const { client, w } = rig(kind);
  client.startLink({ meetId: MEET, token: TOKEN });
  w.fire('pagehide');
  assert.equal(client.link(), null);
});

test('the client and the rules agree on the kinds', () => assert.deepEqual(Object.keys(ADAPTERS).sort(), [...A.KINDS].sort()));

// Why: Continue with no link page (a double tap after the answer) must send nothing and not break the page.
each('Continue with no link page sends nothing', async (kind) => {
  const { client, w } = rig(kind);
  await client.continueLink();
  assert.deepEqual(w.calls, []);
});

// Why: 403 not_available on accept is a gated answer for the meet too: its content is hidden and the server text shows.
each('a gated accept hides the meet', async (kind) => {
  const { client, store } = rig(kind, { server: { '/accept': () => ({ status: 403, body: { error: 'not_available', text: 'Placeholder gate text.' } }) } });
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET });
  await client.load();
  await client.accept();
  assert.equal(client.message(), 'Placeholder gate text.');
  assert.equal(client.isHidden(MEET, 'panel-0001'), true);
});

// Why: an empty my-rounds list is a gated answer (or nothing yet): the meet's cached content stays hidden.
each('an empty rounds list hides the meet', async (kind) => {
  const { client, store } = rig(kind, { server: { '/my-rounds': () => ({ status: 200, body: { ...ROUNDS, rounds: [] } }) } });
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET }); store.set(KEYS.accepted, { [MEET]: 'test-1' });
  await client.load();
  assert.deepEqual(client.rounds(), []);
  assert.equal(client.isHidden(MEET, 'panel-0001'), true);
});

// Why: a round hidden after the list came (another open page, before its event arrives here) must not open.
each('a round hidden since the list came does not open', async (kind) => {
  const { client, store } = rig(kind, { server: { '/my-rounds': () => ({ status: 200, body: ROUNDS }) } });
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET }); store.set(KEYS.accepted, { [MEET]: 'test-1' });
  await client.load();
  assert.ok(client.listed('panel-0001'));
  store.set(KEYS.hidden, { [MEET]: { shown: [] } }); // written by another page; no event yet
  assert.equal(client.listed('panel-0001'), null);
});

// Why: a page back from the back-forward cache must not show the answer to a call it sent before it was frozen.
each('back from the back-forward cache: a late answer is not shown', async (kind) => {
  let release;
  const { client, store, w } = rig(kind, { server: { '/my-rounds': () => new Promise((r) => { release = () => r({ status: 200, body: ROUNDS }); }) } });
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET }); store.set(KEYS.accepted, { [MEET]: 'test-1' });
  client.hideMeets([MEET]);
  const loading = client.load(); await settle();
  w.fire('pageshow', { persisted: true });
  release(); await loading;
  assert.equal(client.isHidden(MEET, 'panel-0001'), true);
  assert.equal(client.rounds(), null);
});

// Why: with the switch off another open page's hide must still put away a hidden round here (a shared device), and a
// back-forward restore must check again; neither sends anything.
each('switch off: another page\'s hide reaches the app; nothing is sent', async (kind) => {
  const { client, w, extra, store } = rig(kind, { on: false });
  store.set(KEYS.hidden, { [MEET]: { shown: [] } }); w.fire('storage', { key: KEYS.hidden });
  w.fire('pageshow', { persisted: true });
  await settle();
  assert.ok(extra.hidden.length >= 1);
  assert.deepEqual(w.calls, []);
  assert.equal(client.isHidden(MEET, 'x'), true);
});

// Why: with the switch off, a device that holds nothing of the feature must keep no session mark either.
each('switch off: no mark is kept on a device that holds nothing', (kind) => {
  const { client, store } = rig(kind, { on: false });
  client.sessionSeen({ displayName: 'A' });
  assert.equal(store.get(KEYS.session, null), null);
});

// Why: a meet the device holds that GET /meets leaves out is gated; at each start it must be hidden, not only on a tap.
each('at start, a held meet GET /meets leaves out is hidden', async (kind) => {
  const { client, store } = rig(kind, { server: { '/api/v1/meets': () => ({ status: 200, body: { meets: [{ id: MEET }] } }) } });
  store.set(KEYS.device, { [MEET]: DEVICE, [OTHER]: DEVICE });
  await client.start(); await settle();
  assert.equal(client.isHidden(OTHER, 'panel-0001'), true);
  assert.equal(client.isHidden(MEET, 'panel-0001'), false);
});

// Why: a meet that only a ballot in the outbox belongs to is still held; a session change must hide it too.
each('a meet held only by an outbox ballot is hidden on a session change', (kind) => {
  const { client, store } = rig(kind, { on: false });
  store.set(KEYS.outbox, { 'cb-1': { id: 'cb-1', meetId: OTHER, panelId: 'panel-0001', status: 'held' } });
  client.sessionSeen({ displayName: 'A' });
  client.sessionSeen({ displayName: 'B' });
  assert.equal(client.isHidden(OTHER, 'panel-0001'), true);
});

// Why: a sign-out and another sign-in in another page within a minute must be seen when this page shows again.
each('the session is checked again each time the page shows (5 s apart at most)', async (kind) => {
  let now = 1_000_000;
  const store = memStore();
  const fw = fakeWindow(() => ({ status: 401 }));
  const docL = {};
  fw.document = { visibilityState: 'visible', addEventListener: (t, f) => { docL[t] = f; } };
  let reads = 0;
  createAssignedClient({ store, keys: KEYS, on: true, now: () => now, win: fw, workerScope: '/', pointsFallback: { min: 1, max: 10, step: 1 }, kind,
    readProfile: async () => { reads++; return { state: 'out' }; }, keptMeets: () => [], hidden: () => {}, dropped: () => {}, toast: () => {} });
  now += 6000; docL.visibilitychange(); await settle();
  now += 1000; docL.visibilitychange(); await settle();
  assert.equal(reads, 1, 'once after 6 s, not again 1 s later');
});

// Why: GET /meets takes at most 20 device tokens; the current meet's must be among them, so it goes first.
each('GET /meets sends the current meet\'s token first', async (kind) => {
  const { client, store, w } = rig(kind);
  const devices = {};
  for (let i = 0; i < 25; i++) devices['meet-' + String(i).padStart(4, '0')] = 'T' + String(i).padStart(2, '0') + 'x'.repeat(17);
  store.set(KEYS.device, devices); store.set(KEYS.meet, { meetId: 'meet-0024' });
  await client.meetsCall({ hideMissing: false });
  const sent = w.calls.find((c) => c.path === '/api/v1/meets').headers[A.DEVICE_HEADER].split(',');
  assert.equal(sent.length, 20);
  assert.equal(sent[0], devices['meet-0024']);
});
