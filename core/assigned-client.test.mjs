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
      serviceWorker: { getRegistration: async () => w.reg, addEventListener: (t, f) => { w.swListeners[t] = f; } } }, swListeners: {},
    Notification: { permission: 'default', requestPermission: async () => { w.asked = (w.asked || 0) + 1; w.Notification.permission = 'granted'; return 'granted'; } },
    reg: { pushManager: { getSubscription: async () => w.sub, subscribe: async () => { w.sub = { endpoint: 'https://push.example/new', keys: { p256dh: 'p', auth: 'a' } }; return w.sub; } }, getNotifications: async () => [] },
    sub: { endpoint: 'https://push.example/one', keys: { p256dh: 'p', auth: 'a' } },
    document: { visibilityState: 'visible', addEventListener: (t, f) => { docListeners[t] = f; } },
    addEventListener: (t, f) => { const before = listeners[t]; listeners[t] = before ? (e) => { before(e); f(e); } : f; }, // more than one, as in a browser
    setTimeout: (fn, ms) => { w.timers.push({ ms, fn }); return w.timers.length; }, clearTimeout: (id) => { if (w.timers[id - 1]) w.timers[id - 1].cleared = true; }, timers: [], // noted; a test may run one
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
  w.fireDoc = (t, e) => docListeners[t] && docListeners[t](e || {});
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
function rig(kind, { on = true, server = {}, profile = { state: 'out' }, live, more = {} } = {}) {
  const store = memStore();
  const state = { accepted: false, profile, now: 1_000_000 }; // now: the clock (tests may move it)
  // The server always sends each round's kind: a my-rounds answer whose rounds leave it out gets this app's kind here.
  const withKind = (path, out) => (path.endsWith('/my-rounds') && out && out.body && Array.isArray(out.body.rounds)
    ? { ...out, body: { ...out.body, rounds: out.body.rounds.map((r) => ({ kind, ...r })) } } : out);
  // GET /meets says whether it used a session (signed_in): here, whether the fake server is signed in.
  const withSignedIn = (path, out) => (path === '/api/v1/meets' && out && out.body && typeof out.body === 'object' && !('signed_in' in out.body)
    ? { ...out, body: { ...out.body, signed_in: Boolean(state.profile && state.profile.state === 'in') } } : out);
  const route = (path, call) => { const out = answer(path, call); return out && typeof out.then === 'function' ? out.then((x) => withSignedIn(path, withKind(path, x))) : withSignedIn(path, withKind(path, out)); };
  const answer = (path, call) => {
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
    store, keys: KEYS, on, now: () => state.now, win: w, workerScope: '/', pointsFallback: { min: 1, max: 10, step: 1 },
    // readProfile: async () => state.profile, fallbackMark: (p) => 'h-' + p.displayName, // CHANGED: no name-and-teams mark any more (account_mark is required)
    readProfile: async () => state.profile,
    hidden: (ids) => extra.hidden.push(ids), dropped: () => { extra.dropped++; }, toast: (t) => extra.toasts.push(t), linked: (m) => extra.linked.push(m),
    ...own,
    ...(live ? { live } : {}), // a page that may still write, or not
    ...more, // a test's own app hooks
  });
  extra.client = client;
  return { client, store, w, state, extra };
}
// A signed-in profile as the server sends it: with its account_mark (fictional), so the session has an owner.
// A link meet's owner: its link's own (a hash of the device token, or the judge row's mark when the server sends one).
const DEV = (meetId = MEET, t = DEVICE) => 'device:' + meetId + ':t' + A.shortHash(t);
const P = (name, more = {}) => ({ displayName: name, account_mark: ('acct-mark-' + name).padEnd(24, 'x'), ...more });
const each = (name, fn) => { for (const kind of Object.keys(ADAPTERS)) test(name + ' [' + kind + ']', () => fn(kind)); };
// The account the fake server is signed in to now, seen by the page too: an account's ballot goes only after the
// page's own live check saw that account.
const as = (state, client, profile) => { state.profile = profile ? { state: 'in', profile } : { state: 'out' }; return client.sessionSeen(profile); };

// Why: the link token is a one-time secret.
// Nothing may be sent before Continue, the exchange stores only the device token (never the link token), frees held
// ballots, registers push for the meet and tells the app.
each('link page: nothing before Continue; the exchange keeps only the device token', async (kind) => {
  const { client, store, w, extra } = rig(kind);
  await client.start(); await settle(); // the push token
  client.startLink({ meetId: MEET, token: TOKEN });
  await settle();
  assert.equal(w.calls.filter((c) => c.path.endsWith('/device')).length, 0);
  await client.continueLink(); await settle();
  assert.deepEqual(w.calls.find((c) => c.path.endsWith('/device')).body, { link_token: TOKEN });
  assert.equal(client.link(), null);
  // assert.deepEqual(store.get(KEYS.device, null), { [MEET]: DEVICE }); // CHANGED: the token and its judge row are one stored value
  assert.deepEqual(store.get(KEYS.device, null), { [MEET]: { token: DEVICE, row: null } });
  assert.equal([...store.m.values()].join('').includes(TOKEN), false, 'the link token is never stored');
  assert.deepEqual(extra.linked, [MEET]);
  assert.ok(client.statement(), 'the statement comes first');
  // assert.deepEqual([client.note(), extra.toasts], [A.TEXT.linked, []], 'said on the page, not in a toast that covers its buttons'); // CHANGED: a statement is read alone, with nothing above it
  assert.deepEqual([client.note(), extra.toasts], ['', []], 'nothing above the statement, and no toast that covers its buttons');
  await settle(); await settle();
  // assert.ok(w.calls.some((c) => c.path === '/api/v1/meets/meet-0001/push'), 'push is registered for the meet (its kind not known yet)'); // CHANGED: push waits until the server says the meet's kind
  assert.equal(w.calls.some((c) => c.path === '/api/v1/meets/meet-0001/push'), false, 'no push before the meet\'s kind is known');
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

// Why: the statement is accepted before rounds show.
// Then only what the call returned is shown again, and the ballot carries this app's kind.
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

// Why: 403 not_available on my-rounds, accept or check-in is a gated answer.
// The meet's content is hidden, the server's text shows, and a round of the old list can no longer be opened.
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

// Why: a session change hides every meet, frees held ballots and registers push again with the meet-free call first.
// A rounds answer to a call sent before the change is not shown.
each('a session change hides every meet; a late rounds answer is not shown', async (kind) => {
  let release;
  // CHANGED: GET /meets lists both meets, so OTHER is not hidden as gated at the start (only the session change is tested).
  const { client, store, w, state } = rig(kind, { server: { '/my-rounds': () => new Promise((r) => { release = () => r({ status: 200, body: ROUNDS }); }), '/api/v1/meets': () => ({ status: 200, body: { meets: [{ id: MEET }, { id: OTHER }] } }) } });
  // store.set(KEYS.device, { [MEET]: DEVICE, [OTHER]: DEVICE }); store.set(KEYS.meet, { meetId: MEET }); store.set(KEYS.accepted, { [MEET]: 'test-1' }); // CHANGED: MEET is the account's (a link meet does not hide now)
  store.set(KEYS.device, { [OTHER]: DEVICE }); store.set(KEYS.meet, { meetId: MEET }); store.set(KEYS.accepted, { [MEET]: 'test-1' });
  client.outbox.setMeetMine(MEET, true); // an earlier list showed this app's rounds there
  await client.start(); await settle();
  // client.sessionSeen(P('A')); // CHANGED: the fake server is signed in to the same account (a new mark from outside a
  // check now needs a check of its own before an account's calls go)
  as(state, client, P('A'));
  const loading = client.load(); await settle();
  // client.sessionSeen(P('B')); // CHANGED: through the fake server too
  as(state, client, P('B')); // the session changes while the call is out
  release(); await loading; await settle();
  assert.equal(client.isHidden(MEET, 'panel-0001'), true, 'the late answer showed nothing');
  // assert.equal(client.isHidden(OTHER, 'panel-0009'), true); // CHANGED: a meet with a device token here stays as it is
  assert.equal(client.isHidden(OTHER, 'panel-0009'), false, 'a link meet stays');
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

// Why: with the switch off nothing is sent, but a session change still hides (nothing stays readable on a shared device), and an old worker record is emptied only where push was used.
each('switch off: a session change hides and sends nothing; no listener', async (kind) => {
  const { client, store, w } = rig(kind, { on: false });
  store.set(KEYS.device, { [MEET]: DEVICE });
  store.set(KEYS.meet, { meetId: OTHER }); // an account's meet (no device token here)
  client.sessionSeen(P('A'));
  client.sessionSeen(P('B'));
  await client.start(); await client.load(); await client.meetsCall(); await settle();
  assert.deepEqual(w.calls, []);
  assert.equal(store.get(KEYS.push, null), null, 'nothing is queued either');
  // assert.equal(client.isHidden(MEET, 'panel-0001'), true); // CHANGED: only a meet with no device token hides
  assert.equal(client.isHidden(OTHER, 'panel-0001'), true);
  assert.equal(client.isHidden(MEET, 'panel-0001'), false, 'a link meet stays');
  // assert.deepEqual(Object.keys(w.listeners), ['pagehide'], 'only the pagehide that drops a link token'); // CHANGED: another page's hide and a back-forward restore are watched with the switch off too (they send nothing)
  assert.deepEqual(Object.keys(w.listeners).sort(), ['pagehide', 'pageshow', 'storage'], 'no online listener: nothing is sent');
  client.startLink({ meetId: MEET, token: TOKEN });
  assert.equal(client.link(), null, 'no link page with the switch off');
});

// Why: the worker fetches a notice only when the page saw a live session.
// Offline, the last known state stays and no live session is claimed. A new signed-in state goes through the app's own
// profile path when it has one.
each('live check: sessionOk only from a live answer; a change goes through the app\'s profile path', async (kind) => {
  // The account lists no meet here (GET /meets is empty), so nothing is held.
  const { client, state, extra } = rig(kind, { profile: { state: 'in', profile: P('A') }, server: { '/api/v1/meets': () => ({ status: 200, body: { meets: [] } }) } });
  await client.liveCheck();
  assert.equal(client.sessionOk(), true);
  state.profile = { state: 'unknown' };
  await client.liveCheck();
  assert.equal(client.sessionOk(), false);
  state.profile = { state: 'in', profile: P('B') };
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

// Why: with the switch off another open page's hide must still put away a hidden round here (a shared device), and a back-forward restore must check again.
// Neither sends anything.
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
  client.sessionSeen(P('A'));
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
  client.sessionSeen(P('A'));
  client.sessionSeen(P('B'));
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

// Why: on iPhone and iPad Safari outside the home-screen app, push cannot work.
// The link page must offer the two ways. iPadOS Safari reports a Mac with touch, so the platform check is needed too.
test('homeScreenNeeded: iPhone and iPad Safari outside the home-screen app only', () => {
  const w = (nav, standalone = false) => ({ navigator: nav, matchMedia: () => ({ matches: standalone }) });
  assert.equal(homeScreenNeeded(w({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)' })), true);
  assert.equal(homeScreenNeeded(w({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 5 })), true, 'iPadOS');
  assert.equal(homeScreenNeeded(w({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 0 })), false, 'a Mac');
  assert.equal(homeScreenNeeded(w({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)' }, true)), false, 'the home-screen app');
  assert.equal(homeScreenNeeded(w({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)', standalone: true })), false);
});

// Why: each app lists and registers push only for its own kind of round.
// A list of only the other app's rounds is not a gated answer (nothing hides) and the meet gets no push here (the other
// app registers it).
each('kind: only this app\'s rounds list; a list of the other kind hides nothing and registers no push', async (kind) => {
  const other = kind === 'debate' ? 'speech' : 'debate';
  // CHANGED: the lists carry the meet's kinds (the server always sends them; the app no longer guesses from rounds).
  // let body = { ...ROUNDS, rounds: [{ ...ROUND('panel-0001'), kind: other }] };
  let body = { ...ROUNDS, kinds: [other], rounds: [{ ...ROUND('panel-0001'), kind: other }] };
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
  // body = { ...ROUNDS, rounds: [{ ...ROUND('panel-0001'), kind: other }, { ...ROUND('panel-0002'), kind }] }; // CHANGED: with the kinds
  body = { ...ROUNDS, kinds: [other, kind], rounds: [{ ...ROUND('panel-0001'), kind: other }, { ...ROUND('panel-0002'), kind }] };
  await client.load(); await settle();
  assert.deepEqual(client.rounds().map((r) => r.panelId), ['panel-0002']);
  assert.equal(client.outbox.isMine(MEET), true);
  assert.equal(w.calls.filter((c) => c.path === '/api/v1/meets/meet-0001/push').length, 1, 'registered once its list shows this app\'s round');
  client.submit(MEET, { panelId: 'panel-0002', panelVersion: 1, schemaVersion: 2, kind }, { a: 1 }); await settle();
  assert.equal(w.calls.find((c) => c.path.endsWith('/ballots')).body.kind, kind, 'the ballot kind comes from the round');
});

// Why: on a shared device, another account that judges the same panel must never see, open or reuse the first account's ballot.
// It gets its own, with a new id.
each('owner: another account never sees or reuses a ballot for the same panel', async (kind) => {
  const { client, store, w, state } = rig(kind);
  // store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET }); // CHANGED: a meet reached by a link is the device's (next test); this one is the account's only
  store.set(KEYS.meet, { meetId: MEET });
  // client.sessionSeen(P('A')); // CHANGED: the fake server is signed in to the same account
  as(state, client, P('A'));
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { rfd: 'A private RFD' }); await settle();
  assert.deepEqual(client.itemOf(MEET, 'panel-0001').payload, { rfd: 'A private RFD' });
  // client.sessionSeen(P('B')); // CHANGED: the fake server is signed in to the same account
  as(state, client, P('B'));
  assert.equal(client.itemOf(MEET, 'panel-0001'), null, 'B sees no ballot of A');
  // assert.equal(client.visible(MEET, 'panel-0001', 'in:' + A.shortHash(JSON.stringify(['A', []]))), false); // CHANGED: A's mark is made from its account_mark
  assert.equal(client.visible(MEET, 'panel-0001', A.sessionMarkOf(P('A'))), false);
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { rfd: 'B own' }); await settle(); await settle();
  const ids = w.calls.filter((c) => c.path.endsWith('/ballots')).map((c) => c.body.client_ballot_id);
  assert.equal(new Set(ids).size, 2, 'B\'s ballot has its own id');
  assert.deepEqual(client.itemOf(MEET, 'panel-0001').payload, { rfd: 'B own' });
});

// Why: a list loaded for one meet must never open a round under another meet (a tapped notice or another page can change the current meet while the call is out).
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

// Why: another open page that deletes a round for good (the meet record) or sends a ballot must reach this page too, so it puts the deleted round away instead of saving it back.
each('another page\'s meet record or outbox change reaches the app', (kind) => {
  const { w, extra } = rig(kind);
  const n = extra.hidden.length;
  w.fire('storage', { key: KEYS.meets }); w.fire('storage', { key: KEYS.outbox }); w.fire('storage', { key: 'x.unrelated' });
  assert.equal(extra.hidden.length, n + 2);
});

// Why: a signed-in judge with no link reaches a meet through the account.
// GET /meets keeps those meets, so a tapped notice for one opens it; they go with the account on a session change.
each('the account\'s meets from GET /meets are held; they go on a session change', async (kind) => {
  const { client, store } = rig(kind, { profile: { state: 'in', profile: P('A') }, server: { '/api/v1/meets': () => ({ status: 200, body: { meets: [{ id: OTHER }] } }) } });
  await client.liveCheck();
  await client.meetsCall({ hideMissing: false });
  assert.deepEqual(store.get(KEYS.listed, null), [OTHER]);
  assert.equal(client.useMeet(OTHER), true);
  client.sessionSeen(P('B'));
  assert.equal(store.get(KEYS.listed, null), null);
});

// Why: GET /meets carries at most 20 tokens.
// A held meet whose token was not sent is not "left out" by the answer and must not be hidden as gated.
each('a meet whose token was not sent is not hidden by GET /meets', async (kind) => {
  const { client, store } = rig(kind, { server: { '/api/v1/meets': () => ({ status: 200, body: { meets: [] } }) } });
  const devices = {};
  for (let i = 0; i < 22; i++) devices['meet-' + String(i).padStart(4, '0')] = 'T' + String(i).padStart(2, '0') + 'x'.repeat(17);
  store.set(KEYS.device, devices);
  await client.meetsCall();
  assert.equal(client.isHidden('meet-0000', 'p'), true, 'sent and left out: hidden');
  assert.equal(client.isHidden('meet-0021', 'p'), false, 'not sent: not hidden');
});

// Why: account_mark is required: a signed-in answer without it is an unknown session (a change), under which no account's item shows or goes.
// A device's items are not affected.
// CHANGED: was 'a profile answer without the mark but the same name and teams is not a session change' (the
// name-and-teams mark is gone).
each('a signed-in answer without account_mark is an unknown session', async (kind) => {
  const { client, store, state, w } = rig(kind);
  store.set(KEYS.device, { [OTHER]: DEVICE }); store.set(KEYS.meet, { meetId: MEET });
  // client.sessionSeen({ displayName: 'A', account_mark: 'm'.repeat(32) }); // CHANGED: the account's own fixture
  as(state, client, P('A'));
  const mark = store.get(KEYS.session, null).mark;
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 'A' }); await settle(); await settle();
  const sent = () => w.calls.filter((c) => c.path.endsWith('/ballots')).length;
  const before = sent();
  // assert.equal(client.sessionSeen(P('A')), false); // CHANGED: no account_mark is an unknown session: a change
  state.profile = { state: 'in', profile: { displayName: 'A' } };
  assert.equal(client.sessionSeen({ displayName: 'A' }), true);
  // assert.equal(store.get(KEYS.session, null).mark, mark, 'the stored mark stays'); // CHANGED: the stored mark is the unknown one
  assert.equal(store.get(KEYS.session, null).mark, A.MARK_UNKNOWN);
  // assert.equal(client.isHidden(MEET, 'p'), false); // CHANGED: a change hides, as any change does
  assert.equal(client.itemOf(MEET, 'panel-0001'), null, 'A\'s ballot does not show');
  assert.equal(client.submit(MEET, { panelId: 'panel-0002', panelVersion: 1, schemaVersion: 2 }, { v: '?' }), null, 'nothing is made under an unknown session');
  // assert.equal(client.ownerFor(OTHER), 'device:' + OTHER, 'a device meet keeps its owner'); // CHANGED: a link meet's owner is its link's own (meet and token)
  assert.equal(client.ownerFor(OTHER), DEV(OTHER), 'a device meet keeps its owner');
  await client.outbox.online(); await settle(); await settle();
  assert.equal(sent(), before, 'nothing of an account goes');
  // assert.equal(client.sessionSeen(P('C')), true, 'another name is a change'); // CHANGED: see the line below
  state.profile = { state: 'in', profile: P('A') };
  assert.equal(client.sessionSeen(P('A')), true, 'the account again is a change back');
  assert.equal(store.get(KEYS.session, null).mark, mark);
});

// Why: the ballot's kind is the round's own, not the app's: a round the server marks with a kind is sent with it.
each('the ballot kind is the round\'s', async (kind) => {
  const other = kind === 'debate' ? 'speech' : 'debate';
  const { client, store, w } = rig(kind);
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET });
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2, kind: other }, { a: 1 }); await settle(); // right after the client starts its first send pass
  assert.equal(w.calls.find((c) => c.path.endsWith('/ballots')).body.kind, other);
});

// Why: another page can change the current meet before its storage event arrives here.
// A list of the old meet must not open a round under the new one meanwhile.
each('listed() refuses a list of a meet that is no longer current', async (kind) => {
  const { client, store } = rig(kind, { server: { '/my-rounds': () => ({ status: 200, body: ROUNDS }) } });
  store.set(KEYS.device, { [MEET]: DEVICE, [OTHER]: DEVICE }); store.set(KEYS.meet, { meetId: MEET }); store.set(KEYS.accepted, { [MEET]: 'test-1' });
  await client.load();
  assert.ok(client.listed('panel-0001'));
  store.set(KEYS.meet, { meetId: OTHER }); // written by another page; no event yet
  assert.equal(client.listed('panel-0001'), null);
});

// Why: a meet reached by a link belongs to the device token, whoever signs in or out.
// A link judge who signs in keeps their own ballot (the same id, the next rev), and no second ballot is made for the
// panel.
each('a link judge who signs in keeps their own ballot (device-owned)', async (kind) => {
  const { client, store, w } = rig(kind);
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET });
  client.sessionSeen(null);
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 1 }); await settle(); await settle();
  client.sessionSeen(P('A')); // the judge signs in
  assert.deepEqual(client.itemOf(MEET, 'panel-0001').payload, { v: 1 }, 'still theirs');
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 2 }); await settle(); await settle();
  const sent = w.calls.filter((c) => c.path.endsWith('/ballots')).map((c) => c.body.client_ballot_id + '@' + c.body.rev);
  assert.equal(new Set(sent.map((x) => x.split('@')[0])).size, 1, 'one ballot id for the panel');
  assert.ok(sent.at(-1).endsWith('@2'), 'the fix is the next rev');
  // assert.equal(client.ownerFor(MEET), 'device:' + MEET); // CHANGED: a link meet's owner is its link's own (meet and token)
  assert.equal(client.ownerFor(MEET), DEV(MEET));
});

// Why: the same account with its account_mark is one owner across sessions.
// Its ballot is still found after a sign-out and sign-in, and the fix is the next rev of the same ballot.
// CHANGED: was 'the same account's first account_mark re-owns its ballots' (there is no other mark to re-own from).
each('the same account after a sign-out and sign-in keeps its ballot', async (kind) => {
  const { client, store, w, state } = rig(kind);
  store.set(KEYS.meet, { meetId: MEET });
  as(state, client, P('A'));
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 1 }); await settle(); await settle();
  // as(state, client, { displayName: 'A', account_mark: 'm'.repeat(32) }); // CHANGED: a sign-out, then the same account
  as(state, client, null);
  as(state, client, P('A'));
  assert.deepEqual(client.itemOf(MEET, 'panel-0001').payload, { v: 1 });
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 2 }); await settle(); await settle();
  assert.equal(new Set(w.calls.filter((c) => c.path.endsWith('/ballots')).map((c) => c.body.client_ballot_id)).size, 1);
});

// Why: an account-only ballot waiting while another account signs in must not be sent with the other account's session (it would be filed under the wrong judge).
// It waits for its own account.
each('another account\'s waiting ballot is not sent under this session', async (kind) => {
  let up = false;
  const { client, store, w, state } = rig(kind, { server: { '/ballots': () => (up ? { status: 200, body: { state: 'submitted' } } : { status: 503 }) } });
  store.set(KEYS.meet, { meetId: MEET });
  // client.sessionSeen(P('A')); // CHANGED: the fake server is signed in to the same account
  as(state, client, P('A'));
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 'A' }); await settle(); await settle();
  // client.sessionSeen(P('B')); // CHANGED: the fake server is signed in to the same account
  as(state, client, P('B'));
  up = true;
  const before = w.calls.filter((c) => c.path.endsWith('/ballots')).length;
  await client.outbox.online(); await settle();
  assert.equal(w.calls.filter((c) => c.path.endsWith('/ballots')).length, before, 'A\'s ballot waits for A');
  // client.sessionSeen(P('A')); // CHANGED: the fake server is signed in to the same account
  as(state, client, P('A'));
  await client.outbox.online(); await settle();
  assert.equal(w.calls.filter((c) => c.path.endsWith('/ballots')).length, before + 1, 'and goes when A is back');
});

// Why: the server keeps one ballot per panel and judge row; 409 ballot_exists keeps the draft and says so, once.
each('409 ballot_exists keeps the draft and shows its fixed line', async (kind) => {
  const { client, store, state } = rig(kind, { server: { '/ballots': () => ({ status: 409, body: { error: 'ballot_exists' } }) } });
  store.set(KEYS.meet, { meetId: MEET });
  as(state, client, P('A')); // an account's ballot goes once the page saw the account live
  const it = client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 1 }); await settle(); await settle();
  const now = client.itemOf(MEET, 'panel-0001');
  assert.deepEqual([now.status, now.payload, A.itemLine(now)], ['final', { v: 1 }, A.TEXT.exists]);
  void it;
});

// Why: push must reach a judge before the draw, when no round is assigned yet.
// The meet's kinds (GET /meets or my-rounds) decide, and a meet whose kinds are not known gets none (one notice never
// comes twice).
// CHANGED: the name ended 'no kinds registers'; a meet with no kinds now gets no push.
each('kinds at meet level: push before any round; another kind\'s meet gets none; no kinds gets none', async (kind) => {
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
  // assert.deepEqual([pushed.has(MEET), pushed.has(OTHER), pushed.has('meet-0003')], [true, false, true]); // CHANGED: no kinds, no push (the server always sends kinds)
  assert.deepEqual([pushed.has(MEET), pushed.has(OTHER), pushed.has('meet-0003')], [true, false, false]);
  assert.deepEqual(client.rounds(), [], 'no round yet: registered all the same');
});

// Why: an ended meet must leave nothing behind in the client's records.
// Its token, its statement answer and its hide record go, so the records do not grow for ever.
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

// Why: a device that was not opened for a long time must still forget an ended meet's device token.
// The meet record that says the meet is over must outlive the sweep that reads it.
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

// Why: with the switch off where push was used, no notice may come for a feature that is off.
// The worker's record is pending with no token, and the subscription is ended here (no request to the server).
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

// Why: the stored mark can be stale when the page opens (another page of the site changed the account).
// An account's waiting ballot must not go with another account's cookie, where a refusal would mark it moved or delete
// it.
each('a stale stored mark at start: an account ballot waits for its own account', async (kind) => {
  const { client, store, w, state } = rig(kind);
  store.set(KEYS.meet, { meetId: MEET });
  as(state, client, P('A'));
  const sentAt = () => w.calls.filter((c) => c.path.endsWith('/ballots')).length;
  state.profile = { state: 'in', profile: P('B') }; // the cookie is B's now; the stored mark is still A's
  const it = client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 'A' }); await settle(); await settle();
  assert.equal(sentAt(), 0, 'not sent with B\'s session');
  assert.equal(client.outbox.items()[it.id].status, 'waiting', 'kept, not moved or deleted');
  state.profile = { state: 'in', profile: P('A') };
  as(state, client, P('A'));
  await client.outbox.online(); await settle(); await settle();
  assert.equal(sentAt(), 1, 'it goes once the page saw A live');
});

// Why: when the session changes while a ballot is out, a refusal may be the new session's.
// The ballot must wait for its owner, not be marked moved, final, held or deleted.
each('a session change while a ballot is out: a refusal keeps it waiting', async (kind) => {
  let swap;
  const { client, store, state } = rig(kind, { server: { '/ballots': () => { swap(); return { status: 409, body: { error: 'not_your_panel' } }; } } });
  store.set(KEYS.meet, { meetId: MEET });
  as(state, client, P('A'));
  swap = () => store.set(KEYS.session, { mark: 'in:other' }); // another page saw B sign in while the send was out
  const it = client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 'A' }); await settle(); await settle();
  assert.equal(client.outbox.items()[it.id].status, 'waiting');
});

// Why: an account judge who later opens the organiser's link for the same meet must keep the draft and ballot made before.
// A fix must go with the same ballot id (a new id answers 409 ballot_exists).
// CHANGED: the server says the link is the account's own (same_account: true); only then does the work move.
each('a link for a meet the account reached first: its ballot moves to the device', async (kind) => {
  // CHANGED: the server echoes the session's account_mark with same_account.
  const { client, store, w, state } = rig(kind, { server: { '/api/v1/meets': () => ({ status: 500 }), '/device': () => ({ status: 200, body: { device_token: DEVICE, same_account: true, account_mark: P('A').account_mark } }) } }); // no list: seen comes from the exchange
  await client.start(); await settle();
  store.set(KEYS.meet, { meetId: MEET });
  as(state, client, P('A'));
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 1 }); await settle(); await settle();
  client.startLink({ meetId: MEET, token: TOKEN }); await client.continueLink(); await settle();
  assert.deepEqual(client.itemOf(MEET, 'panel-0001').payload, { v: 1 }, 'still there under the device');
  // assert.equal(client.itemOf(MEET, 'panel-0001').owner, 'device:' + MEET); // CHANGED: a link meet's owner is its link's own (meet and token)
  assert.equal(client.itemOf(MEET, 'panel-0001').owner, DEV(MEET));
  assert.ok(Number.isFinite(store.get(KEYS.meets, {})[MEET].seen), 'the keep time starts at the exchange');
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 2 }); await settle(); await settle();
  assert.equal(new Set(w.calls.filter((c) => c.path.endsWith('/ballots')).map((c) => c.body.client_ballot_id)).size, 1);
});

// Why: a ballot the server answered for good (moved, or ballot_exists) must not be sent again by another tap.
each('a final or moved ballot is not sent again', async (kind) => {
  const { client, store, w, state } = rig(kind, { server: { '/ballots': () => ({ status: 409, body: { error: 'ballot_exists' } }) } });
  store.set(KEYS.meet, { meetId: MEET });
  as(state, client, P('A'));
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 1 }); await settle(); await settle();
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 2 }); await settle(); await settle();
  assert.equal(w.calls.filter((c) => c.path.endsWith('/ballots')).length, 1);
  assert.equal(client.itemOf(MEET, 'panel-0001').status, 'final');
});

// Why: each start must not post every meet again.
// A meet already registered with this session and push token is left alone.
each('a second start does not register a registered meet again', async (kind) => {
  const { client, store, w } = rig(kind);
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET });
  store.set(KEYS.meets, { [MEET]: { mine: true, seen: 1_000_000 } }); // the server said the meet is this app's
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

// Why: with no live answer about the session (offline, a server error on the profile), the cookie may belong to anyone.
// An account's waiting ballot must wait, not go with an unknown session.
each('no live answer about the session: an account ballot waits', async (kind) => {
  const { client, store, w, state } = rig(kind);
  store.set(KEYS.meet, { meetId: MEET });
  as(state, client, P('A'));
  state.profile = { state: 'unknown' };
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 'A' }); await settle(); await settle();
  assert.equal(w.calls.filter((c) => c.path.endsWith('/ballots')).length, 0);
  assert.equal(w.timers.filter((t) => t.ms === 0).length, 0, 'no timer that fires again at once for the waiting ballot');
  state.profile = { state: 'in', profile: P('A') };
  await client.liveCheck(); await settle(); await settle();
  assert.equal(w.calls.filter((c) => c.path.endsWith('/ballots')).length, 1, 'the next live check sends it');
});

// Why: when one send in a pass reveals a new session (another page's sign-in), the next waiting ballot of the old account must not go in the same pass.
each('a session change between two sends: the second ballot waits', async (kind) => {
  let mode = 'down';
  const { client, store, w, state } = rig(kind, { server: { '/ballots': () => {
    if (mode === 'down') return { status: 503 };
    store.set(KEYS.session, { mark: 'in:other' }); return { status: 200, body: { state: 'submitted' } };
  } } });
  store.set(KEYS.meet, { meetId: MEET });
  as(state, client, P('A'));
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 1 }); await settle(); await settle();
  client.submit(MEET, { panelId: 'panel-0002', panelVersion: 1, schemaVersion: 2 }, { v: 2 }); await settle(); await settle();
  mode = 'swap';
  const before = w.calls.filter((c) => c.path.endsWith('/ballots')).length;
  await client.outbox.online(); await settle(); await settle();
  assert.equal(w.calls.filter((c) => c.path.endsWith('/ballots')).length, before + 1, 'one went; the other waits for its account');
});

// Why: a meet GET /meets lists is still live.
// Its keep time starts again, also when the server sends no kinds, so its device token is not dropped while the meet
// goes on.
each('GET /meets: every listed meet is seen now', async (kind) => {
  const { client, store } = rig(kind, { server: { '/api/v1/meets': () => ({ status: 200, body: { meets: [{ id: MEET, kinds: [kind] }, { id: OTHER }] } }) } });
  store.set(KEYS.device, { [MEET]: DEVICE });
  await client.meetsCall({ hideMissing: false });
  const m = store.get(KEYS.meets, {});
  assert.deepEqual([Number.isFinite((m[MEET] || {}).seen), Number.isFinite((m[OTHER] || {}).seen)], [true, true]);
});

// Why: the one owner rule: a link room shows whoever is signed in.
// Another account's, a hidden meet's, or a device room whose token is gone does not; with no owner (signed out, unknown
// session) an account room does not.
each('visible: device rooms stay after a session change; other accounts and hidden meets do not', async (kind) => {
  const { client, store, state } = rig(kind);
  store.set(KEYS.device, { [MEET]: DEVICE });
  as(state, client, P('A'));
  const a = A.sessionMarkOf(P('A'));
  // A session change hides every meet until a later list shows its rounds again; here the list is played by show().
  const shown = () => { client.hide.show(MEET, ['panel-0001']); client.hide.show(OTHER, ['panel-0001']); };
  // assert.equal(client.visible(MEET, 'panel-0001', 'device:' + MEET), true, 'a link room, signed in'); // CHANGED: a link meet's owner is its link's own (meet and token)
  assert.equal(client.visible(MEET, 'panel-0001', DEV(MEET)), true, 'a link room, signed in');
  as(state, client, null); shown();
  // assert.equal(client.visible(MEET, 'panel-0001', 'device:' + MEET), true, 'a link room, signed out'); // CHANGED: a link meet's owner is its link's own (meet and token)
  assert.equal(client.visible(MEET, 'panel-0001', DEV(MEET)), true, 'a link room, signed out');
  // assert.equal(client.visible(MEET, 'panel-0001', 'device:' + OTHER), false, 'the device mark of a different meet'); // CHANGED: a link meet's owner is its link's own (meet and token)
  assert.equal(client.visible(MEET, 'panel-0001', DEV(OTHER)), false, 'the device mark of a different meet');
  assert.equal(client.visible(OTHER, 'panel-0001', a), false, 'signed out: no account room');
  assert.equal(client.visible(OTHER, 'panel-0001', null), false, 'no owner: never shown');
  as(state, client, P('B')); shown();
  assert.equal(client.visible(OTHER, 'panel-0001', a), false, 'another account');
  as(state, client, P('A')); shown();
  assert.equal(client.visible(OTHER, 'panel-0001', a), true, 'the same account');
  client.hideMeets([MEET]);
  // assert.equal(client.visible(MEET, 'panel-0001', 'device:' + MEET), false, 'a hidden meet'); // CHANGED: a link meet's owner is its link's own (meet and token)
  assert.equal(client.visible(MEET, 'panel-0001', DEV(MEET)), false, 'a hidden meet');
  store.set(KEYS.device, {});
  client.hide.show(MEET, ['panel-0001']);
  // assert.equal(client.visible(MEET, 'panel-0001', 'device:' + MEET), false, 'a device room whose token is gone'); // CHANGED: a link meet's owner is its link's own (meet and token)
  assert.equal(client.visible(MEET, 'panel-0001', DEV(MEET)), false, 'a device room whose token is gone');
});

