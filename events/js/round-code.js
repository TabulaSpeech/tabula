// Speech Events: open a team round with a round code, and send its ballot. A signed-in judge types the code on My day;
// the round opens as a normal room (the event, the entries in speaking order, the time). The judge times, ranks and
// comments as in any room. On Review, the judge sends one ballot: each student gets only their own rank and comment.
// The server is the switch: the feature is on only for a team whose profile entry says speechSend true. While it is
// off, the page draws what it draws today. A ship switch comes first: SPEECH_SEND_ON (round-code-flags.js) is false
// until release, and while it is false app.js never makes this part, so the page makes no new request at all. With
// it on: no sign-in cookie, no calls; with the cookie, one profile read at page load (how the page learns the server's
// switch), and again only when the cookie comes back after it was gone.
// The builders at the top are pure (Node tests call them). roundCall is the one network adapter of this feature: every
// request goes through it (the profile read too). createRoundCode does the storage and the page part; the HTML is in
// round-code-view.js. The routes, shapes and error codes are the server contract's.
import { createRoom, present, entryCap, DEFAULT_PROFILE, MAX_ENTRIES_LIMIT } from './room.js';
import { noShows } from './ballot.js';
import { ROOM_MAX, submitCard } from './cards.js';
import { CARD_TOAST_KEY } from './card-change.js';
import { ballotComment } from './comments.js';
import { ROUND_CODES_KEY, ROOMS_KEY, CARDS_KEY } from './store.js';
import { readProfile } from '../../core/assigned-client.js';
import { sessionMarkOf, MARK_ACCOUNT } from '../../core/assigned.js';
import { foldHtml, lineHtml as lineViewHtml, sheetBodyHtml, sheetFootHtml } from './round-code-view.js';
import { openSheet } from '../../core/sheet.js';

export const CODES_KEY = ROUND_CODES_KEY;
// Toast keys. core/ui.js reuses a toast with the same key and keeps its first action, so the Undo of "Round opened."
// has a key of its own: no other message can show that Undo.
export const UNDO_KEY = 'round-code-undo';
export const NOTE_KEY = 'round-code-note';
// The stored value: { [roomId]: { code, uncertain } }, plus MARK_FIELD: the session mark last read on this device, so a
// page opened offline still shows the judge's own rounds (and no one else's).
export const MARK_FIELD = '@mark';
export const ROUND_LABEL = 'Practice round';
export const NO_NAME = 'No longer on the team';
export const COMMENT_MAX = 10000;
export const BODY_MAX = 1048576;
export const DAY_MS = 24 * 60 * 60 * 1000;
export const TIMEOUT_MS = 15000;
const BASE = '/api/v1/practice/speech-rounds/';
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const COOKIE = /(?:^|;\s*)tabula_si=1(?:;|$)/;

export const TEXT = Object.freeze({
  fold: 'Open a round with a code', team: 'Team', code: 'Round code', open: 'Open', opening: 'Opening…',
  codeShape: 'The round code has 8 characters.',
  offlineOpen: 'You are offline. Opening a round needs a connection.',
  offlineSend: 'The ballot stays on this device. Send it when you are back online.',
  opened: 'Round opened.', undone: 'The round is removed from this device.',
  sendBy: (t) => 'Send by ' + t, send: 'Send ballot', sendAgain: 'Send again', sending: 'Sending…',
  sheetTitle: 'Send ballot',
  about: (n, of) => 'About ' + n + ' of ' + of + ' students get this ballot.',
  own: 'Each student gets only their own rank and comment.',
  ownNoCount: 'A student gets only their own rank and comment.',
  only: 'Only ranks and comments are sent. Your reason for rank and private notes stay here.',
  showName: 'Show my name',
  final: 'Nothing is sent until you press Send. You can\'t take it back after you send.',
  notNow: 'Not now', sendButton: 'Send',
  sent: (n, of) => 'Sent to ' + n + ' of ' + of + ' students.',
  sentNoCount: 'Ballot sent.',
  reload: 'Tabula could not check your sign-in on this page. Reload the page while online, then send.',
  teamOff: 'Sending is off for this team right now. The ballot stays on this device.',
  tryNotSent: 'This try was not sent. The earlier try may have gone.',
  earlierMay: 'The earlier try may have gone.',
  noAnswer: 'No answer from the server. The ballot may have gone. Send again to check.',
  uncertainLine: 'Tabula could not confirm the ballot was sent. Send again sends the same ballot.',
  uncertainReload: 'Tabula could not confirm the ballot was sent. Send again. Tabula then checks if the ballot already went.',
  editsNotSent: 'Changes made after the last try are not sent.',
  noCode: 'Open this round again with its code to send the ballot.',
  late: 'The time to send this ballot has passed. Copy the comments instead.',
  changed: 'This round\'s entries changed on this device. Open it again with its code.',
  ranks: 'Give each rank once, from 1 with no gap. Leave a rank empty if you do not rank that entry.',
  tooLongOne: (n) => 'The comment for entry ' + n + ' is over 10,000 characters. Shorten it.',
  tooBig: (list) => 'This ballot is too large to send. Shorten the comments for ' + list + '.',
  cantOpen: 'This round can\'t open in this app yet.',
  notSaved: 'The round was not saved. The device storage is full or blocked.',
  left: (list) => 'Removed here because the coach took them out of the round: ' + list + '.',
  notHere: 'This round is not open for this account. Sign in with the account that opened it.',
  // The server's answers (errorText).
  reach: 'Could not reach the server. Nothing was sent.',
  signedOut: 'You are signed out. Sign in, then try again.',
  tooMany: 'Too many tries. Wait a few minutes, then try again.',
  otherJudge: 'This round code is for a different judge.',
  off: 'Sending is off right now. The ballot stays on this device.',
  teamClosed: 'This team can\'t take ballots right now. Nothing was sent.',
  noRound: 'No round has that code. Check the round code and try again.',
  cannotOpen: 'You cannot open rounds for this team. Ask its coach.',
  hasBallot: 'This round already has a ballot.',
  couldNotOpen: 'Tabula could not open this round. Try again.',
  ended: 'This code has ended. Ask the coach to type the ballot.',
  cannotSend: 'You cannot send for this team. Ask its coach. Nothing was sent.',
  hasBallotUncertain: 'This round already has a ballot. If you sent it a moment ago, it went through.',
  hasBallotSure: 'This round already has a ballot. Nothing was sent.',
  roundChanged: 'This round changed. Open it again with its code.',
  couldNotSend: 'Tabula could not send this. Check the ranks, and keep each comment to 10,000 characters.',
  other: 'Something went wrong. Nothing was sent. Try again in a minute.',
});

