// The AI gate on the page (platform phase 1B; the server API contracts §5, docs/design/AI-POLICY.md §3).
// can(f) is the one check: every AI control renders, and every AI call starts, only if it is true. A removed tool is
// gone: no greyed button, no lock, no "ask your admin". The rule itself is pure (logic/caps.js); assets/caps-boot.js
// used it before the first paint. Here the page keeps the record fresh and writes <html data-ai-off> again.
// The gate changes only at a round boundary (app start, round start, the "Judging for" choice before the first
// speech), never mid-round (AI-POLICY §6a). Round content never goes to the server.
// One part of the page code (see app.js for the load order). The parts are classic scripts that share one global
// scope, so a part can use what any part declares; code that runs at load only uses parts that load before it.
'use strict';

const capsQuery = new URLSearchParams(location.search);
const capsOff = capsQuery.get('ai') === 'off'; // dev switch: the Flow-only look
const capsFixtureName = capsQuery.get('caps'); // dev switch: a fixture record from fixtures/platform-v2.json
let capsRecord = L.parseCaps(store.get(L.STORE_KEYS.caps, null));
let capsFixture = null;
// Until the page has its own answer, the gate is what the boot drew: a fixture or ?ai=off hides all AI.
let capsGate = capsGateNow();

// The settings the "AI tools" switch and its ticks live in. This part loads before js/clock.js makes S, so until then
// it reads the saved settings.
function aiSettings() {
  try { if (typeof S === 'object' && S) return S; } catch {}
  return store.get(L.STORE_KEYS.settings, null) || {};
}

// own: false leaves out the person's own switch (js/help.js asks who has a plan, or could set up AI, with it off).
function capsGateNow(own = true) {
  if (capsFixtureName && !capsFixture) return { mode: 'none', features: {} };
  if (R.assigned) return { mode: 'none', features: {} }; // an assigned round (js/assigned.js): no AI, no transcription
  const record = capsFixture || capsRecord;
  return L.gateFor({
    // The person's own "AI tools" switch is off by default: while it is off, no AI shows, also in a solo round.
    record, now: Date.now(), off: capsOff || (own && !L.aiToolsOn(aiSettings())),
    profile: L.parseProfile(store.get(L.STORE_KEYS.profile, null)),
    programId: capsFixture ? capsFixture.subject.programId : R.programId, // a fixture stands for its own round
  });
}

const can = (f) => L.canUse(capsGate, f);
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
  : f === 'liveEval' ? toolOn('liveEval') : f === 'analysis' ? ANALYSIS_TOOLS.some(toolOn) : can(f));

// Writes <html data-ai-off>; CSS hides [data-ai] and [data-ai-setup] by it. Called by aiChanged() too, since being
// ready (a key connected or removed) changes whether the invites show.
// It writes <html data-ai-tools-off> too: CSS hides [data-ai-tool] by it (the four ticked tools).
function writeAiOff() {
  document.documentElement.setAttribute('data-ai-off', L.offTokens(capsGate, ready()).join(' '));
  document.documentElement.setAttribute('data-ai-tools-off', L.toolOffTokens(capsGate, aiSettings()).join(' '));
}

// At a round boundary: take the newest answer, then redraw what is built in code.
function applyCapabilities() {
  capsGate = capsGateNow();
  if (R.flowView === 'ai' && !can('aiFlow')) { R.flowView = 'mine'; save(); }
  aiChanged(); // writes data-ai-off, then the panes, Insights, Live Eval, Analysis and the draft panel
  if (R.tab === 'flow') renderFlow();
  if (R.tab === 'eval' && !toolOn('liveEval')) showTab('ballot');
  renderAiTools(); // the switch and its ticks in Settings (js/settings.js)
  maybeKeyNotice(capsRecord && capsRecord.subject.programId); // js/settings.js
  refreshLimits(); // the round's AI limits, when hosted (js/ai.js)
}
// The gate may change now only before the round's first speech (the same lock as "Judging for").
function capsBoundary() { if (!L.judgingLocked(R)) applyCapabilities(); }

// Reads the record for the round's school (or own round). Called at app start and sign-in (js/account.js), and when
// "Judging for" changes before the lock (js/judging.js). New rounds reload the page, so they start here too.
async function refreshCaps(programId) {
  if (capsFixtureName) return; // a dev fixture stands in for the server
  const req = L.capsRequest(programId);
  let out;
  try {
    const res = await fetch(req.url, { ...req.init, signal: AbortSignal.timeout(8000) });
    out = L.capsOutcome(res.status, await res.json().catch(() => null));
  } catch { out = { state: 'unknown' }; } // offline: keep the cached record
  if (out.state === 'notMember') { dropJudging(); return; }
  if (out.state === 'in') { capsRecord = out.record; store.set(L.STORE_KEYS.caps, out.record); }
  if (out.state === 'out') { capsRecord = null; store.del(L.STORE_KEYS.caps); }
  capsBoundary();
}
// Sign-out: forget the record (AI-POLICY §6d). The gate changes at the next boundary.
function clearCaps() { capsRecord = null; store.del(L.STORE_KEYS.caps); capsBoundary(); }

// ?caps=<fixture>: the dev and test switch. fixtures/platform-v2.json is a copy of the server API's platform contract file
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
