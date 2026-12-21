// Settings: the AI connections panel and the audio settings.
// One part of the page code (see app.js for the load order). The parts are classic scripts that share one global
// scope, so a part can use what any part declares; code that runs at load only uses parts that load before it.
'use strict';

// ---------- connections UI ----------
const aOrAn = (w) => (/^[AEIOU]/i.test(w) ? 'an ' : 'a ') + w;
function capText(p) { return '<span class="cap">Does: <b>AI tools</b>' + (p.transcribe ? ' · <b>Transcription</b>' : ' · <i>no transcription</i>') + (p.pdf ? '' : ' · <i>reads text docs only, not PDFs</i>') + '</span>'; }
// Model picker for one provider: Auto (the cheap pick) or any chat model on the key, with premium ones marked.
function modelPicker(id) {
  const e = escapeHtml;
  const list = S.modelLists[id] || [];
  const auto = S.models[id] || {};
  const choice = S.modelChoice[id] || {};
  if (!list.length) return '<div class="cap" style="margin-top:4px">Click Test to load the list of models you can choose from.</div>';
  const sel = (purpose, label, autoId = auto[purpose] || P.pickModel(id, list, purpose)) => `<label class="model-pick">${label}
      <select data-model-pick="${id}" data-purpose="${purpose}">
        <option value="">Auto${autoId ? ': ' + e(autoId) : ''}</option>
        ${list.map((m) => `<option value="${e(m)}"${choice[purpose] === m ? ' selected' : ''}>${e(m)}${P.isPremium(m) ? ' (premium: costs much more)' : ''}</option>`).join('')}
      </select></label>`;
  return `<div class="row model-picks">${sel('ai', 'Routine (flow, Live Eval, analysis)')}${sel('deep', 'Ballot and decision')}</div>
    ${auto.transcribe ? `<div class="cap">Transcription: ${e(auto.transcribe)}</div>` : ''}`;
}
document.addEventListener('change', (ev) => {
  const t = ev.target.closest && ev.target.closest('[data-model-pick]'); if (!t) return;
  const id = t.dataset.modelPick, purpose = t.dataset.purpose;
  S.modelChoice[id] ??= {};
  if (t.value) S.modelChoice[id][purpose] = t.value; else delete S.modelChoice[id][purpose];
  saveSettings();
  if (P.isPremium(t.value)) toast('Premium models cost about 20 to 50 times more per round. Auto picks a cheaper model.');
});
function renderConnections() {
  const e = escapeHtml;
  $('#prov-list').innerHTML = Object.entries(P.PROVIDERS).map(([id, p]) => {
    const on = Boolean(keys[id]);
    const models = S.models[id] || {};
    return `<div class="prov">
      <div class="prov-head">
        <strong>${e(p.name)}</strong>
        <span class="pill ${on ? 'ok-pill' : ''}">${on ? (S.rememberKeys ? 'Connected' : 'Ready (this visit only)') : 'Not set up'}</span>
        ${capText(p)}
        <span class="grow"></span>
        ${on ? `<button class="b" data-prov-test="${id}">Test</button><button class="b" data-prov-del="${id}">Remove</button>` : ''}
      </div>
      ${on ? modelPicker(id) : ''}
      ${on ? '' : `<details style="margin-top:4px"><summary class="muted" style="cursor:pointer">How to get ${e(aOrAn(p.short))} key</summary>
        <ol>${p.steps.map((x) => '<li>' + e(x) + '</li>').join('')}</ol>
        <p class="muted" style="margin:var(--s2) 0 0">${e(p.cost)} <a href="${p.keyUrl}" target="_blank" rel="noopener">Open the ${e(p.short)} key page ↗</a></p></details>`}
    </div>`;
  }).join('');
  const opts = P.engineOptions(keys, S.helper);
  const aiSel = $('#ai-engine'), trSel = $('#tr-engine');
  aiSel.innerHTML = (opts.ai.length ? '' : '<option value="">Nothing connected yet</option>') + opts.ai.map((o) => `<option value="${o.id}">${e(o.label)}</option>`).join('');
  if (!opts.ai.some((o) => o.id === S.aiEngine)) S.aiEngine = opts.ai.length ? opts.ai[0].id : '';
  aiSel.value = S.aiEngine;
  trSel.innerHTML = opts.tr.map((o) => `<option value="${o.id}">${e(o.label)}</option>`).join('');
  if (!opts.tr.some((o) => o.id === S.trEngine)) S.trEngine = 'browser';
  trSel.value = S.trEngine;
  $('#remember-keys').checked = S.rememberKeys;
  renderSubscriptions(); renderSavedKeys();
  saveSettings();
  setTimeout(maybeD2Note, 0);
  aiChanged();
}
// ---------- the "AI tools" switch and its four ticks (saved on this device with the other settings) ----------
// Off at first. While it is off, the gate hides all AI (js/caps.js passes off: true). Turning it off takes effect at
// once; turning it on takes effect at the next round boundary, like any other gate change (the "Judging for" lock).
function renderAiTools() {
  const on = L.aiToolsOn(S);
  $('#ai-tools-on').checked = on;
  // On, but none of the four tools can show: one line says why, in place of an empty list.
  const none = on && !Object.values(L.AI_TOOLS).some(can);
  const waits = none && capsGate.mode === 'none' && capsGateNow().mode !== 'none';
  $('#ai-tools-status').textContent = waits ? 'AI tools turn on when the next round starts or the page reloads.'
    : none ? 'Your account or this round does not allow Live Eval or the Analysis tools.' : '';
  $('#ai-tool-ticks').hidden = !on || none;
  document.querySelectorAll('[data-ai-tick]').forEach((b) => { b.checked = S.aiTicks[b.dataset.aiTick] === true; });
  renderSavedKeys();
  renderAIPreferences(); // each tool's own preferences show only while that tool shows (js/preferences.js)
}
// While the Connect AI card is hidden, a saved key can still be removed here.
function renderSavedKeys() {
  const ids = canSetup() ? [] : Object.keys(keys).filter((id) => P.PROVIDERS[id]);
  $('#backup-keys-row').hidden = !canSetup() && !ids.length; // with no key there is nothing to put in the file
  $('#saved-keys').hidden = !ids.length;
  $('#saved-keys').innerHTML = ids.map((id) => `<div class="row mt-2"><span>Saved ${escapeHtml(P.PROVIDERS[id].short)} key</span><button class="b small" type="button" data-prov-del="${id}">Remove<span class="sr-only"> the ${escapeHtml(P.PROVIDERS[id].short)} key</span></button></div>`).join('');
}
$('#saved-keys').addEventListener('click', (e) => { const b = e.target.closest('[data-prov-del]'); if (b) removeKey(b.dataset.provDel); });
// The switch or a tick changed, here or in another open tab (js/clock.js).
function applyAiSwitch() {
  // Off: close the gate first, so stopping sends nothing new. Then stop a recording, so the microphone is not left on
  // behind the hidden Transcribe box, and the AI calls that are running (js/ai.js).
  if (!S.aiTools) { capsGate = capsGateNow(); if (recWanted) userStopRec(); stopAI(); }
  capsSwitchWaits = Boolean(S.aiTools && L.judgingLocked(R) && capsGate.mode === 'none');
  // On, after the round's first speech: the gate itself waits for the next round (the "Judging for" lock).
  if (S.aiTools && L.judgingLocked(R)) { if (R.tab === 'eval' && !toolOn('liveEval')) showTab('ballot'); aiChanged(); renderAiTools(); }
  else applyCapabilities(); // redraws the gate, the tools, the switch and its ticks
  if (can('transcription')) CQ.retryNow(); // audio that waited while AI tools were off
  renderRecBadge();
}
$('#ai-tools-on').addEventListener('change', (e) => { saveAiChoice({ aiTools: e.target.checked }); applyAiSwitch(); });
$('#ai-tool-ticks').addEventListener('change', (e) => {
  const t = e.target.dataset.aiTick;
  if (!t) return;
  takeAiChoice(); // another tab's newer ticks stay
  saveAiChoice({ aiTicks: Object.assign({}, S.aiTicks, { [t]: e.target.checked }) }); applyAiSwitch();
});

