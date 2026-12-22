// The AI gate on the page (platform phase 1B; the server API contracts §5, docs/design/AI-POLICY.md §3).
// AI is off unless the server allows it for this person now. No answer, an error, an old saved answer, signed out and
// offline all mean off, and then nothing about AI shows and no AI or transcription request leaves the browser, a judge's
// own key included. The page starts with it off (assets/caps-boot.js) and asks the server once it runs.
// can(f) is the one check: every AI control renders, and every AI call starts, only if it is true. A removed tool is
// gone: no greyed button, no lock, no "ask your admin". The rule itself is pure (core/policy.js, logic/caps.js).
// aiRequest() is the one door: every request to an AI provider, the hosted AI, the local plan helper or the browser's
// speech service starts inside it (ai-door.test.mjs).
// A tool can open only at a round boundary (app start, round start, the "Judging for" choice before the first speech).
// It can close at any time (AI-POLICY §6a). Round content never goes to the server for this.
// One part of the page code (see app.js for the load order). The parts are classic scripts that share one global
// scope, so a part can use what any part declares; code that runs at load only uses parts that load before it.
'use strict';

const capsQuery = new URLSearchParams(location.search);
const capsOff = capsQuery.get('ai') === 'off'; // dev switch: the Flow-only look. No value of ?ai= turns AI on.
// Dev switch, on a developer's own computer only: draw the controls of a fixture record (fixtures/platform-v2.json).
// It changes the look alone: the door below stays shut, so no request can start from it.
const capsFixtureName = LOCAL_ORIGIN ? capsQuery.get('caps') : null;
let capsRecord = null; // the server's answer in this page load; never a saved one
let capsFixture = null;
let capsLast = null; // { round, gate } the gate from the server's last answer for this round, for the mid-round rule
let capsSwitchWaits = false; // the person's own switch was turned on after the first speech: it counts from the next round
let recCut = null; // the speech whose recording a lost answer stopped, so it can go on when the answer is back
let capsGate = capsGateNow();

// The settings the "AI tools" switch and its ticks live in. This part loads before js/clock.js makes S, so until then
// it reads the saved settings.
function aiSettings() {
  try { if (typeof S === 'object' && S) return S; } catch {}
  return store.get(L.STORE_KEYS.settings, null) || {};
}

// own: false leaves out the person's own switch (does the server offer this person any AI?).
function capsGateNow(own = true) {
  // The staged demo, on a developer's own computer (assets/demo-boot.js): its saved answers, with no request at all.
  if (demoOn) return { mode: 'record', features: Object.fromEntries(L.APP_FEATURES.map((f) => [f, { payer: 'self' }])), aiSetup: true, hosted: false, expiresAt: Infinity };
  const record = capsFixture || capsRecord;
  return L.gateFor({
    record, live: Boolean(record) && navigator.onLine !== false, now: Date.now(),
    // An assigned round (js/assigned.js) has no AI and no transcription.
    // The person's own "AI tools" switch is off by default: while it is off, no AI shows.
    // So has a round whose school is not known, or is not on this account (js/judging.js schoolAllowsAI).
    off: capsOff || Boolean(R.assigned) || (own && !L.aiToolsOn(aiSettings())) || (Boolean(capsRecord) && !capsFixture && !schoolAllowsAI()),
    programId: capsFixture ? capsFixture.subject.programId : R.programId, // a fixture stands for its own round
  });
}

const can = (f) => L.canUse(capsGate, f);
// offered(f): the server allows this person feature f now, also while their own switch is off. offered(): any of them.
const offered = (f) => { const g = capsGateNow(false); return f ? L.canUse(g, f) : L.APP_FEATURES.some((x) => L.canUse(g, x)); };
// The one door for AI and transcription requests. It asks the live rule each time and the drawn gate too (which may be
// narrower mid-round), so a record that ran out or is for another round, a lost connection or a demo page stops the
// request even before the page is drawn again.
function doorGate() {
  if (demoOn || capsFixture || capsGate.mode !== 'record') return null;
  const now = capsGateNow();
  return now.mode === 'record' ? L.narrowGate(now, capsGate) : null;
}
const AI_DOOR = L.createAiDoor({ gate: doorGate, online: () => navigator.onLine !== false });
// need: { feature, own } (core/policy.js createAiDoor). run() makes the request. Not allowed: a quiet "stopped" error.
const aiRequest = (need, run) => AI_DOOR.start(need, run);
// The same for one fetch. It is async, so a refusal is a rejected promise, like a failed fetch.
const aiFetch = async (need, url, init) => aiRequest(need, () => fetch(url, init));
// toolOn(t): one of the four ticked tools ('liveEval' | 'lens' | 'impact' | 'map') shows: the switch is on, its tick is
// on, and the gate allows its feature key (logic/caps.js toolOn).
const toolOn = (t) => L.toolOn(capsGate, aiSettings(), t);
const ANALYSIS_TOOLS = ['lens', 'impact', 'map'];
// payer(f): who pays for f ('program' | 'self' | null). The hosted AI caller uses it through L.hostedOn (js/ai.js).
const payer = (f) => L.payerOf(capsGate, f);
// The device can run AI: a key or helper is connected (aiReady), or the record says a hosted plan or a school that pays.
// In the staged demo the device counts as ready: its saved answers stand in for the AI (js/demo.js).
const ready = () => demoOn || aiReady() || Boolean(capsGate.hosted) || L.hostedAny(capsGate);
// The key settings may show (own AI allowed, no hosted plan). A judge with a key still sees them, to manage it.
const canSetup = () => L.setupAllowed(capsGate);
// The "Connect AI" invites may show: own AI allowed and the device not ready yet.
const showSetup = () => L.showSetupFor(capsGate, ready());

