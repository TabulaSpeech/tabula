// Tabula Debate and Tabula Speech Events: assigned rounds in the service worker. One classic file, loaded with
// importScripts by both workers (sw.js and events/sw.js), so the two can never drift apart.
// ---------- assigned rounds: a push is shown only after the notice is fetched ----------
// A push carries only a meet id and an opaque notice id. The worker fetches that notice with that meet's device token only
// (no cookie) when the device holds one, else with the session (same-origin credentials), and shows only what the
// server returns. Otherwise it shows one fixed neutral line: when
// the page has a registration waiting for its answer, when a meet with no device token here has no live session the
// page saw in the last 12 hours, or when the fetch gives anything else, or the push has no valid ids. One notification
// tag per meet. The page writes what the worker needs (record 'worker:<scope path>' in IndexedDB 'tabula-assigned', one
// per app: { v: 1, pending, signedIn, sessionOk, checkedAt, devices }) and closes shown notifications itself. A tap opens the meet in an open window, or a new one.
const ASSIGNED_NEUTRAL = 'Open the app for an update';
// Every push shows a notification: the record read and the notice fetch each get at most this long, then the neutral
// line shows (a push that shows nothing can cost the subscription on some browsers).
const ASSIGNED_WAIT_MS = 8000;
const ASSIGNED_SESSION_FRESH_MS = 12 * 60 * 60 * 1000;
const assignedWithin = (p, fallback) => new Promise((resolve) => {
  const t = setTimeout(() => resolve(fallback), ASSIGNED_WAIT_MS);
  Promise.resolve(p).then((v) => { clearTimeout(t); resolve(v); }, () => { clearTimeout(t); resolve(fallback); });
});
function assignedWorkerState() {
  return new Promise((resolve) => {
    try {
      const open = indexedDB.open('tabula-assigned', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('kv');
      open.onerror = () => resolve(null);
      open.onsuccess = () => {
        const db = open.result;
        const done = (v) => { try { db.close(); } catch (e) {} resolve(v); }; // never left open: a later version can upgrade
        try { const get = db.transaction('kv').objectStore('kv').get('worker:' + new URL(self.registration.scope).pathname); get.onsuccess = () => done(get.result || null); get.onerror = () => done(null); }
        catch (e) { done(null); }
      };
    } catch (e) { resolve(null); }
  });
}
// The notification for a push: the neutral one, or the notice the server returns.
function assignedIds(data) {
  const id = (v, re) => (typeof v === 'string' && re.test(v) ? v : null);
  // The server's push data: { m: meet id, n: notice id }.
  return { meetId: id(data && data.m, /^[A-Za-z0-9_-]{4,64}$/), noticeId: id(data && data.n, /^[A-Za-z0-9_-]{16,128}$/) };
}
const assignedNeutral = (meetId) => (meetId ? { tag: 'meet-' + meetId, title: 'Tabula', body: ASSIGNED_NEUTRAL, meetId } : { tag: 'meet', title: 'Tabula', body: ASSIGNED_NEUTRAL, meetId: '' });
async function assignedNotice(data) {
  const { meetId, noticeId } = assignedIds(data);
  if (!meetId || !noticeId) return assignedNeutral('');
  const neutral = assignedNeutral(meetId);
  const st = await assignedWithin(assignedWorkerState(), null);
  // A record of another version, a registration waiting, or signed in with no live session the page saw in the last 12
  // hours: the neutral line, no fetch.
  const fresh = st && st.sessionOk && typeof st.checkedAt === 'number' && Date.now() - st.checkedAt < ASSIGNED_SESSION_FRESH_MS;
  const device = st && st.devices && st.devices[meetId];
  // A link meet's fetch sends no cookie: the session's freshness matters only for a meet with no device token here.
  const withToken = typeof device === 'string' && device !== '';
  // An account meet's fetch goes with the cookie: only after a live session the page saw in the last 12 hours (also when
  // the page last saw signed out: the cookie may be another person's now).
  if (!st || st.v !== 1 || st.pending || (!withToken && !fresh)) return neutral;
  const headers = { accept: 'application/json', 'x-tabula': '1' };
  if (typeof device === 'string' && device) headers['x-tabula-device'] = device;
  try {
    // With the meet's device token: no cookie (the token is the only identity, as in the page's calls); else the session.
    const credentials = headers['x-tabula-device'] ? 'omit' : 'same-origin';
    const res = await assignedWithin(fetch('/api/v1/meets/' + meetId + '/notices/' + noticeId, { method: 'GET', headers, credentials, cache: 'no-store', referrerPolicy: 'no-referrer' }), null);
    if (!res || res.status !== 200) return neutral;
    const body = await assignedWithin(res.json(), null);
    const text = body && typeof body.text === 'string' ? body.text.trim().slice(0, 500) : '';
    return text ? { tag: neutral.tag, title: body && typeof body.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 100) : 'Tabula', body: text, meetId } : neutral;
  } catch (e) { return neutral; }
}
self.addEventListener('push', (event) => {
  let data = null;
  try { data = event.data ? event.data.json() : null; } catch (e) { data = null; }
  // The whole step is bounded too: whatever happens, one notification shows.
  const shown = assignedWithin(assignedNotice(data), assignedNeutral(assignedIds(data).meetId));
  event.waitUntil(shown.then((n) => self.registration.showNotification(n.title, { body: n.body, tag: n.tag, data: { meetId: n.meetId } })));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const meetId = event.notification.data && typeof event.notification.data.meetId === 'string' && /^[A-Za-z0-9_-]{4,64}$/.test(event.notification.data.meetId) ? event.notification.data.meetId : '';
  const url = new URL('./' + (meetId ? '#/meet/' + meetId : ''), self.registration.scope).href;
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    // Only a window on this app's own page (the scope itself, or its index.html), never a page of another app or a
    // deeper path on the same origin.
    const own = (u) => { const x = new URL(u); return x.origin + x.pathname === self.registration.scope || x.origin + x.pathname === self.registration.scope + 'index.html'; };
    const win = list.find((c) => own(c.url) && typeof c.focus === 'function');
    if (!win) return self.clients.openWindow(url);
    // A window this worker does not control cannot be navigated from here: it gets a message and goes itself, so a tap
    // never opens a second window of the app.
    const tell = (w) => { if (w && typeof w.postMessage === 'function') w.postMessage({ type: 'tabula-assigned-open', meetId }); return w; };
    return win.focus().then((w) => (w && typeof w.navigate === 'function' ? w.navigate(url).catch(() => tell(w)) : tell(w))).catch(() => self.clients.openWindow(url));
  }));
});
