// Speech Events: assigned rounds. "My rounds" (#/meet) lists the judge's assigned rounds;
// opening one makes a normal round from the round's codes and speaking order; on the Review screen, "Submit to
// organiser" sends the ranks and comments. The shared rules (the link, the list, the status and the outbox) are in
// core/assigned.js. The switch is ASSIGNED_ROUNDS_ON (assigned-flags.js): while it is off, app.js never
// calls createAssigned and the page calls no meet server; it only takes a one-time link out of the address, deletes old
// local copies (sweepAssigned), and turns push off where it was used (clearAssignedWorker). The client (the
// link page, the list, the session, push, hide and show) is core/assigned-client.js, the same in both apps.
// On an assigned round the page has no AI (app.js gives the round a gate with nothing on) and no practice path.
// The builders at the top are pure (Node tests call them); createAssigned does the storage and the network.
import { createRoom, roomEvent, present, makeEntry, newId, normCode, entryCap, MAX_ENTRIES_LIMIT, DEFAULT_PROFILE } from './room.js';
import { rangeError } from '../../core/points.js';
import { ballotComment } from './comments.js';
import { ASSIGNED_DEVICE_KEY, ASSIGNED_OUTBOX_KEY, ASSIGNED_MEET_KEY, ASSIGNED_ACCEPTED_KEY, ASSIGNED_MEETS_KEY, ASSIGNED_PUSH_KEY, ASSIGNED_HIDDEN_KEY, ASSIGNED_SESSION_KEY, ASSIGNED_LISTED_KEY, ASSIGNED_OPEN_KEY, ROOMS_KEY } from './store.js';
import { ranksProblems, noShows } from './ballot.js';
import { createOutbox, linkFromHash, hashHasLink, itemLine, meetHash, sentForGood, stoppedBySignin, queued, ballotDone, nextRound, sameJudged, sameBallot, changedLineShows, sessionMarkOf, TEXT } from '../../core/assigned.js';
import { createAssignedClient, readProfile, dropEndedMeets, turnOffPush, pushOffOnce } from '../../core/assigned-client.js';

// The keys live in store.js: never in a backup file, and a restore keeps the device's own (settings.js).
// The service-worker scope of this app (the same as offline.js registers): the key of the worker's record.
const WORKER_SCOPE = new URL('../', import.meta.url).pathname;
export const MEET_KEY = ASSIGNED_MEET_KEY; // { meetId }
export const OUTBOX_KEY = ASSIGNED_OUTBOX_KEY;
export const DEVICE_KEY = ASSIGNED_DEVICE_KEY; // { [meetId]: { token, row } } (older: the token alone) of a meet reached by a link
export const ACCEPTED_KEY = ASSIGNED_ACCEPTED_KEY;
// The client's storage keys (core/assigned-client.js).
export const KEYS = Object.freeze({ meet: ASSIGNED_MEET_KEY, outbox: ASSIGNED_OUTBOX_KEY, device: ASSIGNED_DEVICE_KEY, accepted: ASSIGNED_ACCEPTED_KEY,
  meets: ASSIGNED_MEETS_KEY, push: ASSIGNED_PUSH_KEY, hidden: ASSIGNED_HIDDEN_KEY, session: ASSIGNED_SESSION_KEY, listed: ASSIGNED_LISTED_KEY, open: ASSIGNED_OPEN_KEY });
// The fixed reminder above the comments on an assigned round.
export const CODES_NOTE = 'Use entry codes, not names.';
const str = (v, max = 80) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

// The longest code an assigned room keeps (the room trims it and writes it in capitals; the ballot sends the server's own).
const CODE_MAX = 40;
// True when two of the round's codes would be one entry in a room (they differ only in case or spaces at the ends):
// such a round cannot be judged on this device, and is not opened (the ballot could not name each code).
export function codesCollide(round) {
  const raw = serverCodes(round);
  return new Set(raw.map((c) => normCode(str(c, CODE_MAX)))).size !== raw.length;
}