// The gate for lists (tour steps, palette rows): a feature key, or 'any' (some AI is on), or 'setup' (key settings).
// Live Eval and Analysis also need their ticks.
const gateHas = (f) => (f === 'any' ? L.APP_FEATURES.some(can) : f === 'setup' ? canSetup()
  : f === 'transcript' ? transcriptShown() : f === 'liveEval' ? toolOn('liveEval') : f === 'analysis' ? ANALYSIS_TOOLS.some(toolOn) : can(f));

// Work saved in this round while a tool was on, when the server does not offer that tool now: it stays readable, prints
// and exports, under plain names. The transcript opens read-only; the rest is one "Saved notes" card on Analysis.
const savedTranscript = () => !offered('transcription') && Object.values(R.transcripts || {}).some((t) => String(t || '').trim());
const transcriptShown = () => can('transcription') || savedTranscript();
const savedNotes = () => L.savedNotes(R, { hidden: (f) => !offered(f), format: FMT() });

// Writes <html data-ai-off>; CSS hides [data-ai] and [data-ai-setup] by it. Called by aiChanged() too, since being
// ready (a key connected or removed) changes whether the invites show.
// It writes <html data-ai-tools-off> too: CSS hides [data-ai-tool] by it (the four ticked tools).
function writeAiOff() {
  const off = L.offTokens(capsGate, ready(), { offered: offered(), transcript: savedTranscript() });
  document.documentElement.setAttribute('data-ai-off', off.join(' '));
  document.documentElement.setAttribute('data-ai-tools-off', L.toolOffTokens(capsGate, aiSettings()).join(' '));
}

// Take the newest answer, then redraw what is built in code. A tool that just closed stops at once: the recording ends,
// running AI calls are cut, and no late answer is written.
let drawnGate = '';
// quiet: a new answer from the server. When it changes nothing, nothing is redrawn, so a judge who types keeps the cursor.
function applyCapabilities(quiet = false) {
  const was = capsGate;
  capsGate = capsGateNow();
  if (L.judgingLocked(R) && !demoOn) {
    capsGate = capsSwitchWaits ? L.gateFor(null) : L.narrowGate(capsGate, capsLast && capsLast.round === R.id ? capsLast.gate : null);
  }
  if (L.APP_FEATURES.some((f) => L.canUse(was, f) && !can(f))) {
    if (recWanted && !can('transcription')) {
      recCut = recSpeechId;
      if (rec) { try { rec.abort(); } catch {} } // abort, not stop: words the speech service still holds are dropped
      userStopRec();
    }
    stopAI();
    // A message about a tool that is gone would send the judge to settings that no longer show.
    if (!offered()) { ['ai-flow', 'ai-eval', 'hosted-link'].forEach(dismissToast); $('#toasts-polite').textContent = ''; }
  }
  // The drawn gate, the live one, and what the server offers while the person's own switch is off (it shows the switch).
  const drawn = JSON.stringify([capsGate, capsGateNow(), capsGateNow(false)].map((g) => [g.mode, Object.keys(g.features || {}).sort(), g.aiSetup === true, g.hosted === true]));
  if (quiet && drawn === drawnGate) { maybeKeyNotice(capsRecord && capsRecord.subject.programId); refreshLimits(); return; }
  drawnGate = drawn;
  aiChanged(); // writes data-ai-off, then the panes, Insights, Live Eval, Analysis and the draft panel
  drawDrawer(); renderTranscript(); // js/flow.js
  if (R.tab === 'flow') redrawFlowForAI(quiet); // js/flow.js
  if (R.tab === 'eval' && !toolOn('liveEval')) showTab('ballot');
  renderAiTools(); // the switch and its ticks in Settings (js/settings.js)
  maybeKeyNotice(capsRecord && capsRecord.subject.programId); // js/settings.js
  refreshLimits(); // the round's AI limits, when hosted (js/ai.js)
  renderRecBadge(); // waiting audio
  if (L.APP_FEATURES.some((f) => !L.canUse(was, f) && can(f))) resumeAI(); // js/recording.js
}
// The server answered, or did not. A record: this round's gate. null: no usable answer, so everything is off.
let capsEnds = 0;
// The moment the answer runs out, AI closes, a running recording too, and the page asks again. A timer that comes early
// (the device's clock was set back) is set again.
function watchCapsEnd() {
  clearTimeout(capsEnds);
  const left = capsRecord ? capsRecord.expiresAt - Date.now() : 0;
  if (!(left > 0)) return; // no answer, or one that had run out when it came (a wrong device clock): off, and no question in a loop
  capsEnds = setTimeout(() => {
    if (capsRecord && capsRecord.expiresAt > Date.now()) return watchCapsEnd();
    clearCaps();
    if (performance.now() - capsAskedAt > 30000) refreshCaps(R.programId); else capsRetry = true; // a very short answer waits for the next check
  }, Math.min(left + 1, 2 ** 31 - 1));
}
function takeCaps(record) {
  capsRecord = record;
  watchCapsEnd();
  store.del(L.STORE_KEYS.caps); // older versions saved the answer; a saved answer never counts now
  const gate = capsGateNow(false);
  if (gate.mode === 'record') {
    const last = capsLast && capsLast.round === R.id && L.judgingLocked(R) ? capsLast.gate : null;
    capsLast = { round: R.id, gate: L.narrowGate(gate, last) };
  }
  applyCapabilities(true);
}

