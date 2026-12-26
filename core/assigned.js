// Shared code for Tabula Debate and Tabula Speech Events: assigned rounds. The app lists the judge's assigned rounds
// ("My rounds"), opens one into the normal judging screen, and submits the ballot to the organiser.
// Generic words only (core-words.test.mjs). No DOM: each app draws its own screens and passes in fetch, storage, the
// clock and timers, so Node tests can run every rule here with fakes.
//
// The server answers under /api/v1/meets/<meet id>/:
//   POST device    { link_token }  -> { device_token, same_account, account_mark, row_mark }   (a one-time link,
//                                     exchanged once; same_account: true when the link's judge row is the signed-in
//                                     account's own, with that account's account_mark echoed (work moves only when
//                                     it is the page's own live account);
//                                     row_mark: an opaque mark of the judge row, the same for every link of that row)
//   GET  my-rounds                 -> { schema_version, statement: { version, text }, recording_allowed, meet_ends, kinds,
//                                     rounds: [...] }   (kinds: the meet's ballot kinds; each round has its own kind)
//                                     or 403 { error: 'statement_required', statement } until the judge accepts
//                                     also, both optional: free_to_go (true: the judge may leave) and standby: [{ name,
//                                     starts_at, time_zone, note }] (times when the judge waits as a spare)
//   POST accept    { version }     -> 2xx when the judge accepts the statement (once per meet and statement version)
//   POST push      { push_token }  -> 204 (sent again on every sign-in and sign-out, so the server can check the account)
//   POST check-in  {}              -> 2xx when the judge checks in
//   POST links/renew { token }     -> 2xx: "Ask for a new link" (a link that no longer works)
//   POST handoff   { kind }        -> 201 { link }: a link to the same meet in the other app, for this judge. It works once,
//                                     for a few minutes; the other app opens it as any link (handoffLink checks it first)
//   GET  notices/<notice id>       -> the text of a push (the service worker fetches it)
// and outside one meet: GET /api/v1/meets -> { meets: [{ id, kinds }], signed_in } (every device token in one header;
// signed_in: the answer used a session, so a missing account meet is gated), and
// GET /api/v1/meets/push/key -> { key } (the public push key, no session).
// Every call sends the signed-in session when there is one (the session cookie is same-site, so same-origin credentials
// carry it), also a call with a device token: the token decides the judge row, the session only the server's gate. Some
// answers carry a text from the server (statement, refusals); the app shows that text and writes none of it here.
//   POST ballots   { client_ballot_id, rev, panel_id, panel_version, schema_version, kind, payload } -> receipt
//                  (the payload names the round's codes as the server sent them: 409 panel_changed when they or the
//                  version are not the panel's now; 401 device_invalid: the device token is dead and leaves the device)
// A judge reached by a link sends the device token in a header (never in a cookie). The token and the link never go to a
// log.
//
// The switch for each app is on (Debate: logic/flags.js assignedRounds; Speech Events: events/js/assigned-flags.js
// ASSIGNED_ROUNDS_ON); scripts/rounds-off.mjs builds an app with it off. With it on, My rounds shows only once the server
// answers for it, or for a link (core/assigned-client.js shown). While it is off, nothing is sent and no My rounds, link page or
// Submit to organiser shows; only the local clean-up runs (expiry, hiding on a session change in Debate, push off
// where it was used). An assigned round already on the device keeps its own rules (the codes reminder, no History).

import { HANDOFF_APPS, HANDOFF_TEST_HOSTS, handoffHref } from './handoff.js';

// The ballot schema this copy writes. It reads this version and the one before it (N and N-1), so a server that is one
// release ahead or behind still works.
export const SCHEMA_VERSION = 2;
export const schemaOk = (v) => v === SCHEMA_VERSION || v === SCHEMA_VERSION - 1;

export const API_BASE = '/api/v1/meets/';
// The header that carries the device token of a judge with no account.
export const DEVICE_HEADER = 'x-tabula-device';
const ID_RE = /^[A-Za-z0-9_-]{4,64}$/;
const TOKEN_RE = /^[A-Za-z0-9_-]{16,512}$/;
export const meetIdOk = (v) => typeof v === 'string' && ID_RE.test(v);
export const tokenOk = (v) => typeof v === 'string' && TOKEN_RE.test(v);

// The other app, by the ballot kind it takes, as core/handoff.js names it.
export const APP_OF_KIND = Object.freeze({ debate: HANDOFF_APPS.debate.name, speech: HANDOFF_APPS.events.name });

// The words the judge reads.
export const TEXT = Object.freeze({
  moved: 'The organizer moved you. They have your ballot and will place it.',
  final: 'The organizer has this ballot. Ask them to change it.',
  waiting: 'Saved on this device. It sends when you are online.',
  sending: 'Sending…',
  refused: 'The organizer did not take this ballot. Check it and send again.',
  // signin: a 401, for a link judge (the device token ended) or a judge with an account (the session ended).
  signin: 'You are not signed in to this meet now. Sign in again, or ask the organizer for a new link.',
  schema: 'Update Tabula to see these rounds: reload the page.',
  notAccepted: 'Your answer did not go through. Ask the organizer.',
  wrongKind: 'This round belongs to the other Tabula app. Ask the organizer.',
  exists: 'A ballot for this round is already in. Ask the organizer.', // 409 ballot_exists: one ballot per panel and judge row
  // The words of the link page, the list and the submit button: the same in both apps (each app draws its own screens).
  // The line of a ballot that a 401 stopped (the account check may still say signed in).
  ballotSignin: 'Not sent yet. It is saved on this device. Press the button again. If that does not work, sign in again or ask the organizer for a new link.',
  // The line of a ballot the server did not store because the judge must accept a new statement first (it goes by itself after that).
  statementDue: 'Not sent yet. It is saved on this device. Open My rounds and accept the statement. Then it sends by itself.',
  myRounds: 'My rounds', submit: 'Submit to organizer', fix: 'Send the fix',
  linkIntro: 'This link opens your assigned rounds for this meet on this device.',
  useHere: 'Use here (no alerts)', copyLink: 'Copy the link, then paste it in the home-screen app', askNew: 'Ask for a new link',
  pasteLabel: 'Paste a link to a meet', pasteUse: 'Use this link', noMeet: 'Open the link the organizer sent you, or paste it here.',
  studentsRead: 'Write for the students: they may read this.', // at the reason field: the organiser may give it to them
  news: 'There is news about your rounds.', // a notice tapped while an unsent ballot is open (its button: myRounds)
  stillWaits: 'A ballot still waits to be sent here. It is safe on this device.', // at the other app's button, and before freeToGo
  freeToGo: 'You are free to go. Thank you for judging.', standby: 'On standby as a spare judge', // above the list (dayHtml)
  loading: 'Loading your rounds…', none: 'The organizer has not assigned you a round yet.',
  checkIn: 'Check in', checkAgain: 'Check again', alerts: 'Turn on alerts', accept: 'Accept', notNow: 'Not now', next: 'Continue', close: 'Close',
  // The shared client's own lines (core/assigned-client.js), the same in both apps.
  notAvailable: 'This meet is not available on this device now.', // a gated answer that came with no text of its own
  offline: 'Could not reach the server. Check your connection and try again.', noServer: 'Could not reach the server.',
  loadFailed: 'Could not load your rounds. Check your connection and try again.',
  checkedIn: 'You are checked in.', checkInFailed: 'Could not check in. Try again.',
  alertsOn: 'Alerts are on for this device.', alertsBlocked: 'Alerts are blocked for this site in the browser settings.',
  alertsFailed: 'Could not turn on alerts. Try again later.', linked: 'You are signed in to this meet on this device.',
  linkDead: 'This link does not work any more.', renewSent: 'Thank you. If a new link can be sent, it will come by email.',
  copied: 'Copied. Open the home-screen app and paste the link there.',
  copyBlocked: 'This browser blocked copying. Open the link again in the home-screen app.',
  notLink: 'That is not a link to a meet. Paste the whole link.',
  panelChanged: 'The organizer changed this round. Open it again from My rounds.', // 409 panel_changed
  notListed: 'This round is not on your list now. Ask the organizer.', // the same after the last list left the round out (it gives no reason)
  roundChanged: 'The organizer changed this round. Check it before you send.', // reopened after a change, until the next submit
  codesCollide: 'Two codes in this round look the same here. Ask the organizer.', // a round this device cannot open
  codesUnusable: 'This round cannot be opened here. Ask the organizer.', // a code that is blank or not text, or too large a round
  putAway: 'Your rounds changed on this device. The open round was put away. It is still saved here.', // after the page loaded again without it
  listChanged: 'Your rounds changed on this device. Load the page again.', // another page here opened another link for the meet
  otherWaits: 'A ballot from another judge or link still waits on this device. It is not sent. Its judge can sign in or open a new link here, or tell the organizer.',
  linkEnded: 'Your link for this meet has ended. Ask the organizer for a new link.', // 401 device_invalid: the token is dropped
  another: 'Another link', statementTitle: 'Statement', // My rounds: the paste field behind one button, and the title over a statement
  ballotSent: 'Ballot sent', change: 'Change the ballot', nextRound: 'Next round', notSentChanges: 'Changes not sent.', // after a send
  changedAfter: 'The organizer changed this round after you sent. Open it again from My rounds.',
  open: 'Open', round: 'Round', // a list row (where the round is held stays in each app's own words)
  notOpenHere: 'This round is not open on this device now. Open it again from My rounds.',
  linkFromApp: 'If you came here from the other Tabula app, go back to it and press the button again.', // a dead link page
});
// The ballot's kind marker: which app's payload shape it carries (the server refuses a mismatch with 422 wrong_kind).
export const KINDS = Object.freeze(['debate', 'speech']);
// After the meet ends, the device keeps its copies of assigned-round ballots for 2 more days, then deletes them.
export const KEEP_AFTER_MEET_MS = 2 * 24 * 60 * 60 * 1000;
// When the server never says when a meet ends: 30 days after its last list.
export const NO_END_KEEP_MS = 30 * 24 * 60 * 60 * 1000;
export const STATUS_LABEL = Object.freeze({ upcoming: 'Upcoming', now: 'Now', due: 'Ballot due', submitted: 'Submitted', confirmed: 'Confirmed' });

// "Received at 10:42 AM." from a time in ms: the device's own clock style, as the "Saved" line beside it.
export function receiptText(at) {
  const d = new Date(at);
  if (!Number.isFinite(d.getTime())) return '';
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return 'Received at ' + time + (time.endsWith('.') ? '' : '.'); // some clock styles end in "p.m."
}

// ---------- the one-time link ----------
// A link is the address of the app with #/meet/<meet id>/link/<token>. The fragment never goes to a server, and the
// pages send Referrer-Policy: no-referrer, so the token is not in a log or a referrer. -> { meetId, token } or null.
export function linkFromHash(hash) {
  const m = /^#\/meet\/([^/]+)\/link\/([^/?#]+)$/.exec(String(hash || ''));
  return m && meetIdOk(m[1]) && tokenOk(m[2]) ? { meetId: m[1], token: m[2] } : null;
}
// True when the address holds a link, good or bad, so the app can take it out of the address at once.
export const hashHasLink = (hash) => /^#\/meet\/[^/]*\/link\//.test(String(hash || ''));
// The address the link page shows once the token is out of it.
export const meetHash = (meetId) => '#/meet/' + meetId;
// The full link, built from the token in memory (for "Copy the link" on iPhone). pageUrl: the page address with no hash.
export const linkUrl = (pageUrl, meetId, token) => String(pageUrl).split('#')[0] + '#/meet/' + meetId + '/link/' + token;
// A link the judge pasted: only its fragment is read. -> { meetId, token } or null.
export function pastedLink(text) {
  const s = String(text || '').trim();
  const i = s.indexOf('#');
  return i < 0 ? null : linkFromHash(s.slice(i));
}
// The link page's own words for a refused or used link.
export const TRY_AGAIN = 'To try again, open the link again (in your email, or the one you were given).';

// The link page (both apps draw it): holds the token in memory only, never in storage. Nothing is sent until the judge
// taps Continue. The token is dropped on any answer, except link_invalid, when it is kept only for one "Ask for a new
// link" call, then dropped. drop() is for pagehide and a hash-route change. o: { meetId, token, fetch }.
// -> { meetId, has(), copyText(pageUrl), exchange() -> outcome, renew() -> 'sent' | 'offline' | null, drop() }
export function createLinkPage(o) {
  let token = tokenOk(o.token) ? o.token : null;
  let renewable = false;
  const send = async (req) => {
    try { const res = await o.fetch(req.url, req.init); return { status: res.status, body: await res.json().catch(() => null) }; }
    catch { return { status: 0, body: null }; }
  };
  return Object.freeze({
    meetId: o.meetId,
    has: () => Boolean(token),
    canRenew: () => Boolean(token) && renewable,
    copyText: (pageUrl) => (token ? linkUrl(pageUrl, o.meetId, token) : ''),
    async exchange() {
      if (!token || renewable) return null;
      const t = token;
      const r = await send(deviceRequest(o.meetId, t));
      const out = deviceOutcome(r.status, r.body);
      if (out.renewable) renewable = true; else token = null; // any other answer: the token goes
      return out;
    },
    async renew() {
      if (!token || !renewable) return null;
      const t = token;
      token = null; renewable = false; // dropped when the call answers, whatever the answer
      const r = await send(renewRequest(o.meetId, t));
      // No answer, a server error or too many calls: not sent (the judge opens the link again to try again).
      return r.status === 0 || r.status === 408 || r.status === 429 || r.status >= 500 ? 'offline' : 'sent';
    },
    drop() { token = null; renewable = false; },
  });
}

