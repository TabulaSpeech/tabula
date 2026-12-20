// Assigned rounds: "My rounds" from the organiser of a meet, and "Submit to organiser" on the ballot. The shared rules
// (the link page, the round list, the status, the outbox, push registration, hide and show) are core/assigned.js; the
// Debate fields are logic/assigned.js.
// The switch is the assignedRounds flag (logic/flags.js), off by default. While it is off, this file adds nothing to
// the page and calls nothing; it only takes a one-time link out of the address, and deletes old local copies.
// On an assigned round the page has no AI and no transcription (js/caps.js), no "Send to both sides" (js/judging.js)
// and no coach feedback (js/practice-feedback.js). In Debate the record control is the Transcribe control, so it is
// hidden on every assigned round, whether or not the round allows recording (R.assigned.recordingAllowed keeps the
// round's answer for later).
// One part of the page code (see app.js for the load order). The parts are classic scripts that share one global
// scope, so a part can use what any part declares; code that runs at load only uses parts that load before it.
'use strict';

// asgReady turns true at the end of this file. The hooks other parts call (applyProfile, startNewRound, backups) do
// nothing before that, so a missing core module never breaks sign-in or backups. var: no temporal dead zone.
var asgReady = false; // eslint-disable-line no-var
const ASG = window.TabulaCore.assigned;
const asgOn = flagOn('assignedRounds');
// All tabula.* keys: a backup file (logic/files.js) holds only policyJudge.* keys, and a restore never touches these.
// So the device token never leaves the device, and a restore can never bring back an older outbox or draft.
const ASG_MEET = 'tabula.assignedMeet.v1'; // { meetId }: the meet whose rounds "My rounds" lists
const ASG_DRAFTS = 'tabula.assignedDrafts.v1'; // { [panelId]: the whole round }: an assigned round while another is open
const ASG_OUTBOX = 'tabula.assignedOutbox.v1'; // core/assigned.js createOutbox
const ASG_DEVICE = 'tabula.assignedDevice.v1'; // { [meetId]: device token } of a judge with no account
const ASG_ACCEPTED = 'tabula.assignedAccepted.v1'; // { [meetId]: the statement version this judge accepted }
const ASG_MEETS = 'tabula.assignedMeets.v1'; // core/assigned.js: each meet's end and the rounds already gone
const ASG_PUSH = 'tabula.assignedPush.v1'; // core/assigned.js createPushQueue: the registration queue (intents only)
const ASG_HIDDEN = 'tabula.assignedHidden.v1'; // core/assigned.js createHideState
const ASG_SESSION = 'tabula.assignedSession.v1'; // { mark }: the signed-in state this device last saw (a hash)
const ASG_STAYS = 'An assigned round stays on this device. It is not saved to a file.';
const ASG_CODES = 'Use entry codes, not names.'; // the fixed reminder above the RFD and the comments
let asgRounds = null; // the parsed list, or null before the first answer
let asgStatement = null; // the statement the server sent to accept first ({ version, text }), or null
let asgLink = null; // the link page (core/assigned.js createLinkPage): the token lives only in there, in memory
let asgLinkMsg = ''; // the link page's answer line
let asgMsg = ''; // a problem, shown as a warning
let asgNote = ''; // a plain note ("You are checked in.")
let asgBusy = false;
let asgDlg = null;
let asgPushToken = null; // the push subscription (core/assigned.js pushTokenFrom), when the device has one
let asgCanPush = false; // this browser has push (not iPhone Safari outside the home-screen app)
let asgSessionOk = false; // the last live profile answer said signed in (offline, or before one: false)
let asgGen = 0; // counts session changes: an answer to a call sent before a change is not shown

const asgFetch = (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(15000) });
const asgMeet = () => { const m = store.get(ASG_MEET, null); return m && ASG.meetIdOk(m.meetId) ? m.meetId : null; };
const asgDevices = () => store.get(ASG_DEVICE, null) || {};
const asgToken = (meetId) => { const all = asgDevices(); return ASG.tokenOk(all[meetId]) ? all[meetId] : ''; };
// Every meet this device holds something for: the current one, those with a device token, and those of kept rounds.
const asgAllMeets = () => [...new Set([asgMeet(), ...Object.keys(asgDevices()),
  ...Object.values(store.get(ASG_DRAFTS, null) || {}).map((r) => r && r.assigned && r.assigned.meetId), R.assigned && R.assigned.meetId].filter(ASG.meetIdOk))];
// The signed-in state: the server's account_mark when the profile has one, else a hash of the account's name and teams.
// 'out' when signed out.
const asgLastMark = () => (store.get(ASG_SESSION, null) || {}).mark || 'out';
const asgFallbackMark = (p) => L.hashText(JSON.stringify([p.displayName, (p.programs || []).map((x) => x.id)]));
const asgSessionMark = (profile) => ASG.sessionMarkOf(profile, asgFallbackMark);
const asgHide = ASG.createHideState({ store, key: ASG_HIDDEN });

