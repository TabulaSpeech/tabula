// Assigned rounds: the push block of the two service workers (sw.js, events/sw.js), run with fakes. Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as A from './core/assigned.js';

const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
const MARK = '// ---------- assigned rounds: a push is shown only after the notice is fetched ----------';
// const block = (f) => { const s = read(f); const i = s.indexOf(MARK); return i < 0 ? '' : s.slice(i); }; // CHANGED: the block is one file both workers import
// The assigned-rounds code a worker runs: the file it loads with importScripts, found from the worker's own text.
const imported = (f) => { const m = /importScripts\('([^']*assigned-sw\.js)'\)/.exec(read(f)); return m ? new URL(m[1], new URL(f, import.meta.url)) : null; };
const block = (f) => { const u = imported(f); return u ? readFileSync(u, 'utf8') : ''; };
const MEET = 'meet-0001', NOTICE = 'n'.repeat(32), DEVICE = 'D'.repeat(40), OTHER = 'E'.repeat(40);

// A small in-memory IndexedDB: one database of one 'kv' store, enough for the page's write and the worker's read.
function memIdb() {
  const kv = new Map();
  const later = (fn) => setTimeout(fn);
  const db = { createObjectStore() {}, transaction: () => {
    const tx = { objectStore: () => ({
      put: (v, k) => { kv.set(k, structuredClone(v)); later(() => tx.oncomplete && tx.oncomplete()); },
      get: (k) => { const g = {}; later(() => { g.result = kv.has(k) ? structuredClone(kv.get(k)) : undefined; g.onsuccess(); }); return g; },
    }) };
    return tx;
  } };
  return { kv, open: () => { const req = { result: db }; later(() => req.onsuccess()); return req; } };
}

// Runs one worker block: the page first writes its record with core/assigned.js writeWorkerState (state, for the app at
// scope page), then a push arrives with data. answer: the fake notice fetch. -> what was shown and fetched.
async function push(state, data, answer = () => ({ status: 200, body: { title: 'Placeholder title', text: 'Placeholder notice.' } }), { file = 'sw.js', scope = '/', page = '/' } = {}) {
  const listeners = {}, shown = [], fetched = [];
  const idb = memIdb();
  if (state) assert.equal(await A.writeWorkerState(state, page, idb), true);
  const ctx = {
    URL, setTimeout, clearTimeout, indexedDB: idb,
    fetch: async (url, init) => { fetched.push({ url, init }); const a = answer(url); return { status: a.status, json: async () => a.body }; },
    self: { location: new URL('https://app.example' + scope + 'sw.js'), addEventListener: (t, f) => { listeners[t] = f; },
      registration: { scope: 'https://app.example' + scope, showNotification: async (title, o) => shown.push({ title, ...o }) }, clients: { openWindow: async () => {} } },
  };
  vm.createContext(ctx);
  vm.runInContext(block(file), ctx);
  let until = null;
  listeners.push({ data: data === undefined ? null : { json: () => data }, waitUntil: (p) => { until = p; } });
  await until;
  return { shown, fetched };
}
const bodies = (shown) => shown.map((n) => ({ title: n.title, body: n.body, tag: n.tag }));
const ok = { pending: false, signedIn: true, sessionOk: true, checkedAt: Date.now(), devices: { [MEET]: DEVICE, 'meet-0002': OTHER } };

// Why: a drift between the two workers would show meet data in one app that the other hides; both load one file.
test('the push block is the same in sw.js and events/sw.js (one file both import)', () => {
  assert.ok(block('sw.js').length > 500);
  // assert.equal(block('events/sw.js'), block('sw.js')); // CHANGED: both workers import the one file
  assert.equal(imported('sw.js').href, imported('events/sw.js').href, 'both workers load the same file');
  assert.equal(imported('sw.js').href, new URL('assets/assigned-sw.js', import.meta.url).href);
});

// Why: a push carries only ids; meet data may show only when the notice fetch, made with the session and only this meet's device token, returns it.
test('push: fetches the notice with the session and only this meet\'s device token, then shows what it returns', async () => {
  // const { shown, fetched } = await push(ok, { meet_id: MEET, notice_id: NOTICE }); // CHANGED: the server sends { m, n }
  const { shown, fetched } = await push(ok, { m: MEET, n: NOTICE });
  assert.equal(fetched.length, 1);
  assert.equal(fetched[0].url, '/api/v1/meets/meet-0001/notices/' + NOTICE);
  assert.equal(fetched[0].url, A.noticeRequest(MEET, NOTICE, DEVICE).url, 'the same URL as core/assigned.js builds');
  // assert.equal(fetched[0].init.credentials, 'same-origin'); // CHANGED: with the meet's device token, no cookie
  // assert.equal(fetched[0].init.credentials, 'omit'); // CHANGED: the session again with the token (the server's gate runs on it)
  assert.equal(fetched[0].init.credentials, 'same-origin');
  assert.equal(fetched[0].init.headers['x-tabula-device'], DEVICE, 'only the token of this meet');
  assert.deepEqual(bodies(shown), [{ title: 'Placeholder title', body: 'Placeholder notice.', tag: 'meet-meet-0001' }]);
});

