// "Judging for" at round start (as the server defines it): a signed-in judge who
// belongs to a school picks whose AI policy and credits apply to the round, or "Just me". The choice is R.programId,
// sent as programId on hosted AI calls (L.hostedAiBody). The profile comes from js/account.js, which calls syncJudging.
// One part of the page code (see app.js for the load order). The parts are classic scripts that share one global
// scope, so a part can use what any part declares; code that runs at load only uses parts that load before it.
'use strict';

// The judge's last choice on this device (a program id, or null for "Just me").
const JUDGING_KEY = 'tabula.judgingFor.v1';

// Home can select the next round. An already saved round keeps its own school.
let requestedJudging = typeof location === 'undefined' ? null : new URL(location.href).searchParams.get('program');
const restoredLaunchRound = typeof storedRound !== 'undefined' && Boolean(storedRound);
function applyLaunchJudging(round, profile) {
  if (requestedJudging === null || !profile || L.schoolFixed(round)) return false;
  const { wanted, valid } = L.launchJudging(requestedJudging, profile);
  if (!valid) return false;
  round.programId = wanted; round.programKnown = true; round.programAt = choiceTime(round);
  store.set(JUDGING_KEY, wanted);
  requestedJudging = null;
  const clean = new URL(location.href); clean.searchParams.delete('program');
  history.replaceState(null, '', clean.href);
  return true;
}
function syncJudging(profile) {
  if (requestedJudging !== null) {
    if (!restoredLaunchRound && applyLaunchJudging(R, profile)) return;
    Object.assign(R, L.roundSchoolFields(R, R.programId, profile, roundHasWork(R)));
    return;
  }
  Object.assign(R, L.roundSchoolFields(R, store.get(JUDGING_KEY, null), profile, roundHasWork(R)));
}
// The round has flow, transcript or ballot text; names and clocks alone do not count.
const hasWords = (v) => (v && typeof v === 'object' ? Object.values(v).some(hasWords) : typeof v === 'number' || Boolean(typeof v === 'string' && v.trim()));
const roundHasWork = (r) => hasWords(r.ballot) || !L.isRoundEmpty({ ...r, tournament: '', roundName: '', aff: null, neg: null, timeLeft: {} });
// Another tab saved this round (js/clock.js). The newest choice of "Judging for" counts; with the same choice, the tab
// that ran the clock. An ended round stays ended.
const SCHOOL_FIELDS = ['programId', 'programKnown', 'programAt', 'programFixed', 'schoolEnded'];
function takeSchool(saved, clockNewer) {
  const ours = R.programAt || 0, theirs = saved.programAt || 0, was = R.programId, could = schoolAllowsAI();
  if (theirs < ours || (R.schoolEnded && !saved.schoolEnded)) keepSchoolSoon(); // that tab did not have it, or runs an older version
  if (theirs > ours || (theirs === ours && clockNewer)) {
    R.programId = saved.programId || null; R.programKnown = saved.programKnown === true; R.programAt = theirs; R.programFixed = saved.programFixed === true;
  }
  if (saved.schoolEnded === true) R.schoolEnded = true;
  if (R.programId !== was || schoolAllowsAI() !== could) refreshCaps(R.programId); // it closes AI first where there is none
  renderJudging();
}
// An older version can save twice in a row, so this waits a moment: the second save must not be written over.
let keepTimer = 0;
function keepSchoolSoon() { keepTimer ||= setTimeout(keepSchool, 500); }
if (typeof addEventListener === 'function') addEventListener('pagehide', () => { if (keepTimer) keepSchool(); });
// Puts this tab's school in the saved round and leaves the rest of it: the other tab may have the newest words.
function keepSchool() {
  clearTimeout(keepTimer); keepTimer = 0;
  const saved = store.get(STORE, null);
  if (!saved || saved.id !== R.id) return;
  const ended = R.schoolEnded === true || saved.schoolEnded === true;
  store.set(STORE, { ...saved, ...Object.fromEntries(SCHOOL_FIELDS.map((k) => [k, R[k]])), schoolEnded: ended });
}
// Later than the choice before it, also when the device clock was set back.
const choiceTime = (round) => Math.max(Date.now(), (round.programAt || 0) + 1);
// Whose rules this round has now (L.roundSchool). AI is on only for 'own' and 'school' (js/caps.js).
let schoolRefused = null; // the school the server said this person is not in, until it says yes or the person changes
const schoolNow = () => L.roundSchool(R, acctProfile, schoolRefused);
const schoolAllowsAI = () => ['own', 'school'].includes(schoolNow());
// The note under "Judging for" after Home opened Debate with ?program= (L.launchJudgingNote has the rules).
// Text only: which round uses the choice stays with syncJudging and applyLaunchJudging.
function renderLaunchJudging() {
  const text = L.launchJudgingNote(requestedJudging, acctProfile, R);
  document.querySelectorAll('[data-judging-launch]').forEach((p) => { p.textContent = text; p.hidden = !text; });
}

