// Assigned rounds: the push block of the two service workers (sw.js, events/sw.js), run with fakes. Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
const MARK = '// ---------- assigned rounds: a push is shown only after the notice is fetched ----------';
const block = (f) => { const s = read(f); const i = s.indexOf(MARK); return i < 0 ? '' : s.slice(i); };
const MEET = 'meet-0001', NOTICE = 'n'.repeat(32), DEVICE = 'D'.repeat(40), OTHER = 'E'.repeat(40);

// Runs the block with a fake IndexedDB record (state), a fake fetch (answer) and a fake notification tray.
async function push(state, data, answer = () => ({ status: 200, body: { title: 'Placeholder title', text: 'Placeholder notice.' } })) {
  const listeners = {}, shown = [], fetched = [];
  const idb = { open: () => { const req = {}; setTimeout(() => { req.result = { createObjectStore() {}, transaction: () => ({ objectStore: () => ({ get: () => { const g = {}; setTimeout(() => { g.result = state; g.onsuccess(); }); return g; } }) }) }; req.onsuccess(); }); return req; } };
  const ctx = {
    URL, indexedDB: idb,
    fetch: async (url, init) => { fetched.push({ url, init }); const a = answer(url); return { status: a.status, json: async () => a.body }; },
    self: { location: new URL('https://app.example/sw.js'), addEventListener: (t, f) => { listeners[t] = f; }, registration: { showNotification: async (title, o) => shown.push({ title, ...o }) }, clients: { openWindow: async () => {} } },
  };
  vm.createContext(ctx);
  vm.runInContext(block('sw.js'), ctx);
  let until = null;
  listeners.push({ data: data === undefined ? null : { json: () => data }, waitUntil: (p) => { until = p; } });
  await until;
  return { shown, fetched };
}
const ok = { pending: false, signedIn: true, sessionOk: true, devices: { [MEET]: DEVICE, 'meet-0002': OTHER } };

// Why: a drift between the two workers would show meet data in one app that the other hides.
test('the push block is the same in sw.js and events/sw.js', () => {
  assert.ok(block('sw.js').length > 500);
  assert.equal(block('events/sw.js'), block('sw.js'));
});

// Why: a push carries only ids; meet data may show only when the notice fetch, made with the session and only this
// meet's device token, returns it.
test('push: fetches the notice with the session and only this meet\'s device token, then shows what it returns', async () => {
  const { shown, fetched } = await push(ok, { meet_id: MEET, notice_id: NOTICE });
  assert.equal(fetched.length, 1);
  assert.equal(fetched[0].url, '/api/v1/meets/meet-0001/notices/' + NOTICE);
  assert.equal(fetched[0].init.credentials, 'same-origin');
  assert.equal(fetched[0].init.headers['x-tabula-device'], DEVICE, 'only the token of this meet');
  assert.deepEqual(shown, [{ title: 'Placeholder title', body: 'Placeholder notice.', tag: 'meet-meet-0001' }]);
});

// Why: a gated or late push (deleted, another row's, no acceptance) gets 403 not_available: only the neutral line.
test('push: any answer but 200 with a text shows only the neutral line', async () => {
  for (const a of [{ status: 403, body: { error: 'not_available' } }, { status: 200, body: {} }, { status: 500, body: null }]) {
    const { shown } = await push(ok, { meet_id: MEET, notice_id: NOTICE }, () => a);
    assert.deepEqual(shown, [{ title: 'Tabula', body: 'Open the app for an update', tag: 'meet-meet-0001' }]);
  }
});

// Why: while a registration waits for its answer, or when the page is signed in but saw no live session, the worker
// must not fetch at all and shows only the neutral line (a gated child never sees a parent's notice).
test('push: no fetch, only the neutral line, while a registration waits or with no live session', async () => {
  for (const st of [{ ...ok, pending: true }, { ...ok, sessionOk: false }, null]) {
    const { shown, fetched } = await push(st, { meet_id: MEET, notice_id: NOTICE });
    assert.equal(fetched.length, 0);
    assert.deepEqual(shown.map((n) => n.body), ['Open the app for an update']);
  }
});

// Why: a push with no valid ids carries nothing to fetch; it shows nothing at all.
test('push: no valid meet id or notice id shows nothing', async () => {
  for (const d of [null, { meet_id: MEET }, { meet_id: 'x', notice_id: NOTICE }]) {
    const { shown, fetched } = await push(ok, d);
    assert.deepEqual([shown, fetched], [[], []]);
  }
});