// Why: an account's ballot must go with the session alone, never with the device token another judge's link left for the same meet (the server could file it under that judge).
each('an account ballot carries no device token; a device ballot does', async (kind) => {
  const { client, store, w, state } = rig(kind);
  store.set(KEYS.meet, { meetId: MEET });
  as(state, client, P('A'));
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 'A' }); await settle(); await settle();
  store.set(KEYS.device, { [MEET]: DEVICE }); // another judge's link on this device, later
  const it = Object.values(client.outbox.items())[0];
  store.set(KEYS.outbox, { [it.id]: { ...it, status: 'waiting', nextAt: 0, rev: 2, payload: { v: 'A2' } } });
  await client.outbox.online(); await settle(); await settle();
  const sends = w.calls.filter((c) => c.path.endsWith('/ballots'));
  assert.equal(sends.length, 2);
  assert.equal(sends.every((c) => !(A.DEVICE_HEADER in c.headers)), true, 'never the device token');
  client.submit(MEET, { panelId: 'panel-0002', panelVersion: 1, schemaVersion: 2 }, { v: 'D' }); await settle(); await settle();
  assert.equal(w.calls.filter((c) => c.path.endsWith('/ballots')).at(-1).headers[A.DEVICE_HEADER], DEVICE, 'a device ballot carries it');
});

// Why: a refusal of an account's ballot may be the answer to another account's cookie (a sign-in on another page that the stored mark does not show yet).
// It is taken for good only after a fresh check says the same account.
each('a refusal of an account ballot: a fresh check first; another account keeps it waiting', async (kind) => {
  const { client, store, state } = rig(kind, { server: { '/ballots': () => { state.profile = { state: 'in', profile: P('B') }; return { status: 409, body: { error: 'not_your_panel' } }; } } });
  store.set(KEYS.meet, { meetId: MEET });
  as(state, client, P('A'));
  const it = client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 'A' }); await settle(); await settle();
  assert.equal(client.outbox.items()[it.id].status, 'waiting', 'not moved: the cookie was B\'s');
});

// Why: when the session check gets no answer (a server error) while an account's ballot waits, the check must run again later by itself, or the ballot waits until the judge reloads.
// With nothing waiting no timer is set.
each('no answer to the session check: it runs again later while an account ballot waits', async (kind) => {
  const { client, store, state, w } = rig(kind);
  store.set(KEYS.meet, { meetId: MEET });
  state.profile = { state: 'unknown' };
  await client.liveCheck();
  assert.equal(w.timers.filter((t) => t.ms === 5000).length, 0, 'nothing waits: no timer');
  as(state, client, P('A'));
  state.profile = { state: 'unknown' };
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 'A' }); await settle(); await settle();
  assert.equal(w.timers.filter((t) => t.ms === 5000).length, 1, 'the check again in 5 s');
});

// Why: a fresh session check with no answer while an account's ballot already waits must set the next check itself.
each('a fresh check with no answer while an account ballot waits sets the next check', async (kind) => {
  const { client, store, state, w } = rig(kind, { server: { '/ballots': () => ({ status: 503 }) } });
  store.set(KEYS.meet, { meetId: MEET });
  as(state, client, P('A'));
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 'A' }); await settle(); await settle();
  const n = () => w.timers.filter((t) => t.ms === 5000).length;
  const before = n();
  state.now += 6000; state.profile = { state: 'unknown' };
  await client.liveCheck();
  assert.equal(n(), before + 1);
});

// Why: a check of the last 5 seconds is used again, so a run of sends makes one profile call, not one per ballot.
// After 5 seconds the next send checks again.
each('the session check before a send is used again for 5 seconds', async (kind) => {
  const { client, store, state, w } = rig(kind, { server: { '/api/v1/me/profile': () => ({ status: 200, body: {} }) } });
  store.set(KEYS.meet, { meetId: MEET });
  as(state, client, P('A'));
  let reads = 0; const prof = state.profile; Object.defineProperty(state, 'profile', { get: () => { reads++; return prof; }, set: () => {}, configurable: true });
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 1 }); await settle(); await settle();
  client.submit(MEET, { panelId: 'panel-0002', panelVersion: 1, schemaVersion: 2 }, { v: 2 }); await settle(); await settle();
  assert.equal(reads, 1, 'one check for both');
  state.now += 6000;
  client.submit(MEET, { panelId: 'panel-0003', panelVersion: 1, schemaVersion: 2 }, { v: 3 }); await settle(); await settle();
  assert.equal(reads, 2);
  assert.equal(w.calls.filter((c) => c.path.endsWith('/ballots')).length, 3);
});

// Why: within one pass, a later ballot must be checked again just before it goes.
// A cookie that changed during the earlier sends (another page signed in) shows up only in a fresh check.
each('a later ballot in one pass is checked again just before it goes', async (kind) => {
  let mode = 'down';
  const { client, store, state, w } = rig(kind, { server: { '/ballots': () => {
    if (mode === 'down') return { status: 503 };
    state.now += 10_000; state.profile = { state: 'in', profile: P('B') }; // the cookie is B's after the first send
    return { status: 200, body: { state: 'submitted' } };
  } } });
  store.set(KEYS.meet, { meetId: MEET });
  as(state, client, P('A'));
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 1 }); await settle(); await settle();
  client.submit(MEET, { panelId: 'panel-0002', panelVersion: 1, schemaVersion: 2 }, { v: 2 }); await settle(); await settle();
  mode = 'up'; state.now += 10_000;
  const before = w.calls.filter((c) => c.path.endsWith('/ballots')).length;
  await client.outbox.online(); await settle(); await settle();
  assert.equal(w.calls.filter((c) => c.path.endsWith('/ballots')).length, before + 1, 'the second waits for A');
});

// Why: a device must not subscribe to push (or fetch the push key) before it holds a meet of this app's kind.
// Once the server says a held meet is this app's, it subscribes and registers.
each('push: no subscription before a meet of this kind; then it subscribes and registers', async (kind) => {
  const { client, store, w } = rig(kind, { server: { '/api/v1/meets': () => ({ status: 200, body: { meets: [{ id: MEET, kinds: [kind] }] } }) } });
  w.Notification.permission = 'granted'; w.sub = null;
  await client.start(); await settle(); await settle();
  assert.equal(w.calls.some((c) => c.path.endsWith('/push/key')), false, 'no key fetch');
  assert.equal(w.sub, null, 'no subscription');
  store.set(KEYS.device, { [MEET]: DEVICE });
  await client.meetsCall({ hideMissing: false }); await settle(); await settle(); await settle();
  assert.ok(w.sub, 'subscribed once the meet is this app\'s');
  assert.ok(w.calls.some((c) => c.path === '/api/v1/meets/' + MEET + '/push'));
});

// Why: with the switch off nothing may be sent, also by a path that reaches the outbox indirectly (a release, a re-own).
// The outbox and the push queue share one gate with the switch.
each('switch off: a waiting ballot is never sent', async (kind) => {
  const { client, store, w } = rig(kind, { on: false });
  // store.set(KEYS.outbox, { x: { id: 'x', meetId: MEET, panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2, rev: 1, payload: {}, status: 'waiting', tries: 0, nextAt: 0, owner: 'device:' + MEET } }); // CHANGED: a link meet's owner is its link's own (meet and token)
  store.set(KEYS.outbox, { x: { id: 'x', meetId: MEET, panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2, rev: 1, payload: {}, status: 'waiting', tries: 0, nextAt: 0, owner: DEV(MEET) } });
  store.set(KEYS.device, { [MEET]: DEVICE });
  await client.outbox.flush(); await client.outbox.online(); client.outbox.release(); await settle(); await settle();
  assert.deepEqual(w.calls, []);
});

// Why: a ballot refused for want of a session (401) must go again by itself after a sign-in or a new link, not only after another tap.
each('a 401 refusal goes again after a session change', async (kind) => {
  let code = 401;
  const { client, store, state, w } = rig(kind, { server: { '/ballots': () => ({ status: code, body: {} }) } });
  store.set(KEYS.meet, { meetId: MEET }); store.set(KEYS.device, { [MEET]: DEVICE });
  as(state, client, P('A'));
  const it = client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 1 }); await settle(); await settle();
  assert.equal(client.outbox.items()[it.id].status, 'refused');
  code = 200;
  as(state, client, P('B')); await settle(); await settle();
  assert.equal(w.calls.filter((c) => c.path.endsWith('/ballots')).length, 2, 'sent again with the new session');
});

// Why: a ballot the server refused as the other app's kind cannot be fixed here: another tap sends nothing.
each('a wrong_kind ballot is not sent again', async (kind) => {
  const { client, store, state, w } = rig(kind, { server: { '/ballots': () => ({ status: 422, body: { error: 'wrong_kind' } }) } });
  store.set(KEYS.meet, { meetId: MEET });
  as(state, client, P('A'));
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 1 }); await settle(); await settle();
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 1 }); await settle(); await settle();
  assert.equal(w.calls.filter((c) => c.path.endsWith('/ballots')).length, 1);
  assert.equal(A.sentForGood(client.itemOf(MEET, 'panel-0001')), true);
});

// Why: a meet held only from another account (its kept ballot), with no owner now, must get no push registration.
each('a held meet of another account gets no push registration after a sign-out', async (kind) => {
  const { client, store, state, w } = rig(kind);
  store.set(KEYS.meet, { meetId: MEET });
  as(state, client, P('A'));
  store.set(KEYS.listed, [MEET]); client.outbox.setMeetMine(MEET, true);
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 'A' }); await settle(); await settle();
  as(state, client, null);
  const before = w.calls.filter((c) => c.path === '/api/v1/meets/' + MEET + '/push').length;
  await client.start(); await settle(); await settle();
  assert.equal(w.calls.filter((c) => c.path === '/api/v1/meets/' + MEET + '/push').length, before);
});

// Why: a GET /meets answer to a call sent before a session change is the old account's: it must change nothing now.
each('a late GET /meets answer after a session change changes nothing', async (kind) => {
  const held = []; // every GET /meets waits until released (the first sight sends one too); A's list MEET, B's OTHER
  const { client, store, state, w } = rig(kind, { server: { '/api/v1/meets': () => new Promise((r) => { const forA = held.length < 2; held.push(() => r({ status: 200, body: { meets: [{ id: forA ? MEET : OTHER, kinds: [kind] }] } })); }) } });
  as(state, client, P('A')); await settle();
  const call = client.meetsCall({ hideMissing: false }); await settle();
  as(state, client, P('B')); await settle();
  held.splice(0, 2).forEach((f) => f()); assert.equal(await call, null);
  held.forEach((f) => f()); await settle(); // the call B's sign-in made answers with B's session
  assert.deepEqual(store.get(KEYS.listed, null), [OTHER], 'B\'s list is B\'s answer, not A\'s');
  assert.equal(w.calls.filter((c) => c.path === '/api/v1/meets/' + MEET + '/push').length, 0);
});

// Why: a meet with no owner now (signed out, no device token) is not loaded: nothing could be opened or kept.
each('no owner for the meet: no rounds call, and the sign-in line shows', async (kind) => {
  const { client, store, w } = rig(kind);
  store.set(KEYS.meet, { meetId: MEET }); store.set(KEYS.accepted, { [MEET]: 'test-1' });
  await client.load();
  assert.equal(w.calls.filter((c) => c.path.endsWith('/my-rounds')).length, 0);
  assert.equal(client.message(), A.TEXT.signin);
});

// Why: a page that lost the right to write must not check the session, call the server or write anything.
each('a stale page: no session check, list, accept, check-in or meets call', async (kind) => {
  let alive = true;
  const { client, store, w, state } = rig(kind, { live: () => alive });
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET });
  await client.load(); // while live: the statement comes
  assert.ok(client.statement());
  alive = false;
  const n = w.calls.length;
  let reads = 0; const prof = state.profile; Object.defineProperty(state, 'profile', { get: () => { reads++; return prof; }, set: () => {}, configurable: true });
  await client.liveCheck(); await client.load(); await client.accept(); await client.checkIn(); await client.meetsCall();
  assert.equal(client.sessionSeen(P('A')), false);
  assert.deepEqual([w.calls.length, reads], [n, 0]);
  assert.equal(store.get(KEYS.session, null), null);
});

// Why: "Turn on alerts" is offered only when the device holds a meet of this app's kind (no subscription before).
each('alerts are offered only for a meet of this app\'s kind', async (kind) => {
  const { client, store, w } = rig(kind);
  w.sub = null;
  await client.start(); await settle();
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET });
  assert.equal(client.alertsOffer(), false, 'kind not known');
  client.outbox.setMeetMine(MEET, false);
  assert.equal(client.alertsOffer(), false, 'the other app\'s');
  client.outbox.setMeetMine(MEET, true);
  assert.equal(client.alertsOffer(), true);
});

// Why: an accept answer to a call sent before a session change must not load or show anything under the new session.
each('a late accept answer after a session change shows nothing', async (kind) => {
  let release;
  const { client, store, state, w } = rig(kind, { server: { '/accept': () => new Promise((r) => { release = () => r({ status: 200 }); }) } });
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET });
  await client.load(); await settle();
  assert.ok(client.statement());
  const going = client.accept(); await settle();
  as(state, client, P('B'));
  release(); await going;
  assert.equal(client.statement(), null);
  assert.equal((store.get(KEYS.accepted, null) || {})[MEET], undefined, 'not stored as accepted');
  assert.equal(w.calls.filter((c) => c.path.endsWith('/my-rounds')).length, 1, 'no load after it');
});

// Why: a notice tapped in a window the worker cannot move asks this page to open the meet itself.
each('a message from the worker opens the meet', (kind) => {
  const { w } = rig(kind);
  w.swListeners.message({ data: { type: 'tabula-assigned-open', meetId: MEET } });
  assert.equal(w.location.hash, '#/meet/' + MEET);
  w.swListeners.message({ data: { type: 'tabula-assigned-open', meetId: 'bad id!' } });
  assert.equal(w.location.hash, '#/meet/' + MEET, 'a bad id changes nothing');
});

// Why: an ended meet's queued push calls must go with it, or they go later with no token.
test('dropEndedMeets: the ended meet\'s queued push calls go too', async () => {
  const { dropEndedMeets } = await import('./assigned-client.js');
  const store = memStore();
  store.set(KEYS.push, { queue: [{ id: 1, kind: 'free' }, { id: 2, kind: 'meet', meetId: MEET }, { id: 3, kind: 'meet', meetId: OTHER }], last: '', registered: {}, n: 3 });
  dropEndedMeets(store, KEYS, { meetsOver: () => [MEET], pruneMeets: () => 0 });
  assert.deepEqual(store.get(KEYS.push, {}).queue.map((e) => e.id), [1, 3]);
});

// Why: after "Clear this device" the page must not keep the old list, statement or push token in memory.
each('reset: the page forgets what it held', async (kind) => {
  const { client, store, state, w } = rig(kind);
  state.accepted = true;
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET }); store.set(KEYS.accepted, { [MEET]: 'test-1' });
  client.outbox.setMeetMine(MEET, true);
  await client.start(); await settle(); await settle(); // the push token
  await client.load(); await settle();
  assert.ok(client.rounds());
  client.reset();
  assert.deepEqual([client.rounds(), client.statement(), client.sessionOk()], [null, null, false]);
  // The push token went too: the next registration asks the browser for the subscription again.
  let asked = 0; const get = w.reg.pushManager.getSubscription; w.reg.pushManager.getSubscription = async () => { asked++; return get(); };
  client.outbox.setMeetMine(MEET, true); await client.meetsCall({ hideMissing: false }); await settle(); await settle();
  assert.ok(asked >= 1);
});

// Why: a device whose first view is signed in must still learn the account's meets and send the meet-free call.
each('first sight signed in: GET /meets and the meet-free call', async (kind) => {
  const { client, w, state } = rig(kind, { profile: { state: 'in', profile: P('A') } });
  await client.liveCheck(); await settle(); await settle();
  assert.equal(w.calls.filter((c) => c.path === '/api/v1/meets').length, 1);
  void state;
});

// Why: back online, the session is checked first (it may have changed while offline).
each('the online event checks the session', async (kind) => {
  // GET /meets says signed_in itself here, so only the session check reads the fake profile.
  const { client, state, w } = rig(kind, { profile: { state: 'in', profile: P('A') }, server: { '/api/v1/meets': () => ({ status: 200, body: { meets: [], signed_in: true } }) } });
  let reads = 0; const prof = state.profile; Object.defineProperty(state, 'profile', { get: () => { reads++; return prof; }, set: () => {}, configurable: true });
  w.listeners.online(); await settle();
  assert.equal(reads, 1);
  void client;
});

// Why: the session check with no answer is tried again later, doubling up to 5 minutes; an answer stops it.
each('no answer: the next check doubles, and an answer stops the retries', async (kind) => {
  const { client, store, state, w } = rig(kind, { server: { '/ballots': () => ({ status: 503 }) } });
  store.set(KEYS.meet, { meetId: MEET });
  as(state, client, P('A'));
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 'A' }); await settle(); await settle();
  state.profile = { state: 'unknown' };
  const run = async (ms) => { const t = w.timers.filter((x) => x.ms === ms && !x.cleared && !x.ran).at(-1); t.ran = true; state.now += ms; t.fn(); await settle(); await settle(); };
  state.now += 6000; await client.liveCheck();
  await run(5000);
  assert.ok(w.timers.some((x) => x.ms === 10000), 'then 10 s');
  state.profile = { state: 'in', profile: P('A') };
  await run(10000);
  assert.equal(w.timers.some((x) => x.ms === 20000), false, 'an answer: no more');
  state.profile = { state: 'unknown' }; state.now += 6000; await client.liveCheck(); // a new wait starts again at 5 s
  const pending = w.timers.filter((x) => x.ms === 5000 && !x.ran).at(-1);
  state.profile = { state: 'in', profile: P('A') }; state.now += 6000; await client.liveCheck();
  assert.equal(pending.cleared, true, 'an answer clears the pending retry');
});

// Why: when the browser dropped the subscription and none can be made now, the old endpoint is still retired.
each('a dropped subscription is retired even with no new one', async (kind) => {
  const { client, store, w } = rig(kind);
  w.sub = null; w.Notification.permission = 'default';
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET });
  client.outbox.setMeetMine(MEET, true);
  store.set(KEYS.push, { queue: [], last: 'https://push.example/old', registered: {}, n: 0 });
  await client.start(); await settle(); await settle();
  assert.ok(w.calls.some((c) => c.path.endsWith('/push') && c.body && c.body.retire === true), 'the retire call went');
});

// Why: a list with no kinds must not change whether a meet is this app's (no guess from its rounds).
each('a list with no kinds keeps the meet\'s kind as it was', async (kind) => {
  const { client, store } = rig(kind, { server: { '/my-rounds': () => ({ status: 200, body: { ...ROUNDS, rounds: [] } }) } });
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET }); store.set(KEYS.accepted, { [MEET]: 'test-1' });
  client.outbox.setMeetMine(MEET, true);
  await client.load();
  assert.equal(client.outbox.isMine(MEET), true);
});

// Why: another judge's link on a shared device must never take the signed-in account's work for the same meet.
each('a link without same_account moves nothing: the account keeps its ballot', async (kind) => {
  const { client, store, w, state } = rig(kind);
  await client.start(); await settle();
  store.set(KEYS.meet, { meetId: MEET });
  as(state, client, P('A'));
  const it = client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 1 }); await settle(); await settle();
  client.startLink({ meetId: MEET, token: TOKEN }); await client.continueLink(); await settle();
  assert.equal(client.outbox.items()[it.id].owner, A.sessionMarkOf(P('A')), 'still A\'s');
  assert.equal(client.itemOf(MEET, 'panel-0001'), null, 'not shown to the device');
  assert.equal(w.calls.filter((c) => c.path.endsWith('/ballots')).every((c) => !(A.DEVICE_HEADER in c.headers)), true);
});

// Why: a session change hides only meets with no device token here: a link meet is the device's, whoever signs in.
each('a session change keeps a link meet as it is', (kind) => {
  const { client, store } = rig(kind);
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: OTHER });
  client.sessionSeen(P('A'));
  client.sessionSeen(P('B'));
  assert.deepEqual([client.isHidden(MEET, 'panel-0001'), client.isHidden(OTHER, 'panel-0001')], [false, true]);
});

// Why: a session check answer that comes after another page stored a new session is the old session's: it must not win.
each('a late session check answer after another page\'s sign-in is dropped', async (kind) => {
  const { client, store, state, w } = rig(kind, { server: { '/ballots': () => ({ status: 200, body: { state: 'submitted' } }) } });
  store.set(KEYS.meet, { meetId: MEET });
  as(state, client, P('A'));
  let answer; state.profile = undefined;
  Object.defineProperty(state, 'profile', { get: () => new Promise((r) => { answer = r; }), set: () => {}, configurable: true });
  const going = client.liveCheck(); await settle();
  store.set(KEYS.session, { mark: A.sessionMarkOf(P('B')) }); // another page signed in to B
  answer({ state: 'in', profile: P('A') }); await going;
  assert.equal(store.get(KEYS.session, null).mark, A.sessionMarkOf(P('B')), 'B\'s mark stays');
  assert.equal(client.sessionOk(), false, 'nothing counts as checked');
});

// Why: same_account speaks of the session the exchange went with; a sign-in on another page meanwhile moves nothing.
each('a session change during the link exchange moves nothing', async (kind) => {
  let release;
  const { client, store, state } = rig(kind, { server: { '/device': () => new Promise((r) => { release = () => r({ status: 200, body: { device_token: DEVICE, same_account: true } }); }) } });
  store.set(KEYS.meet, { meetId: MEET });
  as(state, client, P('A'));
  await client.start(); await settle();
  const itA = client.submit(MEET, { panelId: 'panel-0002', panelVersion: 1, schemaVersion: 2 }, { v: 'A' }); await settle();
  client.startLink({ meetId: MEET, token: TOKEN });
  const going = client.continueLink(); await settle();
  as(state, client, P('B'));
  const it = client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 'B' }); await settle();
  release(); await going; await settle();
  assert.equal(client.outbox.items()[it.id].owner, A.sessionMarkOf(P('B')), 'B\'s ballot stays B\'s');
  assert.equal(client.outbox.items()[itA.id].owner, A.sessionMarkOf(P('A')), 'A\'s stays A\'s too: the session changed');
});

// Why: a hidden meet's statement must leave the screen, and nothing may be sent for a meet with no owner.
each('a hide clears the statement; accept and check-in need an owner', async (kind) => {
  const { client, store, w } = rig(kind);
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET });
  await client.load(); await settle();
  assert.ok(client.statement());
  store.set(KEYS.device, {}); // no owner now (signed out, no token)
  const n = w.calls.length;
  await client.accept(); await client.checkIn();
  assert.equal(w.calls.length, n);
  store.set(KEYS.device, { [MEET]: DEVICE });
  client.hideMeets([MEET]);
  assert.equal(client.statement(), null);
});

// Why: a check-in answer to a call sent before a session change must not hide a meet or show a line under the new one.
each('a late check-in answer after a session change shows nothing', async (kind) => {
  let release;
  const { client, store, state } = rig(kind, { server: { '/check-in': () => new Promise((r) => { release = () => r({ status: 403, body: { error: 'not_available' } }); }) } });
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET });
  const going = client.checkIn(); await settle();
  as(state, client, P('B'));
  release(); await going;
  assert.deepEqual([client.isHidden(MEET, 'panel-0001'), client.message()], [false, '']);
});

// Why: a gated answer that came with no text of its own must say the meet is not available, not that a ballot was refused.
each('a gated answer with no text shows the not-available line', async (kind) => {
  const { client, store } = rig(kind, { server: { '/check-in': () => ({ status: 403, body: { error: 'not_available' } }) } });
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET });
  await client.checkIn();
  assert.equal(client.message(), A.TEXT.notAvailable);
});

// Why: a page that goes stale in the middle of a flush must stop before its next send (another page writes now).
each('a page that goes stale during a flush sends nothing more', async (kind) => {
  let alive = true, mode = 'down';
  const { client, store, w } = rig(kind, { live: () => alive, server: { '/ballots': () => { if (mode === 'down') return { status: 503 }; alive = false; return { status: 200, body: { state: 'submitted' } }; } } });
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET });
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 1 }); await settle();
  client.submit(MEET, { panelId: 'panel-0002', panelVersion: 1, schemaVersion: 2 }, { v: 2 }); await settle();
  mode = 'up';
  const before = w.calls.filter((c) => c.path.endsWith('/ballots')).length;
  await client.outbox.online(); await settle();
  assert.equal(w.calls.filter((c) => c.path.endsWith('/ballots')).length, before + 1);
});

// Why: a push queue that goes stale mid-run must stop before its next call too.
test('push queue: a page that goes stale during a run sends nothing more', async () => {
  let alive = true; const sent = [];
  const store = memStore();
  const q = A.createPushQueue({ store, key: 'q', fetch: async (u) => { sent.push(u); alive = false; return { status: 204 }; }, refresh: async () => {}, pushToken: () => ({ endpoint: 'https://push.example/x' }),
    deviceToken: () => DEVICE, sessionMark: () => 'in:x', setTimer: () => 0, clearTimer: () => {}, active: () => alive });
  q.meets([MEET, OTHER]); await settle(); await settle();
  assert.equal(sent.length, 1);
});

// Why: a push record with no queue (an older or damaged one) must not stop the start sweep.
test('dropEndedMeets: a push record with no queue does not throw, and is rewritten only on a change', async () => {
  const { dropEndedMeets } = await import('./assigned-client.js');
  const store = memStore();
  store.set(KEYS.push, { last: '', registered: {} });
  let writes = 0; const set = store.set.bind(store); store.set = (k, v) => { if (k === KEYS.push) writes++; return set(k, v); };
  dropEndedMeets(store, KEYS, { meetsOver: () => [MEET], pruneMeets: () => 0 });
  assert.equal(writes, 0, 'nothing of the meet there: not rewritten');
});

// Why: a first view signed in calls GET /meets once, not again at the end of the start.
each('a first view signed in makes one GET /meets', async (kind) => {
  const { client, store, w } = rig(kind, { profile: { state: 'in', profile: P('A') } });
  store.set(KEYS.device, { [MEET]: DEVICE });
  await client.start(); await settle(); await settle();
  assert.equal(w.calls.filter((c) => c.path === '/api/v1/meets').length, 1);
});

// Why: 422 wrong_kind is final for the ballot even when the judge fixed it while the send was out.
each('wrong_kind is final also for a ballot fixed during the send', async (kind) => {
  let fix = null;
  const { client, store, state, w } = rig(kind, { server: { '/ballots': () => { if (fix) { fix(); fix = null; } return { status: 422, body: { error: 'wrong_kind' } }; } } });
  store.set(KEYS.meet, { meetId: MEET });
  as(state, client, P('A'));
  fix = () => client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 2 });
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 1 }); await settle(); await settle(); await settle();
  assert.equal(w.calls.filter((c) => c.path.endsWith('/ballots')).length, 1);
  assert.equal(A.sentForGood(client.itemOf(MEET, 'panel-0001')), true);
});

// Why: another page's meet-record write (a list's keep time) must not blank this page's list; its new session is checked.
each('storage: a meet-record write keeps the list; a session write checks the session', async (kind) => {
  const { client, store, w, state } = rig(kind);
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET }); store.set(KEYS.accepted, { [MEET]: 'test-1' });
  state.accepted = true;
  await client.load(); await settle();
  w.fire('storage', { key: KEYS.meets });
  assert.ok(client.rounds(), 'the list stays');
  let reads = 0; const prof = state.profile; Object.defineProperty(state, 'profile', { get: () => { reads++; return prof; }, set: () => {}, configurable: true });
  w.fire('storage', { key: KEYS.session }); await settle();
  assert.equal(reads, 1);
});

// Why: a second judge's link for the same meet on a shared device must never take the first link's work or send it.
each('another judge\'s link for the same meet: the first link\'s ballot is neither shown nor sent', async (kind) => {
  const tokens = [DEVICE, 'C'.repeat(40)];
  const { client, store, w } = rig(kind, { server: { '/device': () => ({ status: 200, body: { device_token: tokens.shift() } }), '/ballots': () => ({ status: 503 }) } });
  await client.start(); await settle();
  client.startLink({ meetId: MEET, token: TOKEN }); await client.continueLink(); await settle();
  const it = client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { rfd: 'B private' }); await settle(); await settle();
  client.startLink({ meetId: MEET, token: 'K'.repeat(40) }); await client.continueLink(); await settle(); // judge C's link
  assert.equal(client.itemOf(MEET, 'panel-0001'), null, 'C sees no ballot of B');
  const sentBefore = w.calls.filter((c) => c.path.endsWith('/ballots')).length;
  await client.outbox.online(); await settle(); await settle();
  const after = w.calls.filter((c) => c.path.endsWith('/ballots')).slice(sentBefore);
  assert.equal(after.some((c) => c.body.client_ballot_id === it.id), false, 'B\'s ballot never goes with C\'s token');
  assert.equal(client.outbox.items()[it.id].status, 'waiting', 'it waits on the device');
});

// Why: with the judge row's mark from the server, the same judge's new link recovers their own work.
each('a re-link of the same judge row (row_mark) recovers the ballot', async (kind) => {
  const tokens = [DEVICE, 'C'.repeat(40)];
  const { client, w } = rig(kind, { server: { '/device': () => ({ status: 200, body: { device_token: tokens.shift(), row_mark: 'row-mark-0001' } }) } });
  await client.start(); await settle();
  client.startLink({ meetId: MEET, token: TOKEN }); await client.continueLink(); await settle();
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 1 }); await settle(); await settle();
  client.startLink({ meetId: MEET, token: 'K'.repeat(40) }); await client.continueLink(); await settle();
  assert.deepEqual(client.itemOf(MEET, 'panel-0001').payload, { v: 1 }, 'the same row: the same owner');
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 2 }); await settle(); await settle();
  assert.equal(new Set(w.calls.filter((c) => c.path.endsWith('/ballots')).map((c) => c.body.client_ballot_id)).size, 1);
  assert.equal(w.calls.filter((c) => c.path.endsWith('/ballots')).at(-1).headers[A.DEVICE_HEADER], 'C'.repeat(40), 'it goes with the new token');
});

// Why: a new link with no row mark must not keep the row of the token it replaced (else it would take that row's work).
each('a new token without row_mark does not keep the old row', async (kind) => {
  const answers = [{ device_token: DEVICE, row_mark: 'row-mark-0001' }, { device_token: 'C'.repeat(40) }];
  const { client } = rig(kind, { server: { '/device': () => ({ status: 200, body: answers.shift() }) } });
  await client.start(); await settle();
  client.startLink({ meetId: MEET, token: TOKEN }); await client.continueLink(); await settle();
  const first = client.ownerFor(MEET);
  client.startLink({ meetId: MEET, token: 'K'.repeat(40) }); await client.continueLink(); await settle();
  assert.notEqual(client.ownerFor(MEET), first);
  assert.equal(client.ownerFor(MEET), DEV(MEET, 'C'.repeat(40)));
});

// Why: a page that went stale while the link exchange was out must store nothing (the page that writes now decides).
each('a stale page stores nothing from a link exchange', async (kind) => {
  let alive = true, release;
  const { client, store } = rig(kind, { live: () => alive, server: { '/device': () => new Promise((r) => { release = () => r({ status: 200, body: { device_token: DEVICE } }); }) } });
  client.startLink({ meetId: MEET, token: TOKEN });
  const going = client.continueLink(); await settle();
  alive = false; release(); await going;
  assert.equal(store.get(KEYS.device, null), null);
});

// Why: same_account speaks of the cookie sent with the exchange; a stored mark that lags it must not move its work.
each('the cookie changed before the exchange (mark not yet): the old account\'s work does not move', async (kind) => {
  const { client, store, state } = rig(kind, { server: { '/device': () => ({ status: 200, body: { device_token: DEVICE, same_account: true } }) } });
  store.set(KEYS.meet, { meetId: MEET });
  as(state, client, P('X'));
  const it = client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 'X' }); await settle();
  state.profile = { state: 'in', profile: P('Y') }; // Y signed in on another site page: the cookie is Y's, the mark still X's
  state.now += 6000;
  client.startLink({ meetId: MEET, token: TOKEN }); await client.continueLink(); await settle();
  assert.equal(client.outbox.items()[it.id].owner, A.sessionMarkOf(P('X')), 'X\'s ballot stays X\'s');
});

// Why: a new mark from the app's own (maybe late) profile call must not let an account's ballot go on an older check.
each('a new mark from outside a check closes the send gate until a check sees it', async (kind) => {
  const { client, store, state, w } = rig(kind, { server: { '/ballots': () => ({ status: 503 }) } });
  store.set(KEYS.meet, { meetId: MEET });
  as(state, client, P('X'));
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 'X' }); await settle(); await settle();
  as(state, client, P('Y')); await client.liveCheck(); // a live check says Y
  assert.equal(client.sessionOk(), true);
  client.sessionSeen(P('X')); // a late profile answer (the cookie is still Y's)
  assert.equal(client.sessionOk(), false);
  const n = w.calls.filter((c) => c.path.endsWith('/ballots')).length;
  await client.outbox.online(); await settle(); await settle();
  assert.equal(w.calls.filter((c) => c.path.endsWith('/ballots')).length, n, 'X\'s ballot does not go with Y\'s cookie');
});