// The outbox is made with the switch on or off: with it off it never sends (no flush, no listener), and only the
// sweep below deletes copies the device must no longer keep.
const asgOutbox = ASG.createOutbox({
  store, key: ASG_OUTBOX, meetsKey: ASG_MEETS, fetch: asgFetch, now: () => Date.now(),
  deviceToken: asgToken, online: () => navigator.onLine !== false, random: Math.random,
  setTimer: (fn, ms) => setTimeout(fn, ms), clearTimer: (id) => clearTimeout(id),
  newId: () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2)),
  changed: () => { renderAssigned(); if (asgDlg) drawAssignedSheet(); },
  // A ballot the device no longer keeps (lock + receipt, 2 days after the meet, or stopped for good): every copy of its
  // round goes too.
  dropped: () => asgSweep(),
  // 403 not_available for the row: the ballot is gone; the judge reads the server's text and uses paper.
  stopped: (item) => toast(item.errorText || ASG.TEXT.refused, { kind: 'error', key: 'assigned' }),
  // 403 not_available for a ballot is a gated answer for its meet: that meet's cached content is hidden.
  gated: (meetId) => asgHideMeets([meetId]),
  // One page sends at a time (two open pages share the outbox). A browser with no Web Locks sends from each page alone.
  lock: (fn) => (navigator.locks ? navigator.locks.request('tabula-assigned-outbox', fn) : fn()),
});

// Push registration (core/assigned.js createPushQueue): a durable queue of intents. It sends with the push token, the
// refreshed session and the device token of each meet as they are at send time.
const asgPushQ = ASG.createPushQueue({
  store, key: ASG_PUSH, fetch: asgFetch, pushToken: () => asgPushToken, deviceToken: asgToken,
  refresh: () => asgLiveCheck(),
  sessionMark: asgLastMark, changed: () => asgWorker(),
  lock: (fn) => (navigator.locks ? navigator.locks.request('tabula-assigned-push', fn) : fn()),
  setTimer: (fn, ms) => setTimeout(fn, ms), clearTimer: (id) => clearTimeout(id),
});
// What the service worker reads before it shows a push (sw.js): a waiting registration, the session, the device tokens.
function asgWorker() {
  // Switch off: if a page with the switch on ever registered push here, the record is emptied, so no old device token
  // stays in it. A device that never used the feature gets no record.
  if (!asgOn) return store.get(ASG_PUSH, null) == null ? Promise.resolve(false) : ASG.writeWorkerState({}, new URL('./', location.href).pathname);
  return ASG.writeWorkerState({ pending: asgPushQ.pending(), signedIn: Boolean(acctProfile), sessionOk: asgSessionOk, devices: asgDevices() },
    new URL('./', location.href).pathname); // the scope of sw.js (assets/sw-register.js): each app has its own record
}
// A light live check of the session (one profile GET; no paradigm or capability calls), before each push registration
// and at each start. A new signed-in state goes through js/account.js applyProfile, as any fresh answer does.
let asgChecking = null;
function asgLiveCheck() {
  if (asgChecking) return asgChecking;
  asgChecking = (async () => {
    const req = L.profileGet();
    let out;
    try { const res = await asgFetch(req.url, req.init); out = L.profileOutcome(res.status, res.status === 200 ? await res.json().catch(() => null) : null); }
    catch { out = { state: 'unknown' }; }
    asgSessionOk = out.state === 'in';
    if (out.state !== 'unknown' && ASG.sessionChanged(asgLastMark(), out.state === 'in' ? out.profile : null, asgFallbackMark) && typeof applyProfile === 'function') applyProfile(out.state === 'in' ? out.profile : null);
    else asgWorker();
  })().finally(() => { asgChecking = null; });
  return asgChecking;
}
const asgSwReg = () => (navigator.serviceWorker ? navigator.serviceWorker.getRegistration().catch(() => null) : Promise.resolve(null));
const asgCloseNotices = (meetIds) => asgSwReg().then((reg) => ASG.closeMeetNotifications(reg, meetIds)).catch(() => 0);

