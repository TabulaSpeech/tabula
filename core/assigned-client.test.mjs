// The shared assigned-rounds client (core/assigned-client.js), run with both apps' adapters: one like Debate's (a
// profile path of its own, kept rounds in a drafts key) and one like Speech Events' (no profile path, kept rounds in a
// list). Each test runs once per adapter. Fake window, server and storage; fictional data only. Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { createAssignedClient, homeScreenNeeded } from './assigned-client.js';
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
    setTimeout: (fn, ms) => { w.timers.push({ ms }); return 0; }, clearTimeout: () => {}, timers: [], // timers are noted, never run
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
const KEYS = { meet: 'x.meet', device: 'x.device', accepted: 'x.accepted', outbox: 'x.outbox', meets: 'x.meets', push: 'x.push', hidden: 'x.hidden', session: 'x.session', listed: 'x.listed' };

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
// The account the fake server is signed in to now, seen by the page too: an account's ballot goes only after the
// page's own live check saw that account.
const as = (state, client, profile) => { state.profile = profile ? { state: 'in', profile } : { state: 'out' }; return client.sessionSeen(profile); };

// Why: the link token is a one-time secret: nothing may be sent before Continue, the exchange stores only the device
// token (never the link token), frees held ballots, registers push for the meet and tells the app.
each('link page: nothing before Continue; the exchange keeps only the device token', async (kind) => {
  const { client, store, w, extra } = rig(kind);
  await client.start(); await settle(); // the push token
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
  await settle(); await settle();
  assert.ok(w.calls.some((c) => c.path === '/api/v1/meets/meet-0001/push'), 'push is registered for the meet (its kind not known yet)');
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
  client.outbox.setMeetMine(MEET, true); // an earlier list showed this app's rounds there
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
  client.outbox.setMeetMine(MEET, true);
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

// Why: every client test runs once per app kind, so a kind the rules know but no adapter covers would go untested.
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

// Why: on iPhone and iPad Safari outside the home-screen app, push cannot work; the link page must offer the two ways.
// iPadOS Safari reports a Mac with touch, so the platform check is needed too.
test('homeScreenNeeded: iPhone and iPad Safari outside the home-screen app only', () => {
  const w = (nav, standalone = false) => ({ navigator: nav, matchMedia: () => ({ matches: standalone }) });
  assert.equal(homeScreenNeeded(w({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)' })), true);
  assert.equal(homeScreenNeeded(w({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 5 })), true, 'iPadOS');
  assert.equal(homeScreenNeeded(w({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 0 })), false, 'a Mac');
  assert.equal(homeScreenNeeded(w({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)' }, true)), false, 'the home-screen app');
  assert.equal(homeScreenNeeded(w({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)', standalone: true })), false);
});

// Why: each app lists and registers push only for its own kind of round; a list of only the other app's rounds is not
// a gated answer (nothing hides) and the meet gets no push here (the other app registers it).
each('kind: only this app\'s rounds list; a list of the other kind hides nothing and registers no push', async (kind) => {
  const other = kind === 'debate' ? 'speech' : 'debate';
  let body = { ...ROUNDS, rounds: [{ ...ROUND('panel-0001'), kind: other }] };
  const { client, store, w } = rig(kind, { server: { '/my-rounds': () => ({ status: 200, body }) } });
  // store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET }); store.set(KEYS.accepted, { [MEET]: 'test-1' }); // CHANGED: the start comes first, while the device holds no meet (a start registers a meet of unknown kind)
  // await client.start(); await settle();
  await client.start(); await settle();
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET }); store.set(KEYS.accepted, { [MEET]: 'test-1' });
  await client.load(); await settle();
  assert.deepEqual(client.rounds(), []);
  assert.equal(client.isHidden(MEET, 'panel-0001'), false, 'not gated');
  assert.equal(client.outbox.isMine(MEET), false);
  assert.equal(w.calls.filter((c) => c.path === '/api/v1/meets/meet-0001/push').length, 0, 'no push for the other app\'s meet');
  body = { ...ROUNDS, rounds: [{ ...ROUND('panel-0001'), kind: other }, { ...ROUND('panel-0002'), kind }] };
  await client.load(); await settle();
  assert.deepEqual(client.rounds().map((r) => r.panelId), ['panel-0002']);
  assert.equal(client.outbox.isMine(MEET), true);
  assert.equal(w.calls.filter((c) => c.path === '/api/v1/meets/meet-0001/push').length, 1, 'registered once its list shows this app\'s round');
  client.submit(MEET, { panelId: 'panel-0002', panelVersion: 1, schemaVersion: 2, kind }, { a: 1 }); await settle();
  assert.equal(w.calls.find((c) => c.path.endsWith('/ballots')).body.kind, kind, 'the ballot kind comes from the round');
});

// Why: on a shared device, another account that judges the same panel must never see, open or reuse the first
// account's ballot: it gets its own, with a new id.
each('owner: another account never sees or reuses a ballot for the same panel', async (kind) => {
  const { client, store, w, state } = rig(kind);
  // store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET }); // CHANGED: a meet reached by a link is the device's (next test); this one is the account's only
  store.set(KEYS.meet, { meetId: MEET });
  // client.sessionSeen({ displayName: 'A' }); // CHANGED: the fake server is signed in to the same account
  as(state, client, { displayName: 'A' });
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { rfd: 'A private RFD' }); await settle();
  assert.deepEqual(client.itemOf(MEET, 'panel-0001').payload, { rfd: 'A private RFD' });
  // client.sessionSeen({ displayName: 'B' }); // CHANGED: the fake server is signed in to the same account
  as(state, client, { displayName: 'B' });
  assert.equal(client.itemOf(MEET, 'panel-0001'), null, 'B sees no ballot of A');
  assert.equal(client.visible(MEET, 'panel-0001', 'in:' + A.shortHash(JSON.stringify(['A', []]))), false);
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { rfd: 'B own' }); await settle(); await settle();
  const ids = w.calls.filter((c) => c.path.endsWith('/ballots')).map((c) => c.body.client_ballot_id);
  assert.equal(new Set(ids).size, 2, 'B\'s ballot has its own id');
  assert.deepEqual(client.itemOf(MEET, 'panel-0001').payload, { rfd: 'B own' });
});

// Why: a list loaded for one meet must never open a round under another meet (a tapped notice or another page can
// change the current meet while the call is out).
each('a list answer for another meet is dropped; listed() needs the current meet\'s list', async (kind) => {
  let release;
  const { client, store, w } = rig(kind, { server: { '/my-rounds': () => new Promise((r) => { release = () => r({ status: 200, body: ROUNDS }); }) } });
  store.set(KEYS.device, { [MEET]: DEVICE, [OTHER]: DEVICE }); store.set(KEYS.meet, { meetId: MEET }); store.set(KEYS.accepted, { [MEET]: 'test-1', [OTHER]: 'test-1' });
  const loading = client.load(); await settle();
  client.useMeet(OTHER);
  release(); await loading;
  assert.equal(client.listed('panel-0001'), null);
  assert.equal(client.rounds(), null);
  store.set(KEYS.meet, { meetId: MEET }); w.fire('storage', { key: KEYS.meet });
  assert.equal(client.listed('panel-0001'), null, 'another page changed the meet: the list is forgotten');
});

// Why: another open page that deletes a round for good (the meet record) or sends a ballot must reach this page too,
// so it puts the deleted round away instead of saving it back.
each('another page\'s meet record or outbox change reaches the app', (kind) => {
  const { w, extra } = rig(kind);
  const n = extra.hidden.length;
  w.fire('storage', { key: KEYS.meets }); w.fire('storage', { key: KEYS.outbox }); w.fire('storage', { key: 'x.unrelated' });
  assert.equal(extra.hidden.length, n + 2);
});

// Why: a signed-in judge with no link reaches a meet through the account; GET /meets keeps those meets, so a tapped
// notice for one opens it; they go with the account on a session change.
each('the account\'s meets from GET /meets are held; they go on a session change', async (kind) => {
  const { client, store } = rig(kind, { profile: { state: 'in', profile: { displayName: 'A' } }, server: { '/api/v1/meets': () => ({ status: 200, body: { meets: [{ id: OTHER }] } }) } });
  await client.liveCheck();
  await client.meetsCall({ hideMissing: false });
  assert.deepEqual(store.get(KEYS.listed, null), [OTHER]);
  assert.equal(client.useMeet(OTHER), true);
  client.sessionSeen({ displayName: 'B' });
  assert.equal(store.get(KEYS.listed, null), null);
});

// Why: GET /meets carries at most 20 tokens; a held meet whose token was not sent is not "left out" by the answer and
// must not be hidden as gated.
each('a meet whose token was not sent is not hidden by GET /meets', async (kind) => {
  const { client, store } = rig(kind, { server: { '/api/v1/meets': () => ({ status: 200, body: { meets: [] } }) } });
  const devices = {};
  for (let i = 0; i < 22; i++) devices['meet-' + String(i).padStart(4, '0')] = 'T' + String(i).padStart(2, '0') + 'x'.repeat(17);
  store.set(KEYS.device, devices);
  await client.meetsCall();
  assert.equal(client.isHidden('meet-0000', 'p'), true, 'sent and left out: hidden');
  assert.equal(client.isHidden('meet-0021', 'p'), false, 'not sent: not hidden');
});

// Why: a profile answer that leaves account_mark out (but has the same name and teams) is the same session; hiding every
// meet for it would wipe the judge's screen for nothing.
each('a profile answer without the mark but the same name and teams is not a session change', (kind) => {
  const { client, store } = rig(kind);
  store.set(KEYS.device, { [MEET]: DEVICE });
  client.sessionSeen({ displayName: 'A', account_mark: 'm'.repeat(32) });
  const mark = store.get(KEYS.session, null).mark;
  assert.equal(client.sessionSeen({ displayName: 'A' }), false);
  assert.equal(store.get(KEYS.session, null).mark, mark, 'the stored mark stays');
  assert.equal(client.isHidden(MEET, 'p'), false);
  assert.equal(client.sessionSeen({ displayName: 'C' }), true, 'another name is a change');
});

// Why: the ballot's kind is the round's own, not the app's: a round the server marks with a kind is sent with it.
each('the ballot kind is the round\'s', async (kind) => {
  const other = kind === 'debate' ? 'speech' : 'debate';
  const { client, store, w } = rig(kind);
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET });
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2, kind: other }, { a: 1 }); await settle(); // right after the client starts its first send pass
  assert.equal(w.calls.find((c) => c.path.endsWith('/ballots')).body.kind, other);
});

// Why: another page can change the current meet before its storage event arrives here; a list of the old meet must not
// open a round under the new one meanwhile.
each('listed() refuses a list of a meet that is no longer current', async (kind) => {
  const { client, store } = rig(kind, { server: { '/my-rounds': () => ({ status: 200, body: ROUNDS }) } });
  store.set(KEYS.device, { [MEET]: DEVICE, [OTHER]: DEVICE }); store.set(KEYS.meet, { meetId: MEET }); store.set(KEYS.accepted, { [MEET]: 'test-1' });
  await client.load();
  assert.ok(client.listed('panel-0001'));
  store.set(KEYS.meet, { meetId: OTHER }); // written by another page; no event yet
  assert.equal(client.listed('panel-0001'), null);
});

// Why: a meet reached by a link belongs to the device token, whoever signs in or out: a link judge who signs in keeps
// their own ballot (the same id, the next rev), and no second ballot is made for the panel.
each('a link judge who signs in keeps their own ballot (device-owned)', async (kind) => {
  const { client, store, w } = rig(kind);
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET });
  client.sessionSeen(null);
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 1 }); await settle(); await settle();
  client.sessionSeen({ displayName: 'A' }); // the judge signs in
  assert.deepEqual(client.itemOf(MEET, 'panel-0001').payload, { v: 1 }, 'still theirs');
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 2 }); await settle(); await settle();
  const sent = w.calls.filter((c) => c.path.endsWith('/ballots')).map((c) => c.body.client_ballot_id + '@' + c.body.rev);
  assert.equal(new Set(sent.map((x) => x.split('@')[0])).size, 1, 'one ballot id for the panel');
  assert.ok(sent.at(-1).endsWith('@2'), 'the fix is the next rev');
  assert.equal(client.ownerFor(MEET), 'device:' + MEET);
});