// Why: a dropped session check answer owes a fresh check, or an account's ballots wait for the next page event.
each('a dropped check answer is followed by a fresh check', async (kind) => {
  const { client, store, state } = rig(kind);
  as(state, client, P('A'));
  let reads = 0, answer = null;
  Object.defineProperty(state, 'profile', { get: () => { reads++; return reads === 1 ? new Promise((r) => { answer = r; }) : { state: 'in', profile: P('B') }; }, set: () => {}, configurable: true });
  const going = client.liveCheck(); await settle();
  store.set(KEYS.session, { mark: A.sessionMarkOf(P('B')) });
  answer({ state: 'in', profile: P('A') }); await going; await settle(); await settle();
  assert.equal(reads, 2);
  assert.equal(client.sessionOk(), true, 'the fresh check saw B');
});

// Why: damaged stored records must not stop the start sweep (the app would fail at every start).
test('dropEndedMeets: damaged records do not throw, and the record prune still runs', async () => {
  const { dropEndedMeets } = await import('./assigned-client.js');
  const store = memStore();
  store.set(KEYS.device, 'garbage'); store.set(KEYS.accepted, 7); store.set(KEYS.hidden, 'x'); store.set(KEYS.push, { registered: 'x', queue: 3 }); store.set(KEYS.meet, 'x');
  let pruned = 0;
  assert.doesNotThrow(() => dropEndedMeets(store, KEYS, { meetsOver: () => [MEET, OTHER], pruneMeets: () => { pruned++; return 0; } }));
  assert.equal(pruned, 1);
});

// Why: a meet that ended stays gone even when GET /meets still lists it (no push, no place in the account's list).
each('an ended meet listed by GET /meets does not come back', async (kind) => {
  const { client, store, state, w } = rig(kind, { server: { '/api/v1/meets': () => ({ status: 200, body: { meets: [{ id: MEET, kinds: [kind] }] } }) } });
  as(state, client, P('A')); await settle(); await settle();
  client.outbox.setMeetEnd(MEET, state.now); state.now += 3 * 24 * 60 * 60 * 1000; // ended 3 days ago
  store.del(KEYS.listed);
  const n = w.calls.filter((c) => c.path === '/api/v1/meets/' + MEET + '/push').length;
  await client.meetsCall({ hideMissing: false }); await settle();
  assert.deepEqual(store.get(KEYS.listed, null), []);
  assert.equal(w.calls.filter((c) => c.path === '/api/v1/meets/' + MEET + '/push').length, n);
});

// Why: a page that may no longer write must not use up the one-time link (the writer page could not use it then).
each('a stale page does not send the link exchange', async (kind) => {
  const { client, w } = rig(kind, { live: () => false });
  client.startLink({ meetId: MEET, token: TOKEN });
  await client.continueLink(); await client.renewLink();
  assert.equal(w.calls.filter((c) => c.path.endsWith('/device') || c.path.endsWith('/renew')).length, 0);
});

// Why: an echoed account_mark that is not this page's live account must not move any work at the link exchange.
each('same_account with another echoed account_mark moves nothing', async (kind) => {
  const { client, store, state } = rig(kind, { server: { '/device': () => ({ status: 200, body: { device_token: DEVICE, same_account: true, account_mark: P('Z').account_mark } }) } });
  store.set(KEYS.meet, { meetId: MEET });
  as(state, client, P('A'));
  const it = client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 'A' }); await settle();
  client.startLink({ meetId: MEET, token: TOKEN }); await client.continueLink(); await settle();
  assert.equal(client.outbox.items()[it.id].owner, A.sessionMarkOf(P('A')));
});

// Why: when the organiser changed the round, the ballot is kept and not sent again; opened again, it goes as the next rev.
each('409 panel_changed: kept, the fixed line, then the new version goes as the next rev', async (kind) => {
  let changed = true;
  const { client, store, w } = rig(kind, { server: { '/ballots': () => (changed ? { status: 409, body: { error: 'panel_changed' } } : { status: 200, body: { state: 'submitted' } }) } });
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET });
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 1 }); await settle(); await settle();
  const it = client.itemOf(MEET, 'panel-0001');
  assert.deepEqual([it.status, A.itemLine(it)], ['refused', A.TEXT.panelChanged]);
  await client.outbox.online(); await settle();
  assert.equal(w.calls.filter((c) => c.path.endsWith('/ballots')).length, 1, 'not sent again by itself');
  changed = false;
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 2, schemaVersion: 2 }, { v: 1 }); await settle(); await settle();
  const last = w.calls.filter((c) => c.path.endsWith('/ballots')).at(-1).body;
  assert.deepEqual([last.panel_version, last.rev, last.client_ballot_id], [2, 2, it.id]);
});

// Why: a dead device token (401 device_invalid) must leave the device, so it stops going out with every call.
each('401 device_invalid drops the token and shows the link-ended line', async (kind) => {
  const { client, store, w } = rig(kind, { server: { '/my-rounds': () => ({ status: 401, body: { error: 'device_invalid' } }) } });
  store.set(KEYS.device, { [MEET]: DEVICE, [OTHER]: DEVICE }); store.set(KEYS.meet, { meetId: MEET });
  await client.load();
  assert.deepEqual(Object.keys(store.get(KEYS.device, {})), [OTHER]);
  assert.equal(client.message(), A.TEXT.linkEnded);
  void w;
});

// Why: a ballot answered 401 device_invalid drops the dead token too.
each('a ballot answered 401 device_invalid drops the token', async (kind) => {
  const { client, store } = rig(kind, { server: { '/ballots': () => ({ status: 401, body: { error: 'device_invalid' } }) } });
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET });
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 1 }); await settle(); await settle();
  assert.deepEqual(store.get(KEYS.device, {}), {});
});

// Why: a GET /meets answer the server gave without a session (an expired cookie) must not hide or replace the account's meets.
each('GET /meets with signed_in false hides no account meet and keeps the account list', async (kind) => {
  const { client, store, state } = rig(kind, { server: { '/api/v1/meets': () => ({ status: 200, body: { meets: [], signed_in: false } }) } });
  as(state, client, P('A')); await client.liveCheck(); await settle(); // the page's own check saw A (the cookie expired since)
  assert.equal(client.sessionOk(), true);
  store.set(KEYS.listed, [MEET]); store.set(KEYS.meet, { meetId: MEET });
  await client.meetsCall();
  assert.deepEqual([client.isHidden(MEET, 'panel-0001'), store.get(KEYS.listed, null)], [false, [MEET]]);
});

// Why: a page that went stale must not use the one "Ask for a new link" call either.
each('a stale page does not send the renew call', async (kind) => {
  let alive = true;
  const { client, w } = rig(kind, { live: () => alive, server: { '/device': () => ({ status: 403, body: { error: 'link_invalid' } }) } });
  client.startLink({ meetId: MEET, token: TOKEN }); await client.continueLink();
  assert.equal(client.link().canRenew(), true);
  alive = false;
  await client.renewLink();
  assert.equal(w.calls.filter((c) => c.path.endsWith('/renew')).length, 0);
});

// Why: a store that fails for one key must not stop the sweep: the record prune still runs.
test('dropEndedMeets: a store that throws for one key does not stop the sweep', async () => {
  const { dropEndedMeets } = await import('./assigned-client.js');
  const store = memStore();
  const get = store.get.bind(store); store.get = (k, d) => { if (k === KEYS.hidden) throw new Error('storage'); return get(k, d); };
  let pruned = 0;
  assert.doesNotThrow(() => dropEndedMeets(store, KEYS, { meetsOver: () => [MEET], pruneMeets: () => { pruned++; return 0; } }));
  assert.equal(pruned, 1);
});

// Why: with no answer from the session check before the exchange, no account is known: nothing moves, echo or not.
each('no answer from the check before the exchange: nothing moves', async (kind) => {
  const { client, store, state } = rig(kind, { server: { '/device': () => ({ status: 200, body: { device_token: DEVICE, same_account: true, account_mark: P('A').account_mark } }) } });
  store.set(KEYS.meet, { meetId: MEET });
  as(state, client, P('A'));
  const it = client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 'A' }); await settle();
  state.profile = { state: 'unknown' }; state.now += 6000;
  client.startLink({ meetId: MEET, token: TOKEN }); await client.continueLink(); await settle();
  assert.equal(client.outbox.items()[it.id].owner, A.sessionMarkOf(P('A')));
});

// Why: another page's new mark is not this page's check: an account ballot of that mark must not go on this page's old check.
each('another page\'s new mark closes this page\'s send gate', async (kind) => {
  const { client, store, state, w } = rig(kind);
  store.set(KEYS.meet, { meetId: MEET });
  as(state, client, P('X')); await client.liveCheck();
  const y = A.sessionMarkOf(P('Y'));
  store.set(KEYS.outbox, { y1: { id: 'y1', meetId: MEET, panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2, rev: 1, payload: {}, status: 'waiting', tries: 0, nextAt: 0, owner: y } });
  state.profile = { state: 'unknown' }; // this page's next check gets no answer
  store.set(KEYS.session, { mark: y }); // another page wrote Y (no storage event here yet)
  await client.outbox.online(); await settle();
  assert.equal(w.calls.filter((c) => c.path.endsWith('/ballots')).length, 0, 'not on X\'s check');
  w.fire('storage', { key: KEYS.session }); await settle(); await settle();
  assert.equal(client.sessionOk(), false);
  assert.equal(w.calls.filter((c) => c.path.endsWith('/ballots')).length, 0);
});

// Why: a page that went stale while its check before the exchange was out must not use up the one-time link.
each('stale during the check before the exchange: no exchange', async (kind) => {
  let alive = true;
  const { client, state, w } = rig(kind, { live: () => alive });
  const prof = state.profile;
  Object.defineProperty(state, 'profile', { get: () => { alive = false; return prof; }, set: () => {}, configurable: true });
  client.startLink({ meetId: MEET, token: TOKEN });
  await client.continueLink(); await settle();
  assert.equal(w.calls.filter((c) => c.path.endsWith('/device')).length, 0);
});

// Why: damaged outbox records must not stop a sweep or a send (Speech Events sweeps at every start).
each('damaged outbox records are left out', async (kind) => {
  const { client, store } = rig(kind);
  store.set(KEYS.outbox, { a: null, b: 5, c: { id: 'c', meetId: MEET, panelId: 'p', status: 'waiting', rev: 1, payload: {} }, d: { id: 'x', meetId: MEET } });
  assert.doesNotThrow(() => client.outbox.expire());
  assert.deepEqual(Object.keys(client.outbox.items()), ['c']);
});

// Why: a tap on Submit after panel_changed, before the round is opened again, sends nothing.
each('panel_changed: a tap with the old version sends nothing', async (kind) => {
  const { client, store, w } = rig(kind, { server: { '/ballots': () => ({ status: 409, body: { error: 'panel_changed' } }) } });
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET });
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 1 }); await settle(); await settle();
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 1 }); await settle(); await settle();
  assert.equal(w.calls.filter((c) => c.path.endsWith('/ballots')).length, 1);
});

// Why: a dead token's meet keeps no queued push call (it would go with no token), and the judge is told the link ended.
each('a dead device token: its queued push calls go, and the judge is told', async (kind) => {
  const { client, store, extra } = rig(kind, { server: { '/ballots': () => ({ status: 401, body: { error: 'device_invalid' } }) } });
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET });
  store.set(KEYS.push, { queue: [{ id: 9, kind: 'meet', meetId: MEET }], last: '', registered: { [MEET]: 'x' }, n: 9 });
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 1 }); await settle(); await settle();
  const p = store.get(KEYS.push, {});
  assert.deepEqual([p.queue.length, MEET in p.registered], [0, false]);
  assert.ok(extra.toasts.includes(A.TEXT.linkEnded));
});

// Why: a per-meet push call is checked again at send time; and a push call answered 401 device_invalid drops the token.
each('push: a meet that lost its owner is not registered; device_invalid drops the token', async (kind) => {
  const { client, store, w } = rig(kind, { server: { '/api/v1/meets/meet-0001/push': () => ({ status: 401, body: { error: 'device_invalid' } }) } });
  store.set(KEYS.device, { [MEET]: DEVICE, [OTHER]: DEVICE }); store.set(KEYS.meet, { meetId: MEET });
  client.outbox.setMeetMine(MEET, true); client.outbox.setMeetMine(OTHER, true);
  await client.start(); await settle(); await settle(); await settle();
  assert.deepEqual(Object.keys(store.get(KEYS.device, {})), [OTHER], 'the dead token went');
  store.set(KEYS.device, {}); // OTHER loses its owner while a call is queued
  client.pushQ.meets([OTHER]); await settle(); await settle();
  const sentOther = w.calls.filter((c) => c.path === '/api/v1/meets/' + OTHER + '/push').length;
  assert.equal(sentOther, 1, 'only the call made while it had an owner');
});

// Why: another page's change of the device tokens (a link, a dropped token) reaches this page at once.
each('storage: a device-token change reaches the app', (kind) => {
  const { w, extra } = rig(kind);
  const n = extra.hidden.length;
  w.fire('storage', { key: KEYS.device });
  assert.equal(extra.hidden.length, n + 1);
});

// Why: a page that lost the right to write offers no alerts and subscribes to nothing.
each('a stale page offers no alerts and does not subscribe', async (kind) => {
  let alive = true;
  const { client, store, w } = rig(kind, { live: () => alive });
  w.sub = null; w.Notification.permission = 'granted';
  await client.start(); await settle();
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET }); client.outbox.setMeetMine(MEET, true);
  alive = false;
  assert.equal(client.alertsOffer(), false);
  client.pushQ.meets([MEET]); await client.meetsCall(); await client.start(); await settle();
  assert.equal(w.sub, null);
});

// Why: a dead device token answered on accept or check-in must leave the device too, as it does on the list.
each('401 device_invalid on accept or check-in drops the token', async (kind) => {
  for (const p of ['/accept', '/check-in']) {
    const { client, store } = rig(kind, { server: { [p]: () => ({ status: 401, body: { error: 'device_invalid' } }) } });
    store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET });
    await client.load(); // the statement comes
    if (p === '/accept') await client.accept(); else await client.checkIn();
    assert.deepEqual(store.get(KEYS.device, {}), {}, p);
  }
});

// Why: a GET /meets answer that left a meet out must not hide it when the meet's token changed while the call was out (a link exchange).
each('a GET /meets answer from before a link exchange does not hide the new link meet', async (kind) => {
  for (const exchanged of [false, true]) {
    let release; const gate = new Promise((r) => { release = r; });
    const { client, store } = rig(kind, { server: { '/api/v1/meets': () => gate.then(() => ({ status: 200, body: { meets: [] } })) } });
    store.set(KEYS.device, { [MEET]: 'E'.repeat(40) }); store.set(KEYS.meet, { meetId: MEET });
    const call = client.meetsCall(); await settle();
    if (exchanged) store.set(KEYS.device, { [MEET]: DEVICE }); // the exchange stored a new token meanwhile
    release(); await call;
    assert.equal(client.isHidden(MEET, 'panel-0001'), !exchanged, exchanged ? 'the new token is not judged by the old answer' : 'the same token: the meet is gated');
  }
});

// Why: a damaged list record in storage (not an array) must not stop the client.
each('a listed record that is not a list is ignored', async (kind) => {
  const { client, store, state } = rig(kind);
  store.set(KEYS.listed, { [MEET]: true }); store.set(KEYS.meet, { meetId: MEET });
  as(state, client, P('A'));
  await assert.doesNotReject(client.meetsCall());
  await assert.doesNotReject(client.liveCheck());
});

// Why: a page that may no longer write must not put a ballot in the outbox.
each('a stale page makes no ballot', async (kind) => {
  let alive = true;
  const { client, store } = rig(kind, { live: () => alive });
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET });
  alive = false;
  assert.equal(client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 1 }), null);
  assert.equal(store.get(KEYS.outbox, null), null);
});

// Why: a ballot of a link must never go with the session cookie in place of its device token.
each('a link ballot whose token is gone waits and is not sent', async (kind) => {
  const { client, store, w, state } = rig(kind);
  as(state, client, P('A')); await client.liveCheck(); await settle();
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET });
  w.navigator.onLine = false;
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 1 }); await settle();
  store.set(KEYS.device, {});
  w.navigator.onLine = true; w.fire('online'); await settle(); await settle();
  assert.equal(w.calls.filter((c) => c.path.endsWith('/ballots')).length, 0);
  assert.equal(Object.values(store.get(KEYS.outbox, {}))[0].status, 'waiting');
});

// Why: opening My rounds, Check again, accept and check-in are the judge's own acts: each checks the session first, so another page's sign-out counts before the call.
each('opening My rounds, Check again, accept and check-in check the session before their call', async (kind) => {
  // for (const tap of ['checkAgain', 'accept', 'checkIn']) { // CHANGED: opening My rounds (loadChecked) checks first too
  // CHANGED: Check again and opening My rounds check only for a meet with no device token (their list goes with the
  // token alone), so they run on an account meet here; accept and check-in keep the link meet.
  for (const tap of ['checkAgain', 'loadChecked', 'accept', 'checkIn']) {
    const { client, store, state, w } = rig(kind);
    if (tap === 'accept' || tap === 'checkIn') store.set(KEYS.device, { [MEET]: DEVICE });
    store.set(KEYS.meet, { meetId: MEET });
    as(state, client, P('A')); await client.load(); // the statement comes
    state.now += 6000;
    const at = []; const prof = state.profile;
    Object.defineProperty(state, 'profile', { get: () => { at.push(w.calls.length); return prof; }, set: () => {}, configurable: true });
    const n = w.calls.length;
    await client[tap]();
    assert.deepEqual([at[0], w.calls.length > n], [n, true], tap + ': the check comes before the call');
  }
});

// Why: an account ballot may go only under the account the check saw, also when the app's own profile path failed or skipped the new mark.
test('the session check takes the new mark itself when the app\'s profile path does not', async () => {
  for (const applyProfile of [() => {}, () => { throw new Error('app failed'); }]) {
    const { client, store, state } = rig('debate', { more: { applyProfile } });
    as(state, client, P('A')); await client.liveCheck();
    state.profile = { state: 'in', profile: P('B') };
    state.now += 6000;
    await client.liveCheck();
    assert.equal(store.get(KEYS.session, null).mark, A.MARK_ACCOUNT + A.shortHash(P('B').account_mark));
    assert.equal(client.sessionOk(), true);
  }
});

// Why: a page that went stale while the browser asked about alerts must not keep the subscription or queue registrations.
each('a page that goes stale during Turn on alerts queues nothing', async (kind) => {
  let alive = true, grant;
  const { client, store, w } = rig(kind, { live: () => alive });
  w.sub = null;
  await client.start(); await settle();
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET });
  client.outbox.setMeetMine(MEET, true);
  w.Notification.requestPermission = () => new Promise((r) => { grant = () => { w.Notification.permission = 'granted'; r('granted'); }; });
  const going = client.turnOnAlerts(); await settle();
  alive = false; grant(); await going; await settle();
  assert.equal(w.calls.filter((c) => c.path.endsWith('/push')).length, 0);
  assert.equal((store.get(KEYS.push, null) || { queue: [] }).queue.length, 0);
  assert.notEqual(client.note(), A.TEXT.alertsOn, 'no "alerts on" from a stale page');
});

// Why: a ballot refused as changed at the same panel version must go again from a round copy whose list call went out after the refusal, else it is stuck for good; an edit alone, a copy from an older list, or a list called before the refusal and answered after it must not resend the refused codes.
// CHANGED: the round copy passes the number of its list call (client.listSeq()) on submit; there is no reopen call and
// no clock. Old assertions: client.reopened() after a newer client.load() released the ballot.
each('panel_changed at the same version: the ballot goes from a copy of a newer list; not after an edit or an older list', async (kind) => {
  let changed = true;
  const { client, store, w, state } = rig(kind, { server: {
    '/ballots': () => (changed ? { status: 409, body: { error: 'panel_changed' } } : { status: 200, body: { state: 'submitted' } }) } });
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET }); store.set(KEYS.accepted, { [MEET]: STATEMENT.version }); state.accepted = true;
  await client.load(); // the list on screen, from before the refusal
  const older = client.listSeq();
  assert.ok(Number.isFinite(older));
  const round = (listSeq) => ({ panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2, codes: ['A12'], listSeq });
  client.submit(MEET, round(older), { codes: ['A12'] }); await settle(); await settle();
  client.submit(MEET, round(older), { codes: ['A12'], rfd: 'An edit of the rest alone.' }); await settle(); await settle();
  assert.equal(w.calls.filter((c) => c.path.endsWith('/ballots')).length, 1, 'nothing from a copy of the older list');
  assert.equal(client.refusedChanged(MEET, 'panel-0001'), true);
  changed = false;
  await client.load(); // a list called after the refusal: the organiser put the same codes back
  client.submit(MEET, round(client.listSeq()), { codes: ['A12'] }); await settle(); await settle();
  const sent = w.calls.filter((c) => c.path.endsWith('/ballots'));
  assert.deepEqual([sent.length, sent.at(-1).body.rev, client.itemOf(MEET, 'panel-0001').status], [2, 2, 'sent']);
});

// Why: a list whose call went out before a refusal shows the round as it was then, even when its answer comes after the refusal: a copy of it must not release the refused codes.
each('a list called before the refusal and answered after it does not release the ballot', async (kind) => {
  let answer = null;
  const { client, store, w, state } = rig(kind, { server: {
    '/ballots': () => ({ status: 409, body: { error: 'panel_changed' } }),
    '/my-rounds': () => (answer ? new Promise((r) => { const prev = answer; answer = null; prev(r); }) : { status: 200, body: ROUNDS }) } });
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET }); store.set(KEYS.accepted, { [MEET]: STATEMENT.version }); state.accepted = true;
  let respond;
  answer = (r) => { respond = () => r({ status: 200, body: ROUNDS }); };
  const loading = client.load(); await settle(); // the list call is out
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2, codes: ['A12'], listSeq: null }, { codes: ['A12'] }); await settle(); await settle();
  assert.equal(client.refusedChanged(MEET, 'panel-0001'), true);
  // respond(); await loading; // CHANGED: a refusal as changed asks for the list again by itself; that newer call gets no answer here
  answer = () => {}; const older = client.listSeq();
  respond(); await settle(); await settle(); // its answer comes after the refusal
  assert.notEqual(client.listSeq(), older, 'the list whose call went out before the refusal is on screen');
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2, codes: ['A12'], listSeq: client.listSeq() }, { codes: ['A12'] }); await settle(); await settle();
  assert.equal(w.calls.filter((c) => c.path.endsWith('/ballots')).length, 1);
});

// Why: a late 409 panel_changed for an older rev must not refuse the fix the judge made after opening the round again.
each('a late panel_changed for an older rev keeps the newer fix waiting, and it goes', async (kind) => {
  let release, n = 0;
  const { client, store, w } = rig(kind, { server: { '/ballots': () => (++n === 1 ? new Promise((r) => { release = () => r({ status: 409, body: { error: 'panel_changed' } }); }) : { status: 200, body: { state: 'submitted' } }) } });
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET });
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { v: 1 }); await settle();
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 2, schemaVersion: 2 }, { v: 2 }); await settle();
  release(); await settle(); await settle(); await settle();
  const sent = w.calls.filter((c) => c.path.endsWith('/ballots'));
  assert.deepEqual([sent.at(-1).body.rev, sent.at(-1).body.panel_version, client.itemOf(MEET, 'panel-0001').status], [2, 2, 'sent']);
});

// Why: a meet reached by a link lists with its device token alone, so opening My rounds must not wait for a session check; two Check again taps make one round of calls.
each('a link meet lists with no session check; Check again taps while one runs join it', async (kind) => {
  const { client, store, state, w } = rig(kind);
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET });
  let reads = 0; const prof = state.profile;
  Object.defineProperty(state, 'profile', { get: () => { reads++; return prof; }, set: () => {}, configurable: true });
  await client.loadChecked();
  assert.deepEqual([reads, w.calls.filter((c) => c.path.endsWith('/my-rounds')).length], [0, 1]);
  const n = w.calls.length;
  const m = w.calls.filter((c) => c.path === '/api/v1/meets').length;
  await Promise.all([client.checkAgain(), client.checkAgain()]);
  assert.equal(w.calls.filter((c) => c.path.endsWith('/my-rounds')).length, 2, 'one list call for two taps');
  assert.equal(w.calls.filter((c) => c.path === '/api/v1/meets').length, m + 1, 'one meets call for two taps');
  assert.ok(w.calls.length > n);
});

// Why: Check again on a link meet still sends GET /meets with the session, so the session is checked before that call (another site page may have signed in); a tap for another meet does not join the old run.
each('Check again on a link meet: the list at once, the meets call after a session check; another meet starts its own run', async (kind) => {
  const { client, store, state, w } = rig(kind);
  store.set(KEYS.device, { [MEET]: DEVICE, [OTHER]: DEVICE }); store.set(KEYS.meet, { meetId: MEET });
  state.now += 6000;
  const at = []; const prof = state.profile;
  Object.defineProperty(state, 'profile', { get: () => { at.push(w.calls.map((c) => c.path)); return prof; }, set: () => {}, configurable: true });
  const n = w.calls.length;
  const one = client.checkAgain();
  store.set(KEYS.meet, { meetId: OTHER });
  const two = client.checkAgain();
  assert.notEqual(one, two, 'another meet: its own run');
  await Promise.all([one, two]);
  assert.ok(at.length >= 1, 'a session check ran');
  assert.equal(at[0].slice(n).includes('/api/v1/meets'), false, 'no meets call before the check');
  assert.ok(at[0].slice(n).some((p) => p.endsWith('/my-rounds')), 'the list went before the check');
  assert.ok(w.calls.slice(n).some((c) => c.path === '/api/v1/meets'));
});

// Why: a list of another meet on screen must not count as this meet's list (its number is not this meet's).
// CHANGED: listSeq() is null unless the list on screen is the current meet's (no reopen call any more).
each('listSeq is only for the current meet\'s list', async (kind) => {
  const { client, store, state } = rig(kind);
  store.set(KEYS.device, { [MEET]: DEVICE, [OTHER]: DEVICE }); store.set(KEYS.accepted, { [OTHER]: STATEMENT.version }); state.accepted = true;
  store.set(KEYS.meet, { meetId: OTHER }); await client.load();
  assert.ok(Number.isFinite(client.listSeq()));
  client.useMeet(MEET);
  assert.equal(client.listSeq(), null);
});

// Why: a Check again while a load is out must get a list called after it (a refusal in between must be covered), not just the answer of the older call.
each('a load asked for while one is out runs once more after it', async (kind) => {
  let release;
  const { client, store, w, state } = rig(kind, { server: { '/my-rounds': () => (release === undefined ? new Promise((r) => { release = () => r({ status: 200, body: ROUNDS }); }) : { status: 200, body: ROUNDS }) } });
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET }); store.set(KEYS.accepted, { [MEET]: STATEMENT.version }); state.accepted = true;
  const first = client.load(); await settle();
  const firstSeq = client.outbox.nextSeq(MEET) - 1; // the number the first call took
  const second = client.load();
  release(); await first; await second; await settle();
  assert.equal(w.calls.filter((c) => c.path.endsWith('/my-rounds')).length, 2);
  assert.ok(client.listSeq() > firstSeq, 'the list on screen comes from the later call');
});

// Why: Open must wait while the session check before a list runs (the list on screen is older), and only a list call out may queue another load (not an accept or a check-in).
each('busy during the session check before a list; a load during an accept is not queued', async (kind) => {
  let answer;
  const { client, store, state, w } = rig(kind);
  store.set(KEYS.meet, { meetId: MEET });
  as(state, client, P('A')); state.now += 6000;
  const prof = state.profile;
  Object.defineProperty(state, 'profile', { get: () => new Promise((r) => { answer = () => r(prof); }), set: () => {}, configurable: true });
  const going = client.loadChecked(); await settle();
  assert.equal(client.busy(), true, 'busy while the check runs');
  Object.defineProperty(state, 'profile', { value: prof, writable: true, configurable: true });
  answer(); await going; await settle();
  // An accept is out: a load asked for then is not queued after it.
  let release;
  const two = rig(kind, { server: { '/accept': () => new Promise((r) => { release = () => r({ status: 200 }); }) } });
  two.store.set(KEYS.device, { [MEET]: DEVICE }); two.store.set(KEYS.meet, { meetId: MEET });
  await two.client.load(); await settle();
  const accepting = two.client.accept(); await settle();
  await two.client.load();
  release(); await accepting; await settle(); await settle();
  assert.equal(two.w.calls.filter((c) => c.path.endsWith('/my-rounds')).length, 2, 'the first list and the one after the accept, no more');
  void w;
});

// Why: a sign-in or sign-out must reach the server even on a device with no meet of this app's kind, using the subscription it already has (never a new one, never an ask); with none, nothing is sent.
each('the meet-free call goes with the existing subscription when no meet of this kind is held', async (kind) => {
  for (const hasSub of [true, false]) {
    const { client, state, w } = rig(kind);
    if (!hasSub) w.sub = null;
    let made = 0; const sub = w.reg.pushManager.subscribe; w.reg.pushManager.subscribe = async (o) => { made++; return sub(o); };
    await client.start(); await settle();
    as(state, client, P('A')); await settle(); await settle(); await settle();
    assert.equal(w.calls.some((c) => c.path === '/api/v1/meets/push'), hasSub, hasSub ? 'the call went' : 'no subscription: nothing sent');
    assert.deepEqual([made, w.asked || 0], [0, 0], 'no new subscription, no ask');
  }
});

// Why: a meet already registered is not sent again at each start, but every held meet is registered again at least once a day, in case the server dropped a binding.
each('every held meet is registered again once a day; between, only unregistered ones', async (kind) => {
  const { client, store, state, w } = rig(kind);
  store.set(KEYS.device, { [MEET]: DEVICE }); client.outbox.setMeetMine(MEET, true);
  const meetCalls = () => w.calls.filter((c) => c.path === '/api/v1/meets/' + MEET + '/push').length;
  await client.start(); await settle(); await settle();
  const first = meetCalls();
  assert.ok(first >= 1);
  state.now += 60 * 60 * 1000; await client.start(); await settle(); await settle();
  assert.equal(meetCalls(), first, 'registered already: not again within a day');
  state.now += 24 * 60 * 60 * 1000; await client.start(); await settle(); await settle();
  assert.equal(meetCalls(), first + 1, 'again after a day');
});

// Why: a device first seen signed in (no mark yet) sends its meet-free call too, with the subscription it has, when it holds no meet of this kind.
each('first sight signed in: the meet-free call goes with the existing subscription', async (kind) => {
  const { client, w } = rig(kind, { profile: { state: 'in', profile: P('A') } });
  await client.start(); await settle(); await settle(); await settle();
  assert.equal(w.calls.some((c) => c.path === '/api/v1/meets/push'), true);
});

// Why: with no meet of this kind and no meet-free call waiting, a start must not take up the device's subscription or send any push call.
each('a start with no meet of this kind and nothing waiting sends no push call', async (kind) => {
  const { client, store, w } = rig(kind);
  store.set(KEYS.push, { queue: [], last: 'https://push.example/old', registered: {}, n: 0, fullAt: 1 });
  await client.start(); await settle(); await settle();
  assert.equal(w.calls.filter((c) => c.path.endsWith('/push')).length, 0);
});

// Why: a notice tapped for another meet while a list call is out must still load that meet's list (the old answer is dropped).
each('a switched meet during a list call loads after it', async (kind) => {
  let release;
  const { client, store, state, w } = rig(kind, { server: { '/my-rounds': (call) => (call.path.includes(MEET) && release === undefined ? new Promise((r) => { release = () => r({ status: 200, body: ROUNDS }); }) : { status: 200, body: ROUNDS }) } });
  store.set(KEYS.device, { [MEET]: DEVICE, [OTHER]: DEVICE }); store.set(KEYS.accepted, { [MEET]: STATEMENT.version, [OTHER]: STATEMENT.version }); state.accepted = true;
  store.set(KEYS.meet, { meetId: MEET });
  const first = client.loadChecked(); await settle();
  client.useMeet(OTHER); const second = client.loadChecked(); // what both apps do for a tapped notice
  release(); await first; await second; await settle(); await settle();
  assert.ok(w.calls.some((c) => c.path === '/api/v1/meets/' + OTHER + '/my-rounds'));
  assert.ok(client.rounds() && client.listSeq() != null, 'the new meet\'s list is on screen');
});

// Why: a load asked for while an accept is out, when the accept loads nothing after it, must still run once the accept ends.
each('a load asked for during an accept runs after it', async (kind) => {
  let release;
  const { client, store, w } = rig(kind, { server: { '/accept': () => new Promise((r) => { release = () => r({ status: 500 }); }) } });
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET });
  await client.load(); await settle();
  const n = w.calls.filter((c) => c.path.endsWith('/my-rounds')).length;
  const accepting = client.accept(); await settle();
  client.load(); // asked for while the accept is out
  release(); await accepting; await settle(); await settle(); await settle();
  assert.equal(w.calls.filter((c) => c.path.endsWith('/my-rounds')).length, n + 1);
});

// Why: a subscription taken up only for a meet-free call must still get the server-key check once a meet of this kind is held, so an old-key subscription is replaced.
each('an adopted subscription gets the key check when a meet of this kind comes', async (kind) => {
  const { client, store, state, w } = rig(kind);
  w.Notification.permission = 'granted';
  let unsubscribed = 0;
  w.sub = { endpoint: 'https://push.example/oldkey', keys: { p256dh: 'p', auth: 'a' }, options: { applicationServerKey: new Uint8Array([9, 9, 9]).buffer }, unsubscribe: async () => { unsubscribed++; return true; } };
  await client.start(); await settle();
  as(state, client, P('A')); await settle(); await settle(); await settle();
  assert.ok(w.calls.some((c) => c.path === '/api/v1/meets/push'), 'the meet-free call went with the adopted subscription');
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET }); client.outbox.setMeetMine(MEET, true);
  store.set(KEYS.accepted, { [MEET]: STATEMENT.version }); state.accepted = true;
  await client.load(); await settle(); await settle(); await settle();
  assert.equal(unsubscribed, 1, 'the old-key subscription is replaced');
  assert.ok(w.calls.some((c) => c.path === '/api/v1/meets/' + MEET + '/push' && JSON.stringify(c.body || {}).includes('push.example/new')));
});