// ---------- the switch and the teams ----------
// The teams the feature is on for, from a profile read ({ state, profile }, core/assigned-client.js readProfile):
// each team whose entry has speechSend === true. Anything else (no key, a value that is not the boolean true, signed
// out, unknown) is none. A cached profile is none too, as for practiceSend: only a fresh answer turns a team on (this
// file never stores the profile; a caller that passes one from storage marks it cached).
export function teamsFrom(read) {
  if (!read || read.state !== 'in' || read.cached || !read.profile || !Array.isArray(read.profile.programs)) return [];
  return read.profile.programs.filter((p) => p && p.speechSend === true && typeof p.id === 'string' && ID.test(p.id))
    .map((p) => ({ id: p.id, name: typeof p.name === 'string' && p.name.trim() ? p.name.trim().slice(0, 80) : 'Team' }));
}
// True when the page has the sign-in cookie (the only cookie this file reads; it holds no secret).
export const signedInCookie = (cookie) => COOKIE.test(String(cookie || ''));

// The round code from what the judge typed or pasted (a line, a link): uppercased, the one run of 8 code characters
// in it, or two runs of 4 split by a single hyphen or space ("KQXW-MRTZ"). '' when there is none or more than one.
const CODE_RUN = /^[ABCDEFGHJKMNPQRSTVWXYZ2-9]+$/;
export function codeFrom(text) {
  const parts = String(text || '').toUpperCase().split(/([^A-Z0-9]+)/); // word, separator, word, ...
  const found = new Set();
  for (let i = 0; i < parts.length; i += 2) {
    const w = parts[i], sep = parts[i + 1], next = parts[i + 2];
    if (w.length === 8 && CODE_RUN.test(w)) found.add(w);
    if (w.length === 4 && (sep === '-' || sep === ' ') && next && next.length === 4 && CODE_RUN.test(w + next)) found.add(w + next);
  }
  return found.size === 1 ? [...found][0] : '';
}
// What Open sends: the code found in the text, else 8 other characters as typed (the server then says "No round").
export const codeToSend = (typed) => { const t = String(typed || '').trim(); return codeFrom(t) || (/^\S{8}$/.test(t) ? t : ''); };

// ---------- opening a round ----------
// A rules profile with a cap that holds n entries.
const holding = (profile, n) => (n > entryCap(profile) ? { ...profile, maxEntries: n } : profile);
const whole = (v) => Number.isInteger(v) && v >= 0;
// A time from the server: epoch ms (the server contract). NaN for anything else.
export const timeOf = (v) => (Number.isInteger(v) ? v : NaN);
// The time the ballot is due: 24 h after the round's time. The code item is swept then too.
export const sendByAt = (at) => at + DAY_MS;
const nameOf = (n) => (typeof n === 'string' && n.trim() ? n.trim().slice(0, 80) : NO_NAME);