// The one-time note for a device that used AI before the switch existed (S.aiToolsNote 'due', js/clock.js). Never over a
// running speech or another dialog: it then waits for the next start. Shown once, then never again.
async function maybeAiToolsNote() {
  if (!offered() || S.aiToolsNote !== 'due' || L.aiToolsOn(S) || R.run || modalOpen()) return;
  S.aiToolsNote = 'shown'; saveSettings();
  const v = await ask({ title: 'AI tools', body: L.AI_TOOLS_NOTE, cancelValue: 'ok',
    buttons: [{ label: 'Open Settings', value: 'open', kind: 'plain' }, { label: 'OK', value: 'ok', kind: 'primary' }] });
  if (v === 'open') { showTab('ai'); setTimeout(() => $('#ai-tools-on').focus(), 0); }
}

// Insights switches between its edge and the open pane with no reload when AI connects or goes (V9).
function aiChanged() { writeAiOff(); applyPanes(); renderInsights(); if (R.tab === 'eval') renderEvalStatus(); if (R.tab === 'analysis') renderAnalysis(); if (R.tab === 'ballot') renderDraftPanel(); }
async function connectKey(raw) {
  if (!canSetup()) return;
  const key = String(raw || '').trim();
  const msg = $('#key-msg');
  const id = P.detectProvider(key);
  if (!key) { tone(msg, 'error'); msg.textContent = 'Paste a key first.'; return; }
  if (!id) { tone(msg, 'error'); msg.textContent = 'This does not look like a key from ' + Object.values(P.PROVIDERS).map((x) => x.short + ' (' + x.prefix + '…)').join(', ').replace(/, ([^,]*)$/, ' or $1') + '. Check that you copied all of it.'; return; }
  const p = P.PROVIDERS[id];
  tone(msg, 'quiet'); msg.textContent = 'Looks like ' + aOrAn(p.name) + ' key. Checking it…';
  $('#key-connect').disabled = true;
  try {
    const req = P.modelsRequest(id, key);
    let res;
    try { res = await aiFetch({ feature: 'any', own: true }, req.url, { ...req.init, signal: AbortSignal.timeout(15000) }); }
    catch (err) { throw asAIError(err, id); }
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw httpAIError(res.status, j, id);
    const ids = P.modelIds(id, j);
    S.models[id] = { ai: P.pickModel(id, ids, 'ai') || undefined, deep: P.pickModel(id, ids, 'deep') || undefined };
    S.modelLists[id] = P.chatModels(id, ids);
    // Forget choices that are no longer on this key, so the picker and the calls agree.
    for (const [purpose, m] of Object.entries(S.modelChoice[id] || {})) if (!S.modelLists[id].includes(m)) delete S.modelChoice[id][purpose];
    if (p.transcribe && id !== 'google') S.models[id].transcribe = P.pickModel(id, ids, 'transcribe') || undefined;
    keys[id] = key; saveKeys();
    if (!aiReady()) S.aiEngine = id;
    if (S.trEngine === 'browser' && p.transcribe) S.trEngine = id;
    $('#key-paste').value = '';
    tone(msg, 'ok');
    msg.textContent = 'Connected ' + p.name + (p.transcribe ? ' — it can do AI tools and transcription.' : ' — it does AI tools. Transcription stays the free browser kind.');
    renderConnections(); setRecNote(''); setRecStatus();
    CQ.retryNow(); // clips paused for a missing or rejected key can go now
  } catch (err) {
    tone(msg, 'error');
    msg.textContent = 'Could not connect ' + p.name + '. ' + (err.message || err);
  } finally { $('#key-connect').disabled = false; }
}
$('#key-connect').addEventListener('click', () => connectKey($('#key-paste').value));
$('#key-paste').addEventListener('keydown', (e) => { if (e.key === 'Enter') connectKey($('#key-paste').value); });
$('#key-paste').addEventListener('input', (e) => {
  const id = P.detectProvider(e.target.value);
  const m = $('#key-msg'); tone(m, 'quiet');
  m.textContent = id ? 'Looks like ' + aOrAn(P.PROVIDERS[id].name) + ' key. Click Connect.' : '';
});
$('#prov-list').addEventListener('click', (e) => {
  const del = e.target.dataset.provDel, tst = e.target.dataset.provTest;
  if (del) removeKey(del);
  if (tst) connectKey(keys[tst]);
});
async function removeKey(id) {
  const name = P.PROVIDERS[id].short;
  const ok = await ask({
    title: 'Remove the ' + name + ' key?',
    body: canSetup() ? 'Tabula forgets this key on this computer. To use ' + name + ' again, paste the key again.'
      : 'Tabula forgets this key on this computer. The key itself still works. To end it, delete it in your ' + name + ' account.',
    buttons: [{ label: 'Cancel', value: false, kind: 'plain' }, { label: 'Remove key', value: true, kind: 'danger' }], cancelValue: false,
  });
  if (!ok) return;
  delete keys[id]; delete S.models[id]; delete S.modelChoice[id]; delete S.modelLists[id]; saveKeys(); renderConnections(); setRecNote('');
}
$('#ai-engine').addEventListener('change', (e) => { S.aiEngine = e.target.value; subShown = ''; saveSettings(); renderSubscriptions(); aiChanged(); });
$('#tr-engine').addEventListener('change', (e) => { S.trEngine = e.target.value; saveSettings(); setRecNote(''); });
$('#remember-keys').addEventListener('change', (e) => {
  S.rememberKeys = e.target.checked; saveKeys(); saveSettings(); renderConnections();
  if (Object.keys(keys).length) toast(S.rememberKeys ? 'Key saved on this computer.' : 'Keys removed from this computer. They work until you close this tab.');
});