function renderJudging() {
  const opts = L.judgingOptions(acctProfile);
  const state = schoolNow(), open = schoolOpen(), foreign = (state === 'notMember' && !open) || state === 'ended';
  const locked = L.schoolFixed(R) && !open;
  document.querySelectorAll('[data-judging-row]').forEach((row) => {
    row.hidden = !opts.length && !foreign;
    row.querySelector('select').hidden = foreign; // no choice to show: the line below says why
    row.querySelector('[data-judging-set]').hidden = !open;
  });
  renderLaunchJudging();
  renderPracticeSlot();
  const say = (text) => document.querySelectorAll('[data-judging-help]').forEach((p) => { if (p.textContent !== text) p.textContent = text; }); // a live region: only new words
  if (foreign) say(state === 'ended' ? L.HOSTED_TEXT.schoolRound : 'This round is for a school that is not on this account, so AI is not available in it.');
  if (!opts.length || foreign) return;
  const name = (acctProfile.programs.find((p) => p.id === R.programId) || {}).name;
  const help = open ? 'Choose who you judge this round for. Until then AI is not available in it.' : locked
    ? 'Set for this round. Start a new round to change it.'
    : (name ? name + "'s rules and credits apply to this round." : 'Your own rules and credits apply to this round.') + ' Pick before the first speech.';
  document.querySelectorAll('select[data-judging]').forEach((sel) => {
    const picked = open && opts.some((o) => o.value === sel.value) && sel.options[0]?.value === '?' ? sel.value : '?'; // not set yet: it stays through a redraw
    sel.innerHTML = (open ? '<option value="?" disabled>Choose…</option>' : '') + opts.map((o) => `<option value="${escapeHtml(o.value)}">${escapeHtml(o.label)}</option>`).join('');
    sel.value = open ? picked : R.programId || '';
    sel.disabled = locked;
  });
  say(help);
}
document.addEventListener('change', (e) => {
  if (!e.target.matches || !e.target.matches('select[data-judging]')) return;
  if (schoolOpen()) return; // one arrow key changes a closed list, so this choice waits for its button
  if (L.schoolFixed(R)) { renderJudging(); return; } // a speech already ran; the round keeps its school
  chooseJudging(e.target.value);
});
document.addEventListener('click', (e) => {
  const btn = e.target.closest && e.target.closest('[data-judging-set]');
  if (!btn || !schoolOpen()) return;
  const row = btn.closest('[data-judging-row]'), sel = row.querySelector('select');
  if (sel.value === '?') { sel.focus(); return; }
  chooseJudging(sel.value);
  row.querySelector('[data-judging-help]').focus(); // the button is gone; not the list: an arrow key there changes the school
});
// The judge has to choose: the school is not known, or the server refused the judge's own choice before the first speech.
const schoolOpen = () => schoolNow() === 'unknown' || (schoolNow() === 'notMember' && !L.schoolFixed(R) && L.roundSchool(R, acctProfile) === 'school');
function chooseJudging(value) {
  R.programId = L.judgingFor(value, acctProfile); R.programKnown = true; R.programAt = choiceTime(R); schoolRefused = null;
  store.set(JUDGING_KEY, R.programId); save();
  renderJudging();
  refreshCaps(R.programId); // the school's AI policy for this round (js/caps.js)
}
// The server says the judge is not in that school (403 not_member). The round has no AI and keeps its school. Before the
// first speech the judge can choose again; it never becomes "Just me" by itself.
function dropJudging(programId) { schoolRefused = programId; renderJudging(); }