// The room options for an Open reply -> { opts } or { err } (a line to show). data: the event data. The room keeps the
// server's entry numbers as its codes (they may have gaps), in the server's speaking order.
export function roomOptsFromOpen(reply, data, now) {
  const r = reply || {};
  if (r.event === 'congress') return { err: TEXT.cantOpen };
  const event = typeof r.event === 'string' && data && data.events ? data.events.get(r.event) : null;
  if (!event || event.id === 'congress') return { err: TEXT.cantOpen };
  const profile = data.profiles.get(DEFAULT_PROFILE);
  const at = timeOf(r.at);
  const list = Array.isArray(r.entries) ? r.entries : null;
  if (!profile || typeof r.id !== 'string' || !ID.test(r.id) || !Number.isFinite(at) || !list || !list.length || list.length > MAX_ENTRIES_LIMIT) return { err: TEXT.couldNotOpen };
  const seen = new Set();
  for (const e of list) {
    if (!e || !Number.isInteger(e.entry) || e.entry < 1 || seen.has(e.entry)) return { err: TEXT.couldNotOpen };
    seen.add(e.entry);
  }
  const entries = list.map((e) => {
    const listed = Array.isArray(e.names) && e.names.length ? e.names : [null];
    const names = listed.map(nameOf);
    return { code: String(e.entry), name: names.join(', '), names };
  });
  const of = whole(r.studentCount) ? r.studentCount : list.reduce((k, e) => k + (Array.isArray(e.names) ? e.names.filter((n) => n !== null).length : 0), 0);
  const n = r.ballotCount === null ? null : whole(r.ballotCount) ? r.ballotCount : of; // null: the count is not given, so the sheet shows none
  const place = typeof r.place === 'string' ? r.place.trim().slice(0, ROOM_MAX) : '';
  return { opts: { event, profile: holding(profile, entries.length), entries, round: ROUND_LABEL, now, place,
    teamRound: { roundId: r.id, event: event.id, at, count: { n, of } },
    numbers: Object.fromEntries(list.map((e) => [String(e.entry), e.entry])) } };
}
// A new room from those options, marked as a team round of this owner and team. No code and no names in the mark.
export function teamRoom(opts, programId, owner, makeId) {
  const room = createRoom({ ...opts, makeId });
  const map = {};
  for (const e of room.entries) map[e.id] = opts.numbers[e.code];
  return Object.assign(room, { teamRound: { ...opts.teamRound, programId, owner, map } });
}
// A kept room opened again: the server's entries now. An entry whose number is still in the round keeps what the
// judge gave it; a number that left goes; a new number gets a new empty entry. The map follows.
export function reopenedRoom(room, opts) {
  const byNumber = new Map(room.entries.map((e) => [room.teamRound.map[e.id], e]));
  const fresh = createRoom({ ...opts });
  const entries = [], map = {};
  fresh.entries.forEach((f, i) => {
    const num = opts.numbers[f.code], had = byNumber.get(num);
    const e = { ...(had ? { ...had, name: f.name } : f), order: i + 1 };
    entries.push(e); map[e.id] = num;
  });
  return { ...room, profile: holding(room.profile, entries.length), entries, current: entries.some((e) => e.id === room.current) ? room.current : (entries[0] ? entries[0].id : null),
    teamRound: { ...room.teamRound, at: opts.teamRound.at, event: opts.teamRound.event, count: opts.teamRound.count, map } };
}

// The entries a second Open took out of a kept room, in words for the toast: "entry 4" for a round entry, and "an
// entry you added here" for one the judge added on this device (it has no number).
export function removedWords(kept, next) {
  return kept.entries.filter((e) => !next.entries.some((x) => x.id === e.id))
    .map((e) => (kept.teamRound.map[e.id] ? 'entry ' + kept.teamRound.map[e.id] : 'an entry you added here'));
}

// ---------- the ballot ----------
// Characters as the server counts them (the server contract): JS string length after trim, in UTF-16 units. An emoji
// or a character outside the basic plane counts as two.
export const charCount = (s) => s.length;
const rankOf = (e) => (e.rank == null || e.rank === '' ? null : Number(e.rank));
const listWords = (nums) => (nums.length === 1 ? 'entry ' + nums[0] : 'entries ' + nums.slice(0, -1).join(', ') + ' and ' + nums[nums.length - 1]);

// The body that leaves the device -> { body, text, bytes } or { err }. Only the program, the code, one result per entry
// the round has now ({ entry, rank, comment }, through the map, never the room codes) and showName. Checked here
// first: the entries are the round's, the ranks run 1..k once, each comment fits, the whole fits.
export function ballotBody(room, { programId, code, showName } = {}) {
  const t = room && room.teamRound;
  if (!t || !t.map) return { err: TEXT.changed };
  const map = t.map, has = (id) => Object.prototype.hasOwnProperty.call(map, id);
  const entries = room.entries || [];
  const ids = Object.keys(map);
  if (entries.length !== ids.length || entries.some((e) => !has(e.id)) || new Set(entries.map((e) => e.id)).size !== entries.length
    || ids.some((id) => !Number.isInteger(map[id]) || map[id] < 1)) return { err: TEXT.changed };
  const away = new Set(noShows(room).map((e) => e.id));
  const ranks = present(room).map(rankOf).filter((v) => v !== null);
  const sorted = ranks.slice().sort((a, b) => a - b);
  if (sorted.some((v, i) => !Number.isInteger(v) || v !== i + 1)) return { err: TEXT.ranks };
  const results = entries.map((e) => ({ entry: map[e.id], rank: away.has(e.id) ? null : rankOf(e), comment: ballotComment(e).trim() }))
    .sort((a, b) => a.entry - b.entry);
  const long = results.find((x) => charCount(x.comment) > COMMENT_MAX);
  if (long) return { err: TEXT.tooLongOne(long.entry) };
  const body = { programId, code, results, showName: showName === true };
  const text = JSON.stringify(body);
  const enc = new TextEncoder();
  const bytes = enc.encode(text).length;
  if (bytes > BODY_MAX) {
    // Name the longest comments, enough of them that cutting them would make the ballot fit.
    let over = bytes - BODY_MAX;
    const names = [];
    for (const x of results.map((x) => ({ entry: x.entry, size: enc.encode(JSON.stringify(x.comment)).length })).sort((a, b) => b.size - a.size)) {
      if (over <= 0) break;
      names.push(x.entry); over -= x.size;
    }
    return { err: TEXT.tooBig(listWords(names.sort((a, b) => a - b))) };
  }
  return { body, text, bytes };
}