// Why: a gated or late push (deleted, another row's, no acceptance) gets 403 not_available: only the neutral line.
test('push: any answer but 200 with a text shows only the neutral line', async () => {
  for (const a of [{ status: 403, body: { error: 'not_available' } }, { status: 200, body: {} }, { status: 500, body: null }]) {
    // const { shown } = await push(ok, { meet_id: MEET, notice_id: NOTICE }, () => a); // CHANGED: the server sends { m, n }
    const { shown } = await push(ok, { m: MEET, n: NOTICE }, () => a);
    assert.deepEqual(bodies(shown), [{ title: 'Tabula', body: 'Open the app for an update', tag: 'meet-meet-0001' }]);
  }
});

// Why: while a registration waits for its answer, or when the page is signed in but saw no live session, the worker must not fetch at all and shows only the neutral line (a gated child never sees a parent's notice).
test('push: no fetch, only the neutral line, while a registration waits or with no live session', async () => {
  // for (const st of [{ ...ok, pending: true }, { ...ok, sessionOk: false }, null]) { // CHANGED: no live session matters only for a meet with no device token here
  for (const st of [{ ...ok, pending: true }, { ...ok, sessionOk: false, devices: {} }, null]) {
    // const { shown, fetched } = await push(st, { meet_id: MEET, notice_id: NOTICE }); // CHANGED: the server sends { m, n }
    const { shown, fetched } = await push(st, { m: MEET, n: NOTICE });
    assert.equal(fetched.length, 0);
    assert.deepEqual(shown.map((n) => n.body), ['Open the app for an update']);
  }
});

// Why: a push with no valid ids carries nothing to fetch.
// It shows only the neutral line (a browser needs a shown notification for each push, and the line tells nothing).
test('push: no valid meet id or notice id fetches nothing and shows only the neutral line', async () => {
  // for (const d of [null, { meet_id: MEET }, { meet_id: 'x', notice_id: NOTICE }]) { // CHANGED: the server sends { m, n }
  for (const d of [null, { m: MEET }, { m: 'x', n: NOTICE }]) {
    const { shown, fetched } = await push(ok, d);
    // assert.deepEqual([shown, fetched], [[], []]); // CHANGED: the neutral line shows instead of nothing
    assert.deepEqual(fetched, []);
    assert.deepEqual(bodies(shown), [{ title: 'Tabula', body: 'Open the app for an update', tag: 'meet' }]);
  }
});

// Why: the two apps share one origin; each worker must read only its own app's record, written by the page with the same key (a drift between core/assigned.js and the worker copies would lose the record).
test('push: each worker reads only the record its own app wrote (round trip through writeWorkerState)', async () => {
  // const mine = await push(ok, { meet_id: MEET, notice_id: NOTICE }, undefined, { file: 'events/sw.js', scope: '/events/', page: '/events/' }); // CHANGED: the server sends { m, n }
  const mine = await push(ok, { m: MEET, n: NOTICE }, undefined, { file: 'events/sw.js', scope: '/events/', page: '/events/' });
  assert.equal(mine.fetched.length, 1);
  assert.equal(mine.fetched[0].init.headers['x-tabula-device'], DEVICE);
  // const other = await push(ok, { meet_id: MEET, notice_id: NOTICE }, undefined, { file: 'events/sw.js', scope: '/events/', page: '/' }); // CHANGED: the server sends { m, n }
  const other = await push(ok, { m: MEET, n: NOTICE }, undefined, { file: 'events/sw.js', scope: '/events/', page: '/' });
  assert.equal(other.fetched.length, 0, 'the other app\'s record is not read');
  assert.deepEqual(other.shown.map((n) => n.body), ['Open the app for an update']);
});

