// Shared code for Tabula Debate and Tabula Speech Events: the client side of assigned rounds, the same in both apps.
// Each app gives an adapter (its storage keys, how it reads the profile, which meets its kept rounds belong to, what
// to do when content is hidden or dropped, how to show a short message) and keeps only its own drawing and the mapping
// of a round to its own screen. The rules themselves are core/assigned.js. Generic words only (core-words.test.mjs).
//
// createAssignedClient(env) -> the client. env:
//   store: { get(k, d), set(k, v), del(k) }
//   keys: { meet, device, accepted, outbox, meets, push, hidden, session, listed } (storage key names; never in a backup;
//       listed: the meets GET /meets lists for the signed-in account)
//   on: the switch. Off: nothing is sent and only the listeners that send nothing are added (storage, pageshow,
//       pagehide); a session change still hides (nothing stays
//       readable on a shared device), and an old worker record is emptied where push was used.
//   kind: 'debate' | 'speech' (the ballot's kind marker)
//   lockPrefix: the Web Lock name prefix ('tabula-assigned', 'tabula-events-assigned')
//   workerScope: the path of the app's service-worker scope (the worker record's key)
//   pointsFallback: { min, max, step } when a round sends no points rule
//   readProfile(fetch) (optional): -> { state: 'in' | 'out' | 'unknown', profile }; the default is readProfile below
//   applyProfile(profile) (optional): the app's own path for a new signed-in state (Debate: js/account.js); it must
//       call client.sessionSeen(profile). Without it the client calls sessionSeen itself.
//   keptMeets(): the meet ids of the rounds the app keeps on the device
//   hidden(meetIds): content of these meets was just hidden (the app puts away or leaves a round on screen)
//   dropped(): a ballot left the outbox for good (the app deletes the copies the device must no longer keep)
//   resumed() (optional): the page came back from the back-forward cache
//   toast(text, { kind, key }): a short message; dismissToast(key) (optional): that message goes
//   statementDue(meetId) (optional): a ballot waits until the judge accepts the meet's statement, and My rounds is
//     closed: a message with a button to that meet's My rounds. The client ends it (dismissToast 'assigned-statement')
//   linked(meetId) (optional): a link exchange gave this device a token for the meet
//   reown(from, to, meetId) (optional): kept copies of that meet owned by from are owned by to now: a link for a meet
//     the account reached first moves the account's copies to the device;
//   live() (optional): false once the page may no longer write (it then sends nothing)
//   now(), win (optional: window-like { location, history, navigator, Notification, fetch, addEventListener,
//       document, crypto, setTimeout, clearTimeout, AbortSignal }; the real window by default)
import { meetIdOk, tokenOk, TEXT, TRY_AGAIN, roundsRequest, acceptRequest, checkInRequest, acceptOutcome, checkInOutcome, roundsOutcome,
  createOutbox, createPushQueue, createHideState, createLinkPage, meetsRequest, meetIdsFrom, meetHash, pastedLink, writeWorkerState,
  closeMeetNotifications, subscribePush, subscriptionKeyOk, pushTokenFrom, pushEndpoint, sessionMarkOf, sessionChanged, clearWorker, DEVICE_HEADER, meetKindsFrom, MARK_ACCOUNT, shortHash,
  meetsOpen, otherApp, handoffLink, otherAppMeet, handoffOutcome, handoffText, handoffRequest, queued, stoppedBySignin, stoppedByStatement, dayFrom, NO_DAY } from './assigned.js';

// The one profile route both apps read (GET /api/v1/me/profile, same origin): only a 401 is signed out; any other
// answer but a 200 with an object is unknown. -> { state, profile }
export async function readProfile(fetch) {
  const res = await fetch('/api/v1/me/profile', { credentials: 'same-origin', cache: 'no-store', headers: { accept: 'application/json' } });
  const body = res.status === 200 ? await res.json().catch(() => null) : null;
  return res.status === 200 && body && typeof body === 'object' && !Array.isArray(body) ? { state: 'in', profile: body } : res.status === 401 ? { state: 'out' } : { state: 'unknown' };
}
// For each meet that ended 2 days ago (outbox.meetsOver), the client's own keys forget it: its device token, its
// statement answer, its hide record, and the current meet when it is that one. -> true when a device token went.
// A stored value that is a plain object (a damaged or older record may hold anything).
const ASKING_MS = 20000; // a question with no answer after this time (a call waits 15 s) was cut off
const OPEN_ASK_MS = 60 * 60 * 1000; // how often a page may ask a server that has no assigned rounds yet
const plain = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
export function dropEndedMeets(store, keys, outbox) {
  let tokensGone = false;
  for (const meetId of outbox.meetsOver()) {
    // One damaged record never stops the sweep: the next meet, and the record prune, still run.
    try {
    for (const key of [keys.device, keys.accepted]) { const all = store.get(key, null); if (plain(all) && meetId in all) { delete all[meetId]; store.set(key, all); tokensGone = tokensGone || key === keys.device; } }
    const m = store.get(keys.meet, null);
    if (plain(m) && m.meetId === meetId) store.del(keys.meet);
    // Its hide record goes too (nothing of the meet is kept), so the record does not grow for ever.
    const h = store.get(keys.hidden, null);
    if (plain(h) && meetId in h) { delete h[meetId]; store.set(keys.hidden, h); }
    // Its push registration mark and its place in the account's meet list go too.
    const p = keys.push ? store.get(keys.push, null) : null;
    if (plain(p)) {
      const had = plain(p.registered) && meetId in p.registered;
      if (had) delete p.registered[meetId];
      const queue = Array.isArray(p.queue) ? p.queue : [];
      const kept = queue.filter((e) => !(e && e.kind === 'meet' && e.meetId === meetId)); // nor its queued calls
      if (had || kept.length !== queue.length) store.set(keys.push, { ...p, queue: kept });
    }
    const l = keys.listed ? store.get(keys.listed, null) : null;
    if (Array.isArray(l) && l.includes(meetId)) store.set(keys.listed, l.filter((x) => x !== meetId));
    } catch { /* this meet's keys stay as they are; the sweep goes on */ }
  }
  outbox.pruneMeets(); // only now: the meet record is what told the keys above that the meet is over
  return tokensGone;
}

// Push off on this device: the worker's record holds no device token and is pending, and the push subscription ends
// here (no request to the server), so no notice comes. Used with the switch off where push was used, and by Clear
// this device. The same in both apps. -> true.
export async function turnOffPush(scope, nav = globalThis.navigator) {
  await clearWorker(scope);
  try {
    const reg = nav && nav.serviceWorker ? await nav.serviceWorker.getRegistration() : null;
    const sub = reg && reg.pushManager ? await reg.pushManager.getSubscription() : null;
    if (sub) await sub.unsubscribe();
  } catch {}
  return true;
}

// With the switch off where push was used (the queue key is there): push off (turnOffPush), then the key goes, so
// later starts do not turn it off again. The same in both apps. -> true when it ran.
export function pushOffOnce(store, pushKey, scope, nav = globalThis.navigator) {
  if (store.get(pushKey, null) == null) return Promise.resolve(false);
  return turnOffPush(scope, nav).then(() => { store.del(pushKey); return true; });
}

// iPhone or iPad Safari outside the home-screen app: push needs the home-screen app there, so the link page offers to
// use the page here (no alerts) or copy the link. iPadOS Safari reports a Mac with touch.
export function homeScreenNeeded(w = globalThis) {
  const nav = w.navigator || {};
  const ios = /iPhone|iPad|iPod/.test(nav.userAgent || '') || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
  const standalone = nav.standalone === true || Boolean(w.matchMedia && w.matchMedia('(display-mode: standalone)').matches);
  return ios && !standalone;
}