// ---------- local copies end ----------
// Deletes every copy of an assigned round the device must no longer keep (core/assigned.js isGone: lock + receipt, 2
// days after the meet, or stopped for good): kept rounds and their docs, and the open round (then the page reloads into
// a new round). For a meet that ended 2 days ago, its token, its statement answer and the meet itself go too.
// It also puts away the open round when it is hidden (a session change or a gated answer): it stays kept, unreadable.
function asgSweep() {
  asgOutbox.expire();
  const gone = (a) => Boolean(a && a.meetId && asgOutbox.isGone(a.meetId, a.panelId));
  const drafts = store.get(ASG_DRAFTS, null) || {};
  let changed = false;
  for (const [panelId, round] of Object.entries(drafts)) {
    if (!gone(round && round.assigned)) continue;
    delete drafts[panelId]; changed = true;
    if (round && round.id) docStore.clearRound(round.id);
  }
  if (changed) store.set(ASG_DRAFTS, drafts);
  let tokensGone = false;
  for (const meetId of asgOutbox.meetsOver()) {
    for (const key of [ASG_DEVICE, ASG_ACCEPTED]) { const all = store.get(key, null) || {}; if (meetId in all) { delete all[meetId]; store.set(key, all); tokensGone = tokensGone || key === ASG_DEVICE; } }
    if (asgMeet() === meetId) store.del(ASG_MEET);
  }
  if (tokensGone || !asgOn) asgWorker(); // the worker's record drops old device tokens too
  if (resetting || !R.assigned) return;
  const hidden = asgHide.isHidden(R.assigned.meetId, R.assigned.panelId);
  if (!gone(R.assigned) && !hidden) return;
  const kept = hidden && !gone(R.assigned) ? asgKeepRound() : false; // hidden: kept for later, never shown now
  resetting = true; stopAll();
  const oldId = R.id;
  R = freshRound(R);
  save();
  (kept ? Promise.resolve() : docStore.clearRound(oldId)).finally(() => location.reload());
}

// A backup holds no assigned round: the open round's key is left out when it is assigned, and so are the docs of the
// open assigned round and of every kept one. js/decide.js downloadBackup calls this. -> { storage, docs }
function asgBackupParts(storage, docs) {
  if (!asgReady) return { storage, docs };
  const out = { ...storage };
  const ids = new Set(Object.values(store.get(ASG_DRAFTS, null) || {}).map((r) => r && r.id).filter(Boolean));
  try { const r = JSON.parse(out[STORE] || 'null'); if (r && r.assigned) { delete out[STORE]; ids.add(r.id); } } catch {}
  return { storage: out, docs: (docs || []).filter((d) => !ids.has(d.roundId)) };
}

// A restore replaces every policyJudge.* key and every doc. Before it: the open assigned round is kept (tabula.* keys,
// which a restore never touches), the file's round loses any assigned mark (as when a .tab file opens: it is an
// ordinary round then), and the docs of every kept assigned round stay. js/decide.js calls this. -> { storage, docs }
function asgRestoreParts(storage, docs, oldDocs) {
  if (!asgReady) return { storage, docs };
  asgKeepRound();
  const out = { ...storage };
  try {
    const r = JSON.parse(out[STORE] || 'null');
    if (r && (r.assigned || r.meet_id || r.panel_id)) out[STORE] = JSON.stringify({ ...r, assigned: undefined, meet_id: undefined, panel_id: undefined });
  } catch {}
  const ids = new Set(Object.values(store.get(ASG_DRAFTS, null) || {}).map((r) => r && r.id).filter(Boolean));
  const have = new Set((docs || []).map((d) => d.id));
  return { storage: out, docs: [...(docs || []), ...(oldDocs || []).filter((d) => ids.has(d.roundId) && !have.has(d.id))] };
}

// ---------- hide and show ----------
// On a session change, every meet's cached rounds, drafts and names are hidden; on a gated answer for one meet, that
// meet's. Shown meet notifications close too. Only a later call that returns content shows it again (asgLoad).
function asgHideMeets(meetIds) {
  if (!meetIds.length) return;
  asgHide.hideMeets(meetIds);
  if (asgMeet() && meetIds.includes(asgMeet())) asgRounds = null;
  asgCloseNotices(meetIds);
  asgSweep();
}

// ---------- the link page ----------
// #/meet/<meet id>/link/<token>: the token leaves the address at once (to #/meet/<meet id>), before anything draws or
// calls out, and lives only in memory. Nothing is sent until the judge taps Continue. With the switch off the link
// is only dropped.
function asgTakeLink() {
  if (!ASG.hashHasLink(location.hash)) {
    if (asgLink && location.hash !== ASG.meetHash(asgLink.meetId)) asgDropLink();
    else if (!asgLink) asgOpenMeetHash();
    return;
  }
  const link = ASG.linkFromHash(location.hash);
  history.replaceState(null, '', location.pathname + location.search + (asgOn && link ? ASG.meetHash(link.meetId) : ''));
  if (!asgOn || !link) return;
  asgStartLink(link);
}
// #/meet/<meet id> with no link (a tapped notification): opens My rounds for that meet, when the device holds it. The
// address goes back to the page's own (Debate has no hash routes), so a reload does not open it again.
const ASG_MEET_HASH = /^#\/meet\/([A-Za-z0-9_-]{4,64})$/;
function asgClearMeetHash() { if (ASG_MEET_HASH.test(location.hash)) history.replaceState(null, '', location.pathname + location.search); }
function asgOpenMeetHash() {
  const m = ASG_MEET_HASH.exec(location.hash);
  if (!asgOn || !m || !asgAllMeets().includes(m[1])) return;
  asgClearMeetHash();
  if (asgMeet() !== m[1]) { store.set(ASG_MEET, { meetId: m[1] }); asgRounds = null; asgStatement = null; }
  openAssignedSheet();
}
function asgStartLink(link) {
  if (asgLink) asgLink.drop();
  asgLink = ASG.createLinkPage({ meetId: link.meetId, token: link.token, fetch: asgFetch });
  asgLinkMsg = '';
  openAssignedSheet();
}
function asgDropLink() { if (asgLink) asgLink.drop(); asgLink = null; asgLinkMsg = ''; if (asgDlg) drawAssignedSheet(); }
// iPhone Safari outside the home-screen app: push needs the home-screen app, so the page offers both ways.
const asgIphoneBrowser = () => /iPhone|iPad|iPod/.test(navigator.userAgent) && !navigator.standalone && !(window.matchMedia && matchMedia('(display-mode: standalone)').matches);