// ---------- the other app ----------
// A meet may hold rounds of both kinds, and each app lists only its own. My rounds then shows a block with one button
// that opens the same meet in the other app.
const otherKind = (kind) => (kind === 'speech' ? 'debate' : 'speech');
// What the block says, or null for no block. own: this app's kind; kinds: the meet's kinds (null: not known); mine and
// others: how many rounds of this kind and of the other kind (still open) the list holds; done: the other kind's that
// need nothing more; waiting: a ballot of this judge still waits
// in the outbox. -> { kind, app, first (it stands in place of "no round yet"), line, button, waiting }
export function otherApp({ own, kinds, mine = 0, others = 0, done = 0, waiting = false }) {
  const kind = otherKind(own);
  if (!(others > 0) && !(done > 0) && !(Array.isArray(kinds) && kinds.includes(kind))) return null;
  const app = APP_OF_KIND[kind], also = mine > 0 ? 'also ' : '';
  const line = others > 0 ? 'You ' + also + 'have ' + (others === 1 ? 'a round' : others + ' rounds') + ' in ' + app + '.'
    : 'The ' + kind + ' rounds of this meet show in ' + app + '.';
  return { kind, app, first: others + done > 0 && !mine, line, button: 'Open ' + app, waiting: waiting ? TEXT.stillWaits : '' };
}
// Where the other app lives, from the address of this page: the other app of the same site (live or test), the same
// computer for a copy that runs on this computer, and null for any other site. -> { site } or { hostname } or null.
const LOCAL_HOSTS = ['localhost', '127.0.0.1'];
const APP_ID = Object.freeze({ debate: 'debate', speech: 'events' });
export function otherAppPlace(kind, hostname) {
  if (LOCAL_HOSTS.includes(hostname)) return { hostname };
  const known = Object.prototype.hasOwnProperty.call(HANDOFF_TEST_HOSTS, hostname) || Object.values(HANDOFF_APPS).some((a) => new URL(a.href).hostname === hostname);
  return known ? { site: new URL(handoffHref(APP_ID[kind], hostname)).host } : null;
}
// The link the server gave, when this page may open it, or '': https, the other app's site (otherAppPlace), its root page,
// no query and no sign-in part, and a link to this meet.
export function handoffLink(link, { kind, meetId, hostname }) {
  const place = otherAppPlace(kind, hostname);
  if (!place || typeof link !== 'string' || link.length > 2000) return '';
  let u;
  try { u = new URL(link); } catch { return ''; }
  if (u.protocol !== 'https:' || u.username || u.password || u.pathname !== '/' || u.search) return '';
  if (place.site ? u.host !== place.site : u.hostname !== place.hostname) return '';
  const l = linkFromHash(u.hash);
  return l && l.meetId === meetId ? u.href : '';
}
// A judge with an account needs no link: the session covers both apps. -> the meet's address in the other app, or ''
// (a copy on this computer does not know the other app's port).
export function otherAppMeet({ kind, meetId, hostname }) {
  const place = otherAppPlace(kind, hostname);
  return place && place.site && meetIdOk(meetId) ? 'https://' + place.site + '/' + meetHash(meetId) : '';
}
// What the answer to POST handoff means: { link } | { device: true } (the device token is dead) | { gated: true, text }
// | { text }, in plain words. app: the other app's name.
export function handoffOutcome(status, body, app) {
  const error = body && typeof body === 'object' ? body.error : '';
  if (status >= 200 && status < 300) return { link: body && body.link };
  if (status === 0) return { text: handoffText.offline(app) };
  if (status === 401 && error === 'device_invalid') return { device: true };
  if (status === 401 && error === 'link_invalid') return { text: 'Your link for this meet does not work any more. Ask the organizer for a new link.' };
  if (status === 401) return { text: TEXT.signin };
  if (status === 403 && error === 'not_available') return { gated: true, text: serverText(body) };
  // The server's own words come as message here (as text on the other calls).
  if (status === 403 && error === 'account_cannot_judge') return { text: serverText(body) || serverText({ text: body.message }) || 'This account cannot judge at this meet. Ask the organizer.' };
  if (status === 403 && error === 'origin_refused') return { text: 'The server refused this page. Reload the page, then press the button again.' };
  if (status === 400) return { text: 'This copy of Tabula is out of date. Reload the page, then press the button again.' };
  if (status === 404) return { text: 'The server does not know this meet. Ask the organizer.' };
  if (status === 409 && error === 'no_other_app') return { text: app + ' cannot open from here. Ask the organizer.' };
  if (status === 409) return { text: 'This meet is closed. Ask the organizer.' };
  if (status === 429) return { text: 'You pressed the button too many times. Wait a minute, then press it again.' };
  return { text: app + ' cannot open now. Wait a minute, then press the button again.' };
}
export const handoffText = Object.freeze({
  offline: (app) => 'You need the network to open ' + app + '. Check your connection, then press the button again.',
  badLink: (app) => 'The link to ' + app + ' was not right, so it did not open. Ask the organizer.',
  opening: (app) => 'Opening ' + app + '…',
});

// ---------- requests: { url, init } ----------
// Every call carries the session (credentials 'same-origin'), also one with a device token: the device token alone
// decides the judge row ("the device header wins"), and the server uses the session only for its gate (a device signed
// in to a gated account is refused on every call).
function jsonInit(method, body, deviceToken) {
  const headers = { accept: 'application/json', 'x-tabula': '1' };
  if (body) headers['content-type'] = 'application/json';
  if (deviceToken) headers[DEVICE_HEADER] = deviceToken;
  return { method, headers, credentials: 'same-origin', cache: 'no-store', referrerPolicy: 'no-referrer', ...(body ? { body: JSON.stringify(body) } : {}) };
}
const base = (meetId) => API_BASE + encodeURIComponent(meetId) + '/';
export const deviceRequest = (meetId, token) => ({ url: base(meetId) + 'device', init: jsonInit('POST', { link_token: token }) });
export const roundsRequest = (meetId, deviceToken) => ({ url: base(meetId) + 'my-rounds', init: jsonInit('GET', null, deviceToken) });
// The push token is the whole push subscription as an object: { endpoint, keys: { p256dh, auth } } (the server needs
// the keys to encrypt even a payload of ids only; it looks a subscription up by its endpoint). -> it, or null.
const B64URL = /^[A-Za-z0-9_-]+={0,2}$/;
export function pushTokenFrom(sub) {
  let j = null;
  try { j = sub && typeof sub.toJSON === 'function' ? sub.toJSON() : sub; } catch { j = null; }
  const k = j && j.keys;
  if (!j || typeof j.endpoint !== 'string' || !/^https:\/\/[^\s]{1,2000}$/.test(j.endpoint) || !k) return null;
  if (typeof k.p256dh !== 'string' || !B64URL.test(k.p256dh) || typeof k.auth !== 'string' || !B64URL.test(k.auth)) return null;
  return { endpoint: j.endpoint, keys: { p256dh: k.p256dh, auth: k.auth } };
}
// What the device keeps of a push token: its endpoint only (never the keys). '' for none.
export const pushEndpoint = (token) => (token && typeof token.endpoint === 'string' ? token.endpoint : '');
// Push registration carries the push token. A per-meet call sends only that meet's device token; the meet-free call
// sends none. The retire call (the old push token after a change) sends only its endpoint, and no session: credentials
// 'omit'.
export const pushRequest = (meetId, deviceToken, pushToken) => ({ url: base(meetId) + 'push', init: jsonInit('POST', { push_token: pushToken }, deviceToken) });
export const freePushRequest = (pushToken) => ({ url: API_BASE + 'push', init: jsonInit('POST', { push_token: pushToken }) });
export const retireRequest = (oldEndpoint) => ({ url: API_BASE + 'push', init: { ...jsonInit('POST', { push_token: { endpoint: oldEndpoint }, retire: true }), credentials: 'omit' } });
// The server's public push key (no session; it may be cached): { key: base64url }. -> the key as bytes, or null.
export const pushKeyRequest = () => ({ url: API_BASE + 'push/key', init: { method: 'GET', headers: { accept: 'application/json', 'x-tabula': '1' }, credentials: 'omit', referrerPolicy: 'no-referrer' } });
export function pushKeyFrom(status, body) {
  const k = status === 200 && body && typeof body.key === 'string' ? body.key.replace(/=+$/, '') : '';
  if (!/^[A-Za-z0-9_-]{80,100}$/.test(k)) return null;
  const bin = atob(k.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (k.length % 4)) % 4));
  const out = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return out.length === 65 && out[0] === 4 ? out : null; // an uncompressed P-256 point
}
// True when the subscription was made with this key (or the browser does not say: then it is kept).
function sameKey(sub, key) {
  const k = sub && sub.options && sub.options.applicationServerKey;
  if (!k) return true;
  const a = new Uint8Array(k);
  return a.length === key.length && a.every((b, i) => b === key[i]);
}
// Gets this device's push subscription, or makes one. o: { reg (the service worker registration), fetch, permission()
// ('granted' | 'denied' | 'default'), ask() (asks the person; only on their tap) or null (never ask) }.
// -> the push token (pushTokenFrom), or null (no push here, no permission, or no key).
export async function subscribePush(o) {
  const pm = o.reg && o.reg.pushManager;
  if (!pm) return null;
  try {
    const now = await pm.getSubscription();
    let perm = o.permission();
    if (!now && perm === 'default' && o.ask) perm = await o.ask();
    if (!now && perm !== 'granted') return null;
    const req = pushKeyRequest();
    let key = null;
    try { const res = await o.fetch(req.url, req.init); key = pushKeyFrom(res.status, await res.json().catch(() => null)); } catch { key = null; }
    if (now) {
      // A subscription made with another server key can never be reached: a new one replaces it (the push queue
      // retires the old token). With no key answer (offline), the one the device has stays.
      if (!key || sameKey(now, key) || perm !== 'granted') return pushTokenFrom(now);
      await now.unsubscribe().catch(() => false);
    }
    if (!key) return null;
    return pushTokenFrom(await pm.subscribe({ userVisibleOnly: true, applicationServerKey: key }));
  } catch { return null; }
}
// True when the subscription was made with the server's push key now, false when with another one, null when the key
// cannot be read (offline): then the subscription is kept.
export async function subscriptionKeyOk(sub, fetchFn) {
  try {
    const req = pushKeyRequest();
    const res = await fetchFn(req.url, req.init);
    const key = pushKeyFrom(res.status, await res.json().catch(() => null));
    return key ? sameKey(sub, key) : null;
  } catch { return null; }
}
// The signed-in state as a short mark: a hash of the server's account_mark (stable, opaque); with no valid mark, an
// unknown session (MARK_UNKNOWN); 'out' when signed out. The device keeps only the hash.
export const accountMarkOk = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{16,128}$/.test(v);
// 64 bits of FNV-1a (two 32-bit runs with different seeds), as hex. Not a secret: it only tells one mark from another.
export function shortHash(text) {
  const run = (seed) => { let h = seed; for (const c of String(text)) { h ^= c.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16).padStart(8, '0'); };
  return run(0x811c9dc5) + run(0x9e3779b9);
}
// A profile a device cached may carry account_mark_hash (cacheableProfile) in place of the mark: the same session mark.
// The marks carry a version (a1), so a later change of how a mark is made never matches an old one by chance.
// A signed-in answer with no valid account_mark is an unknown session (MARK_UNKNOWN): no account's items show or go
// under it (a device's items do). The server sends account_mark before the switch can go on.
export const MARK_ACCOUNT = 'in:a1:', MARK_UNKNOWN = 'in:u1';
export const sessionMarkOf = (profile) => (!profile ? 'out' : accountMarkOk(profile.account_mark) ? MARK_ACCOUNT + shortHash(profile.account_mark)
  : typeof profile.account_mark_hash === 'string' && /^[0-9a-f]{16}$/.test(profile.account_mark_hash) ? MARK_ACCOUNT + profile.account_mark_hash : MARK_UNKNOWN);
// A profile as a device may store it: account_mark (stable, opaque) is replaced by its hash, so it never sits on disk.
export function cacheableProfile(profile) {
  if (!profile || typeof profile !== 'object' || !accountMarkOk(profile.account_mark)) return profile;
  const { account_mark: mark, ...rest } = profile;
  return { ...rest, account_mark_hash: shortHash(mark) };
}
// True when the signed-in state changed from the stored mark (was) to this profile: any other mark (another account,
// signed out, or an unknown session). was undefined (first sight on this device) is no change.
export const sessionChanged = (was, profile) => was !== undefined && was !== sessionMarkOf(profile);
// GET /api/v1/meets: the client sends every device token it holds (one header, comma-separated); every other call for
// one meet carries only that meet's token.
// At most MEETS_TOKENS_MAX tokens, comma-separated with no space; the caller puts the current meet's token first.
export const MEETS_TOKENS_MAX = 20;
// The header also stays within MEETS_HEADER_MAX characters (common server limits are 8 KB): the first tokens go.
export const MEETS_HEADER_MAX = 4096;
export function meetsRequest(deviceTokens) {
  const out = [];
  let size = 0;
  for (const t of [...new Set((deviceTokens || []).filter(tokenOk))].slice(0, MEETS_TOKENS_MAX)) {
    if (size + t.length + (out.length ? 1 : 0) > MEETS_HEADER_MAX) break;
    size += t.length + (out.length ? 1 : 0); out.push(t);
  }
  // GET /api/v1/meets lists the account's meets too: it carries the session as well as the tokens.
  return { url: '/api/v1/meets', init: { ...jsonInit('GET', null, out.join(',')), credentials: 'same-origin' } };
}
// The answer to GET /api/v1/meets: the meet ids it lists (a meet left out is gated or unknown).
// Does the server have assigned rounds? From the answer to GET /api/v1/meets: true (a list, or a refusal of its own: signed
// out, not allowed), false (it does not know the address: 404 or 405, or it has nothing to say: 204, or a page in place of data, as an address with no
// server behind it gives), null (no answer, or a server error: not known).
export function meetsOpen(status, body) {
  const data = Boolean(body) && typeof body === 'object';
  if (status === 200) return data && Array.isArray(body.meets);
  if (status === 401 || status === 403) return data && typeof body.error === 'string';
  return [204, 404, 405].includes(status) ? false : null;
}
export const meetIdsFrom = (status, body) => (status === 200 && body && Array.isArray(body.meets) ? body.meets.map((m) => m && (m.id || m.meet_id)).filter(meetIdOk) : null);
// "Ask for a new link": only the token, in the body.
export const renewRequest = (meetId, token) => ({ url: base(meetId) + 'links/renew', init: jsonInit('POST', { token }) });
// The notice a push points to: the worker fetches it with the session, and that meet's device token when it has one.
// The notice fetch: the worker (assets/assigned-sw.js) builds the same request itself; this is the reference its tests use.
export const noticeRequest = (meetId, noticeId, deviceToken) => ({ url: base(meetId) + 'notices/' + encodeURIComponent(noticeId), init: jsonInit('GET', null, deviceToken) });
// A link to the same meet in the other app. kind: the other app's kind.
export const handoffRequest = (meetId, kind, deviceToken) => ({ url: base(meetId) + 'handoff', init: jsonInit('POST', { kind }, deviceToken) });
export const checkInRequest = (meetId, deviceToken) => ({ url: base(meetId) + 'check-in', init: jsonInit('POST', {}, deviceToken) });
export const acceptRequest = (meetId, version, deviceToken) => ({ url: base(meetId) + 'accept', init: jsonInit('POST', { version }, deviceToken) });
// owner: the account whose ballot this is (never sent for a device's). The server refuses it with a 401 when the session
// is another account's: only the server can know that for sure.
export const ballotRequest = (item, deviceToken, kind) => ({
  url: base(item.meetId) + 'ballots',
  init: jsonInit('POST', { client_ballot_id: item.id, rev: item.rev, panel_id: item.panelId, panel_version: item.panelVersion, schema_version: item.schemaVersion, kind, payload: item.payload,
    ...(typeof item.owner === 'string' && item.owner.startsWith(MARK_ACCOUNT) ? { owner: item.owner } : {}) }, deviceToken),
});

