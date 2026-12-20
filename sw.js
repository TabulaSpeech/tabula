// Tabula Debate: the service worker. It lets the app open and judge a round with the network off.
// Its scope is the app's folder (the site root). The build (build-app.mjs) puts two lines above this
// comment in the shipped copy: self.TABULA_APP_RELEASE (the commit sha from version.json plus a hash of
// the listed files) and self.TABULA_APP_FILES (every file the app needs to open and judge a round).
// The unbuilt copy in the repo has neither, so it caches nothing and answers nothing.
//
// One release = one cache, named 'tabula-app-' + the release. A release is installed whole or not at all.
//   install:  fetch every listed file past the HTTP cache into the new cache. One failure fails the install,
//             deletes the half-filled cache, and the old release stays in use.
//   waiting:  a new release does not take over open pages (no skipWaiting). It takes over once no tab still uses
//             the old one, the browser's own rule. So an open page is always served by the release it loaded from,
//             even for files it loads late, such as the audio worklet (tap.js) when recording starts.
//   activate: delete older tabula-app-* caches. Other caches on this host are not touched.
//   fetch:    a listed file comes from this release's cache. Everything else (the API, sign-in, the hosted AI,
//             other hosts, POST, files not listed) goes to the network as if no worker were here, so it fails
//             visibly offline. Nothing is ever added to the cache at fetch time.
//
// Strategy: stale-while-revalidate, applied to the whole release instead of file by file. Every page load is
// served at once from the release on this device (fast on weak tournament Wi-Fi, and it works with none), while
// the browser checks sw.js in the background. A new release installs completely beside the old one and is used
// once every Tabula tab has been closed (a reload alone keeps the old one, by browser rule). Network-first would
// make every load wait on a slow network, and per-file revalidation could mix an old index.html with new scripts.
//
// The worker never reloads a page and never takes over an open page, so a page never mixes two releases.
// Every file the page loads later is in the cached list, so it works offline too (app-sw.test.mjs checks this).

const PREFIX = 'tabula-app-';
const RELEASE = self.TABULA_APP_RELEASE;
const FILES = Array.isArray(self.TABULA_APP_FILES) ? self.TABULA_APP_FILES : null;
const CACHE = RELEASE && FILES ? PREFIX + RELEASE : null;
const SCOPE = new URL('./', self.location).href;
const PAGE = new URL('index.html', self.location).href;
const URLS = FILES ? FILES.map((p) => new URL(p, self.location).href) : [];
const LISTED = new Set(URLS);

// The cache key of a request, or null when the worker must leave the request alone.
function cachedUrl(request) {
  if (!CACHE || request.method !== 'GET') return null;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return null;
  if (url.pathname.startsWith('/api/')) return null;
  url.search = ''; url.hash = '';
  if (request.mode === 'navigate' && (url.href === SCOPE || url.href === PAGE)) return PAGE;
  // The host serves about.html at /about too, so a page load of /about gets the cached about.html.
  if (request.mode === 'navigate' && LISTED.has(url.href + '.html')) return url.href + '.html';
  return LISTED.has(url.href) ? url.href : null;
}

// A redirected response (a host that sends /index.html to /) cannot answer a page load, so keep only its body
// and headers.
async function plain(res) {
  if (!res.ok) throw new Error('could not fetch ' + res.url + ' (' + res.status + ')');
  if (!res.redirected) return res;
  return new Response(await res.blob(), { status: res.status, statusText: res.statusText, headers: res.headers });
}

self.addEventListener('install', (event) => {
  if (!CACHE) return;
  event.waitUntil((async () => {
    const existed = await caches.has(CACHE);
    try {
      const got = await Promise.all(URLS.map((u) => fetch(new Request(u, { cache: 'reload' })).then(plain)));
      const cache = await caches.open(CACHE);
      await Promise.all(got.map((res, i) => cache.put(URLS[i], res)));
    } catch (err) {
      if (!existed) await caches.delete(CACHE); // never keep half a release (for example when storage is full)
      throw err;
    }
  })());
});

self.addEventListener('activate', (event) => {
  if (!CACHE) return;
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys
    .filter((k) => k.startsWith(PREFIX) && k !== CACHE)
    .map((k) => caches.delete(k)))));
});

self.addEventListener('fetch', (event) => {
  const key = cachedUrl(event.request);
  if (!key) return;
  // This release's cache only. If the file is missing (a cleared cache), use the network, but do not store it.
  event.respondWith(caches.open(CACHE)
    .then((cache) => cache.match(key))
    .then((hit) => hit || fetch(event.request)));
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
