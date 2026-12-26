// The flow: the live AI flow, the transcript drawer, the flow grid and sheets, and the flow mark layer.
// One part of the page code (see app.js for the load order). The parts are classic scripts that share one global
// scope, so a part can use what any part declares; code that runs at load only uses parts that load before it.
'use strict';

// ---------- live AI flow (Claude) ----------
// While a speech runs, Claude re-flows it about every 30 s from the transcript.
// Only one request runs at a time; extra triggers wait for the next turn.
// Pending passes are kept per speech. A forced pass (end of speech) is never dropped;
// normal passes wait so Claude runs at most once every 30 s.
let flowBusy = false, lastFlowAt = 0, flowTimer = null, lastFlowErr = '';
const flowPending = new Map(); // speechId -> force
const FLOW_EVERY_MS = 30000;
function hasFlowSource(speechId) {
  if ((R.transcripts[speechId] || '').trim()) return true;
  const itemFlow = Boolean(FlowItems.flow());
  const docs = itemFlow ? flowDocuments() : DOCS;
  return docs.some((doc) => L.docSpeech(doc, FMT()) === speechId && (!itemFlow || doc.kind !== 'pdf'));
}
function scheduleFlow(speechId, force) {
  if (!can('aiFlow')) return false;
  if (resetting || !S.liveFlow || L.speechColumn(speechId, FMT()) == null || !ready()) return false;
  if (!hasFlowSource(speechId)) return false;
  flowPending.set(speechId, Boolean(flowPending.get(speechId) || force));
  pumpFlow();
  return true;
}
function pumpFlow() {
  if (flowBusy || !flowPending.size || resetting || !can('aiFlow')) return;
  if (navigator.onLine === false) return; // offline: passes wait; the 'online' event resumes them (spec 2.3)
  for (const id of [...flowPending.keys()]) if (!hasFlowSource(id)) flowPending.delete(id);
  if (!flowPending.size) return;
  const forced = [...flowPending].find(([, f]) => f);
  if (forced) { flowPending.delete(forced[0]); return runFlow(forced[0], true); }
  const wait = FLOW_EVERY_MS - (Date.now() - lastFlowAt);
  if (wait <= 0) { const id = flowPending.keys().next().value; flowPending.delete(id); return runFlow(id, false); }
  clearTimeout(flowTimer); flowTimer = setTimeout(pumpFlow, wait);
}
let flowRunningId = null;
async function runFlow(speechId, forced) {
  const round = R;
  const atomic = FlowItems.flow();
  const snapshot = atomic && L.flowReconcile.capture(round, flowDocuments(), speechId, FMT());
  flowBusy = true; flowRunningId = speechId; lastFlowAt = Date.now(); renderRecBadge();
  try {
    const matchMode = L.flowReconcile.modeFor(S.itemFlowAssist);
    const data = atomic ? await callAI({
      feature: 'aiFlow', system: L.flowReconcile.instructions,
      prompt: L.flowReconcile.request(round, snapshot, FMT(), matchMode !== 'off'), note: L.ITEM_DOC_NOTE,
      schema: L.flowReconcile.schema, effort: 'low', kind: 'flow', docs: snapshot.docs,
      hosted: { job: 'flow', extra: { speech: speechId, includeJudgeItems: matchMode !== 'off' } },
    }) : await callAI({ feature: 'aiFlow', system: L.promptsFor(FMT()).liveFlowSystem, prompt: L.buildLiveFlowPrompt(R, speechId, DOCS), note: L.DOC_FLOW_NOTE, schema: L.LIVE_FLOW_SCHEMA, effort: 'low', kind: 'flow', docs: L.docsForSpeech(DOCS, speechId), hosted: { job: 'flow', extra: { speech: speechId } } });
    // (No format needed above: addDocFiles sets each new doc's speech, so only docs from before formats, all policy,
    // use the default speech rule. cost.test.js checks this exact call.)
    if (resetting || R !== round || !S.liveFlow || !can('aiFlow')) return;
    // The docs for this speech may have been removed while Claude was working. Then drop the result.
    if (!hasFlowSource(speechId)) return;
    if (atomic) {
      if (!L.flowReconcile.current(snapshot, R, flowDocuments(), FMT())) return;
      const currentMode = L.flowReconcile.modeFor(S.itemFlowAssist);
      const matches = L.flowReconcile.reconcile(atomic, data, snapshot, FMT(), currentMode, forced && Boolean(snapshot.transcript.trim()) && R.run?.id !== speechId);
      const human = matches.filter((token) => L.atomicFlow.byId(atomic.items, token.item)?.source !== 'transcript');
      if (human.length) FlowItems.undoMatch(human);
    } else R.aiFlows = L.applyLiveFlow(R.aiFlows, speechId, data);
    R.aiFlowAt = Date.now(); save(); lastFlowErr = '';
    // A forced pass is the end-of-speech (or doc) pass: refresh the Live Eval after it.
    if (forced && S.autoEval) scheduleEvalSoon();
    if (forced && S.autoBallot) scheduleBallotSoon();
    if (atomic) FlowItems.redraw();
    else if (R.tab === 'flow' && aiView()) redrawAIFlowSafely();
  } catch (err) {
    // Shown with the AI flow (its status line and a toast), not in the transcription note.
    if (R !== round || err.kind === 'stopped') return; // the AI policy turned off (hosted 403 policyOff): stop quietly
    if (err.kind === 'offline') { flowPending.set(speechId, Boolean(flowPending.get(speechId) || forced)); return; } // tried again when online
    if (err.status === 413 || /too long|too large|exceed/i.test(err.raw || '')) {
      S.liveFlow = false; saveSettings(); $('#live-flow').checked = false; flowPending.clear();
      toast('Live AI flow turned off: the docs and transcript are too big. Remove a doc, then turn it back on.');
    } else if (err.message !== lastFlowErr) toast(L.AI_ERROR_PREFIX.flow + ' ' + err.message, { key: 'ai-flow' });
    lastFlowErr = err.message || String(err) || 'unknown error';
    console.warn('AI flow failed:', err);
  } finally {
    flowBusy = false; flowRunningId = null; renderRecBadge();
    pumpFlow();
  }
}