// Why: a tap must open the meet's page, in a window that is already open when there is one, not a new window each time.
test('notificationclick: focuses an open window of the app and goes to the meet; else opens one', async () => {
  for (const open of [true, false]) {
    const listeners = {}, opened = [], went = [];
    const win = { url: 'https://app.example/events/#/', focus: async () => win, navigate: async (u) => { went.push(u); return win; } };
    const ctx = { URL, setTimeout, clearTimeout, indexedDB: memIdb(), fetch: async () => ({ status: 500 }),
      self: { location: new URL('https://app.example/events/sw.js'), addEventListener: (t, f) => { listeners[t] = f; },
        registration: { scope: 'https://app.example/events/', showNotification: async () => {} },
        clients: { matchAll: async () => (open ? [win] : []), openWindow: async (u) => { opened.push(u); } } } };
    vm.createContext(ctx);
    vm.runInContext(block('events/sw.js'), ctx);
    let until = null, closed = false;
    listeners.notificationclick({ notification: { data: { meetId: MEET }, close: () => { closed = true; } }, waitUntil: (p) => { until = p; } });
    await until;
    assert.equal(closed, true);
    assert.deepEqual(open ? [went, opened] : [went, opened], open ? [['https://app.example/events/#/meet/meet-0001'], []] : [[], ['https://app.example/events/#/meet/meet-0001']]);
  }
});

// Why: the Debate worker's scope is the origin root.
// A tap must not take over a window of another app or page on the same origin (the Speech Events app, a help page).
test('notificationclick: at the root scope, a window of another page is never used', async () => {
  const listeners = {}, opened = [], went = [];
  const other = { url: 'https://app.example/events/#/', focus: async () => other, navigate: async (u) => { went.push(u); return other; } };
  const help = { url: 'https://app.example/learn/', focus: async () => help, navigate: async (u) => { went.push(u); return help; } };
  const ctx = { URL, setTimeout, clearTimeout, indexedDB: memIdb(), fetch: async () => ({ status: 500 }),
    self: { location: new URL('https://app.example/sw.js'), addEventListener: (t, f) => { listeners[t] = f; },
      registration: { scope: 'https://app.example/', showNotification: async () => {} },
      clients: { matchAll: async () => [other, help], openWindow: async (u) => { opened.push(u); } } } };
  vm.createContext(ctx);
  vm.runInContext(block('sw.js'), ctx);
  let until = null;
  listeners.notificationclick({ notification: { data: { meetId: MEET }, close: () => {} }, waitUntil: (p) => { until = p; } });
  await until;
  assert.deepEqual([went, opened], [[], ['https://app.example/#/meet/meet-0001']]);
});

// Why: a window the worker does not control cannot be navigated: it gets a message to open the meet, not a second window.
test('notificationclick: an uncontrolled window gets a message, and no new window opens', async () => {
  const listeners = {}, opened = [], told = [];
  const win = { url: 'https://app.example/#/', focus: async () => win, navigate: async () => { throw new TypeError('not controlled'); }, postMessage: (m) => told.push(m) };
  const ctx = { URL, setTimeout, clearTimeout, indexedDB: memIdb(), fetch: async () => ({ status: 500 }),
    self: { location: new URL('https://app.example/sw.js'), addEventListener: (t, f) => { listeners[t] = f; },
      registration: { scope: 'https://app.example/', showNotification: async () => {} },
      clients: { matchAll: async () => [win], openWindow: async (u) => { opened.push(u); } } } };
  vm.createContext(ctx);
  vm.runInContext(block('sw.js'), ctx);
  let until = null;
  listeners.notificationclick({ notification: { data: { meetId: MEET }, close: () => {} }, waitUntil: (p) => { until = p; } });
  await until;
  assert.deepEqual([JSON.parse(JSON.stringify(told)), opened], [[{ type: 'tabula-assigned-open', meetId: MEET }], []]);
});

// Why: the worker repeats a few names from core/assigned.js (it cannot import it).
// They must stay the same, and a record of another version must not be trusted.
test('the worker uses core\'s device header, and shows only the neutral line for a record of another version', async () => {
  const src = block('sw.js');
  assert.ok(src.includes("headers['" + A.DEVICE_HEADER + "']"), 'the same device header');
  const idb = memIdb();
  await A.writeWorkerState(ok, '/', idb);
  const rec = idb.kv.get(A.workerKey('/'));
  rec.v = 2;
  const listeners = {}, shown = [], fetched = [];
  const ctx = { URL, setTimeout, clearTimeout, indexedDB: idb, fetch: async (u) => { fetched.push(u); return { status: 200, json: async () => ({ text: 'x' }) }; },
    self: { location: new URL('https://app.example/sw.js'), addEventListener: (t, f) => { listeners[t] = f; },
      registration: { scope: 'https://app.example/', showNotification: async (title, o) => shown.push(o.body) }, clients: {} } };
  vm.createContext(ctx);
  vm.runInContext(src, ctx);
  let until = null;
  // listeners.push({ data: { json: () => ({ meet_id: MEET, notice_id: NOTICE }) }, waitUntil: (p) => { until = p; } }); // CHANGED: the server sends { m, n }
  listeners.push({ data: { json: () => ({ m: MEET, n: NOTICE }) }, waitUntil: (p) => { until = p; } });
  await until;
  assert.deepEqual([fetched, shown], [[], ['Open the app for an update']]);
});

