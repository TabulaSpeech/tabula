// Assigned rounds: "My rounds" from the organiser of a meet, and "Submit to organiser" on the ballot. The client (the
// link page, the round list, the session, push, hide and show) is core/assigned-client.js, the same in both apps; the
// rules are core/assigned.js; the Debate fields are logic/assigned.js. This file keeps only what is Debate's own: the
// adapter, the sheet, opening a round into the judging screen, the kept rounds, and backups and restores.
// The switch is the assignedRounds flag (logic/flags.js). On, My rounds shows once the server answers for it, or for a link. While it is off, this file adds no My rounds,
// link page or Submit, and calls no meet server; it only takes a one-time link out of the address, deletes old local
// copies, hides on a session change (so no other account's round stays readable on a shared device), and turns push
// off once where it was used. An assigned round already on the device keeps its rules (the codes reminder, no Save to
// History, the team codes locked).
// On an assigned round the page has no AI and no transcription (js/caps.js), no "Send to both sides" (js/judging.js)
// and no coach feedback (js/practice-feedback.js). In Debate the record control is the Transcribe control, so it is
// hidden on every assigned round, whether or not the round allows recording (R.assigned.recordingAllowed keeps the
// round's answer for later).
// One part of the page code (see app.js for the load order). The parts are classic scripts that share one global
// scope, so a part can use what any part declares; code that runs at load only uses parts that load before it.
'use strict';

// asgReady turns true below, once every const is set. The hooks other parts call (applyProfile, startNewRound, backups)
// do nothing before that, so a missing core module never breaks sign-in or backups. var: no temporal dead zone.
var asgReady = false; // eslint-disable-line no-var
const ASG = window.TabulaCore.assigned;
const asgOn = flagOn('assignedRounds');
// All tabula.* keys: a backup file (logic/files.js) holds only policyJudge.* keys, and a restore never touches these.
// So the device token never leaves the device, and a restore can never bring back an older outbox or draft.
const ASG_KEYS = Object.freeze({
  meet: 'tabula.assignedMeet.v1', // { meetId }: the meet whose rounds "My rounds" lists
  outbox: 'tabula.assignedOutbox.v1', // core/assigned.js createOutbox
  device: 'tabula.assignedDevice.v1', // { [meetId]: { token, row } } (older: the token alone) of a meet reached by a link
  accepted: 'tabula.assignedAccepted.v1', // { [meetId]: the statement version this judge accepted }
  meets: 'tabula.assignedMeets.v1', // core/assigned.js: each meet's end and the rounds already gone
  push: 'tabula.assignedPush.v1', // core/assigned.js createPushQueue: the registration queue (intents only)
  hidden: 'tabula.assignedHidden.v1', // core/assigned.js createHideState
  session: 'tabula.assignedSession.v1', // { mark }: the signed-in state this device last saw (a hash of account_mark)
  open: 'tabula.assignedOpen.v1', // { open, at }: does the server have assigned rounds, and when this device asked
  listed: 'tabula.assignedListed.v1', // the meets GET /meets lists for the signed-in account
});
const ASG_LOST = 'tabula.assignedLost.v1'; // [{ id, meetId }]: hidden assigned rounds that could not be kept (docs out of backups, gone with the meet)
const ASG_FREE = 'tabula.assignedFree'; // in sessionStorage: this window only
const ASG_DRAFTS = 'tabula.assignedDrafts.v1'; // { [meet|panel|owner]: the whole round }: an assigned round while another is open
// A kept round's key: its meet, its panel and its owner (the account it was opened under), so another account's copy of
// the same panel is never the one that opens.
const ASG_PUT = 'tabula.assignedPut.v1'; // in this window only: the sweep put the open round away, and the judge has not read it yet
const asgDraftKey = (a) => [a.meetId, a.panelId, a.owner || ''].join('|');
const ASG_STAYS = 'An assigned round stays on this device. It is not saved to a file.'; // js/core.js saveRoundFile
const ASG_CODES = 'Use entry codes, not names.'; // the fixed reminder above the RFD and the comments
let asgDlg = null;

// The shared client with Debate's adapter.
const ASG_CLIENT = window.TabulaCore['assigned-client'];
const asgClient = ASG_CLIENT.createAssignedClient({
  store, keys: ASG_KEYS, on: asgOn, kind: 'debate', lockPrefix: 'tabula-assigned', now: () => Date.now(),
  workerScope: new URL('./', location.href).pathname, // the scope of sw.js (assets/sw-register.js)
  pointsFallback: { ...L.DEFAULT_PTS_RANGE, step: 0.1 },
  keep: (key, v) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* kept in memory; the page says nothing about it */ } },
  // The shared profile read (core), with Debate's own parser on the answer (logic/account.js parseProfile).
  readProfile: async (fetch) => {
    const out = await ASG_CLIENT.readProfile(fetch);
    if (out.state !== 'in') return out;
    const profile = L.parseProfile(out.profile);
    return profile ? { state: 'in', profile } : { state: 'unknown' };
  },
  // A new signed-in state goes through js/account.js applyProfile, as any fresh answer does (it calls asgAccountChanged).
  applyProfile: (profile) => (typeof applyProfile === 'function' ? applyProfile(profile) : asgClient.sessionSeen(profile)),
  keptMeets: () => [...Object.values(store.get(ASG_DRAFTS, null) || {}).map((r) => r && r.assigned && r.assigned.meetId), R.assigned && R.assigned.meetId],
  hidden: (ids, free) => asgSweep(free), // a hidden open round is put away (kept, unreadable)
  dropped: () => asgSweep(),
  copies: (meetId, panelId) => asgCopies(meetId, panelId),
  resumed: () => asgSweep(),
  listShown: () => { const s = document.getElementById('asg-sheet'); return Boolean(s && !s.hidden); },
  toast: (text, o) => toast(text, { key: 'assigned', ...o }),
  dismissToast: (key) => dismissToast(key),
  // A ballot waits for a new statement that is not on screen: a line with a button to it.
  statementDue: (meetId) => toast(ASG.TEXT.statementDue, { key: 'assigned-statement', stay: true, action: { label: ASG.TEXT.myRounds, run: () => asgOpenMeet(meetId) } }),
  linked: () => { asgClearMeetHash(); renderAssigned(); }, // the link page is done
  reown: (from, to, meetId) => asgReown(from, to, meetId),
});
// Every copy of a round on the device, each with its newest words (this page's first), and whether they differ from a ballot.
function asgCopies(meetId, panelId) {
  const all = new Map();
  for (const r of [R, asgOther, store.get(STORE, null), ...Object.values(store.get(ASG_DRAFTS, null) || {})]) {
    if (!r || !r.id || !r.assigned || r.assigned.meetId !== meetId || r.assigned.panelId !== panelId) continue;
    if (!all.has(r.id) || asgAt(r) > asgAt(all.get(r.id))) all.set(r.id, r);
  }
  return [...all.values()].map((r) => ({ id: r.id, owner: r.assigned.owner, at: asgAt(r), differs: (item) => { const out = L.assignedPayload(r, L.formatOf(r)); return Boolean(out.err) || !ASG.sameBallot(out.payload, item.payload); } }));
}
// Kept rounds (and the open one) owned by from are owned by to now: a link for a meet the account reached first moves
// the account's copies of that meet to the device (that meet only). -> how many moved.
// Two rounds for one place among the kept ones (made under a link and under its account): the newest words have the place, and
// the other one is set aside. It stays until its last day, as every kept round.
function asgAside(drafts, there, round) {
  if (!there || there.id === round.id) return;
  const key = asgDraftKey(there.assigned) + '|' + there.id;
  if (!drafts[key] || asgAt(there) >= asgAt(drafts[key])) drafts[key] = there;
}
function asgReown(from, to, meetId) {
  const drafts = store.get(ASG_DRAFTS, null) || {};
  const ofIt = (a) => Boolean(a && a.owner === from && a.meetId === meetId);
  let n = 0;
  for (const [key, round] of Object.entries(drafts)) {
    if (!round || !ofIt(round.assigned)) continue;
    const next = { ...round, assigned: { ...round.assigned, owner: to } }, there = drafts[asgDraftKey(next.assigned)];
    if (there && asgAt(there) > asgAt(round)) continue; // the link has newer words: both stay
    asgAside(drafts, there, round);
    delete drafts[key]; drafts[asgDraftKey(next.assigned)] = next; n++;
  }
  if (n) store.set(ASG_DRAFTS, drafts);
  if (ofIt(R.assigned)) { R.assigned = { ...R.assigned, owner: to }; save(); n++; }
  return n;
}
asgClient.onChange(() => {
  asgTakePlace(); renderAssigned(); if (asgDlg) drawAssignedSheet();
  // The sheet was closed while a call was out: the page behind it comes back when that call ends.
  if (asgAway) queueMicrotask(asgBack);
});
// The names the other parts and the tests use.
const asgHide = asgClient.hide;
const asgOutbox = asgClient.outbox;
const asgMeet = () => asgClient.meet();
const asgLoad = () => asgClient.load();
const asgLiveCheck = () => asgClient.liveCheck();
const asgHideMeets = (meetIds) => asgClient.hideMeets(meetIds);
for (const [name, get] of [['asgLink', () => asgClient.link()], ['asgBusy', () => asgClient.busy()], ['asgRounds', () => asgClient.rounds()], ['asgSessionOk', () => asgClient.sessionOk()]]) {
  Object.defineProperty(window, name, { get, configurable: true });
}

