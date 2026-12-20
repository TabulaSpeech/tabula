// Speech Events: assigned rounds. "My rounds" (#/meet) lists the judge's assigned rounds;
// opening one makes a normal round from the round's codes and speaking order; on the Review screen, "Submit to
// organiser" sends the ranks and comments. The shared rules (the link, the list, the status and the outbox) are in
// core/assigned.js. The switch is ASSIGNED_ROUNDS_ON (assigned-flags.js), off by default: while it is off, app.js never
// calls createAssigned and the page calls nothing; it only takes a one-time link out of the address.
// On an assigned round the page has no AI (app.js gives the round a gate with nothing on) and no practice path.
// The builders at the top are pure (Node tests call them); createAssigned does the storage and the network.
import { createRoom, roomEvent, present, DEFAULT_PROFILE } from './room.js';
import { ballotComment } from './comments.js';
import { ASSIGNED_DEVICE_KEY, ASSIGNED_OUTBOX_KEY, ASSIGNED_MEET_KEY, ASSIGNED_ACCEPTED_KEY, ASSIGNED_MEETS_KEY, ASSIGNED_PUSH_KEY, ASSIGNED_HIDDEN_KEY, ASSIGNED_SESSION_KEY, ROOMS_KEY } from './store.js';
import { ranksProblems, noShows } from './ballot.js';
import { createOutbox, roundsRequest, acceptRequest, checkInRequest, acceptOutcome, checkInOutcome, roundsOutcome, linkFromHash, hashHasLink, meetIdOk, tokenOk, itemLine, TEXT,
  createLinkPage, createPushQueue, createHideState, meetsRequest, meetIdsFrom, meetHash, pastedLink, TRY_AGAIN, writeWorkerState, closeMeetNotifications, subscribePush, sessionMarkOf, sessionChanged } from '../../core/assigned.js';

// The keys live in store.js: never in a backup file, and a restore keeps the device's own (settings.js).
// The service-worker scope of this app (the same as offline.js registers): the key of the worker's record.
const WORKER_SCOPE = new URL('../', import.meta.url).pathname;
export const MEET_KEY = ASSIGNED_MEET_KEY; // { meetId }
export const OUTBOX_KEY = ASSIGNED_OUTBOX_KEY;
export const DEVICE_KEY = ASSIGNED_DEVICE_KEY; // { [meetId]: device token } of a judge with no account
export const ACCEPTED_KEY = ASSIGNED_ACCEPTED_KEY;
// The fixed reminder above the comments on an assigned round.
export const CODES_NOTE = 'Use entry codes, not names.';
const str = (v, max = 80) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

// The speaking order of an assigned round: its source holds speakers [{ code, order }]. -> [{ code }] in order.
export function speakingOrder(round) {
  const list = Array.isArray(round && round.source && round.source.speakers) ? round.source.speakers : [];
  return list.filter((s) => s && typeof s.code === 'string' && s.code.trim())
    .map((s, i) => ({ code: str(s.code, 12), at: Number.isFinite(s.order) ? s.order : i + 1 }))
    .sort((a, b) => a.at - b.at).map(({ code }) => ({ code }));
}

// The room for an assigned round (createRoom options), or null when this copy lacks the event. data: the event data.
export function assignedRoomOpts(round, data, meetId, now) {
  const event = data.events.get(round.event.id);
  const profile = data.profiles.get(DEFAULT_PROFILE);
  if (!event || !profile) return null;
  return { event, profile, entries: speakingOrder(round), round: str(round.label), now,
    assigned: { meetId, panelId: round.panelId, panelVersion: round.panelVersion, schemaVersion: round.schemaVersion,
      label: str(round.label), room: str(round.source && round.source.room, 40), rules: JSON.parse(JSON.stringify(round.rules)), recordingAllowed: round.recordingAllowed === true } };
}
// A new room from those options: the normal room, marked assigned.
export function assignedRoom(opts) {
  const room = createRoom(opts);
  // meet_id and panel_id are the wire names a round of a meet carries; the practice paths check them.
  return Object.assign(room, { assigned: opts.assigned, meet_id: opts.assigned.meetId, panel_id: opts.assigned.panelId });
}