// The device token from the answer to the link exchange, or null.
export const deviceTokenFrom = (status, body) => (status >= 200 && status < 300 && body && tokenOk(body.device_token) ? body.device_token : null);

// ---------- the round list ----------
const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const str = (v, max = 200) => (typeof v === 'string' ? v.slice(0, max) : '');
const timeOf = (v) => { const t = typeof v === 'number' ? v : Date.parse(v); return Number.isFinite(t) ? t : null; };

// The points range of a round, made safe: { min, max, step }. A bad range falls back to the app's own (fallback). The
// other ballot rules are each app's own: round.rules.source keeps them as the server sent them.
export function pointsRule(raw, fallback) {
  const p = raw && typeof raw === 'object' ? raw : {};
  const min = num(p.min, NaN), max = num(p.max, NaN), step = num(p.step, NaN);
  if (!(min >= 0 && max <= 100 && min < max)) return { ...(fallback || { min: 0, max: 100, step: 1 }) };
  return { min, max, step: step > 0 && step <= max - min ? step : 1 };
}

// The statement the judge accepts once per meet, as the server sent it: { version, text }, or null. The text is never in
// this code; the app shows it as plain text and posts back the version.
// A text the server sent with a refusal (body.text), shown as plain text, or '' when it sent none.
export const serverText = (body) => (body && typeof body.text === 'string' && body.text.trim() && body.text.length <= 2000 ? body.text.trim() : '');

// What the answer to POST device means: { token, sameAccount } | { text } (403 device_gated, or any 403 other than
// link_invalid, with the server's own message for this device) | { invalid, renewable } (link_invalid: "Ask for a new
// link" may be offered; any other answer or offline: not). sameAccount: the server said same_account: true (the link's
// judge row is the signed-in account's own); only then does the account's work for the meet move to the device.
export function deviceOutcome(status, body) {
  const token = deviceTokenFrom(status, body);
  // rowMark: the server's opaque mark of the link's judge row (the same for every link of that row), when it sends one.
  // accountMark: the session's account_mark, echoed with same_account (the client compares it with its own; never kept).
  if (token) return { token, sameAccount: body.same_account === true, accountMark: accountMarkOk(body.account_mark) ? body.account_mark : null, rowMark: typeof body.row_mark === 'string' && /^[A-Za-z0-9_-]{8,128}$/.test(body.row_mark) ? body.row_mark : null };
  const text = status === 403 && body && body.error !== 'link_invalid' ? serverText(body) : '';
  if (text) return { text };
  // No answer, a server error or too many calls: the link may still work, so the line says the server was not reached.
  // none: the server does not know the address of this call at all (no assigned rounds there): no use to try again.
  return { invalid: true, ...(status === 405 || (status === 404 && body && body.error === 'not_found') ? { none: true } : {}), offline: status === 0 || status === 408 || status === 429 || status >= 500, renewable: Boolean(body && body.error === 'link_invalid') };
}

// What the answer to POST check-in means: 'ok' | { gated, text } (403 not_available: a gated answer for the meet, with
// the server's text when it sent one) | { text } (409 check_in_too_early with the server's text) | 'signin' | 'offline' |
// 'failed'. The same rule as acceptOutcome.
export function checkInOutcome(status, body) {
  if (status >= 200 && status < 300) return 'ok';
  if (status === 403 && body && body.error === 'not_available') return { gated: true, text: serverText(body) };
  if (status === 401 && body && body.error === 'device_invalid') return 'device'; // the device token is dead
  if (status === 409 && body && body.error === 'check_in_too_early') { // not yet: the meet stays. The server names its words message
    const text = (serverText(body) || serverText({ text: body.message })).slice(0, 200);
    if (text) return { text };
  }
  if (status === 401) return 'signin';
  return status === 0 ? 'offline' : 'failed';
}

// What the answer to POST accept means: 'ok' | 'changed' (409: load the new statement) | { text } (403 cannot_accept,
// the server's text) | 'signin' | 'offline' | 'failed'.
export function acceptOutcome(status, body) {
  if (status >= 200 && status < 300) return 'ok';
  if (status === 409) return 'changed';
  if (status === 403 && body && body.error === 'cannot_accept' && serverText(body)) return { text: serverText(body) };
  if (status === 403 && body && body.error === 'not_available') return { gated: true, text: serverText(body) }; // a gated answer for the meet
  if (status === 401 && body && body.error === 'device_invalid') return 'device'; // the device token is dead
  if (status === 401) return 'signin';
  return status === 0 ? 'offline' : 'failed';
}

// A statement that is missing, blank or too long is refused, never cut: the judge accepts exactly what the server sent.
export function statementFrom(raw) {
  const s = raw && typeof raw === 'object' ? raw : null;
  const ok = s && typeof s.version === 'string' && s.version.trim() && s.version.length <= 200 && typeof s.text === 'string' && s.text.trim() && s.text.length <= 20000;
  return ok ? { version: s.version, text: s.text } : null;
}

// What the answer to GET my-rounds means. accepted: the statement version this device accepted for the meet ('' for
// none). -> { state: 'rounds', rounds, recordingAllowed, meetEnds } | { state: 'accept', statement }
//    | { state: 'gated', text } (403 not_available: the app hides the meet) | { state: 'error', reason: 'schema' | 'bad' | 'signin' | 'offline' }.
// A statement the device has not accepted shows the accept screen first, even with rounds in the answer.
// kind: this app's kind. Rounds of the other kind are left out (the other app lists them), after the gated and schema
// rules: a list that holds only the other app's rounds is neither gated nor an error ({ state: 'rounds', rounds: [],
// others: n }). A round with no known kind is not readable here (never this app's by a guess).
export function roundsOutcome(status, body, { accepted = '', fallback, kind = null } = {}) {
  const statement = statementFrom(body && body.statement);
  if (status === 403 && body && body.error === 'statement_required') return statement ? { state: 'accept', statement, ...kindsOf(body) } : { state: 'error', reason: 'bad' };
  if (status === 0) return { state: 'error', reason: 'offline' };
  if (status === 403 && body && body.error === 'not_available') return { state: 'gated', text: serverText(body) };
  if (status === 401 && body && body.error === 'device_invalid') return { state: 'error', reason: 'device' }; // the device token is dead
  if (status === 401 || status === 403) return { state: 'error', reason: 'signin' };
  if (status !== 200) return { state: 'error', reason: 'bad' };
  if (!statement) {
    // A 200 with no statement and no rounds is the server's empty answer (nothing for this judge): show no rounds.
    const empty = body && Array.isArray(body.rounds) && body.rounds.length === 0 && (body.schema_version === undefined || schemaOk(body.schema_version));
    return empty ? { state: 'rounds', rounds: [], kinds: kindsFrom(body.kinds), recordingAllowed: false, meetEnds: timeOf(body.meet_ends) } : { state: 'error', reason: 'bad' };
  }
  if (statement.version !== accepted) return { state: 'accept', statement, ...kindsOf(body) };
  const out = parseRounds(body, { fallback });
  if (!out.ok) return { state: 'error', reason: out.reason };
  // Rounds came, but this copy could read none of them (a newer schema): not a gated answer, the app is too old.
  if (!out.rounds.length && body.rounds.length) return { state: 'error', reason: 'schema' };
  // Every round carries its kind. A round with no known kind is not readable here (never this app's by a guess).
  const ofMine = (k) => (kind ? k === kind : KINDS.includes(k));
  const mine = out.rounds.filter((r) => ofMine(r.kind));
  const theirs = out.rounds.filter((r) => KINDS.includes(r.kind) && !ofMine(r.kind)), others = theirs.length;
  // This app's own rounds, or rounds of no known kind, came in a form it cannot read (another kind's could be read):
  // update, not "none yet".
  const unread = body.rounds.filter((r) => r && typeof r === 'object' && (!KINDS.includes(r.kind) || ofMine(r.kind))).length - mine.length;
  if (!mine.length && unread > 0) return { state: 'error', reason: 'schema' };
  // othersOpen: those that may still need the judge (not a confirmed or a locked one: roundStatus).
  return { state: 'rounds', rounds: mine, others, othersOpen: theirs.filter((r) => r.state === 'open').length, kinds: kindsFrom(body.kinds), recordingAllowed: out.recordingAllowed, meetEnds: out.meetEnds };
}

// True when the ballot on screen needs nothing more from the judge: it is with the organiser or on its way as it stands, or
// nothing more goes. item: its ballot in the outbox, or null; out: the app's payload of the page now ({ payload } or
// { err }; the payload names the codes). Else a tapped notice does not leave it.
export const ballotDone = (item, out) => Boolean(item) && (sentForGood(item)
  || (['waiting', 'sending', 'sent'].includes(item.status) && !out.err && sameBallot(out.payload, item.payload)));