// The transcript lives only in the drawer above the round bar (V8, Q7). It shows the speech on screen (the viewed
// one, spec 1.2); live words still go to the running speech's transcript.
function transcriptSpeech() {
  if (typeof FlowMobile === 'undefined' || !FlowMobile.active()) return sp();
  const viewed = FlowMobile.speech();
  return FMT().speeches.find((speech) => speech.id === viewed) || null;
}
function renderTranscript() {
  const speech = transcriptSpeech();
  $('#tr-drawer-label').textContent = speech?.label || 'Speech unspecified';
  $('#transcript-big').disabled = !speech;
  // Saved text from when transcription was on: to read and copy, not to edit.
  $('#transcript-big').readOnly = !can('transcription');
  $('#transcript-big').placeholder = can('transcription') ? 'Speech text shows here. You can edit it.' : 'No text saved for this speech.';
  setTranscriptView(speech ? R.transcripts[speech.id] || '' : '');
}
function setTranscriptView(text) {
  const el = $('#transcript-big');
  if (el.value === text) return;
  // Keep the view at the newest words, unless the judge scrolled up to read.
  const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
  el.value = text;
  if (atEnd && document.activeElement !== el) el.scrollTop = el.scrollHeight;
}
$('#transcript-big').addEventListener('input', (e) => {
  const speech = transcriptSpeech();
  if (speech) { R.transcripts[speech.id] = e.target.value; save(); }
});
$('#transcript-big').addEventListener('change', () => {
  const speech = transcriptSpeech();
  if (speech && R.transcripts[speech.id]?.trim()) scheduleFlow(speech.id, R.run?.id !== speech.id);
});
function showDrawer(on) {
  if (on && $('#tr-drawer').hidden) layerOpened('drawer');
  S.trDrawer = on; saveSettings();
  drawDrawer();
}
// The drawer as saved, and never open while there is no transcript to show (it would leave a gap under the page).
function drawDrawer() {
  const on = Boolean(S.trDrawer) && transcriptShown();
  $('#tr-drawer').hidden = !on;
  $('#tr-toggle').setAttribute('aria-expanded', String(on));
  $('#tr-toggle').classList.toggle('on', on);
  document.body.classList.toggle('drawer-open', on);
  if (on) { renderTranscript(); const t = $('#transcript-big'); t.scrollTop = t.scrollHeight; }
}
$('#tr-toggle').addEventListener('click', () => showDrawer($('#tr-drawer').hidden));
$('#tr-drawer-close').addEventListener('click', () => showDrawer(false));
// The drawer and the shortcut sheet can both be open; Esc closes the one opened last (spec 5.5).
escLayer('drawer', () => 30 + layerRank('drawer'), () => !$('#tr-drawer').hidden, () => showDrawer(false));
// The drawer sits just above the round bar, which can wrap to two lines on narrow screens.
// It is hidden off Flow and in the narrow layout (spec 5.2, 5.6), so --rb-h is 0 there. Measured by the observer and also
// right after a place change (resize observers wait for a paint, which a hidden tab skips).
function measureRoundBar() { document.documentElement.style.setProperty('--rb-h', Math.ceil(document.querySelector('.roundbar').getBoundingClientRect().height) + 'px'); }
new ResizeObserver(measureRoundBar).observe(document.querySelector('.roundbar'));
// The sticky header grows when the "Recording" strip shows; the panes and the overlay sit below it.
// Measured on resize and right after the strip changes (resize observers wait for a paint, which a hidden tab skips).
function measureHeader() { document.documentElement.style.setProperty('--header-h', Math.ceil(document.querySelector('header').getBoundingClientRect().height) + 'px'); }
new ResizeObserver(measureHeader).observe(document.querySelector('header'));
// When the header line is full the menu scrolls in its own space: the open place must stay in view, and so must the
// button that Tab reaches (only a key: a scroll under the finger would take the tap away).
function showOpenPlace() {
  const nav = $('#nav'), open = nav.querySelector('button:focus-visible') || nav.querySelector('[aria-current]');
  if (open) nav.scrollLeft = open.offsetLeft - nav.offsetLeft - (nav.clientWidth - open.offsetWidth) / 2;
}
new ResizeObserver(showOpenPlace).observe($('#nav'));
$('#nav').addEventListener('focusin', (e) => { if (e.target.matches(':focus-visible')) showOpenPlace(); });