// ---------- local copies end ----------
// Deletes every copy of an assigned round the device must no longer keep (core/assigned.js isGone: lock + receipt, 2
// days after the meet, or stopped for good): kept rounds and their docs, and the open round (then the page reloads into
// a new round). For a meet that ended 2 days ago, its token, its statement answer and the meet itself go too.
// It also puts away the open round when it is hidden (a session change or a gated answer): it stays kept, unreadable.
// While a new link waits for Continue, or its call is out, the page does not load again: the link lives only in memory and
// would be lost. The round only leaves the screen (asg-away), and the sweep runs again after the link (its list, or the
// closed sheet).
// A round that is gone for good is deleted at once, and only the new load waits (asgOwed): a link for the same meet starts
// its keep time again, and nothing would say later that the round was gone.
let asgAway = false, asgOwed = false;
const asgGoneIds = new Map(); // the rounds this page saw go for good: id -> when
function asgSetAway(on) {
  if (on && !asgAway) document.querySelectorAll('dialog[open]').forEach((d) => d.close()); // it may show the hidden round, and it would hold the link page
  asgAway = on; document.body.classList.toggle('asg-away', on);
}
// The page behind the sheet comes back once the sheet is closed and no call is out.
function asgBack() {
  const s = document.getElementById('asg-sheet');
  if (!asgAway || asgClient.link() || asgClient.busy() || (s && !s.hidden)) return;
  if (asgOwed) { asgOwed = false; location.reload(); } else if (!resetting) asgSweep();
}
// Must every copy of this round go? The meet record says so, or, with no record, the round's own last day (core: withLastDay).
function asgRoundGone(r) {
  const a = r && r.assigned;
  return Boolean(a && a.meetId && (asgOutbox.isGone(a.meetId, a.panelId, r.id) || asgOutbox.pastLastDay(asgDated(r), a.meetId)));
}
// The round with its last day. Its own dates: opened (or opened again), words changed; a round of an older version has
// only its clock's. The round can have a copy in each place, and a page that slept holds old dates: the newest dates of
// all copies count, and the last day set since the round was last opened.
function asgDated(r) {
  const all = [r, R, store.get(STORE, null), ...Object.values(store.get(ASG_DRAFTS, null) || {})].filter((x) => x && x.id === r.id && x.assigned);
  const newest = (k) => Math.max(0, ...all.map((x) => x[k]).filter(Number.isFinite));
  const openedAt = newest('openedAt'), wordsAt = newest('wordsAt');
  const days = all.filter((x) => (x.openedAt || 0) === openedAt).map((x) => x.lastDay).filter(Number.isFinite);
  const lastDay = days.length ? Math.min(...days) : undefined;
  const x = (r.openedAt || 0) === openedAt && r.lastDay === lastDay ? r : { ...r, ...(openedAt ? { openedAt } : {}), lastDay };
  return asgOutbox.withLastDay(x, r.assigned.meetId, openedAt || wordsAt ? [openedAt, wordsAt] : [newest('savedAt')]);
}
function asgSweep(free = false) { // free: the answer that hid the round said "free to go"
  asgOutbox.expire();
  const gone = asgRoundGone;
  // Noted before the meet records go: an old copy in STORE (this page's or another's) is never kept again (asgKeepOther).
  // The docs of another page's go here: nothing else names that round.
  const there = store.get(STORE, null);
  if (R.assigned && gone(R)) asgGoneIds.set(R.id, Date.now());
  if (there && there.id !== R.id && gone(there)) { if (!asgGoneIds.has(there.id)) asgClearDocs(there.id, there.assigned.meetId); asgGoneIds.set(there.id, Date.now()); }
  const drafts = store.get(ASG_DRAFTS, null) || {};
  let changed = false;
  for (const [key, round] of Object.entries(drafts)) {
    if (!gone(round)) {
      if (round && round.assigned) { const dated = asgDated(round); if (dated !== round) { drafts[key] = dated; changed = true; } }
      continue;
    }
    delete drafts[key]; changed = true;
    if (round.id) asgGoneIds.set(round.id, Date.now()); // a page that slept may still write its copy
    if (round && round.id) asgClearDocs(round.id, round.assigned.meetId);
  }
  if (changed) store.set(ASG_DRAFTS, drafts);
  // A hidden round that could not be kept: its docs go with its meet (2 days after it ends), and so does the note. A
  // note whose meet record is gone (a delete that failed before, or a meet never recorded here) is tried at each sweep.
  const lostNow = store.get(ASG_LOST, null);
  if (Array.isArray(lostNow) && lostNow.length) {
    const over = new Set(asgOutbox.meetsOver());
    const ended = lostNow.filter((x) => x && x.id && (over.has(x.meetId) || !asgOutbox.knows(x.meetId)));
    // Each note goes only once its docs are gone (a failed delete keeps the note, so they stay out of backups).
    if (ended.length) Promise.all(ended.map((x) => docStore.clearRound(x.id).then((ok) => (ok ? x.id : null), () => null))).then((ids) => {
      const done = new Set(ids.filter(Boolean));
      const cur = store.get(ASG_LOST, null);
      if (done.size && Array.isArray(cur)) store.set(ASG_LOST, cur.filter((x) => !(x && done.has(x.id))));
    });
  }
  // The open round's state is read before the ended meets' keys and records go (core: dropEndedMeets prunes the meet
  // record last, and with it what says the round is gone; the device token, which decides the owner, goes too).
  const openGone = Boolean(R.assigned) && gone(R);
  const dated = R.assigned && !openGone && !resetting ? asgDated(R) : R;
  if (dated.lastDay !== R.lastDay || dated.openedAt !== R.openedAt) {
    R.lastDay = dated.lastDay; R.openedAt = dated.openedAt;
    const now = store.get(STORE, null);
    if (now && now.id === R.id) save(); // never over a round another page has open: this page's next save writes it
  }
  const hidden = Boolean(R.assigned) && !openGone && !asgClient.visible(R.assigned.meetId, R.assigned.panelId, R.assigned.owner); // hidden, or another account's
  const wait = !resetting && (openGone || hidden) && Boolean(asgClient.link() || (asgAway && asgClient.busy()));
  if (wait) asgSetAway(true);
  if (wait && hidden) return;
  const tokensGone = ASG_CLIENT.dropEndedMeets(store, ASG_KEYS, asgOutbox);
  if (tokensGone || !asgOn) asgClient.worker(); // the worker's record drops old device tokens too
  if (resetting || !R.assigned) return;
  if (!openGone && !hidden) { if (asgAway) asgSetAway(false); return; }
  stopAll(); // the clocks stop first, so a kept round keeps its time
  const kept = hidden ? asgKeepRound() : false; // hidden: kept for later, never shown now
  resetting = true;
  const oldId = R.id, oldMeet = R.assigned.meetId;
  R = freshRound(R);
  // Another page has an ordinary round open: nothing is written over it, and this page loads that round.
  asgLeaving = asgTheirs();
  save();
  asgSwept = true; if (kept && free !== true) tabStore.set(ASG_PUT, 1); else tabStore.del(ASG_PUT); // said after the page loaded again (below), but not over "free to go"
  // A hidden round always leaves the screen. Its docs stay when it was hidden; only a round that is gone for good loses
  // them. A hidden round that could not be kept (storage full) is noted, so its docs never go into a backup.
  // If even that note cannot be written, its docs go at once (they must never go into a backup).
  let noted = true;
  if (hidden && !kept) { const lost = store.get(ASG_LOST, null); noted = store.set(ASG_LOST, [...(Array.isArray(lost) ? lost : []), { id: oldId, meetId: oldMeet }]) !== false; }
  (hidden && noted ? Promise.resolve() : asgClearDocs(oldId, oldMeet)).finally(() => {
    if (asgAway) { asgOwed = true; asgBack(); return; }
    if (free === true) tabStore.set(ASG_FREE, 1); // the next load asks again, and says it (below)
    location.reload();
  });
}
// Deletes a round's docs. The round is noted as lost (ASG_LOST) first, and the note goes only once the delete worked:
// a delete that fails, or that a reload cuts short, leaves the note, so the docs stay out of backups. A sweep deletes
// them once the meet is over or its record is gone.
function asgClearDocs(id, meetId) {
  const lost = store.get(ASG_LOST, null), list = Array.isArray(lost) ? lost : [];
  if (!list.some((x) => x && x.id === id)) store.set(ASG_LOST, [...list, { id, meetId }]);
  return docStore.clearRound(id).then((ok) => {
    if (!ok) return;
    const cur = store.get(ASG_LOST, null);
    if (Array.isArray(cur)) store.set(ASG_LOST, cur.filter((x) => !(x && x.id === id)));
  });
}

// js/docs.js asks this before it deletes the docs of older rounds: the ids of every assigned round on the device, kept, open
// in any page, or put away and not kept. Their docs go only with the round (above). null: it cannot tell, so none may go.
function asgDocRounds() {
  if (!asgReady || resetting) return null;
  try {
    const read = (k) => JSON.parse(localStorage.getItem(k) || 'null');
    return new Set([read(STORE), asgOther, ...Object.values(read(ASG_DRAFTS) || {}), ...(read(ASG_LOST) || [])].map((r) => r && r.id).filter(Boolean));
  } catch { return null; }
}