// Why: the same account's first account_mark (the server began to send it) must not orphan its own work: what it owned
// under its old mark is re-owned, so its ballot is still found and the fix is the next rev.
each('the same account\'s first account_mark re-owns its ballots', async (kind) => {
  const { client, store, w, extra, state } = rig(kind);
  store.set(KEYS.meet, { meetId: MEET });
  // client.sessionSeen({ displayName: 'A' }); // CHANGED: the fake server is signed in to the same account
  as(state, client, { displayName: 'A' });
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 1 }); await settle(); await settle();
  // client.sessionSeen({ displayName: 'A', account_mark: 'm'.repeat(32) }); // CHANGED: the fake server is signed in to the same account
  as(state, client, { displayName: 'A', account_mark: 'm'.repeat(32) });
  assert.deepEqual(client.itemOf(MEET, 'panel-0001').payload, { v: 1 });
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 2 }); await settle(); await settle();
  assert.equal(new Set(w.calls.filter((c) => c.path.endsWith('/ballots')).map((c) => c.body.client_ballot_id)).size, 1);
  void extra;
});

// Why: an account-only ballot waiting while another account signs in must not be sent with the other account's
// session (it would be filed under the wrong judge); it waits for its own account.
each('another account\'s waiting ballot is not sent under this session', async (kind) => {
  let up = false;
  const { client, store, w, state } = rig(kind, { server: { '/ballots': () => (up ? { status: 200, body: { state: 'submitted' } } : { status: 503 }) } });
  store.set(KEYS.meet, { meetId: MEET });
  // client.sessionSeen({ displayName: 'A' }); // CHANGED: the fake server is signed in to the same account
  as(state, client, { displayName: 'A' });
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 'A' }); await settle(); await settle();
  // client.sessionSeen({ displayName: 'B' }); // CHANGED: the fake server is signed in to the same account
  as(state, client, { displayName: 'B' });
  up = true;
  const before = w.calls.filter((c) => c.path.endsWith('/ballots')).length;
  await client.outbox.online(); await settle();
  assert.equal(w.calls.filter((c) => c.path.endsWith('/ballots')).length, before, 'A\'s ballot waits for A');
  // client.sessionSeen({ displayName: 'A' }); // CHANGED: the fake server is signed in to the same account
  as(state, client, { displayName: 'A' });
  await client.outbox.online(); await settle();
  assert.equal(w.calls.filter((c) => c.path.endsWith('/ballots')).length, before + 1, 'and goes when A is back');
});