// ----- Practice slot: the send sheet on the Ballot -----
// Two switches. The host switch is on only on the test build's host (debate.tabulaspeech.dev), told apart by the same
// hostname check js/flow.js and js/help.js use for staging links; there every team may send. On any other host a team
// may send only when the server's profile marks it practiceSend (slotTeamOn). Missing, false, signed out, or no fresh
// profile: off, nothing below shows or is called.
const PRACTICE_SLOT_ON = typeof location !== 'undefined' && String(location.hostname || '').toLowerCase().endsWith('.tabulaspeech.dev');
const SLOT_THEMES = [
  ['too_fast', 'Too fast'], ['no_signposting', 'No signposting'], ['time_use', 'Time use'], ['dropped_args', 'Dropped arguments'],
  ['no_warrants', 'No warrants'], ['new_in_rebuttals', 'New in rebuttals'], ['weak_weighing', 'Weak weighing'],
  ['no_ballot_story', 'No ballot story'], ['evidence_quality', 'Evidence quality'], ['evidence_comparison', 'Evidence comparison'],
  ['too_much_last_speech', 'Too much in the last speech'], ['theory_and_t', 'Theory and T'], ['kritik_debate', 'Kritik debate'],
  ['cp_and_perms', 'Counterplans and perms'], ['judge_adaptation', 'Judge adaptation'], ['cx_use', 'Use of cross-ex'],
  ['conduct', 'Conduct'], ['prep_and_docs', 'Prep and docs'], ['strong', 'Strong work'],
];
const SLOT_MAX_THEMES = 4;
const SLOT_RFD_MAX = 10000;
const freshSlot = () => ({ code: '', round: null, count: null, pts: {}, from: {}, themes: {}, showName: false, msg: '', busy: false, sent: null });
let slot = freshSlot();
let slotDlg = null;

// The judge is signed in.
function slotSignedIn() { return Boolean(acctProfile); }
// A team the judge may send for: every team on the test build's host, else only one the profile marks practiceSend.
function slotTeamOn(p) { return PRACTICE_SLOT_ON || Boolean(p && p.practiceSend === true); }
// The judge's teams that may send now (none when signed out).
function slotTeams() { return slotSignedIn() ? acctProfile.programs.filter(slotTeamOn) : []; }
// Shown only while the judge is signed in and judging for a team, and the switch is on for that team.
function slotShown() {
  // An assigned round (js/assigned.js) carries meet_id and panel_id: it goes only to the organiser, so neither practice
  // button shows ("Send to students" in the bar, "Send to both sides" in the sheet).
  if (R.meet_id || R.panel_id || R.assigned) return false;
  if (schoolRefused && schoolRefused === R.programId) return false; // the server said the judge is not in it
  return slotSignedIn() && Boolean(R.programId) && slotTeamOn(acctProfile.programs.find((p) => p.id === R.programId));
}
// A "Just me" round never gets the send button; once the round is set (after the first speech) and the judge has a
// team the switch is on for, this says why, in its place. Before that the picker can still change it; with no such
// team there is nothing to send to.
function slotJustMe() { return !(R.meet_id || R.panel_id || R.assigned) && slotSignedIn() && !R.programId && R.programKnown !== false && L.judgingLocked(R) && slotTeams().length > 0; }

// The one adapter for the two network calls. -> { status, body } (status 0 when the server could not be reached).
async function slotCall(path, body) {
  try {
    const res = await fetch('/api/v1/practice/slots/' + path, {
      method: 'POST', credentials: 'same-origin', referrerPolicy: 'strict-origin', cache: 'no-store',
      headers: { 'content-type': 'application/json', 'X-Tabula': '1' }, body: JSON.stringify({ programId: R.programId, ...body }), signal: AbortSignal.timeout(15000),
    });
    if (res.status === 401) { clearCaps(); refreshCaps(R.programId); } // signed out: AI is off now, and the page asks again
    return { status: res.status, body: await res.json().catch(() => null) };
  } catch { return { status: 0, body: null }; }
}