// Why: a page resumed from memory for days must also register every held meet once a day, not only a reload.
each('the daily registration also runs when the page shows again', async (kind) => {
  const { client, store, state, w } = rig(kind);
  store.set(KEYS.device, { [MEET]: DEVICE }); client.outbox.setMeetMine(MEET, true);
  await client.start(); await settle(); await settle();
  const meetCalls = () => w.calls.filter((c) => c.path === '/api/v1/meets/' + MEET + '/push').length;
  const first = meetCalls();
  state.now += 25 * 60 * 60 * 1000;
  w.fireDoc('visibilitychange'); await settle(); await settle(); await settle();
  assert.equal(meetCalls(), first + 1);
});



// Why: a page that lost the right to write must neither mark the daily registration as done (the writer would then skip it) nor write its old session into the worker record.
each('a stale page shown again marks nothing as done and writes no worker record', async (kind) => {
  let alive = true;
  const { client, store, state, w } = rig(kind, { live: () => alive });
  store.set(KEYS.device, { [MEET]: DEVICE }); client.outbox.setMeetMine(MEET, true);
  await client.start(); await settle(); await settle();
  const fullAt = client.pushQ.state().fullAt;
  alive = false; state.now += 25 * 60 * 60 * 1000;
  w.fireDoc('visibilitychange'); await settle(); await settle();
  assert.equal(client.pushQ.state().fullAt, fullAt, 'not marked as done');
  client.pushQ.stamp('fullAt', 1); // the queue's own guard too
  assert.equal(client.pushQ.state().fullAt, fullAt, 'the queue writes nothing for a stale page');
  // The worker record: a stale page never opens it.
  let opened = 0; const had = globalThis.indexedDB;
  globalThis.indexedDB = { open: () => { opened++; const r = {}; setTimeout(() => r.onerror && r.onerror()); return r; } };
  try { await client.worker(); } finally { globalThis.indexedDB = had; }
  assert.equal(opened, 0, 'no worker record from a stale page');
});

// Why: once Turn on alerts gives a fresh token, the adopted mark must go, or the button would still show next to "Alerts are on"; an adopted token the device no longer has must go too.
each('Turn on alerts clears the adopted mark; an adopted token the device lost goes', async (kind) => {
  const { client, store, state, w } = rig(kind);
  await client.start(); await settle();
  as(state, client, P('A')); await settle(); await settle(); await settle(); // the meet-free call adopts the subscription
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET }); client.outbox.setMeetMine(MEET, true);
  w.Notification.permission = 'default';
  assert.equal(client.alertsOffer(), true, 'adopted: alerts still offered');
  await client.turnOnAlerts(); await settle();
  assert.equal(client.alertsOffer(), false, 'a fresh token: no more offer');
  // A second client whose adopted subscription is gone when a meet of this kind comes.
  const two = rig(kind);
  await two.client.start(); await settle();
  as(two.state, two.client, P('A')); await settle(); await settle(); await settle();
  two.w.sub = null; two.w.Notification.permission = 'denied';
  two.store.set(KEYS.device, { [MEET]: DEVICE }); two.client.outbox.setMeetMine(MEET, true); two.store.set(KEYS.meet, { meetId: MEET });
  const n = two.w.calls.filter((c) => c.path === '/api/v1/meets/' + MEET + '/push').length;
  two.store.set(KEYS.accepted, { [MEET]: STATEMENT.version }); two.state.accepted = true;
  await two.client.load(); await settle(); await settle(); await settle();
  assert.equal(two.w.calls.filter((c) => c.path === '/api/v1/meets/' + MEET + '/push').length, n, 'no registration with a token the device no longer has');
});

// A fake IndexedDB that keeps the last worker record written (for the tests below).
function recordIdb() {
  const seen = { last: null };
  seen.idb = { open: () => { const r = {}; setTimeout(() => { r.result = { close() {}, transaction: () => { const tx = { objectStore: () => ({ put: (v) => { seen.last = v; setTimeout(() => tx.oncomplete && tx.oncomplete()); } }) }; return tx; } }; if (r.onsuccess) r.onsuccess(); }); return r; } };
  return seen;
}

// Why: one session check with no answer (offline, a server error) says nothing about whose cookie is here, so the worker record keeps the last answered check, and the notices of the last 12 hours still show.
each('no answer to a check keeps the worker record of the last answered check', async (kind) => {
  const { client, state } = rig(kind);
  const rec = recordIdb(); const had = globalThis.indexedDB; globalThis.indexedDB = rec.idb;
  try {
    as(state, client, P('A')); await client.liveCheck(); await new Promise((r) => setTimeout(r, 5));
    assert.equal(rec.last.sessionOk, true);
    const at = rec.last.checkedAt;
    state.profile = { state: 'unknown' }; state.now += 6000;
    await client.liveCheck(); await new Promise((r) => setTimeout(r, 5));
    assert.deepEqual([rec.last.sessionOk, rec.last.checkedAt], [true, at], 'no answer: the last answer stays');
    assert.equal(client.sessionOk(), false, 'but no account ballot goes on it');
    state.profile = { state: 'out' }; state.now += 6000;
    await client.liveCheck(); await new Promise((r) => setTimeout(r, 5));
    assert.deepEqual([rec.last.sessionOk, rec.last.checkedAt], [false, 0], 'an "out" answer clears it');
  } finally { globalThis.indexedDB = had; }
});

// Why: Clear this device while a subscribe is still out must not leave a subscription or a push token behind.
each('a reset during a subscribe leaves no push token and ends the new subscription', async (kind) => {
  const { client, store, w } = rig(kind);
  w.sub = null; w.Notification.permission = 'granted';
  let release, ended = 0;
  w.reg.pushManager.subscribe = () => new Promise((r) => { release = () => { w.sub = { endpoint: 'https://push.example/late', keys: { p256dh: 'p', auth: 'a' }, unsubscribe: async () => { ended++; w.sub = null; return true; } }; r(w.sub); }; });
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET }); client.outbox.setMeetMine(MEET, true);
  const starting = client.start(); await settle(); await settle();
  client.reset(); // Clear this device
  release(); await starting; await settle(); await settle();
  assert.equal(ended, 1, 'the subscription made meanwhile is ended');
  assert.equal(w.calls.filter((c) => c.path.endsWith('/push')).length, 0, 'no registration with it');
});

// Why: an adopted subscription made with an old server key, which cannot be replaced now, must not stay in use (nothing could reach it); Turn on alerts shows again.
each('an adopted old-key subscription that cannot be replaced is dropped', async (kind) => {
  const { client, store, state, w } = rig(kind);
  w.Notification.permission = 'granted';
  w.sub = { endpoint: 'https://push.example/oldkey', keys: { p256dh: 'p', auth: 'a' }, options: { applicationServerKey: new Uint8Array([9, 9, 9]).buffer }, unsubscribe: async () => false };
  w.reg.pushManager.subscribe = async () => { throw new Error('refused'); };
  await client.start(); await settle();
  as(state, client, P('A')); await settle(); await settle(); await settle(); // adopted for the meet-free call
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET }); client.outbox.setMeetMine(MEET, true);
  store.set(KEYS.accepted, { [MEET]: STATEMENT.version }); state.accepted = true;
  await client.load(); await settle(); await settle(); await settle();
  assert.equal(w.calls.some((c) => c.path === '/api/v1/meets/' + MEET + '/push'), false, 'no registration with the old-key endpoint');
  w.Notification.permission = 'default';
  assert.equal(client.alertsOffer(), true, 'Turn on alerts shows again');
});

// Why: per-meet calls queued by any path must wait while the push token is only adopted (not key-checked), so no meet is bound to an endpoint the server may not reach.
each('per-meet calls from any path wait while the token is only adopted', async (kind) => {
  const { client, state, store, w } = rig(kind);
  await client.start(); await settle();
  as(state, client, P('A')); await settle(); await settle(); await settle(); // adopted for the meet-free call
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET }); client.outbox.setMeetMine(MEET, true); // a meet that may go
  client.pushQ.meets([MEET]); await settle(); await settle(); // another path queues a per-meet call
  assert.equal(w.calls.some((c) => c.path === '/api/v1/meets/' + MEET + '/push'), false, 'held while adopted');
  await client.start(); await settle(); await settle(); await settle(); // the key check (same key): the hold ends
  assert.equal(w.calls.some((c) => c.path === '/api/v1/meets/' + MEET + '/push'), true, 'sent after the key check');
});

// Why: a new mark seen with no check (another page, the app's own profile) must clear the worker record's session, or the worker could fetch on the old account's check.
each('a new mark clears the worker record\'s session', async (kind) => {
  const { client, state } = rig(kind);
  const rec = recordIdb(); const had = globalThis.indexedDB; globalThis.indexedDB = rec.idb;
  try {
    as(state, client, P('A')); await client.liveCheck(); await new Promise((r) => setTimeout(r, 5));
    assert.equal(rec.last.sessionOk, true);
    state.profile = { state: 'unknown' }; // the checks that follow get no answer: only the new mark speaks
    client.sessionSeen(P('B')); await new Promise((r) => setTimeout(r, 5));
    assert.deepEqual([rec.last.sessionOk, rec.last.checkedAt], [false, 0]);
  } finally { globalThis.indexedDB = had; }
});

// Why: a new mark written by another page must stop this page's worker record from saying the old account's session is live, also when this page's next check gets no answer.
each('a new mark from another page clears the worker record\'s session', async (kind) => {
  const { client, state, store, w } = rig(kind);
  const rec = recordIdb(); const had = globalThis.indexedDB; globalThis.indexedDB = rec.idb;
  try {
    as(state, client, P('A')); await client.liveCheck(); await new Promise((r) => setTimeout(r, 5));
    assert.equal(rec.last.sessionOk, true);
    state.profile = { state: 'unknown' }; // this page's checks get no answer
    store.set(KEYS.session, { mark: 'in:other' }); w.fire('storage', { key: KEYS.session }); await settle(); await settle();
    client.worker(); await new Promise((r) => setTimeout(r, 5));
    assert.deepEqual([rec.last.sessionOk, rec.last.checkedAt], [false, 0]);
  } finally { globalThis.indexedDB = had; }
});

// Why: a return from the back-forward cache, or Clear this device, while a subscribe waits must never end the subscription the device already had (the server still sends to it).
each('a change during a subscribe keeps the device\'s existing subscription', async (kind) => {
  for (const change of ['pageshow', 'reset']) {
    let release, ended = 0;
    const { client, store, w } = rig(kind, { server: { '/push/key': () => new Promise((r) => { release = () => r({ status: 200, body: { key: Buffer.from(Uint8Array.from({ length: 65 }, (_, i) => (i ? i : 4))).toString('base64url') } }); }) } });
    w.Notification.permission = 'granted';
    w.sub = { endpoint: 'https://push.example/one', keys: { p256dh: 'p', auth: 'a' }, unsubscribe: async () => { ended++; return true; } };
    store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET }); client.outbox.setMeetMine(MEET, true);
    const starting = client.start(); await settle(); await settle();
    if (change === 'pageshow') w.fire('pageshow', { persisted: true }); else client.reset();
    release(); await starting; await settle(); await settle();
    assert.equal(ended, 0, change + ': the existing subscription stays');
  }
});

// Why: a subscription made while the page returned from the back-forward cache is the device's own (nothing was cleared), so it must not be ended.
each('a back-forward return during a subscribe keeps the new subscription', async (kind) => {
  const { client, store, w } = rig(kind);
  w.sub = null; w.Notification.permission = 'granted';
  let release, ended = 0;
  w.reg.pushManager.subscribe = () => new Promise((r) => { release = () => { w.sub = { endpoint: 'https://push.example/late', keys: { p256dh: 'p', auth: 'a' }, unsubscribe: async () => { ended++; w.sub = null; return true; } }; r(w.sub); }; });
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET }); client.outbox.setMeetMine(MEET, true);
  const starting = client.start(); await settle(); await settle();
  w.fire('pageshow', { persisted: true });
  release(); await starting; await settle(); await settle();
  assert.equal(ended, 0);
});

// Why: Clear this device while the existing subscription is being read for the meet-free call must leave no push token and send nothing with it.
each('a reset while a subscription is adopted takes nothing', async (kind) => {
  const { client, state, w } = rig(kind);
  await client.start(); await settle();
  let release = null;
  const getReg = w.navigator.serviceWorker.getRegistration;
  w.navigator.serviceWorker.getRegistration = () => new Promise((r) => { release = () => r(w.reg); });
  as(state, client, P('A')); await settle(); // the meet-free call waits; the subscription is read
  client.reset();
  w.navigator.serviceWorker.getRegistration = getReg;
  if (release) release();
  await settle(); await settle(); await settle();
  assert.equal(w.calls.some((c) => c.path === '/api/v1/meets/push'), false);
});

// Why: after Clear this device, a new start must subscribe afresh, not wait on the subscribe that was out before the clear.
each('a reset during a subscribe lets the next start subscribe again', async (kind) => {
  const { client, store, w } = rig(kind);
  w.sub = null; w.Notification.permission = 'granted';
  let release;
  w.reg.pushManager.subscribe = () => new Promise((r) => { release = () => r(null); });
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET }); client.outbox.setMeetMine(MEET, true);
  const first = client.start(); await settle(); await settle();
  client.reset();
  w.reg.pushManager.subscribe = async () => { w.sub = { endpoint: 'https://push.example/new', keys: { p256dh: 'p', auth: 'a' } }; return w.sub; };
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET }); client.outbox.setMeetMine(MEET, true);
  const second = client.start(); await settle(); await settle(); await settle();
  assert.equal(w.calls.some((c) => c.path === '/api/v1/meets/' + MEET + '/push'), true, 'the new start registered the meet');
  release(); await first; await second;
});

// Why: a back-forward return while the adopted token waits for its key check must not leave per-meet calls waiting until the next start.
each('a back-forward return during the key check runs it again', async (kind) => {
  const KEY = { status: 200, body: { key: Buffer.from(Uint8Array.from({ length: 65 }, (_, i) => (i ? i : 4))).toString('base64url') } };
  let hold = false, release = null;
  const { client, state, store, w } = rig(kind, { server: { '/push/key': () => (hold && !release ? new Promise((r) => { release = () => r(KEY); }) : KEY) } });
  w.Notification.permission = 'granted';
  await client.start(); await settle();
  as(state, client, P('A')); await settle(); await settle(); await settle(); // adopted for the meet-free call
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET }); client.outbox.setMeetMine(MEET, true);
  store.set(KEYS.accepted, { [MEET]: STATEMENT.version }); state.accepted = true;
  hold = true;
  await client.load(); await settle(); await settle(); // the list queues the meet; the key check waits
  assert.ok(release, 'the key check is out');
  w.fire('pageshow', { persisted: true });
  release(); for (let i = 0; i < 10; i++) await settle();
  assert.equal(w.calls.some((c) => c.path === '/api/v1/meets/' + MEET + '/push'), true);
});

// Why: an adopted subscription dropped for its old key must not be adopted again on the same page, or the meet-free call goes to an endpoint the server cannot reach.
each('an old-key subscription dropped once is not adopted again', async (kind) => {
  const { client, store, state, w } = rig(kind);
  w.Notification.permission = 'granted';
  w.sub = { endpoint: 'https://push.example/oldkey', keys: { p256dh: 'p', auth: 'a' }, options: { applicationServerKey: new Uint8Array([9, 9, 9]).buffer }, unsubscribe: async () => false };
  w.reg.pushManager.subscribe = async () => { throw new Error('refused'); };
  await client.start(); await settle();
  as(state, client, P('A')); await settle(); await settle(); await settle(); // adopted for the meet-free call
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET }); client.outbox.setMeetMine(MEET, true);
  await client.start(); await settle(); await settle(); await settle(); // the key check drops it
  const before = w.calls.filter((c) => c.path === '/api/v1/meets/push').length;
  as(state, client, P('B')); await settle(); await settle(); await settle(); // a new meet-free call
  assert.equal(w.calls.filter((c) => c.path === '/api/v1/meets/push').length, before);
});

// Why: after a clear, a newer start that got the same subscription as the subscribe that was out must keep it (the older run must not end it, whether the newer run is still out or done), and only one subscribe may run at a time.
each('a clear, then a newer start: the newer run keeps its subscription and the old run ends nothing of it', async (kind) => {
  for (const newerDone of [false, true]) {
    const { client, store, state, w } = rig(kind);
    w.sub = null; w.Notification.permission = 'granted';
    let releaseOld, releaseNew, subs = 0, ended = 0;
    const made = () => { w.sub = w.sub || { endpoint: 'https://push.example/same', keys: { p256dh: 'p', auth: 'a' }, unsubscribe: async () => { ended++; w.sub = null; return true; } }; return w.sub; };
    w.reg.pushManager.subscribe = () => { subs++; return subs === 1 ? new Promise((r) => { releaseOld = () => r(made()); }) : subs === 2 && !newerDone ? new Promise((r) => { releaseNew = () => r(made()); }) : Promise.resolve(made()); };
    store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET }); client.outbox.setMeetMine(MEET, true);
    const first = client.start(); await settle(); await settle();
    client.reset();
    store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET }); client.outbox.setMeetMine(MEET, true);
    store.set(KEYS.accepted, { [MEET]: STATEMENT.version }); state.accepted = true;
    const second = client.start(); await settle(); await settle(); await settle(); // the newer run: out, or done
    releaseOld(); await first; await settle(); await settle(); // the old run ends
    await client.load(); await settle(); await settle(); // a list asks for push again: no third subscribe
    if (releaseNew) releaseNew();
    await second; await settle(); await settle();
    assert.deepEqual([subs, ended], [2, 0], newerDone ? 'newer run done' : 'newer run out');
  }
});

// Why: a back-forward return while Turn on alerts waits must not end the tap with nothing: the push setup runs again and registers the meet.
each('a back-forward return during Turn on alerts runs the push setup again', async (kind) => {
  const { client, store, w } = rig(kind);
  w.sub = null;
  await client.start(); await settle();
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET }); client.outbox.setMeetMine(MEET, true);
  let grant;
  w.Notification.requestPermission = () => new Promise((r) => { grant = () => { w.Notification.permission = 'granted'; r('granted'); }; });
  const going = client.turnOnAlerts(); await settle();
  w.fire('pageshow', { persisted: true });
  grant(); await going; for (let i = 0; i < 8; i++) await settle();
  assert.equal(w.calls.some((c) => c.path === '/api/v1/meets/' + MEET + '/push'), true);
});

// Why: when the device's subscription cannot be read before a subscribe, a clear must not end it afterwards (it may be the one the device had).
each('a clear after an unreadable subscription ends nothing', async (kind) => {
  const { client, store, w } = rig(kind);
  w.Notification.permission = 'granted';
  let ended = 0, reads = 0, release;
  w.sub = { endpoint: 'https://push.example/one', keys: { p256dh: 'p', auth: 'a' }, unsubscribe: async () => { ended++; return true; } };
  const get = w.reg.pushManager.getSubscription;
  w.reg.pushManager.getSubscription = async () => { reads++; if (reads === 1) throw new Error('unreadable'); if (reads === 2) await new Promise((r) => { release = r; }); return get(); };
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET }); client.outbox.setMeetMine(MEET, true);
  const starting = client.start(); await settle(); await settle();
  client.reset();
  release(); await starting; await settle(); await settle();
  assert.equal(ended, 0);
});

// Why: Clear this device while Turn on alerts waits on the browser must not leave the new subscription, a token or registrations.
each('a reset during Turn on alerts keeps nothing', async (kind) => {
  const { client, store, w } = rig(kind);
  w.sub = null;
  await client.start(); await settle();
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET }); client.outbox.setMeetMine(MEET, true);
  let grant, ended = 0;
  w.Notification.requestPermission = () => new Promise((r) => { grant = () => { w.Notification.permission = 'granted'; r('granted'); }; });
  w.reg.pushManager.subscribe = async () => { w.sub = { endpoint: 'https://push.example/late', keys: { p256dh: 'p', auth: 'a' }, unsubscribe: async () => { ended++; w.sub = null; return true; } }; return w.sub; };
  const going = client.turnOnAlerts(); await settle();
  client.reset(); grant(); await going; await settle(); await settle();
  assert.deepEqual([ended, w.calls.filter((c) => c.path.endsWith('/push')).length], [1, 0]);
  assert.notEqual(client.note(), A.TEXT.alertsOn);
});

// ---------- the other app ----------
const PASS = 'P'.repeat(43);
const other = (kind) => (kind === 'debate' ? 'speech' : 'debate');
const SITE = { debate: 'debate.tabulaspeech.dev', speech: 'events.tabulaspeech.dev' };
const passLink = (kind) => 'https://' + SITE[other(kind)] + '/#/meet/' + MEET + '/link/' + PASS;
// A link judge on My rounds with one round of the other kind. handoff(call): the answer to the call for a link.
async function withOther(kind, handoff = () => ({ status: 201, body: { link: passLink(kind) } }), rounds = [{ ...ROUND('panel-0009'), kind: other(kind) }]) {
  const r = rig(kind, { server: { '/my-rounds': () => ({ status: 200, body: { ...ROUNDS, kinds: ['debate', 'speech'], rounds } }), '/handoff': handoff } });
  r.w.location.hostname = SITE[kind]; r.w.went = []; r.w.location.assign = (u) => r.w.went.push(u);
  r.store.set(KEYS.accepted, { [MEET]: STATEMENT.version }); r.store.set(KEYS.device, { [MEET]: DEVICE }); r.store.set(KEYS.meet, { meetId: MEET });
  await r.client.load(); await settle();
  r.asks = () => r.w.calls.filter((c) => c.path.endsWith('/handoff'));
  return r;
}

// Why: the key in this link signs the judge in. It must go only into the address the browser opens: not into storage, a
// message or a second call, also when the judge taps twice.
each('other app: one call for two taps, the link opens, and nothing keeps it', async (kind) => {
  const { client, store, w, extra, asks } = await withOther(kind);
  assert.equal(client.other().first, true);
  const a = client.openOther(), b = client.openOther();
  assert.equal(client.other().opening, true);
  await Promise.all([a, b]); await client.openOther();
  assert.equal(asks().length, 1);
  assert.deepEqual([asks()[0].method, asks()[0].path, asks()[0].body, asks()[0].headers['x-tabula-device']], ['POST', '/api/v1/meets/' + MEET + '/handoff', { kind: other(kind) }, DEVICE]);
  assert.deepEqual(w.went, [passLink(kind)]);
  assert.equal(([...store.m.values()].join('') + JSON.stringify(extra) + client.message() + JSON.stringify(client.other())).includes(PASS), false);
  assert.deepEqual(store.get(KEYS.device, null), { [MEET]: DEVICE }, 'this app stays signed in');
  w.timers.filter((t) => t.ms === 5000).forEach((t) => t.fn()); // the browser did not leave the page
  assert.equal(client.other().opening, false, 'the button works again');
});

// Why: a link to somewhere else could take the judge's key to a stranger. The app says so and stays.
each('other app: a link that is not right does not open', async (kind) => {
  const { client, w } = await withOther(kind, () => ({ status: 201, body: { link: 'https://example.com/#/meet/' + MEET + '/link/' + PASS } }));
  await client.openOther();
  assert.deepEqual(w.went, []);
  assert.match(client.other().message, /was not right, so it did not open/);
  assert.equal(client.other().opening, false);
});

// Why: a hall has bad signal. With no network the judge must read that, keep the button, and lose no ballot that waits.
each('other app: no network says so, keeps the button, and a ballot that waits stays', async (kind) => {
  const { client, w, asks } = await withOther(kind);
  w.navigator.onLine = false;
  assert.equal(client.other().waiting, '');
  const item = client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2, kind }, { x: 1 });
  assert.match(client.other().waiting, /^A ballot still waits to be sent here\./);
  await client.openOther();
  assert.equal(asks().length, 0); assert.deepEqual(w.went, []);
  assert.match(client.other().message, /^You need the network to open /);
  w.navigator.onLine = true;
  await client.openOther();
  assert.equal(w.went.length, 1);
  assert.deepEqual(client.outbox.items()[item.id].payload, { x: 1 });
});

// Why: a dead device token must leave the device as on every other call, and a gated answer must hide the meet.
each('other app: a dead device token goes; a gated answer hides the meet', async (kind) => {
  const dead = await withOther(kind, () => ({ status: 401, body: { error: 'device_invalid' } }));
  await dead.client.openOther();
  assert.deepEqual(dead.store.get(KEYS.device, null), {});
  assert.match(dead.client.other().message, /^Your link for this meet has ended\./);
  const gated = await withOther(kind, () => ({ status: 403, body: { error: 'not_available', text: 'Placeholder gate.' } }));
  await gated.client.openOther();
  assert.equal(gated.client.other(), null); assert.equal(gated.client.message(), 'Placeholder gate.');
  assert.deepEqual(gated.client.hide.hiddenMeets(), [MEET]);
});

// Why: a judge who closed the list while the call was out has gone on with something else: the page must not change.
each('other app: an answer after the judge closed the list opens nothing', async (kind) => {
  let answer;
  const { client, w } = await withOther(kind, () => new Promise((r) => { answer = () => r({ status: 201, body: { link: passLink(kind) } }); }));
  const p = client.openOther(); await settle();
  client.dropOther(); answer(); await p;
  assert.deepEqual(w.went, []); assert.equal(client.other().opening, false);
});

// Why: a judge with an account is signed in to both apps already: a link would only be one more key that could leak. The
// other app then has to find the meet by itself, on a device that never held it.
each('other app: an account needs no link, and the other app finds the meet', async (kind) => {
  const profile = { state: 'in', profile: P('JudgeOne') };
  const { client, store, w, state } = rig(kind, { profile, server: { '/my-rounds': () => ({ status: 200, body: { ...ROUNDS, kinds: ['debate', 'speech'], rounds: [{ ...ROUND('panel-0009'), kind: other(kind) }] } }) } });
  w.location.hostname = SITE[kind]; w.went = []; w.location.assign = (u) => w.went.push(u);
  store.set(KEYS.accepted, { [MEET]: STATEMENT.version });
  assert.equal(await client.findMeet('meet-7777'), false, 'a meet the server does not list opens nothing');
  assert.equal(client.meet(), null);
  // CHANGED: only TEXT.signin before. A judge who reloaded the page after the button in the other app must read what to do.
  assert.equal(client.linkMsg(), A.TEXT.signin + ' ' + A.TEXT.linkFromApp, 'the judge reads why, and what to do');
  assert.equal(await client.findMeet(MEET), true);
  assert.equal(client.linkMsg(), '');
  await client.loadChecked(); await settle();
  await client.openOther();
  assert.deepEqual(w.went, ['https://' + SITE[other(kind)] + '/#/meet/' + MEET]);
  assert.equal(w.calls.some((c) => c.path.endsWith('/handoff')), false);
  state.profile = { state: 'out' }; state.now += 60000; client.dropOther();
  await client.openOther(); // signed out meanwhile
  assert.equal(w.went.length, 1);
});

// Why: the lookup of a meet can answer late. It must not replace the meet the judge opened meanwhile, or a screen left.
each('other app: a late lookup of a meet changes nothing once the judge went on', async (kind) => {
  for (const goOn of [(c) => c.useMeet(OTHER), (c) => c.dropOther()]) {
    let answer;
    const { client, store, state } = rig(kind, { profile: { state: 'in', profile: P('JudgeOne') }, server: { '/api/v1/meets': () => new Promise((r) => { answer = () => r({ status: 200, body: { meets: [{ id: MEET }] } }); }) } });
    store.set(KEYS.device, { [OTHER]: DEVICE }); store.set(KEYS.meet, { meetId: OTHER }); state.now += 60000;
    const p = client.findMeet(MEET);
    for (let i = 0; i < 20 && !answer; i++) await settle();
    assert.ok(answer, 'the lookup is out');
    goOn(client); answer();
    assert.equal(await p, null);
    assert.equal(client.meet(), OTHER); assert.equal(client.linkMsg(), '');
  }
});

// Why: a judge who leaves must know that a ballot still waits, also when the sign-in for the meet has ended.
each('other app: a ballot that waits for a new sign-in is named, also right after the key ended', async (kind) => {
  const { client, store } = await withOther(kind, () => ({ status: 401, body: { error: 'device_invalid' } }));
  const item = { id: 'ballot-1', meetId: MEET, panelId: 'panel-0001', panelVersion: 1, schemaVersion: A.SCHEMA_VERSION, rev: 1, payload: {}, status: 'refused', error: 'signin', owner: client.ownerFor(MEET), tries: 0, nextAt: 0, receipt: null };
  store.set(KEYS.outbox, { 'ballot-1': item });
  assert.match(client.other().waiting, /still waits to be sent/);
  await client.openOther(); await settle();
  assert.match(client.other().waiting, /still waits to be sent/);
  client.dropOther(); // the judge closes the list and opens it again
  assert.match(client.other().waiting, /still waits to be sent/);
});

// Why: a judge told to sign in again when only the server failed would lose time in the wrong place.
each('other app: a lookup with no answer says so, and does not blame the sign-in', async (kind) => {
  const { client } = rig(kind, { profile: { state: 'in', profile: P('JudgeOne') }, server: { '/api/v1/meets': () => ({ status: 500, body: {} }) } });
  assert.equal(await client.findMeet(MEET), false);
  assert.equal(client.linkMsg(), A.TEXT.noServer);
});

// Why: with the switch off nothing new may be called.
each('other app: switch off, nothing is asked and nothing opens', async (kind) => {
  const { client, store, w } = rig(kind, { on: false });
  w.went = []; w.location.assign = (u) => w.went.push(u);
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET });
  await client.openOther(); await client.findMeet(OTHER);
  assert.deepEqual(w.calls, []); assert.deepEqual(w.went, []);
});

// Why: a round on the list in a form this copy cannot read is still the judge's round; "not on your list now" would be false.
each('a refused round: "not on your list" only when the list has no such round, readable or not', async (kind) => {
  let rounds = ROUNDS.rounds;
  const { client, store, state } = rig(kind, { server: { '/my-rounds': () => ({ status: 200, body: { ...ROUNDS, rounds } }), '/ballots': () => ({ status: 409, body: { error: 'panel_changed' } }) } });
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET }); store.set(KEYS.accepted, { [MEET]: STATEMENT.version }); state.accepted = true;
  await client.load();
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2, codes: ['A12'], listSeq: client.listSeq() }, { codes: ['A12'] }); await settle(); await settle();
  const line = () => A.itemLine(client.itemOf(MEET, 'panel-0001'), null);
  const second = { ...ROUND('panel-0002'), kind };
  rounds = [{ ...ROUND('panel-0001'), kind, schema_version: 99 }, second]; await client.load();
  assert.equal(line(), A.TEXT.panelChanged);
  rounds = [second]; await client.load();
  assert.equal(line(), A.TEXT.notListed);
  rounds = [{ ...ROUND('panel-0001'), kind, schema_version: 99 }]; await client.load(); // back, and the only one
  assert.equal(line(), A.TEXT.panelChanged);
  rounds = [second]; await client.load();
  assert.equal(line(), A.TEXT.notListed);
  rounds = [{ id: 'panel-0001', kind }, second]; await client.load(); // one with no id here: not known any more
  assert.equal(line(), A.TEXT.panelChanged);
});

// Why: an empty list with a new statement, or in a schema this copy cannot read, hides nothing, so the round still on
// screen must not say that it left the list: the judge may only need to accept.
each('a refused round: an empty list that is not the answer yet does not change the line', async (kind) => {
  let body = ROUNDS;
  const { client, store, state } = rig(kind, { server: { '/my-rounds': () => ({ status: 200, body }), '/ballots': () => ({ status: 409, body: { error: 'panel_changed' } }) } });
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET }); store.set(KEYS.accepted, { [MEET]: STATEMENT.version }); state.accepted = true;
  await client.load();
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2, codes: ['A12'], listSeq: client.listSeq() }, { codes: ['A12'] }); await settle(); await settle();
  for (const [next, accept] of [[{ ...ROUNDS, rounds: [], statement: { ...STATEMENT, version: 'test-2' } }, true], [{ ...ROUNDS, rounds: [], schema_version: 99 }, false], [{ ...ROUNDS, rounds: [{ id: 'panel-0001', kind }], schema_version: 99 }, false]]) {
    body = next; await client.load();
    assert.equal(Boolean(client.statement()), accept);
    assert.equal(client.isHidden(MEET, 'panel-0001'), false, 'the round still shows');
    assert.equal(A.itemLine(client.itemOf(MEET, 'panel-0001'), null), A.TEXT.panelChanged);
  }
});

// Why: a 401 for a ballot while the account check still said signed in left the ballot on the device for good: the
// session mark never changed, so nothing sent it again. One try at each start, Check again and press; never a loop.
each('a ballot stopped by a 401 while signed in goes once more at a start, at Check again and at a press', async (kind) => {
  let ok = false;
  const { client, store, w, state } = rig(kind, { profile: { state: 'in', profile: P('Ana') }, server: { '/ballots': () => (ok ? { status: 200, body: { state: 'submitted' } } : { status: 401, body: { error: 'unauthorized' } }) } });
  store.set(KEYS.meet, { meetId: MEET }); store.set(KEYS.accepted, { [MEET]: STATEMENT.version }); state.accepted = true;
  const rest = async () => { for (let i = 0; i < 12; i++) await settle(); };
  const sent = () => w.calls.filter((c) => c.path.endsWith('/ballots')).length;
  const status = () => { const x = client.itemOf(MEET, 'panel-0001'); return [x.status, x.error]; };
  const press = () => client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2, codes: ['A12'], listSeq: null }, { codes: ['A12'] });
  as(state, client, P('Ana')); await client.start(); await rest();
  press(); await rest();
  assert.deepEqual([sent(), status()], [1, ['refused', 'signin']]);
  for (let i = 0; i < 3; i++) { state.now += 6000; await client.liveCheck(); await rest(); }
  assert.equal(sent(), 1, 'a check by itself sends nothing');
  state.now += 6000; await client.checkAgain(); await rest();
  assert.deepEqual([sent(), status()], [2, ['refused', 'signin']], 'one try, and the second 401 stops it');
  state.now += 6000; await client.start(); await rest();
  assert.equal(sent(), 3, 'one try at a start');
  press(); await rest();
  assert.equal(sent(), 4, 'one try at a press');
  ok = true; state.now += 6000; await client.checkAgain(); await rest();
  assert.deepEqual([sent(), status()], [5, ['sent', '']]);
});