// Why a round cannot be opened on this device, as the line to show, or '' when it can: a code that is blank or not text
// (the ballot could not name it), more entries than a room holds, or two codes one room would hold as one entry.
export function roundProblem(round) {
  const list = Array.isArray(round && round.source && round.source.speakers) ? round.source.speakers : [];
  if (list.some((s) => !s || typeof s.code !== 'string' || !s.code.trim()) || list.length > MAX_ENTRIES_LIMIT) return TEXT.codesUnusable;
  return codesCollide(round) ? TEXT.codesCollide : '';
}
// A room's rules profile with a cap that holds n entries (an assigned round may be larger than the profile's own cap).
// The ratings follow the round: a round that sends a points range this app can show (whole-number ends) offers ratings
// in it, and the judge may leave them all out. Any other round offers none: the room's own rule comes back.
const offersRatings = (round) => {
  const p = round.rules && round.rules.source && round.rules.source.points;
  return Boolean(p && typeof p === 'object' && Number.isFinite(p.min) && Number.isFinite(p.max) && !rangeError(p.min, p.max));
};
const rated = (profile, round) => {
  if (offersRatings(round)) return { ...profile, rating: { ...round.rules.points }, ratingOptional: true };
  if (profile.ratingOptional !== true) return profile;
  const { ratingOptional, ...rest } = profile;
  return { ...rest, rating: 'none' };
};
const holding = (profile, n) => (n > entryCap(profile) ? { ...profile, maxEntries: n } : profile);

// The room of a round for the list: 'Room D-12', or the name as it is when it begins with the word itself.
export function roomLabel(name) {
  const s = name == null ? '' : String(name).trim();
  return !s || /^room(?![a-z])/i.test(s) ? s : 'Room ' + s;
}

// The speaking order of an assigned round: its source holds speakers [{ code, order }]. -> [{ code }] in order.
export function speakingOrder(round) {
  const list = Array.isArray(round && round.source && round.source.speakers) ? round.source.speakers : [];
  return list.filter((s) => s && typeof s.code === 'string' && s.code.trim())
    .map((s, i) => ({ code: str(s.code, CODE_MAX), at: Number.isFinite(s.order) ? s.order : i + 1 }))
    .sort((a, b) => a.at - b.at).map(({ code }) => ({ code }));
}

// The codes of an assigned round as the server sent them, in speaking order: what the ballot names (the room keeps
// them trimmed and in capitals, and the judge may move entries; none is added or removed).
export function serverCodes(round) {
  const list = Array.isArray(round && round.source && round.source.speakers) ? round.source.speakers : [];
  return list.filter((s) => s && typeof s.code === 'string' && s.code.trim())
    .map((s, i) => ({ code: s.code, at: Number.isFinite(s.order) ? s.order : i + 1 })).sort((a, b) => a.at - b.at).map(({ code }) => code);
}
// True when a kept room must take the server's fields again: a new panel version, or other codes at the same one (a
// ballot refused as changed at the same version). An older room has no stored codes: its entries.
export function assignedRoomChanged(room, round) {
  const a = room.assigned;
  const had = Array.isArray(a.codes) ? a.codes : room.entries.map((e) => e.code);
  const now = Array.isArray(a.codes) ? serverCodes(round) : speakingOrder(round).map((e) => normCode(e.code));
  return a.panelVersion !== round.panelVersion || had.length !== now.length || had.some((c, i) => c !== now[i]);
}
const orderChanged = (room, round) => assignedRoomChanged({ ...room, assigned: { ...room.assigned, panelVersion: round.panelVersion } }, round);
// The same entries, in any order.
export const sameEntries = (room, round) => sameJudged({ kind: room.assigned.kind, codes: Array.isArray(room.assigned.codes) ? room.assigned.codes : null }, round);
// The same entries, and only the rest changed (the room, the time, another judge): the room takes it from the list and
// keeps all the judge's work, with nothing to check. seq: that list's number. -> room itself when nothing changed. The
// room's name is taken also when the entries changed: it is where the judge must be.
export function takeAssignedPlace(room, round, seq) {
  const a = room.assigned, src = round.source || {}, place = typeof src.room === 'string' ? str(src.room, 40) : a.room; // '': no room now
  if (!sameEntries(room, round) || (a.panelVersion === round.panelVersion && a.label === str(round.label))) return place === a.room ? room : { ...room, assigned: { ...a, room: place, roomSeq: seq } };
  const gone = room.profile.ratingOptional === true && !offersRatings(round); // no ratings in the round now: as in refreshAssignedRoom
  return { ...room, profile: rated(room.profile, round), round: str(round.label), ...(gone ? { entries: room.entries.map((e) => ({ ...e, rating: null })) } : {}), assigned: { ...a, panelVersion: round.panelVersion, schemaVersion: round.schemaVersion, label: str(round.label), room: place,
    rules: JSON.parse(JSON.stringify(round.rules)), recordingAllowed: round.recordingAllowed === true, listSeq: seq } };
}
// The room with the ballot that went: its ranks, ratings and no-shows. An entry that came back empty gets its comment again;
// words the room still has stay. "Check it" goes only when the room is then the ballot that went (open).
export function restoreSentRoom(room, payload) {
  const of = (m, code) => { const k = Object.keys(m || {}).find((x) => normCode(str(x, CODE_MAX)) === code); return k === undefined ? null : m[k]; };
  const away = (payload.no_show || []).map((c) => normCode(str(c, CODE_MAX)));
  const entries = room.entries.map((e) => ({ ...e, rank: of(payload.ranks, e.code), rating: of(payload.ratings, e.code), status: away.includes(e.code) ? 'noShow' : e.status === 'waiting' || e.status === 'noShow' ? 'done' : e.status,
    ...(ballotComment(e).trim() ? {} : { comment: of(payload.comments, e.code) || '' }) }));
  return { ...room, entries, reasonForRank: room.reasonForRank || payload.reason || '' };
}
const seqOf = (a) => Math.max(a.listSeq || 0, a.roomSeq || 0); // the newest list this copy took something from