function slotErrorText(status, body) {
  const code = body && body.error;
  if (status === 404) return 'No round has that code. Check the round code and try again.';
  if (status === 429) return 'Too many tries. Wait a few minutes, then try again.';
  if (status === 409) return 'This round already has a ballot. Nothing was sent.';
  if (status === 403 && code === 'not_your_round') return 'This round code is for a different judge.';
  if (status === 401) return 'You are signed out. Sign in, then try again.';
  if (status === 403 && code === 'team_data_not_enabled') return 'Team saving is not on for this team yet. Nothing was sent.';
  if (status === 403) return 'You cannot send for this team. Ask its coach. Nothing was sent.';
  if (status === 400) return 'Tabula could not send this. Check the points (0 to 30), at most 4 themes each, and the reason for decision.';
  if (status === 0) return 'Could not reach the server. Check your connection and try again. Nothing was sent.';
  return 'Something went wrong. Nothing was sent. Try again in a minute.';
}

// How many debaters get the ballot, as { n, of }. The one adapter for the open reply: the server's ballotCount (with
// debaterCount) when it sends them, else a count of getsBallot. The sheet shows only this count, never who is in or out.
// A null ballotCount means "the count is not given": n is null, and the sheet shows no number. An absent one is an older server.
function slotBallotCount(round) {
  const all = [...round.aff, ...round.neg];
  const whole = (v) => Number.isInteger(v) && v >= 0;
  const of = whole(round.debaterCount) ? round.debaterCount : all.length;
  if (round.ballotCount === null) return { n: null, of };
  // A student who left the team (id null) is still in the room size but never gets the ballot.
  const n = whole(round.ballotCount) ? round.ballotCount : all.filter((s) => s.id !== null && s.getsBallot === true).length;
  return { n: Math.min(n, of), of };
}
// How many got the ballot, from the ballot reply: the server's sentCount when present, else the length of sentTo.
// null means "the count is not given", and stays null.
const slotSentCount = (b) => (b.sentCount === null ? null : Number.isInteger(b.sentCount) && b.sentCount >= 0 ? b.sentCount : Array.isArray(b.sentTo) ? b.sentTo.length : 0);
// The round as the sheet keeps it: ids and names to score by, with no per-debater ballot mark.
const slotKeepRound = (r) => ({ id: r.id, aff: r.aff.map((s) => ({ id: s.id, name: s.name })), neg: r.neg.map((s) => ({ id: s.id, name: s.name })) });

const slotStudents = () => (slot.round ? [...slot.round.aff, ...slot.round.neg] : []);

// The ballot's points for each student, so the judge does not type them twice: a student gets the points of the speaker
// on their side whose Round setup name matches; speakers with no name go in order when the counts match. A typed name
// that matches no student is never guessed. The judge can change any.
function slotPrefillPoints() {
  const pts = (R.ballot && R.ballot.pts) || {};
  for (const side of ['aff', 'neg']) {
    const speakers = FMT().speakers.filter((sp) => sp.side === side);
    const students = slot.round[side].filter((st) => st.id !== null); // a student who left the team gets no points
    const key = (t) => String(t || '').trim().toLowerCase();
    const pairs = new Map();
    for (const st of students) {
      const sp = speakers.find((x) => key(L.speakerName(R, x)) && key(L.speakerName(R, x)) === key(st.name) && ![...pairs.values()].includes(x));
      if (sp) pairs.set(st, sp);
    }
    const restSt = students.filter((st) => !pairs.has(st)), restSp = speakers.filter((x) => ![...pairs.values()].includes(x) && !key(L.speakerName(R, x)));
    if (restSt.length === restSp.length) restSt.forEach((st, i) => pairs.set(st, restSp[i]));
    for (const [st, sp] of pairs) {
      const v = pts[sp.id];
      if (v !== undefined && v !== '' && v !== null) { slot.pts[st.id] = String(v); slot.from[st.id] = sp.label; }
    }
  }
}

// Picks or drops a theme for one student; at most 4.
function slotToggleTheme(userId, theme) {
  const cur = slot.themes[userId] || [];
  if (cur.includes(theme)) slot.themes[userId] = cur.filter((t) => t !== theme);
  else if (cur.length < SLOT_MAX_THEMES && SLOT_THEMES.some(([v]) => v === theme)) slot.themes[userId] = [...cur, theme];
}

