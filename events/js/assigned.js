// Speech Events: assigned rounds. "My rounds" (#/meet) lists the judge's assigned rounds;
// opening one makes a normal round from the round's codes and speaking order; on the Review screen, "Submit to
// organiser" sends the ranks and comments. The shared rules (the link, the list, the status and the outbox) are in
// core/assigned.js. The switch is ASSIGNED_ROUNDS_ON (assigned-flags.js), off by default: while it is off, app.js never
// calls createAssigned and the page calls nothing; it only takes a one-time link out of the address.
// On an assigned round the page has no AI (app.js gives the round a gate with nothing on) and no practice path.
// The builders at the top are pure (Node tests call them); createAssigned does the storage and the network.
import { createRoom, roomEvent, present, DEFAULT_PROFILE } from './room.js';
import { ballotComment } from './comments.js';
import { ASSIGNED_DEVICE_KEY, ASSIGNED_OUTBOX_KEY, ASSIGNED_MEET_KEY, ASSIGNED_ACCEPTED_KEY, ASSIGNED_MEETS_KEY, ASSIGNED_PUSH_KEY, ROOMS_KEY } from './store.js';
import { ranksProblems, noShows } from './ballot.js';
import { createOutbox, roundsRequest, deviceRequest, acceptRequest, pushRequest, checkInRequest, deviceOutcome, acceptOutcome, serverText, roundsOutcome, linkFromHash, hashHasLink, meetIdOk, tokenOk, itemLine, TEXT } from '../../core/assigned.js';

// The keys live in store.js: never in a backup file, and a restore keeps the device's own (settings.js).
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