async function asgContinue() {
  if (!asgLink || asgBusy) return;
  asgBusy = true; asgLinkMsg = ''; drawAssignedSheet();
  const link = asgLink;
  const out = await link.exchange();
  asgBusy = false;
  if (!out) { drawAssignedSheet(); return; }
  if (out.token) {
    store.set(ASG_DEVICE, { ...asgDevices(), [link.meetId]: out.token });
    store.set(ASG_MEET, { meetId: link.meetId });
    asgLink = null;
    asgClearMeetHash(); // the link page is done
    asgWorker();
    asgOutbox.release(); // a new device token: held ballots go again
    asgPushQ.meets([link.meetId]);
    renderAssigned();
    toast('You are signed in to this meet on this device.');
    asgRounds = null; drawAssignedSheet(); asgLoad();
    return;
  }
  if (out.text) { asgLinkMsg = out.text + ' ' + ASG.TRY_AGAIN; asgLink = null; }
  else if (out.renewable) asgLinkMsg = 'This link does not work any more.';
  else { asgLinkMsg = (out.offline ? 'Could not reach the server.' : 'This link does not work any more.') + ' ' + ASG.TRY_AGAIN; asgLink = null; }
  drawAssignedSheet();
}
async function asgRenew() {
  if (!asgLink || !asgLink.canRenew() || asgBusy) return;
  asgBusy = true; drawAssignedSheet();
  const out = await asgLink.renew();
  asgBusy = false; asgLink = null;
  asgLinkMsg = out === 'offline' ? 'Could not reach the server. ' + ASG.TRY_AGAIN : 'Thank you. If a new link can be sent, it will come by email.';
  drawAssignedSheet();
}
async function asgCopyLink() {
  const text = asgLink && asgLink.copyText(location.href);
  if (!text) return;
  try { await navigator.clipboard.writeText(text); asgLinkMsg = 'Copied. Open the home-screen app and paste the link there.'; }
  catch { asgLinkMsg = 'This browser blocked copying. Open the link again in the home-screen app.'; }
  drawAssignedSheet();
}
// The paste-link field: it never submits by itself; the judge taps Use this link. It is cleared as soon as it is read.
function asgUsePasted() {
  const field = document.getElementById('asg-paste');
  if (!field) return;
  const link = ASG.pastedLink(field.value);
  field.value = '';
  if (!link) { asgLinkMsg = 'That is not a link to a meet. Paste the whole link.'; drawAssignedSheet(); return; }
  history.replaceState(null, '', location.pathname + location.search + ASG.meetHash(link.meetId));
  asgStartLink(link);
}

// ---------- My rounds ----------
async function asgLoad() {
  const meetId = asgMeet();
  if (!meetId || asgBusy) return;
  asgBusy = true; asgMsg = ''; asgNote = ''; if (asgDlg) drawAssignedSheet();
  const req = ASG.roundsRequest(meetId, asgToken(meetId)), sent = asgGen, sentMark = asgLastMark();
  let status = 0, body = null;
  try { const res = await asgFetch(req.url, req.init); status = res.status; body = await res.json().catch(() => null); } catch { status = 0; }
  asgBusy = false;
  // The session changed while the call was out (here, or in another open page): its answer is not shown.
  if (sent !== asgGen || sentMark !== asgLastMark()) { if (asgDlg) drawAssignedSheet(); return; }
  const accepted = (store.get(ASG_ACCEPTED, null) || {})[meetId] || '';
  const out = ASG.roundsOutcome(status, body, { accepted, fallback: { ...L.DEFAULT_PTS_RANGE, step: 0.1 } });
  asgStatement = out.state === 'accept' ? out.statement : null;
  if (out.state === 'rounds') {
    if (!out.rounds.length) asgHideMeets([meetId]); // an empty list is a gated answer (or nothing yet): keep the cache hidden
    else asgHide.show(meetId, out.rounds.map((r) => r.panelId)); // only what this call returned comes back
    asgRounds = out.rounds;
    asgOutbox.setMeetEnd(meetId, out.meetEnds);
    asgOutbox.prune(meetId, out.rounds.filter((r) => r.state === 'locked').map((r) => r.panelId));
    asgOutbox.expire();
  } else if (out.state === 'gated') { asgHideMeets([meetId]); asgRounds = null; asgMsg = out.text || ASG.TEXT.refused; } // a gated answer
  else if (out.state === 'error') asgMsg = out.reason === 'schema' ? ASG.TEXT.schema : out.reason === 'signin' ? ASG.TEXT.signin : 'Could not load your rounds. Check your connection and try again.';
  if (asgDlg) drawAssignedSheet();
}