// A backup holds no assigned round: the open round's key is left out when it is assigned, and so are the docs of the
// open assigned round and of every kept one. js/decide.js downloadBackup calls this. -> { storage, docs }
function asgBackupParts(storage, docs) {
  if (!asgReady) {
    // This file did not finish loading: still no assigned round in the backup. The open one is left out, and the docs
    // of it and of every kept one (their rounds are tabula.* keys, read here by name: the consts above may not be set).
    const out = { ...storage };
    const ids = new Set();
    try { const r = JSON.parse(out[STORE] || 'null'); if (r && r.assigned) { delete out[STORE]; ids.add(r.id); } } catch {}
    try { Object.values(JSON.parse(localStorage.getItem('tabula.assignedDrafts.v1') || '{}') || {}).forEach((r) => { if (r && r.id) ids.add(r.id); }); } catch {}
    try { const lost = JSON.parse(localStorage.getItem('tabula.assignedLost.v1') || '[]'); if (Array.isArray(lost)) lost.forEach((x) => { if (x && x.id) ids.add(x.id); }); } catch {}
    return { storage: out, docs: (docs || []).filter((d) => !ids.has(d.roundId)) };
  }
  const out = { ...storage };
  const ids = new Set(Object.values(store.get(ASG_DRAFTS, null) || {}).map((r) => r && r.id).filter(Boolean));
  const lost = store.get(ASG_LOST, null);
  if (Array.isArray(lost)) lost.forEach((x) => { if (x && x.id) ids.add(x.id); });
  try { const r = JSON.parse(out[STORE] || 'null'); if (r && r.assigned) { delete out[STORE]; ids.add(r.id); } } catch {}
  return { storage: out, docs: (docs || []).filter((d) => !ids.has(d.roundId)) };
}

// A restore replaces every policyJudge.* key and every doc. Before it: the open assigned round is kept (tabula.* keys,
// which a restore never touches), the file's round loses any assigned mark (as when a round file opens: it is an
// ordinary round then), and the docs of every kept assigned round stay. js/decide.js calls this. -> { storage, docs }
function asgRestoreParts(storage, docs, oldDocs) {
  if (!asgReady) return { storage, docs };
  // An open assigned round that cannot be kept (storage full): the restore stops, and the old data stays.
  asgLook(true); // another page's open round is kept too
  if (R.assigned && !asgKeepRound()) throw new Error('The assigned round could not be kept, so nothing was changed.');
  if (!asgKeepOther()) throw new Error('The assigned round could not be kept, so nothing was changed.');
  const out = { ...storage };
  try {
    const r = JSON.parse(out[STORE] || 'null');
    if (r && (r.assigned || r.meet_id || r.panel_id)) out[STORE] = JSON.stringify({ ...r, assigned: undefined, meet_id: undefined, panel_id: undefined });
  } catch {}
  const ids = new Set(Object.values(store.get(ASG_DRAFTS, null) || {}).map((r) => r && r.id).filter(Boolean));
  const have = new Set((docs || []).map((d) => d.id));
  return { storage: out, docs: [...(docs || []), ...(oldDocs || []).filter((d) => ids.has(d.roundId) && !have.has(d.id))] };
}

// ---------- the session ----------
// js/account.js applyProfile calls this whenever it has a fresh answer about the signed-in account (core: sessionSeen).
function asgAccountChanged(profile) {
  if (!asgReady) return;
  asgClient.sessionSeen(profile);
}

// A judge who comes by a meet link came for the meet: the Welcome (js/help.js welcomeWhenKnown) stays away for this
// visit, also after a reload in the same window. on: this visit has a meet link. -> does it? The stored '1' says no
// more than that: no meet and no token.
const ASG_MEET_VISIT = 'tabula.meetVisit';
let asgMeetVisit = false;
function asgMeetFirst(on) {
  if (!asgReady) return false;
  if (on) { asgMeetVisit = true; try { sessionStorage.setItem(ASG_MEET_VISIT, '1'); } catch {} }
  if (asgMeetVisit) return true;
  try { return asgOn && sessionStorage.getItem(ASG_MEET_VISIT) === '1'; } catch { return false; }
}

// ---------- the link page ----------
// #/meet/<meet id>/link/<token>: the token leaves the address at once (to #/meet/<meet id>), before anything draws or
// calls out, and lives only in memory. Nothing is sent until the judge taps Continue. With the switch off the link
// is only dropped.
// early: the link text assets/link-boot.js took out of the address in <head> (once, at page start).
// A link that is not whole or not right opens nothing, and the judge reads why.
function asgBadLink() { if (asgOn) toast(ASG.TEXT.notLink, { kind: 'error', key: 'assigned' }); }
function asgTakeLink(early) {
  if (typeof early === 'string' && ASG.hashHasLink(early)) {
    const link = ASG.linkFromHash(early);
    if (!asgOn || !link) { asgClearMeetHash(); asgBadLink(); return; }
    asgMeetFirst(true);
    asgClient.startLink(link);
    openAssignedSheet();
    return;
  }
  if (!ASG.hashHasLink(location.hash)) {
    const link = asgClient.link();
    // Leaving the link page drops the token; a new meet address (a tapped notice) then opens as it would with no link.
    if (link && location.hash !== ASG.meetHash(link.meetId)) {
      const call = asgClient.linkCall(), to = location.hash;
      // Continue was pressed: its call goes first, then the notice opens.
      if (call) { if (ASG_MEET_HASH.test(to)) { asgClearMeetHash(); call.then(() => { if (!asgClient.link()) location.hash = to; }); } return; }
      asgClient.dropLink(); asgOpenMeetHash();
    }
    else if (!link) asgOpenMeetHash();
    return;
  }
  const link = ASG.linkFromHash(location.hash);
  history.replaceState(null, '', location.pathname + location.search + (asgOn && link ? ASG.meetHash(link.meetId) : ''));
  if (!asgOn || !link) { asgBadLink(); return; }
  asgMeetFirst(true);
  asgClient.startLink(link);
  openAssignedSheet();
}
// #/meet/<meet id> with no link (a tapped notification): opens My rounds for that meet, when the device holds it. The
// address goes back to the page's own (Debate has no hash routes), so a reload does not open it again.
const ASG_MEET_HASH = /^#\/meet\/([A-Za-z0-9_-]{4,64})$/;
function asgClearMeetHash() { if (ASG_MEET_HASH.test(location.hash)) history.replaceState(null, '', location.pathname + location.search); }
// A tapped notice does not cover an unsent ballot: a line with a button says that there is news.
function asgOpenMeetHash() {
  const m = ASG_MEET_HASH.exec(location.hash);
  if (!asgOn || !m) return;
  asgMeetFirst(true);
  asgClearMeetHash(); // also for a meet this device does not hold: the address goes back to the page's own
  const sheet = document.getElementById('asg-sheet');
  if ((!sheet || sheet.hidden) && asgUnsent()) { dismissToast('assigned-news'); asgNews = m[1]; toast(ASG.TEXT.news, { key: 'assigned-news', stay: true, action: { label: ASG.TEXT.myRounds, run: () => asgOpenMeet(m[1]) } }); return; }
  asgOpenMeet(m[1]);
}
let asgNews = ''; // the meet of the news line on screen: it goes when that meet's list opens
const asgUnsent = () => Boolean(R.assigned && asgClient.visible(R.assigned.meetId, R.assigned.panelId, R.assigned.owner)) && !ASG.ballotDone(asgClient.itemOf(R.assigned.meetId, R.assigned.panelId), L.assignedPayload(R, FMT()));
function asgOpenMeet(meetId) {
  // A judge with an account who comes from the other app for the first time: the account's meets are read first.
  if (!asgClient.useMeet(meetId)) { asgClient.findMeet(meetId).then((held) => {
    if (held) openAssignedSheet();
    else if (held === false && asgClient.linkMsg()) { toast(asgClient.linkMsg(), { kind: 'error', key: 'assigned' }); asgClient.clearLinkMsg(); } // it opens nothing, but the judge reads why
  }); return; }
  asgClient.clearLinkMsg(); // the message of a link that did not work does not cover the list
  openAssignedSheet();
}
// iPhone Safari outside the home-screen app: push needs the home-screen app, so the page offers both ways.
const asgIphoneBrowser = () => ASG_CLIENT.homeScreenNeeded(window);
// The paste-link field: it never submits by itself; the judge taps Use this link. It is cleared as soon as it is read.
function asgUsePasted() {
  const field = document.getElementById('asg-paste');
  if (!field) return;
  const text = field.value;
  field.value = '';
  asgClient.usePasted(text);
}

