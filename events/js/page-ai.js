// Speech Events step E13: the page wiring for AI (app.js calls it once). It reads the browser (location, sessionStorage,
// fetch, navigator) so that events/js/ai-key.js stays free of them and Node tests can run it with a fake provider.
//
// AI is off unless the server allows it for this person now. The page starts with it off, asks the server, and goes back
// to off with no answer, an error, a sign-out or no internet, a judge's own key included. The answer is never saved.
import { createStore } from '../../core/store.js';
import { createOwnKey } from './ai-key.js';
import { FEATURE } from './cleanup.js';
import { ROOM_FEATURE } from './room-comparison.js';
import { PREFIX } from './store.js';

const PRODUCT = 'events';
const FEATURES = [FEATURE, ROOM_FEATURE]; // the feature keys this app has controls for
const ASK_TIMEOUT_MS = 8000;
const RECHECK_MS = 5 * 60000; // while some AI is on, ask again, so a tool the server turned off closes in an open page

// The page's AI part (app.js): the gate and the own key. core/policy.js is a head file, so it is on globalThis.
// store: the events store (localStorage). The tab-only key goes in a store over sessionStorage.
// assignedOpen(): true while the round on screen is an assigned round (events/js/assigned.js), which has no AI.
// demo: the sample round. It asks nothing, and its door is always shut. demoAi: it shows its saved AI example (off today,
// events/sample-guide/ai-chapter.js).
// Every AI part reads env.ai.gate (cleanup-view.js, room-comparison-view.js, settings-screen.js), and every AI request
// starts at one door (core/policy.js createAiDoor) inside ai-key.js. onChange(fn): fn runs when the answer changed what
// is allowed; it returns a function that stops that.
export function createPageAI(store, { assignedOpen = () => false, demo = false, demoAi = false } = {}) {
  store.writer.assertHeld();
  const policy = globalThis.TabulaCore.policy;
  const off = demo || new URLSearchParams(location.search).get('ai') === 'off'; // the dev switch; no value turns AI on
  const online = () => navigator.onLine !== false;
  let record = null, asked = 0, askedAt = 0;
  const listeners = new Set();
  const example = demo && demoAi ? Object.freeze({ mode: 'record', features: Object.fromEntries(FEATURES.map((f) => [f, { payer: 'self' }])), aiSetup: true, hosted: false, expiresAt: Infinity }) : null;
  const live = () => policy.gateFor({ record, live: Boolean(record) && online(), programId: null, now: Date.now(), off: off || assignedOpen() });
  const words = () => { const g = policy.gateFor({ record, live: Boolean(record), programId: null, now: Date.now(), off }); return JSON.stringify([g.mode, Object.keys(g.features).sort(), g.aiSetup === true, g.hosted === true]); };
  let shown = words();
  let ends = 0, retry = false, sentAt = -Infinity;
  // The moment the answer runs out, AI closes and the page asks again. A timer that comes early is set again.
  function watchEnd() {
    clearTimeout(ends);
    const left = record ? record.expiresAt - Date.now() : 0;
    if (!(left > 0)) return; // no answer, or one that had run out when it came (a wrong device clock): off, and no question in a loop
    ends = setTimeout(() => {
      if (record && record.expiresAt > Date.now()) return watchEnd();
      close();
      if (performance.now() - sentAt > 30000) ask(); else retry = true; // a very short answer waits for the next check
    }, Math.min(left + 1, 2 ** 31 - 1));
  }
  function take(next) {
    record = next;
    watchEnd();
    if (words() === shown) return;
    shown = words();
    for (const fn of [...listeners]) fn();
  }
  const close = () => { asked++; take(null); };
  async function ask() {
    if (off) return;
    if (!online()) { close(); return; }
    const mine = ++asked;
    askedAt = Date.now();
    sentAt = performance.now();
    const req = policy.capsRequest(PRODUCT, null);
    let out;
    try {
      const res = await fetch(req.url, { ...req.init, signal: AbortSignal.timeout(ASK_TIMEOUT_MS) });
      out = policy.capsOutcome(res.status, await res.json().catch(() => null), { product: PRODUCT, featureKeys: FEATURES });
    } catch { out = { state: 'unknown' }; }
    if (mine !== asked) return;
    retry = out.state === 'unknown' && (retry || Boolean(record)); // it answered before: ask again at the next check
    take(out.state === 'in' ? out.record : null);
  }
  if (!off) {
    addEventListener('online', ask);
    addEventListener('offline', close);
    addEventListener('pageshow', (e) => { if (e.persisted) { close(); ask(); } }); // the Back button brings an old page
    document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - askedAt > 60000) ask(); }); // signed in or out in another tab
    setInterval(() => { if (record || retry) ask(); }, RECHECK_MS);
    ask();
  }
  const door = policy.createAiDoor({ gate: live, online }); // never the example's gate
  const rawSession = createStore({ prefixes: [PREFIX], storage: globalThis.sessionStorage });
  const session = Object.fromEntries(Object.keys(rawSession).map((name) => [name, (...args) => { store.writer.assertHeld(); return rawSession[name](...args); }]));
  const own = createOwnKey({ local: store, session, door, fetch: (url, init) => { store.writer.assertHeld(); return fetch(url, init); }, online, policy });
  return Object.freeze({ get gate() { return example || live(); }, own,
    // Another call of this page said the session ended: off now, and ask again.
    signedOut() { if (!off) { close(); ask(); } },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); } });
}