// Why: the worker cannot import core/assigned.js, so it repeats the notice request and the notification tag.
// Both must stay exactly what core builds and closes (a drift would send other headers, or leave a notice in the tray).
test('the worker\'s notice request and tag are core\'s own', async () => {
  const { shown, fetched } = await push(ok, { m: MEET, n: NOTICE });
  const want = A.noticeRequest(MEET, NOTICE, DEVICE);
  assert.equal(fetched[0].url, want.url);
  assert.deepEqual(JSON.parse(JSON.stringify(fetched[0].init)), JSON.parse(JSON.stringify(want.init)));
  const tray = shown.map((n) => ({ tag: n.tag, close() { this.closed = true; } }));
  assert.equal(await A.closeMeetNotifications({ getNotifications: async () => tray }, [MEET]), 1);
});

// Why: every push must show a notification even when the notice fetch hangs (a push that shows nothing can cost the subscription).
// After the wait, the neutral line shows.
test('push: a notice fetch that never answers still shows the neutral line', async () => {
  const idb = memIdb();
  await A.writeWorkerState(ok, '/', idb);
  const listeners = {}, shown = [];
  // The worker's wait runs fast here: its 8-second timer fires after 20 ms.
  const ctx = { URL, setTimeout: (fn, ms) => setTimeout(fn, ms >= 8000 ? 20 : ms), clearTimeout, indexedDB: idb, fetch: () => new Promise(() => {}),
    self: { location: new URL('https://app.example/sw.js'), addEventListener: (ty, f) => { listeners[ty] = f; },
      registration: { scope: 'https://app.example/', showNotification: async (title, o) => shown.push(o.body) }, clients: {} } };
  vm.createContext(ctx);
  vm.runInContext(block('sw.js'), ctx);
  let until = null;
  listeners.push({ data: { json: () => ({ m: MEET, n: NOTICE }) }, waitUntil: (p) => { until = p; } });
  await until;
  assert.deepEqual(shown, ['Open the app for an update']);
});

// Why: three places read a meet id from text (the <head> link script, core/assigned.js and the worker).
// One set of sample addresses must give the same answer in all three, or a link works in one place and not another.
test('the head link script, core and the worker agree on every sample link and meet id', () => {
  const T = 'L'.repeat(40);
  const samples = ['#/meet/meet-0001/link/' + T, '#/meet/m1/link/' + T, '#/meet/meet_0001-x/link/' + T, '#/meet/' + 'm'.repeat(65) + '/link/' + T,
    '#/meet/meet 1/link/' + T, '#/meet//link/' + T, '#/meet/meet-0001/link/short', '#/meet/meet-0001', '#/'];
  const src = read('assets/link-boot.js');
  const worker = { URL, setTimeout, clearTimeout, indexedDB: memIdb(), fetch: async () => ({ status: 500 }),
    self: { location: new URL('https://app.example/sw.js'), addEventListener: () => {}, registration: { scope: 'https://app.example/' } } };
  vm.createContext(worker);
  vm.runInContext(block('sw.js'), worker);
  for (const hash of samples) {
    const loc = { hash, pathname: '/', search: '' }; let to = null;
    const ctx = { location: loc, history: { replaceState: (a, b, url) => { to = url; } }, addEventListener: () => {}, window: {} };
    vm.createContext(ctx); vm.runInContext(src, ctx);
    const held = ctx.window.TabulaLinkBoot.take();
    const core = A.linkFromHash(hash);
    assert.equal(held !== null, A.hashHasLink(hash), hash + ': the head script takes the same addresses as core');
    if (core) assert.equal(to, '/' + A.meetHash(core.meetId), hash + ': it leaves the meet address core would');
    if (held && !core) assert.equal(to, '/', hash + ': a bad link leaves no meet address');
    const m = /^#\/meet\/([^/]*)\//.exec(hash);
    if (m) assert.equal(vm.runInContext('assignedIds', worker)({ m: m[1], n: 'n'.repeat(32) }).meetId !== null, A.meetIdOk(m[1]), hash + ': the worker reads the same meet ids');
  }
});