// ---------- the sheet ----------
const asgIsOpen = (r) => Boolean(R.assigned && R.assigned.meetId === asgMeet() && R.assigned.panelId === r.panelId && R.assigned.owner === asgClient.ownerFor(asgMeet()) && !L.assignedRoundChanged(R, r) && !asgClient.refusedChanged(asgMeet(), r.panelId));
// big: the next round, as a card: the room first, then one full-width Open. The others are thin rows.
function asgRowHtml(r, now, big = false) {
  const item = asgClient.itemOf(asgMeet(), r.panelId);
  const st = ASG.roundStatus(r, item, now);
  const src = r.source || {}, sides = src.sides || {};
  const code = (s) => escapeHtml(String((sides[s] && sides[s].code) || '?'));
  const time = r.start == null ? '' : new Date(r.start).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const fmt = L.assignedFormat(r);
  // Open on the open round closes this list and shows the ballot, unless the organiser changed it since (a new version, or other codes), or its
  // ballot was refused as changed: then Open takes the organiser's fields again.
  const open = asgIsOpen(r);
  const btn = !fmt ? '<span class="muted">This copy of Tabula does not have this format.</span>'
    : !L.assignedCodesOk(r) ? `<span class="muted">${escapeHtml(ASG.TEXT.codesUnusable)}</span>`
    : `<button class="b${big ? ' primary' : ''}" type="button" data-asg-open="${escapeHtml(r.panelId)}"${!open && asgClient.busy() ? ' disabled' : ''}>${ASG.TEXT.open}</button>`;
  const place = escapeHtml(L.assignedRoomLabel(src.room));
  return `<li class="asg-row${big ? ' asg-next' : ''}" data-asg-row="${escapeHtml(r.panelId)}">${big && place ? `<p class="asg-room">${place}</p>` : ''}<div class="asg-main"><strong>${escapeHtml(r.label || ASG.TEXT.round)}</strong>
    <span class="asg-pill" data-asg-status="${st}">${ASG.STATUS_LABEL[st]}</span>
    <span class="muted asg-meta">${[time, big ? '' : place, big ? escapeHtml(r.event.name || '') : ''].filter(Boolean).join(' · ')}</span>
    ${big ? `<span class="asg-codes">${code('aff')} vs ${code('neg')}</span>` : ''}</div>${btn}</li>`;
}

// The paste-link field (autocomplete off; it never reads the clipboard; it submits only on the button).
let asgPasteOpen = false; // "Another link" was pressed in this list
const asgPasteHtml = () => `<div class="asg-paste mt-3"><label for="asg-paste">${ASG.TEXT.pasteLabel}</label><div class="row">
  <input id="asg-paste" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" inputmode="url">
  <button class="b" type="button" data-asg="paste">${ASG.TEXT.pasteUse}</button></div></div>`;

function asgLinkHtml() {
  const link = asgClient.link(), lm = asgClient.linkMsg(), busy = asgClient.busy();
  const msg = lm ? `<p class="warn" role="alert" data-asg-link-msg>${escapeHtml(lm)}</p>` : '';
  if (!link) return msg + `<div class="ask-btns asg-stack"><button class="b" type="button" data-asg="close">${ASG.TEXT.close}</button></div>`;
  if (link.canRenew()) return msg + `<div class="ask-btns asg-stack"><button class="b" type="button" data-asg="close">${ASG.TEXT.close}</button><button class="b primary" type="button" data-asg="renew"${busy ? ' disabled' : ''}>${ASG.TEXT.askNew}</button></div>`;
  const choose = asgIphoneBrowser()
    ? `<button class="b" type="button" data-asg="continue"${busy ? ' disabled' : ''}>${ASG.TEXT.useHere}</button><button class="b primary" type="button" data-asg="copy">${ASG.TEXT.copyLink}</button>`
    : `<button class="b" type="button" data-asg="close">${ASG.TEXT.notNow}</button><button class="b primary" type="button" data-asg="continue"${busy ? ' disabled' : ''}>${ASG.TEXT.next}</button>`;
  return msg + `<p>${ASG.TEXT.linkIntro}</p><div class="ask-btns asg-stack">${choose}</div>`;
}

// The rounds of the other kind are in the other app: one line and one button (core/assigned.js otherApp). aria-disabled,
// not disabled, while the link is asked for, so the keyboard focus stays on the button.
function asgOtherHtml() {
  const o = asgClient.other(), stray = asgClient.strayBallot() ? `<p class="muted" data-asg-stray>${escapeHtml(ASG.TEXT.otherWaits)}</p>` : '';
  if (!o) return stray;
  return stray + `<div class="asg-other" data-asg-other><p><strong>${escapeHtml(o.line)}</strong></p>${o.waiting ? `<p class="muted" data-asg-other-waiting>${escapeHtml(o.waiting)}</p>` : ''}
    <button class="b primary" type="button" data-asg="other"${o.opening ? ' aria-disabled="true"' : ''}>${escapeHtml(o.opening ? ASG.handoffText.opening(o.app) : o.button)}</button>
    ${o.message ? `<p class="warn" role="alert" data-asg-other-msg>${escapeHtml(o.message)}</p>` : ''}</div>`;
}

function asgSheetHtml() {
  if (asgClient.link() || asgClient.linkMsg()) return asgLinkHtml();
  if (!asgMeet()) return `<p class="muted">${ASG.TEXT.noMeet}</p>` + asgPasteHtml()
    + `<div class="ask-btns"><button class="b" type="button" data-asg="close">${ASG.TEXT.close}</button></div>`;
  const m = asgClient.message(), n = asgClient.note(), busy = asgClient.busy(), st = asgClient.statement(), rounds = asgClient.rounds();
  const msg = (m ? `<p class="warn" role="alert" data-asg-msg>${escapeHtml(m)}</p>` : '') + (n ? `<p class="muted" role="status" data-asg-note>${escapeHtml(n)}</p>` : '');
  // The statement comes from the server as plain text; it is shown as text, never as HTML.
  if (st) return msg + `<div class="asg-statement" data-asg-statement>${escapeHtml(st.text).replace(/\n/g, '<br>')}</div>`
    + `<div class="ask-btns asg-stack"><button class="b quiet" type="button" data-asg="close">${ASG.TEXT.notNow}</button><button class="b primary" type="button" data-asg="accept"${busy ? ' disabled' : ''}>${ASG.TEXT.accept}</button></div>` + asgOtherHtml();
  const other = asgClient.other(), first = other && other.first;
  const list = rounds == null ? `<p class="muted" role="status">${busy ? ASG.TEXT.loading : ''}</p>`
    : rounds.length ? asgListHtml(rounds) : first || asgClient.day().freeToGo ? '' : `<p class="muted">${ASG.TEXT.none}</p>`;
  const another = `<button class="b quiet" type="button" data-asg="another" aria-expanded="${asgPasteOpen}">${ASG.TEXT.another}</button></div>` + (asgPasteOpen ? asgPasteHtml() : '');
  // Free to go, and no round left: that line, a ballot or the other app's rounds when there are, and the way to another meet.
  if (asgClient.day().freeToGo && rounds && !rounds.length) return msg + asgOtherHtml() + '<div class="asg-acts">' + another;
  return msg + list + asgOtherHtml() + '<div class="asg-acts">' + (asgClient.checkedIn() ? '' : `<button class="b" type="button" data-asg="checkin"${busy ? ' disabled' : ''}>${ASG.TEXT.checkIn}</button>`)
    + (asgClient.alertsOffer() ? `<button class="b" type="button" data-asg="alerts">${ASG.TEXT.alerts}</button>` : '')
    + `<button class="b quiet" type="button" data-asg="reload"${busy ? ' disabled' : ''}>${ASG.TEXT.checkAgain}</button>` + another;
}
const asgUsable = (r) => Boolean(L.assignedFormat(r)) && L.assignedCodesOk(r);
function asgListHtml(rounds) {
  const { next, rest } = ASG.nextRound(rounds, (r) => asgClient.itemOf(asgMeet(), r.panelId), Date.now(), asgUsable);
  return `<ul class="asg-list">${(next ? asgRowHtml(next, Date.now(), true) : '') + rest.map((r) => asgRowHtml(r, Date.now())).join('')}</ul>`;
}
const drawAsgDay = ASG.createDayLines(() => document.getElementById('asg-day'), () => {
  const sheet = document.getElementById('asg-sheet');
  return !sheet || sheet.hidden || asgClient.link() || asgClient.linkMsg() || !asgMeet() ? '' : ASG.dayHtml(asgClient.day(), escapeHtml, Date.now());
});
const asgKeepFocus = ASG.createFocusKeeper(() => (asgClient.busy() ? null : document.getElementById('asg-title'))); // a redraw keeps the focus where it was
function drawAssignedSheet() {
  const card = document.getElementById('asg-body');
  if (!card) return;
  drawAsgDay();
  const title = document.getElementById('asg-title'), head = asgClient.statement() && !asgClient.link() && !asgClient.linkMsg() && asgMeet() ? ASG.TEXT.statementTitle : ASG.TEXT.myRounds;
  if (title.textContent !== head) title.textContent = head;
  const keep = document.getElementById('asg-paste');
  const typed = keep ? keep.value : '';
  asgKeepFocus(card, () => {
    card.innerHTML = asgSheetHtml();
    const field = document.getElementById('asg-paste');
    if (field && typed) field.value = typed; // a redraw keeps what the judge pasted until they use it
  });
}

