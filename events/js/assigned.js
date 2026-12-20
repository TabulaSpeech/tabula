// Speech Events: assigned rounds. "My rounds" (#/meet) lists the judge's assigned rounds;
// opening one makes a normal round from the round's codes and speaking order; on the Review screen, "Submit to
// organiser" sends the ranks and comments. The shared rules (the link, the list, the status and the outbox) are in
// core/assigned.js. The switch is ASSIGNED_ROUNDS_ON (assigned-flags.js), off by default: while it is off, app.js never
// calls createAssigned and the page calls nothing; it only takes a one-time link out of the address. The client (the
// link page, the list, the session, push, hide and show) is core/assigned-client.js, the same in both apps.
// On an assigned round the page has no AI (app.js gives the round a gate with nothing on) and no practice path.
// The builders at the top are pure (Node tests call them); createAssigned does the storage and the network.
import { createRoom, roomEvent, present, DEFAULT_PROFILE } from './room.js';
import { ballotComment } from './comments.js';
import { ASSIGNED_DEVICE_KEY, ASSIGNED_OUTBOX_KEY, ASSIGNED_MEET_KEY, ASSIGNED_ACCEPTED_KEY, ASSIGNED_MEETS_KEY, ASSIGNED_PUSH_KEY, ASSIGNED_HIDDEN_KEY, ASSIGNED_SESSION_KEY, ASSIGNED_LISTED_KEY, ROOMS_KEY } from './store.js';
import { ranksProblems, noShows } from './ballot.js';
import { createOutbox, linkFromHash, hashHasLink, itemLine, createHideState, meetHash } from '../../core/assigned.js';
import { createAssignedClient, dropEndedMeets, turnOffPush } from '../../core/assigned-client.js';