// ---------- flow ----------
// A round nobody has touched opens on a calm start screen instead of an empty flow.
function renderStart() {
  const on = L.isRoundEmpty(R) && !R.started;
  $('#tab-flow').classList.toggle('starting', on);
  $('#start-panel').hidden = !on;
}
$('#start-new').addEventListener('click', () => { R.started = true; save(); showTab('setup'); });
$('#start-flow').addEventListener('click', () => { R.started = true; save(); renderFlow(); FlowItems.startEntry(); });
// "Open a round file (.tab)" is a real button (owner, 2026-11-20), so Tab reaches it and Enter and Space press it;
// it opens the hidden file input's picker. The input's change handler (core.js) does the rest.
$('#start-open').addEventListener('click', () => $('#round-open').click());
function renderFlow() {
  renderStart();
  FlowItems.showPhoneNavigation(Boolean(FlowItems.flow()));
  if (FlowItems.flow()) return followingWords ? FlowItems.follow() : FlowItems.render();
  $('#flow-tools').hidden = true;
  $('#flow-tools').replaceChildren();
  $('#flow').classList.remove('item-flow');
  drawnAiView = aiView();
  if (drawnAiView) return renderAIFlow();
  const f = R.flows[R.flowIdx] || R.flows[0];
  $('#flow-tabs').innerHTML = viewToggle() + R.flows.map((x, i) => sheetTab(x.name, `data-i="${i}"`, i === R.flowIdx)).join('')
    + '<button data-act="add">+ Sheet</button><button data-act="rename">Rename</button>'
    // With one sheet left, Delete stays focusable but says why it does nothing (spec 2.4 #7).
    + (R.flows.length < 2 ? `<button data-act="del" aria-disabled="true" aria-describedby="one-sheet-why" data-tip="${ONE_SHEET}">Delete</button><span class="sr-only" id="one-sheet-why">${ONE_SHEET}</span>` : '<button data-act="del">Delete</button>')
    + sheetLearnLink(f && f.name);
  setFlowCols();
  // The column shell (div.col, h3 with .col-mark, .flow-cell) is also in renderAIFlow and L.emptyFlowHtml: change all three.
  $('#flow').innerHTML = FMT().flowColumns.map((c, i) => `<div class="col ${c.side}"><h3><span>${c.label}</span><span class="col-mark"></span></h3><div class="flow-cell"><div class="flow-hl" aria-hidden="true"></div><textarea data-col="${i}" spellcheck="false" aria-label="${c.label} column, sheet ${escapeHtml(f.name)}">${escapeHtml((f.cells || {})[i] || '')}</textarea></div></div>`).join('');
  markFlowColumns();
  paintAllFlowMarks();
}
// The running speech's column gets a 2 px outline on all four sides and a filled "Now" pill; a different column
// the judge is looking at gets an outline "Viewing" pill (V7, spec 1.2). No bar (docs/design/NO-STRIPES.md).
// Only classes and labels change, so the caret stays put.
// The grid has one column per flow column of the round's format (7 in policy, 5 in LD).
function setFlowCols() { $('#flow').style.setProperty('--flow-cols', FMT().flowColumns.length); }
function markFlowColumns() {
  if ($('#flow').classList.contains('item-flow')) return FlowItems.mark();
  const m = L.flowMarks(R.run ? R.run.id : null, sp().id, FMT());
  document.querySelectorAll('#flow .col').forEach((col, i) => {
    col.classList.toggle('is-current', i === m.current);
    const mark = col.querySelector('.col-mark');
    if (mark) {
      mark.textContent = i === m.now ? 'Now' : i === m.viewing ? 'Viewing' : '';
      mark.classList.toggle('is-now', i === m.now);
      mark.classList.toggle('is-viewing', i === m.viewing && i !== m.now);
    }
    const ta = col.querySelector('textarea');
    if (ta) ta.placeholder = i === m.current ? 'Type here' : '';
  });
}
// A link from the open sheet to its Debate Library page (for example DA -> learn/disadvantages/). A real link, not a
// tooltip, so keyboard and screen-reader users can reach it. Sheets with no page (for example "Notes") show nothing.
function sheetLearnLink(name) {
  const p = L.sheetPage(name);
  if (p && L.learningCutover) {
    const mode = location.hostname.endsWith('.tabulaspeech.dev') ? 'staging' : 'prod';
    const link = L.learningLink(L.formatOf(R).id, p, { mode });
    return `<a class="sheet-learn" href="${escapeHtml(link.href)}" target="_blank" rel="noopener" aria-label="Learn about ${escapeHtml(link.title)} (opens a new tab)" data-tip="Learn about ${escapeHtml(link.title)}">ⓘ Learn</a>`;
  }
  return p ? `<a class="sheet-learn" href="learn/${p.slug}/" target="_blank" rel="noopener" aria-label="Learn about ${p.topic} in the Debate Library (opens a new tab)" data-tip="Learn about ${p.topic}">ⓘ Learn</a>` : '';
}
// The AI flow is the view on screen. While it is off, My flow shows and the choice stays saved for when it is back.
const aiView = () => R.flowView === 'ai' && can('aiFlow');
function viewToggle() {
  if (!can('aiFlow')) return ''; // no AI flow: no one-tab view switch
  return `<button data-view="mine" data-ai="aiFlow" class="${R.flowView !== 'ai' ? 'on' : ''}">My flow</button><button data-view="ai" data-ai="aiFlow" class="ai-action${R.flowView === 'ai' ? ' on' : ''}">${TabulaCore['ai-mark'].aiMark()}AI flow</button><span class="tab-gap" data-ai="aiFlow"></span>`;
}
let aiIdx = 0;
function agoText(t) {
  if (!t) return 'never';
  const sec = Math.round((Date.now() - t) / 1000);
  return sec < 90 ? sec + ' s ago' : Math.round(sec / 60) + ' min ago';
}
function flowStatusHtml() {
  if (flowBusy) return busyHtml('AI is flowing… (10–30 s)');
  if (!ready()) return noAiHtml('', '', showSetup() ? 'No AI connected.' : '');
  if (navigator.onLine === false) return '<span class="is-quiet">' + escapeHtml(L.AI_ERROR_PREFIX.flow + ' ' + L.aiErrorText('offline')) + '</span>';
  if (lastFlowErr) return '<span class="is-error">' + escapeHtml(L.AI_ERROR_PREFIX.flow + ' ' + lastFlowErr) + '</span>';
  if (!S.liveFlow) return '<span class="is-quiet">Live AI flow is off (uses AI). <button class="linkish" type="button" data-tab-go="ai">Turn it on in Settings</button></span>';
  return '';
}
// Keep the status line and "updated" time fresh without redrawing the flow.
setInterval(() => {
  const st = document.getElementById('ai-flow-status');
  // The mount is drawn after the deferred scripts finish. A slow/offline reload
  // can start this timer before FlowItems or aiReady exists.
  if (!st || R.tab !== 'flow') return;
  const html = flowStatusHtml();
  if (st.innerHTML !== html) st.innerHTML = html;
  const ag = document.getElementById('ai-flow-ago'); if (ag) ag.textContent = R.aiFlowAt ? 'Updated ' + agoText(R.aiFlowAt) + '.' : 'No AI updates yet.';
}, 1000);
function mapDocsNow() {
  if (!can('aiFlow')) return;
  if (!ready()) return toast(noAiText());
  if (!S.liveFlow) { S.liveFlow = true; saveSettings(); $('#live-flow').checked = true; toast('Turned Live AI flow on.'); }
  const speeches = [...new Set(DOCS.map((d) => L.docSpeech(d, FMT())).filter((sp) => sp && L.speechColumn(sp, FMT()) != null))];
  if (!speeches.length) return toast(DOCS.length ? 'Your docs are all set to "Context only". Pick a speech for each doc in Round.' : 'No docs yet. Add them in Round or in the Flow workspace.');
  lastFlowErr = '';
  // Skip a speech Claude is already working on, so one click never sends it twice.
  const started = speeches.filter((sp) => sp !== flowRunningId && scheduleFlow(sp, true));
  const running = speeches.includes(flowRunningId) ? ' (' + flowRunningId + ' is already in progress)' : '';
  toast(started.length ? 'Mapping docs onto ' + started.join(', ') + running + '. The AI maps one speech at a time.' : 'Nothing new to map' + running + '.');
}
function renderAIFlow() {
  const sheets = R.aiFlows || [];
  aiIdx = Math.min(aiIdx, Math.max(0, sheets.length - 1));
  const level = L.FLOW_LEVELS.includes(R.flowLevel) ? R.flowLevel : 'standard';
  const ago = agoText(R.aiFlowAt);
  $('#flow-tabs').innerHTML = viewToggle() + sheets.map((x, i) => sheetTab(x.name, `data-ai-sheet="${i}"`, i === aiIdx)).join('')
    + '<span class="tab-gap"></span>' + L.FLOW_LEVELS.map((lv) => `<button data-level="${lv}" class="${lv === level ? 'on' : ''}">${lv[0].toUpperCase() + lv.slice(1)}</button>`).join('')
    + '<span class="tab-gap"></span><button data-act="map-docs">Map docs to flow now</button>'
    + `<span class="muted" style="margin-left:var(--s2)" id="ai-flow-ago">Updated ${ago}.</span>` + sheetLearnLink((sheets[aiIdx] || {}).name)
    + `<div id="ai-flow-status">${flowStatusHtml()}</div>`
    + (sheets.length ? '' : `<p class="muted ai-flow-empty">${escapeHtml(L.AI_FLOW_EMPTY)}</p>`);
  const sh = sheets[aiIdx];
  // Every cell can be edited. An edited cell keeps the judge's text; if the AI writes something newer
  // underneath, a small bar offers "Use AI" or "Keep mine".
  setFlowCols();
  // Same column shell as renderFlow's My flow and L.emptyFlowHtml (logic/flow.js): change all three.
  $('#flow').innerHTML = sh
    ? FMT().flowColumns.map((c, i) => {
      const ed = sh.edits && sh.edits[i];
      const behind = L.editIsBehind(sh, i, FMT());
      return `<div class="col ${c.side}"><h3><span>${c.label}</span>${ed ? `<span class="chip con ai-protected" data-tip="You edited this cell. AI updates will not overwrite it.">${TabulaCore['ai-mark'].lockMark()}Edited</span>` : ''}<span class="col-mark"></span></h3>`
        + (behind ? `<div class="aibar">AI has a newer version. <button data-ai-use="${i}">Use AI</button><button data-ai-keep="${i}">Keep mine</button></div>` : ed ? `<div class="aibar quiet"><button data-ai-use="${i}">Undo my edit</button></div>` : '')
        + `<div class="flow-cell"><div class="flow-hl" aria-hidden="true"></div><textarea data-aicol="${i}" spellcheck="false" aria-label="${c.label} column, sheet ${escapeHtml(sh.name)}">${escapeHtml(L.flowCellText(sh, i, level, FMT()))}</textarea></div></div>`;
    }).join('')
    : L.emptyFlowHtml(FMT().flowColumns); // no sheet yet: the columns, empty, and the note above (L.AI_FLOW_EMPTY)
  markFlowColumns();
  paintAllFlowMarks();
}
function handleFlowSheetAction(e) {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.view) { R.flowView = b.dataset.view; save(); return renderFlow(); }
  if (b.dataset.aiSheet != null) { aiIdx = Number(b.dataset.aiSheet); return renderFlow(); }
  if (b.dataset.level) { R.flowLevel = b.dataset.level; save(); return renderFlow(); }
  if (b.dataset.act === 'map-docs') return mapDocsNow();
  if (b.dataset.i != null) R.flowIdx = Number(b.dataset.i);
  else if (b.dataset.act === 'add') return addSheet();
  else if (b.dataset.act === 'rename') return renameSheet();
  else if (b.dataset.act === 'del') return deleteSheet();
  else return;
  save(); renderFlow();
}
$('#flow-tabs').addEventListener('click', handleFlowSheetAction);
$('#flow-tools').addEventListener('click', handleFlowSheetAction);
$('#flow-doc-ai').addEventListener('click', handleFlowSheetAction);
// Sheet names come from the in-app dialog (spec 2.4 #5, #6); a deleted sheet has an Undo (#7).
// renderFlow() redraws the tab row, so focus goes back to a tab (the new or current sheet, or the clicked action).
function focusFlowTab(sel) {
  const el = $('.flowbar ' + sel) || $('#flow-tabs button.on[data-i]');
  if (!el) return;
  const disclosure = el.closest('details');
  if (disclosure) disclosure.open = true;
  el.focus();
}
// ⌘⇧→ / ⌘⇧← (docs/design/KEYBOARD.md): the next or previous sheet, with the flow cursor kept in the grid. The key
// stops at the ends (the palette rows wrap): past the last sheet it goes to "+ Sheet", so Enter there adds one.
function stepSheetKey(dir) {
  if (aiView()) { R.flowView = 'mine'; save(); }
  const n = flowSheets().length;
  const next = (R.flowIdx || 0) + dir;
  if (next >= n) { renderFlow(); focusFlowTab('[data-act="add"]'); announce('Last sheet. Press Enter to add a sheet.'); return; }
  if (next < 0) { announce('This is the first sheet.'); return; }
  R.flowIdx = next; save(); renderFlow();
  if (!FlowItems.focusCursor()) focusFlowTab('#flow-tabs button.on[data-i]');
  announce('Sheet ' + flowSheets()[next].name + '.');
}
const SHEET_INPUT = { label: 'Sheet name', placeholder: 'For example: DA, Cap K, T', maxLength: 40, emptyError: 'Type a name.' };
async function addSheet() {
  const n = await ask({ title: 'New sheet', input: SHEET_INPUT, buttons: [{ label: 'Cancel', value: null, kind: 'plain' }, { label: 'Add sheet', kind: 'primary' }] });
  if (!n) return;
  const f = FlowItems.flow();
  if (f) { L.atomicFlow.addSheet(f, n); R.flowIdx = f.sheets.length - 1; }
  else { R.flows.push({ name: n, cells: {} }); R.flowIdx = R.flows.length - 1; }
  save(); renderFlow(); focusFlowTab('button.on[data-i]');
}
async function renameSheet() {
  const sheets = flowSheets();
  const f = sheets[R.flowIdx]; if (!f) return;
  const n = await ask({ title: 'Rename sheet', input: Object.assign({}, SHEET_INPUT, { value: f.name }), buttons: [{ label: 'Cancel', value: null, kind: 'plain' }, { label: 'Save', kind: 'primary' }] });
  if (!n || !flowSheets().includes(f)) return;
  f.name = n; save(); renderFlow(); focusFlowTab('[data-act="rename"]');
}
// Duplicate the open sheet (palette, spec 5.4): the copy goes right after it, with "copy" in the name, and opens.
function duplicateSheet() {
  const atomic = FlowItems.flow();
  if (atomic) return duplicateItemSheet(atomic);
  const f = R.flows[R.flowIdx]; if (!f) return;
  const name = (f.name + ' copy').slice(0, 40);
  R.flows.splice(R.flowIdx + 1, 0, { name, cells: JSON.parse(JSON.stringify(f.cells || {})) });
  R.flowIdx += 1; save(); renderFlow(); focusFlowTab('button.on[data-i]');
  toast('Sheet "' + name + '" added.');
}
function flowSheets() { return FlowItems.flow()?.sheets || R.flows; }