// ---------- above the list: free to go, and standby ----------
// Both come with the list and are kept only with it, in memory: they go when the list goes. An older server sends none.
export const STANDBY_MAX = 20;
export const NO_DAY = Object.freeze({ freeToGo: false, standby: Object.freeze([]) });
// A standby time: milliseconds, or ISO text with its offset. Anything else (null: no set start; seconds; a time with no
// offset) is no time: a wrong time is worse than none.
const standbyAt = (v) => { const t = typeof v === 'number' ? v : typeof v === 'string' && /T\d\d:\d\d.*(Z|[+-]\d\d:?\d\d)$/i.test(v) ? Date.parse(v) : NaN; return t >= 1e11 && t <= 8.64e15 ? t : null; };
// A time in the zone the server names, in the device's own clock style. The weekday shows when it is not today there, the
// date too when the weekday alone is not clear (in the past, or more than 6 days away). The zone's name shows only when
// the device's clock says another time. '' when the time or the zone is no good.
export function zoneTime(at, timeZone, now) {
  if (at == null || typeof timeZone !== 'string' || !timeZone) return '';
  try {
    const format = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric' });
    const dayNo = (t) => { const parts = format.formatToParts(t), n = (type) => Number(parts.find((x) => x.type === type).value); return Date.UTC(n('year'), n('month') - 1, n('day')) / 86400000; };
    const days = dayNo(at) - dayNo(now), full = { year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' };
    const same = new Date(at).toLocaleString([], full) === new Date(at).toLocaleString([], { ...full, timeZone });
    return new Date(at).toLocaleString([], { hour: 'numeric', minute: '2-digit', timeZone, ...(days ? { weekday: 'short' } : {}), ...(days < 0 || days > 6 ? { month: 'short', day: 'numeric' } : {}), ...(same ? {} : { timeZoneName: 'short' }) });
  } catch { return ''; } // an unknown zone
}
// body: a GET my-rounds answer. A standby row with no name is left out; a note that is no text is no note.
export function dayFrom(body) {
  const rows = body && Array.isArray(body.standby) ? body.standby : [], standby = [];
  for (const x of rows) {
    if (standby.length === STANDBY_MAX) break;
    if (!x || typeof x !== 'object' || typeof x.name !== 'string' || !x.name.trim()) continue;
    standby.push({ name: str(x.name.trim()), at: standbyAt(x.starts_at), zone: str(x.time_zone), note: typeof x.note === 'string' ? str(x.note.trim()) : '' });
  }
  return { freeToGo: Boolean(body) && body.free_to_go === true, standby };
}
// The lines above the list, the same in both apps ('' for none). now: the clock (today or not). esc: the app's HTML escape (every text is the server's).
export const dayHtml = (day, esc, now) => (day.freeToGo && day.unsent ? `<p data-asg-unsent>${TEXT.stillWaits}</p>` : '') + (day.freeToGo ? `<p class="asg-free" data-asg-free><span class="asg-check" aria-hidden="true">✓</span><strong>${TEXT.freeToGo}</strong></p>` : '')
  + (day.standby.length ? `<p id="asg-standby">${TEXT.standby}</p><ul class="asg-list" aria-labelledby="asg-standby">${day.standby.map((x) => `<li class="asg-row" data-asg-standby><div class="asg-main"><strong>${esc(x.name)}</strong><span class="muted asg-meta">${[zoneTime(x.at, x.zone, now), x.note].filter(Boolean).map(esc).join(' · ')}</span></div></li>`).join('')}</ul>` : '');
// Keeps those lines in their own element, a polite live region that a redraw of the list does not touch: a screen
// reader reads them when they change, not at each redraw. find() -> the element or null; html() -> its content now.
// -> draw(). Two draws in one step (the list goes and comes back) count as one.
export function createDayLines(find, html) {
  let due = false, el = null, was = '';
  return () => {
    if (due) return;
    due = true;
    Promise.resolve().then(() => {
      due = false;
      const now = find(), next = now ? html() : '';
      if (now === el && next === was) return;
      el = now; was = next;
      if (now) now.innerHTML = next;
    });
  };
}

// Draws box again (draw()) and keeps the focus in it: on the same control, also when that one is off while a load is out
// (then it gets the focus back once it is on again, unless the judge went to another control).
// lost(): the focused control is gone for good (the button did its work): the focus goes there, never to the page's top.
export function createFocusKeeper(lost = null) {
  let want = '';
  const nameOf = (el) => { if (el.id) return '#' + el.id; const a = [...el.attributes].find((x) => x.name.startsWith('data-asg')); return a ? '[' + a.name + '="' + a.value.replace(/["\\]/g, '\\$&') + '"]' : ''; };
  return (box, draw) => {
    const doc = box.ownerDocument, el = doc.activeElement;
    if (el && el !== doc.body) want = box.contains(el) ? nameOf(el) : '';
    draw();
    const again = want ? box.querySelector(want) : null;
    if (again && !again.disabled) { again.focus({ preventScroll: true }); want = ''; }
    else if (want && !again && lost) { const to = lost(); if (to) { to.focus({ preventScroll: true }); want = ''; } }
  };
}

const kindsOf = (body) => { const kinds = kindsFrom(body.kinds); return kinds ? { kinds } : {}; }; // left out when not said
// The kinds a meet holds ("debate", "speech"), from the server; null when it does not say (an older server).
export const kindsFrom = (v) => (Array.isArray(v) ? [...new Set(v.filter((k) => KINDS.includes(k)))] : null);
// The answer to GET /api/v1/meets: { [meet id]: its kinds or null }, or null.
export function meetKindsFrom(status, body) {
  if (status !== 200 || !body || !Array.isArray(body.meets)) return null;
  const out = {};
  for (const m of body.meets) { const id = m && (m.id || m.meet_id); if (meetIdOk(id)) out[id] = kindsFrom(m.kinds); }
  return out;
}
// The answer to GET my-rounds -> { ok: true, rounds, recordingAllowed, meetEnds } or { ok: false, reason: 'schema' | 'bad' }.
// Each round keeps the fields every app needs; the app reads its own fields (sides, speaking order, codes) from
// round.source. Recording is one setting for the whole meet, off unless the server says true.
export function parseRounds(body, { fallback } = {}) {
  if (!body || typeof body !== 'object' || !Array.isArray(body.rounds)) return { ok: false, reason: 'bad' };
  const top = body.schema_version;
  if (top !== undefined && !schemaOk(top)) return { ok: false, reason: 'schema' };
  const rounds = [];
  const recordingAllowed = body.recording_allowed === true;
  for (const raw of body.rounds) {
    if (!raw || typeof raw !== 'object') continue;
    const schemaVersion = raw.schema_version === undefined ? top : raw.schema_version;
    if (!schemaOk(schemaVersion)) continue; // a round in a schema this copy cannot read is left out, never guessed
    if (!meetIdOk(raw.panel_id) || !Number.isInteger(raw.panel_version)) continue;
    rounds.push({
      panelId: raw.panel_id, panelVersion: raw.panel_version, schemaVersion,
      label: str(raw.round, 80), start: timeOf(raw.start), end: timeOf(raw.end),
      event: { id: str(raw.event && raw.event.id, 40), name: str(raw.event && raw.event.name, 80) },
      rules: { points: pointsRule(raw.rules && raw.rules.points, fallback), source: JSON.parse(JSON.stringify(raw.rules && typeof raw.rules === 'object' ? raw.rules : {})) },
      recordingAllowed, // the meet's setting
      kind: KINDS.includes(raw.kind) ? raw.kind : null, // which app's round ("debate" | "speech"); null from an older server
      state: ['open', 'confirmed', 'locked'].includes(raw.state) ? raw.state : 'open',
      // This judge's ballots (client_ballot_id) that the organiser discarded, where a new one is wanted. An empty list: another
      // ballot of this judge is in. null: the server says nothing about it, or nothing that can be read.
      discarded: Array.isArray(raw.discarded_ballots) ? ((ids) => (ids.length || !raw.discarded_ballots.length ? ids : null))(raw.discarded_ballots.filter((x) => typeof x === 'string' && x)) : null,
      source: JSON.parse(JSON.stringify(raw)),
    });
  }
  rounds.sort((a, b) => (a.start ?? Infinity) - (b.start ?? Infinity));
  // meet_ends: ms, or an ISO 8601 time with its offset (a date with no time reads as midnight UTC).
  return { ok: true, rounds, recordingAllowed, meetEnds: timeOf(body.meet_ends) };
}

// The status the judge sees for a round: 'confirmed' | 'submitted' | 'due' | 'now' | 'upcoming'.
// item: this round's ballot on the device (the outbox), or null. A round with no end time is "Now" for two hours.
// My rounds in two parts: next, the first round by time whose ballot this judge still owes (null when none), and the rest
// in the list's own order. A ballot that waits to be sent, or that the server closed, needs nothing more. usable: can this
// copy of the app open the round?
export function nextRound(rounds, itemOf, now, usable = () => true) {
  const waits = (x) => queued(x) && !(x.status === 'held' && x.freed); // a ballot that only a press sends again comes back as the next round
  const todo = rounds.filter((r) => { const item = itemOf(r); return !waits(item) && !sentForGood(item) && usable(r) && ['upcoming', 'now', 'due'].includes(roundStatus(r, item, now)); });
  const at = (r) => (r.start == null ? Infinity : r.start);
  const next = todo.reduce((best, r) => (!best || at(r) < at(best) ? r : best), null);
  return { next, rest: rounds.filter((r) => r !== next) };
}
// What the judge judges in a round of the list. The panel version goes up at every change (the place, the time, another judge
// on the panel) and back when a change is undone, so it says nothing about that.
// roundCodes: the codes the ballot names, as sent: one for each side (in the order of the sides' names), or in speaking order.
export function roundCodes(round) {
  const src = (round && round.source) || {}, code = (x) => (x && typeof x.code === 'string' ? x.code : '');
  if (src.sides && typeof src.sides === 'object') return Object.keys(src.sides).sort().map((k) => code(src.sides[k]));
  return (Array.isArray(src.speakers) ? src.speakers : []).filter((s) => code(s).trim())
    .map((s, i) => ({ code: s.code, at: Number.isFinite(s.order) ? s.order : i + 1 })).sort((a, b) => a.at - b.at).map((s) => s.code);
}
// The names on each side as the server has them, sides in the order of roundCodes. Undefined for a round without sides.
export function roundNames(round) {
  const sides = round && round.source && round.source.sides;
  if (!sides || typeof sides !== 'object') return undefined;
  return Object.keys(sides).sort().map((k) => (sides[k] && Array.isArray(sides[k].speakers) ? sides[k].speakers : []).slice(0, 2).map((n) => (noName(n, sides[k].code) ? '' : String(n))));
}
// What a server may send where it has no name yet: nothing, "TBA", "Speaker 1", or the code again. (logic/assigned.js has the same rule.)
const noName = (n, code) => { const v = String(n || '').trim().toLowerCase(); return !v || /^(tba|speaker [12])$/.test(v) || v === String(code || '').trim().toLowerCase(); };
// Is x (a ballot of the outbox, or { kind, codes }) for what this round is now: the same kind, and the same codes on the same
// sides, or (a round with no sides) the same codes in any order? An older one with no codes: yes, nothing says otherwise.
export function sameJudged(x, round) {
  if (x.kind && round.kind && x.kind !== round.kind) return false;
  if (!Array.isArray(x.codes)) return true;
  const sides = Boolean(round.source && round.source.sides), list = (a) => JSON.stringify(sides ? a : [...a].sort());
  return list(x.codes) === list(roundCodes(round));
}
// The same ballot, whatever the order of its codes.
const ordered = (v) => (Array.isArray(v) ? v.map(ordered) : v && typeof v === 'object' ? Object.assign({}, ...Object.keys(v).sort().map((k) => ({ [k]: (k === 'codes' || k === 'no_show') && Array.isArray(v[k]) ? [...v[k]].sort() : ordered(v[k]) }))) : v);
export const sameBallot = (a, b) => JSON.stringify(ordered(a)) === JSON.stringify(ordered(b));

export function roundStatus(round, item, now) {
  if (round.state === 'confirmed' || round.state === 'locked') return 'confirmed';
  // A ballot for other codes is not this round's: the organiser changed them after the send.
  if (item && item.receipt && item.receipt.rev === item.rev && item.status === 'sent' && sameJudged(item, round)) return 'submitted';
  if (item && (item.status === 'waiting' || item.status === 'sending')) return 'due';
  const start = round.start, end = round.end ?? (start == null ? null : start + 2 * 60 * 60 * 1000);
  if (start != null && now < start) return 'upcoming';
  if (end != null && now >= end) return 'due';
  return 'now';
}

// ---------- the outbox ----------
// Every ballot the judge submits goes into the outbox on the device first, then to the server. Each ballot keeps its
// client_ballot_id for life, so a resend is the same ballot (the server answers with the same receipt). A change after a
// submit sends the next rev. The outbox holds only the newest rev and payload, so an older rev can never be sent after
// a newer one. A sent ballot stays on the device until its round is locked: Submit again with no change sends the same
// ballot (same id, same rev), so the app can send it again after a restore. Ballots are always written in
// SCHEMA_VERSION (N-1 is for reading the round list only).
// Two pages of one app on the same device share the outbox, so every send runs inside o.lock (the app passes a
// navigator.locks lock): only one page sends at a time, and an older rev never goes out after a newer one. The server
// also keeps the newest rev of a client_ballot_id and answers an older one with the stored receipt.
//
// o: { store: { get(key, fallback), set(key, value) }, key, meetsKey, kind ('debate' | 'speech', sent with each ballot), fetch, now(),
//      deviceToken(meetId, item) (the token a ballot goes with: '' for none), online(), dropped(items) (once per batch),
//      stopped(item), gated(meetId) (the three optional),
//      setTimer(fn, ms), clearTimer(id), random(), newId(), changed(), lock(fn) (optional: runs fn alone, returns its promise),
//      active() (optional: false when nothing may be sent: the switch off, or a stale page),
//      canSend(item) (optional: whether this ballot may go now), refresh(items) (optional: a session check before a send),
//      confirm(item) (optional, async: whether a refusal of this ballot is taken for good), mark() (optional: the session now) }
// An item: { id, meetId, panelId, panelVersion, schemaVersion, rev, payload, status, tries, nextAt, receipt, error,
//   owner, kind, codes (the codes this rev names), deleteAt, errorText, and after 409 panel_changed: refusedSeq,
//   refusedVersion, refusedCodes (gone at the next rev), and after a discard: by, bySeq (discarded) }
//   status: 'waiting' (to send) | 'sending' | 'sent' (a receipt for this rev) | 'moved' | 'final' | 'held' | 'refused'
export const RETRY_MS = Object.freeze({ first: 2000, max: 5 * 60 * 1000 });
export function retryDelay(tries, random = Math.random) {
  const d = Math.min(RETRY_MS.max, RETRY_MS.first * 2 ** Math.max(0, tries - 1));
  return Math.round(d * (0.75 + random() * 0.5)); // spread, so many devices that come online together do not send at once
}
const RETRY_LONGEST = RETRY_MS.max * 1.25; // the longest wait, with its spread
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// A ballot refused as changed (409 panel_changed): released for a round copy whose list's call went out after the
// refusal (listSeq: that call's number in the meet's count, which every page of the device shares, with no clock);
// sameAsRefused: a round (or rev) with the version and codes the server refused.
// A refusal with no number (made before the count existed) counts as number 0. Equal numbers never release: a race
// between pages, or a failed write, may give two calls one number.
const released = (item, listSeq) => Number.isFinite(listSeq) && listSeq > (Number.isFinite(item.refusedSeq) ? item.refusedSeq : 0);
const sameAsRefused = (item, round) => round.panelVersion === item.refusedVersion && same(round.codes, item.refusedCodes);

export function createOutbox(o) {
  // Only plain ballot records (damaged storage may hold anything): one bad record never stops a sweep or a send.
  // The same ballot pressed twice, the second one stopped by a 401: the organiser has this very rev, so it is sent.
  // A next time or a count that is no number, or a time further away than the longest wait (a clock set back since), would
  // send in a loop or never: due now.
  const asRead = (x) => {
    if (x.status === 'refused' && x.error === 'signin' && x.receipt && x.receipt.rev === x.rev) return { ...x, status: 'sent', tries: 0, error: '' };
    const nextAt = Number.isFinite(x.nextAt) && x.nextAt <= o.now() + RETRY_LONGEST ? x.nextAt : 0, tries = Number.isInteger(x.tries) && x.tries >= 0 ? x.tries : 0;
    return nextAt === x.nextAt && tries === x.tries ? x : { ...x, nextAt, tries };
  };
  const items = () => {
    const v = o.store.get(o.key, null);
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    const out = {};
    for (const k of Object.keys(v)) { const x = v[k]; if (x && typeof x === 'object' && !Array.isArray(x) && typeof x.meetId === 'string' && x.id === k) out[k] = asRead(x); }
    return out;
  };
  const put = (all) => o.store.set(o.key, all);
  let busy = false, again = false, againForced = false, timer = null;
  const changed = () => { if (o.changed) o.changed(); };

  // owner: the owner the ballot was made under (the client's ownerFor: a link's device owner, or the account's session
  // mark). Another owner never finds it (it makes its own), so a ballot made on a shared device stays its owner's. find with no owner finds any (the sweep and the prune).
  // Of two for one round (stored so by an older version) the newest one counts.
  const madeAt = (x) => (Number.isFinite(x.madeAt) ? x.madeAt : 0);
  const find = (meetId, panelId, owner) => Object.values(items()).filter((x) => x.meetId === meetId && x.panelId === panelId && (owner === undefined || x.owner === owner)).sort((a, b) => madeAt(b) - madeAt(a))[0] || null;

  // Put a ballot in the outbox and try to send it. round: { panelId, panelVersion, schemaVersion, kind, codes, listSeq };
  // codes: the codes the ballot names, as a list (what 409 panel_changed is about); listSeq: the number of the list
  // call the round copy came from (nextSeq); owner: the owner now (as above). Returns the item.
  function submit(meetId, round, payload, owner) {
    const all = items();
    let item = find(meetId, round.panelId, owner);
    // The server's last word on this round (moved, or final): nothing more goes, so the line stays what it said.
    if (sentForGood(item)) return item;
    const alt = item && item.status === 'discarded' && Array.isArray(item.alt) && item.alt.length ? { alt: item.alt } : {};
    const dead = Boolean(item && item.status === 'discarded');
    if (dead) { delete all[item.id]; item = null; } // the server takes this id no more: a new ballot
    // Refused as changed by the organiser: the refused version and codes do not go again (an edit of the rest of the
    // ballot alone sends nothing), unless the round copy came from a list whose call went out after the refusal
    // (released: the organiser may have put the same codes back). Other codes or another version go as the next rev.
    const refusedChanged = Boolean(item && item.status === 'refused' && item.error === 'panel_changed');
    if (refusedChanged && !released(item, round.listSeq) && sameAsRefused(item, round)) return item;
    if (!item) {
      const { ends, sentAs = [] } = meets()[meetId] || {}; // a ballot sent after the last list load still ends 2 days after the meet
      // The round was locked and is open again: the server has the first ballot, and takes a change only under its id.
      const had = dead ? undefined : sentAs.filter((s) => s.panelId === round.panelId && s.owner === owner).pop();
      item = { id: had ? had.id : o.newId(), meetId, panelId: round.panelId, panelVersion: round.panelVersion, schemaVersion: SCHEMA_VERSION, rev: had ? had.rev + 1 : 1, payload, status: 'waiting', tries: 0, nextAt: 0, receipt: had ? had.receipt : null, error: '', madeAt: o.now(),
        owner, kind: KINDS.includes(round.kind) ? round.kind : undefined, // the ballot kind comes from the round
        codes: round.codes, ...(round.names ? { names: round.names } : {}), ...alt, ...(Number.isFinite(ends) ? { deleteAt: ends + KEEP_AFTER_MEET_MS } : {}) };
    } else if (item.status === 'held' && !item.freed) {
      // Held until a session change (release): nothing is sent before that, also not a fixed ballot. A fix is kept as
      // the next rev, and goes after the release.
      if (!same(item.payload, payload) || item.panelVersion !== round.panelVersion) { item = { ...item, rev: item.rev + 1, payload, panelVersion: round.panelVersion, schemaVersion: SCHEMA_VERSION, codes: round.codes, ...(round.names ? { names: round.names } : {}), madeAt: o.now() }; all[item.id] = item; put(all); changed(); }
      return item;
    } else if (!same(item.payload, payload) || item.panelVersion !== round.panelVersion || refusedChanged) {
      // (A new panel version is sent as the next rev too: the organiser changed the round. So is a ballot refused as
      // changed that may go again (see above), also when nothing in it differs.)
      // A fix: the next rev. Also while an earlier rev is still waiting, because the server may have it already.
      const { refusedSeq, refusedCodes, refusedVersion, away, ...rest } = item;
      item = { ...rest, rev: item.rev + 1, payload, panelVersion: round.panelVersion, schemaVersion: SCHEMA_VERSION, codes: round.codes, ...(round.names ? { names: round.names } : {}), status: 'waiting', tries: 0, nextAt: 0, error: '', madeAt: o.now() };
    } else {
      item = { ...item, status: 'waiting', tries: 0, nextAt: 0, error: '' }; // the same ballot again: same id, same rev
    }
    all[item.id] = item; put(all); changed();
    flush();
    return item;
  }
  // The organiser discarded a ballot: the server never takes its id again. It stays on the device as
  // discarded: it has no receipt, nothing goes by itself, the words stay on the page, and the next submit makes a new one.
  // Its other ids (alt) stay noted for that new one. by: the discarded ids that this is about, when the device knows
  // them (its own); bySeq: a list asked for before this number is too old to say more.
  const discarded = (x, by, bySeq = 0) => { const { receipt, refusedSeq, refusedCodes, refusedVersion, away, closed, ...rest } = x; return { ...rest, status: 'discarded', receipt: null, error: '', tries: 0, nextAt: 0, by, bySeq }; };
  // rounds: the list's, each with its discarded ids. Only a ballot this device has counts (or one that stood in its way), also one whose copy went when
  // the round was locked (goneIds): the round may be kept here again.
  // A list that has the field and no longer names those ids (or names none, when the device does not know them): another ballot of
  // this judge is in, so none is wanted (as 409 ballot_exists), until a list names one again. seq: the list's number (nextSeq);
  // owner: whose list it is. -> how many.
  function discard(meetId, rounds, seq, owner) {
    const all = items(), m = meets(), e = m[meetId] || {}, ids = { ...(e.goneIds || {}) }, sentAs = (e.sentAs || []).filter((s) => !rounds.some((r) => (r.discarded || []).includes(s.id))); let gone = Array.isArray(e.gone) ? e.gone : [], n = 0, back = 0;
    for (const r of rounds) {
      const is = (id) => (r.discarded || []).includes(id);
      // Closed for good: no new ballot is wanted. One that the server refused or discarded (no receipt) is as if it was never sent:
      // it leaves the outbox, and the round and its words stay on the device until its own last day, for the organiser may have
      // none of them. The copies of the ballots with a receipt go (prune).
      if (r.state === 'locked') { for (const x of Object.values(all)) if (x.meetId === meetId && x.panelId === r.panelId && !x.receipt && ['final', 'moved', 'discarded'].includes(x.status)) { delete all[x.id]; n++; } continue; }
      for (const x of Object.values(all)) {
        if (x.meetId !== meetId || x.panelId !== r.panelId) continue;
        const late = seq <= (x.bySeq || 0), his = owner === undefined || x.owner === owner;
        // The codes are others now: "already in" was about the ballot for the earlier ones. The judge opens the round again.
        const other = his && !late && !sameJudged(x, r);
        if (other && x.status === 'final' && x.error === 'ballot_exists') { all[x.id] = discarded(x, x.by, seq); n++; }
        else if (!r.discarded) continue; // the server says nothing about a discard
        else if (x.status === 'discarded' && his && !late && !other && !(x.by ? x.by.some(is) : r.discarded.length)) { all[x.id] = { ...x, status: 'final', error: 'ballot_exists', bySeq: seq }; n++; }
        else if (x.status === 'final' && x.by) { if (!late && x.by.some(is)) { all[x.id] = discarded(x, x.by, seq); n++; } }
        else if (is(x.id) && x.status !== 'discarded') { all[x.id] = discarded(x, [x.id], seq); n++; }
        // This device's ballot was refused because one from another device was in, and now one is discarded: the judge can send
        // here again. If another one is in, the next press is refused again, and nothing more goes. A discard gives the round no new
        // version, so any id counts. No by: which of the ids it was is not known.
        else if (x.status === 'final' && x.error === 'ballot_exists' && his && !late && r.discarded.length) { all[x.id] = discarded(x, undefined, seq); n++; }
        else if (Array.isArray(x.alt) && x.alt.some((y) => is(y.id))) { // the older ballot of this one (oneBallot): what waits was pressed before, so it waits for the judge too
          const next = { ...x, alt: x.alt.filter((y) => !is(y.id)) };
          all[x.id] = !x.receipt && (queued(x) || x.status === 'refused') ? { ...discarded(next, x.alt.map((y) => y.id).filter(is), seq), alt: [{ id: x.id, rev: x.rev }, ...next.alt] } : next;
          n++;
        }
      }
      if (is(ids[r.panelId])) { delete ids[r.panelId]; gone = gone.filter((p) => p !== r.panelId); back++; }
    }
    if (back || (e.sentAs && sentAs.length < e.sentAs.length)) { m[meetId] = { ...e, gone, goneIds: ids, sentAs }; putMeets(m); }
    if (n) { put(all); changed(); }
    return n + back;
  }
  // A ballot refused as changed, and the list asked for after that says that the judge judged this very round: only the
  // place, the time or the panel changed. It goes again under the new version, and the judge is asked nothing. The
  // refused version again: only when a list since then named another one (away): the organiser undid the change. That goes at the
  // next rev, so nothing goes round and round. -> how many went.
  // The names of a two-person side changed (names: per side, as roundCodes orders the sides): the ballot goes by place, so a number
  // could go to a student the judge did not rate. It does not go by itself; the judge opens the round and sends it.
  const nameKey = (v) => String(v || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(' ');
  const namesChanged = (was, now, two) => Array.isArray(was) && Array.isArray(now) && was.some((side, i) => {
    const a = [0, 1].map((k) => (noName((side || [])[k]) ? '' : nameKey(side[k]))), b = [0, 1].map((k) => nameKey((now[i] || [])[k]));
    return Boolean(two || a[1] || b[1]) && (a[0] !== b[0] || a[1] !== b[1]);
  });
  function retake(meetId, rounds, listSeq, owner) {
    const all = items(); let n = 0, saw = false;
    for (const x of Object.values(all)) {
      const r = x.meetId === meetId && x.owner === owner && x.status === 'refused' && x.error === 'panel_changed' && released(x, listSeq) ? rounds.find((y) => y.panelId === x.panelId) : null;
      if (r && r.panelVersion !== x.refusedVersion && !x.away) { all[x.id] = { ...x, away: true }; saw = true; }
    }
    if (saw) put(all);
    for (const x of Object.values(items())) {
      const r = x.meetId === meetId && x.owner === owner && x.status === 'refused' && x.error === 'panel_changed' && released(x, listSeq) ? rounds.find((y) => y.panelId === x.panelId) : null;
      if (!r || (r.panelVersion === x.refusedVersion && !x.away) || !Array.isArray(x.codes) || !sameJudged(x, r) || namesChanged(x.names, roundNames(r), Object.keys((x.payload && x.payload.points) || {}).length > x.codes.length)) continue; // more numbers than sides: two students on a side, also when only one is named
      const codes = roundCodes(r);
      submit(meetId, { panelId: r.panelId, panelVersion: r.panelVersion, schemaVersion: r.schemaVersion, kind: x.kind, codes, listSeq, ...(x.names ? { names: roundNames(r) } : {}) }, x.payload && Array.isArray(x.payload.codes) ? { ...x.payload, codes } : x.payload, owner);
      n++;
    }
    return n;
  }
  // The meet record, on the device only (o.meetsKey): { [meetId]: { ends, gone: [panelId], goneIds, seen, mine, row, seq } }.
  // ends: when the meet ends (ms); gone: the rounds whose copies the device has deleted (goneIds: { panelId: the id of its ballot }; kept: { panelId: the ids of other judges' copies, which stay }; goneSeq: { panelId: the number of the list that said locked };
  // sentAs: [{ id, panelId, owner, rev, receipt }], the ballots that went at the lock, so a change after the round is open again is the next rev of that ballot); seen: its last list; mine: the
  // meet has rounds of this app's kind; row: the judge row of its device token; seq: the meet's count (nextSeq). It lets the app delete every copy of a round, also one
  // with no ballot in the outbox (a round opened but never submitted), and refuse to save a deleted round again.
  const meets = () => { const v = o.meetsKey ? o.store.get(o.meetsKey, null) : null; return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; };
  const putMeets = (m) => { if (o.meetsKey) o.store.set(o.meetsKey, m); };
  // Over: 2 days after the meet's end; or, when the server never said when it ends, 30 days after its last list (seen).
  const meetOver = (m) => Boolean(m) && (Number.isFinite(m.ends) ? m.ends + KEEP_AFTER_MEET_MS <= o.now() : Number.isFinite(m.seen) && m.seen + NO_END_KEEP_MS <= o.now());
  // True when every copy of this round must be gone: the device deleted its ballot, or the meet ended 2 days ago.
  // id: the app's own id of one copy: another judge's copy, with a ballot of its own or none sent, stays (prune).
  function isGone(meetId, panelId, id) {
    const m = meets()[meetId], kept = (m && m.kept && m.kept[panelId]) || [];
    return Boolean(m && (meetOver(m) || (Array.isArray(m.gone) && m.gone.includes(panelId) && !(id && kept.includes(id)))));
  }
  // Can the meet record still say when the meet is over? A record goes some time after the meet (pruneMeets), and a list
  // call that failed can leave one with no date.
  const knows = (meetId) => { const m = meets()[meetId]; return Boolean(m) && (Number.isFinite(m.ends) || Number.isFinite(m.seen)); };
  // A copy whose meet record is gone (another page deleted the meet first, or an older version kept the copy) has its own
  // last day, or it would stay on the device for ever: 30 days, as for a meet with no end, after the copy's own last
  // date (dates: when it was opened, when its words changed). It is set once and stored with the copy (x.lastDay), so
  // a later sweep never moves it. No date at all: 30 days after the first sweep that sees it. Once the record is there
  // again it decides, and the last day goes. -> x, or a changed copy of it.
  function withLastDay(x, meetId, dates) {
    if (knows(meetId)) { if (x.lastDay === undefined) return x; const { lastDay, ...rest } = x; return rest; }
    if (Number.isFinite(x.lastDay) && x.lastDay <= o.now() + NO_END_KEEP_MS) return x;
    const own = dates.filter((t) => Number.isFinite(t) && t > 0);
    return { ...x, lastDay: Math.min(o.now(), ...(own.length ? [Math.max(...own)] : [])) + NO_END_KEEP_MS };
  }
  const pastLastDay = (x, meetId) => !knows(meetId) && Number.isFinite(x.lastDay) && x.lastDay <= o.now();
  // The meets that ended more than 2 days ago: the app deletes everything it keeps for them (token, statement answer).
  const meetsOver = () => Object.keys(meets()).filter((id) => meetOver(meets()[id]));

  // Delete ballots the device no longer needs, and note each round as gone. o.dropped(items) lets the app delete its
  // own copies of that round at once. Another judge's copy of that round stays (kept). seq: the number of the list that said locked.
  function drop(keep, seq) {
    const all = items(); const gone = [];
    for (const id of Object.keys(all)) if (!keep(all[id])) { gone.push(all[id]); delete all[id]; }
    if (gone.length) {
      put(all);
      const m = meets();
      for (const x of gone) {
        const e = m[x.meetId] || {}, { [x.panelId]: _, ...seqs } = e.goneSeq || {}, locked = Number.isFinite(seq);
        const others = o.copies ? o.copies(x.meetId, x.panelId).filter((c) => !gone.some((y) => y.meetId === x.meetId && y.panelId === x.panelId && y.owner === c.owner)).map((c) => c.id) : [];
        m[x.meetId] = { ...e, gone: [...new Set([...(e.gone || []), x.panelId])], goneIds: { ...(e.goneIds || {}), [x.panelId]: x.id }, kept: { ...(e.kept || {}), [x.panelId]: others },
          goneSeq: locked ? { ...seqs, [x.panelId]: seq } : seqs, sentAs: locked ? [...(e.sentAs || []).filter((s) => s.id !== x.id), { id: x.id, panelId: x.panelId, owner: x.owner, rev: x.rev, receipt: x.receipt }] : e.sentAs };
      }
      putMeets(m);
      if (o.dropped) o.dropped(gone); // once for the batch: the app sweeps its copies once
      changed();
    }
    return gone.length;
  }
  // A round that is locked, with its receipt in: its ballot goes, also when the server refused a later fix. lockedPanels: the panel
  // ids of the meet's locked rounds. A ballot still waiting for a receipt stays, so it can still be sent.
  // A round with words that the organiser does not have stays until its last day, with its ballot, so the page can say so.
  // That ballot is closed: nothing more goes (sentForGood), until a list has the round open again (openPanels).
  // o.copies(meetId, panelId) (optional): the app's copies of a round, [{ id, owner, at, differs(ballot) }]; at: when its words
  // changed (0: only opened, so it holds nothing of the judge's). Of two copies of one owner the newest counts, as when the round opens.
  // listSeq: the list's number (nextSeq). Only a list asked for after the server's refusal, or after the round went, opens it again:
  // a ballot refused as final then waits for a press, and a round that went may be kept here again.
  // confirmed: the open panels that the organiser has confirmed: a ballot refused as final stays so there, and a round that went stays away.
  function prune(meetId, lockedPanels, openPanels = [], listSeq, confirmed = []) {
    const copies = (panelId) => (o.copies ? o.copies(meetId, panelId) : []);
    const unsent = (x) => { const own = copies(x.panelId).filter((c) => c.owner === x.owner).sort((a, b) => b.at - a.at)[0]; return Boolean(own && own.at) && (x.receipt.rev !== x.rev || own.differs(x)); };
    const all = items(), done = new Set(); let n = 0;
    for (const x of Object.values(all)) {
      if (x.meetId !== meetId) continue;
      if (openPanels.includes(x.panelId)) {
        const { closed, ...rest } = x, again = x.status === 'final' && x.error === 'ballot_final' && released(x, listSeq) && !confirmed.includes(x.panelId);
        if (closed || again) { all[x.id] = again ? { ...rest, status: 'refused', tries: 0, nextAt: 0 } : rest; n++; }
        continue;
      }
      if (!lockedPanels.includes(x.panelId) || !x.receipt || !((x.status === 'sent' && x.receipt.rev === x.rev) || x.status === 'final' || x.status === 'moved' || (x.status === 'refused' && x.error === 'ballot_final'))) continue;
      if (!unsent(x)) done.add(x.id); else if (!x.closed) { all[x.id] = { ...x, closed: true }; n++; }
    }
    if (n) { put(all); changed(); }
    const m = meets(), e = m[meetId], back = e && e.goneSeq ? openPanels.filter((p) => listSeq > e.goneSeq[p] && !confirmed.includes(p)) : [];
    if (back.length) {
      const goneIds = { ...e.goneIds }, goneSeq = { ...e.goneSeq }; for (const p of back) { delete goneIds[p]; delete goneSeq[p]; }
      m[meetId] = { ...e, gone: e.gone.filter((p) => !back.includes(p)), goneIds, goneSeq }; putMeets(m);
      changed();
    }
    return drop((x) => !done.has(x.id), listSeq);
  }
  // In any case every ballot of a meet goes 2 days after the meet (meetEnds: ms). Call with the meet's end when known.
  function setMeetEnd(meetId, meetEnds) {
    if (!Number.isFinite(meetEnds)) return;
    const m = meets(); m[meetId] = { ...(m[meetId] || {}), ends: meetEnds }; putMeets(m);
    const all = items(); let n = 0;
    for (const x of Object.values(all)) if (x.meetId === meetId && x.deleteAt !== meetEnds + KEEP_AFTER_MEET_MS) { all[x.id] = { ...x, deleteAt: meetEnds + KEEP_AFTER_MEET_MS }; n++; }
    if (n) put(all);
  }
  // A ballot with no meet record goes on its own last day, sent or not, like every other copy. No note of the round is
  // made: the app's copy has its own last day (its words may be newer).
  const expire = () => {
    const all = items(); let n = 0;
    for (const x of Object.values(all)) {
      const next = Number.isFinite(x.deleteAt) ? x : withLastDay(x, x.meetId, [x.madeAt]);
      if (pastLastDay(next, x.meetId)) { delete all[x.id]; n++; } else if (next !== x) { all[x.id] = next; n++; }
    }
    if (n) { put(all); changed(); }
    return drop((x) => !((Number.isFinite(x.deleteAt) && x.deleteAt <= o.now()) || meetOver(meets()[x.meetId])));
  };
  // A meet over for 30 days more holds no copy any more: its record goes too, so the record does not grow for ever.
  // Call it only after the app's own keys forgot the meet (core/assigned-client.js dropEndedMeets does), because the
  // record is what tells the app that the meet is over. -> the number of records that went.
  const pruneMeets = () => {
    const m = meets(); let n = 0;
    for (const id of Object.keys(m)) if (meetOver(m[id]) && (Number.isFinite(m[id].ends) ? m[id].ends + KEEP_AFTER_MEET_MS : m[id].seen + NO_END_KEEP_MS) + NO_END_KEEP_MS <= o.now()) { delete m[id]; n++; }
    if (n) putMeets(m);
    return n;
  };

  function schedule() {
    if (timer != null) { o.clearTimer(timer); timer = null; }
    if (!o.online()) return; // offline: no timer; the app calls online() when the network is back
    // Only ballots that may go now: one that waits for its account (o.canSend) goes on a session event, not a timer,
    // or the timer would fire again at once for ever.
    const next = Object.values(items()).filter((x) => x.status === 'waiting' && (!o.canSend || o.canSend(x))).map((x) => x.nextAt);
    if (!next.length) return;
    timer = o.setTimer(() => { timer = null; flush(); }, Math.max(0, Math.min(...next) - o.now()));
  }

  async function sendOne(snap) {
    let status = 0, body = null, token = '';
    const markAt = o.mark ? o.mark() : null; // the session the send went with
    try {
      // o.deviceToken(meetId, item): the client gives the meet's token only to a ballot of the device (an account's goes
      // with the session alone, never with another judge's token for the same meet).
      token = o.deviceToken(snap.meetId, snap);
      // A device ballot never goes without its token (it would go with the cookie): it waits.
      if (typeof snap.owner === 'string' && snap.owner.startsWith('device:') && !token) throw new Error('no token');
      const req = ballotRequest(snap, token, snap.kind || o.kind);
      const res = await o.fetch(req.url, req.init);
      status = res.status;
      body = await res.json().catch(() => null);
    } catch { status = 0; }
    // The session changed while the send was out: a refusal may be the new session's, not this ballot's owner's. It
    // waits (o.canSend decides when it goes again) and nothing is dropped, moved or hidden.
    // o.confirm(item) (optional): one more live check that the session is still this ballot's owner's, before a
    // refusal is taken for good (the cookie may have changed on another page while the stored mark had not yet).
    const refusal = status === 409 || status === 403 || status === 401;
    if (refusal && ((o.mark && o.mark() !== markAt) || (o.confirm && !(await o.confirm(snap))))) {
      const now = items();
      if (now[snap.id] && now[snap.id].status !== 'discarded' && !now[snap.id].by) { now[snap.id] = { ...now[snap.id], status: 'waiting', nextAt: 0 }; put(now); }
      return;
    }
    const all = items(), cur = all[snap.id];
    if (!cur) return;
    if (cur.status === 'discarded' || cur.by) return; // a list said so while this send was out, and perhaps another list more
    const newer = cur.rev !== snap.rev; // the judge fixed the ballot while this send was out: keep it waiting
    // 409 ballot_discarded; or 200 with that state, for the same ballot sent again: that is no receipt.
    if ((status === 409 && body && body.error === 'ballot_discarded') || (status >= 200 && status < 300 && body && body.state === 'discarded')) {
      all[snap.id] = discarded(cur, [snap.id], nextSeq(cur.meetId));
    } else if (status >= 200 && status < 300) {
      const receipt = { at: o.now(), rev: snap.rev, state: str(body && body.state, 20) || 'submitted', ballotId: str(body && body.ballot_id, 80) };
      all[snap.id] = newer ? { ...cur, receipt, status: 'waiting', nextAt: 0 } : { ...cur, freed: undefined, receipt, status: 'sent', tries: 0, error: '' };
    } else if (status === 409 && body && body.error === 'not_your_panel') {
      all[snap.id] = { ...cur, status: 'moved', error: 'not_your_panel' };
    } else if (status === 409 && body && body.error === 'ballot_final') {
      all[snap.id] = { ...cur, status: 'final', error: 'ballot_final', refusedSeq: nextSeq(cur.meetId) };
    } else if (status === 409 && body && body.error === 'panel_changed') {
      // The organiser changed the round since it was opened: kept, not sent again with the same version and codes;
      // opening it again from My rounds takes the organiser's fields (the next submit sends them). The refusal keeps
      // when it came and what it refused.
      const refused = { status: 'refused', error: 'panel_changed', refusedSeq: nextSeq(cur.meetId), refusedCodes: snap.codes, refusedVersion: snap.panelVersion };
      // A fix the judge made while this send was out waits, unless it names the same version and codes (an edit of
      // the rest alone): that one is refused too.
      all[snap.id] = newer && !sameAsRefused({ refusedCodes: snap.codes, refusedVersion: snap.panelVersion }, { codes: cur.codes, panelVersion: cur.panelVersion })
        ? { ...cur, status: 'waiting', nextAt: 0 } : { ...cur, ...refused };
      // o.askList(item) (optional): the list is asked for again, because maybe only the place or the time changed (retake).
      if (all[snap.id].status === 'refused' && o.askList) { put(all); o.askList(all[snap.id]); return; }
    } else if (status === 409 && body && body.error === 'ballot_exists') {
      const next = nextId(cur); // it may be an older one of this judge (oneBallot)
      if (next) { delete all[snap.id]; all[next.id] = next; }
      else if (newer) all[snap.id] = { ...cur, status: 'waiting', nextAt: 0 }; // pressed again since: the other ballot may be gone, so it gets its own answer
      else all[snap.id] = { ...cur, status: 'final', error: 'ballot_exists' }; // another ballot for this panel and row is in
    } else if (status === 403 && body && body.error === 'statement_required') {
      // The statement changed since the judge accepted it: nothing was stored. The ballot (also a fix made meanwhile)
      // stays queued, and goes again after Accept (release()). o.statementDue(item, statement) (optional): shows it.
      all[snap.id] = { ...cur, status: 'held', error: 'statement_required' };
      put(all);
      if (o.statementDue) o.statementDue(all[snap.id], statementFrom(body.statement));
      return;
    } else if (status === 403 && body && body.error === 'not_available' && body.scope !== 'row') {
      // The device's session is refused (scope "device"; also no scope, so a ballot is never lost by mistake): the
      // ballot stays queued and hidden, and goes again after a session change
      // (release()). The judge sees the server's text.
      all[snap.id] = { ...cur, status: 'held', error: 'not_available', errorText: serverText(body), refusedSeq: nextSeq(cur.meetId) };
      put(all);
      if (cur.freed) return; // a good list let it try again (listAgain), so the judge has the meet: the rounds stay on screen, and a press sends it again
      if (o.gated) o.gated(cur.meetId); // a gated answer for this meet: the app hides its cached content
      return;
    } else if (status === 403 && body && body.error === 'not_available') {
      // The row is refused (scope "row"): the outbox stops for good and the draft is never readable
      // again. The ballot is deleted at once; o.dropped(items) deletes the app's copies; o.stopped(item) shows the text.
      put(all);
      const text = serverText(body);
      drop((x) => x.id !== snap.id);
      if (o.stopped) o.stopped({ ...cur, errorText: text });
      if (o.gated) o.gated(cur.meetId);
      return;
    } else if (status === 0 || status === 408 || status === 429 || status >= 500) {
      const tries = cur.tries + 1;
      all[snap.id] = { ...cur, status: 'waiting', tries, nextAt: newer ? 0 : o.now() + retryDelay(tries, o.random) };
    } else {
      // Any other answer is a refusal of this rev: kept on the device, not sent again as it is. 422 wrong_kind is final
      // for the ballot, also when the judge fixed it while this send was out (a fix cannot change its kind).
      // A 401 for the account, and a link made the ballot the device's meanwhile: it goes again with the link's token.
      // A 401 for a token that is not this link's any more (the judge opened a new link meanwhile): the same, with the new one.
      const link = status === 401 && token ? o.deviceToken(cur.meetId, cur) : '';
      const wrongKind = status === 422 && body && body.error === 'wrong_kind';
      all[snap.id] = (newer || (status === 401 && cur.owner !== snap.owner) || (link && link !== token)) && !wrongKind ? { ...cur, status: 'waiting', nextAt: 0 } : { ...cur, status: 'refused', error: status === 401 ? 'signin' : str(body && body.error, 60) || 'refused' };
      // o.tokenDead(meetId, token) (optional): 401 device_invalid: the token this send went with is dead (the client drops it).
      if (status === 401 && body && body.error === 'device_invalid' && o.tokenDead) { put(all); o.tokenDead(cur.meetId, token); return; }
    }
    put(all);
    return status === 0; // no answer: flush ends
  }

  // A ballot left 'sending' by a page that closed mid-send is waiting again. Runs only inside the lock, where no other
  // page is sending. Due now, but after those that wait longer: it may be one that hangs each time.
  function recover() {
    const all = items(); let n = 0;
    for (const x of Object.values(all)) if (x.status === 'sending') { all[x.id] = { ...x, status: 'waiting', nextAt: o.now() }; n++; }
    if (n) put(all);
  }
  const lock = o.lock || ((fn) => fn());

  // Send every waiting ballot that is due. One flush at a time; a call during a flush runs once more after it.
  // force: send now, not at the backoff time (one pass; also when it comes during a flush).
  async function flush({ now = false } = {}) {
    if (busy) { again = true; againForced ||= now; return; }
    if (o.active && !o.active()) return; // a stale page (it lost the right to write) sends nothing
    busy = true;
    try {
      await lock(async () => {
        recover();
        let pass = 0;
        do {
          const force = againForced || (now && pass === 0);
          again = againForced = false;
          if (!o.online()) break;
          const all = items();
          // o.canSend(item): only this account's ballots and those of a device token go (another account's wait for it).
          const ready = (x) => x.status === 'waiting' && (force || x.nextAt <= o.now());
          const ok = (x) => !o.canSend || o.canSend(x);
          // o.refresh(items) (optional): a live session check before a send that needs the session (the first pass only).
          if (pass === 0 && o.refresh) { const want = Object.values(all).filter(ready); if (want.length) { try { await o.refresh(want); } catch {} } }
          const due = Object.values(items()).filter((x) => ready(x) && ok(x)).sort((a, b) => a.nextAt - b.nextAt); // the one that waits longest first
          pass++;
          for (let i = 0; i < due.length; i++) {
            const x = due[i];
            // Just before each send but the first of the first pass (its check ran above): the session check again (the
            // client reuses a check of the last few seconds), then the item again, as it is now.
            if (o.refresh && (pass > 1 || i > 0)) { try { await o.refresh([x]); } catch {} }
            if (o.active && !o.active()) return; // the page went stale during the flush: nothing more goes from it
            const fresh = items();
            if (!fresh[x.id] || fresh[x.id].status !== 'waiting' || !ok(fresh[x.id])) continue; // checked again just before
            fresh[x.id] = { ...fresh[x.id], status: 'sending' }; put(fresh); changed();
            const silent = await sendOne(fresh[x.id]);
            changed();
            if (silent) { // each silent send may take 15 s: the lock is let go, and the others go in the next flush
              if (force) { const left = items(); for (const y of due.slice(i + 1)) if (left[y.id] && left[y.id].status === 'waiting') left[y.id] = { ...left[y.id], nextAt: 0 }; put(left); } // still forced
              return;
            }
          }
        } while (again);
      });
    } catch {
      // A lock or a check that failed: nothing more goes in this flush; the next one tries again.
    } finally {
      busy = false;
      // A submit that came after the last pass looked (while the lock was let go) goes now, not at the next timer.
      if (again) { again = false; flush({ now: againForced }); } else schedule();
    }
  }
  // Coming back online: send now, not at the next backoff time.
  const online = () => flush({ now: true });

  // After a session change or a new device token: every held ballot, and every ballot refused for want of a session
  // (401), is waiting again, and goes with the new session or token.
  // only(item) (optional): just these ones.
  function release(only = () => true, freed = undefined) { // not one the organiser has (stoppedBySignin)
    const all = items(); let n = 0;
    for (const x of Object.values(all)) if ((x.status === 'held' || stoppedBySignin(x)) && only(x)) { all[x.id] = { ...x, freed, status: 'waiting', tries: 0, nextAt: 0 }; n++; }
    if (n) { put(all); changed(); flush(); }
    return n;
  }
  // A list asked for after the hold gives this owner the rounds again: the 403 (not_available, for the device) was passing, and
  // the ballots of the rounds it names go again, once by themselves (freed). Refused again, they are held, and only a press sends them.
  const listAgain = (meetId, panelIds, seq, owner) => release((x) => x.status === 'held' && x.error === 'not_available' && !x.freed && x.meetId === meetId && x.owner === owner && panelIds.includes(x.panelId) && released(x, seq), true);
  // Whether the meet holds a round of this app's kind (the last list said so): push is registered only for such a meet.
  // mine: true, false, or null (not known yet: no push until a list or GET /meets says the meet is this app's).
  function setMeetMine(meetId, mine) { const m = meets(); const e = m[meetId] || {}; m[meetId] = { ...e, mine: mine == null ? null : Boolean(mine), seen: Number.isFinite(e.seen) ? e.seen : o.now() }; putMeets(m); }
  const isMine = (meetId) => (meets()[meetId] || {}).mine === true;
  // The rounds the meet's last list held (null: not known). -> isListed: false only when a list came and left the round out.
  function setListed(meetId, panelIds) { const m = meets(); m[meetId] = { ...(m[meetId] || {}), listed: panelIds }; putMeets(m); }
  const isListed = (meetId, panelId) => { const l = (meets()[meetId] || {}).listed; return !Array.isArray(l) || l.includes(panelId); };
  // The meet's list was loaded now: the start of the 30-day keep when the server sends no end.
  function setMeetSeen(meetId) { const m = meets(); m[meetId] = { ...(m[meetId] || {}), seen: o.now() }; putMeets(m); }
  // The judge row of an older stored token (the token alone), or null. A link exchange now keeps the row with the token,
  // in one value (core/assigned-client.js linkOf), and writes nothing here.
  function setMeetRow(meetId, row) { const m = meets(); m[meetId] = { ...(m[meetId] || {}), row: row || null }; putMeets(m); }
  const meetRow = (meetId) => (meets()[meetId] || {}).row || null;
  // The meet's count: the next number, for a list call as it goes out and for a refusal as changed. It is kept with
  // the meet, so every page of the device shares it (no clock). Two pages that write at once may take one number
  // twice; equal numbers never release a refusal, so the worst case is one more refused send.
  // This page's last number per meet is a floor too: a failed write (storage full) or a stale read never repeats it here.
  const issued = {};
  function nextSeq(meetId) {
    const m = meets(), e = m[meetId] || {};
    // The meet's refusals and discards are a floor as well (a reload after failed writes never starts below a stored refusal).
    const refused = Object.values(items()).filter((x) => x.meetId === meetId).flatMap((x) => [x.refusedSeq, x.bySeq]).filter(Number.isInteger);
    const n = Math.max(Number.isInteger(e.seq) && e.seq > 0 ? e.seq : 0, issued[meetId] || 0, ...refused) + 1;
    issued[meetId] = n;
    m[meetId] = { ...e, seq: n, seen: Number.isFinite(e.seen) ? e.seen : o.now() }; putMeets(m);
    return n;
  }
  // Two ballots of one judge for one round -> the one that stays: the newest words. The server takes one ballot id for a round,
  // and a higher rev of it. So they go under the id it is known to have; else under their own, and an older id that the
  // server may have (its answer got lost) stays noted in alt: a 409 ballot_exists takes it (nextId). The older words stay in
  // the kept round.
  function oneBallot(a, b) {
    const [last, old] = madeAt(b) > madeAt(a) ? [b, a] : [a, b], refused = last.error === 'ballot_exists';
    if (last.receipt || last.status === 'discarded' || Number.isFinite(last.bySeq) || /* discarded before: only a press sends its words */ (sentForGood(last) && !refused)) return last;
    if (old.receipt) {
      if (old.status === 'sent' && same(old.payload, last.payload) && old.panelVersion === last.panelVersion) return old; // the same ballot: it is in
      return { ...last, id: old.id, rev: Math.max(old.rev, last.rev) + 1, receipt: old.receipt, alt: undefined, ...(refused || last.status === 'sending' ? { status: 'waiting', tries: 0, nextAt: 0, error: '' } : {}) };
    }
    const alt = [...(last.alt || []), ...(old.error === 'ballot_exists' || old.status === 'discarded' ? [] : [{ id: old.id, rev: old.rev }]), ...(old.alt || [])];
    return refused ? nextId({ ...last, alt }) || last : { ...last, alt };
  }
  // The server has another ballot for this round: the same words under the next id that may be that one, or null.
  function nextId(x) {
    const [to, ...alt] = Array.isArray(x.alt) ? x.alt : [];
    return to ? { ...x, id: to.id, rev: Math.max(x.rev, to.rev) + 1, alt, status: 'waiting', tries: 0, nextAt: 0, error: '' } : null;
  }
  // The owner of items changes: a link for a meet the account reached first moves the account's items of that meet
  // to the device (that meet only). from -> to.
  // The new owner may have a ballot for the same round already (an earlier link of the same judge): the two become one,
  // or the older one would go out after the newer one, or stand in its way (409 ballot_exists).
  function reown(from, to, meetId) {
    const all = items(); let n = 0;
    for (const x of Object.values(all)) if (x.owner === from && x.meetId === meetId) {
      const mine = { ...x, owner: to }, there = Object.values(all).filter((y) => y.owner === to && y.meetId === meetId && y.panelId === x.panelId);
      delete all[x.id]; for (const y of there) delete all[y.id];
      const one = there.reduce(oneBallot, mine);
      all[one.id] = one; n++;
    }
    const m = meets(), was = (m[meetId] || {}).sentAs;
    if (was && was.some((s) => s.owner === from)) { m[meetId] = { ...m[meetId], sentAs: was.map((s) => (s.owner === from ? { ...s, owner: to } : s)) }; putMeets(m); }
    if (n) { put(all); changed(); flush(); }
    return n;
  }
  return Object.freeze({ items, find, submit, retake, discard, listAgain, nextSeq, prune, setMeetEnd, setMeetMine, setMeetSeen, setListed, isListed, setMeetRow, meetRow, reown, isMine, expire, pruneMeets, isGone, knows, withLastDay, pastLastDay, meetsOver, hasMeet: (id) => Object.prototype.hasOwnProperty.call(meets(), id), release, flush, online, schedule });
}

// ---------- push registration queue ----------
// Every registration is an intent in a durable queue, sent in order and retried until the server answers 2xx (a final 4xx
// drops it; a retire item has its own rule, below), also after the page was closed. The queue holds no credentials: at send time the client refreshes its session
// (o.refresh()), and attaches the current push token and, for a per-meet call only, that meet's current device token.
// Items: { kind: 'free' } (the meet-free call, on every sign-in and sign-out, before any per-meet call),
// { kind: 'meet', meetId }, and { kind: 'retire', token } (an old push token's endpoint after a change; the only item that
// stores a value; it is added first, one per endpoint, and no newer call replaces it). A newer meet-free call replaces every older item
// except the retire item. o: { store, key, fetch, refresh(), pushToken(), deviceToken(meetId), sessionMark(),
// changed(pending) (optional), lock(fn) (optional, one page at a time), active() (optional, false on a stale page),
// canSend(item) (optional: a per-meet call may still go at send time), tokenDead(meetId, token) (optional: 401 device_invalid),
// holdMeets() (optional: true while per-meet calls must wait, e.g. a push token not yet key-checked), now() (optional,
// the clock; Date.now by default), setTimer, clearTimer }
const RETIRE_MAX = 4, RETIRE_DAYS = 30, DAY = 24 * 60 * 60 * 1000;
export function createPushQueue(o) {
  const st = () => { const v = o.store.get(o.key, null); return v && typeof v === 'object' && Array.isArray(v.queue) ? v : { queue: [], last: '', registered: {}, n: 0 }; };
  // pending: a registration of this device waits (a retire of an old endpoint does not count: it changes no alert here).
  const waits = (v) => v.queue.some((x) => x.kind !== 'retire');
  const put = (v) => { o.store.set(o.key, v); if (o.changed) o.changed(waits(v)); };
  let busy = false, again = false, timer = null, tries = 0, rtries = 0, inflight = 0;
  // An item already out (inflight) does not count: a new intent after it goes too, with the tokens of its own send time.
  const has = (q, e) => q.some((x) => x.id !== inflight && x.kind === e.kind && (e.kind !== 'meet' || x.meetId === e.meetId));
  // Each item has its own id, so an answer removes the item that was sent, never a newer equal one.
  const nextId = (v) => { v.n = (Number(v.n) || 0) + 1; return v.n; };
  function add(e) {
    if (o.active && !o.active()) return; // a page that may no longer write queues nothing
    const v = st();
    if (e.kind === 'retire') {
      // One item per old endpoint (an older one still refused stays too); at most RETIRE_MAX, the oldest goes first.
      if (!v.queue.some((x) => x.kind === 'retire' && x.token === e.token)) {
        v.queue.unshift({ id: nextId(v), kind: 'retire', token: e.token });
        const old = v.queue.filter((x) => x.kind === 'retire').slice(RETIRE_MAX).map((x) => x.id);
        if (old.length) v.queue = v.queue.filter((x) => !old.includes(x.id));
      }
    } else if (e.kind === 'free') {
      v.queue = v.queue.filter((x) => x.kind === 'retire').concat([{ id: nextId(v), kind: 'free' }]);
    } else if (!has(v.queue, e)) v.queue.push({ id: nextId(v), kind: 'meet', meetId: e.meetId });
    put(v);
  }
  const mark = () => o.sessionMark() + '|' + pushEndpoint(o.pushToken());
  // Queue the meet-free call (sign-in, sign-out) and then one call per meet.
  function changedSession(meetIds) { add({ kind: 'free' }); (meetIds || []).filter(meetIdOk).forEach((m) => add({ kind: 'meet', meetId: m })); flush(); }
  // Queue one call per meet (link exchange, accept, each start).
  function meets(meetIds) { (meetIds || []).filter(meetIdOk).forEach((m) => add({ kind: 'meet', meetId: m })); flush(); }
  // A meet a GET /meets answer listed that is not registered with this session and push token yet.
  function unregistered(meetIds) { return (meetIds || []).filter((m) => st().registered[m] !== mark()); }
  // At each start: if the push token changed (or is gone), retire the old one first, then register every meet with
  // the new one.
  // signedIn: the meet-free call goes again too, so the account's own notices reach the new token.
  function checkToken(meetIds, { signedIn = false } = {}) {
    const now = pushEndpoint(o.pushToken()), v = st();
    if (v.last && v.last !== now) { add({ kind: 'retire', token: v.last }); if (now && signedIn) changedSession(meetIds); else if (now) meets(meetIds); else flush(); }
  }
  // -> { status (0: no answer), mark (the session and push token the call went with) }
  async function send(e) {
    const token = o.pushToken(), sent = mark(), device = e.kind === 'meet' ? o.deviceToken(e.meetId) : '';
    const req = e.kind === 'retire' ? retireRequest(e.token) : e.kind === 'free' ? freePushRequest(token) : pushRequest(e.meetId, device, token);
    try {
      const res = await o.fetch(req.url, req.init);
      const body = res.status === 401 && typeof res.json === 'function' ? await res.json().catch(() => null) : null;
      return { status: res.status, mark: sent, token, device, error: body && typeof body.error === 'string' ? body.error : '' };
    } catch { return { status: 0, mark: sent, token }; }
  }
  // Any 4xx answer but 408 and 429 is final: the item goes, so it does not stop the items after it. 401 too: a call with
  // no usable session never works later, and a session change queues every call again.
  const final = (s) => s >= 400 && s < 500 && s !== 408 && s !== 429;
  // A retire keeps the old token until the server took it. It goes on 400 or 422 (the same call always fails), 404 or 410
  // (the endpoint is gone), and RETIRE_DAYS after its first refusal (refusedAt). Any other refusal keeps it, without
  // stopping the other calls: each retire is sent at most once per run, and the other calls go on after it.
  const RETIRE_GONE = [400, 404, 410, 422];
  const now = () => (o.now ? o.now() : Date.now());
  // The next item to send: the first one not yet refused in this run (tried); with no push token here, only a retire
  // can go (it carries its own token).
  const pick = (tried) => st().queue.find((x) => !tried.has(x.id) && (x.kind === 'retire' || Boolean(o.pushToken())));
  // A per-meet call waits while o.holdMeets() (the meet-free and retire calls still go: they come first in the queue).
  const held = (e) => Boolean(o.holdMeets && o.holdMeets() && e.kind === 'meet');
  const ready = () => Boolean(o.pushToken()) || st().queue.some((x) => x.kind === 'retire');
  async function flush() {
    if (busy) { again = true; return; }
    if (!ready() || (o.active && !o.active())) return; // no push token here (the queue waits), or the page is stale
    busy = true;
    // One page sends at a time (o.lock, as the outbox does), so the meet-free call stays first across open pages.
    const lock = o.lock || ((fn) => fn());
    try { await lock(run); } catch { /* a lock or a check that failed: the next flush tries again */ } finally {
      busy = false;
      if (timer != null) { o.clearTimer(timer); timer = null; }
      // rtries: refused retires (their own backoff: another call's answer does not reset it).
      const n = Math.max(tries, st().queue.some((x) => x.kind === 'retire') ? rtries : 0);
      if (st().queue.length && n) timer = o.setTimer(() => { timer = null; flush(); }, retryDelay(n));
    }
  }
  async function run() {
    const tried = new Set(); // retires refused in this run: not sent again before the next one
    do {
      again = false;
      if (o.refresh && o.pushToken()) await o.refresh(); // with no push token only a retire goes (it sends no session)
      while (st().queue.length && ready() && (!o.active || o.active())) { // a page that went stale stops here
        const e = pick(tried);
        if (!e) break;
        // o.canSend(item) (optional): a per-meet call is checked again at send time (the meet may have lost its owner
        // since it was queued); one that may not go is dropped (also while held, so it does not wait for nothing).
        if (e.kind === 'meet' && o.canSend && !o.canSend(e)) { const v = st(); v.queue = v.queue.filter((x) => x.id !== e.id); put(v); continue; }
        if (held(e)) break;
        inflight = e.id;
        const r = await send(e);
        inflight = 0;
        // 401 device_invalid on a per-meet call: the device token it went with is dead (o.tokenDead drops it). When the
        // device holds a new one by now, the call goes again with that.
        if (e.kind === 'meet' && r.status === 401 && r.error === 'device_invalid') {
          const held = o.deviceToken(e.meetId);
          if (r.device && held && held !== r.device) continue;
          if (o.tokenDead) o.tokenDead(e.meetId, r.device);
        }
        const ok = r.status >= 200 && r.status < 300;
        if (e.kind === 'retire' && !ok && !RETIRE_GONE.includes(r.status)) {
          const v = st(), item = v.queue.find((x) => x.id === e.id); // an item cleared meanwhile is not written back
          const first = item && Number(item.refusedAt) > 0 ? Number(item.refusedAt) : now();
          if (now() - first < RETIRE_DAYS * DAY) {
            if (item && !item.refusedAt && r.status > 0) { item.refusedAt = first; put(v); } // an answer starts the 30 days
            rtries++; tried.add(e.id);
            if (r.status === 0 || r.status >= 500) break; // no answer or a server error: the next try, later
            continue;
          }
        } else if (!ok && !final(r.status) && e.kind !== 'retire') { tries++; break; }
        if (e.kind !== 'retire') tries = 0; else if (!tried.size) rtries = 0; // a retire refused in this run keeps its backoff
        const v = st();
        v.queue = v.queue.filter((x) => x.id !== e.id);
        if (ok && e.kind === 'meet') v.registered[e.meetId] = r.mark;
        if (ok && e.kind !== 'retire' && r.token) v.last = pushEndpoint(r.token);
        // A retire that went (or was refused for good) is done: the old token is not retired again at each start.
        if (e.kind === 'retire' && v.last === e.token) v.last = pushEndpoint(o.pushToken());
        put(v);
      }
    } while (again && (!o.active || o.active()));
  }
  // A small field of the record (e.g. fullAt: when every held meet was last queued again).
  function stamp(field, value) { if (o.active && !o.active()) return; const v = st(); v[field] = value; put(v); }
  return Object.freeze({ state: st, add, changedSession, meets, unregistered, checkToken, flush, stamp, pending: () => waits(st()) });
}

// ---------- hide and show ----------
// On a session change the app hides every cached round, draft and name of every meet with no device token on the device
// (a link meet is the device's and stays); on a gated answer for one meet
// (it is missing from GET /meets, my-rounds is empty, or 403 not_available), that meet's. Hidden content comes back
// only when a later call for that meet returns it, and only what that call returned (its panel ids): any other
// cached round of the meet stays hidden. A hidden draft cannot be opened. o: { store, key }
export function createHideState(o) {
  const st = () => { const v = o.store.get(o.key, null); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; };
  return Object.freeze({
    hideMeets(meetIds) { const v = st(); for (const m of meetIds || []) if (meetIdOk(m)) v[m] = { shown: [] }; o.store.set(o.key, v); },
    show(meetId, panelIds) { const v = st(); if (!v[meetId]) return; v[meetId] = { shown: [...new Set([...(v[meetId].shown || []), ...(panelIds || [])])] }; o.store.set(o.key, v); },
    isHidden(meetId, panelId) { const m = st()[meetId]; return Boolean(m && !(m.shown || []).includes(panelId)); },
    hiddenMeets: () => Object.keys(st()),
  });
}

// ---------- what the service worker reads, and shown notifications ----------
// The page writes one record for its worker (IndexedDB 'tabula-assigned', store 'kv', key workerKey(scope)): { v: 1,
// pending (a push registration waits for its answer), signedIn (the last known state), sessionOk (the last answered
// check saw a live session), checkedAt (when, ms; the worker counts it for 12 hours), devices ({ meetId: device
// token }) }. scope: the path of the app's service-worker scope, so two apps on one origin never read each other's
// record. The worker reads it before it fetches a notice (sw.js and
// events/sw.js build the same key from self.registration.scope). -> a promise.
export const workerKey = (scope) => 'worker:' + scope;
export function writeWorkerState(state, scope, idb = globalThis.indexedDB) {
  return new Promise((resolve) => {
    if (!idb || typeof scope !== 'string' || !scope.startsWith('/')) { resolve(false); return; }
    try {
      const open = idb.open('tabula-assigned', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('kv');
      open.onerror = () => resolve(false);
      open.onsuccess = () => {
        const db = open.result;
        const done = (ok) => { try { db.close(); } catch {} resolve(ok); }; // never left open: a later version can upgrade
        try {
          const tx = db.transaction('kv', 'readwrite');
          tx.objectStore('kv').put({ v: 1, pending: Boolean(state.pending), signedIn: Boolean(state.signedIn), sessionOk: Boolean(state.sessionOk), checkedAt: Number(state.checkedAt) || 0, devices: { ...(state.devices || {}) } }, workerKey(scope));
          tx.oncomplete = () => done(true); tx.onerror = () => done(false);
        } catch { done(false); }
      };
    } catch { resolve(false); }
  });
}

// The record when the feature is off here, or the device was cleared: no device token, and "pending", so the worker
// fetches nothing and shows only the neutral line.
export const clearWorker = (scope, idb) => writeWorkerState({ pending: true }, scope, idb);

// Close shown meet notifications (one tag per meet: 'meet-<id>'): every one on a session change (meetIds null), or
// one meet's on a gated answer. reg: the service worker registration. -> how many were closed.
export async function closeMeetNotifications(reg, meetIds = null) {
  if (!reg || typeof reg.getNotifications !== 'function') return 0;
  let n = 0;
  for (const x of await reg.getNotifications()) {
    const tag = String(x.tag || '');
    // 'meet' alone: the neutral line for a push with no valid meet id; it closes on a session change.
    if ((tag.startsWith('meet-') && (!meetIds || meetIds.includes(tag.slice(5)))) || (tag === 'meet' && !meetIds)) { x.close(); n++; }
  }
  return n;
}

// True when a submit left a ballot that will go (now, or after a release): not refused, not the server's last word.
export const queued = (item) => Boolean(item && (item.status === 'waiting' || item.status === 'sending' || item.status === 'held'));
// True when "The organiser changed this round. Check it before you send." may show for this ballot: none yet, or one
// that goes or went, or one refused as changed whose round copy came from a newer list (listSeq). Never over the
// server's own text (a held ballot's gated text, a sign-in line, a refusal not released, or its last word).
export const changedLineShows = (item, listSeq) => !item || ['waiting', 'sending', 'sent'].includes(item.status) || (item.status === 'refused' && item.error === 'panel_changed' && !item.unlisted && released(item, listSeq));
// True for a ballot that a 401 stopped and the organiser does not have: not when the receipt is for this very rev (the
// same ballot pressed twice, the second one stopped).
export const stoppedBySignin = (item) => Boolean(item && item.status === 'refused' && item.error === 'signin' && !(item.receipt && item.receipt.rev === item.rev));
// True for a ballot that waits for the judge to accept the meet's statement.
export const stoppedByStatement = (item) => Boolean(item && item.status === 'held' && item.error === 'statement_required');
// True when the server answered this ballot for good: moved, final, or refused as the other app's kind (422
// wrong_kind). Another tap sends nothing; the submit button is off.
export const sentForGood = (item) => Boolean(item && (item.closed || item.status === 'final' || item.status === 'moved' || (item.status === 'refused' && item.error === 'wrong_kind')));
// The line under the Submit button for one ballot on the device, or '' for none. listSeq: the round copy's list (above).
export function itemLine(item, listSeq) {
  if (!item) return '';
  if (item.status === 'sent' && item.receipt) return receiptText(item.receipt.at);
  if (item.status === 'moved') return TEXT.moved;
  if (item.status === 'discarded') return TEXT.roundChanged; // a new ballot is needed: the judge looks once more
  if (item.status === 'final') return item.error === 'ballot_exists' ? TEXT.exists : TEXT.final;
  if (item.status === 'sending') return TEXT.sending;
  if (stoppedBySignin(item)) return TEXT.ballotSignin;
  if (item.status === 'refused') return item.error === 'signin' ? receiptText(item.receipt.at) : item.error === 'wrong_kind' ? TEXT.wrongKind : item.error === 'panel_changed' ? item.unlisted ? TEXT.notListed : (released(item, listSeq) ? TEXT.roundChanged : TEXT.panelChanged) : TEXT.refused;
  if (stoppedByStatement(item)) return TEXT.statementDue;
  if (item.status === 'held') return item.errorText || TEXT.refused;
  if (item.status === 'waiting') return TEXT.waiting;
  return '';
}

(globalThis.TabulaCore = globalThis.TabulaCore || {}).assigned = Object.freeze({ SCHEMA_VERSION, schemaOk, KINDS, kindsFrom, meetKindsFrom, MARK_ACCOUNT, MARK_UNKNOWN, NO_END_KEEP_MS, API_BASE, DEVICE_HEADER, meetIdOk, tokenOk, TEXT,
  STATUS_LABEL, nextRound, receiptText, linkFromHash, hashHasLink, meetsOpen, deviceRequest, roundsRequest, acceptRequest, pushRequest, checkInRequest, serverText, deviceOutcome, acceptOutcome, checkInOutcome, freePushRequest, shortHash, sessionChanged, cacheableProfile, MEETS_TOKENS_MAX, MEETS_HEADER_MAX, pushTokenFrom, pushEndpoint, pushKeyRequest, pushKeyFrom, subscribePush, accountMarkOk, sessionMarkOf, retireRequest, meetsRequest, meetIdsFrom, renewRequest, noticeRequest, meetHash, linkUrl, pastedLink, TRY_AGAIN, createLinkPage, createPushQueue, createHideState, writeWorkerState, clearWorker, workerKey, closeMeetNotifications, ballotRequest, deviceTokenFrom, pointsRule, statementFrom, roundsOutcome, parseRounds, STANDBY_MAX, NO_DAY, zoneTime, dayFrom, dayHtml, ballotDone, createDayLines, createFocusKeeper, KEEP_AFTER_MEET_MS,
  stoppedByStatement, roundStatus, roundCodes, roundNames, sameJudged, sameBallot, RETRY_MS, retryDelay, createOutbox, APP_OF_KIND, otherApp, otherAppPlace, handoffLink, otherAppMeet, handoffOutcome, handoffText, handoffRequest, itemLine, sentForGood, stoppedBySignin, queued, changedLineShows, subscriptionKeyOk });