// Why: a shared device: a ballot must never go under another account than the one that wrote it.
each('a ballot stopped by a 401 never goes for another account, nor with no session', async (kind) => {
  const { client, store, w, state } = rig(kind, { profile: { state: 'in', profile: P('Ana') }, server: { '/ballots': () => ({ status: 401, body: { error: 'unauthorized' } }) } });
  store.set(KEYS.meet, { meetId: MEET }); store.set(KEYS.accepted, { [MEET]: STATEMENT.version }); state.accepted = true;
  const rest = async () => { for (let i = 0; i < 12; i++) await settle(); };
  const sent = () => w.calls.filter((c) => c.path.endsWith('/ballots')).length;
  as(state, client, P('Ana')); await client.start(); await rest();
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2, codes: ['A12'], listSeq: null }, { codes: ['A12'] }); await rest();
  assert.equal(sent(), 1);
  for (const next of [{ state: 'in', profile: P('Ben') }, { state: 'out' }, { state: 'unknown' }]) {
    state.profile = next;
    state.now += 6000; await client.checkAgain(); await rest();
    state.now += 6000; await client.start(); await rest();
    assert.equal(sent(), 1, JSON.stringify(next.state));
  }
  state.profile = { state: 'in', profile: P('Ana') };
  state.now += 6000; await client.checkAgain(); await rest();
  assert.equal(sent(), 2, 'its own account again: it goes');
});

// Why: a shared device: the cookie can become another account's with no word to this page. Check again used a check a
// few seconds old and sent Ana's stopped ballot with Ben's cookie. CLOCK: it does not move here, on purpose.
each('Check again right after a check: a stopped ballot never goes with another account\'s cookie', async (kind) => {
  for (const linked of [false, true]) {
    let ok = false;
    const { client, store, w, state } = rig(kind, { profile: { state: 'in', profile: P('Ana') }, server: { '/ballots': () => (ok ? { status: 200, body: { state: 'submitted' } } : { status: 401, body: { error: 'unauthorized' } }) } });
    store.set(KEYS.meet, { meetId: MEET }); store.set(KEYS.accepted, { [MEET]: STATEMENT.version }); state.accepted = true;
    const rest = async () => { for (let i = 0; i < 12; i++) await settle(); };
    const sent = () => w.calls.filter((c) => c.path.endsWith('/ballots')).length;
    as(state, client, P('Ana')); await client.start(); await rest();
    client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2, codes: ['A12'], listSeq: null }, { codes: ['A12'] }); await rest();
    assert.equal(sent(), 1);
    if (linked) store.set(KEYS.device, { [MEET]: DEVICE }); // the meet on screen is a link's now; Ana's ballot is still here
    await client.liveCheck(); ok = true;
    state.profile = { state: 'in', profile: P('Ben') };
    await client.checkAgain(); await rest();
    assert.equal(sent(), 1, 'not with the cookie of Ben');
    state.profile = { state: 'in', profile: P('Ana') };
    await client.liveCheck(); await rest();
    assert.equal(sent(), 2, 'Ana again: it goes');
  }
});

// Why: the same ballot pressed twice, the second stopped by a 401: the organiser has it, so nothing sends it again,
// it reads as sent, and it goes from the device after the lock.
each('a stopped ballot whose receipt is for this very rev is not sent again by itself', async (kind) => {
  let n = 0;
  const { client, store, w, state } = rig(kind, { profile: { state: 'in', profile: P('Ana') }, server: { '/ballots': () => (++n === 1 ? { status: 200, body: { state: 'submitted' } } : { status: 401, body: { error: 'unauthorized' } }) } });
  store.set(KEYS.meet, { meetId: MEET }); store.set(KEYS.accepted, { [MEET]: STATEMENT.version }); state.accepted = true;
  const rest = async () => { for (let i = 0; i < 12; i++) await settle(); };
  const sent = () => w.calls.filter((c) => c.path.endsWith('/ballots')).length;
  const press = () => client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2, codes: ['A12'], listSeq: null }, { codes: ['A12'] });
  as(state, client, P('Ana')); await client.start(); await rest();
  press(); await rest(); press(); await rest();
  assert.equal(sent(), 2);
  await client.checkAgain(); await rest(); await client.start(); await rest();
  as(state, client, null); as(state, client, P('Ana')); await client.start(); await rest();
  assert.equal(sent(), 2);
  assert.match(A.itemLine(client.itemOf(MEET, 'panel-0001')), /^Received at /);
  assert.equal(client.itemOf(MEET, 'panel-0001').status, 'sent');
  client.outbox.prune(MEET, ['panel-0001']);
  assert.equal(client.itemOf(MEET, 'panel-0001'), null, 'the round is locked: no copy stays here');
});

// Why: Check again asked twice who is signed in, and Open worked on the old list during the second time. With no answer
// the second question is of no use.
each('Check again with a stopped ballot: busy until its list is here; one check when there is no answer', async (kind) => {
  let hold = null, reads = 0, next = null;
  const { client, store, state } = rig(kind, { profile: { state: 'in', profile: P('Ana') }, more: { readProfile: async () => { reads++; if (hold) await hold; return next || state.profile; } }, server: { '/ballots': () => ({ status: 401, body: { error: 'unauthorized' } }) } });
  store.set(KEYS.meet, { meetId: MEET }); store.set(KEYS.accepted, { [MEET]: STATEMENT.version }); state.accepted = true;
  const rest = async () => { for (let i = 0; i < 12; i++) await settle(); };
  as(state, client, P('Ana')); await client.start(); await client.load(); await rest();
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2, codes: ['A12'], listSeq: null }, { codes: ['A12'] }); await rest();
  assert.equal(client.busy(), false);
  let go; hold = new Promise((r) => { go = r; });
  const run = client.checkAgain(); await rest(); // the check a few seconds old is used again; the new one is out
  assert.equal(client.busy(), true, 'Open waits');
  hold = null; go(); await run; await rest();
  assert.equal(client.busy(), false);
  state.now += 6000; reads = 0; next = { state: 'unknown' };
  await client.checkAgain(); await rest();
  assert.equal(reads, 1);
});

// Why: Check again after a check with no answer used that failed check once more, and the stopped ballot stayed.
each('Check again just after one with no answer asks anew, and a stopped ballot goes', async (kind) => {
  for (const linked of [false, true]) {
    let ok = false;
    const { client, store, w, state } = rig(kind, { profile: { state: 'in', profile: P('Ana') }, server: { '/ballots': () => (ok ? { status: 200, body: { state: 'submitted' } } : { status: 401, body: { error: 'unauthorized' } }) } });
    store.set(KEYS.meet, { meetId: MEET }); store.set(KEYS.accepted, { [MEET]: STATEMENT.version }); state.accepted = true;
    const rest = async () => { for (let i = 0; i < 12; i++) await settle(); };
    const sent = () => w.calls.filter((c) => c.path.endsWith('/ballots')).length;
    as(state, client, P('Ana')); await client.start(); await rest();
    client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2, codes: ['A12'], listSeq: null }, { codes: ['A12'] }); await rest();
    if (linked) store.set(KEYS.device, { [MEET]: DEVICE });
    state.now += 6000; state.profile = { state: 'unknown' }; await client.checkAgain(); await rest();
    assert.equal(sent(), 1);
    ok = true; state.now += 2000; state.profile = { state: 'in', profile: P('Ana') }; await client.checkAgain(); await rest();
    assert.equal(sent(), 2);
  }
});

// As settle, but with no real wait: some tests below run many timers.
const turns = async (n) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
// For the tests below: a signed-in Ana, a ballot n, the ballots sent, and a hold for the next session checks.
async function anaRig(kind, server = {}) {
  const h = { hold: null, reads: 0 };
  const r = rig(kind, { profile: { state: 'in', profile: P('Ana') }, more: { readProfile: async () => { h.reads++; const was = h.next ? h.next() : r.state.profile; if (h.hold) await h.hold; return was; } }, server });
  r.store.set(KEYS.meet, { meetId: MEET }); r.store.set(KEYS.accepted, { [MEET]: STATEMENT.version }); r.state.accepted = true;
  const rest = () => turns(48);
  const sent = () => r.w.calls.filter((c) => c.path.endsWith('/ballots')).length;
  const press = (n, payload = { codes: ['A12'] }) => r.client.submit(MEET, { panelId: 'panel-000' + n, panelVersion: 1, schemaVersion: 2, codes: ['A12'], listSeq: null }, payload);
  as(r.state, r.client, P('Ana')); await r.client.start(); await rest();
  return { ...r, h, rest, sent, press };
}
const REFUSED = { status: 401, body: { error: 'unauthorized' } }, TAKEN = { status: 200, body: { state: 'submitted' } };

// Why: only a receipt for this very ballot means that the organiser has it. A changed ballot that a 401 stopped must not
// read as received.
each('a changed ballot stopped by a 401 is not sent, though an older one has its receipt', async (kind) => {
  let n = 0;
  const { client, rest, press } = await anaRig(kind, { '/ballots': () => (++n === 1 ? TAKEN : REFUSED) });
  press(1); await rest(); press(1, { codes: ['B34'] }); await rest();
  const item = client.itemOf(MEET, 'panel-0001');
  assert.deepEqual([item.status, item.error, item.receipt.rev < item.rev], ['refused', 'signin', true]);
  assert.equal(A.itemLine(item), A.TEXT.ballotSignin);
});

// Runs each timer when it is due, for ms of the clock.
async function runClock(w, state, rest, ms) {
  const end = state.now + ms;
  for (let i = 0; i < 1000; i++) {
    for (const x of w.timers) x.due ??= state.now + x.ms;
    const x = w.timers.filter((y) => !y.cleared && !y.ran).sort((a, b) => a.due - b.due)[0];
    if (!x || x.due > end) break;
    x.ran = true; state.now = Math.max(state.now, x.due); x.fn(); await rest();
  }
  state.now = end;
}

// Why: a shared device: a check can be old when its answer comes, and Ben may have signed in on another page since. No
// check on the device can close that. The ballot says whose it is, and the server refuses it: it waits for Ana.
each('Ben signs in during a slow check: the server refuses Ana\'s ballot, which waits for Ana', async (kind) => {
  const taken = [];
  const { client, state, w, h, rest, sent, press } = await anaRig(kind, { '/ballots': (call) => {
    const now = A.sessionMarkOf(state.profile.profile); // the server's rule: the session must be the owner's
    if (call.body.owner !== now) return { status: 401, body: { error: 'account_changed' } };
    taken.push(call.body.owner); return TAKEN;
  } });
  state.now += 6000; let go; h.hold = new Promise((r) => { go = r; });
  press(1); await rest(); // the check goes out; its answer will be Ana
  state.now += 10_000; state.profile = { state: 'in', profile: P('Ben') };
  h.hold = null; go(); await rest();
  const item = Object.values(client.outbox.items())[0];
  assert.deepEqual([sent(), taken.length, item.status], [1, 0, 'waiting']);
  assert.equal(item.receipt, null);
  await runClock(w, state, rest, 600_000); await client.checkAgain(); await rest();
  assert.equal(sent(), 1, 'as Ben it does not go again');
  state.now += 6000; state.profile = { state: 'in', profile: P('Ana') };
  await client.liveCheck(); await rest();
  assert.deepEqual([sent(), taken], [2, [A.sessionMarkOf(P('Ana'))]]);
  assert.equal(client.itemOf(MEET, 'panel-0001').status, 'sent');
});

// Why: a server that stops answering must not hold the ballots of every page for minutes, one wait after the other.
each('six waiting ballots and a server that stops answering: one send and one check wait, the others are left', async (kind) => {
  const s = { mode: 'down' };
  const { client, state, h, rest, sent, press } = await anaRig(kind, { '/ballots': () => { state.now += 15_000; throw new Error('timeout'); } });
  state.now += 6000; h.next = () => ({ state: 'unknown' });
  for (let i = 1; i <= 6; i++) { press(i); await rest(); }
  assert.equal(sent(), 0);
  h.next = () => { if (s.mode === 'down') { s.mode = 'hung'; return { state: 'in', profile: P('Ana') }; } state.now += 15_000; return { state: 'unknown' }; };
  state.now += 6000; const start = state.now;
  await client.liveCheck(); await rest(); await rest();
  assert.equal(sent(), 1);
  assert.ok(state.now - start <= 30_000, (state.now - start) + ' ms');
  assert.equal(Object.values(client.outbox.items()).filter((x) => x.status === 'waiting').length, 6, 'nothing is lost');
});

// Why: a ballot got a 401 and the check after it had no answer: it waited with no timer. A timer of a few seconds would
// send it again and again while that lasts.
each('a 401 with no answer to the check after it: it goes again about once a minute', async (kind) => {
 for (const ballots of [1, 2]) { // another waiting ballot asked for a check in 5 s
  const { client, state, w, h, rest, sent, press } = await anaRig(kind, { '/ballots': () => REFUSED });
  state.now += 6000; let n = 0;
  h.next = () => (n++ % 2 ? { state: 'unknown' } : { state: 'in', profile: P('Ana') }); // before the send: Ana; after it: nothing
  press(1); await rest();
  assert.deepEqual([sent(), client.itemOf(MEET, 'panel-0001').status], [1, 'waiting']);
  if (ballots === 2) { press(2); await rest(); }
  await runClock(w, state, rest, 600_000);
  assert.ok(sent() >= 5 && sent() <= 12, sent() + ' sends in ten minutes');
 }
});

// Why: the judge who presses Check again when all is well must see such a ballot go at once.
each('Check again after a 401 with no answer to its check: the ballot goes', async (kind) => {
  let ok = false;
  const { client, state, h, rest, sent, press } = await anaRig(kind, { '/ballots': () => (ok ? TAKEN : REFUSED) });
  state.now += 6000; let n = 0;
  h.next = () => (n++ ? { state: 'unknown' } : { state: 'in', profile: P('Ana') });
  press(1); await rest();
  assert.equal(sent(), 1);
  ok = true; h.next = null; state.now += 1000;
  await client.checkAgain(); await rest();
  assert.deepEqual([sent(), client.itemOf(MEET, 'panel-0001').status], [2, 'sent']);
});

// A link meet and its six ballots, with a lock that notes how long each flush held it.
async function linkRig(kind, answer) {
  const held = [], sends = [];
  let clock = null, tail = Promise.resolve();
  const r = rig(kind, { server: { '/ballots': (call) => { sends.push(call.body.panel_id); return answer(call.body.panel_id, clock); } } });
  clock = r.state;
  r.w.navigator.locks = { request: (name, fn) => { const run = tail.then(async () => { const at = clock.now, n = sends.length; try { return await fn(); } finally { if (sends.length > n) held.push({ ms: clock.now - at, sends: sends.length - n }); } }); tail = run.catch(() => {}); return run; } };
  r.store.set(KEYS.meet, { meetId: MEET }); r.store.set(KEYS.device, { [MEET]: DEVICE });
  const rest = () => turns(120);
  await r.client.start(); await rest();
  for (let i = 1; i <= 6; i++) r.client.submit(MEET, { panelId: 'panel-000' + i, panelVersion: 1, schemaVersion: 2, codes: ['A12'], listSeq: null }, { codes: ['A12'] });
  await rest();
  return { ...r, rest, held, sends, items: () => Object.values(r.client.outbox.items()) };
}
const HUNG = (clock) => { clock.now += 15_000; throw new Error('timeout'); };

// Why: a link's ballots have no session check that stops a flush. Six of them held the lock for minutes, one wait after
// the other, and no other page could send.
each('six link ballots and a server that times out: each flush lets the lock go soon', async (kind) => {
  const { client, w, state, rest, held, items } = await linkRig(kind, (panel, clock) => HUNG(clock));
  await runClock(w, state, rest, 300_000); await client.outbox.online(); await rest();
  assert.ok(held.length >= 6);
  assert.ok(held.every((x) => x.sends <= 2 && x.ms <= 30_000), JSON.stringify(held));
  assert.equal(items().filter((x) => x.status === 'waiting').length, 6, 'nothing is lost');
});

// Why: a flush that ends at the first silent send must not start with the same ballot each time, or the others never go.
each('one link ballot that always times out: the five others arrive', async (kind) => {
  let all = true; // first nothing gets through, so that every ballot waits; then only the first one hangs
  const { client, store, w, state, rest, items } = await linkRig(kind, (panel, clock) => (all || panel === 'panel-0001' ? HUNG(clock) : TAKEN));
  assert.equal(items().filter((x) => x.status === 'sent').length, 0);
  all = false;
  // The one that hangs failed least, so it is first; the others wait five minutes more for their next try.
  store.set(KEYS.outbox, Object.fromEntries(items().map((x) => { const bad = x.panelId === 'panel-0001'; return [x.id, { ...x, tries: bad ? 1 : 9, nextAt: state.now + (bad ? 0 : 300_000) }]; })));
  await client.outbox.online(); await rest(); // back online, once: all of them now, not at their next time
  await runClock(w, state, rest, 1000);
  assert.deepEqual(items().map((x) => [x.panelId, x.status]).sort(), [1, 2, 3, 4, 5, 6].map((i) => ['panel-000' + i, i === 1 ? 'waiting' : 'sent']));
});

// Why: back online after a long time without a server, and only the first request hangs: the five others must not wait
// for the time that was set while the server was away.
each('back online and only the first send hangs: the others go right after it', async (kind) => {
  let hang = 1e9;
  const { client, w, state, rest, items } = await linkRig(kind, (panel, clock) => (hang-- > 0 ? HUNG(clock) : TAKEN));
  await runClock(w, state, rest, 1_500_000);
  assert.equal(items().filter((x) => x.status === 'waiting').length, 6);
  hang = 1; const at = state.now;
  await client.outbox.online(); await rest(); await runClock(w, state, rest, 1000);
  assert.equal(items().filter((x) => x.status === 'sent').length, 5);
  assert.ok(state.now - at <= 17_000);
});

// Why: a judge opens the meet's link while the account's ballot is on its way, and a 401 comes back. The ballot is the
// device's now; it was kept as stopped by the sign-in, and neither a timer nor Check again sent it.
each('a link made the ballot the device\'s while a 401 was on its way: it goes with the link', async (kind) => {
  let go = null, n = 0;
  const { client, rest, sent, press } = await anaRig(kind, { '/device': () => ({ status: 200, body: { device_token: DEVICE, same_account: true, account_mark: P('Ana').account_mark } }),
    '/ballots': () => (++n === 1 ? new Promise((r) => { go = () => r(REFUSED); }) : TAKEN) });
  press(1); await rest();
  client.startLink({ meetId: MEET, token: TOKEN }); await client.continueLink(); await rest();
  assert.deepEqual([sent(), Object.values(client.outbox.items())[0].owner.startsWith('device:')], [1, true]);
  go(); await rest(); await client.checkAgain(); await rest();
  assert.deepEqual([sent(), Object.values(client.outbox.items())[0].status], [2, 'sent']);
});

// Why: five ballots that always hang were due again before the sixth had its first try, and it waited for minutes.
each('five link ballots that always time out: the sixth arrives after one try of each', async (kind) => {
  let start = null, at = null;
  const { w, state, rest } = await linkRig(kind, (panel, clock) => { start ??= clock.now; if (panel !== 'panel-0006') return HUNG(clock); at ??= clock.now; return TAKEN; });
  await runClock(w, state, rest, 900_000);
  assert.ok(at !== null && at - start <= 75_000, 'arrived after ' + (at - start) + ' ms');
});

// Why: an error answer comes at once. It must not end the flush: the other ballots go in the same one.
each('six link ballots and a server that answers 503: all are tried in one flush', async (kind) => {
  const { client, state, rest, held, sends } = await linkRig(kind, () => ({ status: 503 }));
  state.now += 600_000; held.length = 0; sends.length = 0;
  await client.outbox.flush(); await rest();
  assert.deepEqual(held.map((x) => x.sends), [6]);
});

// Why: "free to go" and the standby times belong to one judge and one list. They must go with the list: at a sign-out, for
// another account, when the meet is hidden, and "free to go" also when a newer answer could not be read.
each('free to go and standby show only with the list they came with', async (kind) => {
  const extra = { free_to_go: true, standby: [{ name: 'Round 3', starts_at: '2026-12-19T19:00:00Z', time_zone: 'UTC', note: '' }] };
  let answer = () => ({ status: 200, body: { ...ROUNDS, ...extra } });
  const { client, state, store, rest } = await anaRig(kind, { '/my-rounds': () => answer() });
  const seen = () => [client.day().freeToGo, client.day().standby.length];
  await client.load(); await rest();
  assert.deepEqual(seen(), [true, 1]);
  assert.ok(![...store.m.values()].some((v) => /Round 3|freeToGo|free_to_go|standby/.test(v)), 'nothing of it is stored');
  answer = () => ({ status: 503, body: {} }); await client.load(); await rest();
  assert.deepEqual(seen(), [false, 1], 'no newer answer: the judge is not told to go');
  answer = () => ({ status: 200, body: { ...ROUNDS, rounds: [], ...extra } }); await client.load(); await rest();
  assert.deepEqual([...seen(), client.rounds().length], [true, 1, 0], 'also with no rounds');
  store.set(KEYS.meet, { meetId: OTHER });
  assert.deepEqual(seen(), [false, 0], 'another meet of the same account, set by another page');
  store.set(KEYS.meet, { meetId: MEET });
  assert.deepEqual(seen(), [true, 1]);
  client.hideMeets([MEET]);
  assert.deepEqual(seen(), [false, 0], 'a hidden meet');
  await client.load(); await rest();
  assert.deepEqual(seen(), [true, 1]);
  as(state, client, null); await rest();
  assert.deepEqual(seen(), [false, 0], 'signed out');
  as(state, client, P('Ana')); answer = () => ({ status: 200, body: { ...ROUNDS, ...extra } }); await client.load(); await rest();
  assert.deepEqual(seen(), [true, 1]);
  as(state, client, P('Ben'));
  assert.deepEqual(seen(), [false, 0], 'another account');
  answer = () => ({ status: 200, body: ROUNDS }); await client.load(); await rest();
  assert.deepEqual(seen(), [false, 0], 'an older server sends none');
});

// A meet reached by a link, with a list that says free to go and one standby time. a.rounds / a.accept: the answers now.
async function freeRig(kind, server = {}, more = {}) {
  const FREE = { ...ROUNDS, free_to_go: true, standby: [{ name: 'Round 3', starts_at: '2026-12-19T19:00:00Z', time_zone: 'UTC' }] };
  const a = { rounds: () => ({ status: 200, body: FREE }), accept: () => ({ status: 200 }) };
  const h = { hold: null };
  const r = rig(kind, { profile: { state: 'in', profile: P('Ana') }, more: { readProfile: async () => { if (h.hold) await h.hold; return r.state.profile; }, ...more }, server: { '/my-rounds': (c) => a.rounds(c), '/accept': (c) => a.accept(c), ...server } });
  r.store.set(KEYS.meet, { meetId: MEET }); r.store.set(KEYS.device, { [MEET]: DEVICE }); r.store.set(KEYS.accepted, { [MEET]: STATEMENT.version });
  await r.client.start(); await r.client.load(); await turns(48);
  const seen = () => [r.client.day().freeToGo, r.client.day().standby.length];
  assert.deepEqual(seen(), [true, 1]);
  return { ...r, h, a, seen, FREE, rest: () => turns(48) };
}
const NEW_STATEMENT = { status: 403, body: { error: 'statement_required', statement: { version: 'test-2', text: 'New.' } } };

// Why: a new statement covers the old list. After Accept the old "free to go" came back until the new list arrived, and a
// judge could leave on it.
each('a new statement ends the old "free to go", also after Accept', async (kind) => {
  for (const change of [false, true]) {
    const { client, state, a, seen, rest } = await freeRig(kind);
    a.rounds = () => NEW_STATEMENT; await client.load(); await rest();
    assert.deepEqual([...seen(), Boolean(client.statement())], [false, 0, true]);
    let go = null; const hold = () => new Promise((res) => { go = res; });
    if (change) a.accept = hold; else a.rounds = hold; // the session changes while the accept is out, or the new list is out
    const p = client.accept(); await rest();
    if (change) { as(state, client, P('Ben')); go({ status: 200 }); await p; await rest(); }
    assert.equal(client.statement(), null);
    assert.deepEqual(seen(), [false, 0]);
    if (!change) { go({ status: 200, body: ROUNDS }); await p; }
  }
});

// Why: Check again on a link meet asks for the list and the session at once. When the session changed, the list's answer is
// not used; the old "free to go" stayed with no message.
each('an answer that is not shown ends the old "free to go"', async (kind) => {
  const { client, state, a, seen, rest } = await freeRig(kind);
  state.now += 60_000; state.profile = { state: 'out' };
  let go = null; a.rounds = () => new Promise((res) => { go = res; });
  const p = client.checkAgain(); await rest(); go({ status: 200, body: ROUNDS }); await p; await rest();
  assert.equal(seen()[0], false);
});

// Why: a link that ended has no judge any more, and another judge's link for the same meet is another judge. Neither may
// show the lines of the first one, also when the answer comes late.
each('free to go and standby show only to the link they were asked for', async (kind) => {
  const dead = await freeRig(kind, { '/check-in': () => ({ status: 401, body: { error: 'device_invalid' } }) });
  await dead.client.checkIn(); await dead.rest();
  assert.deepEqual(dead.seen(), [false, 0], 'a dead link');
  const swap = await freeRig(kind);
  swap.store.set(KEYS.device, { [MEET]: 'E'.repeat(40) }); swap.w.fire('storage', { key: KEYS.device });
  assert.deepEqual(swap.seen(), [false, 0], 'another link in another page');
  const late = await freeRig(kind);
  let go = null; late.a.rounds = () => new Promise((res) => { go = res; });
  const p = late.client.load(); await late.rest();
  late.store.set(KEYS.device, { [MEET]: 'E'.repeat(40) });
  go({ status: 200, body: late.FREE }); await p; await late.rest();
  assert.deepEqual(late.seen(), [false, 0], 'a late answer for the first link');
});

// Why: a judge opens the list again, often from a notice that says something changed. The old "free to go" must not show
// (or be read aloud) while the new list is out.
each('the list opened again does not show the old "free to go" before the new answer', async (kind) => {
  const { client, a, seen, rest, FREE } = await freeRig(kind);
  let go = null; a.rounds = () => new Promise((res) => { go = res; });
  const p = client.loadChecked();
  assert.deepEqual(seen(), [false, 1]);
  await rest(); go({ status: 200, body: FREE }); await p;
  assert.deepEqual(seen(), [true, 1]);
});

// Why: in Speech Events the address keeps the meet while its list is on screen. A notice tapped then set the same address,
// which fires no event: the judge kept the old list.
each('a message from the worker for the meet already in the address loads its list', async (kind) => {
  const { client, w, a, seen, rest } = await freeRig(kind);
  w.location.hash = '#/meet/' + MEET;
  const lists = () => w.calls.filter((c) => c.path.endsWith('/my-rounds')).length, before = lists();
  a.rounds = () => ({ status: 200, body: { ...ROUNDS, rounds: [ROUND('panel-0002')] } });
  w.swListeners.message({ data: { type: 'tabula-assigned-open', meetId: MEET } }); await rest();
  assert.deepEqual([lists(), client.rounds().length, seen()], [before + 1, 1, [false, 0]]);
});

// Why: a link that no longer works leaves its message on the page. A notice tapped after it must show the list.
each('a tapped notice shows the list, not the message of a link that did not work', async (kind) => {
  const { client, w, rest } = await freeRig(kind);
  client.usePasted('no link'); await rest();
  assert.ok(client.linkMsg());
  w.location.hash = '#/meet/' + MEET;
  w.swListeners.message({ data: { type: 'tabula-assigned-open', meetId: MEET } }); await rest();
  assert.equal(client.linkMsg(), '');
  assert.equal(client.day().freeToGo, true);
});

// Why: a judge puts the phone away and takes it out an hour later. The old "free to go" was still there, whatever the
// organiser had changed. Not on every glance (once a minute), and only while the list is on screen.
each('the page shows again: the list loads again, at most once a minute, and the old "free to go" goes at once', async (kind) => {
  let shown = true;
  const r = await freeRig(kind, {}, { listShown: () => shown });
  const { client, w, state, a, seen, rest } = r;
  const lists = () => w.calls.filter((c) => c.path.endsWith('/my-rounds')).length, back = async () => { w.fireDoc('visibilitychange'); const now = seen(); await rest(); return now; };
  const n = lists();
  state.now += 30_000; assert.deepEqual([await back(), lists()], [[true, 1], n], 'within a minute: no load');
  a.rounds = () => ({ status: 200, body: ROUNDS });
  shown = false; state.now += 60_000; await back(); assert.equal(lists(), n, 'the list is not on screen');
  shown = true; state.now += 60_000; assert.deepEqual([(await back())[0], seen(), lists()], [false, [false, 0], n + 1]);
  state.now -= 3_600_000; await back(); state.now += 10_000; await back();
  assert.ok(lists() > n + 1, 'a clock set back does not stop it');
});

// Why: two pages on one device. The second one opens another judge's link for the same meet: the first page must not keep
// the first judge's rounds or statement, also when its answer comes late.
each('another judge\'s link in another page clears the list here and says so', async (kind) => {
  const swap = (r) => { r.store.set(KEYS.device, { [MEET]: 'E'.repeat(40) }); r.w.fire('storage', { key: KEYS.device }); };
  const open = await freeRig(kind);
  swap(open);
  assert.deepEqual([open.client.rounds(), open.client.message()], [null, 'Your rounds changed on this device. Load the page again.']);
  const asked = await freeRig(kind);
  asked.a.rounds = () => NEW_STATEMENT; asked.w.fire('storage', { key: KEYS.meet }); await asked.client.load(); await asked.rest();
  assert.deepEqual([asked.client.rounds(), Boolean(asked.client.statement())], [null, true]); swap(asked);
  assert.deepEqual([asked.client.statement(), asked.client.message()], [null, A.TEXT.listChanged]);
  const late = await freeRig(kind);
  let go = null; late.a.rounds = () => new Promise((res) => { go = res; });
  const p = late.client.load(); await late.rest();
  late.store.set(KEYS.device, { [MEET]: 'E'.repeat(40) }); go({ status: 200, body: ROUNDS }); await p;
  assert.deepEqual([late.client.rounds(), late.client.message()], [null, A.TEXT.listChanged]);
  const row = await freeRig(kind); // links with a judge row: the row comes with the meet record, after the token
  row.client.outbox.setMeetRow(MEET, 'row-a'); await row.client.load(); await row.rest();
  swap(row); assert.equal(row.client.rounds().length, 2, 'a new link of the same judge changes nothing');
  row.client.outbox.setMeetRow(MEET, 'row-b'); row.w.fire('storage', { key: KEYS.meets });
  assert.deepEqual([row.client.rounds(), row.client.message()], [null, A.TEXT.listChanged]);
  const gone = await freeRig(kind);
  gone.store.set(KEYS.device, {}); gone.w.fire('storage', { key: KEYS.device });
  assert.deepEqual([gone.client.rounds(), gone.client.message()], [null, A.TEXT.linkEnded]);
  const same = await freeRig(kind); same.w.fire('storage', { key: KEYS.device }); same.w.fire('storage', { key: KEYS.meets });
  assert.equal(same.client.rounds().length, 2, 'nothing changed: the list stays');
});

// Why: a judge left a link page open and taps a notice for the same meet: the list must open, not the link page again.
each('a tapped notice for the meet in the address closes an open link page and loads the list', async (kind) => {
  const { client, w, rest } = await freeRig(kind);
  client.startLink(A.linkFromHash('#/meet/' + MEET + '/link/' + TOKEN)); await rest();
  assert.ok(client.link());
  w.location.hash = '#/meet/' + MEET;
  const lists = () => w.calls.filter((c) => c.path.endsWith('/my-rounds')).length, n = lists();
  w.swListeners.message({ data: { type: 'tabula-assigned-open', meetId: MEET } }); await rest();
  assert.deepEqual([client.link(), lists()], [null, n + 1]);
});

// Why: a slow answer. The judge opened the list again (or came back to the page) while a call was out: that call's answer is
// an old one, and its "free to go" must not show while the new call is out.
each('an answer to a call from before the list was opened again does not say "free to go"', async (kind) => {
  const { client, w, state, a, seen, rest, FREE } = await freeRig(kind);
  const out = []; a.rounds = () => new Promise((res) => { out.push(res); });
  const p = client.load(); await rest(); client.loadChecked(); await rest();
  out[0]({ status: 200, body: FREE }); await rest();
  assert.deepEqual([out.length, seen()], [2, [false, 1]]);
  out[1]({ status: 200, body: FREE }); await p; await rest();
  assert.deepEqual(seen(), [true, 1], 'the new answer says so');
  // The first list is still out, and the page shows again an hour later.
  client.useMeet(OTHER); w.fire('storage', { key: KEYS.meet }); out.length = 0;
  const q = client.load(); await rest();
  state.now += 3_600_000; w.fireDoc('visibilitychange'); await rest();
  out[0]({ status: 200, body: FREE }); await rest();
  assert.deepEqual([out.length, seen()[0]], [2, false]);
  out[1]({ status: 200, body: ROUNDS }); await q; await rest();
  assert.deepEqual(seen(), [false, 0]);
});

// Why: the server does not answer just after the judge changed. The old judge's list must go, not stay under the new one.
each('a load that fails never leaves the last judge\'s rounds under another one', async (kind) => {
  const fail = () => ({ status: 503, body: {} });
  const swapped = await freeRig(kind);
  swapped.store.set(KEYS.device, { [MEET]: 'E'.repeat(40) }); // the storage event is not here yet
  swapped.a.rounds = fail; await swapped.client.load(); swapped.w.fire('storage', { key: KEYS.device }); await swapped.rest();
  assert.deepEqual([swapped.client.rounds(), swapped.seen()], [null, [false, 0]]);
  const dead = await freeRig(kind);
  dead.a.rounds = () => ({ status: 401, body: { error: 'device_invalid' } }); await dead.client.load(); await dead.rest();
  assert.deepEqual(dead.seen(), [false, 0]);
  dead.a.rounds = fail; await dead.client.checkAgain(); await dead.rest();
  assert.deepEqual([dead.client.rounds(), dead.seen()], [null, [false, 0]], 'now it is the account\'s');
});