// GET /api/v1/meets with every device token: registers any meet not yet registered with this session and push token,
// and hides a meet that the device holds but the answer leaves out (a gated answer).
async function asgMeets({ hideMissing = true } = {}) {
  const req = ASG.meetsRequest(Object.values(asgDevices()));
  let status = 0, body = null;
  try { const res = await asgFetch(req.url, req.init); status = res.status; body = await res.json().catch(() => null); } catch { status = 0; }
  const ids = ASG.meetIdsFrom(status, body);
  if (!ids) return null;
  asgPushQ.meets(asgPushQ.unregistered(ids));
  if (hideMissing) asgHideMeets(asgAllMeets().filter((m) => !ids.includes(m)));
  return ids;
}

// The judge accepts the server's statement for this meet: the app posts back its version, then loads the rounds.
async function asgAccept() {
  const meetId = asgMeet(), st = asgStatement;
  if (!meetId || !st || asgBusy) return;
  asgBusy = true; asgMsg = ''; drawAssignedSheet();
  const req = ASG.acceptRequest(meetId, st.version, asgToken(meetId));
  let status = 0, body = null;
  try { const res = await asgFetch(req.url, req.init); status = res.status; body = await res.json().catch(() => null); } catch { status = 0; }
  asgBusy = false;
  const out = ASG.acceptOutcome(status, body);
  if (out === 'ok') { store.set(ASG_ACCEPTED, { ...(store.get(ASG_ACCEPTED, null) || {}), [meetId]: st.version }); asgStatement = null; asgPushQ.meets([meetId]); asgLoad(); }
  else if (out === 'changed') { asgStatement = null; asgLoad(); } // the statement changed: load the new one
  else { if (out.gated) asgHideMeets([meetId]); asgMsg = out.text || (out.gated ? ASG.TEXT.refused : out === 'offline' ? 'Could not reach the server. Check your connection and try again.' : out === 'signin' ? ASG.TEXT.signin : ASG.TEXT.notAccepted); drawAssignedSheet(); }
}

// Self check-in for the meet. A refusal shows the server's own text.
async function asgCheckIn() {
  const meetId = asgMeet();
  if (!meetId || asgBusy) return;
  asgBusy = true; asgMsg = ''; drawAssignedSheet();
  const req = ASG.checkInRequest(meetId, asgToken(meetId));
  let status = 0, body = null;
  try { const res = await asgFetch(req.url, req.init); status = res.status; body = await res.json().catch(() => null); } catch { status = 0; }
  asgBusy = false;
  const out = ASG.checkInOutcome(status, body);
  if (out && out.text) asgHideMeets([meetId]); // 403 not_available is a gated answer for this meet
  asgNote = out === 'ok' ? 'You are checked in.' : '';
  asgMsg = out === 'ok' ? '' : out.text || (out === 'offline' ? 'Could not reach the server. Check your connection and try again.' : out === 'signin' ? ASG.TEXT.signin : 'Could not check in. Try again.');
  drawAssignedSheet();
}

// ---------- the session ----------
// js/account.js applyProfile calls this whenever it has a fresh answer about the signed-in account. A change of the
// signed-in state (sign-in, sign-out, another account) hides every meet's cached content, closes shown meet
// notifications, frees held ballots, and re-registers push: the meet-free call first, then each meet (after a sign-in,
// also every meet GET /meets lists with the new session). A paradigm save is not a session change.
// With the switch off, the hide still happens (on purpose): on a shared device another account's assigned round must
// not stay readable because the switch was turned off later. Nothing is sent.
function asgAccountChanged(profile) {
  if (!asgReady) return;
  const mark = asgSessionMark(profile);
  const was = (store.get(ASG_SESSION, null) || {}).mark;
  if (was !== mark) store.set(ASG_SESSION, { mark });
  asgWorker();
  if (!ASG.sessionChanged(was, profile, asgFallbackMark)) return; // first sight on this device, no change, or the first account_mark of the same account
  asgGen++;
  asgHideMeets(asgAllMeets());
  asgCloseNotices(null);
  if (!asgOn) return;
  asgOutbox.release(); // held ballots go again with the new session
  asgPushQ.changedSession(Object.keys(asgDevices()));
  if (profile) asgMeets({ hideMissing: false });
}

