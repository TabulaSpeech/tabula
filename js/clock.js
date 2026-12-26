// Clocks: the speech timer, prep, the clocks after a reload or sleep, a second tab on the same round,
// and the settings object (S). Starting, stopping and the tick are the shared driver in core/clock.js;
// this file keeps debate's runs in R and says what happens around them (hooks).
// One part of the page code (see app.js for the load order). The parts are classic scripts that share one global
// scope, so a part can use what any part declares; code that runs at load only uses parts that load before it.
'use strict';

// ---------- speech timer ----------
// R.cur is the speech on screen (the viewed one). R.run is the speech the clock times (spec 1.2).
// R.run is saved with the round, and time comes from the wall clock, so the clock survives a reload,
// a crash or a sleeping device (spec 1.1). Pause writes R.timeLeft.
// The speeches come from the round's format (FMT, js/core.js).
const sp = () => FMT().speeches[R.cur];
const speechIdx = (id) => FMT().speeches.findIndex((s) => s.id === id);
const runSp = () => (R.run && FMT().speeches[speechIdx(R.run.id)]) || sp();
const fullTime = (s) => s.seconds;
const leftFor = (s) => (R.timeLeft[s.id] ?? fullTime(s));
// The clock fields are written as one unit with one time stamp (a second tab takes the newer unit).
function saveClocks() { R.savedAt = Date.now(); save(); }
// The speech clock: R.run is the run. The hooks are debate's: study mode, recording, the AI flow and Insights.
const SPEECH_CLOCK = window.TabulaCore.clock.createDriver({
  kind: 'speech', get: () => R.run, set: (run) => { R.run = run; }, onTick: () => renderClock(),
  onStart: (run) => speechStarted(run), onStop: (run, left) => speechStopped(run, left),
});