// Why: the server keeps one ballot per panel and judge row; 409 ballot_exists keeps the draft and says so, once.
each('409 ballot_exists keeps the draft and shows its fixed line', async (kind) => {
  const { client, store, state } = rig(kind, { server: { '/ballots': () => ({ status: 409, body: { error: 'ballot_exists' } }) } });
  store.set(KEYS.meet, { meetId: MEET });
  as(state, client, { displayName: 'A' }); // an account's ballot goes once the page saw the account live
  const it = client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 1 }); await settle(); await settle();
  const now = client.itemOf(MEET, 'panel-0001');
  assert.deepEqual([now.status, now.payload, A.itemLine(now)], ['final', { v: 1 }, A.TEXT.exists]);
  void it;
});

// Why: push must reach a judge before the draw, when no round is assigned yet: the meet's kinds (from GET /meets or
// my-rounds) decide; an older server that sends none still gets the registration.
each('kinds at meet level: push before any round; another kind\'s meet gets none; no kinds registers', async (kind) => {
  const other = kind === 'debate' ? 'speech' : 'debate';
  const { client, store, w } = rig(kind, { server: {
    '/api/v1/meets': () => ({ status: 200, body: { meets: [{ id: MEET, kinds: [kind] }, { id: OTHER, kinds: [other] }, { id: 'meet-0003' }] } }),
    '/my-rounds': () => ({ status: 200, body: { ...ROUNDS, rounds: [], kinds: [kind] } }),
  } });
  await client.start(); await settle(); // the push token; the device holds no meet yet
  store.set(KEYS.device, { [MEET]: DEVICE, [OTHER]: DEVICE, 'meet-0003': DEVICE }); store.set(KEYS.meet, { meetId: MEET }); store.set(KEYS.accepted, { [MEET]: 'test-1' });
  await client.meetsCall({ hideMissing: false }); await settle(); await settle();
  await client.load(); await settle();
  const pushed = new Set(w.calls.filter((c) => /\/meet-\d+\/push$/.test(c.path)).map((c) => c.path.split('/')[4]));
  assert.deepEqual([pushed.has(MEET), pushed.has(OTHER), pushed.has('meet-0003')], [true, false, true]);
  assert.deepEqual(client.rounds(), [], 'no round yet: registered all the same');
});