// The room for an assigned round (createRoom options), or null when this copy lacks the event. data: the event data.
// owner: the owner the room is made under (core/assigned-client.js ownerFor: the link's device owner for a meet reached
// by a link, else the account's session mark): no other owner sees it.
export function assignedRoomOpts(round, data, meetId, now, owner, listSeq = null) {
  const event = data.events.get(round.event.id);
  const profile = data.profiles.get(DEFAULT_PROFILE);
  if (!event || !profile) return null;
  const entries = speakingOrder(round);
  return { event, profile: rated(holding(profile, entries.length), round), entries, round: str(round.label), now,
    assigned: { meetId, panelId: round.panelId, panelVersion: round.panelVersion, schemaVersion: round.schemaVersion, owner, kind: round.kind,
      label: str(round.label), room: str(round.source && round.source.room, 40), rules: JSON.parse(JSON.stringify(round.rules)), recordingAllowed: round.recordingAllowed === true, codes: serverCodes(round), listSeq } };
}
// A new room from those options: the normal room, marked assigned.
export function assignedRoom(opts) {
  const room = createRoom(opts);
  // meet_id and panel_id are the wire names a round of a meet carries; the practice paths check them.
  return Object.assign(room, { assigned: opts.assigned, meet_id: opts.assigned.meetId, panel_id: opts.assigned.panelId });
}