function renderSpeeches() {
  const runId = R.run && R.run.id;
  markFlowColumns();
  renderClockViewSpeeches();
  $('#speech-list').innerHTML = FMT().speeches.map((s, i) => {
    const isRun = s.id === runId;
    const done = R.timeLeft[s.id] != null && R.timeLeft[s.id] < fullTime(s);
    const hasTr = (R.transcripts[s.id] || '').trim() ? ' · has transcript' : '';
    const short = L.shortSpeech(s.id);
    const info = isRun ? '<small class="sp-run">Running</small>' : '<small>' + (done ? L.formatClock(Math.ceil(leftFor(s))) + ' left' : s.minutes + ' min') + '</small>';
    return `<button class="sp ${s.side} ${i === R.cur ? 'on' : ''}${isRun ? ' run' : ''}" data-i="${i}" data-tip="${s.label} · ${L.sideLabel(FMT(), s.side)}${hasTr}"${isRun ? ` aria-label="${s.label}, running"` : ''}${i === R.cur ? ' aria-current="true"' : ''}>${short}${hasTr ? '<i class="sp-dot" aria-label="has transcript"></i>' : ''}${info}</button>`;
  }).join('');
}
function renderClock() {
  const s = runSp();
  const left = R.run ? (R.run.endAt - Date.now()) / 1000 : leftFor(s);
  // A running clock stops by itself at -9:59 (the same rule as after a reload).
  if (R.run && left <= L.OVER_LIMIT) {
    const id = R.run.id;
    pauseSpeech();
    toast('The ' + L.shortSpeech(id) + ' clock went 10 minutes over. It is paused at -9:59.', { kind: 'error', key: 'over-limit' });
    return;
  }
  const shown = Math.ceil(left);
  // One clock, drawn into both places: the round bar and the narrow clock view (spec 5.6b).
  renderClockInto($('#clock'), shown);
  renderClockInto($('#cv-clock'), shown);
  $('#cur-label').innerHTML = `<span class="${s.side}">${s.label}</span> <span class="muted">${L.speechSpeakers(FMT(), s).map((x) => x.label).join(' & ')} · ${s.minutes} min</span>`;
  const verb = R.run ? 'Pause' : (leftFor(s) < fullTime(s) ? 'Resume' : 'Start');
  $('#t-start').textContent = verb;
  renderClockView(s, shown, verb);
  renderChip();
  // The 0:00 beep plays once; more than 5 s late (after sleep or a reload) it is skipped.
  if (R.run) {
    const b = L.beepDecision(left, R.run.beeped);
    if (b) {
      // Another tab on this round may have beeped first: it saved beeped with the same run.
      const first = b === 'beep' && !L.beepedElsewhere(store.get(STORE, null), R.run);
      R.run.beeped = true; save(); if (first) beepOnce(R.run);
    }
  }
  renderViewChip();
  if (typeof FlowMobile !== 'undefined') FlowMobile.clockLabel();
}
// The clock face: the time, and the last-30-s and over-time looks (the words beside it carry the meaning).
function renderClockInto(el, shown) {
  if (!el) return;
  el.textContent = L.formatClock(shown);
  el.classList.toggle('low', shown <= 30 && shown > 0);
  el.classList.toggle('over', shown <= 0);
}
// The narrow clock view (spec 5.6b): the speech line, the clock and its status word, the big Start / Pause / Resume
// button, Previous / Next speech with their reasons at the ends, and the 4×3 speech grid. Cheap: text and attributes.
function renderClockView(s, shown, verb) {
  $('#cv-speech').textContent = L.speechLine(s.id, FMT());
  $('#cv-status').textContent = L.clockStatus(Boolean(R.run), shown);
  $('#cv-start').textContent = verb;
  // "Pauses the 1NC" under the prep cards while a speech runs: a prep start pauses it.
  const pauses = L.prepPausesLine(R.run && R.run.id, FMT());
  if ($('#cv-pauses').textContent !== pauses) $('#cv-pauses').textContent = pauses;
  for (const [id, dir] of [['#cv-prev', -1], ['#cv-next', 1]]) {
    const st = L.stepSpeechState(R.cur, dir, FMT()), b = $(id);
    if (st.disabled) { b.setAttribute('aria-disabled', 'true'); b.dataset.tip = st.reason; }
    else { b.removeAttribute('aria-disabled'); delete b.dataset.tip; }
  }
}
function renderClockViewSpeeches() {
  const runId = R.run && R.run.id;
  $('#cv-speech-list').innerHTML = FMT().speeches.map((x, i) => {
    const isRun = x.id === runId;
    const name = L.shortSpeech(x.id);
    return `<button type="button" class="sp ${x.side} ${i === R.cur ? 'on' : ''}${isRun ? ' run' : ''}" data-i="${i}" aria-label="${x.label}${isRun ? ', running' : ''}"${i === R.cur ? ' aria-current="true"' : ''}>${name}</button>`;
  }).join('');
}
// "Viewing 1NC · 2AC running" with [Back to 2AC] while the judge looks at another speech.
function renderViewChip() {
  const lab = L.viewingLabel(sp().id, R.run && R.run.id);
  const chip = $('#view-chip');
  chip.hidden = !lab;
  if (!lab) { chip.dataset.sr = ''; return; }
  if (chip.dataset.sr === lab.sr) return;
  chip.dataset.sr = lab.sr;
  $('#view-text').textContent = lab.text; $('#view-back').textContent = lab.back;
  announce(lab.sr);
}
// A tile click only changes the view. While a clock runs, it keeps running (and recording) for R.run.id.
function selectSpeech(i) {
  R.cur = i; save();
  renderSpeeches(); renderClock(); renderTranscript();
  phoneFlowFollows();
}
const phoneFlowFollows = () => { if (typeof FlowMobile !== 'undefined' && FlowMobile.active() && FlowMobile.clockMoved()) { renderTranscript(); FlowItems.redraw(); } }; // it shows one speech
function backToRunning() { if (R.run) selectSpeech(speechIdx(R.run.id)); }
function startSpeech() {
  stopPrep();
  if (!R.started) { R.started = true; save(); renderStart(); }
  const s = sp();
  const left = leftFor(s);
  SPEECH_CLOCK.start({ id: s.id, beeped: left <= 0, rec: false }, left);
}
// The start hook: R.run is set and the tick runs.
function speechStarted(run) {
  studyStart(run.id); // study mode (5.7): the first Start of the first speech, by any method; does nothing unless ?study=1
  recStoppedByReload = false;
  saveClocks(); renderClock(); renderSpeeches();
  if ($('#rec-on').checked) wantRec();
  renderJudging(); // "Judging for" is set now
  renderRecStrip(); syncInsightsReady(); // the round now has something to read
}
function pauseSpeech() { SPEECH_CLOCK.stop(); }
// The stop hook: R.run is cleared and the tick stopped. left: the seconds the speech has left.
function speechStopped(run, left) {
  const s = FMT().speeches[speechIdx(run.id)] || sp();
  R.timeLeft[s.id] = left;
  R.cur = speechIdx(s.id); // Q-5: pausing while viewing returns the view to the running speech
  saveClocks();
  const wasBrowserRec = recWanted && activeEngine === 'browser';
  recStoppedByReload = false;
  stopRec(); renderClock(); renderSpeeches(); renderTranscript(); renderRecStrip(); phoneFlowFollows();
  if (wasBrowserRec) scheduleFlow(s.id, true);
  maybeD2Note();
}
function toggleClock() { if (R.run) pauseSpeech(); else startSpeech(); }
$('#speech-list').addEventListener('click', (e) => { const b = e.target.closest('.sp'); if (b) selectSpeech(Number(b.dataset.i)); });
// The clock view's tiles only change the view, like the pane's tiles (spec 1.2, 5.6b).
$('#cv-speech-list').addEventListener('click', (e) => { const b = e.target.closest('.sp'); if (b) selectSpeech(Number(b.dataset.i)); });
$('#view-back').addEventListener('click', backToRunning);
$('#t-start').addEventListener('click', toggleClock);
// A mouse press on Start, Pause or a prep clock while an entry box is open: the cursor stays in the box, so the words typed next go there.
let clockMouse = false;
document.addEventListener('pointerdown', (e) => { clockMouse = e.pointerType === 'mouse'; }, true);
document.addEventListener('mousedown', (e) => { if (clockMouse && e.button === 0 && e.target.closest('#t-start, [data-prep]') && document.activeElement?.closest('.item-editor, #flow-mobile-compose')) e.preventDefault(); });
$('#cv-start').addEventListener('click', toggleClock);
// Reset and Next speech act on the running speech if one runs (pausing first returns the view to it); else on the viewed speech.
function resetSpeechClock() {
  pauseSpeech();
  if (L.judgingLocked(R) && roundHasWork(R)) R.programFixed = true; // the round's words stay, so its school stays too (js/judging.js)
  delete R.timeLeft[sp().id]; saveClocks(); renderClock(); renderSpeeches();
}
function stepSpeech(dir) {
  const st = L.stepSpeechState(R.cur, dir, FMT());
  if (st.disabled) return false;
  pauseSpeech(); selectSpeech(Math.max(0, Math.min(FMT().speeches.length - 1, R.cur + dir)));
  return true;
}
// ⌘⇧↓ / ⌘⇧↑ (docs/design/KEYBOARD.md): show the next or previous speech. Unlike stepSpeech it never pauses a running
// clock, as a tile click does not; at the ends it says why.
function viewSpeech(dir) {
  const st = L.stepSpeechState(R.cur, dir, FMT());
  if (st.disabled) { announce(st.reason + '.'); return false; }
  selectSpeech(Math.max(0, Math.min(FMT().speeches.length - 1, R.cur + dir)));
  announce('Showing ' + sp().id + '.');
  return true;
}
$('#t-reset').addEventListener('click', resetSpeechClock);
$('#t-next').addEventListener('click', () => { pauseSpeech(); selectSpeech(Math.min(FMT().speeches.length - 1, R.cur + 1)); });
// The clock view's Previous / Next speech say why at the ends (aria-disabled keeps them focusable, so the tip is read).
$('#cv-prev').addEventListener('click', () => { if (!stepSpeech(-1)) toast(L.stepSpeechState(R.cur, -1, FMT()).reason + '.'); });
$('#cv-next').addEventListener('click', () => { if (!stepSpeech(1)) toast(L.stepSpeechState(R.cur, 1, FMT()).reason + '.'); });
// The clock view's Reset gives an Undo toast (spec 5.6b): the speech gets its time back.
$('#cv-reset').addEventListener('click', () => {
  // The speech it resets and the time it had: the running one (pausing returns the view to it), else the viewed one.
  const s = runSp();
  const before = R.run ? L.leftAt(R.run.endAt, Date.now()) : R.timeLeft[s.id];
  resetSpeechClock();
  if (before == null || before === leftFor(s)) return; // nothing to bring back: an Undo that waits stays
  undoToast(L.shortSpeech(s.id) + ' clock reset.', 'reset ' + L.shortSpeech(s.id) + ' clock', forRound(() => {
    if (R.run && R.run.id === s.id) return false;
    if (before == null) delete R.timeLeft[s.id]; else R.timeLeft[s.id] = before;
    saveClocks(); renderClock(); renderSpeeches();
  }), L.shortSpeech(s.id) + ' clock restored.');
});
// The device slept or the tab was hidden: the wall clock moved on, so redraw at once.
document.addEventListener('visibilitychange', () => { if (!document.hidden) { renderClock(); renderPrep(); } });