// Why: an ended meet must leave nothing behind in the client's records: its token, its statement answer and its hide
// record go, so the records do not grow for ever.
test('dropEndedMeets: an ended meet leaves no token, answer or hide record', async () => {
  const { dropEndedMeets } = await import('./assigned-client.js');
  const store = memStore();
  store.set(KEYS.device, { [MEET]: DEVICE, [OTHER]: DEVICE }); store.set(KEYS.accepted, { [MEET]: 'v' }); store.set(KEYS.meet, { meetId: MEET });
  store.set(KEYS.hidden, { [MEET]: { shown: [] }, [OTHER]: { shown: [] } });
  store.set(KEYS.push, { queue: [], last: '', registered: { [MEET]: 'x', [OTHER]: 'x' }, n: 0 }); store.set(KEYS.listed, [MEET, OTHER]);
  const order = [];
  // assert.equal(dropEndedMeets(store, KEYS, { meetsOver: () => [MEET] }), true); // CHANGED: the record prune runs last
  assert.equal(dropEndedMeets(store, KEYS, { meetsOver: () => { order.push('over'); return [MEET]; }, pruneMeets: () => { order.push('prune'); return 0; } }), true);
  assert.deepEqual(order, ['over', 'prune'], 'the meet records go only after the keys forgot the meet');
  assert.deepEqual([Object.keys(store.get(KEYS.device, {})), store.get(KEYS.accepted, {}), store.get(KEYS.meet, null), Object.keys(store.get(KEYS.hidden, {}))], [[OTHER], {}, null, [OTHER]]);
  assert.deepEqual([Object.keys(store.get(KEYS.push, {}).registered), store.get(KEYS.listed, null)], [[OTHER], [OTHER]], 'its push mark and its place in the account list go too');
});

