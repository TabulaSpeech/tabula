// Tabula Speech Events: the service worker. It lets the page open with the
// network off. Its scope is events/ only (the folder it sits in), so it never controls the debate app.
//
// One release = one cache, named 'tabula-events-' + a content hash of every file the page loads (events/sw-files.js,
// made by node events/build-sw.mjs). A release is installed whole or not at all, and the page is served from one
// release only. So a browser never runs an old core/ file beside a new events/ file.
//   install:  fetch every file past the HTTP cache into the new release's cache. One failure fails the install, and
//             the old release stays in use. A first install starts at once; an update then waits (see 'message').
//   message:  { type: 'start-update' } from the page: the waiting release takes over (events/js/update-gate.js).
//   activate: delete every older tabula-events-* cache. Other caches on this host are not touched.
//   fetch:    a listed file comes from the release cache. Everything else (other files, /api/, other hosts, POST)
//             goes to the network as if no worker were here, and nothing is ever added to the cache.
// Rule for the page: load every module at boot (static imports, no import()), so a page that is already open never
// needs a file from a release that has since replaced its own.
importScripts('sw-files.js');

const PREFIX = 'tabula-events-';
const CACHE = PREFIX + self.TABULA_EVENTS_RELEASE;
const SCOPE = new URL('./', self.location).href;
const URLS = self.TABULA_EVENTS_FILES.map((p) => new URL(p, self.location).href);
const LISTED = new Set(URLS);
const PAGE = new URL('index.html', self.location).href;

// The cache key of a request, or null when the worker must leave the request alone.
function cachedUrl(request) {
  if (request.method !== 'GET') return null;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return null;
  if (url.pathname.startsWith('/api/')) return null;
  url.search = ''; url.hash = '';
  // The page itself, at events/ or events/index.html.
  if (request.mode === 'navigate' && (url.href === SCOPE || url.href === PAGE)) return PAGE;
  return LISTED.has(url.href) ? url.href : null;
}

// A new release does not take over by itself. It waits until the page asks with { type: 'start-update' }, and the page
// asks only when the judge presses Reload while no round is open and no clock runs (events/js/update-gate.js). The
// first install has no release to replace, so it starts at once.
self.addEventListener('install', (event) => {
  const firstInstall = !(self.registration && self.registration.active);
  event.waitUntil(caches.open(CACHE)
    .then((cache) => cache.addAll(URLS.map((u) => new Request(u, { cache: 'reload' }))))
    // An older release that started while this one installed deletes every other cache, this one too. Then fail the
    // install, so the browser tries again later, and never start with an empty cache.
    .then(() => caches.keys())
    .then((keys) => { if (!keys.includes(CACHE)) throw new Error('the release cache was deleted during install'); })
    .then(() => (firstInstall ? self.skipWaiting() : undefined)));
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'start-update') event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys
    .filter((k) => k.startsWith(PREFIX) && k !== CACHE)
    .map((k) => caches.delete(k)))));
});

// Static hosts redirect index.html to /. A redirected cached response cannot answer a navigation request.
// Copy its body and headers into a plain response. This also repairs pages held by an older release cache.
async function navigationResponse(response) {
  if (!response.redirected) return response;
  return new Response(await response.blob(), { status: response.status, statusText: response.statusText, headers: response.headers });
}

self.addEventListener('fetch', (event) => {
  const key = cachedUrl(event.request);
  if (!key) return;
  // Read this release's cache only. If the file is missing (a cleared cache), use the network, but do not store it.
  event.respondWith(caches.open(CACHE)
    .then((cache) => cache.match(key))
    .then((hit) => hit || fetch(event.request))
    .then((response) => event.request.mode === 'navigate' ? navigationResponse(response) : response));
});

// ---------- assigned rounds: a push is shown only after the notice is fetched ----------
// The same block is in sw.js and events/sw.js (assigned-sw.test.mjs checks that they match). A push carries only a
// meet id and an opaque notice id. The worker fetches that notice with the session (same-origin credentials) and only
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
  const meetId = id(data && data.meet_id, /^[A-Za-z0-9_-]{4,64}$/), noticeId = id(data && data.notice_id, /^[A-Za-z0-9_-]{16,128}$/);
  if (!meetId || !noticeId) return { tag: 'meet', title: 'Tabula', body: ASSIGNED_NEUTRAL, meetId: '' };
  const neutral = { tag: 'meet-' + meetId, title: 'Tabula', body: ASSIGNED_NEUTRAL, meetId };
  const st = await assignedWorkerState();
  if (!st || st.v !== 1 || st.pending || (st.signedIn && !st.sessionOk)) return neutral; // a record of another version: neutral
  const headers = { accept: 'application/json', 'x-tabula': '1' };
  const device = st.devices && st.devices[meetId];
  if (typeof device === 'string' && device) headers['x-tabula-device'] = device;
  try {
    const res = await fetch('/api/v1/meets/' + meetId + '/notices/' + noticeId, { credentials: 'same-origin', cache: 'no-store', referrerPolicy: 'no-referrer', headers });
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