// Two tabs on one round both reach 0:00 within one tick, and a localStorage write reaches the other tab a little
// late. A Web Lock is shared by all tabs at once: the first tab takes it and beeps; the lock is held for 10 s, so the
// other tab finds it taken and stays quiet (after 5 s beepDecision skips the beep anyway).
function beepOnce(run) {
  if (!navigator.locks) return beep();
  navigator.locks.request('tabula-beep-' + run.id + '-' + run.endAt, { ifAvailable: true }, (lock) => {
    if (!lock) return;
    beep();
    return new Promise((r) => setTimeout(r, 10000));
  }).catch(beep);
}
let audioCtx;
function beep() {
  try {
    audioCtx ??= new AudioContext();
    [0, 0.35, 0.7].forEach((t) => {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.frequency.value = 880; o.connect(g); g.connect(audioCtx.destination);
      g.gain.setValueAtTime(0.2, audioCtx.currentTime + t);
      o.start(audioCtx.currentTime + t); o.stop(audioCtx.currentTime + t + 0.2);
    });
  } catch {}
}

// ---------- prep ----------
// R.prepRun = { side, endAt } is saved with the round, like the speech clock (spec 1.1b). side is the prep clock's id
// (L.prepClocks): a side for prep per team (policy), a debater for prep per debater (LD). R.prepLeft is keyed the
// same way. Each format so far has one prep clock per side, so the clock on screen is picked by its side.
// The prep clock: R.prepRun is the run. It stops at 0.
const PREP_CLOCK = window.TabulaCore.clock.createDriver({
  kind: 'prep', get: () => R.prepRun, set: (run) => { R.prepRun = run; }, onTick: () => renderPrep(),
  onStart: () => { saveClocks(); renderPrep(); },
  onStop: (run, left) => { R.prepLeft[run.side] = left; saveClocks(); renderPrep(); },
});
const prepClockOn = (side) => L.prepClocks(FMT()).find((c) => c.side === side);
const prepClockById = (id) => L.prepClocks(FMT()).find((c) => c.id === id);
function renderPrep() {
  for (const side of ['aff', 'neg']) {
    const pr = R.prepRun;
    const id = prepClockOn(side).id;
    const mine = pr && pr.side === id;
    const left = mine ? (pr.endAt - Date.now()) / 1000 : R.prepLeft[id];
    // The round bar and the narrow clock view show the same prep clocks (spec 5.6b).
    for (const el of [$('#prep-' + side), $('#cv-prep-' + side)]) {
      el.textContent = L.formatClock(Math.max(0, Math.ceil(left)));
      tone(el, left <= 0 ? 'error' : '');
    }
    const name = L.sideLabel(FMT(), side);
    document.querySelectorAll(`[data-prep="${side}"]`).forEach((b) => {
      b.textContent = mine ? 'Stop' : 'Start';
      if (b.closest('#clock-view')) b.setAttribute('aria-label', (mine ? 'Stop ' : 'Start ') + name + ' prep');
    });
    if (mine && left <= 0) { stopPrep(); beep(); }
  }
  renderChip();
}
function stopPrep() { PREP_CLOCK.stop(); }
function togglePrep(side) {
  const id = prepClockOn(side).id;
  if (R.prepRun && R.prepRun.side === id) return stopPrep();
  stopPrep(); pauseSpeech();
  if (R.prepLeft[id] <= 0) return toast(L.sideLabel(FMT(), side).toUpperCase() + ' has no prep left');
  PREP_CLOCK.start({ side: id }, R.prepLeft[id]);
}
document.querySelectorAll('[data-prep]').forEach((b) => b.addEventListener('click', () => togglePrep(b.dataset.prep)));
function stopAll() { pauseSpeech(); stopPrep(); }

