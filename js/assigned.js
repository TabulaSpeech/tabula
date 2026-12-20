// Assigned rounds: "My rounds" from the organiser of a meet, and "Submit to organiser" on the ballot. The shared rules
// (the link, the round list, the status and the outbox) are core/assigned.js; the Debate fields are logic/assigned.js.
// The switch is the assignedRounds flag (logic/flags.js), off by default. While it is off, this file adds nothing to
// the page and calls nothing; it only takes a one-time link out of the address, so the token never stays there.
// On an assigned round the page has no AI and no transcription (js/caps.js), no "Send to both sides" (js/judging.js)
// and no coach feedback (js/practice-feedback.js). In Debate the record control is the Transcribe control, so it is
// hidden on every assigned round, whether or not the round allows recording (R.assigned.recordingAllowed keeps the
// round's answer for later).
// One part of the page code (see app.js for the load order). The parts are classic scripts that share one global
// scope, so a part can use what any part declares; code that runs at load only uses parts that load before it.
'use strict';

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
const ASG_STAYS = 'An assigned round stays on this device. It is not saved to a file.';
const ASG_CODES = 'Use entry codes, not names.'; // the fixed reminder above the RFD and the comments
let asgRounds = null; // the parsed list, or null before the first answer
let asgStatement = null; // the statement the server sent to accept first ({ version, text }), or null
let asgMsg = ''; // a problem, shown as a warning
let asgNote = ''; // a plain note ("You are checked in.")
let asgBusy = false;
let asgDlg = null;

const asgMeet = () => { const m = store.get(ASG_MEET, null); return m && ASG.meetIdOk(m.meetId) ? m.meetId : null; };
const asgToken = (meetId) => { const all = store.get(ASG_DEVICE, null) || {}; return ASG.tokenOk(all[meetId]) ? all[meetId] : ''; };
// The outbox is made with the switch on or off: with it off it never sends (no flush, no listener), and only the
// sweep below deletes copies the device must no longer keep.
const asgOutbox = ASG.createOutbox({
  store, key: ASG_OUTBOX, meetsKey: ASG_MEETS, fetch: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(15000) }), now: () => Date.now(),
  deviceToken: asgToken, online: () => navigator.onLine !== false, random: Math.random,
  setTimer: (fn, ms) => setTimeout(fn, ms), clearTimer: (id) => clearTimeout(id),
  newId: () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2)),
  changed: () => { renderAssigned(); if (asgDlg) drawAssignedSheet(); },
  // A ballot the device no longer keeps (lock + receipt, or 2 days after the meet): every copy of its round goes too.
  dropped: () => asgSweep(),
  // One page sends at a time (two open pages share the outbox). A browser with no Web Locks sends from each page alone.
  lock: (fn) => (navigator.locks ? navigator.locks.request('tabula-assigned-outbox', fn) : fn()),
});

// ---------- local copies end ----------
// Deletes every copy of an assigned round the device must no longer keep (core/assigned.js isGone: lock + receipt, or 2
// days after the meet): kept rounds and their docs, and the open round (then the page reloads into a new round). For
// a meet that ended 2 days ago, its token, its statement answer and the meet itself go too.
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
  for (const meetId of asgOutbox.meetsOver()) {
    for (const key of [ASG_DEVICE, ASG_ACCEPTED]) { const all = store.get(key, null) || {}; if (meetId in all) { delete all[meetId]; store.set(key, all); } }
    if (asgMeet() === meetId) store.del(ASG_MEET);
  }
  if (gone(R.assigned) && !resetting) {
    resetting = true; stopAll();
    const oldId = R.id;
    R = freshRound(R);
    save();
    docStore.clearRound(oldId).finally(() => location.reload());
  }
}

// A backup holds no assigned round: the open round's key is left out when it is assigned, and so are the docs of the
// open assigned round and of every kept one. js/decide.js downloadBackup calls this. -> { storage, docs }
function asgBackupParts(storage, docs) {
  const out = { ...storage };
  const ids = new Set(Object.values(store.get(ASG_DRAFTS, null) || {}).map((r) => r && r.id).filter(Boolean));
  try { const r = JSON.parse(out[STORE] || 'null'); if (r && r.assigned) { delete out[STORE]; ids.add(r.id); } } catch {}
  return { storage: out, docs: (docs || []).filter((d) => !ids.has(d.roundId)) };
}

// ---------- the one-time link ----------
// #/meet/<meet id>/link/<token>: out of the address first, then exchanged once for a device token.
async function asgTakeLink() {
  if (!ASG.hashHasLink(location.hash)) return;
  const link = ASG.linkFromHash(location.hash);
  history.replaceState(null, '', location.pathname + location.search);
  if (!asgOn || !link) return;
  store.set(ASG_MEET, { meetId: link.meetId });
  const req = ASG.deviceRequest(link.meetId, link.token);
  let status = 0, body = null;
  try { const res = await fetch(req.url, { ...req.init, signal: AbortSignal.timeout(15000) }); status = res.status; body = await res.json().catch(() => null); } catch { status = 0; }
  const out = ASG.deviceOutcome(status, body);
  const token = out.token || null;
  if (token) { store.set(ASG_DEVICE, { ...(store.get(ASG_DEVICE, null) || {}), [link.meetId]: token }); asgPush.run(); toast('You are signed in to this meet on this device.'); }
  else toast(out.text || (out.offline ? 'Could not reach the server. Open the link again when you are online.' : 'This link does not work any more. Ask the organiser for a new link.'), { kind: 'error', key: 'assigned' });
  renderAssigned();
  if (token) openAssignedSheet();
}