// Subscriptions: the local helper (bridge.mjs) runs the Claude Code or Codex app already signed in on this Mac.
// The helper runs from the folder Tabula was downloaded to, so the command is relative to that folder.
const HELPER_CMD = 'node bridge.mjs';

async function checkHelper() {
  if (!canSetup()) { S.helper = {}; renderConnections(); return; }
  subShown = ''; // show what is true now, not an old click
  // The helper only exists on the judge's own computer. On the hosted site there is nothing to ask.
  if (!LOCAL_ORIGIN) { S.helper = {}; renderConnections(); return; }
  try {
    const r = await aiFetch({ feature: 'any', own: true }, '/api/health', { signal: AbortSignal.timeout(3000) });
    const j = r.ok ? await r.json() : {};
    S.helper = { 'claude-cli': Boolean(j.claude), 'codex-cli': Boolean(j.codex) };
  } catch { S.helper = {}; }
  renderConnections();
}
// "Use your AI subscription": a ChatGPT button and a Claude button. A button that is ready (the local helper
// found the signed-in app) switches the AI tools to it; one that is not ready shows the steps for that app only.
let subShown = '';
function renderSubscriptions() {
  const h = S.helper || {};
  document.querySelectorAll('.sub-btn').forEach((b) => {
    b.setAttribute('aria-pressed', String(S.aiEngine === b.dataset.sub));
    b.disabled = !LOCAL_ORIGIN;
  });
  const body = $('#sub-body');
  if (!LOCAL_ORIGIN) { body.innerHTML = '<p style="margin:0">Subscriptions work only in the downloadable version of Tabula, through a small helper on your computer. On this website, connect an API key above.</p>'; return; }
  const id = subShown || (P.SUBSCRIPTIONS[S.aiEngine] ? S.aiEngine : '');
  if (!id) { body.innerHTML = ''; return; }
  // The app and plan names come from providers.js; they show only in this Settings section (copy rules, spec 4.5).
  const s = P.SUBSCRIPTIONS[id], app = escapeHtml(s.via), plan = escapeHtml(s.plan);
  if (h[id]) {
    body.innerHTML = `<p style="margin:0">${S.aiEngine === id ? '<b>In use:</b> ' : ''}your ${plan} plan, through the ${app} app on this computer. Each answer takes 10–30 s. PDFs are not read on this path; save docs as .docx or text. Transcription stays separate.</p>`
      + (id === 'codex-cli' ? `<div style="margin-top:var(--s2)"><label for="codex-model">Model (optional; leave empty to use your ${app} setting)</label><input id="codex-model" value="${escapeHtml(S.codexModel || '')}" placeholder="a model your ${plan} plan includes"></div>` : '');
    return;
  }
  body.innerHTML = `<ol style="margin:0;padding-left:20px">
      <li>Install the ${app} app and sign in once in Terminal: <code>${escapeHtml(s.cmd)}</code></li>
      <li>Start Tabula with its helper: <code>${escapeHtml(HELPER_CMD)}</code> (in the Tabula folder) <button class="b small" id="copy-helper">Copy</button></li>
      <li>Open <code>http://localhost:8765</code> again, then <button class="b small" id="recheck-helper">Check again</button></li></ol>`;
}
document.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('.sub-btn'); if (!b) return;
  const id = b.dataset.sub;
  subShown = id;
  if ((S.helper || {})[id]) { S.aiEngine = id; saveSettings(); renderConnections(); toast('AI tools now use your ' + P.SUBSCRIPTIONS[id].plan + ' plan.'); }
  else renderSubscriptions();
});
document.addEventListener('change', (e) => { if (e.target.id === 'codex-model') { S.codexModel = e.target.value.trim(); saveSettings(); } });
document.addEventListener('click', (e) => {
  if (e.target.id === 'copy-helper') copyToast(HELPER_CMD);
  if (e.target.id === 'recheck-helper') checkHelper();
});