// Why: a false "another judge" or "your link has ended" sends a judge to the organiser for nothing.
each('another meet, or an account that signs out, does not read as another judge or an ended link', async (kind) => {
  const moved = await freeRig(kind);
  moved.store.set(KEYS.device, { [MEET]: DEVICE, [OTHER]: 'E'.repeat(40) }); moved.store.set(KEYS.meet, { meetId: OTHER });
  moved.w.fire('storage', { key: KEYS.device }); moved.w.fire('storage', { key: KEYS.meet });
  assert.deepEqual([moved.client.rounds(), moved.client.message()], [null, '']);
  const asked = await freeRig(kind);
  asked.a.rounds = () => NEW_STATEMENT; await asked.client.load(); await asked.rest();
  asked.store.set(KEYS.meet, { meetId: OTHER }); asked.w.fire('storage', { key: KEYS.meet });
  assert.deepEqual([asked.client.statement(), asked.client.message()], [null, ''], 'one meet\'s statement never shows under another');
  let st = NEW_STATEMENT;
  const { client, store, w, rest } = await anaRig(kind, { '/my-rounds': () => st });
  await client.load(); await rest(); assert.ok(client.statement());
  store.set(KEYS.session, { mark: 'out' }); w.fire('storage', { key: KEYS.meets });
  assert.deepEqual([client.statement(), client.message()], [null, A.TEXT.signin]);
});

// Why: a check-in that ends after another judge's link was opened must not read as this judge's.
each('a check-in answered after another judge\'s link was opened does not say "checked in"', async (kind) => {
  let go = null;
  const r = await freeRig(kind, { '/check-in': () => new Promise((res) => { go = res; }) });
  const p = r.client.checkIn(); await r.rest();
  r.store.set(KEYS.device, { [MEET]: 'E'.repeat(40) }); r.w.fire('storage', { key: KEYS.device });
  go({ status: 204 }); await p; await r.rest();
  assert.deepEqual([r.client.note(), r.client.message()], ['', A.TEXT.listChanged]);
});

// Why: before the first day "Try again" sends the judge round in circles. They read when they can check in, and keep their meet.
each('a check-in that is too early: the text of the server shows, the meet stays, and nothing is sent again', async (kind) => {
  const early = { error: 'check_in_too_early', text: 'You can check in on Friday.' };
  for (const [body, want] of [[early, early.text], [{ error: early.error, message: early.text }, early.text], [{ error: early.error }, A.TEXT.checkInFailed], [{ error: 'other', text: 'Placeholder server text.' }, A.TEXT.checkInFailed]]) {
    const r = await freeRig(kind, { '/check-in': () => ({ status: 409, body }) }); await r.client.checkIn(); await r.rest();
    assert.deepEqual([r.client.message(), r.client.note(), r.client.checkedIn()], [want, '', false]);
    assert.ok(r.client.allMeets().includes(MEET)); assert.equal(r.client.meet(), MEET); assert.equal(r.client.isHidden(MEET), false);
    assert.equal(r.w.calls.filter((c) => c.path.endsWith('/check-in')).length, 1);
  }
});

// Why: a page left open overnight must not say "You are checked in." for the day before.
each('checked in counts for its own day only', async (kind) => {
  const r = await freeRig(kind, {}); await r.client.checkIn(); await r.rest();
  assert.deepEqual([r.client.checkedIn(), r.client.note()], [true, A.TEXT.checkedIn]);
  r.state.now += 24 * 60 * 60 * 1000; assert.deepEqual([r.client.checkedIn(), r.client.note()], [false, '']);
});

// Why: the list goes with the session as it is, so the check comes first; and a judge who reads the statement is not
// disturbed by a new load.
each('the page shows again: the session check comes before the list, and a statement stays', async (kind) => {
  const r = await freeRig(kind);
  const paths = () => r.w.calls.map((c) => c.path).filter((x) => x.endsWith('/my-rounds')).length;
  let n = paths(), free = null;
  r.h.hold = new Promise((res) => { free = res; });
  r.state.now += 120_000; r.w.fireDoc('visibilitychange'); await r.rest();
  assert.equal(paths(), n, 'no list before the check is done');
  free(); r.h.hold = null; await r.rest();
  assert.equal(paths(), n + 1);
  r.a.rounds = () => NEW_STATEMENT; await r.client.load(); await r.rest(); n = paths();
  r.state.now += 120_000; r.w.fireDoc('visibilitychange'); await r.rest();
  assert.equal(paths(), n);
});

// Why: a link ended, and the same judge got a new one in another page. The old "free to go" must not come back with it.
each('a "free to go" that went with an ended link does not come back with the judge\'s next link', async (kind) => {
  const r = await freeRig(kind, { '/check-in': () => ({ status: 401, body: { error: 'device_invalid' } }) });
  r.client.outbox.setMeetRow(MEET, 'row-a'); await r.client.load(); await r.rest();
  assert.deepEqual(r.seen(), [true, 1]);
  await r.client.checkIn(); await r.rest();
  r.store.set(KEYS.device, { [MEET]: 'E'.repeat(40) }); r.w.fire('storage', { key: KEYS.device }); await r.rest();
  assert.deepEqual(r.seen(), [false, 0]);
});

// Why: a page frozen by the browser gets no storage events. Back on screen, it must not offer one meet's statement under
// another, or Accept sends it there.
each('a page that comes back after the meet changed does not keep the old statement', async (kind) => {
  const r = await freeRig(kind);
  r.a.rounds = () => NEW_STATEMENT; await r.client.load(); await r.rest(); assert.ok(r.client.statement());
  r.store.set(KEYS.meet, { meetId: OTHER }); r.w.fire('pageshow', { persisted: true });
  assert.equal(r.client.statement(), null);
});

// Why: the first judge's Accept must not count for the judge whose link was opened meanwhile.
each('an Accept answered after another judge\'s link was opened is not stored for that judge', async (kind) => {
  const r = await freeRig(kind);
  r.a.rounds = () => NEW_STATEMENT; await r.client.load(); await r.rest();
  let go = null; r.a.accept = () => new Promise((res) => { go = res; });
  const p = r.client.accept(); await r.rest();
  r.store.set(KEYS.device, { [MEET]: 'E'.repeat(40) }); go({ status: 200 }); await p; await r.rest();
  assert.equal(r.store.get(KEYS.accepted, null)[MEET], STATEMENT.version);
});

// Why: a judge got a new link while a call with the old one was still out. The late "ended" answer took the new link away,
// and the judge needed a third one. Each kind of call: the old token's answer changes nothing, the same token's drops it.
const NEW_TOKEN = 'E'.repeat(40), DEAD = { status: 401, body: { error: 'device_invalid' } };
const TOKEN_CALLS = {
  list: { path: '/my-rounds', go: (r) => r.client.load() },
  statement: { path: '/accept', go: (r) => r.client.accept() },
  'check-in': { path: '/check-in', go: (r) => r.client.checkIn() },
  push: { path: '/push', go: (r) => { r.w.Notification.permission = 'granted'; r.a.rounds = () => ({ status: 200, body: { ...ROUNDS, kinds: ['debate', 'speech'] } }); return r.client.load(); } }, // the list says the meet is this app's: push is registered
  ballot: { path: '/ballots', go: (r) => r.client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2, codes: ['A12'], listSeq: null }, { codes: ['A12'] }) },
};
for (const [name, call] of Object.entries(TOKEN_CALLS)) each('a late "ended" answer drops only the token it was asked with: ' + name, async (kind) => {
  for (const same of [false, true]) {
    let hold = null, armed = false;
    const seen = [];
    const answer = (ok) => (c) => {
      const t = Object.entries(c.headers).find(([k]) => k.toLowerCase() === 'x-tabula-device');
      if (!armed) return ok();
      seen.push(t && t[1]);
      return t && t[1] === NEW_TOKEN ? ok() : new Promise((res) => { hold = () => res(DEAD); });
    };
    const oks = { '/accept': () => ({ status: 200 }), '/check-in': () => ({ status: 204 }), '/push': () => ({ status: 204 }), '/ballots': () => ({ status: 200, body: { state: 'submitted' } }) };
    const server = name === 'list' || name === 'statement' ? {} : { [call.path]: answer(oks[call.path]) };
    const r = await freeRig(kind, server);
    r.client.outbox.setMeetRow(MEET, 'row-a'); await r.client.load(); await r.rest();
    if (name === 'list') r.a.rounds = answer(() => ({ status: 200, body: ROUNDS }));
    if (name === 'statement') { r.a.accept = answer(oks['/accept']); r.a.rounds = () => NEW_STATEMENT; await r.client.load(); await r.rest(); }
    armed = true;
    const p = call.go(r); await r.rest();
    assert.deepEqual([seen, typeof hold], [[DEVICE], 'function'], name + ': the call is out');
    if (!same) r.store.set(KEYS.device, { [MEET]: NEW_TOKEN }); // the same judge row, in another page
    hold(); await p; await r.rest();
    for (const x of r.w.timers.filter((y) => !y.cleared && y.ms === 0)) { x.cleared = true; x.fn(); } await r.rest();
    assert.equal(r.client.token(MEET), same ? '' : NEW_TOKEN, name + (same ? ': its own token goes' : ': the new token stays'));
    const said = r.extra.toasts.includes(A.TEXT.linkEnded) || r.client.message() === A.TEXT.linkEnded;
    assert.equal(said, same, name + ': the message');
    if (same) continue;
    if (name === 'list') assert.deepEqual([seen, r.client.rounds().length], [[DEVICE, NEW_TOKEN], 2], 'the list comes with the new link');
    if (name === 'statement') assert.ok(r.client.statement(), 'the judge accepts again with the new link');
    if (name === 'check-in') assert.equal(r.client.message(), A.TEXT.checkInFailed);
    if (name === 'push') assert.deepEqual(seen, [DEVICE, NEW_TOKEN], 'registered with the new link');
    if (name === 'ballot') assert.deepEqual([seen, r.client.itemOf(MEET, 'panel-0001').status], [[DEVICE, NEW_TOKEN], 'sent']);
  }
});

// Why: "ended" for a call that went with no link must not ask for the list again and again.
each('an "ended" answer with no link on the device asks once and says so', async (kind) => {
  const r = await freeRig(kind);
  let n = 0;
  r.store.set(KEYS.device, {}); // the call goes with the account alone
  r.a.rounds = () => (++n > 5 ? { status: 200, body: ROUNDS } : DEAD);
  await r.client.load(); await r.rest();
  assert.deepEqual([n, r.client.message()], [1, A.TEXT.linkEnded]);
});

// ---------- two judges on one device: a ballot never goes with another judge's token ----------
const ROUND_1 = { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2, codes: ['A12'], listSeq: null };
const tokenOf = (c) => (Object.entries(c.headers).find(([k]) => k.toLowerCase() === 'x-tabula-device') || [])[1] || '';
// A device where judge A's ballot waits (no network), and a link page for the meet that gives judge B's token.
async function twoJudges(kind, stored) {
  const sent = [], net = { up: false };
  const server = { '/device': () => ({ status: 200, body: { device_token: NEW_TOKEN, row_mark: 'row-b' } }),
    '/ballots': (c) => { if (!net.up) return { status: 503 }; sent.push(tokenOf(c)); return { status: 200, body: { state: 'submitted' } }; } };
  const r = await freeRig(kind, server);
  if (stored) { r.store.set(KEYS.device, { [MEET]: { token: DEVICE, row: 'row-a' } }); } else r.client.outbox.setMeetRow(MEET, 'row-a');
  const by = r.client.ownerFor(MEET);
  assert.equal(by, 'device:' + MEET + ':rrow-a');
  r.client.submit(MEET, ROUND_1, { codes: ['A12'] }); await r.rest();
  const ballot = () => Object.values(r.client.outbox.items()).find((x) => x.owner === by);
  assert.equal(ballot().status, 'waiting');
  const linkB = async () => { r.client.startLink({ meetId: MEET, token: 'L'.repeat(40) }); await r.client.continueLink(); await r.rest(); };
  return { ...r, sent, net, ballot, linkB, by };
}

// Why: the token and the judge row were two writes. A page that read between them sent judge A's ballot as judge B.
// Every state the store has during judge B's link is opened by another page here, with the network up.
for (const stored of [true, false]) each('no store a page can read while the judge changes sends the waiting ballot with the new token' + (stored ? '' : ' (an old store)'), async (kind) => {
  const r = await twoJudges(kind, stored);
  const states = [], set = r.store.set;
  const copy = () => Object.fromEntries(Object.values(KEYS).map((k) => [k, r.store.get(k, null)]).filter(([, v]) => v != null));
  r.store.set = (k, v) => { const out = set(k, v); states.push(structuredClone(copy())); return out; };
  await r.linkB(); r.store.set = set;
  const held = (s) => { const v = s[KEYS.device][MEET]; return typeof v === 'string' ? v : v.token; };
  assert.ok(states.some((s) => held(s) === NEW_TOKEN));
  for (const state of states) {
    const sent = [], page = rig(kind, { server: { '/ballots': (c) => { sent.push(tokenOf(c)); return { status: 200, body: { state: 'submitted' } }; } } });
    for (const [k, v] of Object.entries(state)) page.store.set(k, v);
    page.client.outbox.online(); await page.client.outbox.flush({ now: true }); await turns(48);
    assert.ok(!sent.includes(NEW_TOKEN), 'judge A\'s ballot went with judge B\'s token');
  }
});

// Why: a normal change of judge. A's ballot waits and B reads that one waits; B's own goes; A's goes when A is back.
each('a change of judge: the ballot waits, the page says so, and it goes with its own judge\'s next link', async (kind) => {
  for (const stored of [true, false]) {
    const r = await twoJudges(kind, stored);
    assert.equal(r.client.strayBallot(), false, 'their own ballot is no other judge\'s');
    await r.linkB(); r.net.up = true;
    r.client.outbox.online(); await r.client.outbox.flush({ now: true }); await r.rest();
    assert.deepEqual([r.sent, r.ballot().status, r.client.strayBallot()], [[], 'waiting', true]);
    assert.equal(r.client.itemOf(MEET, 'panel-0001'), null, 'B sees nothing of it');
    r.client.submit(MEET, ROUND_1, { codes: ['A12'] }); await r.rest();
    assert.deepEqual(r.sent, [NEW_TOKEN], 'only B\'s own');
    r.store.set(KEYS.device, { [MEET]: { token: 'F'.repeat(40), row: 'row-a' } }); // A opens a new link in another page
    r.w.fire('storage', { key: KEYS.device });
    await r.client.outbox.flush({ now: true }); await r.rest();
    assert.deepEqual([r.sent, r.ballot().status, r.client.strayBallot()], [[NEW_TOKEN, 'F'.repeat(40)], 'sent', false]);
  }
});

// Why: the signed-in judge's own ballot goes with the session, never with the link another judge opened, so the page may
// not say that it is not sent. Once another account is signed in, it does wait, and the page says so.
each('an account\'s ballot goes with its session alone while another judge\'s link is open, and waits for its account', async (kind) => {
  const sent = [], net = { up: false };
  const r = await freeRig(kind, { '/ballots': (c) => { if (!net.up) return { status: 503 }; sent.push(tokenOf(c)); return { status: 200, body: { state: 'submitted' } }; } });
  r.store.set(KEYS.device, {}); r.client.submit(MEET, ROUND_1, { codes: ['A12'] }); await r.rest();
  r.store.set(KEYS.device, { [MEET]: { token: NEW_TOKEN, row: 'row-b' } }); net.up = true;
  assert.equal(r.client.strayBallot(), false);
  await as(r.state, r.client, P('Ben')); await r.rest(); await r.client.outbox.flush({ now: true }); await r.rest();
  assert.deepEqual([sent, r.client.strayBallot()], [[], true], 'another account: it waits');
  await as(r.state, r.client, P('Ana')); await r.rest(); await r.client.outbox.flush({ now: true }); await r.rest();
  assert.deepEqual([sent, r.client.strayBallot()], [[''], false], 'with the session, with no token');
});

// Why: the judge can change after the outbox chose the ballot and before the send. The last check is at the send itself.
each('a judge who changes between the choice of a ballot and its send does not send it', async (kind) => {
  const r = await twoJudges(kind, true); r.net.up = true;
  const set = r.store.set; let swapped = false;
  r.store.set = (k, v) => { const out = set(k, v); if (!swapped && k === KEYS.outbox && Object.values(v).some((x) => x.status === 'sending')) { swapped = true; set(KEYS.device, { [MEET]: { token: NEW_TOKEN, row: 'row-b' } }); } return out; };
  await r.client.outbox.flush({ now: true }); await r.rest(); r.store.set = set;
  assert.deepEqual([swapped, r.sent, r.ballot().status], [true, [], 'waiting']);
});

// Why: a revoked token in the new stored value must go, once, and take no other meet's with it.
each('"ended" for a stored token with its judge row: only that token goes, and the list is asked for once', async (kind) => {
  const r = await freeRig(kind);
  const other = { token: NEW_TOKEN, row: 'row-b' };
  r.store.set(KEYS.device, { [MEET]: { token: DEVICE, row: 'row-a' }, [OTHER]: other });
  let n = 0; r.a.rounds = () => (++n > 5 ? { status: 200, body: ROUNDS } : DEAD);
  await r.client.load(); await r.rest();
  assert.deepEqual([n, r.store.get(KEYS.device, null), r.client.message()], [1, { [OTHER]: other }, A.TEXT.linkEnded]);
});

// Why: a device from before this change holds the token alone. It must keep its rounds, its judge and its ballots, and a
// new value with no row must not take the old record's row.
each('an old stored token reads its judge from the meet record; a new value never does', async (kind) => {
  const r = await freeRig(kind);
  r.client.outbox.setMeetRow(MEET, 'row-a');
  assert.deepEqual([r.client.token(MEET), r.client.ownerFor(MEET)], [DEVICE, 'device:' + MEET + ':rrow-a']);
  r.store.set(KEYS.device, { [MEET]: { token: DEVICE, row: null } });
  assert.equal(r.client.ownerFor(MEET), DEV());
  for (const bad of [{ token: 5, row: 'row-a' }, [], 7, null]) { r.store.set(KEYS.device, { [MEET]: bad }); assert.equal(r.client.token(MEET), ''); }
  r.store.set(KEYS.device, 'damaged'); assert.equal(r.client.token(MEET), '');
});

// ---------- a new link after the old one ended ----------
// Why: a ballot waited, the old link had ended, and the judge opened the new one. The ballot was received, but "Your link
// for this meet has ended" stayed on the screen, so the judge asked for one more link.
each('the "link has ended" message goes when a new link works, here or in another page, and does not come over its screen', async (kind) => {
  for (const how of ['before the link', 'on the link page', 'another page', 'another meet']) {
    const gone = [], net = { ended: false };
    const r = await freeRig(kind, { '/device': () => ({ status: 200, body: { device_token: NEW_TOKEN, row_mark: 'row-mark-0001' } }),
      '/ballots': (c) => (!net.ended ? { status: 503 } : tokenOf(c) === NEW_TOKEN ? { status: 200, body: { state: 'submitted' } } : DEAD) }, { dismissToast: (k) => gone.push(k) });
    r.store.set(KEYS.device, { [MEET]: { token: DEVICE, row: 'row-mark-0001' } });
    r.client.submit(MEET, ROUND_1, { codes: ['A12'] }); await r.rest(); net.ended = true;
    const said = () => r.extra.toasts.filter((x) => x === A.TEXT.linkEnded).length;
    const open = () => r.client.startLink({ meetId: MEET, token: 'L'.repeat(40) });
    if (how === 'on the link page') open();
    await r.client.outbox.flush({ now: true }); await r.rest();
    assert.deepEqual([said(), gone, r.client.token(MEET)], [how === 'on the link page' ? 0 : 1, [], ''], how);
    if (how === 'another page' || how === 'another meet') { r.store.set(KEYS.device, { [how === 'another page' ? MEET : OTHER]: { token: NEW_TOKEN, row: 'row-a' } }); r.w.fire('storage', { key: KEYS.device }); } else { if (how !== 'on the link page') open(); await r.client.continueLink(); await r.rest(); assert.equal(r.client.itemOf(MEET, 'panel-0001').status, 'sent'); }
    assert.deepEqual(gone, how === 'on the link page' || how === 'another meet' ? [] : ['assigned-ended'], how);
  }
});

// Why: another page had cleared this page's list (it saw the old link end). After Check in the judge read "Could not check
// in" over an empty list, and also after a check-in that worked.
each('after Check in the list comes back when another page had cleared it, with the check-in\'s own words', async (kind) => {
  for (const late of [true, false]) {
    const r = await freeRig(kind, { '/check-in': (c) => { if (tokenOf(c) !== DEVICE) return { status: 204 }; r.store.set(KEYS.device, { [MEET]: { token: NEW_TOKEN, row: 'row-a' } }); return DEAD; } });
    r.store.set(KEYS.device, { [MEET]: { token: late ? DEVICE : NEW_TOKEN, row: 'row-a' } }); await r.client.load(); await r.rest();
    r.w.fire('storage', { key: KEYS.hidden }); assert.equal(r.client.rounds(), null);
    await r.client.checkIn(); await r.rest();
    assert.deepEqual([r.client.rounds() && r.client.rounds().length, r.client.message(), r.client.note()], [2, late ? A.TEXT.checkInFailed : '', late ? '' : A.TEXT.checkedIn]);
  }
});

// Why: a notice tapped just after Continue dropped the link, and its one call was never made.
each('a tapped notice after Continue was pressed does not take the link away', async (kind) => {
  let n = 0;
  const r = await freeRig(kind, { '/device': () => { n++; return { status: 200, body: { device_token: NEW_TOKEN } }; } });
  r.w.location.hash = A.meetHash(MEET); r.client.startLink({ meetId: MEET, token: 'L'.repeat(40) });
  const p = r.client.continueLink();
  r.w.swListeners.message({ data: { type: 'tabula-assigned-open', meetId: MEET } });
  await p; await r.rest();
  assert.deepEqual([n, r.client.token(MEET)], [1, NEW_TOKEN]);
});

// Why: the check-in was taken, but the list that came with it failed, and "Could not load your rounds" covered the answer.
each('a check-in keeps its answer when the list does not come', async (kind) => {
  const r = await freeRig(kind);
  r.w.fire('storage', { key: KEYS.hidden }); r.a.rounds = () => ({ status: 500 });
  await r.client.checkIn(); await r.rest();
  assert.deepEqual([r.client.rounds(), r.client.message(), r.client.note()], [null, '', A.TEXT.checkedIn]);
});

// Why: the judge checked in to one meet and tapped a notice for another while the list was on its way. The other meet then
// said "You are checked in", with no check-in sent for it. And a meet that is not shown any more lost the line that says so.
each('the answer of a check-in shows only for its own meet, and never over a gated answer', async (kind) => {
  for (const how of ['another meet', 'gated']) {
    let hold = null, r = null;
    r = await freeRig(kind);
    r.store.set(KEYS.device, { [MEET]: { token: DEVICE, row: 'row-a' }, [OTHER]: { token: NEW_TOKEN, row: 'row-b' } });
    r.store.set(KEYS.accepted, { [MEET]: STATEMENT.version, [OTHER]: STATEMENT.version });
    r.w.fire('storage', { key: KEYS.hidden });
    r.a.rounds = async () => { if (!hold) { hold = true; if (how === 'gated') return { status: 403, body: { error: 'not_available' } }; r.client.useMeet(OTHER); r.client.load(); } return { status: 200, body: r.FREE }; };
    await r.client.checkIn(); await r.rest();
    if (how === 'gated') assert.deepEqual([r.client.rounds(), r.client.message()], [null, A.TEXT.notAvailable]);
    else assert.deepEqual([r.client.meet(), r.client.rounds().length, r.client.note()], [OTHER, 2, '']);
  }
});

// Why: the judge opened a second link while Continue on the first was out. The first answer took the second link's page away.
each('a link opened while Continue on another is out stays on screen, and works', async (kind) => {
  for (const first of [200, 401]) {
    let free; const gate = new Promise((x) => { free = x; }); let n = 0;
    const r = await freeRig(kind, { '/device': async () => { if (!n++) { await gate; return first === 200 ? { status: 200, body: { device_token: NEW_TOKEN } } : { status: 401, body: { error: 'link_invalid' } }; } return { status: 200, body: { device_token: DEVICE } }; } });
    r.client.startLink({ meetId: MEET, token: 'L'.repeat(40) });
    const p = r.client.continueLink(); await r.rest(); assert.equal(n, 1);
    r.client.startLink({ meetId: OTHER, token: 'K'.repeat(40) });
    free(); await p; await r.rest();
    assert.deepEqual([r.client.link() && r.client.link().meetId, r.client.linkMsg()], [OTHER, ''], String(first));
    if (first === 200) assert.equal(r.client.token(MEET), NEW_TOKEN, 'the first link worked once: its token is kept');
    await r.client.continueLink(); await r.rest();
    assert.deepEqual([n, r.client.token(OTHER), r.client.link()], [2, DEVICE, null]);
  }
});

// ---------- a new statement while a ballot goes ----------
// Why: the organiser changed the statement while the judge had a round open. The server kept nothing and asked for the
// statement; the app said "The organiser did not take this ballot", and the ballot never went. It waits, and goes one
// time after Accept: here, in another page, after a reload, and when the judge was offline at the send.
each('a ballot that needs a new statement waits, and goes once after Accept', async (kind) => {
  for (const how of ['here', 'offline first', 'reload', 'fixed meanwhile', 'accepted elsewhere']) {
    const net = { version: STATEMENT.version, online: true, sent: [], stored: [] }, due = [];
    const NEXT = { version: 'test-2', text: 'New.' }, ask = { status: 403, body: { error: 'statement_required', statement: NEXT } };
    const server = { '/ballots': (c) => { if (!net.online) throw new Error('offline'); net.sent.push(c); if (net.version !== 'test-2') return ask; net.stored.push(c.body); return { status: 200, body: { state: 'submitted', ballot_id: 'b-1' } }; } };
    let r = await freeRig(kind, server, { statementDue: (id) => due.push(id) });
    const wire = () => { r.a.rounds = () => (net.version === 'test-2' ? { status: 200, body: { ...r.FREE, statement: NEXT } } : ask); r.a.accept = (c) => { net.version = c.body.version; return { status: 200 }; }; };
    wire();
    if (how === 'offline first') net.online = false;
    r.client.submit(MEET, ROUND_1, { codes: ['A12'] }); await r.rest();
    if (how === 'offline first') { assert.equal(r.client.itemOf(MEET, 'panel-0001').status, 'waiting'); net.online = true; await r.client.outbox.flush({ now: true }); await r.rest(); }
    const it = () => r.client.itemOf(MEET, 'panel-0001');
    assert.deepEqual([it().status, A.itemLine(it()), A.queued(it()), net.sent.length, due], ['held', A.TEXT.statementDue, true, 1, [MEET]], how);
    assert.equal(r.client.statement().version, 'test-2', how + ': the judge gets the statement');
    if (how === 'fixed meanwhile') { r.client.submit(MEET, ROUND_1, { codes: ['A12'], fix: true }); await r.rest(); assert.deepEqual([it().status, it().rev], ['held', 2]); }
    if (how === 'reload') { const kept = r.store.get(KEYS.outbox); r = await freeRig(kind, server); wire(); r.store.set(KEYS.outbox, kept); await r.client.load(); await r.rest(); assert.equal(it().status, 'held'); }
    if (how === 'accepted elsewhere') { net.version = 'test-2'; r.store.set(KEYS.accepted, { [MEET]: 'test-2' }); await r.client.load(); } else await r.client.accept();
    await r.rest();
    assert.deepEqual([it().status, net.stored.length, r.client.statement()], ['sent', 1, null], how);
    assert.equal(new Set(net.sent.map((c) => c.body.ballot_id || c.body.id)).size, 1, how + ': the same ballot');
    if (how === 'fixed meanwhile') assert.equal(net.stored[0].payload.fix, true);
  }
});

// Why: Accept can end just before a ballot's "statement required" answer comes. Nothing would send that ballot again. And a
// server that keeps asking must not get the ballot again and again.
each('a late "statement required" after Accept: the ballot goes one more time, never in a loop', async (kind) => {
  for (const stubborn of [false, true]) {
    let n = 0, free; const gate = new Promise((x) => { free = x; }), ask = { status: 403, body: { error: 'statement_required', statement: { version: 'test-2', text: 'New.' } } };
    const r = await freeRig(kind, { '/ballots': async () => { n++; if (n === 1) await gate; return n === 1 || stubborn ? ask : { status: 200, body: { state: 'submitted' } }; } });
    r.client.submit(MEET, ROUND_1, { codes: ['A12'] }); await r.rest();
    r.store.set(KEYS.accepted, { [MEET]: 'test-2' });
    free(); await r.rest(); await r.rest();
    assert.deepEqual([n, r.client.itemOf(MEET, 'panel-0001').status, Boolean(r.client.statement())], stubborn ? [2, 'held', true] : [2, 'sent', false]);
  }
});

// Why: a ballot of another judge or meet must not bring its statement over this judge's list.
each('the statement of another meet\'s ballot does not cover the list on screen', async (kind) => {
  const r = await freeRig(kind, { '/ballots': () => ({ status: 403, body: { error: 'statement_required', statement: { version: 'test-2', text: 'New.' } } }) });
  r.store.set(KEYS.device, { [MEET]: { token: DEVICE, row: null }, [OTHER]: { token: NEW_TOKEN, row: null } });
  r.client.submit(OTHER, ROUND_1, { codes: ['A12'] }); await r.rest();
  assert.deepEqual([r.client.itemOf(OTHER, 'panel-0001').status, r.client.statement()], ['held', null]);
});

// Why: a judge's ballots of two meets waited, or My rounds was open on the other meet, or the list did not load. Then no
// message said that a ballot still waited, or it covered Accept.
each('the message for a statement: there while a ballot waits for one and My rounds is closed', async (kind) => {
  let up = [], shown = false; const ok = new Set();
  const ask = { status: 403, body: { error: 'statement_required', statement: { version: 'test-2', text: 'New.' } } }, sent = { status: 200, body: { state: 'submitted' } };
  const r = await freeRig(kind, { ['/' + MEET + '/ballots']: () => (ok.has(MEET) ? sent : ask), ['/' + OTHER + '/ballots']: () => (ok.has(OTHER) ? sent : ask) },
    { statementDue: (id) => up.push(id), dismissToast: (k) => { if (k === 'assigned-statement') up = []; }, listShown: () => shown });
  const list = async (on) => { shown = on; r.client.dropLink(); await r.rest(); }; // the app opens or closes My rounds
  r.store.set(KEYS.device, { [MEET]: { token: DEVICE, row: null }, [OTHER]: { token: NEW_TOKEN, row: null } });
  await list(true); r.client.submit(OTHER, ROUND_1, { codes: ['A12'] }); await r.rest();
  assert.deepEqual([up, r.client.statement()], [[], null], 'My rounds is open on another meet: nothing covers it');
  await list(false); assert.deepEqual(up, [OTHER], 'and the message comes when it closes');
  // CHANGED: the newest one shows (was: the first one stayed, so a closed message kept back the next meet's).
  r.client.submit(MEET, ROUND_1, { codes: ['A12'] }); await r.rest(); assert.deepEqual(up, [MEET], 'one message at a time, the newest');
  r.a.rounds = () => ({ status: 503 }); await list(true); await r.client.load(); assert.deepEqual(up, []);
  await list(false); assert.equal(up.length, 1, 'the list did not load: the message is back');
  r.a.rounds = () => (ok.has(MEET) ? { status: 200, body: { ...r.FREE, statement: ask.body.statement } } : ask); r.a.accept = () => { ok.add(MEET); return { status: 200 }; };
  await list(true); await r.client.load(); await r.client.accept(); await r.rest();
  assert.deepEqual([r.client.itemOf(MEET, 'panel-0001').status, r.client.itemOf(OTHER, 'panel-0001').status, up], ['sent', 'held', []]);
  await list(false); assert.deepEqual(up, [OTHER], 'the next meet');
  up = []; r.client.submit(OTHER, ROUND_1, { codes: ['A12'] }); assert.deepEqual(up, [OTHER], 'closed by the judge, then Submit again');
  // Accepted in another page, whose client sent it: the message goes here too.
  const all = r.store.get(KEYS.outbox); for (const x of Object.values(all)) if (x.meetId === OTHER) { x.status = 'sent'; x.receipt = { at: 1, rev: x.rev, state: 'submitted', ballotId: 'b-2' }; }
  r.store.set(KEYS.outbox, all); r.w.fire('storage', { key: KEYS.outbox }); await r.rest();
  assert.deepEqual(up, []);
});

// Why: a new link's page waits for Continue. A statement of a ballot, or its message, must not take that page's place; nor
// may another judge's ballot put a statement over this judge's list.
each('a statement never covers a new link\'s page, and another judge\'s ballot shows none', async (kind) => {
  const r = await freeRig(kind, { '/ballots': () => ({ status: 403, body: { error: 'statement_required', statement: { version: 'test-2', text: 'New.' } } }) });
  r.client.submit(MEET, ROUND_1, { codes: ['A12'] }); r.client.startLink({ meetId: MEET, token: 'L'.repeat(40) }); await r.rest();
  assert.deepEqual([r.client.itemOf(MEET, 'panel-0001').status, r.client.statement(), Boolean(r.client.link())], ['held', null, true]);
  const said = [];
  const two = await freeRig(kind, { '/ballots': () => ({ status: 403, body: { error: 'statement_required', statement: { version: 'test-2', text: 'New.' } } }) }, { statementDue: (id) => said.push(id) });
  two.store.set(KEYS.device, {}); two.client.submit(MEET, ROUND_1, { codes: ['A12'] }); two.store.set(KEYS.device, { [MEET]: { token: NEW_TOKEN, row: null } }); await two.rest();
  assert.deepEqual([Object.values(two.client.outbox.items())[0].status, two.client.statement(), said], ['held', null, []]);
});