// The ballot that leaves the device for an assigned round -> { payload } or { err }: each code with its rank (and
// rating, when the event rates), the no-shows, each comment and the reason for rank. The board's own check
// (ballot.js ranksProblems) comes first, and it never allows tied ranks, so a round that allows ties still gets each
// rank once. A rating must be in the round's range and step.
export function assignedPayload(room) {
  const a = room && room.assigned;
  if (!a) return { err: 'This is not an assigned round.' };
  const problems = ranksProblems(room);
  if (problems.length) return { err: problems[0] };
  const ranks = {}, ratings = {}, comments = {};
  for (const e of present(room)) {
    const r = Number(e.rank);
    if (e.rank != null && e.rank !== '') ranks[e.code] = r;
    if (e.rating != null && e.rating !== '') {
      const v = Number(e.rating), { min, max, step } = a.rules.points, k = (v - min) / step;
      if (!(v >= min && v <= max) || Math.abs(k - Math.round(k)) > 1e-6) return { err: e.code + ' has a rating of ' + e.rating + '. Use ' + min + ' to ' + max + ' in steps of ' + step + '.' };
      ratings[e.code] = v;
    }
  }
  for (const e of room.entries) comments[e.code] = ballotComment(e);
  return { payload: { ranks, ratings, no_show: noShows(room).map((e) => e.code), comments, reason: String(room.reasonForRank || '') } };
}

// The Review screen's finish line for an assigned round (HTML). line: itemLine of its ballot on the device.
export function submitLineHtml(item, esc) {
  const label = item && item.receipt ? 'Send the fix' : 'Submit to organiser';
  return `<div class="review-submit-line asg-submit-line"><p role="status" data-asg-line>${esc(itemLine(item))}</p><button class="b primary" type="button" data-vact="asg-submit" data-key="asg-submit">${label}</button></div>`;
}

// A short hash of a text (FNV-1a), so the device keeps no account id.
const hashOf = (text) => { let h = 0x811c9dc5; for (const c of String(text)) { h ^= c.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16); };

// ---------- local copies end ----------
// The outbox as the sweep reads it: it never sends (no flush runs on it). The page part makes its own, which sends.
const quietOutbox = (store, now) => createOutbox({ store, key: OUTBOX_KEY, meetsKey: ASSIGNED_MEETS_KEY, now, fetch: () => Promise.reject(new Error('quiet')),
  deviceToken: () => '', online: () => false, random: Math.random, setTimer: () => 0, clearTimer: () => {}, newId: () => '' });

// True when this room is an assigned round the device must no longer keep (lock + receipt, or 2 days after the meet).
// app.js saveRoom refuses such a room, so a screen or an Undo that still holds it cannot write it back.
export function assignedGone(store, now, room, outbox = quietOutbox(store, now)) {
  const a = room && room.assigned;
  return Boolean(a && a.meetId && outbox.isGone(a.meetId, a.panelId));
}

// Deletes every assigned room the device must no longer keep, also one never submitted. For a meet that ended 2 days
// ago, its token, its statement answer and the meet itself go too. app.js runs it at every start, with the switch on or
// off; the page part runs it again whenever a ballot leaves the outbox. -> the number of rooms deleted.
export function sweepAssigned(store, now, outbox = quietOutbox(store, now)) {
  outbox.expire();
  const all = store.get(ROOMS_KEY, []);
  const list = Array.isArray(all) ? all : [];
  const keep = list.filter((r) => !assignedGone(store, now, r, outbox));
  if (keep.length !== list.length) store.set(ROOMS_KEY, keep);
  for (const meetId of outbox.meetsOver()) {
    for (const key of [DEVICE_KEY, ACCEPTED_KEY]) { const m = store.get(key, null) || {}; if (meetId in m) { delete m[meetId]; store.set(key, m); } }
    const m = store.get(MEET_KEY, null);
    if (m && m.meetId === meetId) store.del(MEET_KEY);
  }
  return list.length - keep.length;
}

// With the switch off: if a page with the switch on ever registered push here, the worker's record is emptied, so no
// device token stays in it. A device that never used the feature gets no record.
export function clearAssignedWorker(store) {
  if (store.get(ASSIGNED_PUSH_KEY, null) == null) return Promise.resolve(false);
  return writeWorkerState({}, WORKER_SCOPE);
}

