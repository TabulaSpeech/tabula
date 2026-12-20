// Tabula Debate and Tabula Speech Events: assigned rounds in the service worker. One classic file, loaded with
// importScripts by both workers (sw.js and events/sw.js), so the two can never drift apart.
// ---------- assigned rounds: a push is shown only after the notice is fetched ----------
// A push carries only a meet id and an opaque notice id. The worker fetches that notice with the session (same-origin credentials) and only
// that meet's device token, and shows only what the server returns. Otherwise it shows one fixed neutral line: when
// the page has a registration waiting for its answer, when the page is signed in but saw no live session, or when the
// fetch gives anything else, or the push has no valid ids. One notification tag per meet. The page writes what the
// worker needs (record 'worker:<scope path>' in IndexedDB 'tabula-assigned', one per app: { pending, signedIn,
// sessionOk, devices }) and closes shown notifications itself. A tap opens the meet in an open window, or a new one.
const ASSIGNED_NEUTRAL = 'Open the app for an update';
function assignedWorkerState() {
  return new Promise((resolve) => {
    try {
      const open = indexedDB.open('tabula-assigned', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('kv');
      open.onerror = () => resolve(null);
      open.onsuccess = () => {
        try { const get = open.result.transaction('kv').objectStore('kv').get('worker:' + new URL(self.registration.scope).pathname); get.onsuccess = () => resolve(get.result || null); get.onerror = () => resolve(null); }
        catch (e) { resolve(null); }
      };
    } catch (e) { resolve(null); }
  });
}
async function assignedNotice(data) {
  const id = (v, re) => (typeof v === 'string' && re.test(v) ? v : null);
  // The server's push data: { m: meet id, n: notice id }.
  const meetId = id(data && data.m, /^[A-Za-z0-9_-]{4,64}$/), noticeId = id(data && data.n, /^[A-Za-z0-9_-]{16,128}$/);
  if (!meetId || !noticeId) return { tag: 'meet', title: 'Tabula', body: ASSIGNED_NEUTRAL, meetId: '' };
  const neutral = { tag: 'meet-' + meetId, title: 'Tabula', body: ASSIGNED_NEUTRAL, meetId };
  const st = await assignedWorkerState();
  if (!st || st.v !== 1 || st.pending || (st.signedIn && !st.sessionOk)) return neutral; // a record of another version: neutral
  const headers = { accept: 'application/json', 'x-tabula': '1' };
  const device = st.devices && st.devices[meetId];
  if (typeof device === 'string' && device) headers['x-tabula-device'] = device;
  try {
    const res = await fetch('/api/v1/meets/' + meetId + '/notices/' + noticeId, { method: 'GET', headers, credentials: 'same-origin', cache: 'no-store', referrerPolicy: 'no-referrer' });
    if (res.status !== 200) return neutral;
    const body = await res.json();
    const text = body && typeof body.text === 'string' ? body.text.trim().slice(0, 500) : '';
    return text ? { tag: neutral.tag, title: body && typeof body.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 100) : 'Tabula', body: text, meetId } : neutral;
  } catch (e) { return neutral; }
}
self.addEventListener('push', (event) => {
  let data = null;
  try { data = event.data ? event.data.json() : null; } catch (e) { data = null; }
  event.waitUntil(assignedNotice(data).then((n) => self.registration.showNotification(n.title, { body: n.body, tag: n.tag, data: { meetId: n.meetId } })));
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
    return win.focus().then((w) => (w && typeof w.navigate === 'function' ? w.navigate(url) : w)).catch(() => self.clients.openWindow(url));
  }));
});