// ---------- the clocks after a reload, a crash or sleep (spec 1.1) ----------
// Nothing pauses on unload any more: the saved endAt is the truth, and the clock keeps "running" while closed.
function restoreClocksOnLoad() {
  const had = Boolean(R.run || R.prepRun), hadRec = Boolean(R.run && R.run.rec);
  const runSpeech = R.run && L.speechOf(FMT(), R.run.id);
  const { speech: rs, prep: rp } = L.restoreClocks(R.run, R.prepRun, Date.now(), R.prepSeconds, runSpeech ? fullTime(runSpeech) : undefined, FMT());
  const name = rs.id ? L.shortSpeech(rs.id) : '';
  if (rs.state === 'running') {
    R.run = Object.assign({}, R.run, { endAt: rs.endAt }, rs.reason === 'clock-moved' ? { startLeft: rs.left } : {});
    SPEECH_CLOCK.follow();
    if (rs.reason === 'clock-moved') toast('The device clock changed. The ' + name + ' clock is set back to its full time. Check it before you continue.', { kind: 'error', key: 'clock' });
    else toast('The ' + name + ' clock kept running while the page reloaded.', { key: 'clock' });
    // The mic does not restart by itself (browsers need a click first); the strip offers "Resume recording".
    if (hadRec) recStoppedByReload = true;
  } else {
    if (rs.state === 'paused') {
      R.timeLeft[rs.id] = rs.left;
      if (rs.reason === 'over-limit') toast('The ' + name + ' clock ran more than 10 minutes over while Tabula was closed. It is paused at -9:59.', { kind: 'error', key: 'clock' });
    }
    R.run = null;
  }
  if (rp.state === 'running') { R.prepRun = { side: rp.side, endAt: rp.endAt }; PREP_CLOCK.follow(); }
  else {
    if (rp.state === 'paused') { R.prepLeft[rp.side] = 0; toast(prepClockById(rp.side).label + ' prep ran out while the page reloaded.'); }
    R.prepRun = null;
  }
  if (had) saveClocks();
}
// A second tab on the same round: the clock unit with the newer savedAt wins, so only one clock runs.
// Flow text is not merged (the newest write wins).
let otherTabWarned = false;
// While this page loads, the scripts that take a save over are not all there: it is held, and app.js takes it before the
// clocks start again (else this page's older clock would be saved as the newest).
let heldRounds = [];
function takeHeldRounds() { const held = heldRounds || []; heldRounds = null; held.forEach(followRound); }
addEventListener('storage', (e) => {
  if (e.key !== STORE || !e.newValue) return;
  if (heldRounds) heldRounds.push(e); else followRound(e);
});
function followRound(e) {
  let inc; try { inc = JSON.parse(e.newValue); } catch { return; }
  if (!inc || inc.id !== R.id) return;
  const newer = L.clockUnitIsNewer(R, inc);
  if (newer) takeClock(inc);
  takeSchool(inc, newer); // after the clock: a running speech sets "Judging for"
}
function takeClock(inc) {
  R.run = inc.run || null; R.prepRun = inc.prepRun || null;
  R.timeLeft = inc.timeLeft || {}; R.prepLeft = inc.prepLeft || R.prepLeft; R.savedAt = inc.savedAt;
  SPEECH_CLOCK.follow(); PREP_CLOCK.follow();
  // This tab's mic belonged to a clock that no longer runs here.
  if (recWanted && (!R.run || R.run.id !== recSpeechId)) stopRec();
  renderClock(); renderPrep(); renderSpeeches(); renderRecStrip();
  if (!otherTabWarned) {
    otherTabWarned = true;
    const noKey = canSetup() && !S.rememberKeys && !Object.keys(keys).length ? ' This tab has no AI key. Paste it here too, or turn on Remember this key in Settings.' : '';
    toast((R.assigned ? 'Tabula is open in another tab. Use one tab per round.' : "Tabula is open in another tab. Use only one: the last change in either tab replaces the other's.") + noKey, { key: 'other-tab' });
  }
}