// ---------- the sheet ----------
function asgRowHtml(r, now) {
  const item = asgOutbox.find(asgMeet(), r.panelId);
  const st = ASG.roundStatus(r, item, now);
  const src = r.source || {}, sides = src.sides || {};
  const code = (s) => escapeHtml(String((sides[s] && sides[s].code) || '?'));
  const time = r.start == null ? '' : new Date(r.start).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const fmt = L.assignedFormat(r);
  const open = R.assigned && R.assigned.panelId === r.panelId;
  const btn = !fmt ? '<span class="muted">This copy of Tabula does not have this format.</span>'
    : `<button class="b${st === 'now' || st === 'due' ? ' primary' : ''}" type="button" data-asg-open="${escapeHtml(r.panelId)}"${open ? ' disabled' : ''}>${open ? 'Open now' : 'Open'}</button>`;
  return `<li class="asg-row" data-asg-row="${escapeHtml(r.panelId)}"><div class="asg-main"><strong>${escapeHtml(r.label || 'Round')}</strong>
    <span class="asg-pill" data-asg-status="${st}">${ASG.STATUS_LABEL[st]}</span>
    <span class="muted asg-meta">${[time, src.room ? 'Room ' + escapeHtml(String(src.room)) : '', escapeHtml(r.event.name || '')].filter(Boolean).join(' · ')}</span>
    <span class="asg-codes">${code('aff')} vs ${code('neg')}</span></div>${btn}</li>`;
}

// The paste-link field (autocomplete off; it never reads the clipboard; it submits only on the button).
const asgPasteHtml = () => `<div class="asg-paste mt-3"><label for="asg-paste">Paste a link to a meet</label><div class="row">
  <input id="asg-paste" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" inputmode="url">
  <button class="b" type="button" data-asg="paste">Use this link</button></div></div>`;

function asgLinkHtml(head) {
  const msg = asgLinkMsg ? `<p class="warn" role="alert" data-asg-link-msg>${escapeHtml(asgLinkMsg)}</p>` : '';
  if (!asgLink) return head + msg + `<div class="ask-btns"><button class="b" type="button" data-asg="close">Close</button></div>`;
  if (asgLink.canRenew()) return head + msg + `<div class="ask-btns"><button class="b" type="button" data-asg="close">Close</button><button class="b primary" type="button" data-asg="renew"${asgBusy ? ' disabled' : ''}>Ask for a new link</button></div>`;
  const choose = asgIphoneBrowser()
    ? `<button class="b" type="button" data-asg="continue"${asgBusy ? ' disabled' : ''}>Use here (no alerts)</button><button class="b primary" type="button" data-asg="copy">Copy the link, then paste it in the home-screen app</button>`
    : `<button class="b" type="button" data-asg="close">Not now</button><button class="b primary" type="button" data-asg="continue"${asgBusy ? ' disabled' : ''}>Continue</button>`;
  return head + msg + '<p>This link opens your assigned rounds for this meet on this device.</p>' + `<div class="ask-btns">${choose}</div>`;
}

function asgSheetHtml() {
  const head = '<h2 id="asg-title">My rounds</h2><button class="iconbtn ask-x" type="button" data-asg="close" aria-label="Close">×</button>';
  if (asgLink || asgLinkMsg) return asgLinkHtml(head);
  if (!asgMeet()) return head + '<p class="muted">Open the link the organiser sent you, or paste it here.</p>' + asgPasteHtml()
    + '<div class="ask-btns"><button class="b" type="button" data-asg="close">Close</button></div>';
  const msg = (asgMsg ? `<p class="warn" role="alert" data-asg-msg>${escapeHtml(asgMsg)}</p>` : '') + (asgNote ? `<p class="muted" role="status" data-asg-note>${escapeHtml(asgNote)}</p>` : '');
  // The statement comes from the server as plain text; it is shown as text, never as HTML.
  if (asgStatement) return head + msg + `<div class="asg-statement" data-asg-statement>${escapeHtml(asgStatement.text).replace(/\n/g, '<br>')}</div>`
    + `<div class="ask-btns"><button class="b" type="button" data-asg="close">Not now</button><button class="b primary" type="button" data-asg="accept"${asgBusy ? ' disabled' : ''}>Accept</button></div>`;
  const list = asgRounds == null ? `<p class="muted" role="status">${asgBusy ? 'Loading your rounds…' : ''}</p>`
    : asgRounds.length ? `<ul class="asg-list">${asgRounds.map((r) => asgRowHtml(r, Date.now())).join('')}</ul>` : '<p class="muted">The organiser has not assigned you a round yet.</p>';
  return head + msg + list + asgPasteHtml() + `<div class="ask-btns"><button class="b" type="button" data-asg="checkin"${asgBusy ? ' disabled' : ''}>Check in</button><button class="b" type="button" data-asg="reload"${asgBusy ? ' disabled' : ''}>Check again</button>`
    + (asgAlertsOffer() ? '<button class="b" type="button" data-asg="alerts">Turn on alerts</button>' : '') + '<button class="b" type="button" data-asg="close">Close</button></div>';
}
function drawAssignedSheet() {
  const card = document.getElementById('asg-card');
  if (!card) return;
  const keep = document.getElementById('asg-paste');
  const typed = keep ? keep.value : '';
  card.innerHTML = asgSheetHtml();
  const field = document.getElementById('asg-paste');
  if (field && typed) field.value = typed; // a redraw keeps what the judge pasted until they use it
}