// A kept room the organiser changed since it was made (assignedRoomChanged): the room takes the server's fields again
// (speaking order, room, rules, label). An entry whose code is still in the round keeps what the judge gave it (rank,
// rating, comments, notes); an entry whose code left the round goes; a new code gets a new empty entry. changed: the
// line "Check it before you send." shows until the next submit.
export function refreshAssignedRoom(room, round, listSeq = null) {
  const a = room.assigned;
  const had = new Map(room.entries.map((e) => [e.code, e]));
  const seen = new Set();
  const entries = [];
  for (const { code } of speakingOrder(round)) {
    const c = normCode(code);
    if (!c || seen.has(c)) continue;
    seen.add(c);
    entries.push(had.get(c) || makeEntry(c, '', newId('e')));
  }
  // No ratings in the round now: a rating given before goes too, or it would be sent from no field on the screen.
  const gone = room.profile.ratingOptional === true && !offersRatings(round);
  const list = entries.map((e, i) => ({ ...e, ...(gone ? { rating: null } : {}), order: i + 1 }));
  return { ...room, profile: rated(holding(room.profile, list.length), round), round: str(round.label), entries: list, current: list.some((e) => e.id === room.current) ? room.current : (list[0] ? list[0].id : null),
    assigned: { ...a, panelVersion: round.panelVersion, schemaVersion: round.schemaVersion, kind: round.kind, label: str(round.label),
      room: str(round.source && round.source.room, 40), rules: JSON.parse(JSON.stringify(round.rules)), recordingAllowed: round.recordingAllowed === true, codes: serverCodes(round), listSeq, changed: true } };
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
  // Each code as the server sent it (the room keeps it trimmed and in capitals): the server compares codes exactly. A
  // round whose codes would collide is never opened (codesCollide), so each room code has one server code. An older
  // room has no stored codes: its own.
  const raw = Array.isArray(a.codes) ? a.codes : [];
  const rawOf = (code) => raw.find((c) => normCode(str(c, CODE_MAX)) === code) || code;
  const byRaw = (m) => Object.fromEntries(Object.entries(m).map(([k, v]) => [rawOf(k), v]));
  // codes: the round's codes as the server sent them, in speaking order (the server refuses a ballot for other entries:
  // 409 panel_changed). An older room has no stored codes: its entries.
  return { payload: { codes: Array.isArray(a.codes) ? a.codes.slice() : room.entries.map((e) => e.code), ranks: byRaw(ranks), ratings: byRaw(ratings), no_show: noShows(room).map((e) => rawOf(e.code)), comments: byRaw(comments), reason: String(room.reasonForRank || '') } };
}

// Where the ballot of an assigned round is now, for the Review screen: { id, tone, icon, label, save }. label: the state in
// a pill; save: the line in "Save a copy". item: its ballot in the outbox, or null. A change the judge makes after the
// submit is not in that ballot, so the screen says so until it goes too.
// listed: this round in the newest list, or null: the organiser may have changed it after the send. last: no round is left.
export function sendState(room, item, listed = null, last = false) {
  const s = (id, tone, icon, label, save) => ({ id, tone, icon, label, save, ...(last ? { last } : {}) });
  if (!item) return s('none', 'caution', 'circle', 'Not sent', 'Your ballot is only on this device. It is not sent yet.');
  // Locked, with changes here that the organiser does not have and nobody can send any more.
  if (item.closed) {
    const out = assignedPayload(room), more = 'The organizer has your ballot. It takes no more changes, so this page may differ from it.';
    return out.err || !sameBallot(out.payload, item.payload) || item.receipt.rev !== item.rev ? s('changed', 'caution', 'circle', 'Changes not sent', more) : s('sent', 'ok', 'circle-check', 'Sent', 'The organizer has your ballot.');
  }
  if (item.status === 'final') return s('closed', 'caution', 'circle-alert', 'Closed', 'The organizer has a ballot for this round and takes no more changes. This page may differ from it.');
  const has = Boolean(item.receipt); // an earlier rev of this ballot is in
  // Stopped by the sign-in, not by the organiser. The same ballot sent twice: the organiser has it (its receipt is for
  // this rev). Else the button sends the page as it is now.
  if (item.status === 'refused' && item.error === 'signin' && has && item.receipt.rev === item.rev) item = { ...item, status: 'sent' };
  if (item.status === 'refused' && item.error === 'signin') return s(has ? 'changed' : 'signin', 'caution', 'circle', has ? 'Changes not sent' : 'Not sent yet', (has ? 'The organizer has your earlier ballot. This one' : 'Your ballot') + ' is only on this device and is not sent yet. Sign in if the page asks, then press "' + (has ? TEXT.fix : TEXT.submit) + '".');
  if (item.status === 'refused') return s('refused', 'err', 'circle-alert', 'Refused', (has ? 'The organizer has your earlier ballot, but did not take this one.' : 'The organizer did not take your ballot.') + ' This one is only on this device.');
  if (['sent', 'discarded'].includes(item.status) && listed && !sameEntries(room, listed)) return s('reopen', 'caution', 'circle', 'Round changed', TEXT.changedAfter);
  if (item.status === 'discarded') return sendState(room, null, listed, last); // the organizer has none now
  const now = assignedPayload(room);
  const edited = Boolean(now.err) || !sameBallot(now.payload, item.payload);
  if (item.status === 'moved') return s('sent', 'ok', 'circle-check', 'Sent', 'The organizer has your ballot.' + (edited ? ' It takes no more changes, so this page may differ from it.' : ''));
  if (edited) return s('changed', 'caution', 'circle', 'Changes not sent', (item.status === 'sent' ? 'The organizer has the ballot you sent.' : 'The ballot you submitted waits to be sent.') + ' This page has changes that are not sent. To send them, press "' + (has ? TEXT.fix : TEXT.submit) + '".');
  if (item.status === 'sent') return s('sent', 'ok', 'circle-check', 'Sent', 'The organizer has your ballot.');
  return s('waiting', 'caution', 'circle', 'Waiting to be sent', (has ? 'Your fix' : 'Your ballot') + ' is saved on this device and waits to be sent.');
}