function openAssignedSheet() {
  if (!asgOn) return;
  if (asgNews && asgNews === asgMeet() && !asgClient.link()) { asgNews = ''; dismissToast('assigned-news'); }
  let wrap = document.getElementById('asg-sheet');
  if (!wrap) {
    wrap = document.createElement('div');
    wrap.id = 'asg-sheet'; wrap.className = 'overlay ask'; wrap.hidden = true;
    wrap.innerHTML = '<div class="overlay-card ask-card asg-card" id="asg-card" role="dialog" aria-modal="true" aria-labelledby="asg-title"><h2 id="asg-title" tabindex="-1"></h2>'
      + '<button class="iconbtn ask-x" type="button" data-asg="close" aria-label="Close">×</button><div id="asg-day" class="asg-day" role="status"></div><div id="asg-body"></div></div>';
    wrap.querySelector('#asg-title').textContent = ASG.TEXT.myRounds;
    document.body.append(wrap);
    // Any close (the buttons, Esc, the dim layer) drops a link token and leaves the meet address.
    asgDlg = modalDialog(wrap, document.getElementById('asg-card'), { name: 'assigned', rank: 85, onClose: () => { asgPasteOpen = false; asgClient.dropOther(); asgClient.dropLink(); asgClearMeetHash(); drawAsgDay(); asgBack(); } });
  }
  drawAssignedSheet();
  // Already open: a tapped notice may have switched the meet (its list is not loaded yet).
  if (!wrap.hidden) { if (!asgClient.link()) asgClient.loadChecked(); return; } // a load already out runs once more after it
  asgDlg.open(document.querySelector('#asg-card [data-asg="close"]'));
  asgClient.statementLine(); // its message goes: it must not cover this sheet
  drawAsgDay();
  if (!asgClient.link()) asgClient.loadChecked(); // a session check first
}

// Keeps the open assigned round on the device (all of it: flow, ballot, notes; its docs stay too), so opening another
// round or starting a new one never loses it. Returns true when it kept one. js/core.js startNewRound calls this too.
function asgKeepRound() {
  if (!asgReady || !R.assigned) return false;
  asgLook(); asgStamp(); // the newest words of every page
  return asgPutDraft(R);
}
// Puts a round with the kept ones. A kept copy with newer words is never replaced, and another round never goes. -> is it kept?
function asgPutDraft(round) {
  const drafts = store.get(ASG_DRAFTS, null) || {}, key = asgDraftKey(round.assigned);
  const mine = { ...asgDated(round), run: null, prepRun: null }; // with the newest dates, also from a page that slept
  if (drafts[key] && asgAt(drafts[key]) > asgAt(round)) {
    if (drafts[key].id === round.id) return true;
    asgAside(drafts, mine, drafts[key]); // another round has the place: this one is set aside
  } else { asgAside(drafts, drafts[key], round); drafts[key] = mine; }
  return store.set(ASG_DRAFTS, drafts) !== false;
}

// ---------- two pages ----------
// Every page of this app keeps its open round in one place (STORE), and the newest write wins. For an assigned round that is
// not enough: a page left open would put its older words over the newer ones. So each copy says when its words last changed
// (wordsAt), a page takes newer words of its round as soon as it can see them (another page's write, this page shown again,
// before a save), and it keeps the other page's round (ASG_DRAFTS) before it writes a different one in that place.
let asgOther = null; // the assigned round another page has open, when it is not this page's round
let asgRaw = null; // what STORE held when this page last looked or wrote
let asgShowTimer = 0;
// Not the words: the clocks (js/clock.js follows them), the place on screen, and the school.
const ASG_OWN = [...PAGE_FIELDS, ...SCHOOL_FIELDS, 'wordsAt', 'lastDay', 'openedAt'];
const asgAt = (r) => Number(r && r.wordsAt) || 0;
const asgParts = (r) => Object.fromEntries(Object.keys(r).filter((k) => !ASG_OWN.includes(k) && r[k] !== undefined).map((k) => [k, JSON.stringify(r[k])]));
const asgDiffer = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]);
let asgBase = { id: R.id, parts: asgParts(R) }; // the words this page last saved or took
const asgStored = () => { try { return localStorage.getItem(STORE); } catch { return null; } };
// The words on this page changed since then: they are the newest now.
function asgStamp() {
  if (asgBase.id === R.id && asgDiffer(asgParts(R), asgBase.parts).length) R.wordsAt = Math.max(Date.now(), asgAt(R) + 1);
}
// d: another copy of this page's round. What this page changed and could not save yet stays (storage full).
function asgTake(d) {
  // The round is the owner's in use here, and this copy is another owner's: it is kept apart, and never makes the round its own.
  if (R.assigned && d.assigned && d.assigned.owner !== R.assigned.owner && R.assigned.owner === asgClient.ownerFor(R.assigned.meetId) && d.assigned.owner !== asgClient.movedFrom(R.assigned.meetId)) { asgPutDraft(d); return; }
  // The account's copy of a round that is the link's now (asgOpenRound): its newer words count, not its owner.
  if (R.assigned && d.assigned && d.assigned.owner !== R.assigned.owner && d.assigned.owner === asgClient.movedFrom(R.assigned.meetId)) d = { ...d, assigned: { ...d.assigned, owner: R.assigned.owner } };
  if (!R.assigned || asgAt(d) < asgAt(R)) return;
  const his = asgParts(d), mine = asgParts(R);
  const own = asgBase.id === R.id ? asgDiffer(mine, asgBase.parts) : [];
  const take = asgDiffer(his, mine).filter((k) => !own.includes(k));
  asgBase = { id: d.id, parts: his };
  // A new object when the flow changed: an open box, a panel or an Undo that holds the older flow ends (js/flow-items.js).
  if (take.some((k) => /flow/i.test(k))) R = { ...R };
  for (const k of take) R[k] = d[k];
  R.wordsAt = asgAt(d);
  if (!take.length) return;
  clearTimeout(asgShowTimer); asgShowTimer = setTimeout(asgShowWords, 150); // not at each key the judge presses there
}
function asgSee(raw, always = false) {
  asgRaw = raw;
  if (restoring && !always) return;
  let d = null; try { d = JSON.parse(raw || 'null'); } catch {}
  const his = Boolean(d && d.id && d.assigned && d.assigned.meetId);
  if (his && d.id === R.id) { asgOther = null; if (!resetting || always) asgTake(d); } else asgOther = his ? d : null;
}
// The newest kept copy of this page's round: its owner's own, or the account's when the link is that account's (asgOpenRound).
const asgKeptCopy = () => { const by = [R.assigned.owner, asgClient.movedFrom(R.assigned.meetId)].filter(Boolean);
  return Object.values(store.get(ASG_DRAFTS, null) || {}).filter((d) => d && d.id === R.id && d.assigned && by.includes(d.assigned.owner)).sort((a, b) => asgAt(b) - asgAt(a))[0]; };
// Looks at both places: another page may have put this round with the kept ones since.
// always: also when a restore has begun.
function asgLook(always = false) {
  asgSee(asgStored(), always);
  if (!R.assigned || ((resetting || restoring) && !always)) return;
  const kept = asgKeptCopy();
  if (kept && asgAt(kept) > asgAt(R)) asgTake(kept);
}
// Shows them. Nothing is saved: this page made no change.
function asgShowWords() {
  clearTimeout(asgShowTimer); asgShowTimer = 0;
  if (resetting) return;
  followingTab = followingWords = true; // the judge may be typing in a flow box: it stays, unless the flow itself changed (asgTake)
  try { bindAll(); showTab(R.tab); renderAssigned(); } finally { followingTab = followingWords = false; }
}
addEventListener('storage', (e) => { if (e.key === STORE && e.newValue) asgSee(e.newValue); else if (e.key === ASG_DRAFTS && e.newValue) asgLook(); }); // the kept rounds too: a page can save there (asgBeforeSave)
// A page that slept may have got no storage event. In the capture phase: before any other listener can save (js/clock.js).
function asgWake() {
  if (document.hidden) return;
  asgLook();
  // The clocks too, from both places.
  if (R.assigned && !resetting && !restoring) for (const d of [store.get(STORE, null), asgKeptCopy()]) if (d && d.id === R.id && L.clockUnitIsNewer(R, d)) takeClock(d);
  if (asgShowTimer) asgShowWords(); // before the judge can press a key
}
addEventListener('visibilitychange', asgWake, true);
addEventListener('pageshow', (e) => { if (e.persisted) asgWake(); }, true);
// Gone for good, now or when this page saw it go (words from after that count when the device knows the meet again: it went on).
const asgForGood = (d) => asgRoundGone(d) || (asgGoneIds.has(d.id) && (asgAt(d) <= asgGoneIds.get(d.id) || !asgOutbox.knows(d.assigned.meetId)));
// Has another page an ordinary round open, with work in it? Such a round has only that one place (STORE), so a page with
// an assigned round never writes there: its round is saved with the kept ones (asgBeforeSave), and the next load shows
// the other round. An empty one is no loss.
let asgSwept = false; // the sweep put this page's round away: a later save of this page does not take the line back
let asgLeaving = false; // the sweep took this page's round away, and the page is about to load the other one
let asgMayGo = null; // this page's own ordinary round: the judge said that it may go (asgOpenRound)
function asgTheirs() {
  const d = store.get(STORE, null);
  return Boolean(d && d.id && d.id !== R.id && d.id !== asgMayGo && !d.assigned && asgHasWork(d));
}
function asgHasWork(d) {
  const any = (x) => (x && typeof x === 'object' ? Object.values(x).some(any) : x !== false && String(x ?? '').trim() !== '');
  const ai = d.ai || {};
  return !L.isRoundEmpty(d) || L.roundHasContent(d) || any([d.judge, d.topic, d.room, d.start, d.flight, d.ballotInput, d.ballotReview, Object.values(d.flowDrafts || {}).map((x) => x && x.fields), (d.mobileFlow || {}).drafts, d.run, d.prepRun, d.ballot, d.byLevel, d.analysis, ai.notes, ai.evidence, ai.output]);
}
// Keeps the round another page has open, before this page writes in its place. -> false: it could not (storage full).
function asgKeepOther() {
  if (!asgReady) return true;
  if (asgStored() !== asgRaw) asgLook(); // a page that got no word of the other one
  const d = asgOther;
  if (!d) return true;
  const isGone = asgForGood(d);
  if (d.id !== R.id && !isGone && !asgPutDraft(d)) return false; // tried again at the next save
  asgOther = null;
  if (d.id !== R.id && isGone) asgClearDocs(d.id, d.assigned.meetId); // noted at once, so they are in no backup
  return true;
}
// js/core.js save calls these before and after each write. asgBeforeSave -> may it write? 'kept': no, and nothing is lost.
function asgBeforeSave() {
  if (!asgReady || restoring) return true;
  const theirs = Boolean(R.assigned) && asgTheirs(); // then other pages save this round with the kept ones, too
  if (theirs || asgStored() !== asgRaw) asgLook(); // before this page's own words count as the newest
  if (R.assigned) { const d = asgDated(R); R.openedAt = d.openedAt; R.lastDay = d.lastDay; } // never older dates over newer ones
  if (R.assigned) asgStamp();
  if (asgLeaving) return 'kept';
  if (theirs) {
    if (asgForGood(R)) return 'kept'; // it must go: no copy of it
    if (!asgPutDraft(R)) return false;
    asgBase = { id: R.id, parts: asgParts(R) };
    tabStore.set(ASG_PUT, 1); // the next load shows the other round, and says so
    return 'kept';
  }
  return asgKeepOther();
}
function asgSaved() {
  if (!asgReady) return;
  asgRaw = asgStored(); if (R.assigned || !asgSwept) tabStore.del(ASG_PUT);
  if (R.assigned) asgBase = { id: R.id, parts: asgParts(R) };
}