function openAssignedSheet() {
  if (!asgOn) return;
  let wrap = document.getElementById('asg-sheet');
  if (!wrap) {
    wrap = document.createElement('div');
    wrap.id = 'asg-sheet'; wrap.className = 'overlay ask'; wrap.hidden = true;
    wrap.innerHTML = '<div class="overlay-card ask-card asg-card" id="asg-card" role="dialog" aria-modal="true" aria-labelledby="asg-title"></div>';
    document.body.append(wrap);
    // Any close (the buttons, Esc, the dim layer) drops a link token and leaves the meet address.
    asgDlg = modalDialog(wrap, document.getElementById('asg-card'), { name: 'assigned', rank: 85, onClose: () => { asgDropLink(); asgLinkMsg = ''; asgClearMeetHash(); } });
  }
  drawAssignedSheet();
  if (!wrap.hidden) return;
  asgDlg.open(document.querySelector('#asg-card [data-asg="close"]'));
  if (!asgLink) asgLoad();
}

// Keeps the open assigned round on the device (all of it: flow, ballot, notes; its docs stay too), so opening another
// round or starting a new one never loses it. Returns true when it kept one. js/core.js startNewRound calls this too.
function asgKeepRound() {
  if (!asgReady || !R.assigned) return false;
  const drafts = store.get(ASG_DRAFTS, null) || {};
  drafts[R.assigned.panelId] = { ...R, run: null, prepRun: null };
  return store.set(ASG_DRAFTS, drafts) !== false;
}

// Opens an assigned round into the normal judging screen: the kept round when there is one, else a new one. The round
// is in the list the server just returned, so it is not hidden.
async function asgOpenRound(panelId) {
  const r = (asgRounds || []).find((x) => x.panelId === panelId);
  const fmt = r && L.assignedFormat(r);
  if (!r || !fmt || asgHide.isHidden(asgMeet(), r.panelId)) return; // another open page may have hidden it since the list came
  if (!R.assigned && L.roundHasContent(R)) {
    const res = await ask({ title: 'Open this round?', body: 'This clears the round on screen. Saved ballots stay in History.',
      buttons: [{ label: 'Not now', value: false, kind: 'plain' }, { label: 'Open the round', value: true, kind: 'primary' }], cancelValue: false });
    if (!res || !res.value) return;
  }
  const kept = asgKeepRound();
  resetting = true; stopAll();
  CQ.clear(); clipStore.clear().catch(() => {});
  const oldId = R.id;
  const drafts = store.get(ASG_DRAFTS, null) || {};
  const back = drafts[r.panelId];
  R = back && back.assigned ? Object.assign(freshRound(back, fmt), back, { programId: null, aiConsent: null, run: null, prepRun: null })
    : Object.assign(freshRound(R, fmt), L.assignedRoundFields(r, asgMeet()), { programId: null, aiConsent: null, started: true });
  delete drafts[r.panelId];
  store.set(ASG_DRAFTS, drafts);
  save();
  // A kept round keeps its docs (they come back with it); any other round's docs go, as for "New round".
  (kept ? Promise.resolve() : docStore.clearRound(oldId)).finally(() => location.reload());
}

// ---------- Submit to organiser ----------
function asgSubmit() {
  if (!asgOn || !R.assigned) return;
  const out = L.assignedPayload(R, FMT());
  if (out.err) { toast(out.err, { kind: 'error', key: 'assigned' }); return; }
  asgOutbox.submit(R.assigned.meetId, L.assignedOutboxRound(R.assigned), out.payload);
  renderAssigned();
}

// The header pill and, on an assigned round, the Submit button and its status line. The rules of an assigned round
// (the codes reminder, no Save to History) hold even if the switch is turned off later.
function renderAssigned() {
  const rfd = document.getElementById('b-rfd'), field = rfd && rfd.closest('.b-field');
  let note = document.getElementById('asg-codes-note');
  if (R.assigned && field && !note) { note = document.createElement('p'); note.id = 'asg-codes-note'; note.className = 'warn'; note.textContent = ASG_CODES; field.before(note); }
  if (!R.assigned && note) note.remove();
  const save = document.getElementById('b-save');
  if (save) save.hidden = Boolean(R.assigned); // an assigned round never goes into the local History
  if (!asgOn) return;
  const pill = document.getElementById('asg-pill');
  if (!pill) {
    const b = document.createElement('button');
    b.className = 'clock-chip asg-pill-btn'; b.id = 'asg-pill'; b.type = 'button'; b.textContent = 'My rounds';
    const at = document.getElementById('signin-link');
    if (at) at.before(b);
  }
  const bar = document.getElementById('b-save');
  let btn = document.getElementById('asg-submit'), line = document.getElementById('asg-line');
  if (!R.assigned || !bar) { if (btn) btn.remove(); if (line) line.remove(); return; }
  if (!btn) {
    btn = document.createElement('button'); btn.className = 'b primary'; btn.id = 'asg-submit'; btn.type = 'button'; btn.textContent = 'Submit to organiser';
    line = document.createElement('span'); line.className = 'bar-status'; line.id = 'asg-line'; line.setAttribute('role', 'status');
    bar.before(btn); btn.after(line);
  }
  const item = asgOutbox.find(R.assigned.meetId, R.assigned.panelId);
  line.textContent = ASG.itemLine(item);
  btn.textContent = item && item.receipt ? 'Send the fix' : 'Submit to organiser';
}