// ---------- the server's answers ----------
// True when the server took this round's ballot.
export const sentOk = (t) => Boolean(t && t.sent && (t.sent.n != null || t.sent.ok === true));
// True when an answer says the feature is off: 503 speech_rounds_off, or a 404 that is not "no such round".
export const isOff = (status, body) => { const c = body && body.error; return (status === 503 && c === 'speech_rounds_off') || (status === 404 && c !== 'no_such_round'); };
// The line for an answer. route: 'open' | 'send'. uncertain: the last Send of this round did not get an answer.
export function errorText(route, status, body, { uncertain = false } = {}) {
  const c = body && typeof body === 'object' ? body.error : undefined;
  if (status === 0) return TEXT.reach;
  if (status === 401) return TEXT.signedOut;
  if (status === 429) return TEXT.tooMany;
  if (status === 403 && c === 'not_your_round') return TEXT.otherJudge;
  if (isOff(status, body)) return TEXT.off;
  if (status === 503 && c === 'congress_off') return TEXT.cantOpen;
  if ((status === 503 && (c === 'team_data_off' || c === 'team_data_closed')) || (status === 403 && c === 'team_data_not_enabled') || (status === 423 && c === 'program_pending_delete')) return TEXT.teamClosed;
  if (route === 'open') {
    if (status === 404) return TEXT.noRound;
    if (status === 403) return TEXT.cannotOpen;
    if (status === 409) return TEXT.hasBallot;
    if (status === 400) return TEXT.couldNotOpen;
    return TEXT.other;
  }
  if (status === 404) return TEXT.ended;
  if (status === 403) return TEXT.cannotSend;
  if (status === 409) return c !== 'already_judged' ? TEXT.other : uncertain ? TEXT.hasBallotUncertain : TEXT.hasBallotSure;
  if (status === 400) return c === 'bad_ballot' ? TEXT.roundChanged : c === 'bad_program_id' ? TEXT.other : TEXT.couldNotSend;
  return TEXT.other;
}

// ---------- the network adapter (the only requests of this feature) ----------
// A fetch with the 15 s limit.
const browserFetch = (url, o) => globalThis.fetch(url, o);
export const timedFetch = (fetcher = browserFetch) => (url, o) => fetcher(url, { ...o, signal: AbortSignal.timeout(TIMEOUT_MS) });
// One POST to a speech-round route. text: the JSON body (sent byte for byte). The session cookie is the account on these
// routes (the server contract), so no account header goes. -> { status, body } (status 0 when the
// server could not be reached or took too long).
export async function roundCall(path, text, fetcher = browserFetch) {
  try {
    const res = await timedFetch(fetcher)(BASE + path, { method: 'POST', credentials: 'same-origin', cache: 'no-store', referrerPolicy: 'strict-origin',
      headers: { 'content-type': 'application/json', 'X-Tabula': '1' }, body: text });
    return { status: res.status, body: await res.json().catch(() => null) };
  } catch { return { status: 0, body: null }; }
}
// The profile read (core/assigned-client.js readProfile) with the same limit. Never throws: a failure is 'unknown'.
export async function readTeams(fetcher = browserFetch) {
  try { return await readProfile(timedFetch(fetcher)); } catch { return { state: 'unknown' }; }
}

// ---------- the code items on this device ----------
const plain = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
export const readCodes = (store) => { const v = store.get(CODES_KEY, null); return plain(v) ? v : {}; };
const writeCodes = (store, v) => (Object.keys(v).length ? store.set(CODES_KEY, v) : (store.del(CODES_KEY), true));
export function dropCode(store, roomId) { const all = readCodes(store); if (!(roomId in all)) return false; delete all[roomId]; writeCodes(store, all); return true; }
// At page start (beside sweepAssigned): the code items of rounds 24 h past their time, or of rooms no longer here.
// No timers. -> how many went.
export function sweepRoundCodes(store, now) {
  const all = readCodes(store);
  const rooms = new Map((store.get(ROOMS_KEY, []) || []).filter((r) => r && r.teamRound).map((r) => [r.id, r]));
  let n = 0;
  for (const id of Object.keys(all)) {
    if (id === MARK_FIELD) continue;
    const r = rooms.get(id), at = r && r.teamRound.at;
    if (!r || !plain(all[id]) || !(Number.isFinite(at) && now() <= sendByAt(at))) { delete all[id]; n++; }
  }
  if (n) writeCodes(store, all);
  return n;
}
// Take ?program=<id> out of the address before the first render (it stays in memory). -> the id, or null.
export function takeProgram(loc = globalThis.location, hist = globalThis.history) {
  const url = new URL(loc.href);
  if (!url.searchParams.has('program')) return null;
  const id = url.searchParams.get('program');
  url.searchParams.delete('program');
  hist.replaceState(hist.state, '', url.pathname + url.search + url.hash);
  return ID.test(id || '') ? id : null;
}