// Why: a device that was not opened for a long time must still forget an ended meet's device token: the meet record
// that says the meet is over must outlive the sweep that reads it.
test('a long gap: a meet with no end still loses its device token at the first sweep', async () => {
  const { dropEndedMeets } = await import('./assigned-client.js');
  const store = memStore();
  let now = 1_000_000;
  const outbox = A.createOutbox({ store, key: KEYS.outbox, meetsKey: KEYS.meets, fetch: async () => ({ status: 500 }), now: () => now, online: () => false, setTimer: () => 0, clearTimer: () => {}, newId: () => 'id' });
  store.set(KEYS.device, { [MEET]: DEVICE });
  outbox.setMeetSeen(MEET);
  now += 61 * 24 * 60 * 60 * 1000; // past the 30-day keep and the 30 days after it
  outbox.expire();
  dropEndedMeets(store, KEYS, outbox);
  assert.deepEqual(store.get(KEYS.device, {}), {}, 'the token went');
  assert.deepEqual(store.get(KEYS.meets, {}), {}, 'and then the record');
});

// Why: with the switch off where push was used, no notice may come for a feature that is off: the worker's record is
// pending with no token, and the subscription is ended here (no request to the server).
each('switch off: push used here is turned off, with no request', async (kind) => {
  const { client, store, w } = rig(kind, { on: false });
  let ended = 0;
  w.sub = { endpoint: 'https://push.example/one', keys: { p256dh: 'p', auth: 'a' }, unsubscribe: async () => { ended++; return true; } };
  await client.worker();
  assert.equal(ended, 0, 'never used here: nothing to end');
  store.set(KEYS.push, { queue: [], last: 'https://push.example/one', registered: {}, n: 0 });
  await client.worker(); await settle();
  assert.equal(ended, 1);
  assert.deepEqual(w.calls, []);
});