function duplicateItemSheet(flow) {
  const copy = L.atomicFlow.cloneSheet(flow, R.flowIdx);
  if (!copy) return;
  R.flowIdx += 1;
  save(); renderFlow(); focusFlowTab('button.on[data-i]');
  toast('Sheet "' + copy.name + '" added.');
}

function deleteItemSheet(flow) {
  if (flow.sheets.length < 2) return toast(ONE_SHEET);
  const index = R.flowIdx;
  const [sheet] = flow.sheets.splice(index, 1);
  const entries = L.atomicFlow.live(flow).filter((entry) => sheet.groups.some((group) => group.id === entry.group));
  const references = L.atomicFlow.references(flow).filter(ref => sheet.groups.some(group => group.id === ref.group));
  references.forEach(ref => { ref.removed = true; });
  entries.forEach(L.atomicFlow.removeItem);
  R.flowIdx = Math.min(index, flow.sheets.length - 1);
  save(); renderFlow(); focusFlowTab('[data-act="del"]');
  undoToast('Sheet "' + sheet.name + '" deleted.', 'delete sheet ' + sheet.name, () => {
    if (R.itemFlow !== flow) { toast('A new round started, so the sheet cannot come back.'); return false; }
    flow.sheets.splice(index, 0, sheet);
    entries.forEach(L.atomicFlow.restoreItem);
    references.forEach(ref => { delete ref.removed; });
    R.flowIdx = index;
    save(); if (R.tab === 'flow') renderFlow();
  }, 'Sheet restored.');
}