// Reads the record for the round's school (or own round). Called at app start and sign-in (js/account.js), and when
// "Judging for" changes before the lock (js/judging.js). New rounds reload the page, so they start here too.
let capsAsk = 0;
let capsAskedAt = -Infinity; // when the last question went out, on the page's own clock
let capsRetry = false; // the last question got no usable answer: ask again at the next check
async function refreshCaps(programId) {
  if (capsFixtureName || demoOn) return; // a dev fixture stands in for the server
  if (!['own', 'school'].includes(L.roundSchool(R, acctProfile))) { capsRetry = false; clearCaps(); return; } // nothing to ask: not for the judge's own round either
  dropStaleCaps(); // the answer on the page is for another round: off while the new one is on its way
  const ask = ++capsAsk;
  capsAskedAt = performance.now();
  const req = L.capsRequest(programId);
  let out;
  try {
    const res = await fetch(req.url, { ...req.init, signal: AbortSignal.timeout(8000) });
    out = L.capsOutcome(res.status, await res.json().catch(() => null));
  } catch { out = { state: 'unknown' }; }
  if (ask !== capsAsk) return; // a newer question is out, or the person signed out
  capsRetry = out.state === 'unknown';
  if (out.state === 'notMember') { takeCaps(null); dropJudging(programId); return; }
  if (out.state === 'in' && schoolRefused) { schoolRefused = null; renderJudging(); }
  takeCaps(out.state === 'in' ? out.record : null);
}
// Signed out, no answer from the account server, or offline: all AI is off at once.
function clearCaps() { capsAsk++; takeCaps(null); }
// The answer on the page does not count any more (another round, another school): off at once, before a new answer.
function dropStaleCaps() { if (capsRecord && capsGateNow(false).mode !== 'record') clearCaps(); }
addEventListener('offline', clearCaps); // back online, js/account.js asks again
// A page kept by the browser's Back button has an old answer: off until the server answers again.
addEventListener('pageshow', (e) => { if (e.persisted) { clearCaps(); refreshProfile(); } });
// While some AI is on, ask again every few minutes, so a tool the server turned off closes in an open tab too.
// After a failed check it asks again too, so one bad answer does not end AI for the rest of the round.
setInterval(() => { if (capsRetry && acctProfile) refreshProfile(); else if (capsRecord && offered()) refreshCaps(R.programId); }, 5 * 60000);

// ?caps=<fixture>: the dev and test switch, on localhost only. fixtures/platform-v2.json is a copy of the server API's platform contract file
// (made by the real resolver; each fixture is { note, record }). It is only in the repo, never in the hosted build.
// Records expire (expiresAt), so a fixture file older than 14 days shows its records as expired.
if (capsFixtureName) {
  fetch('fixtures/platform-v2.json').then((r) => r.json()).then((j) => {
    const fx = j && j.fixtures ? j.fixtures[capsFixtureName] : null;
    const rec = fx ? fx.record : null;
    capsFixture = rec ? L.parseCaps(rec) : null;
    if (capsFixture) applyCapabilities();
  }).catch(() => {});
}