// Why: the stored mark can be stale when the page opens (another page of the site changed the account); an account's
// waiting ballot must not go with another account's cookie, where a refusal would mark it moved or delete it.
each('a stale stored mark at start: an account ballot waits for its own account', async (kind) => {
  const { client, store, w, state } = rig(kind);
  store.set(KEYS.meet, { meetId: MEET });
  as(state, client, { displayName: 'A' });
  const sentAt = () => w.calls.filter((c) => c.path.endsWith('/ballots')).length;
  state.profile = { state: 'in', profile: { displayName: 'B' } }; // the cookie is B's now; the stored mark is still A's
  const it = client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 'A' }); await settle(); await settle();
  assert.equal(sentAt(), 0, 'not sent with B\'s session');
  assert.equal(client.outbox.items()[it.id].status, 'waiting', 'kept, not moved or deleted');
  state.profile = { state: 'in', profile: { displayName: 'A' } };
  as(state, client, { displayName: 'A' });
  await client.outbox.online(); await settle(); await settle();
  assert.equal(sentAt(), 1, 'it goes once the page saw A live');
});

// Why: when the session changes while a ballot is out, a refusal may be the new session's: the ballot must wait for
// its owner, not be marked moved, final, held or deleted.
each('a session change while a ballot is out: a refusal keeps it waiting', async (kind) => {
  let swap;
  const { client, store, state } = rig(kind, { server: { '/ballots': () => { swap(); return { status: 409, body: { error: 'not_your_panel' } }; } } });
  store.set(KEYS.meet, { meetId: MEET });
  as(state, client, { displayName: 'A' });
  swap = () => store.set(KEYS.session, { mark: 'in:other' }); // another page saw B sign in while the send was out
  const it = client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 'A' }); await settle(); await settle();
  assert.equal(client.outbox.items()[it.id].status, 'waiting');
});

// Why: an account judge who later opens the organiser's link for the same meet must keep the draft and ballot made
// before; a fix must go with the same ballot id (a new id answers 409 ballot_exists).
each('a link for a meet the account reached first: its ballot moves to the device', async (kind) => {
  const { client, store, w, state } = rig(kind, { server: { '/api/v1/meets': () => ({ status: 500 }) } }); // no list: seen comes from the exchange
  await client.start(); await settle();
  store.set(KEYS.meet, { meetId: MEET });
  as(state, client, { displayName: 'A' });
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 1 }); await settle(); await settle();
  client.startLink({ meetId: MEET, token: TOKEN }); await client.continueLink(); await settle();
  assert.deepEqual(client.itemOf(MEET, 'panel-0001').payload, { v: 1 }, 'still there under the device');
  assert.equal(client.itemOf(MEET, 'panel-0001').owner, 'device:' + MEET);
  assert.ok(Number.isFinite(store.get(KEYS.meets, {})[MEET].seen), 'the keep time starts at the exchange');
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 2 }); await settle(); await settle();
  assert.equal(new Set(w.calls.filter((c) => c.path.endsWith('/ballots')).map((c) => c.body.client_ballot_id)).size, 1);
});

// Why: a ballot the server answered for good (moved, or ballot_exists) must not be sent again by another tap.
each('a final or moved ballot is not sent again', async (kind) => {
  const { client, store, w, state } = rig(kind, { server: { '/ballots': () => ({ status: 409, body: { error: 'ballot_exists' } }) } });
  store.set(KEYS.meet, { meetId: MEET });
  as(state, client, { displayName: 'A' });
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 1 }); await settle(); await settle();
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 2 }); await settle(); await settle();
  assert.equal(w.calls.filter((c) => c.path.endsWith('/ballots')).length, 1);
  assert.equal(client.itemOf(MEET, 'panel-0001').status, 'final');
});