// The ballot fields that leave the device, and nothing else. -> { body } or { err }.
function slotBallot() {
  const b = R.ballot || {};
  const winner = String(b.winner || '').toLowerCase();
  if (winner !== 'aff' && winner !== 'neg') return { err: 'Pick the winner on the ballot first.' };
  const rfd = String(b.rfd || '').trim();
  if (!rfd) return { err: 'Write a reason for decision on the ballot first.' };
  if (rfd.length > SLOT_RFD_MAX) return { err: 'The reason for decision is too long to send (10,000 characters at most).' };
  const ids = slotStudents().map((s) => s.id).filter((id) => id !== null); // a student who left the team is not in the ballot
  const points = {}, themes = {};
  for (const id of ids) {
    const raw = slot.pts[id];
    if (raw !== undefined && raw !== '') {
      const n = Number(raw);
      if (!Number.isFinite(n) || n < 0 || n > 30) return { err: 'Points must be from 0 to 30.' };
      points[id] = n;
    }
    if ((slot.themes[id] || []).length) themes[id] = slot.themes[id].slice(0, SLOT_MAX_THEMES);
  }
  return { body: { code: slot.code, winner, points, rfd, comments: { aff: String(b.affFb || ''), neg: String(b.negFb || '') }, themes, showName: slot.showName === true } };
}

function slotSheetHtml() {
  const team = ((acctProfile && acctProfile.programs.find((p) => p.id === R.programId)) || {}).name || '';
  const msg = slot.busy ? `<p id="slot-wait" role="status" tabindex="-1">${slot.round ? 'Sending the ballot…' : 'Opening the round…'}</p>`
    : slot.msg ? `<p class="warn" role="alert">${escapeHtml(slot.msg)}</p>` : '';
  const head = `<h2 id="slot-title">Send this ballot to the debaters</h2><button class="iconbtn ask-x" type="button" data-slot="no" aria-label="Close">×</button>
    <p class="muted">Judging for ${escapeHtml(team)}. Nothing is sent until you press Send.</p>`;
  if (slot.sent) return head + `<p role="status">${slot.sent.n === null ? 'Ballot sent.' : `Sent to ${slot.sent.n} of ${slot.sent.of} debaters.`}</p><div class="ask-btns"><button class="b primary" id="slot-done" type="button" data-slot="no">Done</button></div>`;
  const code = `<label for="slot-code">Round code</label><div class="row"><input id="slot-code" data-slot-code maxlength="2000" autocomplete="off" spellcheck="false" value="${escapeHtml(slot.code)}"${slot.round ? ' readonly' : ''}>
    <button class="b" type="button" data-slot="open"${slot.busy || slot.round ? ' disabled' : ''}>Open</button></div>`;
  if (!slot.round) return head + code + msg + `<div class="ask-btns"><button class="b" type="button" data-slot="no">Not now</button></div>`;
  // A student who left the team (id null) is one plain line: no points and no themes.
  const student = (s) => s.id === null ? `<p class="mt-2">${escapeHtml('No longer on the team')}</p>` : `<div class="mt-2" data-slot-student="${escapeHtml(s.id)}"><strong>${escapeHtml(s.name)}</strong>
    <label class="row">Points <input type="number" min="0" max="30" step="0.1" class="w-auto" data-slot-pts="${escapeHtml(s.id)}" value="${escapeHtml(slot.pts[s.id] ?? '')}">${slot.from[s.id] ? ` <span class="muted">from the ballot: ${escapeHtml(slot.from[s.id])}</span>` : ''}</label>
    <div class="row">${SLOT_THEMES.map(([v, label]) => { const on = (slot.themes[s.id] || []).includes(v); return `<button class="b small" type="button" id="${slotChipId(s.id, v)}" aria-pressed="${on}" data-slot-theme="${v}" data-slot-for="${escapeHtml(s.id)}">${escapeHtml(label)}</button>`; }).join('')}</div></div>`;
  const side = (label, list) => `<fieldset class="dlg-set mt-3" id="slot-${label.toLowerCase()}" tabindex="-1"><legend>${label}</legend>${list.map(student).join('')}</fieldset>`;
  return head + code + (slot.count.n === null ? '' : `<div id="slot-count" tabindex="-1"><p data-slot-count>${slot.count.n} of ${slot.count.of} debaters get this ballot.</p></div>`) + side('Aff', slot.round.aff) + side('Neg', slot.round.neg)
    + `<p class="muted">Pick 0 to 4 themes for each student.</p>`
    + `<p class="muted">Both sides see your reason for decision.</p>`
    + `<label class="row check-row mt-3"><input type="checkbox" data-slot-name${slot.showName ? ' checked' : ''}> Show my name</label>` + msg
    + `<div class="ask-btns"><button class="b" type="button" data-slot="no">Not now</button><button class="b primary" id="slot-send" type="button" data-slot="send"${slot.busy ? ' disabled' : ''}>Send to both sides</button></div>`;
}