// The Review screen's finish line for an assigned round (HTML). line: itemLine of its ballot on the device.
// One full-width button and one line under it. state: sendState(...), or null. After a good send: "Ballot sent", the way to
// the next round, and a quiet way back to the ranks (rank: that link); "Send the fix" comes only with a change.
export function submitLineHtml(item, esc, changed = false, listSeq = null, state = null, rank = '') {
  const label = item && item.receipt ? TEXT.fix : TEXT.submit;
  const done = sentForGood(item); // the server's last word: nothing more goes
  const sent = Boolean(state) && state.id === 'sent' && !changed;
  const reopen = Boolean(state) && state.id === 'reopen'; // the judge opens the changed round again, from My rounds
  const said = reopen ? TEXT.changedAfter : changed && changedLineShows(item, listSeq) ? TEXT.roundChanged : state && state.id === 'changed' && (item.closed || ['sent', 'waiting', 'sending'].includes(item.status)) ? TEXT.notSentChanges : itemLine(item, listSeq);
  const only = Boolean(item && item.closed) && !sent; // nothing offers to send them
  const line = `${sent ? `<p data-asg-sent><span class="asg-check" aria-hidden="true">✓</span><strong>${TEXT.ballotSent}</strong></p>` : ''}<p role="status" data-asg-line>${esc(said)}</p>`;
  const act = reopen ? `<a class="b primary" href="#/meet" data-key="asg-submit">${TEXT.myRounds}</a>` : sent ? `<a class="b primary" href="#/meet" data-key="asg-submit">${state.last ? TEXT.myRounds : TEXT.nextRound}</a>${done ? '' : `<a class="b quiet" href="${esc(rank)}" data-asg-change>${TEXT.change}</a>`}`
    : `<button class="b primary" type="button" data-vact="asg-submit" data-key="asg-submit"${done ? ' disabled' : ''}>${label}</button>`;
  return `<div class="review-submit-line asg-submit-line">${only ? line : sent ? line + act : act + line}</div>`;
}


// ---------- local copies end ----------
// The outbox as the sweep reads it: it never sends (no flush runs on it). The page part makes its own, which sends.
const quietOutbox = (store, now) => createOutbox({ store, key: OUTBOX_KEY, meetsKey: ASSIGNED_MEETS_KEY, now, fetch: () => Promise.reject(new Error('quiet')),
  deviceToken: () => '', online: () => false, random: Math.random, setTimer: () => 0, clearTimer: () => {}, newId: () => '' });

// The room with its own last day when its meet record is gone (core: withLastDay), from its own dates.
const dated = (room, outbox) => outbox.withLastDay(room, room.assigned.meetId, [room.createdAt, room.openedAt, room.updatedAt]);
// True when this room is an assigned round the device must no longer keep (lock + receipt, 2 days after the meet, or with
// no meet record past its own last day).
// app.js saveRoom refuses such a room, so a screen or an Undo that still holds it cannot write it back.
export function assignedGone(store, now, room, outbox = quietOutbox(store, now)) {
  const a = room && room.assigned;
  return Boolean(a && a.meetId && (outbox.isGone(a.meetId, a.panelId, room.id) || outbox.pastLastDay(dated(room, outbox), a.meetId)));
}