// Opens an assigned round into the normal judging screen: the kept round when there is one, else a new one. Only a
// round of the list the server just returned, and not hidden since (another open page may have hidden it).
async function asgOpenRound(panelId) {
  let r = asgClient.listed(panelId);
  let fmt = r && L.assignedFormat(r);
  if (!r || !fmt || !L.assignedCodesOk(r)) return; // a code the ballot could not name: the row says so
  if (asgIsOpen(r)) { asgDlg.close(); showTab('ballot'); return; }
  const mine = store.get(STORE, null); // another page may have the same round open, with newer work in it
  if (!R.assigned && (asgHasWork(R) || (mine && mine.id === R.id && asgHasWork(mine)))) {
    if (askIsOpen()) { asgDlg.close(); return; } // a question waits under the list: that one first
    const sheet = document.getElementById('asg-sheet'); if (sheet) sheet.dataset.under = '';
    const res = await ask({ title: 'Open this round?', body: 'This clears the round on screen. Saved ballots stay in History.',
      buttons: [{ label: 'Not now', value: false, kind: 'plain' }, { label: 'Open the round', value: true, kind: 'primary' }], cancelValue: false });
    if (sheet) delete sheet.dataset.under;
    if (!res) return;
    // The session or the list may have changed while the question was up (another page, or a load): every check again.
    r = asgClient.listed(panelId);
    fmt = r && L.assignedFormat(r);
    if (!r || !fmt || !L.assignedCodesOk(r) || !asgClient.ownerFor(asgMeet())) return;
    if (asgClient.busy()) { toast(ASG.TEXT.loading); return; } // a load out: Open waits for the newer list
  }
  stopAll(); // the clocks stop first, so a kept round keeps its time
  const kept = asgKeepRound();
  // An open assigned round that cannot be kept (storage full) is never thrown away: nothing changes.
  if (R.assigned && !kept) { toast('The assigned round could not be kept, so nothing else was changed. Its clock is paused.'); return; }
  // The round another page has open, with its newest words: it may be the one that opens now.
  asgLook();
  if (!asgKeepOther()) { toast('The assigned round could not be kept, so nothing else was changed. Its clock is paused.'); return; }
  resetting = true;
  CQ.clear(); clipStore.clear().catch(() => {});
  const oldId = R.id;
  asgMayGo = oldId; asgLeaving = false;
  const drafts = store.get(ASG_DRAFTS, null) || {};
  const key = asgDraftKey({ meetId: asgMeet(), panelId: r.panelId, owner: asgClient.ownerFor(asgMeet()) }); // its owner's own copy only
  // The link is the account's own: a page that had the round open may have put it away under the account since. The newest
  // words open; the account's copy stays until its last day.
  const from = asgClient.movedFrom(asgMeet()), theirs = from && drafts[asgDraftKey({ meetId: asgMeet(), panelId: r.panelId, owner: from })];
  if (theirs && theirs.assigned && (!drafts[key] || asgAt(theirs) > asgAt(drafts[key]))) asgAside(drafts, drafts[key], theirs), drafts[key] = { ...theirs, assigned: { ...theirs.assigned, owner: asgClient.ownerFor(asgMeet()) } };
  const back = drafts[key];
  R = back && back.assigned ? Object.assign(freshRound(back, fmt), back, { programId: null, aiConsent: null, run: null, prepRun: null, openedAt: Date.now(), lastDay: undefined })
    : Object.assign(freshRound(R, fmt), L.assignedRoundFields(r, asgMeet(), asgClient.ownerFor(asgMeet())), { programId: null, aiConsent: null, started: true, openedAt: Date.now() });
  // The round copy keeps the number of the list call it came from (listSeq): a refusal as changed before that call no
  // longer holds its ballot. A kept copy from a newer list (another page) is never rewritten from this older one; else,
  // when the organiser changed the round (a new version, or other codes) or its ballot was refused as changed, it takes
  // the server's fields again.
  const listSeq = asgClient.listSeq();
  const newer = back && back.assigned && Number.isFinite(back.assigned.listSeq) && !(listSeq >= back.assigned.listSeq);
  // Only the room, the time or the panel changed: it takes that, and there is nothing to check.
  if (back && back.assigned && !newer) R = asgClient.refusedChanged(asgMeet(), r.panelId) || L.assignedCodesChanged(R, r) ? L.refreshAssignedRound(R, r, asgMeet()) : L.takeAssignedPlace(R, r, listSeq, asgSentAsShown(R));
  // The teams are again the ones of the ballot that went (a change was undone): the page shows that ballot.
  const went = asgClient.itemOf(asgMeet(), r.panelId);
  if (R.assigned && !newer && R.assigned.changed && went && Array.isArray(went.codes) && (went.status === 'sent' || ASG.queued(went)) && ASG.sameJudged(went, r) && back && L.assignedCodesChanged(back, r)) {
    R = L.restoreSentBallot(R, went.payload, went.names);
    if (ASG.ballotDone(went, L.assignedPayload(R, FMT()))) R.assigned = { ...R.assigned, changed: false };
  }
  if (R.assigned && !newer) R.assigned = { ...R.assigned, listSeq };
  // The kept copy goes only once the round on screen is saved (else it stays, and nothing is lost).
  if (save() && (store.get(STORE, null) || {}).id === R.id) { delete drafts[key]; store.set(ASG_DRAFTS, drafts); }
  // A kept round keeps its docs (they come back with it); any other round's docs go, as for "New round".
  (kept ? Promise.resolve() : docStore.clearRound(oldId)).finally(() => location.reload());
}

// ---------- Submit to organiser ----------
// The red line of a Submit with something missing stays until it is no longer true (js/decide.js drawBallotCheck).
let asgMissing = '';
function asgMissingDone() {
  if (asgMissing && (!R.assigned || L.assignedPayload(R, FMT()).err !== asgMissing)) { asgMissing = ''; dismissToast('assigned-missing'); }
}
// The ballot on screen changed.
function asgBallotEdited() { asgMissingDone(); if (asgReady && asgOn) asgDrawBar(); }
// The names of the two-person sides on the page when the last press (pointer or key) began.
let asgSeen = null;
let asgPressAt = 0;
function asgPressed() { return asgReady && asgPressAt > Date.now() - 80; }
const asgNames = () => JSON.stringify(['aff', 'neg'].map((s) => (L.speakersOn(FMT(), s).length === 2 ? [R[s].d1, R[s].d2] : 0)));
function asgSubmit() {
  if (!asgOn || !R.assigned) return;
  if (asgRoundGone(R) || !asgClient.visible(R.assigned.meetId, R.assigned.panelId, R.assigned.owner)) { asgSweep(); return; } // deleted or hidden since
  // Names that waited come first. Other names than those on the page when the press began: the judge has not seen them beside the numbers, and presses once more.
  const seen = asgSeen ?? asgNames(); asgTakePlace(true);
  if (seen !== asgNames()) { asgSeen = asgNames(); R.assigned = { ...R.assigned, changed: true }; save(); renderAssigned(); return; }
  const out = L.assignedPayload(R, FMT());
  if (out.err) { asgMissing = out.err; toast(out.err, { kind: 'error', key: 'assigned-missing' }); return; }
  dismissToast('assigned-missing');
  const item = asgClient.submit(R.assigned.meetId, L.assignedOutboxRound(R.assigned), out.payload);
  // The judge checked it and it goes: the line "Check it before you send." ends (not when nothing was queued).
  if (R.assigned.changed && ASG.queued(item)) { R.assigned = { ...R.assigned, changed: false }; save(); }
  renderAssigned();
}