// Why: on a shared device, another judge's link for the same meet was open. The first judge's own ballot, held for the
// statement, never went again at a start, and nothing said that it waits.
each('an account\'s ballot held for a statement goes at a start, also while another judge\'s link is here', async (kind) => {
  let yes = false, n = 0;
  const r = await freeRig(kind, { '/ballots': () => { n++; return yes ? { status: 200, body: { state: 'submitted' } } : { status: 403, body: { error: 'statement_required', statement: { version: 'test-2', text: 'New.' } } }; } });
  r.store.set(KEYS.device, {}); r.client.submit(MEET, ROUND_1, { codes: ['A12'] }); await r.rest();
  const mine = () => Object.values(r.client.outbox.items())[0];
  assert.deepEqual([mine().status, mine().owner.startsWith('device:'), n], ['held', false, 1]);
  r.store.set(KEYS.device, { [MEET]: { token: NEW_TOKEN, row: null } }); await r.client.load(); await r.rest();
  assert.equal(r.client.strayBallot(), true, 'the list says that a ballot waits');
  yes = true; await r.client.start(); await r.rest();
  assert.deepEqual([mine().status, n, r.client.strayBallot()], ['sent', 2, false]);
});

// Why: the judge accepted, and then the list did not load (a bad connection). The ballot must go all the same. And a page
// that may no longer write must not show the message: another page has the judge's work now.
each('after Accept the ballot goes, also when the list then fails; a stale page shows no message', async (kind) => {
  let ok = false, live = true; const said = [];
  const r = await freeRig(kind, { '/ballots': () => (ok ? { status: 200, body: { state: 'submitted' } } : { status: 403, body: { error: 'statement_required', statement: { version: 'test-2', text: 'New.' } } }) },
    { statementDue: (id) => said.push(id), dismissToast: () => { said.length = 0; }, live: () => live });
  r.client.submit(MEET, ROUND_1, { codes: ['A12'] }); await r.rest();
  assert.deepEqual(said, [MEET]);
  live = false; r.client.statementLine(); assert.deepEqual(said, []); live = true;
  r.a.accept = () => { ok = true; return { status: 200 }; }; r.a.rounds = () => ({ status: 503 });
  await r.client.accept(); await r.rest();
  assert.equal(r.client.itemOf(MEET, 'panel-0001').status, 'sent');
});

// Why: the organiser changed only the room (the version goes up), and the judge's ballot came back refused with "Open it
// again". The judge must be asked nothing: the list says it is the same round, and the ballot goes again by itself.
each('panel_changed when only the room changed: the ballot goes again under the new version by itself; with other codes it does not', async (kind) => {
  for (const [codes, more, want] of [[['A12'], 1, [2, 'sent']], [['C33'], 0, [1, 'refused']]]) {
    let version = 1;
    const { client, store, w, state } = rig(kind, { server: {
      '/ballots': (c) => (JSON.parse(typeof c.body === 'string' ? c.body : JSON.stringify(c.body)).panel_version !== version ? { status: 409, body: { error: 'panel_changed' } } : { status: 200, body: { state: 'submitted' } }),
      '/my-rounds': () => ({ status: 200, body: { ...ROUNDS, rounds: ROUNDS.rounds.map((r) => ({ ...r, panel_version: version, ...(version === 2 ? { room: 'Library', sides: undefined, speakers: codes.map((code, i) => ({ code, order: i + 1 })) } : {}) })) } }) } });
    store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET }); store.set(KEYS.accepted, { [MEET]: STATEMENT.version }); state.accepted = true;
    await client.load(); version = 2;
    client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2, codes: ['A12'], listSeq: client.listSeq() }, { codes: ['A12'], reason: 'Kept words.' });
    for (let i = 0; i < 6; i++) await settle();
    const sent = w.calls.filter((c) => c.path.endsWith('/ballots'));
    assert.deepEqual([sent.length, client.itemOf(MEET, 'panel-0001').status], want);
    if (more) assert.deepEqual([sent[1].body.client_ballot_id === sent[0].body.client_ballot_id, sent[1].body.rev, sent[1].body.panel_version, sent[1].body.payload.reason], [true, 2, 2, 'Kept words.']);
  }
});

// Why: a server that refuses the very version its list names must not get the same ballot again and again.
each('panel_changed at the version of the newest list: nothing goes again by itself', async (kind) => {
  const { client, store, w, state } = rig(kind, { server: { '/ballots': () => ({ status: 409, body: { error: 'panel_changed' } }) } });
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET }); store.set(KEYS.accepted, { [MEET]: STATEMENT.version }); state.accepted = true;
  await client.load();
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2, codes: ['A12'], listSeq: client.listSeq() }, { codes: ['A12'] });
  for (let i = 0; i < 6; i++) await settle();
  await client.load(); for (let i = 0; i < 4; i++) await settle();
  assert.equal(w.calls.filter((c) => c.path.endsWith('/ballots')).length, 1);
});

// Why: the organiser changed a round and undid it. The ballot stayed refused, and the judge was told to open the round again.
each('panel_changed, and then the change is undone: the ballot goes again once by itself', async (kind) => {
  let version = 2, codes = ['C33'], ok = false;
  const { client, store, w, state } = rig(kind, { server: {
    '/ballots': () => (ok ? { status: 200, body: { state: 'submitted' } } : { status: 409, body: { error: 'panel_changed' } }),
    '/my-rounds': () => ({ status: 200, body: { ...ROUNDS, rounds: ROUNDS.rounds.map((r) => ({ ...r, panel_version: version, sides: undefined, speakers: codes.map((code, i) => ({ code, order: i + 1 })) })) } }) } });
  store.set(KEYS.device, { [MEET]: DEVICE }); store.set(KEYS.meet, { meetId: MEET }); store.set(KEYS.accepted, { [MEET]: STATEMENT.version }); state.accepted = true;
  const sent = () => w.calls.filter((c) => c.path.endsWith('/ballots')).length, wait = async () => { for (let i = 0; i < 6; i++) await settle(); };
  await client.load();
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2, codes: ['A12'], listSeq: null }, { codes: ['A12'] }); await wait();
  assert.deepEqual([sent(), client.itemOf(MEET, 'panel-0001').status], [1, 'refused'], 'another entry: the judge must look');
  version = 1; codes = ['A12']; await client.load(); await wait(); await client.load(); await wait();
  assert.equal(sent(), 2, 'still refused: once, not at each list');
  version = 2; codes = ['C33']; await client.load(); await wait(); ok = true; version = 1; codes = ['A12']; await client.load(); await wait();
  assert.deepEqual([sent(), client.itemOf(MEET, 'panel-0001').status], [3, 'sent']);
});

// Why: the note "this link is the account's own" lets a page open the account's copy of a round under the link. It must count
// only while that same account is signed in, and only for the link the server spoke of, or another judge could see that copy.
each('movedFrom: only from the server\'s own word, only while that account is signed in; every other link ends it', async (kind) => {
  let body;
  const { client, state } = rig(kind, { server: { '/device': () => ({ status: 200, body }) } });
  const link = async (b) => { body = b; client.startLink({ meetId: MEET, token: 'L'.repeat(40) }); await client.continueLink(); await settle(); return client.movedFrom(MEET); };
  as(state, client, P('A'));
  assert.match(String(await link({ device_token: 'A'.repeat(40), row_mark: 'row-of-one-0001', same_account: true, account_mark: P('A').account_mark })), /^in:/);
  as(state, client, P('B')); assert.equal(client.movedFrom(MEET), null, 'another account');
  as(state, client, null); assert.equal(client.movedFrom(MEET), null, 'signed out');
  as(state, client, P('A')); assert.match(String(client.movedFrom(MEET)), /^in:/, 'that account again');
  as(state, client, P('B')); assert.equal(await link({ device_token: 'B'.repeat(40), row_mark: 'row-of-one-0001', same_account: true, account_mark: P('B').account_mark }), null, 'the same judge row given to another account');
  as(state, client, P('A')); assert.equal(client.movedFrom(MEET), null, 'the first note does not come back');
});

// Why: a judge pressed Submit under a link that had just ended, sent the round again signed in, and then got a new link: the
// old ballot went out by itself after the newer one. The server takes one ballot id for a round (409 ballot_exists for
// another one), so the newest words must go, alone, and under the id the server has.
each('a new link of the same judge: of two ballots for one round the newest words go, and the older one never goes after them', async (kind) => {
  // What the server does with a press. ok; dead: 401, the link ended; lost: no answer, nothing stored; kept: stored, but the answer was lost.
  const run = async ({ first, second, retry = null, theirs = false }) => { // retry: what the first ballot's second try got; theirs: a ballot of somebody else is in
    let how = first, stored = theirs ? { id: 'x', rev: 1, w: 'theirs' } : null; const sent = [];
    const ballots = (c) => {
      const b = c.body; sent.push(b.payload.w);
      if (how === 'dead') return { status: 401, body: { error: 'device_invalid' } };
      if (how === 'due') return { status: 403, body: { error: 'statement_required', statement: STATEMENT } };
      if (how === 'lost') return { status: 503 };
      if (stored && stored.id !== b.client_ballot_id) return { status: 409, body: { error: 'ballot_exists', ballot_id: 'b-1' } };
      if (!stored || b.rev > stored.rev) stored = { id: b.client_ballot_id, rev: b.rev, w: b.payload.w };
      return how === 'kept' ? { status: 503 } : { status: 200, body: { state: 'submitted', ballot_id: 'b-1' } };
    };
    let link = { device_token: 'A'.repeat(40), row_mark: 'row-of-one-0001' };
    const { client, store, state } = rig(kind, { server: { '/ballots': ballots, '/device': () => ({ status: 200, body: link }) } });
    const open = async () => { client.startLink({ meetId: MEET, token: 'L'.repeat(40) }); await client.continueLink(); await settle(); await settle(); };
    const again = async () => { for (let i = 0; i < 4; i++) { state.now += 60 * 60 * 1000; await client.outbox.flush({ now: true }); await settle(); } };
    const submit = async (w) => { state.now += 1000; client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { w }); await settle(); await settle(); };
    await open(); await submit('old');
    if (retry) { how = retry; await again(); }
    store.set(KEYS.device, {}); store.set(KEYS.meet, { meetId: MEET }); // the link ended
    as(state, client, P('A')); await settle(); how = second; await submit('new');
    how = 'ok'; state.now += 1000; const before = sent.length;
    link = { device_token: 'B'.repeat(40), row_mark: 'row-of-one-0001', same_account: true, account_mark: P('A').account_mark };
    await open(); if (client.statement()) { await client.accept(); await settle(); } await again();
    const it = client.itemOf(MEET, 'panel-0001'), n = Object.values(client.outbox.items()).length, out = { stored: stored && stored.w, after: sent.slice(before), status: it.status, error: it.error, n };
    if (it.status === 'sent') { await submit('fix'); await again(); assert.deepEqual([stored.w, client.itemOf(MEET, 'panel-0001').status], ['fix', 'sent'], 'a fix still arrives'); }
    return out;
  };
  const good = { stored: 'new', status: 'sent', error: '', n: 1 };
  assert.deepEqual(await run({ first: 'dead', second: 'ok' }), { ...good, after: [] }, 'the newer one arrived: nothing more goes');
  assert.deepEqual(await run({ first: 'dead', second: 'lost' }), { ...good, after: ['new'] }, 'both wait: only the newest goes');
  assert.deepEqual(await run({ first: 'ok', second: 'lost' }), { ...good, after: ['new'] }, 'the older one arrived: the newer words replace it');
  assert.deepEqual(await run({ first: 'dead', second: 'kept' }), { ...good, after: ['new'] }, 'the newer one arrived, its answer did not');
  assert.deepEqual(await run({ first: 'ok', second: 'ok' }), { ...good, after: ['new'] }, 'the newer one was refused because of the older one');
  for (const retry of [null, 'dead', 'due']) for (const second of ['ok', 'lost', 'dead']) for (const first of ['kept', 'lost']) { // the older one is in, or not, and the device cannot know
    const r = await run({ first, second, retry });
    assert.deepEqual([r.stored, r.status, r.n, r.after.includes('old')], ['new', 'sent', 1, false], [first, retry, second].join());
  }
  // Somebody else's ballot is in: it stays, the judge is told, and nothing goes round and round.
  for (const second of ['ok', 'lost']) { const r = await run({ first: 'dead', second, theirs: true }); assert.deepEqual([r.stored, r.status, r.error, r.n, r.after.length <= 2, r.after.includes('old')], ['theirs', 'final', 'ballot_exists', 1, true, false]); }
});

// Why: the organiser can discard a ballot that was sent. The server refuses its id for ever, so the judge was stuck, or was
// told "received" for a ballot that does not count. The app learns it from the list, from 409 ballot_discarded, or from a
// 200 that says discarded; then the judge sends a new ballot, and nothing goes by itself.
each('a discarded ballot: the round is to do again, nothing goes by itself, and the next submit is a new ballot', async (kind) => {
  const setup = async () => {
    const s = { version: 1, code: 'A1', state: 'open', names: ['Ben Cole', 'Ana Diaz'], named: [], dead: new Set(), stored: null, how: '', log: [] };
    const mine = kind === 'debate' ? () => ({ sides: { aff: { code: s.code, speakers: s.names }, neg: { code: 'B2' } } }) : () => ({ speakers: [{ code: s.code, order: 1 }, { code: 'B2', order: 2 }] });
    const list = () => ({ status: 200, body: { ...ROUNDS, rounds: [{ ...ROUND('panel-0001'), panel_version: s.version, state: s.state, ...mine(), ...(s.named.length ? { discarded_ballots: s.named } : {}) }] } });
    const ballots = ({ body: b }) => {
      if (s.how === 'off') return { status: 503 };
      if (s.how === 'final') return { status: 409, body: { error: 'ballot_final' } };
      const id = b.client_ballot_id; let r;
      if (s.dead.has(id)) r = b.rev > s.dead.rev ? { status: 409, body: { error: 'ballot_discarded', ballot_id: 'b-1', state: 'discarded', rev: s.dead.rev } } : { status: 200, body: { ballot_id: 'b-1', state: 'discarded', rev: s.dead.rev } };
      else if (b.panel_version !== s.version) r = { status: 409, body: { error: 'panel_changed' } };
      else if (s.stored && s.stored.id !== id) r = { status: 409, body: { error: 'ballot_exists' } };
      else { s.stored = { id, rev: b.rev, w: b.payload.w }; r = { status: 200, body: { state: 'submitted', ballot_id: 'b-1' } }; }
      s.log.push(b.payload.w); return s.how === 'lost' ? { status: 503 } : r;
    };
    const { client, state } = rig(kind, { server: { '/my-rounds': list, '/ballots': ballots } });
    client.startLink({ meetId: MEET, token: TOKEN }); await client.continueLink(); await settle(6); await client.accept(); await settle(6);
    s.client = client; s.item = () => client.itemOf(MEET, 'panel-0001'); s.round = () => client.listed('panel-0001');
    s.load = async () => { await client.load(); await settle(6); };
    s.press = async (w) => { const r = s.round(), c = A.roundCodes(r); client.submit(MEET, { panelId: 'panel-0001', panelVersion: r.panelVersion, schemaVersion: 2, kind: r.kind, codes: c, listSeq: client.listSeq(), names: A.roundNames(r) }, { w, codes: c }); await settle(6); };
    s.again = async () => { for (let i = 0; i < 3; i++) { state.now += 60 * 60 * 1000; await client.outbox.flush({ now: true }); await settle(6); } };
    s.discard = (name = true) => { const id = Object.keys(client.outbox.items())[0]; s.dead.add(id); s.dead.rev = s.stored ? s.stored.rev : 1; s.stored = null; s.version++; s.how = ''; if (name) s.named = [id]; return id; };
    s.toDo = () => { const it = s.item(), r = s.round(); assert.deepEqual([it.status, it.receipt, A.itemLine(it), A.queued(it), A.sentForGood(it), A.ballotDone(it, { payload: it.payload })], ['discarded', null, A.TEXT.roundChanged, false, false, false]);
      assert.equal(A.nextRound([r], s.item, state.now).next, r, 'on top of My rounds'); };
    s.finish = async (old) => { const n = s.log.length; await s.again(); await s.load(); await s.again(); assert.equal(s.log.length, n, 'nothing goes by itself'); s.toDo();
      await s.press('new'); assert.deepEqual([s.stored && s.stored.w, s.item().status, s.item().rev], ['new', 'sent', 1]); assert.notEqual(s.item().id, old);
      await s.load(); await s.again(); assert.deepEqual([s.item().status, s.log.length], ['sent', n + 1], 'the list still names the old one: it does nothing');
      await s.press('fix'); assert.deepEqual([s.stored.w, s.item().status, Object.keys(s.client.outbox.items()).length], ['fix', 'sent', 1]); };
    return s;
  };
  for (const code of ['A1', 'Z9']) for (const state of ['open', 'confirmed']) { // a: the list names it; the same entries, or others
    const s = await setup(); await s.press('old'); s.state = state; await s.load(); s.state = 'open'; const old = s.discard(); s.code = code; await s.load(); await s.finish(old);
  }
  { const s = await setup(); await s.press('old'); const old = s.discard(false); await s.press('newer'); await s.finish(old); } // b: a fix gets 409
  { const s = await setup(); s.how = 'lost'; await s.press('old'); assert.equal(s.item().status, 'waiting'); const old = s.discard(false); await s.again(); await s.finish(old); } // c: the plain retry gets 200
  { const s = await setup(); await s.press('old'); s.how = 'off'; await s.press('offline fix'); const old = s.discard(); await s.load(); await s.finish(old); } // a fix still waited here
  { const s = await setup(); s.how = 'off'; await s.press('offline'); s.version++; s.named = ['an-id-of-another-device']; s.how = ''; await s.load(); await s.again(); // an id this device does not have
    assert.deepEqual([s.stored.w, s.item().status], ['offline', 'sent']); }
  { const s = await setup(); await s.press('old'); s.state = 'locked'; await s.load(); assert.equal(s.client.outbox.isGone(MEET, 'panel-0001'), true); // locked first: its copy went
    // CHANGED: because a locked round can come back as open; the judge could not open it then. Old line:
    // s.state = 'open'; await s.load(); assert.equal(s.client.outbox.isGone(MEET, 'panel-0001'), true, 'only a discard brings it back');
    s.state = 'open'; await s.load(); assert.equal(s.client.outbox.isGone(MEET, 'panel-0001'), false, 'open again: it may be kept here');
    s.state = 'locked'; await s.load();
    s.named = [s.stored.id]; s.stored = null; s.version++; await s.load(); assert.equal(s.client.outbox.isGone(MEET, 'panel-0001'), false);
    await s.press('new'); assert.equal(s.stored.w, 'new'); s.state = 'locked'; await s.load(); await s.load(); assert.equal(s.client.outbox.isGone(MEET, 'panel-0001'), true, 'locked again: it goes again'); }
  { const s = await setup(); await s.press('old'); const { id, rev } = s.item(); s.state = 'locked'; await s.load(); assert.equal(s.item(), null); // locked, then open again: a change is the next rev of the same ballot
    s.state = 'open'; await s.load(); const n = s.log.length; await s.again(); assert.equal(s.log.length, n, 'nothing goes by itself');
    await s.press('changed'); assert.deepEqual([s.stored.w, s.stored.id, s.item().id, s.item().rev, s.item().status], ['changed', id, id, rev + 1, 'sent']);
    await s.press('fix'); assert.deepEqual([s.stored.w, s.item().rev], ['fix', rev + 2]); s.state = 'locked'; await s.load(); assert.deepEqual([s.item(), s.client.outbox.isGone(MEET, 'panel-0001')], [null, true]);
    // Open again, and that ballot was discarded meanwhile: with the list's word, or without it, the next one is a new ballot.
    s.state = 'open'; s.dead.add(id); s.dead.rev = rev + 2; s.stored = null; await s.load(); await s.press('after'); assert.equal(s.item().status, 'discarded'); await s.press('after'); assert.deepEqual([s.stored.w, s.item().rev, s.item().id === id], ['after', 1, false]); }
  { const s = await setup(); await s.press('old'); s.state = 'locked'; await s.load(); s.state = 'confirmed'; await s.load(); assert.equal(s.client.outbox.isGone(MEET, 'panel-0001'), true, 'confirmed is not open');
    // Open again, and the change comes too late: the server has the first ballot, so this one reads as a fix that did not go.
    s.state = 'open'; await s.load(); s.how = 'final'; await s.press('late');
    const it = s.item(); assert.deepEqual([it.status, it.error, it.receipt && it.receipt.rev, it.rev, s.stored.w], ['final', 'ballot_final', 1, 2, 'old']); }
  // A waiting ballot goes by itself under a new version, but not when a name of a two-person side changed: a number would go to another student.
  if (kind === 'debate') for (const [names, goes] of [[['Ben Cole', 'Ana Diaz'], true], [['BEN  Cole', 'Ana Díaz'], true], [['Ben Cole', 'Eli Gray'], false], [['Ana Diaz', 'Ben Cole'], false], [['Ana Diaz', ''], false], [['Ana Diaz'], false], [['Benjamin Cole', 'Ana Diaz'], false], [['', ''], false]]) {
    const s = await setup(); s.how = 'off'; await s.press('waits'); s.version++; s.names = names; s.how = ''; await s.again(); await s.load(); await s.again();
    assert.deepEqual([s.stored && s.stored.w, s.item().status], goes ? ['waits', 'sent'] : [null, 'refused'], names.join()); await s.press('checked'); assert.deepEqual([s.stored.w, s.item().status], ['checked', 'sent']); }
  // Words for "no name yet" are no other name: the ballot goes by itself.
  if (kind === 'debate') { const s = await setup(); s.names = ['TBA', 'Speaker 2']; s.version++; await s.load(); s.how = 'off'; await s.press('waits'); s.version++; s.names = ['', 'A1']; s.how = ''; await s.again(); await s.load(); await s.again(); assert.deepEqual([s.stored && s.stored.w, s.item().status], ['waits', 'sent']); }
  // Two students on a side and only one is named: the numbers of the ballot say so. One student on a side: it goes, as before.
  if (kind === 'debate') for (const [points, goes] of [[{ a: 29, b: 28, c: 27, d: 26 }, false], [{ a: 29, c: 27 }, true]]) {
    const s = await setup(); s.names = ['Ben Cole', '']; s.version++; await s.load(); s.how = 'off'; const r = s.round(), c = A.roundCodes(r);
    s.client.submit(MEET, { panelId: 'panel-0001', panelVersion: r.panelVersion, schemaVersion: 2, kind: r.kind, codes: c, listSeq: s.client.listSeq(), names: A.roundNames(r) }, { w: 'one', codes: c, points }); await settle(6);
    s.version++; s.names = ['Dana Cole', '']; s.how = ''; await s.again(); await s.load(); await s.again(); assert.deepEqual([s.stored && s.stored.w, s.item().status], goes ? ['one', 'sent'] : [null, 'refused']); }
  for (const bad of [null, 'x', [5, null, {}, ''], {}]) { const s = await setup(); await s.press('old'); s.named = Array.isArray(bad) ? bad : []; await s.load(); assert.equal(s.item().status, 'sent', String(bad)); }
});

// Why: a ballot that waited because the meet had no working link stayed after a new link opened, under the words "It sends when you
// are online", until a reload or a press.
each('a new link sends the ballot that waited for one, by itself', async (kind) => {
  let how = 'ok'; const refused = { status: 401, body: { error: 'unauthorized' } };
  const { client } = rig(kind, { server: { '/my-rounds': () => (how === 'ok' ? { status: 200, body: ROUNDS } : refused), '/ballots': () => (how === 'ok' ? { status: 200, body: { state: 'submitted', ballot_id: 'b-1' } } : { status: 503 }) } });
  const open = async () => { client.startLink({ meetId: MEET, token: TOKEN }); await client.continueLink(); await settle(8); };
  await open(); await client.accept(); await settle(6); how = 'dead'; await client.load(); await settle(6); // the link ends, then the judge sends
  client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { w: 1 }); await settle(8); assert.equal(client.itemOf(MEET, 'panel-0001').status, 'waiting');
  how = 'ok'; await open(); assert.equal(client.itemOf(MEET, 'panel-0001').status, 'sent');
});

// Why: a list can say "discarded" while a fix is on its way; its late answer must not bring the old ballot back.
each('a discarded ballot: an answer that comes after the list said so changes nothing', async (kind) => {
  let open, named; const wait = new Promise((r) => { open = r; });
  const { client } = rig(kind, { server: { '/ballots': () => wait, '/my-rounds': () => ({ status: 200, body: { ...ROUNDS, rounds: [{ ...ROUND('panel-0001'), ...(named ? { discarded_ballots: [named] } : {}) }] } }) } });
  client.startLink({ meetId: MEET, token: TOKEN }); await client.continueLink(); await settle(6); await client.accept(); await settle(6);
  named = client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { w: 1 }).id; await settle(); await client.load(); await settle();
  open({ status: 200, body: { state: 'submitted' } }); await settle(6);
  assert.deepEqual([client.itemOf(MEET, 'panel-0001').status, client.itemOf(MEET, 'panel-0001').receipt], ['discarded', null]);
});

// Why: a ballot can stand for an older one whose answer got lost (its id is noted). When the organiser discarded that older
// one, newer words pressed offline before still went by themselves. The judge must look once more, and then nothing is lost.
each('a discarded ballot that another one stands for: the newer words wait for the judge, then go', async (kind) => {
  for (const listFirst of [true, false]) for (const kept of [false, true]) { // kept: the server also has the newer one, and its answer got lost
    let version = 1, named = null, how = 'lost', stored = null; const log = [];
    const list = () => ({ status: 200, body: { ...ROUNDS, rounds: [{ ...ROUND('panel-0001'), panel_version: version, ...(named ? { discarded_ballots: [named] } : {}) }] } });
    const ballots = ({ body: b }) => {
      if (how === 'off') return { status: 503 };
      let r = { status: 200, body: { state: 'submitted' } };
      if (b.client_ballot_id === named) r = { status: 409, body: { error: 'ballot_discarded' } }; else if (b.panel_version !== version) r = { status: 409, body: { error: 'panel_changed' } };
      else if (stored && stored.id !== b.client_ballot_id) r = { status: 409, body: { error: 'ballot_exists' } }; else stored = { id: b.client_ballot_id, w: b.payload.w };
      log.push(b.payload.w); return how === 'lost' ? { status: 503 } : r;
    };
    const { client, store, state } = rig(kind, { server: { '/my-rounds': list, '/ballots': ballots, '/device': () => ({ status: 200, body: { device_token: DEVICE, same_account: true, account_mark: P('A').account_mark } }) } });
    const press = async (w) => { const r = client.listed('panel-0001'); client.submit(MEET, { panelId: 'panel-0001', panelVersion: r ? r.panelVersion : 1, schemaVersion: 2, codes: [], listSeq: client.listSeq() }, { w }); await settle(6); };
    const again = async () => { for (let i = 0; i < 3; i++) { state.now += 60 * 60 * 1000; await client.outbox.flush({ now: true }); await settle(6); } };
    // Two ballots become one at the link: the link has a newer one already (its own earlier press), the account the older one.
    const link = async () => { client.startLink({ meetId: MEET, token: TOKEN }); await client.continueLink(); await settle(6); if (client.statement()) { await client.accept(); await settle(6); } };
    as(state, client, P('A')); await settle(); store.set(KEYS.meet, { meetId: MEET }); await press('old'); assert.equal(stored.w, 'old'); const old = stored.id;
    how = 'off'; const all = client.outbox.items(), first = Object.values(all)[0];
    store.set(KEYS.outbox, { ...all, 'newer-id-0001': { ...first, id: 'newer-id-0001', owner: DEV(), payload: { w: 'offline' }, madeAt: first.madeAt + 5, tries: 0 } });
    await link(); assert.deepEqual([client.itemOf(MEET, 'panel-0001').id, client.itemOf(MEET, 'panel-0001').alt.map((x) => x.id)], ['newer-id-0001', [old]]);
    named = old; stored = kept ? { id: 'newer-id-0001', w: 'offline' } : null; version = 2; const n = log.length;
    if (listFirst) { await client.load(); await settle(6); how = 'ok'; } else { how = 'ok'; await client.load(); await settle(6); }
    await again(); await client.load(); await again();
    assert.deepEqual([log.length, client.itemOf(MEET, 'panel-0001').status], [n, 'discarded'], 'nothing goes by itself');
    await press('new'); await again(); await client.load(); await again();
    assert.deepEqual([stored.w, client.itemOf(MEET, 'panel-0001').status], ['new', 'sent']);
  }
});

// Why: a refusal that comes after the session changed put the ballot back to waiting, also one the list had said is discarded.
test('a discarded ballot stays discarded when its refusal comes after a session change', async () => {
  let answer, mark = 'a'; const store = memStore(), wait = new Promise((r) => { answer = r; });
  const box = A.createOutbox({ store, key: 'o', meetsKey: 'm', kind: 'debate', now: () => 1000, fetch: () => wait, deviceToken: () => '', online: () => true, random: () => 0.5, setTimer: () => 0, clearTimer: () => {}, newId: () => 'ballot-id-0001', mark: () => mark });
  box.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, codes: [] }, { w: 1 }, 'in:a'); await settle();
  assert.equal(box.discard(MEET, [{ panelId: 'panel-0001', discarded: ['ballot-id-0001'] }], 1), 1);
  mark = 'b'; answer({ status: 409, json: async () => ({ error: 'ballot_discarded' }) }); await settle();
  assert.equal(box.items()['ballot-id-0001'].status, 'discarded');
});

// Why: a judge sent from the phone, then on a laptop read "A ballot for this round is already in. Ask the organizer." The
// organiser discarded the phone's ballot, and the laptop stayed blocked for good.
each('a discarded ballot of another device: the one that was refused because of it can be sent here', async (kind) => {
  let version = 1, named = [], stored = { id: 'phone-id-0001', w: 'phone' }; const log = [];
  const list = () => ({ status: 200, body: { ...ROUNDS, rounds: [{ ...ROUND('panel-0001'), panel_version: version, ...(named.length ? { discarded_ballots: named } : {}) }] } });
  const ballots = ({ body: b }) => { log.push(b.payload.w); if (stored && stored.id !== b.client_ballot_id) return { status: 409, body: { error: 'ballot_exists' } }; stored = { id: b.client_ballot_id, w: b.payload.w }; return { status: 200, body: { state: 'submitted' } }; };
  const { client, state } = rig(kind, { server: { '/my-rounds': list, '/ballots': ballots } });
  client.startLink({ meetId: MEET, token: TOKEN }); await client.continueLink(); await settle(6); await client.accept(); await settle(6);
  const press = async (w) => { const r = client.listed('panel-0001'); client.submit(MEET, { panelId: 'panel-0001', panelVersion: r.panelVersion, schemaVersion: 2, codes: [], listSeq: client.listSeq() }, { w }); await settle(6); };
  const load = async () => { for (let i = 0; i < 2; i++) { await client.load(); state.now += 60 * 60 * 1000; await client.outbox.flush({ now: true }); await settle(6); } };
  const is = () => { const x = client.itemOf(MEET, 'panel-0001'); return [x.status, x.error, log.length]; };
  await press('laptop'); assert.deepEqual(is(), ['final', 'ballot_exists', 1]);
  version = 2; await load(); assert.deepEqual(is(), ['final', 'ballot_exists', 1], 'another change of the round: still blocked');
  named = ['phone-id-0001']; stored = null; await load(); assert.deepEqual(is(), ['discarded', '', 1], 'a discard gives no new version; nothing goes by itself');
  stored = { id: 'phone-id-0002', w: 'phone again' }; named = []; // the phone was faster: the list names none while a ballot is in
  await press('laptop'); assert.deepEqual(is(), ['final', 'ballot_exists', 2]); await load(); assert.deepEqual(is(), ['final', 'ballot_exists', 2], 'no loop'); assert.equal(stored.w, 'phone again');
  named = ['phone-id-0001', 'phone-id-0002']; stored = null; await load(); await press('laptop');
  assert.deepEqual([stored.w, ...is()], ['laptop', 'sent', '', 3]); await load(); assert.deepEqual(is(), ['sent', '', 3]);
});

// Why: the list keeps naming a discarded ballot after the round is locked. A second device then asked for a new ballot in a
// closed round. The copy of a ballot with a receipt goes at the lock; one the server refused was not taken, so its words stay.
each('a discarded ballot in a round that is locked now: no new ballot is asked for, and only a copy with a receipt goes', async (kind) => {
  for (const how of ['ballot_exists', 'sent']) {
    let version = 1, state = 'open', named = null;
    const list = () => ({ status: 200, body: { ...ROUNDS, rounds: [{ ...ROUND('panel-0001'), panel_version: version, state, ...(named ? { discarded_ballots: [named] } : {}) }] } });
    const { client } = rig(kind, { server: { '/my-rounds': list, '/ballots': () => (how === 'sent' ? { status: 200, body: { state: 'submitted' } } : { status: 409, body: { error: 'ballot_exists' } }) } });
    client.startLink({ meetId: MEET, token: TOKEN }); await client.continueLink(); await settle(6); await client.accept(); await settle(6);
    client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { w: 1 }); await settle(6);
    named = how === 'sent' ? client.itemOf(MEET, 'panel-0001').id : 'phone-id-0001'; version = 2; state = 'locked'; await client.load(); await settle(6);
    // assert.deepEqual([client.itemOf(MEET, 'panel-0001'), client.outbox.isGone(MEET, 'panel-0001')], [null, true], how); // CHANGED: a refused ballot with no receipt keeps its round until the last day
    assert.deepEqual([client.itemOf(MEET, 'panel-0001'), client.outbox.isGone(MEET, 'panel-0001')], [null, how === 'sent'], how);
  }
});