// Deletes every assigned room the device must no longer keep, also one never submitted. For a meet that ended 2 days
// ago, its token, its statement answer and the meet itself go too. app.js runs it at every start, with the switch on or
// off; the page part runs it again whenever a ballot leaves the outbox. -> the number of rooms deleted.
export function sweepAssigned(store, now, outbox = quietOutbox(store, now)) {
  outbox.expire();
  const all = store.get(ROOMS_KEY, []);
  const list = Array.isArray(all) ? all : [];
  const keep = list.filter((r) => !assignedGone(store, now, r, outbox)).map((r) => (r && r.assigned && r.assigned.meetId ? dated(r, outbox) : r));
  if (keep.length !== list.length || keep.some((r) => !list.includes(r))) store.set(ROOMS_KEY, keep);
  // The client's own keys forget an ended meet (core); the worker's record drops its token at the next write (start).
  dropEndedMeets(store, KEYS, outbox);
  return list.length - keep.length;
}

// With the switch off: if a page with the switch on ever registered push here, push is turned off (core: turnOffPush):
// the worker's record holds no device token, and the subscription ends. A device that never used the feature gets no
// record. The same as Debate's client does with the switch off.
export function clearAssignedWorker(store, nav = globalThis.navigator) {
  return pushOffOnce(store, ASSIGNED_PUSH_KEY, WORKER_SCOPE, nav); // the shared rule (core/assigned-client.js)
}

// Clear this device (settings-screen.js): before, how many ballots for the organiser have not been sent (the judge is
// told they will be lost); after, the worker's record holds no device token and push is turned off here, so nothing
// of a meet can show on this device again. hadPush: push was used here (the queue key was in the cleared data).
export function unsentBallots(store) {
  return Object.values(store.get(ASSIGNED_OUTBOX_KEY, null) || {}).filter((x) => x && (['waiting', 'sending', 'held', 'discarded'].includes(x.status) || stoppedBySignin(x))).length;
}
// The record and the subscription are local and cheap to clear, so Clear this device always clears them.
export async function clearAssignedDevice(nav = globalThis.navigator) {
  return turnOffPush(WORKER_SCOPE, nav);
}

// Hidden rounds: app.js leaves them out of env.rooms() through the client's visible() (hidden, or not this owner's
// now), so a hidden room cannot be opened or read until a later call shows it again. With the switch off every
// assigned room is left out.