const ONE_SHEET = 'A round needs at least one sheet.';
function deleteSheet() {
  const atomic = FlowItems.flow();
  if (atomic) return deleteItemSheet(atomic);
  if (R.flows.length < 2) return toast(ONE_SHEET);
  const { list, undo } = L.removeAt(R.flows, R.flowIdx);
  if (!undo) return;
  const wasIdx = R.flowIdx;
  R.flows = list; R.flowIdx = Math.min(wasIdx, list.length - 1); save(); renderFlow(); focusFlowTab('[data-act="del"]');
  const token = Object.assign({ roundId: R.id }, undo);
  undoToast('Sheet "' + undo.item.name + '" deleted.', 'delete sheet ' + undo.item.name, () => {
    // A new round may have started since the delete; the sheet never goes into a different round.
    const back = L.undoSheetDelete(R, token);
    if (!back) { toast('A new round started, so the sheet cannot come back.'); return false; }
    R.flows = back.flows; R.flowIdx = back.flowIdx; save(); if (R.tab === 'flow') renderFlow();
  }, 'Sheet "' + undo.item.name + '" restored.');
}
// Option B (Q-8): the mark layer. Behind each flow textarea sits a mirror (.flow-hl) with the same font, padding,
// wrapping and scroll position. It shows the same text, see-through, with a light shade on typed marks such as
// "ext", "*" or "L/T" (L.flowMarkTokens). The textarea stays on top, so the caret, selection, undo and screen
// readers work as before, and the saved flow is still plain text. One div per line, and a keystroke repaints only
// the lines that changed, so a column of thousands of lines stays fast.
const flowMarkLines = new WeakMap();
function paintFlowMarks(ta) {
  const hl = ta.previousElementSibling;
  if (!hl || !hl.classList.contains('flow-hl')) return;
  const lines = ta.value.split('\n');
  const old = flowMarkLines.get(ta);
  if (!old || hl.childElementCount !== old.length) {
    hl.innerHTML = lines.map((ln) => '<div>' + L.flowMarkHtml(ln) + '</div>').join('');
  } else {
    const d = L.flowLinesChanged(old, lines);
    const kids = hl.children;
    const before = kids[d.oldTo] || null;
    for (let i = d.oldTo - 1; i >= d.from; i--) kids[i].remove();
    if (d.newTo > d.from) {
      const html = lines.slice(d.from, d.newTo).map((ln) => '<div>' + L.flowMarkHtml(ln) + '</div>').join('');
      if (before) before.insertAdjacentHTML('beforebegin', html); else hl.insertAdjacentHTML('beforeend', html);
    }
  }
  flowMarkLines.set(ta, lines);
  hl.scrollTop = ta.scrollTop;
}
function paintAllFlowMarks() { document.querySelectorAll('#flow .flow-cell textarea').forEach(paintFlowMarks); }
// Scroll does not bubble, so listen in the capture phase. A resize or a new font size reflows both the same way.
$('#flow').addEventListener('scroll', (e) => {
  const ta = e.target;
  if (ta.tagName === 'TEXTAREA' && ta.previousElementSibling && ta.previousElementSibling.classList.contains('flow-hl')) ta.previousElementSibling.scrollTop = ta.scrollTop;
}, true);
$('#flow').addEventListener('input', (e) => {
  if (e.target.tagName === 'TEXTAREA') paintFlowMarks(e.target);
  const aicol = e.target.dataset.aicol;
  if (aicol != null) {
    const sh = (R.aiFlows || [])[aiIdx]; if (!sh) return;
    const wasEdited = Boolean(sh.edits && sh.edits[aicol]);
    (sh.edits ??= {})[aicol] = { text: e.target.value, base: (sh.edits[aicol] && sh.edits[aicol].base) ?? L.aiFlowCell(sh, Number(aicol), 'standard', FMT()) };
    save();
    if (!wasEdited) { const h = e.target.closest('.col').querySelector('h3'); if (h && !h.querySelector('.chip')) h.querySelector('.col-mark').insertAdjacentHTML('beforebegin', `<span class="chip con ai-protected" data-tip="You edited this cell. AI updates will not overwrite it.">${TabulaCore['ai-mark'].lockMark()}Edited</span>`); }
    return;
  }
  const col = e.target.dataset.col; if (col == null) return;
  (R.flows[R.flowIdx].cells ??= {})[col] = e.target.value; save();
});
$('#flow').addEventListener('click', (e) => {
  const use = e.target.dataset.aiUse, keep = e.target.dataset.aiKeep;
  const sh = (R.aiFlows || [])[aiIdx]; if (!sh || (use == null && keep == null)) return;
  if (use != null) delete sh.edits[use];
  if (keep != null) sh.edits[keep].base = L.aiFlowCell(sh, Number(keep), 'standard', FMT());
  save(); renderFlow();
});
// Do not redraw the AI flow under the judge's cursor; redraw when they leave the cell instead.
let flowRedrawPending = false;
// The AI gate changed. While the judge works in their own flow, it is not rebuilt, so the cursor and the words stay: the
// AI parts carry data-ai and hide by CSS at once, and parts that open show at the next redraw.
let drawnAiView = false;
function redrawFlowForAI(quiet) {
  const at = document.activeElement;
  const inAiView = !FlowItems.flow() && (drawnAiView || aiView()); // the item flow has no AI view, whatever an older round saved
  if (!quiet || inAiView || !at || at === document.body || !at.closest('#tab-flow')) return renderFlow();
  const label = document.querySelector('label[for="flow-note-length"]');
  if (label) label.textContent = can('aiFlow') ? 'AI note length' : 'Note length';
  const doc = $('#flow-doc-ai'); if (doc) doc.hidden = !can('aiFlow');
}
function redrawAIFlowSafely() {
  if (document.activeElement && document.activeElement.dataset && document.activeElement.dataset.aicol != null) { flowRedrawPending = true; return; }
  renderFlow();
}
$('#flow').addEventListener('focusout', () => { if (flowRedrawPending) { flowRedrawPending = false; setTimeout(renderFlow, 0); } });
// A sheet tab: the short name on the tab, the full argument name on a long hover (data-tip) and for screen readers.
function sheetTab(name, attr, on) {
  const { short, full } = L.sheetLabel(name);
  return `<button ${attr} class="${on ? 'on' : ''}"${full ? ` data-tip="${escapeHtml(full)}" aria-label="${escapeHtml(full)}"` : ''}>${escapeHtml(short)}</button>`;
}
// Label tips (data-tip) and help bubbles (?) are one module in ui.js (V11, spec 4.4).
// Status colour comes only from the .is-error / .is-caution / .is-ok classes (spec colour rule 4). .is-quiet is not a
// status colour: it is the one class for calm, muted status text (offline, busy, no AI), here and in rendered HTML.
// kind: 'error' | 'caution' | 'ok' | 'quiet' | '' (none). The words beside the colour always carry the meaning.
function tone(el, kind) {
  el.classList.remove('is-error', 'is-caution', 'is-ok', 'is-quiet');
  if (kind) el.classList.add('is-' + kind);
}
function escapeHtml(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