// The header pill and, on an assigned round, the Submit button and its status line. The rules of an assigned round
// (the codes reminder, no Save to History) hold even if the switch is turned off later.
// ---------- where the judge must be ----------
// The room, the time or the panel can change while the round is open: it takes that from the newest list. Only from a list
// as new as the one it came from: another page may have loaded a newer one.
const asgSeqOf = (a) => Math.max(a.listSeq || 0, a.roomSeq || 0);
function asgListedNow() {
  const a = R.assigned, seq = asgClient.listSeq();
  return a && !resetting && a.meetId === asgMeet() && a.owner === asgClient.ownerFor(a.meetId) && Number.isFinite(seq) && seq >= asgSeqOf(a) ? asgClient.listed(a.panelId) : null;
}
// The ballot went as it is on the page: other names do not change it by themselves. When the judge changes it, the names come with the next list.
function asgSentAsShown(round) { const a = round.assigned; return ASG.ballotDone(asgClient.itemOf(a.meetId, a.panelId), L.assignedPayload(round, L.formatOf(round))); }
// The cursor is in the points or the ranks: other names, and the numbers that go with them, wait until it leaves.
const asgInPoints = () => Boolean(document.activeElement && document.activeElement.closest('#pts-body'));
// press: the judge sends, so nothing waits for the cursor. -> did the round take anything?
function asgTakePlace(press = false) {
  const r = asgListedNow(), next = r ? L.takeAssignedPlace(R, r, asgClient.listSeq(), (!press && asgInPoints()) || asgSentAsShown(R)) : R;
  if (next === R) return false;
  Object.assign(R, next); save(); // the same object: an Undo, an open box or a file that loads holds it
  for (const el of document.querySelectorAll('[data-bind="room"], [data-bind="roundName"], [data-bind$=".d1"], [data-bind$=".d2"], [data-bind^="ballot.pts."]')) el.value = getPath(R, el.dataset.bind) ?? '';
  const title = document.getElementById('ballot-title'); if (title) title.textContent = 'Ballot' + (R.roundName ? ' · ' + R.roundName : '');
  renderSpeakerNames(); syncRanks(); renderBallotCheck(true); if (!$('#copy-sheet').hidden) fillCopySheet();
  return true;
}
// One line on the flow (round, room, codes) and one on the ballot (the room: the round and the codes stand there already).
function asgDrawPlace() {
  const place = R.assigned ? L.assignedRoomLabel(R.room) : '';
  const codes = R.assigned ? [R.aff.team, R.neg.team].filter(Boolean).join(' vs ') : '';
  for (const [id, before, parts] of [['asg-place-flow', '#flow-mobile-head', [R.roundName, place, codes]], ['asg-place-ballot', '.b-winner', [place]]]) {
    let el = document.getElementById(id);
    const show = R.assigned && parts.some(Boolean);
    if (!show) { if (el) el.remove(); continue; }
    if (!el) { el = document.createElement('p'); el.id = id; el.className = 'asg-place'; document.querySelector(before).before(el); }
    const html = parts.filter(Boolean).map((x) => (x === place ? `<strong>${escapeHtml(x)}</strong>` : escapeHtml(x))).join(' · ');
    if (el.innerHTML !== html) el.innerHTML = html;
  }
}

// ---------- the bar under the ballot ----------
// One full-width Submit and one line: what is missing, or where the ballot is. Print and Copy are in the "⋯" menu. After a
// good send: "Ballot sent", the next round, and a quiet way back into the ballot; "Send the fix" comes only with a change.
let asgMenu = null;
// How far a message stands up from its usual place, so that it is above the bar and never over Submit (index.html .toasts).
// The bar sticks to the bottom, and stands a little higher at the end of the page. 0 when the ballot is not on screen, and in an ordinary round.
let asgBarSize = null;
function asgLiftToasts() {
  const bar = document.querySelector('.ballot-bar.is-assigned'), r = bar && bar.getBoundingClientRect(), root = document.documentElement;
  // With room for the message below the bar (a tall window) it stays in its usual place there.
  const under = r ? innerHeight - r.bottom - (parseFloat(getComputedStyle(bar).bottom) || 0) : 0, need = document.getElementById('toasts').offsetHeight + 24;
  const up = (r && r.height && under < need && !document.body.classList.contains('asg-typing') ? Math.max(0, Math.ceil(under + r.height)) : 0) + 'px';
  const over = document.body.classList.contains('asg-typing') ? need + 'px' : ''; // a message is over the page: the line being typed stays above it
  if (root.style.getPropertyValue('--asg-toast-h') !== over) root.style.setProperty('--asg-toast-h', over);
  if ((root.style.getPropertyValue('--asg-bar-h') || '0px') !== up) root.style.setProperty('--asg-bar-h', up);
}
// While the judge types and the keyboard of a phone is open, the bar at the bottom must not lie over the line being typed:
// the page gets the class "asg-typing", and the styles let the bar stand at the end of the page. The keyboard is open when
// the window (or the part of it that shows) is much lower than the tallest one seen at this width; an address bar that
// folds in or out is less.
const ASG_NO_KEYBOARD = ['button', 'checkbox', 'color', 'file', 'image', 'radio', 'range', 'reset', 'submit'];
function asgFreeBarWhileTyping() {
  const vv = window.visualViewport, KEYBOARD = 120;
  let width = 0, tall = 0, turned = false, timer = 0; // turned: the phone was turned with the keyboard open, so the tallest is not known
  const set = (on) => { if (document.body.classList.contains('asg-typing') !== on) { document.body.classList.toggle('asg-typing', on); asgLiftToasts(); } };
  const typing = () => { const el = document.activeElement; return Boolean(el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !ASG_NO_KEYBOARD.includes(el.type))) && R.assigned && el.closest('#tab-ballot')); };
  const open = () => {
    const now = Math.min(innerHeight, vv ? vv.height * vv.scale : Infinity);
    if (innerWidth !== width) { width = innerWidth; tall = now; turned = document.body.classList.contains('asg-typing'); }
    if (!typing() || now - tall > KEYBOARD) turned = false; // the field was left, or the keyboard closed
    tall = Math.max(tall, now);
    return turned || tall - now > KEYBOARD;
  };
  const look = () => {
    const on = open() && typing() && matchMedia('(pointer: coarse)').matches;
    clearTimeout(timer);
    if (on) set(true); else timer = setTimeout(() => set(false), 300); // after the tap that ended the typing: the button under the finger must not move
  };
  for (const type of ['focusin', 'focusout']) document.addEventListener(type, () => setTimeout(look, 0));
  addEventListener('resize', look);
  if (vv) vv.addEventListener('resize', look);
  look();
}
function asgDrawBar() {
  const at = document.getElementById('b-save'), bar = at && at.closest('.ballot-bar');
  if (!bar) return;
  let btn = document.getElementById('asg-submit'), line = document.getElementById('asg-line'), after = document.getElementById('asg-after'), head = document.getElementById('asg-sent'), more = document.getElementById('asg-more');
  bar.classList.toggle('is-assigned', Boolean(R.assigned));
  if (!R.assigned) { if (asgMenu) asgMenu.destroy(); asgMenu = null; asgLiftToasts(); for (const el of [btn, head, line, after, more]) if (el) el.remove(); return; }
  if (!btn) {
    btn = document.createElement('button'); btn.className = 'b primary'; btn.id = 'asg-submit'; btn.type = 'button';
    // A mouse press that began here ends here, also when the page moves under it (a check line comes as the points box is left). Moved off the button, it is no press.
    btn.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse' || e.button) return; const r = btn.getBoundingClientRect(); btn.setPointerCapture(e.pointerId);
      btn.onpointermove = (m) => { if ((m.clientX < r.left || m.clientX > r.right || m.clientY < r.top || m.clientY > r.bottom) && btn.hasPointerCapture(m.pointerId)) btn.releasePointerCapture(m.pointerId); }; });
    head = document.createElement('p'); head.id = 'asg-sent'; head.innerHTML = `<span class="asg-check" aria-hidden="true">✓</span><strong>${ASG.TEXT.ballotSent}</strong>`;
    line = document.createElement('p'); line.className = 'bar-status'; line.id = 'asg-line'; line.setAttribute('role', 'status');
    after = document.createElement('div'); after.id = 'asg-after';
    after.innerHTML = `<button class="b primary" type="button" id="asg-go-next"></button><button class="b quiet" type="button" id="asg-change">${ASG.TEXT.change}</button>`;
    at.before(btn, head, line, after);
    if (!asgBarSize) { asgBarSize = new ResizeObserver(asgLiftToasts); addEventListener('scroll', asgLiftToasts, { passive: true }); addEventListener('resize', asgLiftToasts); }
    for (const el of [bar, document.getElementById('tab-ballot'), document.getElementById('toasts')]) asgBarSize.observe(el); // a box that opens or closes above the bar moves it too
    more = document.createElement('button'); more.className = 'iconbtn'; more.id = 'asg-more'; more.type = 'button'; more.textContent = '⋯'; more.setAttribute('aria-label', 'More ballot actions');
    document.querySelector('.ballot-head').append(more);
    asgMenu = window.TabulaCore.menu.createMenu(more, { label: 'More ballot actions', align: 'end', items: () => [{ label: 'Print / PDF', value: 'print' }, { label: 'Copy', value: 'copy' }],
      onSelect: (v) => document.getElementById(v === 'print' ? 'print-btn' : 'copy-btn').click() });
  }
  const item = asgClient.itemOf(R.assigned.meetId, R.assigned.panelId), out = L.assignedPayload(R, FMT());
  const edited = Boolean(item) && (Boolean(out.err) || !ASG.sameBallot(out.payload, item.payload));
  const final = ASG.sentForGood(item); // the server's last word: nothing more goes
  // The list has other teams for this round than the ballot that went and the page: the judge opens it again, from My rounds.
  const listedNow = asgListedNow();
  const left = Boolean(item && item.closed) && (edited || item.receipt.rev !== item.rev); // locked, with changes here that nobody can send any more
  const reopen = Boolean(item) && !item.closed && ['sent', 'discarded'].includes(item.status) && Boolean(listedNow) && L.assignedCodesChanged(R, listedNow);
  const check = R.assigned.changed && !ASG.ballotDone(item, out); // the ballot on the page went as it is: nothing to check
  const sent = Boolean(item) && !reopen && !check && ((item.status === 'sent' && Boolean(item.receipt) && !edited) || (item.status === 'moved' && !left));
  const needed = out.err ? L.ballotStillNeeded(R.ballot, { range: ptsRuleNow(), format: FMT() }).needed : [];
  const missing = needed.length ? 'Still needed: ' + needed.join(', ').replace('RFD', 'reason') + '.' : out.err || '';
  const said = ASG.itemLine(item, R.assigned.listSeq);
  const text = reopen ? ASG.TEXT.changedAfter : check && ASG.changedLineShows(item, R.assigned.listSeq) ? ASG.TEXT.roundChanged // never over the server's own text
    : left ? ASG.TEXT.notSentChanges : final || !edited || item.status === 'discarded' ? said || missing : missing || (['sent', 'waiting', 'sending'].includes(item.status) ? ASG.TEXT.notSentChanges : said);
  if (line.textContent !== text) line.textContent = text;
  const focus = document.activeElement;
  btn.textContent = item && item.receipt ? ASG.TEXT.fix : ASG.TEXT.submit;
  btn.disabled = final; btn.hidden = sent || reopen || left; head.hidden = !sent; after.hidden = !sent && !reopen;
  const go = document.getElementById('asg-go-next'), rounds = asgClient.rounds(), listed = rounds && R.assigned.meetId === asgMeet();
  go.textContent = reopen || listed && !ASG.nextRound(rounds, (r) => asgClient.itemOf(asgMeet(), r.panelId), Date.now(), asgUsable).next ? ASG.TEXT.myRounds : ASG.TEXT.nextRound;
  document.getElementById('asg-change').hidden = final || reopen;
  if (sent && focus === btn) go.focus();
}