// Why: each start must not post every meet again: a meet already registered with this session and push token is
// left alone.
each('a second start does not register a registered meet again', async (kind) => {
  const { client, store, w } = rig(kind);
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET });
  await client.start(); await settle(); await settle();
  const n = () => w.calls.filter((c) => c.path === '/api/v1/meets/' + MEET + '/push').length;
  assert.equal(n(), 1);
  await client.start(); await settle(); await settle();
  assert.equal(n(), 1);
});

// Why: a new push token must also get the account's own notices: when signed in, the meet-free call goes again.
test('push token change while signed in: the meet-free call goes with the new token', async () => {
  const store = memStore();
  const q = A.createPushQueue({ store, key: 'q', fetch: async () => ({ status: 204 }), refresh: async () => {}, pushToken: () => ({ endpoint: 'https://push.example/new' }),
    deviceToken: () => DEVICE, sessionMark: () => 'in:x', setTimer: () => 0, clearTimer: () => {} });
  store.set('q', { queue: [], last: 'https://push.example/old', registered: {}, n: 0 });
  q.checkToken([MEET], { signedIn: true });
  assert.deepEqual(q.state().queue.map((e) => e.kind), ['retire', 'free', 'meet']);
  store.set('q', { queue: [], last: 'https://push.example/old', registered: {}, n: 0 });
  q.checkToken([MEET]);
  assert.deepEqual(q.state().queue.map((e) => e.kind), ['retire', 'meet'], 'signed out: no meet-free call');
});

// Why: with no live answer about the session (offline, a server error on the profile), the cookie may belong to
// anyone: an account's waiting ballot must wait, not go with an unknown session.
each('no live answer about the session: an account ballot waits', async (kind) => {
  const { client, store, w, state } = rig(kind);
  store.set(KEYS.meet, { meetId: MEET });
  as(state, client, { displayName: 'A' });
  state.profile = { state: 'unknown' };
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 'A' }); await settle(); await settle();
  assert.equal(w.calls.filter((c) => c.path.endsWith('/ballots')).length, 0);
  assert.equal(w.timers.filter((t) => t.ms === 0).length, 0, 'no timer that fires again at once for the waiting ballot');
  state.profile = { state: 'in', profile: { displayName: 'A' } };
  await client.liveCheck(); await settle(); await settle();
  assert.equal(w.calls.filter((c) => c.path.endsWith('/ballots')).length, 1, 'the next live check sends it');
});

// Why: when one send in a pass reveals a new session (another page's sign-in), the next waiting ballot of the old
// account must not go in the same pass.
each('a session change between two sends: the second ballot waits', async (kind) => {
  let mode = 'down';
  const { client, store, w, state } = rig(kind, { server: { '/ballots': () => {
    if (mode === 'down') return { status: 503 };
    store.set(KEYS.session, { mark: 'in:other' }); return { status: 200, body: { state: 'submitted' } };
  } } });
  store.set(KEYS.meet, { meetId: MEET });
  as(state, client, { displayName: 'A' });
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 1 }); await settle(); await settle();
  client.submit(MEET, { panelId: 'panel-0002', panelVersion: 1, schemaVersion: 2 }, { v: 2 }); await settle(); await settle();
  mode = 'swap';
  const before = w.calls.filter((c) => c.path.endsWith('/ballots')).length;
  await client.outbox.online(); await settle(); await settle();
  assert.equal(w.calls.filter((c) => c.path.endsWith('/ballots')).length, before + 1, 'one went; the other waits for its account');
});

// Why: a meet GET /meets lists is still live: its keep time starts again, also when the server sends no kinds, so its
// device token is not dropped while the meet goes on.
each('GET /meets: every listed meet is seen now', async (kind) => {
  const { client, store } = rig(kind, { server: { '/api/v1/meets': () => ({ status: 200, body: { meets: [{ id: MEET, kinds: [kind] }, { id: OTHER }] } }) } });
  store.set(KEYS.device, { [MEET]: DEVICE });
  await client.meetsCall({ hideMissing: false });
  const m = store.get(KEYS.meets, {});
  assert.deepEqual([Number.isFinite((m[MEET] || {}).seen), Number.isFinite((m[OTHER] || {}).seen)], [true, true]);
});