// Hidden rounds (core/assigned.js createHideState): app.js leaves them out of env.rooms(), with the switch on or off,
// so a hidden room cannot be opened or read until a later call shows it again.
export const hideState = (store) => createHideState({ store, key: ASSIGNED_HIDDEN_KEY });
export const roomHidden = (hide, room) => Boolean(room && room.assigned && hide.isHidden(room.assigned.meetId, room.assigned.panelId));
// The signed-in state as a hash of the profile's name and teams (GET /api/v1/me/profile; it has no account id).
// The server's account_mark when the profile has one; else a hash of the name and teams (core/assigned.js sessionMarkOf).
const fallbackMark = (p) => hashOf(JSON.stringify([p.displayName || '', (Array.isArray(p.programs) ? p.programs : []).map((x) => x && x.id)]));
const markOf = (profile) => sessionMarkOf(profile, fallbackMark);

// The page part. env: the app env (store, now, ui, data, rooms, saveRoom, go, refresh).
export function createAssigned(env) {
  const store = env.store;
  const meet = () => { const m = store.get(MEET_KEY, null); return m && meetIdOk(m.meetId) ? m.meetId : null; };
  const devices = () => store.get(DEVICE_KEY, null) || {};
  const token = (meetId) => { const all = devices(); return tokenOk(all[meetId]) ? all[meetId] : ''; };
  const allMeets = () => [...new Set([meet(), ...Object.keys(devices()), ...(store.get(ROOMS_KEY, []) || []).map((r) => r && r.assigned && r.assigned.meetId)].filter(meetIdOk))];
  const listeners = new Set();
  const tell = () => listeners.forEach((fn) => fn());
  const net = (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(15000) });
  const hide = hideState(store);
  const live = () => (env.live ? env.live() : true); // false once this page lost the writer
  // signedIn: the last known state (kept, also offline); sessionOk: this page saw a live session (a 200 profile
  // answer). gen counts session changes: an answer to a call sent before a change is not shown.
  let pushToken = null, canPush = false, sessionOk = false, gen = 0; // pushToken: core/assigned.js pushTokenFrom
  const permission = () => (typeof Notification === 'undefined' ? 'denied' : Notification.permission);
  const lastMark = () => (store.get(ASSIGNED_SESSION_KEY, null) || {}).mark;
  const signedInNow = () => String(lastMark() || '').startsWith('in:');
  const swReg = () => (navigator.serviceWorker ? navigator.serviceWorker.getRegistration().catch(() => null) : Promise.resolve(null));
  const closeNotices = (meetIds) => swReg().then((reg) => closeMeetNotifications(reg, meetIds)).catch(() => 0);
  function hideMeets(meetIds) {
    if (!meetIds.length) return;
    hide.hideMeets(meetIds);
    if (meetIds.includes(meet())) rounds = null;
    closeNotices(meetIds);
    env.refresh();
    tell();
  }
  const outbox = createOutbox({
    store, key: OUTBOX_KEY, meetsKey: ASSIGNED_MEETS_KEY, fetch: net, now: env.now,
    deviceToken: token, online: () => navigator.onLine !== false, random: Math.random,
    setTimer: (fn, ms) => setTimeout(fn, ms), clearTimer: (id) => clearTimeout(id),
    newId: () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2)),
    changed: tell,
    // A ballot the device no longer keeps (lock + receipt, 2 days after the meet, or stopped for good): its room goes.
    dropped: () => { if (sweepAssigned(store, env.now, outbox)) env.refresh(); },
    stopped: (item) => env.ui.toast(item.errorText || TEXT.refused, { kind: 'error', key: 'assigned' }),
    gated: (meetId) => hideMeets([meetId]), // 403 not_available for a ballot is a gated answer for its meet
    // One page sends at a time. The writer lock already keeps one page in charge; this keeps the rule in one place.
    lock: (fn) => (navigator.locks ? navigator.locks.request('tabula-events-assigned-outbox', fn) : fn()),
    active: () => live(), // a page that lost the writer sends nothing more
  });
  let rounds = null, statement = null, message = '', note = '', busy = false;
  let link = null, linkMsg = ''; // the link page: the token lives only in link, in memory

  async function getJson(req) {
    try { const res = await net(req.url, req.init); return { status: res.status, body: await res.json().catch(() => null) }; }
    catch { return { status: 0, body: null }; }
  }
  async function profile() {
    const r = await getJson({ url: '/api/v1/me/profile', init: { credentials: 'same-origin', cache: 'no-store', headers: { accept: 'application/json' } } });
    // As Debate reads it (logic/account.js profileOutcome): only a 401 is signed out; anything else unclear is unknown.
    return r.status === 200 && r.body && typeof r.body === 'object' ? { state: 'in', profile: r.body } : r.status === 401 ? { state: 'out' } : { state: 'unknown' };
  }
  // What the service worker reads before it shows a push (events/sw.js).
  const worker = () => writeWorkerState({ pending: pushQ.pending(), signedIn: signedInNow(), sessionOk, devices: devices() }, WORKER_SCOPE);
  // Push registration (core/assigned.js createPushQueue): intents in a durable queue, sent with the refreshed session,
  // the push token and each meet's own device token as they are at send time.
  const pushQ = createPushQueue({ store, key: ASSIGNED_PUSH_KEY, fetch: net, pushToken: () => pushToken, deviceToken: token,
    refresh: async () => { await checkSession(); }, sessionMark: () => (store.get(ASSIGNED_SESSION_KEY, null) || {}).mark || 'out',
    changed: () => worker(), setTimer: (fn, ms) => setTimeout(fn, ms), clearTimer: (id) => clearTimeout(id),
    lock: (fn) => (navigator.locks ? navigator.locks.request('tabula-events-assigned-push', fn) : fn()), active: live });

  // ---------- the session ----------
  // A change of the signed-in state (sign-in, sign-out, another account), seen at start, when the page shows again, and
  // before each push registration: every meet's rooms are hidden, shown meet notifications close, held ballots go
  // again, and push is registered again (the meet-free call first; after a sign-in also every meet GET /meets lists).
  let checking = null;
  function checkSession() {
    if (checking) return checking;
    checking = (async () => {
      const p = await profile();
      if (p.state === 'unknown') { sessionOk = false; worker(); return; } // offline: the last known state stays
      sessionOk = p.state === 'in';
      const mark = markOf(p.profile || null);
      const was = lastMark();
      if (was !== mark) store.set(ASSIGNED_SESSION_KEY, { mark });
      worker();
      if (!sessionChanged(was, p.profile || null, fallbackMark)) return; // also: the first account_mark of the same account
      gen++;
      hideMeets(allMeets());
      closeNotices(null);
      outbox.release();
      pushQ.changedSession(Object.keys(devices()));
      if (sessionOk) meetsCall({ hideMissing: false });
    })().finally(() => { checking = null; });
    return checking;
  }
  // GET /api/v1/meets with every device token: registers any meet not yet registered with this session and push token,
  // and hides a meet the device holds that the answer leaves out (a gated answer).
  async function meetsCall({ hideMissing = true } = {}) {
    const r = await getJson(meetsRequest(Object.values(devices())));
    const ids = meetIdsFrom(r.status, r.body);
    if (!ids) return null;
    pushQ.meets(pushQ.unregistered(ids));
    if (hideMissing) hideMeets(allMeets().filter((m) => !ids.includes(m)));
    return ids;
  }

  // "Turn on alerts" on My rounds: only on the person's tap is permission asked. Then every meet is registered.
  const alertsOffer = () => canPush && !pushToken && permission() !== 'denied' && Boolean(meet());
  async function turnOnAlerts() {
    if (!alertsOffer() || busy) return;
    // The ask starts at once, inside the tap (some browsers refuse an ask that comes after other waits).
    const asked = permission() === 'default' ? Notification.requestPermission() : null;
    const t = await subscribePush({ reg: await swReg(), fetch: net, permission, ask: asked ? () => asked : null });
    if (t) { pushToken = t; pushQ.checkToken(allMeets()); if (sessionOk) pushQ.changedSession(allMeets()); else pushQ.meets(allMeets()); note = 'Alerts are on for this device.'; }
    else message = permission() === 'denied' ? 'Alerts are blocked for this site in the browser settings.' : 'Could not turn on alerts. Try again later.';
    tell();
  }

  // ---------- the link page ----------
  // app.js has already moved the address to #/meet/<meet id>. Nothing is sent until the judge taps Continue.
  function startLink(l) { if (link) link.drop(); link = createLinkPage({ meetId: l.meetId, token: l.token, fetch: net }); linkMsg = ''; tell(); }
  function dropLink() { if (link) link.drop(); link = null; linkMsg = ''; tell(); }
  async function continueLink() {
    if (!link || busy) return;
    busy = true; linkMsg = ''; tell();
    const l = link;
    const out = await l.exchange();
    busy = false;
    if (!out) { tell(); return; }
    if (out.token) {
      store.set(DEVICE_KEY, { ...devices(), [l.meetId]: out.token });
      store.set(MEET_KEY, { meetId: l.meetId });
      link = null;
      worker();
      outbox.release(); // a new device token: held ballots go again
      pushQ.meets([l.meetId]);
      env.ui.toast('You are signed in to this meet on this device.', { key: 'assigned' });
      rounds = null; tell(); await load();
      return;
    }
    if (out.text) { linkMsg = out.text + ' ' + TRY_AGAIN; link = null; }
    else if (out.renewable) linkMsg = 'This link does not work any more.';
    else { linkMsg = (out.offline ? 'Could not reach the server.' : 'This link does not work any more.') + ' ' + TRY_AGAIN; link = null; }
    tell();
  }
  async function renewLink() {
    if (!link || !link.canRenew() || busy) return;
    busy = true; tell();
    const out = await link.renew();
    busy = false; link = null;
    linkMsg = out === 'offline' ? 'Could not reach the server. ' + TRY_AGAIN : 'Thank you. If a new link can be sent, it will come by email.';
    tell();
  }
  async function copyLink() {
    const text = link && link.copyText(location.href);
    if (!text) return;
    try { await navigator.clipboard.writeText(text); linkMsg = 'Copied. Open the home-screen app and paste the link there.'; }
    catch { linkMsg = 'This browser blocked copying. Open the link again in the home-screen app.'; }
    tell();
  }
  // The paste-link field's text, read once on the judge's tap (the screen clears the field).
  function usePasted(text) {
    const l = pastedLink(text);
    if (!l) { linkMsg = 'That is not a link to a meet. Paste the whole link.'; tell(); return; }
    history.replaceState(null, '', location.pathname + location.search + meetHash(l.meetId));
    startLink(l);
  }

  // ---------- My rounds ----------
  async function load() {
    const meetId = meet();
    if (!meetId || busy || link) return;
    busy = true; message = ''; note = ''; tell();
    const sent = gen, sentMark = lastMark();
    const r = await getJson(roundsRequest(meetId, token(meetId)));
    busy = false;
    if (sent !== gen || sentMark !== lastMark()) { tell(); return; } // the session changed while the call was out: its answer is not shown
    const accepted = (store.get(ACCEPTED_KEY, null) || {})[meetId] || '';
    const out = roundsOutcome(r.status, r.body, { accepted, fallback: { min: 1, max: 100, step: 1 } });
    statement = out.state === 'accept' ? out.statement : null;
    if (out.state === 'rounds') {
      if (!out.rounds.length) hideMeets([meetId]); // an empty list is a gated answer (or nothing yet): the cache stays hidden
      else { hide.show(meetId, out.rounds.map((x) => x.panelId)); env.refresh(); } // only what this call returned comes back
      rounds = out.rounds;
      outbox.setMeetEnd(meetId, out.meetEnds);
      outbox.prune(meetId, rounds.filter((x) => x.state === 'locked').map((x) => x.panelId));
      outbox.expire();
    } else if (out.state === 'gated') { hideMeets([meetId]); rounds = null; message = out.text || TEXT.refused; } // a gated answer
    else if (out.state === 'error') message = out.reason === 'schema' ? TEXT.schema : out.reason === 'signin' ? TEXT.signin : 'Could not load your rounds. Check your connection and try again.';
    tell();
  }
  // The judge accepts the server's statement for this meet: the app posts back its version, then loads the rounds.
  async function accept() {
    const meetId = meet(), st = statement;
    if (!meetId || !st || busy) return;
    busy = true; message = ''; tell();
    const r = await getJson(acceptRequest(meetId, st.version, token(meetId)));
    busy = false;
    const out = acceptOutcome(r.status, r.body);
    if (out === 'ok') { store.set(ACCEPTED_KEY, { ...(store.get(ACCEPTED_KEY, null) || {}), [meetId]: st.version }); statement = null; pushQ.meets([meetId]); await load(); return; }
    if (out === 'changed') { statement = null; await load(); return; } // the statement changed: load the new one
    if (out.gated) hideMeets([meetId]); // a gated answer for this meet
    message = out.text || (out.gated ? TEXT.refused : out === 'offline' ? 'Could not reach the server. Check your connection and try again.' : out === 'signin' ? TEXT.signin : TEXT.notAccepted);
    tell();
  }
  // Self check-in for the meet. A refusal shows the server's own text (and is a gated answer for the meet).
  async function checkIn() {
    const meetId = meet();
    if (!meetId || busy) return;
    busy = true; message = ''; tell();
    const r = await getJson(checkInRequest(meetId, token(meetId)));
    busy = false;
    const out = checkInOutcome(r.status, r.body);
    if (out && out.text) hideMeets([meetId]);
    note = out === 'ok' ? 'You are checked in.' : '';
    message = out === 'ok' ? '' : out.text || (out === 'offline' ? 'Could not reach the server. Check your connection and try again.' : out === 'signin' ? TEXT.signin : 'Could not check in. Try again.');
    tell();
  }
  // The round's room on this device, or a new one. -> the room id, or null when this copy lacks the event. The round is
  // in the list the server just returned, so it is shown.
  function open(panelId) {
    const round = (rounds || []).find((x) => x.panelId === panelId);
    if (!round || hide.isHidden(meet(), panelId)) return null; // hidden since the list came: it cannot be opened
    const have = (store.get(ROOMS_KEY, []) || []).find((x) => x && x.assigned && x.assigned.meetId === meet() && x.assigned.panelId === panelId);
    if (have) return have.id;
    const opts = assignedRoomOpts(round, env.data, meet(), env.now());
    if (!opts) return null;
    const room = assignedRoom(opts);
    env.saveRoom(room);
    return room.id;
  }
  function submit(room) {
    const out = assignedPayload(room);
    if (out.err) { env.ui.toast(out.err, { kind: 'error', key: 'assigned' }); return false; }
    const a = room.assigned;
    outbox.submit(a.meetId, { panelId: a.panelId, panelVersion: a.panelVersion, schemaVersion: a.schemaVersion }, out.payload);
    return true;
  }
  const itemOf = (room) => (room && room.assigned ? outbox.find(room.assigned.meetId, room.assigned.panelId) : null);

  // Each start: the push token as the device has it now (a change retires the old one first), then every meet; and
  // the session as it is now. The session is checked again when the page shows after a minute or more.
  async function start() {
    const reg = await swReg();
    canPush = Boolean(reg && reg.pushManager);
    // The device's subscription, or a new one when the person already allowed alerts. The app never asks by itself.
    pushToken = await subscribePush({ reg, fetch: net, permission, ask: null });
    await checkSession();
    pushQ.checkToken(allMeets());
    pushQ.meets(allMeets());
    worker();
  }
  let shownAt = env.now();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && env.now() - shownAt >= 60000) { shownAt = env.now(); checkSession(); } });
  window.addEventListener('online', () => { outbox.online(); pushQ.flush(); });
  window.addEventListener('pagehide', () => { if (link) dropLink(); }); // the token never outlives the page (nor a back-forward restore)
  outbox.flush();
  start();
  return Object.freeze({
    meet, load, accept, checkIn, open, submit, itemOf, outbox, hide, pushQ, checkSession, meetsCall,
    alertsOffer, turnOnAlerts, startLink, dropLink, continueLink, renewLink, copyLink, usePasted,
    link: () => link, linkMsg: () => linkMsg, clearLinkMsg: () => { linkMsg = ''; tell(); },
    rounds: () => rounds, statement: () => statement, message: () => message, note: () => note, busy: () => busy,
    roomEvent: (room) => roomEvent(env.data.events, room),
    onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
  });
}

// The one-time link in the address: taken out at once (with the switch on or off), so the token never stays on screen
// or in the history; with the switch on the address becomes #/meet/<meet id>. -> the link for the link page, or null.
// on: the switch. With it off the address goes to My day and the link is dropped.
export function takeLink(on, loc = location, hist = history) {
  if (!hashHasLink(loc.hash)) return null;
  const link = on ? linkFromHash(loc.hash) : null;
  hist.replaceState(null, '', loc.pathname + loc.search + (link ? meetHash(link.meetId) : '#/'));
  return link;
}