// The keys live in store.js: never in a backup file, and a restore keeps the device's own (settings.js).
// The service-worker scope of this app (the same as offline.js registers): the key of the worker's record.
const WORKER_SCOPE = new URL('../', import.meta.url).pathname;
export const MEET_KEY = ASSIGNED_MEET_KEY; // { meetId }
export const OUTBOX_KEY = ASSIGNED_OUTBOX_KEY;
export const DEVICE_KEY = ASSIGNED_DEVICE_KEY; // { [meetId]: device token } of a judge with no account
export const ACCEPTED_KEY = ASSIGNED_ACCEPTED_KEY;
// The client's storage keys (core/assigned-client.js).
export const KEYS = Object.freeze({ meet: ASSIGNED_MEET_KEY, outbox: ASSIGNED_OUTBOX_KEY, device: ASSIGNED_DEVICE_KEY, accepted: ASSIGNED_ACCEPTED_KEY,
  meets: ASSIGNED_MEETS_KEY, push: ASSIGNED_PUSH_KEY, hidden: ASSIGNED_HIDDEN_KEY, session: ASSIGNED_SESSION_KEY, listed: ASSIGNED_LISTED_KEY });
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
// owner: the session mark the room is made under (core/assigned-client.js owner): another account never sees it.
export function assignedRoomOpts(round, data, meetId, now, owner) {
  const event = data.events.get(round.event.id);
  const profile = data.profiles.get(DEFAULT_PROFILE);
  if (!event || !profile) return null;
  return { event, profile, entries: speakingOrder(round), round: str(round.label), now,
    assigned: { meetId, panelId: round.panelId, panelVersion: round.panelVersion, schemaVersion: round.schemaVersion, owner, kind: round.kind || 'speech',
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
  const done = Boolean(item && (item.status === 'final' || item.status === 'moved')); // the server's last word: nothing more goes
  return `<div class="review-submit-line asg-submit-line"><p role="status" data-asg-line>${esc(itemLine(item))}</p><button class="b primary" type="button" data-vact="asg-submit" data-key="asg-submit"${done ? ' disabled' : ''}>${label}</button></div>`;
}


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
  // The client's own keys forget an ended meet (core); the worker's record drops its token at the next write (start).
  dropEndedMeets(store, KEYS, outbox);
  return list.length - keep.length;
}

// With the switch off: if a page with the switch on ever registered push here, push is turned off (core: turnOffPush):
// the worker's record holds no device token, and the subscription ends. A device that never used the feature gets no
// record. The same as Debate's client does with the switch off.
export function clearAssignedWorker(store, nav = globalThis.navigator) {
  if (store.get(ASSIGNED_PUSH_KEY, null) == null) return Promise.resolve(false);
  return turnOffPush(WORKER_SCOPE, nav);
}

// Clear this device (settings-screen.js): before, how many ballots for the organiser have not been sent (the judge is
// told they will be lost); after, the worker's record holds no device token and push is turned off here, so nothing
// of a meet can show on this device again. hadPush: push was used here (the queue key was in the cleared data).
export function unsentBallots(store) {
  return Object.values(store.get(ASSIGNED_OUTBOX_KEY, null) || {}).filter((x) => x && ['waiting', 'sending', 'held'].includes(x.status)).length;
}
export async function clearAssignedDevice(hadPush, nav = globalThis.navigator) {
  return hadPush ? turnOffPush(WORKER_SCOPE, nav) : false;
}

// Hidden rounds (core/assigned.js createHideState): app.js leaves them out of env.rooms(), with the switch on or off,
// so a hidden room cannot be opened or read until a later call shows it again.
export const hideState = (store) => createHideState({ store, key: ASSIGNED_HIDDEN_KEY });
// owner: the session mark now (ownerNow). A room is hidden when its meet is hidden, or it is another account's. A room
// of a meet reached by a link is the device's ("device:<meet id>"), whoever is signed in.
export const ownerNow = (store) => (store.get(ASSIGNED_SESSION_KEY, null) || {}).mark || 'out';
export const roomHidden = (hide, room, owner) => Boolean(room && room.assigned && (hide.isHidden(room.assigned.meetId, room.assigned.panelId)
  || (room.assigned.owner !== owner && room.assigned.owner !== 'device:' + room.assigned.meetId)));

// The page part: the shared client (core/assigned-client.js, the same in both apps) with this app's adapter, and what
// is this app's own: opening a round as a room, and submitting a room's ballot. env: the app env (store, now, ui, data,
// rooms, saveRoom, go, refresh, live). Made only while the switch is on.
export function createAssigned(env) {
  const store = env.store;
  const keptMeets = () => (store.get(ROOMS_KEY, []) || []).map((r) => r && r.assigned && r.assigned.meetId);
  const client = createAssignedClient({
    store, keys: KEYS, on: true, kind: 'speech', lockPrefix: 'tabula-events-assigned', now: env.now, workerScope: WORKER_SCOPE,
    pointsFallback: { min: 1, max: 100, step: 1 },
    keptMeets, // the profile read and the session mark are the client's own (core/assigned-client.js)
    hidden: () => (env.leaveHidden ? env.leaveHidden() : env.refresh()), // a hidden room on screen leaves it (app.js)
    dropped: () => { if (sweepAssigned(store, env.now, client.outbox)) env.refresh(); client.worker(); }, // its room goes; the worker's record follows
    resumed: () => (env.leaveHidden ? env.leaveHidden() : env.refresh()),
    toast: (text, o) => env.ui.toast(text, { ...o, key: 'assigned' }),
    reown: (from, to, meetId) => { if (reownRooms(store, from, to, meetId)) env.refresh(); },
    live: () => (env.live ? env.live() : true), // false once this page lost the writer
  });
  // The round's room on this device, or a new one. -> the room id, or null when this copy lacks the event, or the round
  // is not in the list the server returned, or it is hidden since.
  function open(panelId) {
    const round = client.listed(panelId);
    if (!round) return null;
    const meetId = client.meet();
    const by = client.ownerFor(meetId); // the device's for a meet reached by a link, else this account's
    const have = (store.get(ROOMS_KEY, []) || []).find((x) => x && x.assigned && x.assigned.meetId === meetId && x.assigned.panelId === panelId && x.assigned.owner === by);
    if (have) return have.id; // this account's own room only
    const opts = assignedRoomOpts(round, env.data, meetId, env.now(), by);
    if (!opts) return null;
    const room = assignedRoom(opts);
    env.saveRoom(room);
    return room.id;
  }
  function submitRoom(room) {
    const out = assignedPayload(room);
    if (out.err) { env.ui.toast(out.err, { kind: 'error', key: 'assigned' }); return false; }
    const a = room.assigned;
    if (!client.visible(a.meetId, a.panelId, a.owner)) { env.ui.toast('This round is not open on this device now. Open it again from My rounds.', { kind: 'error', key: 'assigned' }); return false; } // hidden, or another account's
    client.submit(a.meetId, { panelId: a.panelId, panelVersion: a.panelVersion, schemaVersion: a.schemaVersion, kind: a.kind }, out.payload);
    return true;
  }
  // Room-based names, so the client's own submit(meetId, round, payload) and itemOf(meetId, panelId) stay as they are.
  const itemOfRoom = (room) => (room && room.assigned ? client.itemOf(room.assigned.meetId, room.assigned.panelId) : null);
  client.start();
  return Object.freeze({
    ...client, open, submitRoom, itemOfRoom, checkSession: client.liveCheck,
    roomEvent: (room) => roomEvent(env.data.events, room),
  });
}

// Rooms owned by from are owned by to now: the same account's first account_mark (every meet), or a link for a meet
// the account reached first (meetId: that meet only). -> how many moved.
export function reownRooms(store, from, to, meetId) {
  const list = store.get(ROOMS_KEY, []) || [];
  let n = 0;
  const next = list.map((r) => (r && r.assigned && r.assigned.owner === from && (meetId === undefined || r.assigned.meetId === meetId) ? (n++, { ...r, assigned: { ...r.assigned, owner: to } }) : r));
  if (n) store.set(ROOMS_KEY, next);
  return n;
}

// The one-time link in the address: taken out at once (with the switch on or off), so the token never stays on screen
// or in the history; with the switch on the address becomes #/meet/<meet id>. -> the link for the link page, or null.
// on: the switch. With it off the address goes to My day and the link is dropped.
// early: the link text assets/link-boot.js took out of the address in <head> (it left #/meet/<meet id> there). With the
// switch off the address goes to My day. -> the link for the link page, or null.
export function takeEarlyLink(on, early, loc = location, hist = history) {
  if (typeof early !== 'string' || !hashHasLink(early)) return null;
  const link = on ? linkFromHash(early) : null;
  if (!link) hist.replaceState(null, '', loc.pathname + loc.search + '#/');
  return link;
}
export function takeLink(on, loc = location, hist = history) {
  if (!hashHasLink(loc.hash)) return null;
  const link = on ? linkFromHash(loc.hash) : null;
  hist.replaceState(null, '', loc.pathname + loc.search + (link ? meetHash(link.meetId) : '#/'));
  return link;
}