// Why: the worker must not fetch with a session the page last saw live long ago (the rule: no fetch without a valid session).
// A record older than 12 hours gives only the neutral line.
test('push: a live session older than 12 hours counts as none', async () => {
  // const stale = await push({ ...ok, checkedAt: Date.now() - 13 * 60 * 60 * 1000 }, { m: MEET, n: NOTICE }); // CHANGED: an account meet (no device token): only its fetch needs the session
  const stale = await push({ ...ok, checkedAt: Date.now() - 13 * 60 * 60 * 1000, devices: {} }, { m: MEET, n: NOTICE });
  assert.deepEqual([stale.fetched.length, stale.shown.map((n) => n.body)], [0, ['Open the app for an update']]);
  const link = await push({ ...ok, checkedAt: Date.now() - 13 * 60 * 60 * 1000 }, { m: MEET, n: NOTICE });
  // assert.deepEqual([link.fetched.length, link.fetched[0].init.credentials], [1, 'omit'], 'a link meet fetches with its token alone, stale session or not'); // CHANGED: signed in with no live session: no fetch, also for a link meet
  assert.deepEqual([link.fetched.length, link.shown.map((n) => n.body)], [0, ['Open the app for an update']], 'signed in with an old session: no fetch, also for a link meet');
  const fresh = await push({ ...ok, checkedAt: Date.now() - 60 * 1000 }, { m: MEET, n: NOTICE });
  assert.equal(fresh.fetched.length, 1);
});

// Why: when the page last saw no session, an account meet's notice must not be fetched with whatever cookie the browser holds now.
test('push: signed out on the record and no token for the meet: the neutral line, no fetch', async () => {
  const out = await push({ ...ok, signedIn: false, sessionOk: false, checkedAt: 0, devices: {} }, { m: MEET, n: NOTICE });
  assert.deepEqual([out.fetched.length, out.shown.map((n) => n.body)], [0, ['Open the app for an update']]);
  const link = await push({ ...ok, signedIn: false, sessionOk: false, checkedAt: 0 }, { m: MEET, n: NOTICE });
  assert.equal(link.fetched.length, 1, 'a link meet still fetches, with its token alone');
});

// Why: a link meet's notice goes with the session too, so the server's gate runs: a gated signed-in device gets only the neutral line, an adult device the notice.
test('push: a link meet\'s notice with the session: gated signed-in device neutral, adult device the notice', async () => {
  const gated = await push(ok, { m: MEET, n: NOTICE }, () => ({ status: 403, body: { error: 'not_available' } }));
  assert.deepEqual([gated.fetched.length, gated.fetched[0].init.credentials, gated.fetched[0].init.headers['x-tabula-device'], gated.shown.map((n) => n.body)], [1, 'same-origin', DEVICE, ['Open the app for an update']]);
  const adult = await push(ok, { m: MEET, n: NOTICE });
  assert.deepEqual([adult.fetched[0].init.credentials, adult.shown.map((n) => n.body)], ['same-origin', ['Placeholder notice.']]);
});

// Why: "You are not needed" is about the day, not one round. A tap must open the list of rounds, in both apps, whatever
// else the notice names.
test('a no_assignment notice shows its text, and a tap opens the list of rounds', async () => {
  for (const [file, scope] of [['sw.js', '/'], ['events/sw.js', '/events/']]) {
    const body = { kind: 'no_assignment', title: 'Placeholder title', text: 'You are not needed in Round 3.', panel_id: 'panel-0001' };
    const { shown } = await push(ok, { m: MEET, n: NOTICE }, () => ({ status: 200, body }), { file, scope, page: scope });
    assert.deepEqual(bodies(shown), [{ title: 'Placeholder title', body: 'You are not needed in Round 3.', tag: 'meet-meet-0001' }]);
    const listeners = {}, opened = [];
    const ctx = { URL, setTimeout, clearTimeout, self: { addEventListener: (t, f) => { listeners[t] = f; }, registration: { scope: 'https://app.example' + scope }, clients: { matchAll: async () => [], openWindow: async (u) => { opened.push(u); } } } };
    vm.createContext(ctx); vm.runInContext(block(file), ctx);
    let until = null;
    listeners.notificationclick({ notification: { data: shown[0].data, close: () => {} }, waitUntil: (p) => { until = p; } });
    await until;
    assert.deepEqual(opened, ['https://app.example' + scope + '#/meet/meet-0001'], 'My rounds of the meet, no round');
  }
});