// ---------- My rounds ----------
async function asgLoad() {
  const meetId = asgMeet();
  if (!meetId || asgBusy) return;
  asgBusy = true; asgMsg = ''; asgNote = ''; if (asgDlg) drawAssignedSheet();
  const req = ASG.roundsRequest(meetId, asgToken(meetId));
  let status = 0, body = null;
  try { const res = await fetch(req.url, { ...req.init, signal: AbortSignal.timeout(15000) }); status = res.status; body = await res.json().catch(() => null); } catch { status = 0; }
  asgBusy = false;
  const accepted = (store.get(ASG_ACCEPTED, null) || {})[meetId] || '';
  const out = ASG.roundsOutcome(status, body, { accepted, fallback: { ...L.DEFAULT_PTS_RANGE, step: 0.1 } });
  asgStatement = out.state === 'accept' ? out.statement : null;
  if (out.state === 'rounds') {
    asgRounds = out.rounds;
    asgOutbox.setMeetEnd(meetId, out.meetEnds);
    asgOutbox.prune(meetId, out.rounds.filter((r) => r.state === 'locked').map((r) => r.panelId));
    asgOutbox.expire();
  } else if (out.state === 'error') asgMsg = out.reason === 'schema' ? ASG.TEXT.schema : out.reason === 'signin' ? ASG.TEXT.signin : 'Could not load your rounds. Check your connection and try again.';
  if (asgDlg) drawAssignedSheet();
}

// The judge accepts the server's statement for this meet: the app posts back its version, then loads the rounds.
async function asgAccept() {
  const meetId = asgMeet(), st = asgStatement;
  if (!meetId || !st || asgBusy) return;
  asgBusy = true; asgMsg = ''; drawAssignedSheet();
  const req = ASG.acceptRequest(meetId, st.version, asgToken(meetId));
  let status = 0, body = null;
  try { const res = await fetch(req.url, { ...req.init, signal: AbortSignal.timeout(15000) }); status = res.status; body = await res.json().catch(() => null); } catch { status = 0; }
  asgBusy = false;
  const out = ASG.acceptOutcome(status, body);
  if (out === 'ok') { store.set(ASG_ACCEPTED, { ...(store.get(ASG_ACCEPTED, null) || {}), [meetId]: st.version }); asgStatement = null; asgLoad(); }
  else if (out === 'changed') { asgStatement = null; asgLoad(); } // the statement changed: load the new one
  else { asgMsg = out.text || (out === 'offline' ? 'Could not reach the server. Check your connection and try again.' : out === 'signin' ? ASG.TEXT.signin : ASG.TEXT.notAccepted); drawAssignedSheet(); }
}

// Self check-in for the meet. A refusal shows the server's own text.
async function asgCheckIn() {
  const meetId = asgMeet();
  if (!meetId || asgBusy) return;
  asgBusy = true; asgMsg = ''; drawAssignedSheet();
  const req = ASG.checkInRequest(meetId, asgToken(meetId));
  let status = 0, body = null;
  try { const res = await fetch(req.url, { ...req.init, signal: AbortSignal.timeout(15000) }); status = res.status; body = await res.json().catch(() => null); } catch { status = 0; }
  asgBusy = false;
  const out = ASG.checkInOutcome(status, body);
  asgNote = out === 'ok' ? 'You are checked in.' : '';
  asgMsg = out === 'ok' ? '' : out.text || (out === 'offline' ? 'Could not reach the server. Check your connection and try again.' : out === 'signin' ? ASG.TEXT.signin : 'Could not check in. Try again.');
  drawAssignedSheet();
}

// Push is registered again, with the session, for every meet this device knows (core/assigned.js createPushSync): at
// each page start, after a link exchange, and when the signed-in state changes (js/account.js applyProfile calls
// asgAccountChanged on every sign-in and sign-out). The server reads the session on each call; the app keeps none.
const asgPush = ASG.createPushSync({ meets: () => [asgMeet(), ...Object.keys(store.get(ASG_DEVICE, null) || {})].filter(Boolean), token: asgToken,
  fetch: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(15000) }) });
let asgSignedIn = Boolean(acctProfile); // as the page started (the cached profile)
function asgAccountChanged(profile) {
  const now = Boolean(profile);
  if (now === asgSignedIn) return; // a profile refresh or a paradigm save is not a sign-in change
  asgSignedIn = now;
  if (asgOn) asgPush.run();
}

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