// ---------- audio settings ----------
// Existing users were on Zoom-style settings, so they keep them; new users start "in the room".
S.audioMode ??= S.setupDone ? 'zoom' : 'room';
S.aiRoundMode = L.roundMode(S.aiRoundMode); // using a round: 'ask' (the default) or 'auto' (docs/design/AI-ROUND-CONSENT.md)
document.addEventListener('change', (e) => { if (e.target.name === 'round-mode') { S.aiRoundMode = L.roundMode(e.target.value); saveSettings(); } });
function renderAudio() {
  document.querySelectorAll('[data-audio]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.audio === S.audioMode)));
  $('#audio-mode-help').textContent = S.audioMode === 'zoom'
    ? 'For rounds you hear through your speakers (Zoom, Meet). Filters are off, so the speaker sound is not muted. Do not wear headphones.'
    : 'For rounds in a classroom. The browser removes echo and room hum and evens out loud and soft voices.';
}
async function listMics() {
  const sel = $('#mic-pick');
  let devices = [];
  try { devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput'); } catch {}
  const named = devices.some((d) => d.label);
  sel.innerHTML = '<option value="">Default microphone</option>' + devices.filter((d) => d.deviceId && d.deviceId !== 'default')
    .map((d, i) => `<option value="${escapeHtml(d.deviceId)}">${escapeHtml(d.label || 'Microphone ' + (i + 1))}</option>`).join('');
  if (!named && devices.length) sel.insertAdjacentHTML('beforeend', '<option disabled>Run the mic test once to see the names</option>');
  const named2 = devices.some((d) => d.label); // ids are only stable once the mic is allowed
  if (S.micId && named2 && !devices.some((d) => d.deviceId === S.micId)) { S.micId = ''; saveSettings(); }
  sel.value = devices.some((d) => d.deviceId === S.micId) ? S.micId : '';
}
document.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('[data-audio]'); if (!b) return;
  S.audioMode = b.dataset.audio; saveSettings(); renderAudio();
  if (recWanted) toast('The new audio mode starts with the next speech.');
});
$('#mic-pick').addEventListener('change', (e) => { S.micId = e.target.value; saveSettings(); if (recWanted) toast('The new microphone starts with the next speech.'); });
$('#mic-refresh').addEventListener('click', listMics);
if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) navigator.mediaDevices.addEventListener('devicechange', listMics);
// 5-second mic test: listen, show the level, then say in plain words whether it is good enough.
let testing = false, testAbort = false;
$('#mic-test').addEventListener('click', async () => {
  if (testing) return;
  if (recWanted) return toast('Pause the speech clock first. The mic is in use.');
  testing = true;
  const btn = $('#mic-test'), out = $('#mic-test-result'), meter = $('#test-meter');
  btn.disabled = true; tone(out, 'quiet'); out.textContent = 'Listening… talk normally from where the speaker stands.';
  let stream, ctx;
  const samples = [];
  try {
    stream = await openMic();
    ctx = new AudioContext();
    const an = ctx.createAnalyser(); an.fftSize = 2048;
    ctx.createMediaStreamSource(stream).connect(an);
    const buf = new Float32Array(an.fftSize);
    meter.hidden = false;
    const t0 = performance.now();
    await new Promise((resolve) => {
      // A timer, not animation frames, so the test still ends if the tab is in the background.
      const iv = setInterval(() => {
        an.getFloatTimeDomainData(buf);
        const r = L.rms(buf); samples.push(r);
        const info = L.levelInfo(r);
        meter.firstElementChild.style.width = info.pct + '%'; meter.dataset.level = info.level;
        if (testAbort || performance.now() - t0 >= 5000) { clearInterval(iv); resolve(); }
      }, 100);
    });
    if (testAbort) { tone(out, 'quiet'); out.textContent = 'Mic test stopped because a speech started.'; }
    else {
      const v = L.micTestVerdict(samples);
      tone(out, v.ok ? 'ok' : 'caution');
      out.textContent = v.text;
    }
    listMics(); // names show up once the mic has been allowed
  } catch (err) {
    tone(out, 'error');
    out.textContent = 'Mic test failed: ' + (err && err.name === 'NotAllowedError' ? 'the microphone is blocked. Click the mic icon in the address bar and allow it.' : (err && err.message) || err);
  } finally {
    if (stream) stream.getTracks().forEach((t) => t.stop());
    if (ctx) ctx.close().catch(() => {});
    meter.hidden = true; btn.disabled = false; testing = false; testAbort = false;
  }
});