const slotChipId = (userId, theme) => 'slot-th-' + slotStudents().findIndex((x) => x.id === userId) + '-' + theme;
// A chip press redraws the card; focus stays on the pressed chip.
function slotPickTheme(userId, theme) {
  slotToggleTheme(userId, theme); drawSlotSheet();
  const chip = document.getElementById(slotChipId(userId, theme));
  if (chip) chip.focus();
}

// The sheet is drawn as one piece, so the focus would be lost: focusId is the control or the line that gets it.
function drawSlotSheet(focusId) {
  const card = document.getElementById('slot-card'); if (!card) return;
  card.innerHTML = slotSheetHtml();
  const el = focusId && document.getElementById(focusId); if (el) el.focus();
}

// The round code from what the judge typed or pasted (a line, a link): uppercased, the one run of 8 code characters
// in it, or two runs of 4 split by a single hyphen or space ("KQXW-MRTZ"). '' when there is none or more than one.
const SLOT_CODE_RUN = /^[ABCDEFGHJKMNPQRSTVWXYZ2-9]+$/;
function slotCodeFrom(text) {
  const parts = String(text || '').toUpperCase().split(/([^A-Z0-9]+)/); // word, separator, word, ...
  const found = new Set();
  for (let i = 0; i < parts.length; i += 2) {
    const w = parts[i], sep = parts[i + 1], next = parts[i + 2];
    if (w.length === 8 && SLOT_CODE_RUN.test(w)) found.add(w);
    if (w.length === 4 && (sep === '-' || sep === ' ') && next && next.length === 4 && SLOT_CODE_RUN.test(w + next)) found.add(w + next);
  }
  return found.size === 1 ? [...found][0] : '';
}

async function slotOpenRound() {
  if (!slotShown()) return slotNotNow(); // the switch went off while the sheet was open: close, call nothing
  const typed = String(slot.code || '').trim();
  // 8 characters that are not all code characters go to the server as before, so its "No round has that code" shows.
  const code = slotCodeFrom(typed) || (/^\S{8}$/.test(typed) ? typed : '');
  if (!code) { slot.msg = 'The round code has 8 characters.'; return drawSlotSheet('slot-code'); }
  const mine = slot; // the sheet can be closed and opened again before the answer comes
  slot.busy = true; slot.msg = ''; drawSlotSheet('slot-wait');
  const r = await slotCall('open', { code });
  if (slot !== mine) return;
  slot.busy = false;
  const ok = r.status === 200 && r.body && Array.isArray(r.body.aff) && Array.isArray(r.body.neg);
  if (ok) { slot.code = code; slot.count = slotBallotCount(r.body); slot.round = slotKeepRound(r.body); slotPrefillPoints(); } else slot.msg = slotErrorText(r.status, r.body);
  drawSlotSheet(!ok ? 'slot-code' : slot.count.n === null ? 'slot-aff' : 'slot-count'); // the count line first, so a screen reader says who gets the ballot
}

async function slotSend() {
  if (!slotShown()) return slotNotNow(); // the switch went off while the sheet was open: close, send nothing
  if (!slot.round || slot.busy || slot.sent) return;
  const b = slotBallot();
  if (b.err) { slot.msg = b.err; return drawSlotSheet('slot-send'); }
  const mine = slot;
  slot.busy = true; slot.msg = ''; drawSlotSheet('slot-wait');
  const r = await slotCall(encodeURIComponent(slot.round.id) + '/ballot', b.body);
  const done = r.status === 200 && r.body && r.body.ok;
  // The judge closed the sheet before the answer: say it on the page, and never in a sheet opened after that.
  if (slot !== mine || !slotDlg.isOpen()) toast(done ? 'Ballot sent.' : 'Ballot not sent. ' + slotErrorText(r.status, r.body), done ? undefined : { kind: 'error' });
  if (slot !== mine) return;
  slot.busy = false;
  if (done) {
    const n = slotSentCount(r.body);
    slot.sent = { n: n === null ? null : Math.min(n, slot.count.of), of: slot.count.of };
  } else slot.msg = slotErrorText(r.status, r.body);
  drawSlotSheet(slot.sent ? 'slot-done' : 'slot-send');
}