// Why: the organiser discarded a ballot, then kept another one of this judge (a paper copy). The app went on asking for a new
// ballot that nobody needs. The list then has the field without that id; with no field at all the server says nothing.
each('a discarded ballot, and another one of the judge is in: no new one is asked for, until the list names it again', async (kind) => {
  const OTHER = 'id-of-the-other-debate'; // one round can hold two debates: their ids come in one list
  const setup = async (stored = null) => {
    const s = { version: 1, named: undefined, dead: new Set(), stored, log: [] };
    const list = () => { const now = { v: s.version, d: s.named }; return (s.wait || Promise.resolve()).then(() => ({ status: 200, body: { ...ROUNDS, rounds: [{ ...ROUND('panel-0001'), panel_version: now.v, ...(now.d === undefined ? {} : { discarded_ballots: now.d }) }] } })); };
    const ballots = ({ body: b }) => { const id = b.client_ballot_id; s.log.push(b.payload.w); if (s.dead.has(id)) return { status: 409, body: { error: 'ballot_discarded' } }; if (s.stored && s.stored !== id) return { status: 409, body: { error: 'ballot_exists' } }; s.stored = id; return { status: 200, body: { state: 'submitted' } }; };
    const { client, state } = rig(kind, { server: { '/my-rounds': list, '/ballots': ballots } });
    client.startLink({ meetId: MEET, token: TOKEN }); await client.continueLink(); await settle(6); await client.accept(); await settle(6);
    s.press = async (w) => { const r = client.listed('panel-0001'); client.submit(MEET, { panelId: 'panel-0001', panelVersion: r.panelVersion, schemaVersion: 2, codes: A.roundCodes(r), listSeq: client.listSeq() }, { w }); await settle(6); };
    s.load = async (named) => { s.named = named; for (let i = 0; i < 2; i++) { await client.load(); state.now += 60 * 60 * 1000; await client.outbox.flush({ now: true }); await settle(6); } };
    s.asks = () => { const x = client.itemOf(MEET, 'panel-0001'), todo = Boolean(A.nextRound([client.listed('panel-0001')], () => x, state.now).next), line = A.itemLine(x); assert.equal(line, todo ? A.TEXT.roundChanged : A.TEXT.exists); return todo; };
    s.client = client; s.id = () => client.itemOf(MEET, 'panel-0001').id; return s;
  };
  // The version stays the same all the time: a discard does not raise it.
  for (const none of [[], [OTHER]]) for (const learned of ['list', 'refusal']) {
    const s = await setup(); await s.press('old'); const old = s.id(); s.dead.add(old); s.stored = null;
    if (learned === 'list') await s.load([old, ...none]); else await s.press('fix');
    assert.equal(s.asks(), true); await s.load(undefined); assert.equal(s.asks(), true, 'no field: nothing changes'); await s.load([5, null]); assert.equal(s.asks(), true, 'nor with a broken one');
    s.stored = 'paper'; const n = s.log.length;
    await s.load(none); assert.equal(s.asks(), false); await s.load(undefined); assert.equal(s.asks(), false); await s.load(none); assert.equal(s.asks(), false, 'also at the next load');
    await s.press('not needed'); assert.equal(s.asks(), false);
    s.stored = null; await s.load([old, ...none]); assert.equal(s.asks(), true, 'the other one is discarded too'); assert.equal(s.log.length, n, 'nothing went by itself');
    await s.press('new'); assert.equal(s.stored, s.id()); assert.notEqual(s.id(), old); await s.load(none); assert.equal(s.client.itemOf(MEET, 'panel-0001').status, 'sent', 'its own new ballot stays sent');
  }
  { // refused here because the phone's was in; the list only ever names the phone's
    const s = await setup('phone'); await s.press('laptop'); assert.equal(s.asks(), false); await s.load([]); assert.equal(s.asks(), false);
    s.stored = null; await s.load(['phone']); assert.equal(s.asks(), true, 'not taken for "another one is in" at the next load');
    s.stored = 'paper'; await s.load([]); assert.equal(s.asks(), false);
    s.stored = null; await s.load(['phone', 'paper']); assert.equal(s.asks(), true); await s.press('laptop 2'); assert.equal(s.stored, s.id());
  }
  { // a list asked for before the refusal is too old to say that another one is in
    const s = await setup(); await s.press('old'); let go; s.wait = new Promise((r) => { go = r; }); s.named = []; const late = s.client.load(); await settle();
    s.dead.add(s.id()); s.stored = null; await s.press('fix'); assert.equal(s.asks(), true); go(); await late; await settle(6); assert.equal(s.asks(), true);
  }
});

// Why: this device's ballot was refused because the phone's was in. The device guessed which discarded id that was; with two
// debates in one round the guess was wrong, and the judge stayed blocked for good.
test('a discarded ballot of another device, two debates in one round: a judge who is needed is never blocked', () => {
  const store = memStore(), box = A.createOutbox({ store, key: 'o', meetsKey: 'm', kind: 'debate', now: () => 1000, fetch: async () => ({ status: 503 }), deviceToken: () => '', online: () => false, random: () => 0.5, setTimer: () => 0, clearTimer: () => {}, newId: () => 'laptop-id' });
  const start = (over) => store.set('o', { 'laptop-id': { id: 'laptop-id', meetId: MEET, panelId: 'panel-0001', panelVersion: 1, rev: 1, payload: { w: 1 }, status: 'final', error: 'ballot_exists', tries: 0, nextAt: 0, receipt: null, owner: 'a', ...over } });
  let seq = 0; const list = (version, ids, over = {}) => { box.discard(MEET, [{ panelId: 'panel-0001', panelVersion: version, discarded: ids }], over.seq ?? ++seq, over.owner ?? 'a'); return box.items()['laptop-id'].status; };
  start(); assert.deepEqual([list(1, ['other-debate']), list(1, []), list(1, ['phone']), list(1, ['phone']), list(1, []), list(1, []), list(1, ['phone', 'paper'])], ['discarded', 'final', 'discarded', 'discarded', 'final', 'final', 'discarded']);
  start({ status: 'discarded', error: '' }); assert.deepEqual([list(2, ['phone']), list(3, []), list(4, ['phone'])], ['discarded', 'final', 'discarded'], 'kept by an earlier version of the app');
  start(); assert.deepEqual([list(2, ['x'], { owner: 'b' }), list(2, ['phone']), list(3, [], { owner: 'b' })], ['final', 'discarded', 'discarded'], 'the list of another judge says nothing about it');
  // Lists of two pages that come in the wrong order: the one asked for last counts.
  start(); seq = 10; list(2, ['phone']); assert.equal(list(3, [], { seq: 9 }), 'discarded'); assert.equal(list(3, []), 'final'); assert.equal(list(2, ['phone'], { seq: 10 }), 'final');
  start({ status: 'sent', error: '', receipt: { at: 1, rev: 1 } }); assert.equal(list(2, ['laptop-id']), 'discarded'); const at = seq; assert.equal(list(3, [], { seq: at - 1 }), 'discarded'); assert.equal(list(3, []), 'final'); assert.equal(list(2, ['laptop-id'], { seq: at }), 'final'); assert.equal(list(4, ['laptop-id']), 'discarded');
  store.set('m', {}); assert.ok(box.nextSeq(MEET) > at, 'the count never starts below a stored discard');
});

// Why: two lists came while a send was out (discarded, then another one is in). Its late answer put the ballot back to waiting,
// so it went by itself, or showed "Received" for a ballot that does not count.
test('a discarded ballot, another one is in, and only then the answer of a send comes: nothing goes, nothing is received', async () => {
  for (const alt of [undefined, [{ id: 'older-id', rev: 1 }]]) for (const answer of [{ status: 503 }, { status: 200, json: async () => ({ state: 'submitted' }) }, { status: 409, json: async () => ({ error: 'panel_changed' }) }, 'session']) {
    const store = memStore(); let go, sends = 0, mark = 'a'; const wait = new Promise((r) => { go = r; });
    const box = A.createOutbox({ store, key: 'o', meetsKey: 'm', kind: 'debate', now: () => 1000, fetch: () => { sends++; return wait; }, deviceToken: () => '', online: () => true, random: () => 0.5, setTimer: () => 0, clearTimer: () => {}, newId: () => 'ballot-id-0001', mark: () => mark });
    store.set('o', { 'ballot-id-0001': { id: 'ballot-id-0001', meetId: MEET, panelId: 'panel-0001', panelVersion: 1, rev: 2, payload: { w: 1 }, status: 'waiting', tries: 0, nextAt: 0, receipt: null, error: '', owner: 'a', alt } });
    box.flush({ now: true }); await settle(); assert.equal(sends, 1);
    for (const ids of [[alt ? 'older-id' : 'ballot-id-0001'], []]) box.discard(MEET, [{ panelId: 'panel-0001', panelVersion: 2, discarded: ids }], box.nextSeq(MEET), 'a');
    if (answer === 'session') mark = 'b';
    go(answer === 'session' ? { status: 409, json: async () => ({ error: 'ballot_discarded' }) } : answer); await settle(4); box.flush({ now: true }); await settle(4);
    const x = Object.values(box.items())[0]; assert.deepEqual([sends, x.status, x.error, x.receipt], [1, 'final', 'ballot_exists', null]);
  }
});

// Why: a ballot was open again after a discard, then another one was in. A new link then made one ballot of it and an older one
// of the same judge, and its words went under the older id with no press.
test('a discarded ballot, and a new link brings an older one of the same judge: nothing goes without a press', async () => {
  for (const ids of [['phone-id'], ['laptop-id']]) for (const older of [{ status: 'refused', error: 'signin' }, { status: 'waiting', error: '' }, { status: 'sent', error: '', receipt: { at: 1, rev: 1 } }]) for (const lists of [[ids], [ids, []], [ids, [], ids, []]]) {
    const store = memStore(), sent = []; let online = false;
    const box = A.createOutbox({ store, key: 'o', meetsKey: 'm', kind: 'debate', now: () => 1000, fetch: async (u, o) => { sent.push(JSON.parse(o.body).payload.w); return { status: 200, json: async () => ({ state: 'submitted' }) }; }, deviceToken: () => '', online: () => online, random: () => 0.5, setTimer: () => 0, clearTimer: () => {}, newId: () => 'new-id' });
    const item = (id, owner, madeAt, more) => ({ id, meetId: MEET, panelId: 'panel-0001', panelVersion: 1, rev: 1, payload: { w: id }, tries: 0, nextAt: 0, receipt: null, madeAt, owner, ...more });
    store.set('o', { 'laptop-id': item('laptop-id', 'in', 5, { status: 'final', error: 'ballot_exists' }), 'older-id': item('older-id', 'link', 1, older) });
    let v = 1; for (const d of lists) box.discard(MEET, [{ panelId: 'panel-0001', panelVersion: ++v, discarded: d }], box.nextSeq(MEET), 'in');
    online = true; box.reown('in', 'link', MEET); await settle(4); box.flush({ now: true }); await settle(4);
    assert.deepEqual(sent, [], JSON.stringify([ids, older.status, lists])); assert.equal(box.find(MEET, 'panel-0001', 'link').payload.w, 'laptop-id', 'the newest words stay');
  }
});

// Why: the judge pressed again while a send still hung, and the ballot in its way was discarded meanwhile. The late "already in"
// was taken for the newer press too, and a judge who was needed stayed blocked.
each('a late refusal of an older send does not count for a newer press: that one gets its own answer', async (kind) => {
  for (const gone of [true, false]) {
    let hold = null, stored = 'phone'; const log = [];
    const ballots = ({ body: b }) => { log.push(b.rev); const r = stored && stored !== b.client_ballot_id ? { status: 409, body: { error: 'ballot_exists' } } : { status: 200, body: { state: 'submitted' } }; if (r.status === 200) stored = b.client_ballot_id; return hold ? hold.then(() => r) : r; };
    const { client, state } = rig(kind, { server: { '/my-rounds': () => ({ status: 200, body: { ...ROUNDS, rounds: [ROUND('panel-0001')] } }), '/ballots': ballots } });
    client.startLink({ meetId: MEET, token: TOKEN }); await client.continueLink(); await settle(6); await client.accept(); await settle(6);
    const press = async (w) => { client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2, listSeq: client.listSeq() }, { w }); await settle(6); };
    let go; hold = new Promise((r) => { go = r; }); await press('first'); if (gone) stored = null; await press('second'); hold = null; go(); await settle(8);
    for (let i = 0; i < 3; i++) { state.now += 60 * 60 * 1000; await client.outbox.flush({ now: true }); await settle(6); }
    const x = client.itemOf(MEET, 'panel-0001'); assert.deepEqual([x.status, x.error, log], gone ? ['sent', '', [1, 2]] : ['final', 'ballot_exists', [1, 2]]);
  }
});

// Why: a round was locked while a new ballot was still asked for. The page went on with "Check it before you send" in a closed
// round. The organiser may have no ballot then, so the judge's words must stay on the device, as in a round never sent.
each('a discarded ballot, and the round is locked before a new one came: nothing is asked for, and the round stays on the device', async (kind) => {
  for (const between of [null, []]) for (const left of [[], undefined, 'same']) {
    let state = 'open', named; const { client, state: at } = rig(kind, { server: { '/ballots': () => ({ status: 200, body: { state: 'submitted' } }), '/my-rounds': () => ({ status: 200, body: { ...ROUNDS, rounds: [{ ...ROUND('panel-0001'), state, ...(named ? { discarded_ballots: named } : {}) }] } }) } });
    client.startLink({ meetId: MEET, token: TOKEN }); await client.continueLink(); await settle(6); await client.accept(); await settle(6);
    named = [client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2 }, { w: 1 }).id]; await settle(6); await client.load(); await settle(6); assert.equal(client.itemOf(MEET, 'panel-0001').status, 'discarded');
    if (between) { named = between; await client.load(); await settle(6); assert.equal(client.itemOf(MEET, 'panel-0001').status, 'final'); }
    if (left !== 'same') named = left; state = 'locked'; await client.load(); await settle(6); await client.load(); await settle(6);
    assert.deepEqual([client.itemOf(MEET, 'panel-0001'), client.outbox.isGone(MEET, 'panel-0001'), A.roundStatus(client.listed('panel-0001'), null, at.now)], [null, false, 'confirmed']);
  }
});

// Why: the page said "already in" for a round. Then the round got other teams or entries, and the judge, who is needed for
// them, stayed blocked for good.
each('"already in" is for the codes of that ballot: with other codes the round opens again, and stays open', async (kind) => {
  for (const how of ['own, then another one is in', 'own, then the round goes away at once', 'phone']) for (const field of [[], undefined]) {
    let version = 1, named, code = 'A1', stored = how === 'phone' ? 'phone' : null; const log = [];
    const mine = () => (kind === 'debate' ? { sides: { aff: { code }, neg: { code: 'B2' } } } : { speakers: [{ code, order: 1 }, { code: 'B2', order: 2 }] });
    const list = () => ({ status: 200, body: { ...ROUNDS, rounds: [{ ...ROUND('panel-0001'), panel_version: version, ...mine(), ...(named ? { discarded_ballots: named } : {}) }] } });
    const ballots = ({ body: b }) => { log.push(b.payload.w); if (stored && stored !== b.client_ballot_id) return { status: 409, body: { error: 'ballot_exists' } }; stored = b.client_ballot_id; return { status: 200, body: { state: 'submitted' } }; };
    const { client, state } = rig(kind, { server: { '/my-rounds': list, '/ballots': ballots } });
    client.startLink({ meetId: MEET, token: TOKEN }); await client.continueLink(); await settle(6); await client.accept(); await settle(6);
    const press = async (w) => { const r = client.listed('panel-0001'); client.submit(MEET, { panelId: 'panel-0001', panelVersion: r.panelVersion, schemaVersion: 2, kind: r.kind, codes: A.roundCodes(r), listSeq: client.listSeq() }, { w }); await settle(6); };
    const load = async () => { for (let i = 0; i < 3; i++) { await client.load(); state.now += 60 * 60 * 1000; await client.outbox.flush({ now: true }); await settle(6); } };
    const is = () => client.itemOf(MEET, 'panel-0001').status, todo = () => Boolean(A.nextRound([client.listed('panel-0001')], () => client.itemOf(MEET, 'panel-0001'), Date.parse('2027-02-01T10:00:00-06:00')).next);
    await press('old'); if (how !== 'phone') { named = [client.itemOf(MEET, 'panel-0001').id]; stored = null; await load(); if (how.includes('another')) stored = 'paper'; }
    named = []; await load(); assert.equal(is(), 'final');
    named = field; version = 2; await load(); assert.equal(is(), 'final', 'only the place or the time changed');
    stored = null; version = 3; code = 'Z9'; await load(); assert.deepEqual([is(), log.length, todo()], ['discarded', 1, true], how); await press('new');
    assert.deepEqual([is(), log.join()], ['sent', 'old,new']); await load(); assert.equal(is(), 'sent');
  }
});

// Why: a round can be paired again with the same teams or entries. It is then another panel, and the judge must be able to send
// for it, also when the page said "already in" for the earlier one.
each('the same codes under a new panel: the round opens, whatever the earlier panel said', async (kind) => {
  for (const how of ['sent', 'named', 'closed by an empty list', 'phone']) for (const after of ['named', 'empty', 'absent']) {
    let panel = 'panel-0001', named, stored = how === 'phone' ? 'phone' : null; const log = [];
    const list = () => ({ status: 200, body: { ...ROUNDS, rounds: [{ ...ROUND(panel), ...(named ? { discarded_ballots: named } : {}) }] } });
    const ballots = ({ body: b }) => { log.push([b.panel_id, b.payload.w, b.client_ballot_id]); if (stored && stored !== b.client_ballot_id) return { status: 409, body: { error: 'ballot_exists' } }; stored = b.client_ballot_id; return { status: 200, body: { state: 'submitted' } }; };
    const { client, state } = rig(kind, { server: { '/my-rounds': list, '/ballots': ballots } });
    client.startLink({ meetId: MEET, token: TOKEN }); await client.continueLink(); await settle(6); await client.accept(); await settle(6);
    const press = async (w) => { const r = client.listed(panel); client.submit(MEET, { panelId: panel, panelVersion: r.panelVersion, schemaVersion: 2, codes: A.roundCodes(r), listSeq: client.listSeq() }, { w }); await settle(6); };
    const load = async () => { for (let i = 0; i < 2; i++) { await client.load(); state.now += 60 * 60 * 1000; await client.outbox.flush({ now: true }); await settle(6); } };
    await press('old'); const old = how === 'phone' ? 'phone' : client.itemOf(MEET, panel).id;
    if (how !== 'sent') { if (how !== 'phone') { named = [old]; await load(); } if (how !== 'named') { named = []; await load(); } }
    stored = null; panel = 'panel-0009'; named = { named: [old], empty: [], absent: undefined }[after]; await load();
    const r = client.listed(panel), item = () => client.itemOf(MEET, panel); assert.deepEqual([item(), A.sentForGood(item()), A.itemLine(item()), log.length], [null, false, '', 1], how + ', ' + after);
    await press('new'); assert.equal(item().status, 'sent'); assert.deepEqual([log.length, log[1][0], log[1][1]], [2, 'panel-0009', 'new']); assert.notEqual(log[1][2], old); assert.equal(r.panelId, panel);
    await load(); assert.deepEqual([item().status, log.length], ['sent', 2]);
  }
});

// Why: a judge pressed Submit, the server refused, and at the next list of the locked round the round and its words were deleted.
// The organiser never got them. A ballot with a receipt still goes at the lock, also when a later fix was refused.
each('a ballot refused with no receipt: its round stays after the lock until the last day, which does not move', async (kind) => {
  const DAY = 24 * 60 * 60 * 1000;
  for (const error of ['ballot_final', 'ballot_exists', 'not_your_panel']) for (const how of ['pressed in the locked round', 'no answer, then locked', 'refused, then locked', 'taken, then a fix refused']) {
    let status = 'open', ends = null, reply = () => ({ status: 409, body: { error } }); const refuse = reply;
    const { client, state } = rig(kind, { server: { '/ballots': () => reply(), '/my-rounds': () => ({ status: 200, body: { ...ROUNDS, meet_ends: ends, rounds: [{ ...ROUND('panel-0001'), state: status }] } }) } });
    const end = state.now + DAY; ends = new Date(end).toISOString();
    client.startLink({ meetId: MEET, token: TOKEN }); await client.continueLink(); await settle(6); await client.accept(); await settle(6);
    const press = async (w) => { client.submit(MEET, { panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2, codes: A.roundCodes(client.listed('panel-0001')), listSeq: client.listSeq() }, { w }); await settle(6); };
    const load = async () => { await client.load(); await settle(6); }, gone = () => client.outbox.isGone(MEET, 'panel-0001');
    if (how === 'pressed in the locked round') { status = 'locked'; await load(); await press(1); }
    if (how === 'no answer, then locked') { reply = () => ({ status: 503 }); await press(1); status = 'locked'; await load(); assert.equal(client.itemOf(MEET, 'panel-0001').status, 'waiting', 'it can still be taken'); reply = refuse; state.now += 60 * 60 * 1000; await client.outbox.flush({ now: true }); await settle(6); }
    if (how === 'refused, then locked') await press(1);
    if (how === 'taken, then a fix refused') { reply = () => ({ status: 200, body: { state: 'submitted' } }); await press(1); reply = refuse; await press(2); }
    assert.ok(['final', 'moved'].includes(client.itemOf(MEET, 'panel-0001').status), how);
    status = 'locked'; await load(); await load();
    assert.deepEqual([client.itemOf(MEET, 'panel-0001'), gone()], [null, how === 'taken, then a fix refused'], error + ', ' + how);
    if (gone()) continue;
    state.now = end + 2 * DAY - 1; client.outbox.expire(); assert.equal(gone(), false);
    state.now = end + 2 * DAY; client.outbox.expire(); assert.equal(gone(), true, 'the last day, also for an app that was closed until then');
  }
});

// Why: until the server has assigned rounds, a page may show and call nothing of them but one light question an hour. A link
// must work at once all the same, and the page then does all it does at a start (the push setup too).
each('the server has no assigned rounds yet: one question an hour, no profile call, nothing kept; a link starts the page in full', async (kind) => {
  const OPEN = { ...KEYS, open: 'x.open' }; let answer = { status: 404, body: { error: 'not_found' } };
  const { client, store, state, w, extra } = rig(kind, { server: { '/api/v1/meets': () => answer }, more: { keys: OPEN } }); let told = 0; client.onChange(() => told++);
  const asks = () => w.calls.filter((c) => c.path === '/api/v1/meets').length, others = () => w.calls.filter((c) => c.path !== '/api/v1/meets').length;
  await client.start(); await settle(6); assert.deepEqual([client.shown(), asks(), others(), told], [false, 1, 0, 0]);
  await client.start(); await settle(6); assert.equal(asks(), 1);
  // The account answer of the app's own profile call changes nothing here.
  client.sessionSeen(P('Fictional Judge')); await settle(6); assert.deepEqual([asks(), others(), store.get(KEYS.session, null)], [1, 0, null]);
  state.now += 60 * 60 * 1000 - 1; await client.start(); assert.equal(asks(), 1);
  state.now += 1; await client.start(); await settle(6); assert.deepEqual([asks(), others(), client.shown()], [2, 0, false]);
  state.now -= 5 * 60 * 60 * 1000; await client.start(); await settle(6); assert.equal(asks(), 3, 'a clock set back does not stop the question');
  // No answer: nothing is noted, and the next start asks again. A look at the page asks at most once a minute.
  state.now += 24 * 60 * 60 * 1000; answer = { status: 503 }; await client.start(); await settle(6); assert.deepEqual([asks(), store.get('x.open', null), client.shown()], [4, null, false]);
  answer = { status: 404, body: { error: 'not_found' } }; await client.start(); await settle(6); assert.equal(asks(), 5);
  // A link: it is shown, and the page starts in full once it worked.
  client.startLink({ meetId: MEET, token: TOKEN }); assert.equal(client.shown(), true); assert.equal(others(), 0, 'nothing before Continue');
  await client.continueLink(); await settle(10); assert.deepEqual([client.shown(), Boolean(client.statement()), extra.linked], [true, true, [MEET]]);
  assert.ok(Number.isFinite(client.pushQ.state().fullAt), 'the start ran in full');
});

// Why: a dead link, or the address of a meet nobody here knows, must not ask the judge to try again where nothing can work.
each('the server has no assigned rounds yet: a dead link and an old address say so, and My rounds does not stay', async (kind) => {
  for (const [status, body] of [[404, { error: 'not_found' }], [405, null]]) {
    const { client, w } = rig(kind, { server: { '/api/v1/meets': () => ({ status: 404, body: { error: 'not_found' } }), '/device': () => ({ status, body }) }, more: { keys: { ...KEYS, open: 'x.open' } } });
    client.startLink({ meetId: MEET, token: TOKEN }); await client.continueLink(); await settle(6);
    assert.deepEqual([client.linkMsg(), client.link(), client.shown()], [A.TEXT.linkDead, null, false]); client.clearLinkMsg();
    const n = w.calls.filter((c) => c.path.endsWith('/profile')).length;
    assert.equal(await client.findMeet('meet-0009'), false); assert.equal(client.linkMsg(), A.TEXT.linkDead); assert.equal(w.calls.filter((c) => c.path.endsWith('/profile')).length, n);
  }
});

// Why: Speech Events lets one page write. A page that lost its place may not read the store either, and a read there throws
// an error into the console. Such a page loads again before the judge uses it.
each('a page that lost its writer reads nothing and asks nothing when it is looked at again', async (kind) => {
  for (const open of [undefined, { open: false, at: 1 }, { open: true, at: 1 }]) {
    let held = true; const { client, store, w } = rig(kind, { live: () => held, more: { keys: { ...KEYS, open: 'x.open' } } });
    if (open) store.set('x.open', open); await client.start(); await settle(6);
    const n = w.calls.length, get = store.get; held = false; store.get = () => { throw new Error('read without the writer'); };
    assert.equal(client.shown(), false); w.fire('online'); w.fire('pageshow', { persisted: true }); w.fireDoc('visibilitychange'); await settle(6);
    assert.equal(w.calls.length, n); store.get = get;
  }
});

const OPENS = { ...KEYS, open: 'x.open' }, CLOSED = { status: 404, body: { error: 'not_found' } };
// Why: a judge who touched an old link before the server opened has a session mark from then. The day the server opens, the
// page must still list the account's meets and register its alerts, or no notice ever comes.
each('the server opens: a signed-in judge gets their meets and alerts, whatever session mark is kept from before', async (kind) => {
  for (const before of ['out', 'in', undefined]) {
    const mine = P('Fictional'), profile = { state: 'in', profile: mine };
    const { client, store, state, w } = rig(kind, { profile, more: { keys: OPENS }, server: { '/api/v1/meets': () => ({ status: 200, body: { meets: [{ id: 'meet-0007' }], signed_in: true } }) } });
    store.set('x.open', { open: false, at: state.now - 2 * 60 * 60 * 1000 }); if (before) store.set(KEYS.session, { mark: before === 'out' ? A.sessionMarkOf(null) : A.sessionMarkOf(mine) });
    client.sessionSeen(mine); await client.start(); await settle(12); // Debate: the app's own profile call may come first
    assert.deepEqual(store.get(KEYS.listed, null), ['meet-0007'], String(before)); assert.equal('owed' in store.get('x.open', {}), false);
    assert.ok(w.calls.some((c) => c.path.endsWith('/push')) || client.pushQ.state().queue.some((x) => x.kind === 'free'), 'the alerts of the account: ' + before);
    const n = w.calls.filter((c) => c.path === '/api/v1/meets').length; client.sessionSeen(mine); await settle(6); assert.equal(w.calls.filter((c) => c.path === '/api/v1/meets').length, n, 'once');
  }
});

// Why: a judge who closes the page before the answer came must not wait an hour for My rounds.
each('a question cut off before its answer is asked again after 20 seconds', async (kind) => {
  const { client, store, state, w } = rig(kind, { more: { keys: OPENS } }), asks = () => w.calls.filter((c) => c.path === '/api/v1/meets').length;
  store.set('x.open', { open: false, at: state.now - 5000, asking: true }); await client.start(); await settle(6);
  assert.deepEqual([asks(), client.shown()], [0, false], 'another page may still get its answer'); const [t] = w.timers.filter((x) => x.ms === 15000); assert.ok(t);
  state.now += 15000; t.fn(); await settle(12); assert.equal(client.shown(), true); assert.equal(store.get('x.open', {}).open, true);
});

// Why: a judge who loads the page again while it asks must not wait 20 seconds for My rounds. An answer that is there stays.
each('a page that goes while it asks: the next page asks at once; an answer that came is kept', async (kind) => {
  let answer; const { client, store, state, w } = rig(kind, { more: { keys: OPENS }, server: { '/api/v1/meets': () => new Promise((done) => { answer = done; }) } });
  const go = client.start(); await settle(6); assert.equal(store.get('x.open', {}).asking, true); w.fire('pagehide');
  assert.deepEqual(store.get('x.open', null), { open: false });
  const next = rig(kind, { more: { keys: OPENS } }); next.store.set('x.open', store.get('x.open', null)); await next.client.start(); await settle(12);
  assert.equal(next.client.shown(), true); next.w.fire('pagehide'); assert.equal(next.store.get('x.open', {}).open, true);
  store.set('x.open', { open: true, at: state.now }); w.fire('pagehide'); assert.equal(store.get('x.open', {}).open, true, 'another page got its answer');
  answer({ status: 401, body: { error: 'signed_out' } }); await go; await settle(6);
});

// Why: "Clear this device" must not take My rounds away until the next start, also on a page that never asked itself.
each('the stored data goes: My rounds stays on a page that read the answer from the device', async (kind) => {
  const { client, store, state } = rig(kind, { more: { keys: OPENS } }); store.set('x.open', { open: true, at: state.now });
  await client.start(); await settle(6); assert.equal(client.shown(), true); store.del('x.open'); client.reset(); assert.equal(client.shown(), true);
});

// Why: two pages can ask one after the other. A late "not there" or no answer must not hide My rounds that the other page found.
each('a late answer never goes over the open one of another page', async (kind) => {
  for (const late of [CLOSED, { status: 503, body: null }]) {
    let answer; const { client, store, state } = rig(kind, { more: { keys: OPENS }, server: { '/api/v1/meets': () => new Promise((done) => { answer = done; }) } });
    const go = client.start(); await settle(6); store.set('x.open', { open: true, at: state.now }); answer(late); await settle(12);
    assert.equal(store.get('x.open', {}).open, true, String(late.status)); assert.equal(client.shown(), true); void go;
  }
});

// Why: a page that waited and was started by the other page's answer must not start a second time when its own wait ends.
each('the wait for another page ends quietly when that page got its answer', async (kind) => {
  const mine = P('Fictional'), { client, store, state, w } = rig(kind, { profile: { state: 'in', profile: mine }, more: { keys: OPENS }, server: { '/api/v1/meets': () => ({ status: 200, body: { meets: [{ id: 'meet-0007' }], signed_in: true } }) } });
  store.set('x.open', { open: false, at: state.now - 5000, asking: true }); await client.start(); await settle(6); const [t] = w.timers.filter((x) => x.ms === 15000);
  store.set('x.open', { open: true, at: state.now }); w.fire('storage', { key: 'x.open', newValue: '{}' }); await settle(12); assert.equal(client.shown(), true);
  const n = w.calls.length; state.now += 15000; t.fn(); await settle(12); assert.equal(w.calls.length, n);
});

// Why: a judge who puts a good link away for now must still find My rounds.
each('Not now on a link: My rounds stays when the server is open, and goes when it is not', async (kind) => {
  for (const [answer, want] of [[{ status: 401, body: { error: 'signed_out' } }, true], [CLOSED, false]]) {
    const { client, state, store, w } = rig(kind, { more: { keys: OPENS }, server: { '/api/v1/meets': () => answer } }); store.set('x.open', { open: false, at: state.now - 1000 });
    client.startLink({ meetId: MEET, token: TOKEN }); await client.start(); await settle(6); client.dropLink(); await settle(12); assert.equal(client.shown(), want);
    const n = w.calls.length; client.dropLink(); await settle(6); assert.equal(w.calls.length, n, 'no link: nothing to ask');
  }
});

// Why: a browser that does not save must not make a page ask at every look, nor hide My rounds.
each('a device that cannot save: the answer is held in memory', async (kind) => {
  for (const [answer, want] of [[{ status: 401, body: { error: 'signed_out' } }, true], [CLOSED, false]]) {
    const { client, state, w } = rig(kind, { more: { keys: OPENS, keep: () => {} }, server: { '/api/v1/meets': () => answer } });
    await client.start(); await settle(12); assert.equal(client.shown(), want); const n = w.calls.filter((c) => c.path === '/api/v1/meets').length;
    for (let i = 0; i < 3; i++) { state.now += 10000; w.fireDoc('visibilitychange'); await settle(6); }
    assert.deepEqual([client.shown(), w.calls.filter((c) => c.path === '/api/v1/meets').length], [want, n]);
  }
});

// Why: a server in trouble must not be asked at every look at the page.
each('no answer: a look asks again after a minute, a page back online at once', async (kind) => {
  const { client, state, w } = rig(kind, { more: { keys: OPENS }, server: { '/api/v1/meets': () => ({ status: 503 }) } }), look = async (ms) => { state.now += ms; w.fireDoc('visibilitychange'); await settle(6); return w.calls.length; };
  await client.start(); await settle(6); assert.deepEqual([await look(10000), await look(10000), await look(50000)], [1, 1, 2]); w.fire('online'); await settle(6); assert.equal(w.calls.length, 3);
});

// Why: "Clear this device" forgets the judge's data, not that the server has assigned rounds.
each('after Clear this device My rounds stays on the page; another page that waited starts when the first got the answer', async (kind) => {
  const { client, store, w } = rig(kind, { more: { keys: OPENS } }); await client.start(); await settle(12); store.m.clear(); client.reset(); assert.equal(client.shown(), true);
  const b = rig(kind, { more: { keys: OPENS }, profile: { state: 'in', profile: P('Fictional') } }); b.store.set('x.open', { open: false, at: b.state.now, asking: true }); await b.client.start(); assert.equal(b.w.calls.length, 0);
  b.store.set('x.open', { open: true, at: b.state.now, owed: true }); b.w.fire('storage', { key: 'x.open' }); await settle(12); assert.ok(b.client.shown() && b.w.calls.length > 0); assert.ok(w.calls.length > 0);
});