// ---------- the one-time key notice (platform 1B, AI-POLICY §6c) ----------
const KEY_NOTICE_SHOWN = 'tabula.keyNotice.v1'; // the programs whose one-time key notice was shown on this device
// A saved key in a program that hides all AI: say so once, at join, and never again (AI-POLICY §6c). It names no
// feature; the key belongs to the judge, so Tabula never deletes it unasked.
// recordProgramId: the school of the record the gate uses (js/caps.js applyCapabilities).
async function maybeKeyNotice(recordProgramId) {
  const shown = store.get(KEY_NOTICE_SHOWN, []);
  const programId = capsGate.mode === 'record' ? recordProgramId : null;
  if (!L.keyNoticeDue({ gate: capsGate, programId, hasSavedKey: S.rememberKeys && Object.keys(keys).length > 0, shown })) return;
  if (R.run || modalOpen()) return; // never over a running speech or another dialog; it waits for the next boundary
  store.set(KEY_NOTICE_SHOWN, [...shown, programId]);
  const p = acctProfile && acctProfile.programs.find((x) => x.id === programId);
  const remove = await ask({
    title: 'Your saved key',
    body: L.KEY_NOTICE(p ? p.name : 'this school\'s'),
    buttons: [{ label: 'Keep it', value: false, kind: 'plain' }, { label: 'Remove it', value: true, kind: 'danger' }], cancelValue: false,
  });
  if (remove) { for (const id of Object.keys(keys)) delete keys[id]; saveKeys(); renderConnections(); }
}