function renderAssigned() {
  const rfd = document.getElementById('b-rfd'), field = rfd && rfd.closest('.b-field');
  let note = document.getElementById('asg-codes-note');
  if (R.assigned && field && !note) { note = document.createElement('p'); note.id = 'asg-codes-note'; note.className = 'warn'; note.textContent = ASG_CODES; field.before(note); }
  if (!R.assigned && note) note.remove();
  const save = document.getElementById('b-save');
  if (save) save.hidden = Boolean(R.assigned); // an assigned round never goes into the local History
  // The teams of an assigned round are the organiser's: the team codes cannot be typed over, and Paste and Swap are
  // gone (the ballot names the server's codes; a change comes only from My rounds).
  for (const el of document.querySelectorAll('[data-bind="aff.team"], [data-bind="neg.team"]')) el.readOnly = Boolean(R.assigned);
  // So is a partner's name that the organiser gives: the ballot goes by their order.
  for (const side of ['aff', 'neg']) [0, 1].forEach((i) => { for (const el of document.querySelectorAll(`[data-bind="${side}.d${i + 1}"]`)) el.readOnly = L.nameFixed(R, side, i); });
  const paste = document.getElementById('paste-round');
  if (paste) paste.style.display = R.assigned ? 'none' : '';
  // An assigned round is kept, so with one open the button says nothing about clearing. An ordinary round keeps its words.
  const fresh = document.getElementById('new-round'), words = R.assigned ? 'New round' : 'New round (clear all)';
  if (fresh && fresh.textContent !== words) fresh.textContent = words;
  if (!asgOn) return;
  const pill = document.getElementById('asg-pill');
  if (pill && !asgClient.shown()) pill.remove();
  if (!pill && asgClient.shown()) {
    const b = document.createElement('button');
    b.className = 'clock-chip asg-pill-btn'; b.id = 'asg-pill'; b.type = 'button'; b.textContent = ASG.TEXT.myRounds;
    const at = document.getElementById('signin-link');
    if (at) at.before(b);
  }
  asgDrawPlace(); asgDrawBar();
}

if (asgOn) asgFreeBarWhileTyping();
if (asgOn) document.getElementById('pts-body').addEventListener('focusout', (e) => { if (e.relatedTarget && e.relatedTarget.id === 'asg-submit') return; setTimeout(() => { if (R.assigned && !asgInPoints() && asgTakePlace()) renderAssigned(); }, 0); }); // not under a press on Submit: that press takes the names itself
// A finger or the mouse is down on Submit, or was a moment ago (a click comes after pointerup): the lines around it wait (js/decide.js drawBallotCheck).
if (asgOn) document.addEventListener('pointerdown', (e) => { asgPressAt = R.assigned && e.target.closest && e.target.closest('#asg-submit') ? Infinity : 0; }, true);
if (asgOn) for (const type of ['pointerup', 'pointercancel']) document.addEventListener(type, () => { if (asgPressAt) asgPressAt = Date.now(); }, true);
if (asgOn) window.addEventListener('pagehide', () => { if (R.assigned) asgTakePlace(true); }); // names that wait would be forgotten, and offline no list brings them again
if (asgOn) for (const type of ['pointerdown', 'keydown']) window.addEventListener(type, () => { if (R.assigned) asgSeen = asgNames(); }, true);
asgReady = true; // every const above is set: the hooks may run now
if (asgOn) {
  document.addEventListener('click', (e) => {
    const t = e.target && e.target.closest ? e.target : null;
    if (!t) return;
    if (t.closest('#asg-pill')) { asgClient.dropOther(); return openAssignedSheet(); } // a meet still looked up does not replace this list
    const go = t.closest('#asg-submit');
    if (go) return go.hidden ? undefined : asgSubmit(); // hidden: the answer came during the press, so the ballot is in
    if (t.closest('#asg-go-next')) { asgClient.dropOther(); return openAssignedSheet(); } // the list is asked for again: the next round may have moved
    if (t.closest('#asg-change')) { const title = document.getElementById('ballot-title'); title.tabIndex = -1; title.focus({ preventScroll: true }); title.scrollIntoView({ block: 'center' }); return; } // never the winner: an arrow key there picks the other side
    if (!t.closest('#asg-card')) return;
    const open = t.closest('[data-asg-open]'), act = t.closest('[data-asg]');
    const a = act && act.dataset.asg;
    if (open) asgOpenRound(open.dataset.asgOpen);
    else if (a === 'reload') asgClient.checkAgain();
    else if (a === 'accept') asgClient.accept();
    else if (a === 'checkin') asgClient.checkIn();
    else if (a === 'continue') asgClient.continueLink();
    else if (a === 'renew') asgClient.renewLink();
    else if (a === 'copy') asgClient.copyLink();
    else if (a === 'another') { asgPasteOpen = !asgPasteOpen; drawAssignedSheet(); const f = document.getElementById('asg-paste'); if (f) f.focus(); }
    else if (a === 'paste') asgUsePasted();
    else if (a === 'alerts') asgClient.turnOnAlerts();
    else if (a === 'other') asgClient.openOther();
    else if (a === 'close' && asgDlg) asgDlg.close(); // the dialog's onClose drops the link
  });
}
// A new link is taken first: the sweep may load the page again, and the link would be lost.
const asgBoot = window.TabulaLinkBoot ? window.TabulaLinkBoot.take() : null;
const asgBootLink = typeof asgBoot === 'string' && ASG.hashHasLink(asgBoot);
if (asgBootLink) asgTakeLink(asgBoot);
// With the switch on or off: copies the device must no longer keep go at every page start (before any call). A failure
// here never stops the page (the next start sweeps again).
try { asgSweep(); } catch {}
if (asgOn) asgClient.start(); // each page start: meets not yet registered with this session and push token (every held meet once a day)
if (!asgBootLink) asgTakeLink(asgBoot);
// The page loaded again because the round went while the server said "free to go": My rounds opens and asks again.
if (tabStore.get(ASG_FREE, null)) { tabStore.del(ASG_FREE); if (!asgBootLink && asgMeet()) openAssignedSheet(); }
window.addEventListener('hashchange', () => asgTakeLink()); // a link opened while the page is open leaves the address too; leaving the link page drops the token
renderAssigned();
if (!resetting && tabStore.get(ASG_PUT, null)) { // resetting: the sweep above just put it away, and the page loads again
  tabStore.del(ASG_PUT);
  toast(ASG.TEXT.putAway, { key: 'assigned-put', stay: true });
}