// ---------- settings (kept across rounds) ----------
const SETTINGS = L.STORE_KEYS.settings, OAKEY = 'policyJudge.openaiKey';
const S = Object.assign({ engine: 'openai', chunkSec: 8 }, store.get(SETTINGS, {}));
delete S.model; // an old, unused transcription default
// Each open tab saves its whole settings object, so the "AI tools" switch and its ticks follow the newest saved choice:
// before every save, a choice another tab made since this tab last looked is taken over, never overwritten. So a tab
// left open with AI on cannot turn it on again after "off". Only saveAiChoice (js/settings.js) saves this tab's own.
const aiChoice = (s) => JSON.stringify(L.aiToolsSettings(s));
let aiSeen = aiChoice(S); // the choice this tab last read or saved
function takeAiChoice() {
  const saved = store.get(SETTINGS, null);
  if (!saved || typeof saved.aiTools !== 'boolean' || aiChoice(saved) === aiSeen) return false; // no choice: a tab still on an older version saved
  aiSeen = aiChoice(saved); Object.assign(S, L.aiToolsSettings(saved));
  return true;
}
function writeSettings() {
  const ok = store.set(SETTINGS, S);
  if (ok) aiSeen = aiChoice(S);
  return ok;
}
function saveSettings() {
  if (restoring) return false;
  if (takeAiChoice()) setTimeout(followAiSwitch, 0);
  return writeSettings();
}
function saveAiChoice(change) {
  if (restoring) return false;
  takeAiChoice();
  Object.assign(S, change);
  return writeSettings();
}
// Another tab changed the switch or a tick: this tab follows at once (also when Back shows a stored page again). It
// changes only what it shows and runs: saving here would put this tab's older flow and ballot over the newer ones.
function followAiSwitch() {
  followingTab = true;
  try { applyAiSwitch(); } finally { followingTab = false; }
}
addEventListener('storage', (e) => { if (e.key === SETTINGS && takeAiChoice()) followAiSwitch(); });
addEventListener('pageshow', (e) => { if (e.persisted && takeAiChoice()) followAiSwitch(); });
// No paid AI call runs by itself (spec 2.7, D2): only an explicit true turns on Live Eval or Live AI flow.
// Q-2: the old defaults turned both on without a choice, so they are turned off once for everyone (a one-time note says so).
(() => { const reset = L.d2Reset(S); if (reset) { Object.assign(S, reset); saveSettings(); } })();
// A device that used AI before the AI tools switch existed gets one note that its AI tools are now off (js/settings.js
// maybeAiToolsNote). Decided once, before recReset clears the saved Transcribe tick; a new device never sees it.
(() => {
  const keys = store.get(L.STORE_KEYS.keys, null) || (() => { try { return JSON.parse(sessionStorage.getItem(L.STORE_KEYS.keys) || 'null'); } catch { return null; } })();
  const hasKey = Boolean(keys && Object.keys(keys).length) || [OAKEY, KEY].some((k) => { try { return Boolean(localStorage.getItem(k)); } catch { return false; } });
  // A saved record with a plan (js/caps.js): that judge's AI ran with no key. A new device has no saved record yet.
  const saved = L.parseCaps(store.get(L.STORE_KEYS.caps, null)); // an older version's saved answer: only for this note
  const plan = Boolean(saved) && L.hasHostedPlan({ mode: 'record', hosted: saved.account.hosted, features: saved.features });
  const step = L.aiToolsNoteStep(S, L.aiUsedBefore({ hasKey, plan, helper: S.helper, recOn: S.recOn, recConsentAt: S.recConsentAt, d2NoteShown: S.d2NoteShown, round: R }));
  if (step) { Object.assign(S, step); saveSettings(); }
})();
// Transcribe starts unticked: a tick saved under the old default is cleared once (L.recReset).
(() => { const reset = L.recReset(S); if (reset) { Object.assign(S, reset); saveSettings(); } })();
// The "AI tools" switch and its four ticks start off; only an explicit true turns one on (js/caps.js reads them).
Object.assign(S, L.aiToolsSettings(S));
S.liveFlow = L.liveFlowDefault(S.liveFlow);
S.autoEval = L.autoEvalDefault(S.autoEval);