// ---------- the page part ----------
// env: the app env (store, now, ui, data, rooms, saveRoom, go, day, refresh, leaveHidden). program: the ?program= id
// taken at start, or null. win: window-like (document, navigator, addEventListener) for tests.
export function createRoundCode(env, program = null, win = globalThis) {
  const store = env.store, doc = win.document;
  const fetcher = win === globalThis ? undefined : win.fetch.bind(win); // tests pass a fake window; the page uses the adapter's own
  let offNow = false; // the server said the feature is off (until the page loads again)
  let teams = [], fresh = false, mark = 'out', had = false, turn = 0, busy = false, foldOpen = false, typed = '', team = null, msg = '';
  const frozen = new Map(); // roomId -> the exact body text of a try that got no answer
  const lines = new Map(); // roomId -> the last message on the Review line
  let sheet = null;
  // On: a profile read on this page answered (fresh) and names a team with speechSend, for a known account mark.
  const on = () => fresh && teams.length > 0 && mark.startsWith(MARK_ACCOUNT);
  // On for this round's own team: a kept round of a team that is off now cannot send.
  const teamOn = (r) => on() && Boolean(r && r.teamRound) && teams.some((t) => t.id === r.teamRound.programId);
  const cookie = () => { try { return signedInCookie(doc.cookie); } catch { return false; } };
  const allRooms = () => store.get(ROOMS_KEY, []) || [];
  const storedMark = () => { const m = readCodes(store)[MARK_FIELD]; return typeof m === 'string' ? m : 'out'; };
  // The mark is written only once the feature is in use here (a team is on, or a team round is kept), so a signed-in
  // judge who never used it gets no new stored value.
  const keepMark = (m) => {
    const all = readCodes(store);
    if (all[MARK_FIELD] === m) return;
    if (!(MARK_FIELD in all) && !teams.length && !allRooms().some((r) => r && r.teamRound)) return;
    all[MARK_FIELD] = m; writeCodes(store, all);
  };
  // The session ended or changed: AI closes on the whole page and asks the account server again (page-ai.js).
  const closeAI = () => env.ai?.signedOut?.();
  const call = async (path, text) => { const r = await roundCall(path, text, fetcher); if (r.status === 401) closeAI(); return r; };
  // No cookie: signed out. The stored mark says so too, so a later page opened offline never shows the last account.
  const signedOut = () => { turn++; teams = []; fresh = false; mark = 'out'; if (storedMark() !== 'out') keepMark('out'); parkCards(mark); };
  // The card of a hidden round leaves My day: it waits in the room (no names, no code) until its owner is back.
  function parkCards(m) {
    let cards = store.get(CARDS_KEY, []) || [], moved = false;
    const next = allRooms().map((r) => {
      if (!r || !r.teamRound) return r;
      const t = r.teamRound;
      if (t.owner !== m && r.cardId && cards.some((c) => c && c.id === r.cardId)) {
        const card = cards.find((c) => c && c.id === r.cardId);
        cards = cards.filter((c) => c !== card); moved = true;
        return { ...r, teamRound: { ...t, card } };
      }
      if (t.owner === m && t.card) {
        const { card, ...rest } = t;
        if (!cards.some((c) => c && c.id === card.id)) cards = [...cards, card];
        moved = true;
        return { ...r, teamRound: rest };
      }
      return r;
    });
    if (moved) { store.set(ROOMS_KEY, next); store.set(CARDS_KEY, cards); }
  }
  // A session change: the rounds of any other owner hide, and their codes and frozen bodies go.
  // atStart: the page's first check. AI asked its own question at the same start, so a first sign-in closes nothing then.
  function setMark(m, atStart) {
    const was = mark;
    mark = m;
    if (m === 'out' || (was !== m && (!atStart || was.startsWith('in:')))) closeAI();
    keepMark(m);
    parkCards(m);
    const all = readCodes(store);
    let dropped = false;
    for (const r of allRooms()) {
      if (!r || !r.teamRound || r.teamRound.owner === m) continue;
      frozen.delete(r.id); lines.delete(r.id);
      if (r.id in all) { delete all[r.id]; dropped = true; }
    }
    if (dropped) writeCodes(store, all);
    if (was !== m) after();
  }
  // After the profile read answers or the session changes: a hidden round leaves the screen, and a Review line on
  // screen takes the new state (the Review screen drew it before the answer came).
  const after = () => {
    if (env.leaveHidden) env.leaveHidden(); else if (env.refresh) env.refresh();
    if (typeof doc.querySelectorAll !== 'function') return;
    for (const el of doc.querySelectorAll('[data-rc-room]')) {
      const r = allRooms().find((x) => x && x.id === el.dataset.rcRoom);
      if (r && visible(r)) el.outerHTML = lineHtml(r);
    }
  };

  const lost = () => { had = false; closeAI(); signedOut(); after(); };
  async function check(atStart = false) {
    had = cookie();
    if (!had || globalThis.TabulaDemo) { signedOut(); after(); return; }
    const my = ++turn;
    const read = await readTeams(fetcher);
    if (my !== turn) return; // a sign-out or a newer check came first: this answer is old
    if (read.state !== 'out' && !cookie()) { lost(); return; }
    if (read.state === 'in') { fresh = true; teams = teamsFrom(read); setMark(sessionMarkOf(read.profile), atStart); after(); return; }
    if (read.state === 'out') { teams = []; fresh = false; setMark('out'); after(); return; }
    teams = []; fresh = false; after(); // unknown (offline, a timeout, another answer): off; the judge's own rounds stay
  }
  // The read again only when the cookie went from absent to present (sign-in in another tab), once per change.
  function changed() {
    if (doc.visibilityState === 'hidden') return;
    const now = cookie();
    if (now && !had) check();
    else if (!now && had) lost();
  }
  // At start: the device's last mark shows the judge's own rounds until the read answers (offline, they stay).
  if (cookie() && !globalThis.TabulaDemo) { mark = storedMark(); parkCards(mark); check(true); } else if (!globalThis.TabulaDemo) signedOut();
  win.addEventListener('pageshow', changed);
  doc.addEventListener('visibilitychange', changed);

  const visible = (r) => Boolean(r && r.teamRound && mark.startsWith(MARK_ACCOUNT) && r.teamRound.owner === mark);
  const codeOf = (roomId) => { const c = readCodes(store)[roomId]; return plain(c) && typeof c.code === 'string' ? c : null; };
  const setCode = (roomId, item) => { const all = readCodes(store); all[roomId] = item; return writeCodes(store, all); };
  const programOf = () => (teams.length === 1 ? teams[0].id : teams.some((t) => t.id === team) ? team : teams.some((t) => t.id === program) ? program : teams[0] ? teams[0].id : null);

  // ----- My day: the fold -----
  function mountFold(el) {
    // A round deleted on this device loses its code once its Undo is gone (the start sweep does the same).
    if (!(env.ui.pendingUndo && env.ui.pendingUndo())) { try { sweepRoundCodes(store, env.now); } catch { /* the next start sweeps */ } }
    if (!on() || !el) return;
    const foot = el.querySelector('.md-foot');
    const html = foldHtml({ open: foldOpen, teams, team: programOf(), code: typed, msg, busy, text: TEXT });
    if (foot) foot.insertAdjacentHTML('beforebegin', html); else el.insertAdjacentHTML('beforeend', html);
    const fold = el.querySelector('#rc-fold');
    fold.addEventListener('toggle', () => { foldOpen = fold.open; });
    const input = fold.querySelector('#rc-code');
    input.addEventListener('input', () => { const c = codeFrom(input.value); if (c && c !== input.value) input.value = c; typed = input.value; });
    const pick = fold.querySelector('#rc-team');
    if (pick) pick.addEventListener('change', () => { team = pick.value; });
    fold.querySelector('#rc-form').addEventListener('submit', (e) => { e.preventDefault(); openCode(fold); });
  }
  const say = (fold, text) => { msg = text; const p = doc.getElementById('rc-msg'); if (p) p.textContent = text; };
  async function openCode(fold) {
    if (busy || !on()) return;
    if (!cookie()) { closeAI(); say(fold, TEXT.signedOut); return; }
    const code = codeToSend(typed);
    if (!code) { say(fold, TEXT.codeShape); fold.querySelector('#rc-code').focus(); return; }
    if (win.navigator && win.navigator.onLine === false) { say(fold, TEXT.offlineOpen); return; }
    const programId = programOf();
    busy = true; say(fold, TEXT.opening);
    const busyBtn = (on2) => { const b = doc.getElementById('rc-open'); if (b) b.setAttribute('aria-disabled', String(on2)); };
    busyBtn(true);
    const by = mark;
    const r = await call('open', JSON.stringify({ programId, code }));
    busy = false;
    busyBtn(false);
    if (by !== mark) { say(fold, ''); return; } // the account changed while it was out
    if (r.status !== 200 || !r.body || typeof r.body !== 'object') {
      const text = errorText('open', r.status, r.body);
      if (isOff(r.status, r.body)) { // the fold hides; the toast says why, and focus goes to the screen title
        teams = []; offNow = true; msg = ''; env.ui.toast(text, { key: NOTE_KEY }); env.refresh();
        // Covers screens whose refresh keeps focus: the fold (and its button) is gone, so focus moves to the title.
        const title = doc.getElementById('screen-title'); if (title) title.focus();
        return;
      }
      say(fold, text);
      return;
    }
    const out = roomOptsFromOpen(r.body, env.data, env.now());
    if (out.err) { say(fold, out.err); return; }
    const kept = allRooms().find((x) => x && x.teamRound && x.teamRound.roundId === out.opts.teamRound.roundId && x.teamRound.owner === mark);
    if (kept) {
      const next = reopenedRoom(kept, out.opts);
      const gone = removedWords(kept, next);
      env.saveRoom(next);
      const was = codeOf(kept.id);
      // A round whose code ended takes the new code (the coach gave one); a ballot already sent needs none.
      if (kept.teamRound.ended && !kept.teamRound.sent) { const { ended, ...rest } = next.teamRound; env.saveRoom({ ...next, teamRound: rest }); }
      // The new code is kept; a frozen body holds the old one, so it goes. An unanswered try stays uncertain, so a 409
      // still reads "it went through", and Send again builds the body again with the new code.
      if (!kept.teamRound.sent) { setCode(kept.id, { code, uncertain: Boolean(was && was.uncertain) }); frozen.delete(kept.id); }
      if (gone.length) env.ui.toast(TEXT.left(gone.join(', ')), { key: NOTE_KEY });
      lines.delete(kept.id);
      say(fold, ''); typed = ''; foldOpen = false;
      env.go('round', kept.id);
      return;
    }
    const room = teamRoom(out.opts, programId, mark);
    const card = env.day ? env.day.addCard({ event: out.opts.event, tournament: '', round: ROUND_LABEL, roomLabel: out.opts.place }) : null;
    const link = card ? env.day.linkNewRound(room, card.id) : { round: room, card: null };
    if (env.saveRoom(link.round) === false) {
      if (link.card) store.set(CARDS_KEY, (store.get(CARDS_KEY, []) || []).filter((c) => !(c && c.id === link.card.id))); // no card for a room that is not there
      say(fold, TEXT.notSaved); return;
    }
    if (link.card) env.day.saveCard({ ...link.card, startsAt: out.opts.teamRound.at });
    setCode(room.id, { code, uncertain: false });
    say(fold, ''); typed = ''; foldOpen = false;
    env.go('round', room.id);
    const cardId = link.card ? link.card.id : null;
    env.ui.toast(TEXT.opened, { key: UNDO_KEY, action: { label: 'Undo', name: 'Undo: open round', run: () => undoOpen(room.id, cardId) } });
  }
  // Undo after Open: the card, the room and the code item go. The server keeps its own record; the code still works.
  function undoOpen(roomId, cardId) {
    store.set(ROOMS_KEY, allRooms().filter((r) => !(r && r.id === roomId)));
    if (cardId) store.set(CARDS_KEY, (store.get(CARDS_KEY, []) || []).filter((c) => !(c && c.id === cardId)));
    dropCode(store, roomId); frozen.delete(roomId); lines.delete(roomId);
    if (env.ui.dismissToast) env.ui.dismissToast(UNDO_KEY);
    env.ui.toast(TEXT.undone, { key: NOTE_KEY });
    if (String((win.location && win.location.hash) || '').includes(roomId)) env.go('rooms'); else after();
  }

  // ----- Review: the line and the send sheet -----
  // What the line shows for a room: { text, button, done }.
  function lineState(r) {
    const t = r.teamRound;
    if (t.sent) return !sentOk(t) ? { text: lines.get(r.id) || TEXT.hasBallot, done: true } : { text: t.sent.n == null ? TEXT.sentNoCount : TEXT.sent(t.sent.n, t.sent.of), done: true, ok: true };
    if (t.ended) return { text: TEXT.ended, done: true };
    const item = codeOf(r.id);
    if (!item) return { text: env.now() > sendByAt(t.at) ? TEXT.late : TEXT.noCode };
    const by = TEXT.sendBy(timeWords(sendByAt(t.at)));
    const held = frozen.get(r.id);
    const extra = held && ballotBodyFor(r, item, held).text !== held ? ' ' + TEXT.editsNotSent : '';
    const last = lines.get(r.id);
    if (offNow) return { text: TEXT.off };
    if (!teamOn(r)) return { text: !fresh ? TEXT.reload : TEXT.teamOff }; // no button: nothing can go now
    const text = (last || (item.uncertain ? (held ? TEXT.uncertainLine : TEXT.uncertainReload) : by)) + extra;
    return { text, button: item.uncertain ? TEXT.sendAgain : TEXT.send, busy: busy };
  }
  // The body as it would go now, with the showName of a frozen try (so only real edits count as a change).
  const ballotBodyFor = (r, item, held) => ballotBody(r, { programId: r.teamRound.programId, code: item.code, showName: held ? JSON.parse(held).showName === true : false });
  const timeWords = (ms) => new Date(ms).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' });
  const lineHtml = (r) => (visible(r) ? lineViewHtml(lineState(r), TEXT, r.id) : '');

  // The Send button: Send again goes straight out with the same bytes; a first Send opens the sheet.
  function sendClick(r, redraw) {
    if (!visible(r) || busy || offNow) return;
    if (!teamOn(r)) { redraw(); return; }
    const item = codeOf(r.id);
    if (!item || r.teamRound.sent || r.teamRound.ended) { redraw(); return; }
    const held = frozen.get(r.id);
    if (held) { send(r, held, redraw); return; }
    // After a reload an unanswered try has no frozen body: the sheet opens again and the body is built again from the room.
    openSendSheet(r, item, redraw);
  }
  function openSendSheet(r, item, redraw) {
    let showName = false, err = '';
    const opener = doc.activeElement;
    sheet = openSheet({
      title: TEXT.sheetTitle, escLayer: env.ui.escLayer, behind: 'header, main', className: 'rc-sheet', keys: false, opener,
      render(body) {
        body.innerHTML = sheetBodyHtml({ count: r.teamRound.count, showName, err, text: TEXT });
        const box = body.querySelector('#rc-show-name');
        box.addEventListener('change', () => { showName = box.checked; });
      },
      renderFoot(foot) {
        foot.innerHTML = sheetFootHtml(TEXT);
        foot.querySelector('[data-rc="not-now"]').addEventListener('click', () => sheet.close());
        foot.querySelector('[data-rc="send"]').addEventListener('click', () => {
          const now = env.rooms().find((x) => x.id === r.id);
          if (!now || !visible(now)) { sheet.close(); redraw(); return; }
          const out = ballotBody(now, { programId: now.teamRound.programId, code: item.code, showName });
          if (out.err) { err = out.err; sheet.refresh(); return; }
          sheet.close(false);
          send(now, out.text, redraw);
        });
      },
    });
  }
  async function send(r, text, redraw) {
    if (win.navigator && win.navigator.onLine === false) { lines.set(r.id, TEXT.offlineSend); redraw('rc-line'); return; }
    const roundId = r.teamRound.roundId, by = mark, item = codeOf(r.id);
    if (!item || busy || offNow || !teamOn(r)) { redraw(); return; }
    if (!cookie()) { closeAI(); lines.set(r.id, TEXT.signedOut); redraw('rc-line'); return; }
    busy = true; lines.set(r.id, TEXT.sending); redraw();
    const res = await call(encodeURIComponent(roundId) + '/ballot', text);
    busy = false;
    const now = allRooms().find((x) => x && x.id === r.id);
    if (!now) return;
    // Another account now: only a ballot the server took is recorded (the room is hidden; its code is gone already).
    const took = res.status === 200 && Boolean(res.body) && res.body.ok === true;
    // A null sentCount: the ballot went and the count is not given. ok tells it from a ballot that was already there (n: null).
    const sentMark = () => (res.body.sentCount === null ? { n: null, of: now.teamRound.count.of, ok: true } : { n: Math.min(whole(res.body.sentCount) ? res.body.sentCount : 0, now.teamRound.count.of), of: now.teamRound.count.of });
    if (by !== mark) { if (took && !now.teamRound.sent) finish(now, { sent: sentMark() }, true); redraw(); return; }
    if (sentOk(now.teamRound)) { redraw(); return; } // a success already recorded stays
    // No answer, or a server error with no known code: the ballot may have gone. The exact bytes wait for Send again.
    // A 200 that is not { ok: true } is read the same way.
    if (res.status === 0 || (res.status === 200 && !took) || (res.status >= 500 && !KNOWN_5XX.has(res.body && res.body.error))) {
      frozen.set(r.id, text); setCode(r.id, { code: item.code, uncertain: true }); lines.set(r.id, TEXT.noAnswer);
      if (!now.teamRound.uncertain) env.saveRoom({ ...now, teamRound: { ...now.teamRound, uncertain: true } }); // the Review pills read it
      redraw('rc-line'); return;
    }
    const uncertain = Boolean(item && item.uncertain);
    if (took) {
      finish(now, { sent: sentMark() }, true);
    } else if (res.status === 409 && res.body && res.body.error === 'already_judged') { // judged, cancelled, or a lost race
      finish(now, { sent: { n: null, of: now.teamRound.count.of } });
      lines.set(r.id, errorText('send', 409, res.body, { uncertain }));
    } else if (res.status === 404 && !isOff(res.status, res.body)) {
      finish(now, { ended: true });
    } else {
      if (isOff(res.status, res.body)) { teams = []; offNow = true; } // the fold and the button hide; the ballot stays here
      lines.set(r.id, uncertain ? afterUncertain(errorText('send', res.status, res.body)) : errorText('send', res.status, res.body));
    }
    redraw('rc-line');
  }
  // The server's error codes on a 5xx that are an answer (not a failure the ballot may have gone through).
  const KNOWN_5XX = new Set(['speech_rounds_off', 'congress_off', 'team_data_off', 'team_data_closed']);
  // The round is done with the server: the code item and any frozen body go; the room keeps the outcome.
  // closed: the server took the ballot, so the round is done and its card submitted (as "Mark submitted" does, with
  // no Undo: a sent ballot cannot come back).
  // A card parked in a hidden room (another account now) is submitted there, so it comes back closed. A waiting
  // "Mark submitted" Undo goes, so it cannot open a sent round again.
  function finish(room, mark2, closed = false) {
    const { uncertain, ...t } = room.teamRound;
    const parked = closed && t.card && !t.card.submittedAt ? { card: submitCard(t.card, env.now()) } : {};
    env.saveRoom({ ...room, ...(closed ? { state: 'done' } : {}), teamRound: { ...t, ...mark2, ...parked } });
    if (closed && env.day && room.cardId) { const card = env.day.card(room.cardId); if (card && !card.submittedAt) env.day.saveCard(submitCard(card, env.now())); }
    if (closed && env.ui.dismissToast) env.ui.dismissToast(CARD_TOAST_KEY);
    dropCode(store, room.id); frozen.delete(room.id); lines.delete(room.id);
  }
  // A definite refusal after an earlier try that got no answer: only this try is known not to have gone.
  const afterUncertain = (text) => (text.includes('Nothing was sent.') ? text.replace('Nothing was sent.', TEXT.tryNotSent) : text + ' ' + TEXT.earlierMay);

  return Object.freeze({ visible, lineHtml, sendClick, mountFold, check, on, lineState,
    // Test hooks: the state the page holds in memory (never stored), and the send step after the sheet.
    _frozen: (roomId) => frozen.get(roomId) || null, _sendForTest: (r, text) => send(r, text, () => {}) });
}

(globalThis.TabulaEvents = globalThis.TabulaEvents || {}).roundCode = Object.freeze({ teamsFrom, codeFrom, roomOptsFromOpen, ballotBody, errorText });