export function createAssignedClient(env) {
  const w = env.win || globalThis;
  const read = env.readProfile || readProfile;
  const store = env.store, K = env.keys;
  const live = () => (env.live ? env.live() : true);
  // The one gate for every send of the outbox and the push queue: the switch on, and a page that may still write.
  const active = () => Boolean(env.on) && live();
  const net = (url, init) => w.fetch(url, { ...init, signal: w.AbortSignal && w.AbortSignal.timeout ? w.AbortSignal.timeout(15000) : undefined });
  const meet = () => { const m = store.get(K.meet, null); return m && meetIdOk(m.meetId) ? m.meetId : null; };
  // What a link left for a meet: { token, row }, the token and its judge row (row_mark, or null) in ONE stored value, so no
  // page ever reads a new token with an old judge. An older store holds the token alone, and the row in the meet record.
  const links = () => { const v = store.get(K.device, null); return plain(v) ? v : {}; };
  const linkOf = (meetId, all = links()) => {
    const v = Object.prototype.hasOwnProperty.call(all, meetId) ? all[meetId] : null, one = plain(v), t = one ? v.token : v;
    return tokenOk(t) ? { token: t, row: one ? (typeof v.row === 'string' && v.row) || null : outbox.meetRow(meetId) } : null;
  };
  const token = (meetId) => { const l = linkOf(meetId); return l ? l.token : ''; };
  const devices = () => { const all = links(), out = {}; for (const m of Object.keys(all)) { const l = linkOf(m, all); if (l) out[m] = l.token; } return out; }; // { [meetId]: token }
  // Every meet this device holds something for: the current one, those with a device token, those of kept rounds.
  const listedMeets = () => { const v = K.listed ? store.get(K.listed, null) : null; return Array.isArray(v) ? v.filter(meetIdOk) : []; };
  const allMeets = () => [...new Set([meet(), ...Object.keys(devices()), ...(env.keptMeets() || []), ...listedMeets(),
    ...Object.values(store.get(K.outbox, null) || {}).map((x) => x && x.meetId)].filter(meetIdOk))];
  // Assigned rounds are open here once the server answered for them. Until then, and with no link and nothing of a meet
  // here, the app shows no My rounds and calls nothing but askOpen. (No K.open: open.)
  // K.open, kept on the device: { open: true, at, owed? } the server has them (owed: a signed-in account's meets were not
  // listed since, see sessionSeen); { open: false, at } it does not; { open: false, at, asking: true } a page asks now.
  // held: the same in memory, for a device that cannot save. The write is quiet: a judge needs no word about it.
  let held = null, failedAt = -Infinity;
  const openRec = () => {
    if (!K.open) return { open: true };
    const v = store.get(K.open, null), s = plain(v) ? v : null;
    if (s && s.open === true) held = s; // it stays when the stored data goes ("Clear this device")
    return held && (!s || (held.open === true && s.open !== true)) ? held : s || {};
  };
  function noteOpen(rec) { held = rec; if (env.keep) env.keep(K.open, rec); else store.set(K.open, rec); }
  const isOpen = () => { if (K.open && openRec().open !== true) noteOpen({ open: true, at: env.now(), owed: true }); };
  // A page that lost its writer reads nothing: it loads again before the judge uses it.
  const shown = () => active() && (openRec().open === true || Boolean(link) || allMeets().length > 0);
  // One light question, at most once an hour for all pages of the device, and none while offline. -> open?
  // now: the judge did something that needs the answer. look: the page only shows again, so a server that does not answer
  // is asked at most once a minute.
  let asking = null, askTimer = null;
  function askOpen({ now = false, look = false } = {}) {
    if (!active()) return Promise.resolve(false);
    const rec = openRec(), t = env.now(), age = t >= rec.at ? t - rec.at : Infinity;
    if (rec.open === true) return Promise.resolve(true);
    if (asking) return asking;
    if (w.navigator && w.navigator.onLine === false) return Promise.resolve(false);
    if (!now && rec.asking && age < ASKING_MS) { // another page asks, or it was closed before its answer: then this one asks
      if (askTimer == null) askTimer = w.setTimeout(() => { askTimer = null; if (!started) wake(); }, ASKING_MS - age);
      return Promise.resolve(false);
    }
    if (!now && ((!rec.asking && age < OPEN_ASK_MS) || (look && t >= failedAt && t - failedAt < 60000))) return Promise.resolve(false);
    noteOpen({ open: false, at: t, asking: true }); // before the call: another page does not ask too
    return (asking = (async () => {
      const req = meetsRequest([]), r = await getJson({ url: req.url, init: { ...req.init, priority: 'low' } });
      if (!live()) return false;
      const open = meetsOpen(r.status, r.body);
      if (open === true) isOpen();
      else if (openRec().open === true) { /* another page or call got its answer first: that one stays */ }
      else if (open === false) noteOpen({ open: false, at: env.now() });
      else { held = null; store.del(K.open); failedAt = env.now(); } // no answer: asked again at the next start
      return openRec().open === true;
    })().finally(() => { asking = null; }));
  }
  // The server opened while a page was there: it starts as at a page start.
  const wake = (o = { look: true }) => { askOpen(o).then((open) => { if (open && live()) { tell(); start(); } }); };
  const sessionRec = () => store.get(K.session, null) || {};
  const lastMark = () => sessionRec().mark;
  // The owner of what the device makes for a meet (a ballot, a draft, a round on screen). A meet reached by a link (this
  // device holds its device token) is that link's: "device:<meet id>:<link key>" (below), the same whoever signs in or out. Any other
  // meet is the signed-in account's: its session mark. Signed out, or an unknown session (no account_mark), a meet
  // with no device token has no owner here: nothing of it shows, is made or goes. Another owner's never shows, and is
  // never reused or sent.
  const account = () => { const m = lastMark(); return typeof m === 'string' && m.startsWith(MARK_ACCOUNT) ? m : null; };
  const isDevice = (by) => typeof by === 'string' && by.startsWith('device:');
  // A link meet's owner is the link's own: its judge row (row_mark) when the server sent one, else its device token
  // (a hash). Another judge's link for the same meet on this device is another owner: it never sees or sends these.
  const linkOwner = (meetId, l) => 'device:' + meetId + ':' + (l.row ? 'r' + l.row : 't' + shortHash(l.token));
  const ownerFor = (meetId) => {
    const l = linkOf(meetId);
    return l ? linkOwner(meetId, l) : account();
  };
  const signedIn = () => String(lastMark() || '').startsWith('in:');
  const listeners = new Set();
  const tell = () => { listeners.forEach((fn) => { try { fn(); } catch {} }); dueLine(); };
  const hide = createHideState({ store, key: K.hidden });
  const permission = () => (typeof w.Notification === 'undefined' ? 'denied' : w.Notification.permission);
  const swReg = () => (w.navigator && w.navigator.serviceWorker ? w.navigator.serviceWorker.getRegistration().catch(() => null) : Promise.resolve(null));
  const closeNotices = (meetIds) => swReg().then((reg) => closeMeetNotifications(reg, meetIds)).catch(() => 0);
  const lock = (name) => (fn) => (w.navigator && w.navigator.locks ? w.navigator.locks.request(env.lockPrefix + '-' + name, fn) : fn());
  const newId = () => (w.crypto && w.crypto.randomUUID ? w.crypto.randomUUID() : String(env.now()) + Math.random().toString(16).slice(2));

  // The state the app draws. pushToken: core/assigned.js pushTokenFrom. sessionOk: the last live profile answer said
  // signed in. gen counts returns from the back-forward cache: an answer to a call sent before one is not shown (a
  // session change is seen from the stored mark, also when another open page wrote it).
  // roundsSeq: the number (outbox.nextSeq) of the call for the list on screen; each round copy keeps it (listSeq).
  // loading: a list call is out (a load asked for meanwhile runs once more after it); waiting: a session check before a
  // list runs (busy() is true for both, so Open waits for the newer list).
  let roundsSeq = null, loadAgain = false, loading = false, waiting = 0;
  let rounds = null, roundsMeet = null, statement = null, message = '', note = '', busy = false; // roundsMeet: whose list
  // listBy, listMeet: the owner (ownerFor) and the meet the list or the statement on screen was asked for; listAt: when. Free
  // to go and standby show only with that list, for that meet and to that owner.
  let day = NO_DAY, listBy = null, listMeet = null, listAt = -Infinity;
  // unsent: with "free to go", a ballot of this judge has not gone yet (the judge reads that first).
  const dayNow = () => { const d = rounds && !statement && listMeet === meet() && listBy && listBy === ownerFor(listMeet) ? day : NO_DAY; return d.freeToGo && ballotWaits() ? { ...d, unsent: true } : d; };
  // cuts: how often the old "free to go" was ended with no answer yet (the list opens, the page shows again). An answer to a
  // call sent before the last cut is an old one too: its "free to go" does not count.
  let cuts = 0;
  function cutFree() { cuts++; if (day.freeToGo) { day = { ...day, freeToGo: false }; tell(); } }
  // The list or the statement asked for by (an owner) is not this device's any more: another page opened another link for the
  // meet, the link ended, or the account left. All of it goes, and the judge reads why.
  function loseList(by) {
    rounds = null; roundsMeet = null; statement = null; day = NO_DAY; listBy = null; listMeet = null; note = ''; others = othersDone = 0; kinds = null; dropOther();
    message = token(meet()) ? TEXT.listChanged : isDevice(by) ? TEXT.linkEnded : account() ? '' : TEXT.signin;
  }
  // What is on screen against the owner and the meet as they are now. A list of another meet goes with no message.
  function checkList() {
    if (!listBy || !(rounds || statement)) return;
    if (listMeet !== meet()) { const said = message; loseList(listBy); message = said; } else if (listBy !== ownerFor(listMeet)) loseList(listBy);
  }
  // The other app (otherApp): the rounds of the other kind in the list, the meet's kinds as the server last said, a call
  // out for a link (opening), its message, and its number (a call the judge left behind opens nothing).
  // seenKinds: the kinds of each meet from GET /meets, for a list answer that does not say.
  let others = 0, othersDone = 0, kinds = null, seenKinds = {}, opening = false, otherMsg = '', otherCall = 0, findCall = 0;
  let link = null, linkMsg = ''; // the link page: the token lives only in link, in memory
  // resets counts Clear this device only (gen counts it too).
  let pushToken = null, canPush = false, sessionOk = false, gen = 0, resets = 0;
  // The worker record's session: the last answered check (no answer keeps it; an "out" answer clears it), for the mark
  // it was made with (recordMark): with another mark stored now (this page or another one), the record says no session.
  let recordOk = false, recordAt = 0, recordMark = null;
  // adopted: the push token came from the existing subscription with no key check (adoptSubscription); the first meet
  // of this app's kind still runs the full check, and per-meet calls wait for it (holdMeets).
  // oldKeyEndpoint: an adopted endpoint dropped for its old key (not adopted again on this page).
  let subscribing = null, adopted = false, oldKeyEndpoint = '';
  let liveMark = null; // the stored mark as this page's last live check left it (a new one: waiting ballots may go)

  // ---------- hide and show ----------
  // A session change hides the cached content of every meet with no device token here; a gated answer for one meet
  // hides that meet's. Shown meet
  // notifications close too. Only a later call that returns content shows it again (load).
  let hides = 0; // how many times this page hid a meet (listBack)
  // free: the answer that hides them said "free to go" (the page may have to load again: it asks once more then).
  function hideMeets(meetIds, free = false) {
    if (!meetIds.length) return;
    hides++;
    hide.hideMeets(meetIds);
    if (meetIds.includes(meet())) { rounds = null; statement = null; message = ''; note = ''; others = othersDone = 0; kinds = null; dropOther(); } // nothing of it stays on screen
    closeNotices(meetIds);
    env.hidden(meetIds, free);
    tell();
  }

  // ---------- the outbox and the push queue ----------
  // The outbox is made with the switch on or off: off, it never sends (no flush, no listener); the app's sweep reads it.
  const outbox = createOutbox({
    store, key: K.outbox, meetsKey: K.meets, fetch: net, now: env.now, kind: env.kind,
    // A ballot of the device goes with the meet's device token; an account's with the session alone (the device may
    // hold another judge's token for the same meet).
    // Asked just before the send: the token and its judge come from one read, and only this judge's ballot gets the token.
    deviceToken: (meetId, item) => { const l = linkOf(meetId); return l && item && item.owner === linkOwner(meetId, l) ? l.token : ''; },
    online: () => !w.navigator || w.navigator.onLine !== false, random: Math.random,
    setTimer: (fn, ms) => w.setTimeout(fn, ms), clearTimer: (id) => w.clearTimeout(id), newId,
    changed: tell, copies: env.copies,
    askList: (item) => { if (item.meetId === meet() && item.owner === ownerFor(item.meetId)) load(); },
    dropped: () => env.dropped(), // lock + receipt, 2 days after the meet, or stopped for good: every copy goes
    stopped: (item) => env.toast(item.errorText || TEXT.refused, { kind: 'error' }), // the row is refused: the server's text
    statementDue,
    gated: (meetId) => hideMeets([meetId]), // 403 not_available for a ballot is a gated answer for its meet
    lock: lock('outbox'), active,
    // Only this account's ballots and those of a device token go now; another account's wait until it signs in again.
    // An account's ballot goes only after a live check (refresh, just before each send; a check of the last 5 seconds
    // is used again) said this account: the cookie may be another account's while the stored mark is still the old
    // one (a sign-in on another page of the site); the check moves the mark first. With no answer it waits.
    // A device ballot goes only with its own link's token (another link's ballots wait on the device until expiry).
    // liveMark: the mark this page's own last check saw; another page's new mark is not this page's check.
    canSend: (x) => (isDevice(x.owner) ? x.owner === ownerFor(x.meetId) : sessionOk && liveMark === lastMark() && Boolean(x.owner) && x.owner === account()),
    refresh: (due) => (due.some((x) => !isDevice(x.owner)) ? recentCheck() : null),
    // Before a refusal of an account's ballot is taken for good: a fresh check that the session is still its owner's.
    confirm: async (x) => { if (isDevice(x.owner)) return true; await freshCheck(); if (noAnswer) { if (retryTimer != null) { w.clearTimeout(retryTimer); retryTimer = null; } checkAfter(60000); } return sessionOk && x.owner === account(); }, // no answer: the ballot waits, and the check runs again in a minute (not in the 5 s of another waiting ballot)
    mark: () => lastMark(),
    tokenDead: dropToken,
  });
  // A ballot came back because the judge must accept the statement (nothing was stored). An answer that comes after the
  // Accept of that same version sends the ballot once more by itself, one time per ballot and version (never a loop).
  const againFor = new Set();
  function statementDue(item, st) {
    const id = item.meetId, by = ownerFor(id);
    if (!live() || item.owner !== by) return;
    const key = st ? [item.id, item.rev, st.version].join(' ') : '';
    if (st && (store.get(K.accepted, null) || {})[id] === st.version && !againFor.has(key)) { againFor.add(key); outbox.release((x) => x.id === item.id && stoppedByStatement(x)); return; }
    if (st && !link && meet() === id) { statement = st; listBy = by; listMeet = id; day = NO_DAY; tell(); }
  }
  // The message that a ballot waits for a statement, with a button to its meet. It follows from what is on the device and
  // on screen, at each change: there while such a ballot of this judge waits and My rounds is closed. My rounds shows
  // the statement itself, so the message never covers Accept; when it closes and a ballot still waits, it comes back.
  // One meet at a time, the newest first (the judge may have closed the message of an older one); the others follow.
  let dueUp = '', dueHeld = []; // the meet of the message on screen; the meets that waited at the last look
  function dueLine() {
    if (!env.on || !env.statementDue) return;
    const held = live() && !(env.listShown && env.listShown()) ? Object.values(outbox.items()).filter((x) => stoppedByStatement(x) && x.owner === ownerFor(x.meetId)).map((x) => x.meetId) : [];
    const fresh = held.find((m) => !dueHeld.includes(m));
    dueHeld = held;
    const next = fresh || (held.includes(dueUp) ? dueUp : held[0] || '');
    if (next === dueUp) return;
    if (dueUp && env.dismissToast) env.dismissToast('assigned-statement');
    dueUp = next;
    if (next) env.statementDue(next);
  }
  // The judge accepted (here, on another page or in the other app): this judge's ballots of the meet go again.
  const statementDone = (meetId, by) => outbox.release((x) => stoppedByStatement(x) && x.meetId === meetId && x.owner === by);
  // 401 device_invalid: the meet's device token is dead (revoked or replaced). It goes from the device, the worker's
  // record and GET /meets; the link's own work stays on the device (its owner names the old token) until the meet ends.
  // sent: the token the call went with. A late answer for an old one never takes the new link's away. -> dropped?
  let ended = null; // the meet whose "link has ended" message may be on screen: a new link for it ends the message
  function linkWorks() { if (ended && token(ended)) { ended = null; if (env.dismissToast) env.dismissToast('assigned-ended'); } }
  function dropToken(meetId, sent) {
    const all = links();
    if (!sent || token(meetId) !== sent) return false;
    delete all[meetId]; store.set(K.device, all);
    if (meetId === listMeet) day = NO_DAY; // gone for good, also when the same judge gets a new link
    // Its queued push calls and its registration mark go too: they would go with no token now.
    const p = store.get(K.push, null);
    if (p && typeof p === 'object' && !Array.isArray(p)) {
      const queue = Array.isArray(p.queue) ? p.queue.filter((e) => !(e && e.kind === 'meet' && e.meetId === meetId)) : [];
      const registered = p.registered && typeof p.registered === 'object' ? { ...p.registered } : {};
      delete registered[meetId];
      store.set(K.push, { ...p, queue, registered });
    }
    // Not while a new link for the meet waits for Continue: the judge has what the message asks for.
    if (!(link && link.meetId === meetId)) { ended = meetId; env.toast(TEXT.linkEnded, { kind: 'error', key: 'assigned-ended' }); }
    worker(); tell(); // its list stays until the next load (checkList), with the line of a ballot that still waits (other)
    return true;
  }
  // What the service worker reads before it shows a push. With the switch off the record (if push was ever used
  // here) holds nothing, so no old device token stays in it; a device that never used the feature gets no record.
  function worker() {
    if (!env.on) return pushOffOnce(store, K.push, env.workerScope, w.navigator);
    if (!live()) return Promise.resolve(false); // a page that lost the right to write never writes its old session there
    return writeWorkerState({ pending: pushQ.pending(), signedIn: signedIn(), sessionOk: recordOk && recordMark === lastMark(), checkedAt: recordMark === lastMark() ? recordAt : 0, devices: devices() }, env.workerScope);
  }
  // Push registration: intents in a durable queue, sent with the refreshed session, the push token and each meet's own
  // device token as they are at send time.
  const pushQ = createPushQueue({
    store, key: K.push, fetch: net, pushToken: () => pushToken, deviceToken: token,
    refresh: () => recentCheck(), sessionMark: () => lastMark() || 'out', changed: () => worker(),
    canSend: (e) => outbox.isMine(e.meetId) && ownedNow(e.meetId), // the owner rule again at send time
    tokenDead: dropToken,
    now: () => env.now(), // the clock for a refused retire's 30 days
    setTimer: (fn, ms) => w.setTimeout(fn, ms), clearTimer: (id) => w.clearTimeout(id), lock: lock('push'), active,
    holdMeets: () => adopted, // per-meet calls wait until an adopted token had its key check (ensurePush)
  });

  // Push is registered only for a meet the server said is of this app's kind (GET /meets or a list: kinds), so one
  // notice never comes twice. The device subscribes to push only once it holds such a meet.
  // Only a meet with an owner now: a device token here, or the signed-in account's own (GET /meets listed it with this
  // session). A meet kept from another account, or held with no owner, is never registered.
  const ownedNow = (m) => Boolean(token(m)) || (Boolean(account()) && listedMeets().includes(m));
  const mineOnly = (meetIds) => (meetIds || []).filter((m) => outbox.isMine(m) && ownedNow(m));
  function pushMeets(meetIds) {
    const mine = mineOnly(meetIds);
    if (!mine.length) return;
    // With an adopted token, the calls wait for the key check (ensurePush sends them with the token it keeps).
    if (adopted) { mine.forEach((m) => pushQ.add({ kind: 'meet', meetId: m })); ensurePush(); return; }
    pushQ.meets(mine);
    if (!pushToken) ensurePush();
  }
  // A meet-free call waits with no push token in memory (no meet of this app's kind here, so none was taken): the
  // device's existing subscription is read (no subscribe, no ask), so the call can go. With none, nothing is sent.
  async function adoptSubscription() {
    if (pushToken || !active() || !pushQ.state().queue.some((x) => x.kind === 'free')) return;
    const g = gen; // a reset or a return from the back-forward cache while this waits: nothing is taken
    try {
      const reg = await swReg();
      const sub = reg && reg.pushManager ? await reg.pushManager.getSubscription() : null;
      const t = sub ? pushTokenFrom(sub) : null;
      if (!t || pushToken || !active() || g !== gen || pushEndpoint(t) === oldKeyEndpoint) return; // not one dropped for its key
      pushToken = t; adopted = true;
      pushQ.checkToken(mineOnly(allMeets()), { signedIn: signedIn() });
      pushQ.flush();
    } catch { /* no push here: the call waits */ }
  }
  // The device's subscription endpoint now ('' with none; null when it cannot be read).
  async function endpointNow(reg) { try { const s = reg && reg.pushManager ? await reg.pushManager.getSubscription() : null; return s ? pushEndpoint(pushTokenFrom(s)) : ''; } catch { return null; } }
  // A wait ended after a change (gen): its token is not taken. Only after Clear this device (resets), and only when the
  // wait made a new subscription (not the one the device had before), that subscription ends again (nobody keeps it).
  // Not when a newer run is out (newer) or this page took that endpoint since: a newer start after the clear may get the
  // same subscription.
  function dropFresh(reg, r, before, t, newer) {
    if (r === resets || newer || !t || before === null || pushEndpoint(t) === before || (pushToken && pushEndpoint(pushToken) === pushEndpoint(t))) return;
    try { const pm = reg && reg.pushManager; if (pm) pm.getSubscription().then((s) => s && pushEndpoint(pushTokenFrom(s)) === pushEndpoint(t) && s.unsubscribe()).catch(() => {}); } catch { /* nothing to end */ }
  }
  const DAY_MS = 24 * 60 * 60 * 1000; // every held meet is registered again at least this often
  // The device's push subscription, or a new one when the person already allowed alerts (never an ask): only when the
  // device holds a meet of this app's kind. Then the queue goes. A wait cut short by a back-forward return (nothing on
  // the device changed) runs again once it ends.
  function ensurePush() {
    if ((pushToken && !adopted) || !active()) return Promise.resolve(pushToken);
    if (!subscribing) { let redo = false; const q = subscribing = (async () => {
      if (!mineOnly(allMeets()).length) return null;
      const g = gen, r = resets; // a reset (Clear this device) or a back-forward return while this waits: dropped
      const reg = await swReg();
      canPush = Boolean(reg && reg.pushManager);
      if (!canPush || g !== gen) { redo = canPush && r === resets; return null; }
      const before = await endpointNow(reg);
      if (g !== gen) { redo = r === resets; return null; }
      const t = await subscribePush({ reg, fetch: net, permission, ask: null });
      if (g !== gen) { redo = r === resets; dropFresh(reg, r, before, t, subscribing != null && subscribing !== q); return null; } // a subscription made for a cleared device does not stay
      if (!active()) return null; // the page went stale while it waited: it keeps and queues nothing
      if (!t && adopted) { // no better token: the adopted one stays, unless the device no longer has it or it has an old key
        const still = reg.pushManager ? await reg.pushManager.getSubscription().catch(() => null) : null;
        const drop = !still || (await subscriptionKeyOk(still, net)) === false;
        if (g !== gen) { redo = r === resets; return null; } // changed meanwhile: a newer token here is not touched
        if (drop) { oldKeyEndpoint = pushEndpoint(pushToken); pushToken = null; } // not adopted again (adoptSubscription)
        adopted = false; // checked as far as it can be now: not again for each call
        if (pushToken) pushQ.flush();
        tell();
        return pushToken;
      }
      pushToken = t; adopted = false;
      // Also with no token now: an endpoint the browser dropped is retired.
      pushQ.checkToken(mineOnly(allMeets()), { signedIn: signedIn() });
      if (pushToken) pushQ.flush();
      tell();
      return pushToken;
    })().finally(() => { if (subscribing === q) { subscribing = null; if (redo) ensurePush(); } }); } // a reset drops it at once (a new one may start)
    return subscribing;
  }

  // ---------- the session ----------
  // Every fresh answer about the signed-in account comes here (Debate: js/account.js applyProfile; also the live check
  // below). A change of the signed-in state (sign-in, sign-out, another account) hides every meet's cached content,
  // closes shown meet notifications, frees held ballots, and registers push again: the meet-free call first, then each
  // meet (after a sign-in also every meet GET /meets lists with the new session). A profile edit of the same account
  // (the same account_mark) is not a change; a signed-in answer with no account_mark is (an unknown session). With the
  // switch off the hide still happens, and nothing is sent.
  let looked = false;
  const changedFrom = (profile) => sessionChanged(lastMark(), profile);
  function sessionSeen(profile) {
    if (!live()) return false; // a page that lost the right to write writes nothing (the writer page sees it too)
    const mark = sessionMarkOf(profile);
    const was = lastMark();
    // With the switch off, a device that holds nothing of the feature keeps no mark either.
    // The same while assigned rounds are not open here (shown).
    if (!shown() && was === undefined && !allMeets().length && !hide.hiddenMeets().length) return false;
    const changed = changedFrom(profile);
    if (changed || was !== mark) store.set(K.session, { mark });
    // A new mark: no live session counts until a check sees it (a live check sets it again right after this call), so
    // no account ballot goes on an older check's word (the app's own profile call may be a late one).
    if (was !== mark) { sessionOk = false; liveMark = null; checkedLast = -Infinity; recordOk = false; recordAt = 0; recordMark = null; }
    worker();
    // First sight on this device, signed in to an account: its meets and the meet-free call, as after a sign-in.
    // A list the page could not load yet (no owner before this answer) loads now.
    // The same once after the server opened (owed), whatever mark is kept from before: until its list came, once a page.
    const owes = Boolean(K.open) && openRec().owed === true && !looked && !changed;
    if ((was === undefined || owes) && shown() && account()) { looked = true; pushQ.changedSession(mineOnly(allMeets())); adoptSubscription(); meetsCall({ hideMissing: false }); if (meet() && !rounds && !statement) load(); }
    if (!changed) return false;
    // Only meets with no device token here hide: a link meet is the device's, the same whoever signs in or out.
    const held = allMeets().filter((m) => !token(m));
    if (K.listed) store.del(K.listed); // the old account's meets
    hideMeets(held);
    closeNotices(null);
    if (!shown()) return true;
    outbox.release(); // held ballots go again with the new session
    pushQ.changedSession(mineOnly(Object.keys(devices())));
    adoptSubscription();
    if (profile) meetsCall({ hideMissing: false });
    return true;
  }
  // One light live check of the session: at each start, when the page shows again (at least 5 seconds apart), back
  // from the back-forward cache, before a ballot of an account goes and before a push registration (recentCheck: a
  // check of the last 5 seconds is used again), and before a refusal of an account's ballot is taken for good.
  // sessionOk comes only from here. No answer (offline, a server error): sessionOk is false and, while a ballot of
  // an account waits, the check runs again later (5 s, doubling up to 5 min).
  let checking = null, checkedLast = -Infinity, noAnswer = false, retryMs = 0, retryTimer = null, owed = false;
  // A check of the last 5 seconds is used again; when that one had no answer, the next check is set for later.
  function recentCheck() {
    if (checking || env.now() - checkedLast >= 5000) return liveCheck();
    if (noAnswer) checkLater();
    return null;
  }
  const accountWaiting = () => Object.values(outbox.items()).some((x) => x && x.status === 'waiting' && !isDevice(x.owner));
  function checkLater() {
    if (!env.on || retryTimer != null || !accountWaiting()) return;
    retryMs = Math.min(300000, retryMs ? retryMs * 2 : 5000);
    checkAfter(retryMs);
  }
  function checkAfter(ms) { if (retryTimer == null) retryTimer = w.setTimeout(() => { retryTimer = null; liveCheck(); }, ms); }
  // A check already out may be from before now: it is waited for, then a new one runs.
  async function freshCheck() { if (checking) await checking; await liveCheck(); }
  function liveCheck() {
    if (!live()) return Promise.resolve(); // a page that lost the right to write checks and writes nothing
    if (checking) return checking;
    checking = (async () => {
      const sentMark = lastMark(), sentGen = gen;
      let out;
      try { out = await read(net); } catch { out = { state: 'unknown' }; }
      // The session changed while the check was out (another page wrote a new mark), or the page went stale: the
      // answer may be the old session's. It is dropped, nothing counts as checked, and the next check runs afresh.
      if (lastMark() !== sentMark || gen !== sentGen || !live()) { sessionOk = false; liveMark = null; checkedLast = -Infinity; owed = true; return; }
      checkedLast = env.now();
      noAnswer = out.state === 'unknown';
      // No answer: no account ballot goes (sessionOk false), but the worker record keeps the last answered check (the
      // 12-hour window still bounds it), so one failed check does not turn every notice into the neutral line.
      if (noAnswer) { sessionOk = false; liveMark = null; worker(); checkLater(); return; }
      retryMs = 0;
      if (retryTimer != null) { w.clearTimeout(retryTimer); retryTimer = null; }
      const profile = out.state === 'in' ? out.profile : null;
      // The app's own path (or sessionSeen) first: a new mark there closes the gate; this check opens it after.
      if (changedFrom(profile) && env.applyProfile) { try { env.applyProfile(profile); } catch { /* the line below takes the mark */ } } else sessionSeen(profile);
      // The app's own path must have taken the new mark; if it did not (it failed, or skipped it), take it here.
      if (lastMark() !== sessionMarkOf(profile)) sessionSeen(profile);
      sessionOk = out.state === 'in';
      recordOk = sessionOk; recordAt = sessionOk ? env.now() : 0; recordMark = lastMark();
      checkedLast = env.now(); // this check saw the new mark (sessionSeen cleared the time for an older check's word)
      const was = liveMark;
      liveMark = lastMark() || null;
      worker(); // the record holds this check's sessionOk
      if (env.on && sessionOk && was !== liveMark) outbox.flush(); // this account's waiting ballots may go now
    })().finally(() => {
      checking = null;
      // A dropped answer owes a fresh check (else an account's ballots would wait for the next page event).
      if (owed) { owed = false; if (env.on && live()) liveCheck(); }
    });
    return checking;
  }
  // GET /api/v1/meets with every device token: registers any meet not yet registered with this session and push token,
  // and hides a meet the device holds that the answer leaves out (a gated answer).
  async function getJson(req) {
    try { const res = await net(req.url, req.init); return { status: res.status, body: await res.json().catch(() => null) }; }
    catch { return { status: 0, body: null }; }
  }
  let meetsCalls = 0;
  async function meetsCall({ hideMissing = true } = {}) {
    if (!active()) return null;
    meetsCalls++;
    const all = devices(), cur = meet();
    const req = meetsRequest([cur && all[cur], ...Object.values(all)]); // the current meet's token first
    const sentTokens = String(req.init.headers[DEVICE_HEADER] || '').split(',').filter(Boolean);
    const sent = gen, sentMark = lastMark();
    const r = await getJson(req);
    // The session changed while the call was out (here or in another page): its answer is the old session's.
    if (sent !== gen || sentMark !== lastMark() || !live()) return null;
    if (meetsOpen(r.status, r.body) === true) isOpen();
    const listedIds = meetIdsFrom(r.status, r.body);
    if (!listedIds) return null;
    const over = new Set(outbox.meetsOver()); // an ended meet the server still lists does not come back here
    const ids = listedIds.filter((m) => !over.has(m));
    // The kinds each meet holds: push is registered for a meet of this app's kind, even before any round (unknown: none).
    const kindsOf = meetKindsFrom(r.status, r.body) || {};
    seenKinds = kindsOf;
    for (const m of Object.keys(kindsOf).filter((x) => !over.has(x))) { if (kindsOf[m]) outbox.setMeetMine(m, kindsOf[m].includes(env.kind)); outbox.setMeetSeen(m); } // seen: still listed
    // The account's meets (a tapped notice can open one): the answer is this account's (the mark did not change).
    // signed_in: the server used a session for this answer. Only then are its meets the account's, and only then can a
    // held account meet it leaves out be gated (an expired cookie must not hide every account meet).
    const answeredSignedIn = Boolean(r.body && r.body.signed_in === true);
    if (K.listed && account() && answeredSignedIn) store.set(K.listed, ids);
    if (K.open && account() && answeredSignedIn && openRec().owed) noteOpen({ open: true, at: openRec().at });
    pushMeets(pushQ.unregistered(ids));
    // Hidden as gated: a meet left out whose token was sent; when signed in, also a held meet with no token here.
    // A meet whose token changed while the call was out (a link exchange) is not judged by this answer.
    const asked = (m) => devices()[m] === all[m] && (sentTokens.includes(all[m]) || (answeredSignedIn && !all[m]));
    if (hideMissing) hideMeets(allMeets().filter((m) => !ids.includes(m) && asked(m)));
    return ids;
  }

  // ---------- alerts ----------
  // "Turn on alerts" on My rounds: only on the person's tap is permission asked. Then every meet is registered (with
  // the meet-free call first when signed in).
  const alertsOffer = () => active() && canPush && (!pushToken || adopted) && permission() !== 'denied' && Boolean(meet()) && mineOnly(allMeets()).length > 0;
  async function turnOnAlerts() {
    if (!alertsOffer() || busy) return;
    // The ask starts at once, inside the tap (some browsers refuse an ask that comes after other waits).
    const asked = permission() === 'default' ? w.Notification.requestPermission() : null;
    const g = gen, r = resets, reg = await swReg(), before = await endpointNow(reg);
    // Changed meanwhile: nothing is taken (after a clear, nothing stays). After a back-forward return only, the push
    // setup runs again for every meet (the person may have allowed alerts by now).
    const cut = () => { if (r === resets) pushMeets(allMeets()); tell(); };
    if (g !== gen) { cut(); return; } // nothing is asked of the browser
    const t = await subscribePush({ reg, fetch: net, permission, ask: asked ? () => asked : null });
    if (g !== gen) { dropFresh(reg, r, before, t, Boolean(subscribing)); cut(); return; }
    if (!active()) return; // the page went stale while it waited
    if (t) {
      pushToken = t; adopted = false; pushQ.checkToken(mineOnly(allMeets()), { signedIn: signedIn() });
      if (sessionOk) pushQ.changedSession(mineOnly(allMeets())); else pushMeets(allMeets());
      note = TEXT.alertsOn; message = '';
    } else message = permission() === 'denied' ? TEXT.alertsBlocked : TEXT.alertsFailed;
    tell();
  }

  // ---------- the link page ----------
  // The app has already moved the address to #/meet/<meet id>. Nothing is sent until the judge taps Continue.
  function startLink(l) { if (!env.on) return; findCall++; dropOther(); if (link) link.drop(); link = createLinkPage({ meetId: l.meetId, token: l.token, fetch: net }); linkMsg = ''; tell(); }
  // look: a link the judge puts away leaves My rounds, when the server has assigned rounds.
  function dropLink(look = true) { const had = Boolean(link); if (link) link.drop(); link = null; linkMsg = ''; tell(); if (had && look && !shown()) wake({ now: true }); }
  // exchanging: Continue was pressed, until its list is here. A notice tapped meanwhile waits for it (linkCall), so the
  // pressed Continue always makes its call; only the judge's own close drops the link.
  let exchanging = null;
  function continueLink() {
    if (!link || busy || !active()) return Promise.resolve(); // a page that may no longer write does not use up the one-time link
    const p = exchangeLink().finally(() => { if (exchanging === p) exchanging = null; });
    return (exchanging = p);
  }
  async function exchangeLink() {
    busy = true; linkMsg = ''; tell();
    const l = link;
    // A fresh check first: same_account speaks of the cookie that goes with the exchange, and the stored mark may lag
    // it (a sign-in on another site page). Work moves only when that check saw an account and nothing changed since.
    if (checking) await checking;
    await liveCheck();
    if (!active() || link !== l) { idle(); tell(); return; } // stale since the check, or the link was dropped: no exchange
    const sentMark = lastMark(), sentGen = gen, sentAccount = sessionOk ? account() : null, hadToken = Boolean(token(l.meetId));
    const out = await l.exchange();
    idle();
    if (!out) { tell(); return; }
    // Another link may have been opened while this call was out: it stays on screen.
    const newer = Boolean(link && link !== l);
    if (!live()) { link = null; tell(); return; } // a page that lost the right to write stores nothing
    if (out.token) {
      // The account's work for the meet moves to the device only when the server says the link is that account's own
      // (same_account), and the session is still the one the exchange went with. Else it stays the account's: another
      // judge's link on a shared device never takes it.
      const same = sentMark === lastMark() && sentGen === gen;
      // The server echoes the session's account_mark with same_account: it must be this page's live account too.
      const echoed = out.accountMark ? MARK_ACCOUNT + shortHash(out.accountMark) : null;
      const from = out.sameAccount && same && !hadToken && echoed && echoed === sentAccount ? sentAccount : null;
      // from: that account, noted with the token in one write (movedFrom below). Every link has its own note or none.
      store.set(K.device, { ...links(), [l.meetId]: { token: out.token, row: out.rowMark || null, ...(from ? { from } : {}) } }); // one write: this token's judge row (or none), never an old token's
      outbox.setMeetSeen(l.meetId); // the 30-day keep starts now, also when no list ever loads
      // The meet is the device's now: what the account made for it (a draft, a ballot) moves with it, so the judge
      // keeps it and a fix goes with the same ballot id.
      if (from) { const to = ownerFor(l.meetId); outbox.reown(from, to, l.meetId); if (env.reown) env.reown(from, to, l.meetId); }
      store.set(K.meet, { meetId: l.meetId });
      if (!newer) link = null;
      linkWorks();
      worker();
      outbox.release(); outbox.flush({ now: true }); // a new device token: held ballots go again, and one that waited goes now
      pushMeets([l.meetId]); // once a list showed a round of this app's kind (load registers it then)
      if (env.linked && !newer) env.linked(l.meetId);
      rounds = null; tell(); await load();
      if (!started) start();
      // On the page itself, not in a toast: on a phone a toast covers the buttons under the statement.
      if (!link && !statement && meet() === l.meetId && token(l.meetId)) { note = TEXT.linked; tell(); } // not over a statement: that one is read alone
      return;
    }
    if (newer) { tell(); return; }
    if (out.text) { linkMsg = out.text + ' ' + TRY_AGAIN; link = null; }
    else if (out.renewable) linkMsg = TEXT.linkDead + ' ' + TEXT.linkFromApp;
    else if (out.none) { linkMsg = TEXT.linkDead; link = null; }
    else { linkMsg = (out.offline ? TEXT.noServer : TEXT.linkDead) + ' ' + TRY_AGAIN; link = null; }
    tell();
    if (!shown() && !out.offline) wake({ now: true });
  }
  async function renewLink() {
    if (!link || !link.canRenew() || busy || !active()) return;
    busy = true; tell();
    const out = await link.renew();
    idle(); link = null;
    linkMsg = out === 'offline' ? TEXT.noServer + ' ' + TRY_AGAIN : TEXT.renewSent;
    tell();
  }
  async function copyLink() {
    const text = link && link.copyText(w.location.href);
    if (!text) return;
    try { await w.navigator.clipboard.writeText(text); linkMsg = TEXT.copied; }
    catch { linkMsg = TEXT.copyBlocked; }
    tell();
  }
  // The paste-link field's text, read once on the judge's tap (the app clears the field).
  function usePasted(text) {
    const l = pastedLink(text);
    if (!l) { linkMsg = TEXT.notLink; tell(); return; }
    w.history.replaceState({ meetShown: true }, '', w.location.pathname + w.location.search + meetHash(l.meetId)); // Back to it is no tapped notice (events/js/app.js)
    startLink(l);
  }

  // ---------- My rounds ----------
  // A load asked for while one is out runs once more after it (a Check again after a refusal gets a list newer than it).
  async function load() {
    if (loading) { loadAgain = true; return; }
    await loadOnce();
    while (loadAgain) { loadAgain = false; await loadOnce(); }
  }
  // A load asked for while another call is out (accept, check-in, the link page) runs once that call ends.
  let pendingLoad = false;
  function idle() {
    busy = false;
    if (pendingLoad) Promise.resolve().then(() => { if (pendingLoad && !busy) { pendingLoad = false; load(); } });
  }
  async function loadOnce() {
    const meetId = meet();
    if (!active() || !meetId || link) return;
    if (busy) { pendingLoad = true; return; }
    pendingLoad = false;
    // No owner for this meet now (signed out or an unknown session, and no device token): no call, nothing to open.
    if (!ownerFor(meetId)) { rounds = null; roundsMeet = null; message = TEXT.signin; tell(); return; }
    checkList(); // never the last owner's list under this one, also when this call fails
    busy = true; loading = true; message = ''; note = ''; tell();
    listAt = env.now();
    const cut = cuts;
    const sent = gen, sentMark = lastMark(), askedSeq = outbox.nextSeq(meetId), sentBy = ownerFor(meetId), sentToken = token(meetId);
    const r = await getJson(roundsRequest(meetId, sentToken));
    busy = false; loading = false;
    // "Free to go" is only for the newest answer (a judge acts on it): an answer that is an error, a statement or not
    // shown ends the old one. The list itself may stay on screen.
    day = { ...day, freeToGo: false };
    if (!live()) { tell(); return; } // the page lost the right to write while the call was out
    // The session changed while the call was out (here, or in another open page), or the current meet changed: its
    // answer is not shown.
    if (sent !== gen || sentMark !== lastMark() || meet() !== meetId) { tell(); return; }
    if (sentBy !== ownerFor(meetId)) { loseList(sentBy); tell(); return; }
    const accepted = (store.get(K.accepted, null) || {})[meetId] || '';
    const out = roundsOutcome(r.status, r.body, { accepted, fallback: env.pointsFallback, kind: env.kind });
    // What the list holds, also a round this copy cannot read, or one behind a new statement. An empty
    // list counts only when it is the answer (it hides the meet): with a new statement or an unknown schema it says nothing. A list
    // with a round that has no id here makes it unknown (null) what the list holds.
    const ids = r.status === 200 && r.body && Array.isArray(r.body.rounds) ? r.body.rounds.map((x) => x && x.panel_id) : null;
    if (ids && (ids.length || out.state === 'rounds') && outbox.hasMeet(meetId)) outbox.setListed(meetId, ids.every((x) => typeof x === 'string') ? ids : null);
    statement = out.state === 'accept' ? out.statement : null;
    if (out.state === 'accept' || out.state === 'rounds') { listBy = sentBy; listMeet = meetId; }
    if (out.state === 'accept') { day = NO_DAY; others = othersDone = 0; kinds = out.kinds || null; }
    if (out.state === 'rounds') {
      // An empty list is a gated answer (or nothing yet): the cache stays hidden. A list of only the other app's rounds
      // is neither: nothing is hidden, and the meet is not this app's.
      if (!out.rounds.length && !out.others) hideMeets([meetId], dayFrom(r.body).freeToGo);
      else if (out.rounds.length) { hide.show(meetId, out.rounds.map((x) => x.panelId)); env.hidden([]); } // only what this call returned comes back
      // Whether the meet is this app's: only from the meet's kinds (the server always sends them); no kinds: no change.
      outbox.setMeetSeen(meetId);
      if (out.kinds) outbox.setMeetMine(meetId, out.kinds.includes(env.kind));
      if (outbox.isMine(meetId) && pushQ.unregistered([meetId]).length) pushMeets([meetId]);
      day = dayFrom(r.body);
      if (cut !== cuts) day = { ...day, freeToGo: false };
      rounds = out.rounds; roundsMeet = meetId; roundsSeq = askedSeq; others = out.othersOpen || 0; othersDone = (out.others || 0) - others; kinds = out.kinds;
      outbox.setMeetEnd(meetId, out.meetEnds);
      outbox.discard(meetId, rounds, roundsSeq, sentBy);
      const panels = (locked) => rounds.filter((x) => (x.state === 'locked') === locked).map((x) => x.panelId);
      outbox.prune(meetId, panels(true), panels(false), roundsSeq, rounds.filter((x) => x.state === 'confirmed').map((x) => x.panelId));
      outbox.expire();
      statementDone(meetId, sentBy);
      outbox.listAgain(meetId, panels(false), roundsSeq, sentBy);
      outbox.retake(meetId, rounds.filter((x) => !hide.isHidden(meetId, x.panelId)), roundsSeq, sentBy);
    } else if (out.state === 'gated') { hideMeets([meetId]); rounds = null; message = out.text || TEXT.notAvailable; } // a gated answer
    else if (out.state === 'error' && out.reason === 'device') { if (dropToken(meetId, sentToken) || !token(meetId)) message = TEXT.linkEnded; else loadAgain = true; } // a new link of this judge is here: the list is asked for with it
    else if (out.state === 'error') message = out.reason === 'schema' ? TEXT.schema : out.reason === 'signin' ? TEXT.signin : TEXT.loadFailed;
    tell();
  }
  // The list when the judge opens My rounds: a session check first (another site page may have changed the session;
  // a check of the last 5 seconds is used again). A meet reached by a link needs none: its device token decides
  // the row and its owner is the device (the session the call carries is only for the server's gate).
  // An old "free to go" does not show again when the list opens: it waits for the new answer.
  async function loadChecked() {
    cutFree();
    if (!active()) return;
    if (!token(meet())) await checkFirst();
    await load();
  }
  // The session check before a list: busy() is true while it runs (Open waits for the list that follows).
  // then(): more of that wait, for Check again, which never uses a check with no answer again (the judge asks anew).
  async function checkFirst(then) {
    waiting++; tell();
    try { await (then && noAnswer ? liveCheck() : recentCheck()); if (then) await then(); } finally { waiting--; tell(); }
  }
  // A ballot a 401 stopped while the account check still said signed in: the mark may never change, so sessionSeen does
  // not free it. It goes again once at a start and at each Check again, when that check says its own account is in.
  // Always a new check: the cookie may be another account's since one a few seconds old. Not when the check just before
  // had no answer.
  async function releaseSignin() {
    if (noAnswer || !active() || !Object.values(outbox.items()).some((x) => stoppedBySignin(x) && x.owner === account())) return;
    await freshCheck();
    const me = active() && sessionOk && liveMark === lastMark() ? account() : null;
    if (me) outbox.release((x) => stoppedBySignin(x) && x.owner === me);
  }
  // The judge's own Check again: the same, and the meets call, which goes with the session (a check first, also for a
  // link meet: another site page may have signed in). A tap while one runs for the same meet joins it.
  let again = null, againMeet = null;
  function checkAgain() {
    if (!active()) return Promise.resolve();
    if (again && againMeet === meet()) return again;
    againMeet = meet();
    const run = (async () => {
      const linked = Boolean(token(meet()));
      if (!linked) await checkFirst(releaseSignin);
      await Promise.all([load(), (async () => { if (linked) { await (noAnswer ? liveCheck() : recentCheck()); await releaseSignin(); } await meetsCall(); })()]);
    })().finally(() => { if (again === run) { again = null; againMeet = null; } });
    again = run;
    return run;
  }
  // The judge accepts the server's statement for this meet: the app posts back its version, then loads the rounds.
  async function accept() {
    if (active()) await recentCheck();
    const meetId = meet(), st = statement;
    if (!active() || !meetId || !st || busy || !ownerFor(meetId)) return; // no owner: nothing is sent
    busy = true; message = ''; tell();
    const sent = gen, sentMark = lastMark(), by = ownerFor(meetId), sentToken = token(meetId);
    const r = await getJson(acceptRequest(meetId, st.version, sentToken));
    idle();
    // The session or the meet changed while the call was out, or the page lost the right to write: not shown.
    if (sent !== gen || sentMark !== lastMark() || meet() !== meetId || by !== ownerFor(meetId) || !live()) { statement = null; tell(); return; }
    const out = acceptOutcome(r.status, r.body);
    if (out === 'ok') { store.set(K.accepted, { ...(store.get(K.accepted, null) || {}), [meetId]: st.version }); statement = null; pushMeets([meetId]); statementDone(meetId, by); await load(); return; }
    if (out === 'changed') { statement = null; await load(); return; } // the statement changed: load the new one
    if (out.gated) hideMeets([meetId]); // a gated answer for this meet
    if (out === 'device') {
      if (dropToken(meetId, sentToken) || !token(meetId)) { message = TEXT.linkEnded; tell(); return; }
      statement = null; await load(); return; // a new link of this judge is here: the judge accepts with that one
    }
    message = out.text || (out.gated ? TEXT.notAvailable : out === 'offline' ? TEXT.offline : out === 'signin' ? TEXT.signin : TEXT.notAccepted);
    tell();
  }
  // Self check-in for the meet. A refusal shows the server's own text (and is a gated answer for the meet).
  // The server does not say who is checked in, so only this page knows, until it loads again.
  // And only for the day it was: a page may stay open overnight.
  let checkedAs = null, checkedDay = '';
  const today = () => new Date(env.now()).toDateString();
  const checkedIn = () => checkedAs !== null && checkedDay === today() && checkedAs === meet() + '|' + ownerFor(meet());
  async function checkIn() {
    if (active()) await recentCheck();
    const meetId = meet();
    if (!active() || !meetId || busy || !ownerFor(meetId)) return; // no owner: nothing is sent
    busy = true; message = ''; tell();
    const sent = gen, sentMark = lastMark(), by = ownerFor(meetId), sentToken = token(meetId);
    const r = await getJson(checkInRequest(meetId, sentToken));
    idle();
    // The session or the meet changed while the call was out, or the page lost the right to write: not shown.
    if (sent !== gen || sentMark !== lastMark() || meet() !== meetId || by !== ownerFor(meetId) || !live()) { tell(); return; }
    const out = checkInOutcome(r.status, r.body);
    if (out && out.gated) hideMeets([meetId]); // a gated answer for this meet
    if (out === 'device') { note = ''; message = dropToken(meetId, sentToken) || !token(meetId) ? TEXT.linkEnded : TEXT.checkInFailed; await listBack(); tell(); return; } // a new link is here: the judge tries again
    if (out === 'ok') { checkedAs = meetId + '|' + by; checkedDay = today(); }
    note = out === 'ok' ? TEXT.checkedIn : '';
    message = out === 'ok' ? '' : out.text || (out.gated ? TEXT.notAvailable : out === 'offline' ? TEXT.offline : out === 'signin' ? TEXT.signin : TEXT.checkInFailed);
    if (!(out && out.gated)) await listBack();
    tell();
  }
  // Another page here may have cleared the list meanwhile (it saw the old link end): the list is asked for again, and the
  // check-in's own words stay.
  async function listBack() {
    if (rounds || statement || !token(meet())) return;
    const n = note, m = message, id = meet(), by = ownerFor(id), g = gen, h = hides;
    await load();
    // Only for the same meet and judge (a tapped notice may have opened another meet), and never over a gated answer.
    if (statement || link || !token(id) || meet() !== id || ownerFor(id) !== by || gen !== g || (hides !== h && !rounds)) return;
    note = n; message = m; // a list that did not come does not hide the check-in's answer
  }
  // ---------- the other app ----------
  // The block on My rounds for the rounds of the other kind (core/assigned.js otherApp), or null: only for a list or a
  // statement on screen. ballotWaits: a ballot of this judge has not gone yet.
  // Also a ballot of this meet's ended device key: its owner is not the one of now, but it is still here, not sent.
  const endedKey = (x) => { const cur = meet(); return x.meetId === cur && !token(cur) && String(x.owner || '').startsWith('device:' + cur + ':'); };
  function ballotWaits() {
    return Object.values(outbox.items()).some((x) => (queued(x) || stoppedBySignin(x)) && (x.owner === ownerFor(x.meetId) || endedKey(x)));
  }
  function other() {
    if (!meet() || (!statement && (!rounds || roundsMeet !== meet()))) return null;
    const waiting = ballotWaits() && !dayNow().unsent; // said once: above the list, or here
    const o = otherApp({ own: env.kind, kinds: kinds || seenKinds[meet()], mine: (rounds || []).length, others, done: othersDone, waiting });
    return o && { ...o, opening, message: otherMsg };
  }
  // True when a ballot of this meet waits here for another judge than the one whose rounds these are and the one signed in
  // (whose own ballot goes with the session, also while a link is open): it never goes with this link or account, and the list says that it waits (core/assigned.js TEXT.otherWaits), never whose or which.
  function strayBallot() {
    const cur = meet(), by = cur && ownerFor(cur);
    const said = dayNow().unsent; // the line above the list already names a ballot of this meet's ended device key
    return Boolean(by) && Object.values(outbox.items()).some((x) => x.meetId === cur && x.owner !== by && !(said && endedKey(x)) && (x.owner !== account() || stoppedByStatement(x)) && (queued(x) || stoppedBySignin(x)));
  }
  // A call out is left behind (the judge closed the list, or the page changed): its answer opens nothing.
  function dropOther() { otherCall++; opening = false; otherMsg = ''; }
  // Open this meet in the other app, in this window. A judge reached by a link gets a link for the other app first (it
  // works once: it is never stored and never in a message); a judge with an account needs none. One call at a time. The
  // outbox is not touched: a ballot that waits stays on this device, and goes when this app is open again.
  async function openOther() {
    const o = other(), meetId = meet();
    if (!o || opening || !active()) return;
    const app = o.app, hostname = w.location.hostname;
    const call = ++otherCall;
    opening = true; otherMsg = ''; tell();
    const fail = (text) => { opening = false; otherMsg = text; tell(); };
    if (w.navigator && w.navigator.onLine === false) return fail(handoffText.offline(app));
    if (!token(meetId)) {
      await recentCheck(); // the session as it is now: with none, the other app would show nothing
      if (call !== otherCall) return;
      if (!account()) return fail(TEXT.signin);
      const url = otherAppMeet({ kind: o.kind, meetId, hostname });
      return url ? go(url) : fail(handoffText.badLink(app));
    }
    const sentToken = token(meetId);
    const r = await getJson(handoffRequest(meetId, o.kind, sentToken));
    if (call !== otherCall) return;
    // The meet or its token changed while the call was out, or the page may no longer write: not opened.
    if (meet() !== meetId || token(meetId) !== sentToken || !live()) { opening = false; tell(); return; }
    const out = handoffOutcome(r.status, r.body, app);
    if (out.device) { dropToken(meetId, sentToken); return fail(TEXT.linkEnded); }
    if (out.gated) { hideMeets([meetId]); message = out.text || TEXT.notAvailable; tell(); return; }
    if (out.text) return fail(out.text);
    const url = handoffLink(out.link, { kind: o.kind, meetId, hostname });
    if (!url) return fail(handoffText.badLink(app));
    go(url);
    // Still here after a while (the browser stopped the page change): the button works again.
    function go(to) { w.location.assign(to); w.setTimeout(() => { if (call === otherCall && opening) { opening = false; tell(); } }, 5000); }
  }
  // A round of the list the server returned, when it is not hidden since (another page may have hidden it). -> it or null.
  function listed(panelId) {
    if (roundsMeet !== meet()) return null; // the list of another meet
    const r = (rounds || []).find((x) => x.panelId === panelId);
    return r && !hide.isHidden(meet(), panelId) ? r : null;
  }
  // A kept copy (a draft, a round on screen) is shown only when it is not hidden and is its owner's: the device's for a
  // meet reached by a link, else this account's.
  const visible = (meetId, panelId, by) => Boolean(by) && !hide.isHidden(meetId, panelId) && by === ownerFor(meetId);
  // My rounds for a meet the device holds (a tapped notification): it becomes the current meet. -> true when held.
  function useMeet(meetId) {
    findCall++;
    if (!allMeets().includes(meetId)) return false;
    if (meet() !== meetId) { store.set(K.meet, { meetId }); rounds = null; roundsMeet = null; statement = null; dropOther(); tell(); }
    return true;
  }
  // The same for a meet this device does not hold yet: a judge with an account who comes from the other app for the first
  // time. The account's meets are read (a session check first), and only a meet the server lists opens. -> as useMeet.
  // When it does not open, the judge reads why (linkMsg). -> null when the judge went on to something else meanwhile.
  async function findMeet(meetId) {
    if (useMeet(meetId)) { linkMsg = ''; return true; }
    if (!active() || !meetIdOk(meetId)) return false;
    const call = ++findCall;
    // Not open here: the meet's address is an old or wrong one. No answer is not that.
    if (!shown() && !(await askOpen({ now: true }))) { if (call !== findCall || link) return null; linkMsg = openRec().open === false && !(w.navigator && w.navigator.onLine === false) ? TEXT.linkDead : TEXT.noServer; tell(); return false; }
    await recentCheck();
    const ids = call === findCall && account() ? await meetsCall({ hideMissing: false }) : null;
    if (call !== findCall || link) return null;
    linkMsg = '';
    if (useMeet(meetId)) return true;
    // No answer is not a sign-in fault. A judge who came from the other app and reloaded the page lost the link: the
    // button there gives a new one.
    linkMsg = noAnswer || (account() && !ids) ? TEXT.noServer : TEXT.signin + ' ' + TEXT.linkFromApp;
    tell();
    return false;
  }

  // ---------- each start ----------
  // The push token as the device has it now (a change retires the old one first), then each meet not yet registered with
  // this session and that token (every held meet at least once a day); and the session as
  // it is now. The session is checked again when the page shows (at least 5 seconds apart).
  // A meet already registered with this session and push token is not sent again; but every held meet is registered
  // again at least once a day, in case the server dropped a binding (at each start, and when the page shows again).
  function dailyDue() { const fullAt = pushQ.state().fullAt; return !Number.isFinite(fullAt) || !(env.now() - fullAt < DAY_MS && env.now() >= fullAt); }
  function registerHeld() {
    if (!active()) return; // a stale page neither queues nor marks the daily registration as done
    const daily = dailyDue(); // none yet: due now
    pushMeets(daily ? allMeets() : pushQ.unregistered(allMeets()));
    if (daily) pushQ.stamp('fullAt', env.now());
  }
  let started = false; // this page did its start in full: a page that waits for the server does it later (wake, or a link that worked)
  async function start() {
    if (!env.on) { worker(); return; }
    if (!shown()) { if (!(await askOpen()) || !live()) return; tell(); }
    started = true;
    const calls = meetsCalls; // from the top: a first view signed in may make its call during the waits below
    const reg = await swReg();
    canPush = Boolean(reg && reg.pushManager);
    // The device's subscription only once it holds a meet of this app's kind (ensurePush). The app never asks by itself.
    await ensurePush();
    await adoptSubscription(); // a meet-free call left waiting (no meet of this kind here) goes with the existing subscription
    registerHeld();
    await liveCheck();
    await releaseSignin();
    outbox.release((x) => stoppedByStatement(x) && (x.owner === ownerFor(x.meetId) || x.owner === account())); // once at a start: it goes, or the judge gets the statement again. An account's own, also while another judge's link is here
    // A meet the device holds that GET /meets leaves out is gated: hidden. Not twice: a first view signed in made one.
    if (allMeets().length && meetsCalls === calls) await meetsCall();
  }
  if (env.on && w.addEventListener) {
    // The session is checked again each time the page shows (at least 5 seconds apart): a sign-out and another
    // sign-in in another page is seen at once.
    let shownAt = env.now();
    if (w.document) w.document.addEventListener('visibilitychange', () => { if (w.document.visibilityState === 'visible' && Math.abs(env.now() - shownAt) >= 5000) { shownAt = env.now(); if (!shown()) { wake(); return; } showAgain(); if (dailyDue()) registerHeld(); } });
    // The list on screen is loaded again too, at most once a minute: an old "free to go" must not stand. The session check
    // goes first, so the list goes with the session as it is.
    function showAgain() {
      const now = env.now(), old = !(now >= listAt && now - listAt < 60000);
      const check = liveCheck();
      if (!old || !(rounds || loading) || statement || !active() || (env.listShown && !env.listShown())) return;
      cutFree();
      check.then(loadChecked);
    }
    // A tapped notice in a window the worker could not move: the worker asks this page to open the meet itself.
    const sw = w.navigator && w.navigator.serviceWorker;
    if (sw && typeof sw.addEventListener === 'function') sw.addEventListener('message', (e) => {
      const d = e && e.data;
      if (!d || d.type !== 'tabula-assigned-open' || !meetIdOk(d.meetId)) return;
      // The address may name that meet already: setting it again fires no event, so the list is loaded here (and
      // the link page, or the message of a link that did not work, no longer covers it).
      if (w.location.hash !== meetHash(d.meetId)) w.location.hash = meetHash(d.meetId);
      else if (exchanging) return; // Continue was pressed: its call goes, and then the list
      else if (useMeet(d.meetId)) { if (link) dropLink(); linkMsg = ''; loadChecked(); }
    });
    // Back online: a fresh session check (the state may have changed while offline), then the queues go.
    w.addEventListener('online', () => { if (!shown()) { wake({}); return; } liveCheck(); outbox.online(); pushQ.flush(); });
  }
  if (w.addEventListener) {
    // With the switch on or off (these send nothing). Another open page saw a session change or a gated answer: this
    // page forgets its list and the app puts away a hidden round. An answer to a call out now is not shown: load
    // compares the stored session mark.
    // Also the current meet, the meet record (a round deleted for good) and the outbox: the app sweeps again.
    w.addEventListener('storage', (e) => {
      if (K.open && e.key === K.open) { tell(); if (!started && shown()) start(); return; } // another page asked: My rounds shows here too, and this page starts
      if (![K.hidden, K.session, K.meet, K.meets, K.outbox, K.device].includes(e.key)) return;
      // Another page's new mark is not this page's check: the send gate closes until a check here sees it.
      if (e.key === K.session) { sessionOk = false; liveMark = null; checkedLast = -Infinity; }
      // The meet record changes on every list (its keep time): the list stays; the app sweeps (a round gone for good).
      if (e.key !== K.outbox && e.key !== K.meets && e.key !== K.device) { rounds = null; roundsMeet = null; }
      if (e.key === K.session && shown()) liveCheck(); // another page saw a new session: this page checks it too
      checkList(); linkWorks();
      env.hidden([]);
      tell();
    });
    // Back from the back-forward cache: storage events did not reach the frozen page, so it checks again.
    w.addEventListener('pageshow', (e) => {
      if (!e.persisted) return;
      checkList(); // a statement of another meet or owner goes
      gen++; rounds = null; dropOther();
      if (env.resumed) env.resumed();
      if (shown()) liveCheck(); else if (env.on) wake();
      tell();
    });
  }
  // The token never outlives the page (nor a back-forward restore), switch on or off.
  if (w.addEventListener) w.addEventListener('pagehide', () => { if (link) dropLink(false); });
  // Closed or loaded again before the answer: the next page asks at once and does not wait for this one (capture: the Events page
  // still holds its writer then).
  if (w.addEventListener) w.addEventListener('pagehide', () => { if (asking && live() && openRec().asking) noteOpen({ open: false }); }, true); // no time: asked again now
  if (env.on) outbox.flush();

  // After "Clear this device": the page forgets what it holds in memory (the stored data is already gone).
  function reset() {
    if (link) link.drop();
    link = null; linkMsg = ''; rounds = null; roundsMeet = null; statement = null; message = ''; note = '';
    others = othersDone = 0; kinds = null; seenKinds = {}; dropOther();
    pushToken = null; adopted = false; sessionOk = false; recordOk = false; recordAt = 0; recordMark = null; liveMark = null; subscribing = null; gen++; resets++;
    tell();
  }

  return Object.freeze({
    on: Boolean(env.on), meet, allMeets, token, outbox, hide, pushQ, start, worker, sessionSeen, liveCheck, meetsCall, hideMeets,
    load, loadChecked, checkAgain, accept, checkIn, checkedIn, listed, useMeet, findMeet, other, openOther, dropOther: () => { findCall++; dropOther(); tell(); }, alertsOffer, turnOnAlerts, reset,
    shown, startLink, badLink: () => { linkMsg = TEXT.notLink; tell(); }, dropLink, continueLink, linkCall: () => exchanging, statementLine: dueLine, renewLink, copyLink, usePasted, clearLinkMsg: () => { linkMsg = ''; tell(); },
    // A ballot to the outbox: round { panelId, panelVersion, schemaVersion, kind }, payload the app's own fields. It is
    // this account's (owner); another account's ballot for the same round is never shown or reused.
    // No owner (signed out or an unknown session, and no device token for the meet): nothing is made or found.
    submit: (meetId, round, payload) => { const by = ownerFor(meetId); if (!active() || !by) return null;
      const item = outbox.submit(meetId, round, payload, by);
      if (stoppedByStatement(item)) { dueUp = ''; dueLine(); } // pressed again: the message is there again, also when the judge closed it
      return item; },
    // unlisted: refused as changed, and the last list does not hold the round (itemLine then says so).
    itemOf: (meetId, panelId) => { const by = ownerFor(meetId), it = by ? outbox.find(meetId, panelId, by) : null; return it && it.status === 'refused' && it.error === 'panel_changed' && !outbox.isListed(meetId, panelId) ? { ...it, unlisted: true } : it; },
    // The number of the call for the list on screen (null with none, or another meet's): a round copy made or refreshed
    // from the list keeps it, and passes it on submit (a refusal as changed before it no longer holds the ballot).
    listSeq: () => (rounds && roundsMeet === meet() ? roundsSeq : null),
    // True when this round's ballot was refused as changed by the organiser (the app then reopens it in full).
    refusedChanged: (meetId, panelId) => { const by = ownerFor(meetId), it = by ? outbox.find(meetId, panelId, by) : null; return Boolean(it && it.status === 'refused' && it.error === 'panel_changed'); },
    // The account the server confirmed as the owner of this device's link for the meet (same_account), while that account is
    // the one signed in here; else null. A page that had a round open can put it away under the account just after the
    // account's copies moved to the link.
    movedFrom: (meetId) => { const l = linkOf(meetId) && links()[meetId], by = account(); return plain(l) && by && l.from === by ? by : null; },
    ownerFor, visible, strayBallot,
    isHidden: (meetId, panelId) => hide.isHidden(meetId, panelId),
    link: () => link, linkMsg: () => linkMsg, rounds: () => rounds, day: dayNow, statement: () => statement, message: () => message, note: () => (note === TEXT.checkedIn && checkedDay !== today() ? '' : note), busy: () => busy || waiting > 0,
    sessionOk: () => sessionOk,
    onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
  });
}

(globalThis.TabulaCore = globalThis.TabulaCore || {})['assigned-client'] = Object.freeze({ createAssignedClient, readProfile, dropEndedMeets, turnOffPush, pushOffOnce, homeScreenNeeded });