// The page part: the shared client (core/assigned-client.js, the same in both apps) with this app's adapter, and what
// is this app's own: opening a round as a room, and submitting a room's ballot. env: the app env (store, now, ui, data,
// rooms, saveRoom, go, refresh, live). Made only while the switch is on.
export function createAssigned(env) {
  const store = env.store;
  const keptMeets = () => (store.get(ROOMS_KEY, []) || []).map((r) => r && r.assigned && r.assigned.meetId);
  // The session check also tells the AI part (page-ai.js): signed out, or another account than the last check saw, closes
  // AI at once and asks again. The first check compares with the mark stored on the device; when the first check got no
  // answer, the next answer counts as a change, because nobody knows whose AI answer the page holds.
  let seen = (store.get(ASSIGNED_SESSION_KEY, null) || {}).mark, answered = false;
  const checkProfile = async (fetch) => {
    const out = await readProfile(fetch).catch(() => ({ state: 'unknown' })); // no connection or a time-out: no answer too
    if (out.state === 'unknown') { if (!answered) seen = null; return out; }
    const mark = sessionMarkOf(out.profile), other = seen !== undefined && seen !== mark;
    seen = mark; answered = true;
    if (out.state === 'out' || other) env.ai?.signedOut?.();
    return out;
  };
  let listOpen = false; // My rounds is the screen now (assigned-screen.js)
  const client = createAssignedClient({
    readProfile: checkProfile,
    store, keys: KEYS, on: true, kind: 'speech', lockPrefix: 'tabula-events-assigned', now: env.now, workerScope: WORKER_SCOPE,
    pointsFallback: { min: 1, max: 100, step: 1 },
    // A quiet save: the page says nothing when the browser does not save this.
    keep: (key, v) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* kept in memory */ } },
    keptMeets, // the session mark is the client's own (core/assigned-client.js)
    hidden: () => (env.leaveHidden ? env.leaveHidden() : env.refresh()), // a hidden room on screen leaves it (app.js)
    copies: (meetId, panelId) => copiesOf(store.get(ROOMS_KEY, []) || [], meetId, panelId),
    dropped: () => { if (sweepAssigned(store, env.now, client.outbox)) env.refresh(); client.worker(); }, // its room goes; the worker's record follows
    resumed: () => (env.leaveHidden ? env.leaveHidden() : env.refresh()),
    listShown: () => listOpen,
    toast: (text, o) => env.ui.toast(text, { key: 'assigned', ...o }),
    dismissToast: (key) => env.ui.dismissToast(key),
    statementDue: (meetId) => { if (env.statementDue) env.statementDue(meetId); },
    reown: (from, to, meetId) => { if (reownRooms(store, from, to, meetId)) env.refresh(); },
    live: () => (env.live ? env.live() : true), // false once this page lost the writer
  });
  // The round's room on this device, or a new one. -> the room id, or null when this copy lacks the event, or the round
  // is not in the list the server returned, or it is hidden since.
  function open(panelId) {
    const round = client.listed(panelId);
    if (!round) return null;
    const problem = roundProblem(round);
    if (problem) { env.ui.toast(problem, { kind: 'error', key: 'assigned' }); return null; }
    const meetId = client.meet();
    const by = client.ownerFor(meetId); // the device's for a meet reached by a link, else this account's
    const kept = roomOf(store.get(ROOMS_KEY, []) || [], meetId, panelId, by);
    const have = kept ? { ...kept, openedAt: env.now(), lastDay: undefined } : null; // opened again: its own last day counts from here (dated)
    const listSeq = client.listSeq(); // the call this list came from
    if (have) { // this owner's own room only
      env.saveRoom(have);
      // A room made from a newer list (another page) is never rewritten from this older one.
      if (Number.isFinite(have.assigned.listSeq) && !(listSeq >= have.assigned.listSeq)) return have.id;
      // The organiser changed the round since the room was made (a new version, or other codes), or its ballot was
      // refused as changed: it takes the server's fields again, and now comes from this list (listSeq: a refusal before
      // this list's call no longer holds its ballot). An unchanged room keeps its own number (Debate stamps every
      // open): an older number can only hold a ballot, never release one.
      const refused = client.refusedChanged(meetId, panelId);
      if (refused || assignedRoomChanged(have, round)) {
        // The same entries, and their ballot went: another speaking order or room is nothing to check.
        const next = refreshAssignedRoom(have, round, listSeq), item = client.itemOf(meetId, panelId);
        // The entries are again those of the ballot that went (a change was undone): the room shows that ballot.
        if (!refused && !sameEntries(have, round) && item && (item.status === 'sent' || queued(item)) && Array.isArray(item.codes) && sameJudged(item, round)) {
          const back = restoreSentRoom(next, item.payload);
          env.saveRoom(ballotDone(item, assignedPayload(back)) ? { ...back, assigned: { ...back.assigned, changed: false } } : back);
        }
        else env.saveRoom(!refused && sameEntries(have, round) && (!orderChanged(have, round) || (item && ballotDone(item, assignedPayload(have)))) ? { ...next, assigned: { ...next.assigned, changed: have.assigned.changed } } : next);
      }
      return have.id;
    }
    const opts = assignedRoomOpts(round, env.data, meetId, env.now(), by, listSeq);
    if (!opts) return null;
    const room = assignedRoom(opts);
    env.saveRoom(room);
    return room.id;
  }
  function submitRoom(room) {
    const out = assignedPayload(room);
    if (out.err) { env.ui.toast(out.err, { kind: 'error', key: 'assigned-missing' }); return false; }
    env.ui.dismissToast('assigned-missing'); // nothing is missing any more
    const a = room.assigned;
    if (!client.visible(a.meetId, a.panelId, a.owner)) { env.ui.toast(TEXT.notOpenHere, { kind: 'error', key: 'assigned' }); return false; } // hidden, or another account's
    const item = client.submit(a.meetId, { panelId: a.panelId, panelVersion: a.panelVersion, schemaVersion: a.schemaVersion, kind: a.kind, codes: out.payload.codes, listSeq: a.listSeq }, out.payload);
    // The judge checked it and it goes: the line "Check it before you send." ends (not when nothing was queued).
    if (a.changed && queued(item)) env.saveRoom({ ...room, assigned: { ...a, changed: false } });
    return true;
  }
  // Room-based names, so the client's own submit(meetId, round, payload) and itemOf(meetId, panelId) stay as they are.
  const itemOfRoom = (room) => (room && room.assigned ? client.itemOf(room.assigned.meetId, room.assigned.panelId) : null);
  const mustCheck = (room) => Boolean(room.assigned.changed) && !ballotDone(itemOfRoom(room), assignedPayload(room)); // not when the ballot went as it is
  const listedRoom = (room) => (room && room.assigned && room.assigned.meetId === client.meet() && client.listSeq() >= seqOf(room.assigned) ? client.listed(room.assigned.panelId) : null);
  const usable = (r) => Boolean(env.data.events.get(r.event.id)) && !roundProblem(r); // this copy can open it
  const noneLeft = (room) => { const rounds = client.rounds(), m = client.meet(); return Boolean(rounds && room.assigned.meetId === m) && !nextRound(rounds, (r) => client.itemOf(m, r.panelId), env.now(), usable).next; };
  // True while this room's ballot still needs the judge (a tapped notice does not leave it).
  const unsentRoom = (room) => Boolean(room && room.assigned) && !ballotDone(itemOfRoom(room), assignedPayload(room));
  // The room, the time or the panel can change: a room of this device takes that from the newest list.
  client.onChange(() => {
    const meetId = client.meet(), rounds = client.rounds(), seq = client.listSeq();
    if (!meetId || !rounds || !rounds.length || !(env.live ? env.live() : true)) return;
    for (const r of store.get(ROOMS_KEY, []) || []) {
      const a = r && r.assigned, round = a && a.meetId === meetId && a.owner === client.ownerFor(meetId) && seq >= seqOf(a) ? client.listed(a.panelId) : null;
      const next = round ? takeAssignedPlace(r, round, seq) : r;
      if (next !== r) env.saveRoom(next);
    }
  });
  queueMicrotask(client.start); // after app.js handed over a link the page was opened with
  return Object.freeze({
    setListOpen: (on) => { listOpen = on; },
    ...client, open, submitRoom, itemOfRoom, mustCheck, listedRoom, usable, noneLeft, unsentRoom, checkSession: client.liveCheck,
    roomEvent: (room) => roomEvent(env.data.events, room),
  });
}