// "Not now" (and × and Esc): close, send nothing.
function slotNotNow() { if (slotDlg) slotDlg.close(); }

function openSlotSheet() {
  if (!slotShown()) return;
  let wrap = document.getElementById('slot-sheet');
  if (!wrap) {
    wrap = document.createElement('div');
    wrap.id = 'slot-sheet'; wrap.className = 'overlay ask'; wrap.hidden = true;
    wrap.innerHTML = '<div class="overlay-card ask-card" id="slot-card" role="dialog" aria-modal="true" aria-labelledby="slot-title"></div>';
    document.body.append(wrap);
    slotDlg = modalDialog(wrap, document.getElementById('slot-card'), { name: 'slot', rank: 85 });
  }
  slot = freshSlot();
  drawSlotSheet();
  slotDlg.open(document.getElementById('slot-code'));
}

// The bar button sits after Save to History. It is only on the page while slotShown().
function renderPracticeSlot() {
  renderSlotJustMe();
  const btn = document.getElementById('slot-btn');
  if (!slotShown()) { if (btn) btn.remove(); return; }
  if (btn) return;
  const save = document.getElementById('b-save');
  if (!save) return;
  const b = document.createElement('button');
  b.className = 'b'; b.id = 'slot-btn'; b.type = 'button'; b.textContent = 'Send to students';
  save.after(b);
}

// The muted line in the send button's place, only while slotJustMe(). Names the team when exactly one may send.
function renderSlotJustMe() {
  const note = document.getElementById('slot-justme');
  if (!slotJustMe()) { if (note) note.remove(); return; }
  const save = document.getElementById('b-save');
  if (!save) return;
  const teams = slotTeams();
  const team = teams.length === 1 && teams[0].name ? teams[0].name : 'a team';
  const el = note || document.createElement('span');
  el.textContent = 'This round is set to Just me, so it cannot go to a team. Start a new round and choose Judging for ' + team + ' before the first speech.';
  if (note) return;
  el.className = 'muted'; el.id = 'slot-justme';
  save.after(el);
}

document.addEventListener('click', (e) => {
  const t = e.target && e.target.closest ? e.target : null;
  if (!t) return;
  if (t.closest('#slot-btn')) return openSlotSheet();
  if (!t.closest('#slot-card')) return;
  const act = t.closest('[data-slot]'), theme = t.closest('[data-slot-theme]');
  if (theme) slotPickTheme(theme.dataset.slotFor, theme.dataset.slotTheme);
  else if (act && act.dataset.slot === 'open') slotOpenRound();
  else if (act && act.dataset.slot === 'send') slotSend();
  else if (act && act.dataset.slot === 'no') slotNotNow();
});
// Enter in the code box is Open. A key held down does nothing more: the focus moves to a new button after an answer,
// and the repeat would press that one too (Send again, or Done before the judge can read the result).
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.repeat && e.target && e.target.closest && e.target.closest('#slot-card, #slot-btn')) return e.preventDefault();
  if (e.key !== 'Enter' || e.isComposing || !e.target || !e.target.matches || !e.target.matches('#slot-code') || slot.busy || slot.round) return;
  e.preventDefault(); slotOpenRound();
});
document.addEventListener('input', (e) => {
  const t = e.target;
  if (!t || !t.closest || !t.closest('#slot-card')) return;
  if (t.matches('[data-slot-code]')) { if (!slot.round) { const c = slotCodeFrom(t.value); if (c && c !== t.value) t.value = c; slot.code = t.value; } }
  else if (t.matches('[data-slot-pts]')) { slot.pts[t.dataset.slotPts] = t.value; delete slot.from[t.dataset.slotPts]; }
});
document.addEventListener('change', (e) => {
  const t = e.target;
  if (t && t.matches && t.matches('[data-slot-name]')) slot.showName = t.checked;
});