function asgSheetHtml() {
  const head = '<h2 id="asg-title">My rounds</h2><button class="iconbtn ask-x" type="button" data-asg="close" aria-label="Close">×</button>';
  const msg = (asgMsg ? `<p class="warn" role="alert" data-asg-msg>${escapeHtml(asgMsg)}</p>` : '') + (asgNote ? `<p class="muted" role="status" data-asg-note>${escapeHtml(asgNote)}</p>` : '');
  // The statement comes from the server as plain text; it is shown as text, never as HTML.
  if (asgStatement) return head + msg + `<div class="asg-statement" data-asg-statement>${escapeHtml(asgStatement.text).replace(/\n/g, '<br>')}</div>`
    + `<div class="ask-btns"><button class="b" type="button" data-asg="close">Not now</button><button class="b primary" type="button" data-asg="accept"${asgBusy ? ' disabled' : ''}>Accept</button></div>`;
  const list = asgRounds == null ? `<p class="muted" role="status">${asgBusy ? 'Loading your rounds…' : ''}</p>`
    : asgRounds.length ? `<ul class="asg-list">${asgRounds.map((r) => asgRowHtml(r, Date.now())).join('')}</ul>` : '<p class="muted">The organiser has not assigned you a round yet.</p>';
  return head + msg + list + `<div class="ask-btns"><button class="b" type="button" data-asg="checkin"${asgBusy ? ' disabled' : ''}>Check in</button><button class="b" type="button" data-asg="reload"${asgBusy ? ' disabled' : ''}>Check again</button><button class="b" type="button" data-asg="close">Close</button></div>`;
}
function drawAssignedSheet() { const card = document.getElementById('asg-card'); if (card) card.innerHTML = asgSheetHtml(); }

function openAssignedSheet() {
  if (!asgOn || !asgMeet()) return;
  let wrap = document.getElementById('asg-sheet');
  if (!wrap) {
    wrap = document.createElement('div');
    wrap.id = 'asg-sheet'; wrap.className = 'overlay ask'; wrap.hidden = true;
    wrap.innerHTML = '<div class="overlay-card ask-card asg-card" id="asg-card" role="dialog" aria-modal="true" aria-labelledby="asg-title"></div>';
    document.body.append(wrap);
    asgDlg = modalDialog(wrap, document.getElementById('asg-card'), { name: 'assigned', rank: 85 });
  }
  drawAssignedSheet();
  asgDlg.open(document.querySelector('#asg-card [data-asg="close"]'));
  asgLoad();
}

// Keeps the open assigned round on the device (all of it: flow, ballot, notes; its docs stay too), so opening another
// round or starting a new one never loses it. Returns true when it kept one. js/core.js startNewRound calls this too.
function asgKeepRound() {
  if (!R.assigned) return false;
  const drafts = store.get(ASG_DRAFTS, null) || {};
  drafts[R.assigned.panelId] = { ...R, run: null, prepRun: null };
  return store.set(ASG_DRAFTS, drafts) !== false;
}

// Opens an assigned round into the normal judging screen: the kept round when there is one, else a new one.
async function asgOpenRound(panelId) {
  const r = (asgRounds || []).find((x) => x.panelId === panelId);
  const fmt = r && L.assignedFormat(r);
  if (!r || !fmt) return;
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

// The header pill (with a meet) and, on an assigned round, the Submit button and its status line. The rules of an
// assigned round (the codes reminder, no Save to History) hold even if the switch is turned off later.
function renderAssigned() {
  const rfd = document.getElementById('b-rfd'), field = rfd && rfd.closest('.b-field');
  let note = document.getElementById('asg-codes-note');
  if (R.assigned && field && !note) { note = document.createElement('p'); note.id = 'asg-codes-note'; note.className = 'warn'; note.textContent = ASG_CODES; field.before(note); }
  if (!R.assigned && note) note.remove();
  const save = document.getElementById('b-save');
  if (save) save.hidden = Boolean(R.assigned); // an assigned round never goes into the local History
  if (!asgOn) return;
  const pill = document.getElementById('asg-pill');
  if (asgMeet() && !pill) {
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

if (asgOn) {
  document.addEventListener('click', (e) => {
    const t = e.target && e.target.closest ? e.target : null;
    if (!t) return;
    if (t.closest('#asg-pill')) return openAssignedSheet();
    if (t.closest('#asg-submit')) return asgSubmit();
    if (!t.closest('#asg-card')) return;
    const open = t.closest('[data-asg-open]'), act = t.closest('[data-asg]');
    if (open) asgOpenRound(open.dataset.asgOpen);
    else if (act && act.dataset.asg === 'reload') asgLoad();
    else if (act && act.dataset.asg === 'accept') asgAccept();
    else if (act && act.dataset.asg === 'checkin') asgCheckIn();
    else if (act && act.dataset.asg === 'close' && asgDlg) asgDlg.close();
  });
  window.addEventListener('online', () => asgOutbox.online());
  asgOutbox.flush();
  asgPush.run(); // each page start: a sign-in or sign-out comes back to the page as a new start
}
asgSweep(); // with the switch on or off: copies the device must no longer keep go at every page start
asgTakeLink();
window.addEventListener('hashchange', asgTakeLink); // a link opened while the page is open leaves the address too
renderAssigned();