// The owner's room for a round. After a move there can be two (an earlier link's and the account's): the one the judge
// changed last; one that was only opened comes after any other. The other one stays in the list of rooms.
const changedAt = (r) => (r.updatedAt > r.createdAt ? r.updatedAt : 0);
// Every room of a round on the device, and whether it differs from a ballot (core: prune).
export const copiesOf = (rooms, meetId, panelId) => rooms.filter((x) => x && x.assigned && x.assigned.meetId === meetId && x.assigned.panelId === panelId)
  .map((r) => ({ id: r.id, owner: r.assigned.owner, at: changedAt(r), differs: (item) => { const out = assignedPayload(r); return Boolean(out.err) || !sameBallot(out.payload, item.payload); } }));
export function roomOf(rooms, meetId, panelId, owner) {
  return rooms.filter((x) => x && x.assigned && x.assigned.meetId === meetId && x.assigned.panelId === panelId && x.assigned.owner === owner).sort((a, b) => changedAt(b) - changedAt(a))[0];
}

// Rooms owned by from are owned by to now: a link for a meet the account reached first moves the account's rooms of
// that meet to the device (that meet only). -> how many moved.
export function reownRooms(store, from, to, meetId) {
  const list = store.get(ROOMS_KEY, []) || [];
  let n = 0;
  const next = list.map((r) => (r && r.assigned && r.assigned.owner === from && r.assigned.meetId === meetId ? (n++, { ...r, assigned: { ...r.assigned, owner: to } }) : r));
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
export const linkIsBad = (hash) => typeof hash === 'string' && hashHasLink(hash) && !linkFromHash(hash);
export function takeLink(on, loc = location, hist = history) {
  if (!hashHasLink(loc.hash)) return null;
  const link = on ? linkFromHash(loc.hash) : null;
  hist.replaceState(null, '', loc.pathname + loc.search + (link ? meetHash(link.meetId) : '#/'));
  return link;
}