// The page part. env: the app env (store, now, ui, data, rooms, saveRoom, go).
export function createAssigned(env) {
  const store = env.store;
  const meet = () => { const m = store.get(MEET_KEY, null); return m && meetIdOk(m.meetId) ? m.meetId : null; };
  const token = (meetId) => { const all = store.get(DEVICE_KEY, null) || {}; return tokenOk(all[meetId]) ? all[meetId] : ''; };
  const listeners = new Set();
  const outbox = createOutbox({
    store, key: OUTBOX_KEY, meetsKey: ASSIGNED_MEETS_KEY, fetch: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(15000) }), now: env.now,
    deviceToken: token, online: () => navigator.onLine !== false, random: Math.random,
    setTimer: (fn, ms) => setTimeout(fn, ms), clearTimer: (id) => clearTimeout(id),
    newId: () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2)),
    changed: () => listeners.forEach((fn) => fn()),
    // A ballot the device no longer keeps (lock + receipt, or 2 days after the meet): its room goes too.
    dropped: () => { if (sweepAssigned(store, env.now, outbox)) env.refresh(); },
    // One page sends at a time. The writer lock already keeps one page in charge; this keeps the rule in one place.
    lock: (fn) => (navigator.locks ? navigator.locks.request('tabula-events-assigned-outbox', fn) : fn()),
  });
  let rounds = null, statement = null, message = '', busy = false, exchanging = null;

  async function getJson(req) {
    try { const res = await fetch(req.url, { ...req.init, signal: AbortSignal.timeout(15000) }); return { status: res.status, body: await res.json().catch(() => null) }; }
    catch { return { status: 0, body: null }; }
  }
  // #/meet/<meet id>/link/<token>: exchanged once for a device token. app.js has already taken it out of the address.
  function exchange(link) {
    exchanging = exchangeNow(link).then((ok) => { if (ok) { store.del(ASSIGNED_PUSH_KEY); syncPush(); } return ok; }).finally(() => { exchanging = null; });
    return exchanging;
  }
  async function exchangeNow(link) {
    store.set(MEET_KEY, { meetId: link.meetId });
    const r = await getJson(deviceRequest(link.meetId, link.token));
    const out = deviceOutcome(r.status, r.body);
    const t = out.token || null;
    if (t) { store.set(DEVICE_KEY, { ...(store.get(DEVICE_KEY, null) || {}), [link.meetId]: t }); env.ui.toast('You are signed in to this meet on this device.', { key: 'assigned' }); }
    else env.ui.toast(out.text || (out.offline ? 'Could not reach the server. Open the link again when you are online.' : 'This link does not work any more. Ask the organiser for a new link.'), { kind: 'error', key: 'assigned' });
    return Boolean(t);
  }
  // The list waits for a link exchange that is still running, so it asks with the new device token.
  async function load() {
    if (exchanging) await exchanging;
    const meetId = meet();
    if (!meetId || busy) return;
    busy = true; message = ''; listeners.forEach((fn) => fn());
    const r = await getJson(roundsRequest(meetId, token(meetId)));
    busy = false;
    const accepted = (store.get(ACCEPTED_KEY, null) || {})[meetId] || '';
    const out = roundsOutcome(r.status, r.body, { accepted, fallback: { min: 1, max: 100, step: 1 } });
    statement = out.state === 'accept' ? out.statement : null;
    if (out.state === 'rounds') {
      rounds = out.rounds;
      outbox.setMeetEnd(meetId, out.meetEnds);
      outbox.prune(meetId, rounds.filter((x) => x.state === 'locked').map((x) => x.panelId));
      outbox.expire();
    } else if (out.state === 'error') message = out.reason === 'schema' ? TEXT.schema : out.reason === 'signin' ? TEXT.signin : 'Could not load your rounds. Check your connection and try again.';
    listeners.forEach((fn) => fn());
  }
  // The judge accepts the server's statement for this meet: the app posts back its version, then loads the rounds.
  async function accept() {
    const meetId = meet(), st = statement;
    if (!meetId || !st || busy) return;
    busy = true; message = ''; listeners.forEach((fn) => fn());
    const r = await getJson(acceptRequest(meetId, st.version, token(meetId)));
    busy = false;
    const out = acceptOutcome(r.status, r.body);
    if (out === 'ok') { store.set(ACCEPTED_KEY, { ...(store.get(ACCEPTED_KEY, null) || {}), [meetId]: st.version }); statement = null; await load(); return; }
    if (out === 'changed') { statement = null; await load(); return; } // the statement changed: load the new one
    message = out.text || (out === 'offline' ? 'Could not reach the server. Check your connection and try again.' : out === 'signin' ? TEXT.signin : TEXT.notAccepted);
    listeners.forEach((fn) => fn());
  }
  // Self check-in for the meet. A refusal shows the server's own text.
  async function checkIn() {
    const meetId = meet();
    if (!meetId || busy) return;
    busy = true; message = ''; listeners.forEach((fn) => fn());
    const r = await getJson(checkInRequest(meetId, token(meetId)));
    busy = false;
    message = r.status >= 200 && r.status < 300 ? 'You are checked in.' : serverText(r.body) || (r.status === 0 ? 'Could not reach the server. Check your connection and try again.' : 'Could not check in. Try again.');
    listeners.forEach((fn) => fn());
  }
  // Push is registered again, with the session, whenever the signed-in account changed since the last registration
  // (a sign-in or a sign-out), for every meet this device knows. The account is kept only as a hash.
  async function syncPush() {
    const meets = [...new Set([meet(), ...Object.keys(store.get(DEVICE_KEY, null) || {})].filter(Boolean))];
    if (!meets.length) return;
    const me = await getJson({ url: '/api/v1/me', init: { credentials: 'same-origin', cache: 'no-store', headers: { accept: 'application/json' } } });
    if (me.status === 0 || me.status >= 500) return; // unknown: try at the next start
    const as = me.status === 200 && me.body && typeof me.body.id === 'string' ? 'in:' + hashOf(me.body.id) : 'out';
    if ((store.get(ASSIGNED_PUSH_KEY, null) || {}).as === as) return;
    let ok = true;
    for (const meetId of meets) { const r = await getJson(pushRequest(meetId, token(meetId))); ok = ok && r.status >= 200 && r.status < 300; }
    if (ok) store.set(ASSIGNED_PUSH_KEY, { as });
  }
  // The round's room on this device, or a new one. -> the room id, or null when this copy lacks the event.
  function open(panelId) {
    const round = (rounds || []).find((x) => x.panelId === panelId);
    if (!round) return null;
    const have = env.rooms().find((x) => x.assigned && x.assigned.meetId === meet() && x.assigned.panelId === panelId);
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
  window.addEventListener('online', () => outbox.online());
  outbox.flush();
  syncPush();
  return Object.freeze({
    meet, exchange, load, accept, checkIn, syncPush, open, submit, itemOf, outbox,
    rounds: () => rounds, statement: () => statement, message: () => message, busy: () => busy,
    roomEvent: (room) => roomEvent(env.data.events, room),
    onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
  });
}

// The one-time link in the address: taken out at once (with the switch on or off), so the token never stays on screen
// or in the history. -> the link to exchange, or null.
// on: the switch. With it off the address goes to My day and the link is dropped.
export function takeLink(on, loc = location, hist = history) {
  if (!hashHasLink(loc.hash)) return null;
  const link = on ? linkFromHash(loc.hash) : null;
  hist.replaceState(null, '', loc.pathname + loc.search + (link ? '#/meet' : '#/'));
  return link;
}