// Each page start: the push token as the device has it now (a change retires the old one first), then every meet.
async function asgPushStart() {
  const reg = await asgSwReg();
  asgCanPush = Boolean(reg && reg.pushManager);
  // The device's subscription, or a new one when the person already allowed alerts. The app never asks by itself.
  asgPushToken = await ASG.subscribePush({ reg, fetch: asgFetch, permission: asgPermission, ask: null });
  asgPushQ.checkToken(asgAllMeets());
  asgPushQ.meets(asgAllMeets());
  await asgLiveCheck(); // sessionOk only from a live answer
}
// "Turn on alerts" on My rounds: only on the person's tap is permission asked. Then every meet is registered.
const asgPermission = () => (typeof Notification === 'undefined' ? 'denied' : Notification.permission);
const asgAlertsOffer = () => asgCanPush && !asgPushToken && asgPermission() !== 'denied' && Boolean(asgMeet());
async function asgTurnOnAlerts() {
  if (!asgAlertsOffer() || asgBusy) return;
  // The ask starts at once, inside the tap (some browsers refuse an ask that comes after other waits).
  const asked = asgPermission() === 'default' ? Notification.requestPermission() : null;
  const t = await ASG.subscribePush({ reg: await asgSwReg(), fetch: asgFetch, permission: asgPermission, ask: asked ? () => asked : null });
  if (t) { asgPushToken = t; asgPushQ.checkToken(asgAllMeets()); if (acctProfile) asgPushQ.changedSession(asgAllMeets()); else asgPushQ.meets(asgAllMeets()); asgNote = 'Alerts are on for this device.'; asgMsg = ''; }
  else asgMsg = asgPermission() === 'denied' ? 'Alerts are blocked for this site in the browser settings.' : 'Could not turn on alerts. Try again later.';
  if (asgDlg) drawAssignedSheet();
}

asgReady = true; // every const above is set: the hooks may run now
if (asgOn) {
  document.addEventListener('click', (e) => {
    const t = e.target && e.target.closest ? e.target : null;
    if (!t) return;
    if (t.closest('#asg-pill')) return openAssignedSheet();
    if (t.closest('#asg-submit')) return asgSubmit();
    if (!t.closest('#asg-card')) return;
    const open = t.closest('[data-asg-open]'), act = t.closest('[data-asg]');
    const a = act && act.dataset.asg;
    if (open) asgOpenRound(open.dataset.asgOpen);
    else if (a === 'reload') { asgLoad(); asgMeets(); }
    else if (a === 'accept') asgAccept();
    else if (a === 'checkin') asgCheckIn();
    else if (a === 'continue') asgContinue();
    else if (a === 'renew') asgRenew();
    else if (a === 'copy') asgCopyLink();
    else if (a === 'paste') asgUsePasted();
    else if (a === 'alerts') asgTurnOnAlerts();
    else if (a === 'close' && asgDlg) { asgDlg.close(); asgDropLink(); asgLinkMsg = ''; }
  });
  window.addEventListener('online', () => { asgOutbox.online(); asgPushQ.flush(); });
  asgOutbox.flush();
  asgPushStart(); // each page start: every meet is registered again, after any push token change
}
window.addEventListener('pagehide', () => { if (asgLink) asgDropLink(); });
// Back from the back-forward cache: storage events did not reach the frozen page, so it checks again.
window.addEventListener('pageshow', (e) => {
  if (!e.persisted) return;
  asgGen++; asgRounds = null;
  asgSweep();
  if (asgOn) asgLiveCheck();
  if (asgDlg) drawAssignedSheet();
}); // the token never outlives the page (nor a back-forward restore)
// Another open page saw a session change or a gated answer: this page puts the hidden round away too and forgets its list.
window.addEventListener('storage', (e) => {
  if (e.key !== ASG_HIDDEN && e.key !== ASG_SESSION) return;
  if (e.key === ASG_SESSION) asgGen++; // a session change in another page: answers to calls out now are not shown
  asgRounds = null;
  asgSweep();
  if (asgDlg) drawAssignedSheet();
});
asgSweep(); // with the switch on or off: copies the device must no longer keep go at every page start
asgTakeLink();
window.addEventListener('hashchange', asgTakeLink); // a link opened while the page is open leaves the address too; leaving the link page drops the token
renderAssigned();
