// Speech focus is a projection of the existing item model. It owns navigation and drafts,
// not another flow, clock, importer, or reconciliation engine.
'use strict';
const FlowMobile = (() => {
  const A = L.atomicFlow, esc = escapeHtml;
  const media = matchMedia('(max-width: 819.98px)');
  // `open` is the one panel the Flow tool buttons show: null, 'add', 'compare', 'check', 'tools' or 'related'. The body
  // class, the button states, the composer and the check panel (FlowItems.render) all follow it. `compare` is the speech
  // compared with and `related` the entry shown; they matter only while their panel is open. state().composing keeps
  // 'add' open across a reload.
  let open = null, compare = null, related = null, round = null;
  const active = () => media.matches && Boolean(A.migrate(R));
  const state = () => {
    if (!R.mobileFlow || typeof R.mobileFlow !== 'object' || Array.isArray(R.mobileFlow)) R.mobileFlow = {};
    return R.mobileFlow;
  };
  function speech() {
    const selected = state().speech, f = FMT();
    if (selected === 'unspecified' || f.flowSpeeches.includes(selected)) return selected;
    if (state().composing === true && f.flowSpeeches.includes(state().adding)) return state().adding; // Add is open: it stays on its speech
    return f.speeches.slice(0, R.cur + 1).reverse().find(s => f.flowSpeeches.includes(s.id))?.id || f.flowSpeeches[0];
  }
  // The speech of the clock or in view changed. An open Add form with no words follows it; with words it stays on its speech.
  // -> does the flow now show another speech than the one drawn?
  function clockMoved() {
    const s = state();
    if (s.adding && !Object.values(draftFor(s.adding + ':' + s.group)).some(v => typeof v === 'string' && v.trim())) { s.adding = undefined; if (s.composing === true) s.adding = speech(); save(); } // the first word typed holds it there
    return speech() !== $('#mobile-speech').value;
  }
  const matches = (e, id) => id === 'unspecified' ? e.speech == null : e.speech === id;
  const name = (id) => id === 'unspecified' ? 'Speech unspecified' : L.shortSpeech(id);
  function resetRound() { if (round !== R) { form.removeAttribute('data-target'); round = R; compare = related = null; open = state().composing === true ? 'add' : null; } }
  // Another speech or entry in view closes Compare and Related; Add, Check and Flow tools stay open.
  const leaveView = () => { if (open === 'compare' || open === 'related') open = null; };
  function choose(id) {
    state().speech = id; leaveView(); save();
    renderTranscript();
    FlowItems.render('#mobile-speech');
    $('#flow').scrollTop = 0;
  }
  // The phone Add form has the same four fields as the desktop entry editor (FlowItems editorHtml) and saves through
  // the same A.addItem, so an entry added on a phone is the same as one added on a desktop. The field list comes from
  // FlowItems, which loads after this file, so it is read when a handler runs.
  const fieldList = () => FlowItems.FIELDS;
  const form = $('#flow-mobile-compose'), field = (name) => form.elements[name];
  const status = document.createElement('span');
  status.className = 'mobile-save';
  status.setAttribute('role', 'status');
  form.querySelector('.mobile-compose-head').appendChild(status);
  // Saves write the whole round. Changing speeches or opening Add can fail or retry a draft too.
  let savedText = '';
  function showSave(ok = !lastSave.err) {
    const text = ok ? savedText : 'Not saved';
    if (text !== status.textContent) status.textContent = text;
    status.classList.toggle('is-error', !ok);
  }
  // A draft is { title, author, date, notes } per speech and group. An older draft is the title as a string.
  function draftFor(key) {
    const d = state().drafts?.[key];
    if (typeof d === 'string') return { title: d };
    return d && typeof d === 'object' && !Array.isArray(d) ? d : {};
  }
  const relatedItems = (f, entry) => A.live(f).filter(e => e.id !== entry.id &&
    (entry.links.includes(e.id) || e.links.includes(entry.id) || entry.card === e.card));
  function controls(f, current, editing) {
    resetRound();
    // A removed editor cannot emit focusout; restore the chrome after Save/Cancel.
    if (!editing && !document.activeElement.closest('#flow-mobile-compose')) document.body.classList.remove('mobile-typing');
    const on = active();
    document.body.classList.toggle('mobile-flow-enabled', on);
    document.body.classList.toggle('mobile-tools-open', on && open === 'tools');
    $('#flow-mobile-head').hidden = !on;
    $('#flow-mobile-compose').hidden = !on || Boolean(editing) || open !== 'add' || speech() === 'unspecified';
    if (!on) return;
    // Add, Compare, Check and Flow tools are one tab set: the row stays, and the open one shows selected.
    // Add and Flow tools show or hide a separate region, so they say aria-expanded and name it with aria-controls.
    // Compare and Check change how the flow below shows, in place, so they are toggle buttons (aria-pressed).
    const toggle = $('#mobile-compose-toggle');
    toggle.disabled = Boolean(editing) || speech() === 'unspecified';
    // While the entry editor is open, Add is disabled and its composer is hidden, so it is not expanded or selected.
    toggle.setAttribute('aria-expanded', String(open === 'add' && !toggle.disabled));
    const viewed = speech(), ids = [...FMT().flowSpeeches];
    const live = A.live(f), counts = new Map();
    const groupsHere = new Set(current.groups.map(g => g.id));
    for (const e of live) {
      const id = e.speech ?? 'unspecified';
      if (groupsHere.has(e.group)) counts.set(id, (counts.get(id) || 0) + 1);
    }
    for (const ref of A.references(f)) {
      if (!groupsHere.has(ref.group)) continue;
      const id = A.referenceEntry(f, ref).speech ?? 'unspecified';
      counts.set(id, (counts.get(id) || 0) + 1);
    }
    if (live.some(e => e.speech == null) || viewed === 'unspecified') ids.push('unspecified');
    const picker = $('#mobile-speech');
    picker.innerHTML = ids.map(id => {
      const n = counts.get(id);
      const suffix = n ? ' · ' + n + (n === 1 ? ' entry' : ' entries') : '';
      return `<option value="${esc(id)}">${esc(name(id))}${suffix}</option>`;
    }).join('');
    picker.value = viewed;
    $('#mobile-previous').disabled = ids.indexOf(viewed) <= 0;
    $('#mobile-next').disabled = ids.indexOf(viewed) === ids.length - 1;
    const groups = current.groups;
    $('#flow-mobile-compose .mobile-compose-target').hidden = groups.length === 1;
    if (!groups.some(g => g.id === state().group)) state().group = groups[0].id;
    $('#mobile-group').innerHTML = groups.map(g => `<option value="${esc(g.id)}">${esc(g.name === 'General' ? current.name : g.name)}</option>`).join('');
    $('#mobile-group').value = state().group;
    const key = viewed + ':' + state().group;
    // Do not reset the caret or replace the fields during a transcript redraw.
    if (form.dataset.target !== key) {
      form.dataset.target = key;
      const draft = draftFor(key);
      savedText = Object.values(draft).some(Boolean) ? 'Draft saved here' : '';
      for (const n of fieldList()) field(n).value = typeof draft[n] === 'string' ? draft[n] : '';
    }
    if (!$('#flow-mobile-compose').hidden && state().composing === true) state().adding = viewed;
    showSave();
    $('#mobile-add-label').textContent = 'Add an entry to ' + name(viewed);
    $('#mobile-compare').setAttribute('aria-pressed', String(open === 'compare'));
    $('#mobile-check').setAttribute('aria-pressed', String(open === 'check'));
    $('#mobile-tools').setAttribute('aria-expanded', String(open === 'tools'));
    clockLabel();
  }
  function clockLabel() {
    if (!active() || !$('#mobile-view-label')) return;
    const viewed = speech(), timed = runSp().id;
    $('#mobile-view-label').closest('.mobile-view-line').hidden = viewed === timed;
    $('#mobile-view-label').textContent = 'Clock · ' + L.shortSpeech(timed) + (R.run ? ' running' : ' paused');
    const back = $('#mobile-return');
    back.hidden = viewed === timed || !FMT().flowSpeeches.includes(timed);
    back.textContent = 'View ' + L.shortSpeech(timed);
  }
  function groupHtml(f, current, group, speechId, entries, entryHtml, editor, editorHtml, referenceHtml) {
    const list = A.rows(f, group).flatMap(row => row.items.filter(e => matches(e, speechId)));
    const refs = A.references(f).filter(ref => ref.group === group.id && matches(A.referenceEntry(f, ref), speechId));
    const editing = editor && editor.group === group.id && (editor.speech === speechId || (speechId === 'unspecified' && editor.speech == null));
    return `<section class="mobile-group" data-group="${esc(group.id)}"><div class="item-group" data-group="${esc(group.id)}" tabindex="0" aria-haspopup="menu" aria-label="${esc(group.name)} argument group"><strong>${esc(group.name === 'General' ? current.name : group.name)}</strong><div class="item-tools"><button type="button" data-item-action="group-options" aria-label="Options for ${esc(group.name)} argument group" aria-haspopup="menu">⋯</button></div></div>
      ${list.map(e => `<div class="mobile-entry" data-group="${esc(e.group)}" data-column="${A.columnOf(FMT(), e)}">${e.id === editor?.id ? editorHtml() : entryHtml(e, speechId === 'unspecified', entries)}</div>`).join('')}
      ${refs.map(referenceHtml).join('')}
      ${editing && !editor.id ? editorHtml() : ''}
      ${!list.length && !refs.length && !editing && open !== 'add' ? `<p class="mobile-empty">${speechId === 'unspecified' ? 'No unassigned entries in this group.' : current.groups.length === 1 ? 'Choose Add for your first ' + esc(name(speechId)) + ' entry.' : 'No entries yet.'}</p>` : ''}
      ${(group.legacyDetails || []).map(old => `<details><summary>Original details · ${esc(old.speech)}</summary><p class="mobile-original">${esc(old.detailed || old.brief)}</p></details>`).join('')}
    </section>`;
  }
  function html(f, current, entries, entryHtml, editor, editorHtml, referenceHtml) {
    if (open === 'related') {
      const entry = A.byId(entries, related);
      if (!entry) open = null;
      else return `<section class="mobile-related" aria-label="Related arguments"><div class="mobile-panel-head"><h2>Related arguments</h2><button type="button" data-mobile="close-related">Back to speech</button></div>
        ${[entry, ...relatedItems(f, entry)].sort((a,b) => A.speechIndex(FMT(), a.speech) - A.speechIndex(FMT(), b.speech)).map(e => `<h3>${esc(e.speech || 'Speech unspecified')}${e.id === entry.id ? ' · Selected' : ''}</h3><div data-group="${esc(e.group)}" data-column="${A.columnOf(FMT(),e)}">${e.id === editor?.id ? editorHtml() : entryHtml(e, false, entries)}</div>`).join('')}
        ${entry.speech && A.targets(f, { speech: FMT().flowSpeeches.at(-1) }, FMT()).includes(entry) ? `<button type="button" data-mobile="respond" data-id="${esc(entry.id)}">Respond in a later speech</button>` : ''}</section>`;
    }
    if (open === 'compare') {
      const refsFor = (group, row, id) => A.references(f).filter(ref => ref.group === group.id && ref.row === row.id && matches(A.referenceEntry(f, ref), id));
      const options = FMT().flowSpeeches.filter(id => id !== speech());
      if (!options.includes(compare)) compare = options[0];
      return `<section class="mobile-comparison" aria-label="Compare speeches"><div class="mobile-panel-head mobile-compare-head"><h2 id="mobile-compare-title">Compare ${esc(name(speech()))}</h2><button type="button" data-mobile="close-compare">Back to speech</button><div class="mobile-compare-pick"><label id="mobile-compare-with" for="mobile-compare-speech">with</label><select id="mobile-compare-speech" class="mobile-compare-select" aria-labelledby="mobile-compare-title mobile-compare-with">${options.map(id => `<option${id === compare ? ' selected' : ''}>${esc(id)}</option>`).join('')}</select></div></div>
      ${current.groups.map(g => `<h3>${esc(g.name)}</h3>` + A.rows(f, g).filter(r => r.items.some(e => matches(e, speech()) || e.speech === compare) || [compare, speech()].some(id => refsFor(g, r, id).length)).map(row => `<div class="mobile-compare-row" data-row="${esc(row.id)}">${[compare, speech()].map(id => `<div data-group="${esc(g.id)}" data-column="${L.speechColumn(id, FMT())}">${row.items.filter(e => matches(e,id)).map(e => e.id === editor?.id ? editorHtml() : entryHtml(e,false,entries)).join('') + refsFor(g, row, id).map(referenceHtml).join('') || '<p class="mobile-empty">No entry in this row</p>'}</div>`).join('')}</div>`).join('')).join('')}</section>`;
    }
    return current.groups.map(g => groupHtml(f,current,g,speech(),entries,entryHtml,editor,editorHtml,referenceHtml)).join('');
  }
  function reveal(entry) {
    if (!active()) return;
    state().speech = entry.speech || 'unspecified';
    leaveView();
    renderTranscript();
  }
  // Where focus goes when a panel opens, and the button that gets it back when that panel closes.
  const FOCUS_IN = { add: '#mobile-analytic', compare: '#mobile-compare-speech', check: '[data-item-review]', tools: '#mobile-tools', related: '[data-mobile="close-related"]' };
  const FOCUS_BACK = { add: '#mobile-compose-toggle', compare: '#mobile-compare', check: '#mobile-check', tools: '#mobile-tools', related: '#mobile-speech' };
  // Shows one panel (null: none) and closes the others. The only place `open` changes on a button press.
  function panel(name, focus) {
    const was = open;
    open = name || null;
    if (open === 'compare' && was !== 'compare') compare = FMT().flowSpeeches.find(id => id !== speech());
    state().composing = open === 'add';
    delete state().adding;
    if (open !== 'add') document.body.classList.remove('mobile-typing');
    save();
    FlowItems.render(focus || (open ? FOCUS_IN[open] : FOCUS_BACK[was]));
  }
  // A Flow tool button: pressing the open one closes it, pressing another one switches to it.
  const press = (name) => panel(open === name ? null : name);
  function showRelated(id) { related = id; panel('related'); }
  function closeComposer() { panel(null, '#mobile-compose-toggle'); }
  $('#mobile-compose-close').addEventListener('click', closeComposer);
  $('#mobile-compose-toggle').addEventListener('click', () => press('add'));
  form.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !e.isComposing) { e.preventDefault(); e.stopPropagation(); closeComposer(); }
  });
  $('#mobile-speech').addEventListener('change', e => choose(e.target.value));
  for (const [id, step] of [['mobile-previous',-1],['mobile-next',1]]) $('#' + id).addEventListener('click', () => {
    const ids = [...$('#mobile-speech').options].map(o => o.value); const next = ids[ids.indexOf(speech()) + step]; if (next) choose(next);
  });
  $('#mobile-return').addEventListener('click', () => choose(runSp().id));
  $('#mobile-compare').addEventListener('click', () => press('compare'));
  $('#mobile-check').addEventListener('click', () => press('check'));
  $('#mobile-tools').addEventListener('click', () => press('tools'));
  $('#mobile-clock').addEventListener('click', () => $('#phone-show-clock').click());
  $('#mobile-group').addEventListener('change', e => { state().group = e.target.value; save(); FlowItems.redraw(); });
  form.addEventListener('input', e => {
    const FIELDS = fieldList(); if (!FIELDS.includes(e.target.name)) return;
    if (!state().drafts || typeof state().drafts !== 'object' || Array.isArray(state().drafts)) state().drafts = {};
    const draft = Object.fromEntries(FIELDS.map(n => [n, field(n).value]));
    if (FIELDS.some(n => draft[n])) state().drafts[form.dataset.target] = draft;
    else delete state().drafts[form.dataset.target];
    savedText = state().drafts[form.dataset.target] ? 'Draft saved here' : '';
    showSave(save());
  });
  form.addEventListener('submit', e => {
    e.preventDefault();
    const FIELDS = fieldList();
    // Title is trimmed as before; the other fields go to A.addItem as typed, the same as the desktop editor.
    const fields = Object.fromEntries(FIELDS.map(n => [n, n === 'title' ? field(n).value.trim() : field(n).value]));
    // The entry goes to the speech and the group that the form names, also when the clock is on another speech by now.
    const [target, group] = String(form.dataset.target || '').split(':');
    if (!fields.title || !FMT().flowSpeeches.includes(target)) return;
    const f = A.migrate(R), g = A.groupOf(f, group); if (!g) return;
    const entry = A.addItem(f, g, target, fields);
    if (!entry) return;
    // The form stays open for the next entry: all fields clear and Title gets focus.
    state().drafts ??= {}; delete state().drafts[form.dataset.target];
    for (const n of FIELDS) field(n).value = '';
    savedText = 'Saved here';
    const ok = save();
    FlowItems.redraw(); field('title').focus();
    showSave(ok);
    $(`[data-entry="${CSS.escape(entry.id)}"]`)?.scrollIntoView({block:'nearest'});
  });
  // Enter saves and Shift + Enter adds a line, in Title and Notes the same as in the desktop entry editor.
  // In Author and Year, Enter submits the form by itself. Ctrl/⌘ + Enter does not save there either, as in Title and
  // Notes: it only goes on to the clock shortcut.
  form.addEventListener('keydown', e => {
    if (e.target.localName === 'input') {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.shiftKey) e.preventDefault();
      return;
    }
    if (e.target.localName !== 'textarea') return;
    if (e.isComposing || e.keyCode === 229 || e.key !== 'Enter' || e.altKey) return;
    if (e.shiftKey && !e.ctrlKey && !e.metaKey) return;
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey) return;
    e.preventDefault(); e.stopPropagation(); form.requestSubmit();
  });
  $('#flow').addEventListener('change', e => { if (e.target.id === 'mobile-compare-speech') { compare = e.target.value; FlowItems.render('#mobile-compare-speech'); } });
  $('#flow').addEventListener('click', async e => {
    const b = e.target.closest('[data-mobile]'); if (!b) return;
    if (b.dataset.mobile === 'close-related' || b.dataset.mobile === 'close-compare') panel(null, '#mobile-speech');
    if (b.dataset.mobile === 'respond') {
      const originalRound = R, f = A.migrate(R), entry = A.byId(A.live(f),b.dataset.id); if (!entry) return;
      const later = FMT().flowSpeeches.filter(id => A.speechIndex(FMT(),id) > A.speechIndex(FMT(),entry.speech));
      const choice = await ask({ title:'Response speech', radios:{legend:'Write your response in',name:'mobile-response',options:later.map(value => ({value,label:value})),value:later.includes(speech()) ? speech() : later[0]},buttons:[{label:'Cancel',value:null},{label:'Continue',value:true,kind:'primary'}] });
      if (!choice || R !== originalRound || entry.removed) return;
      reveal({ speech: choice.choice });
      R.flowIdx = f.sheets.indexOf(A.sheetOf(f,entry.group));
      FlowItems.respond(entry,choice.choice);
    }
  });
  const resize = () => { if (typeof FlowItems !== 'undefined' && typeof aiReady === 'function') { if (R.tab === 'flow') { FlowItems.redraw(); renderTranscript(); } clockLabel(); } };
  media.addEventListener('change',resize);
  function viewport() {
    const vv = window.visualViewport;
    const inset = active() && vv && vv.scale === 1 ? Math.max(0,innerHeight-vv.height-vv.offsetTop) : 0;
    document.documentElement.style.setProperty('--mobile-keyboard',inset+'px');
  }
  window.visualViewport?.addEventListener('resize',viewport);
  window.visualViewport?.addEventListener('scroll',viewport);
  window.addEventListener('resize',viewport);
  const inEntryForm = el => Boolean(el?.closest('#flow-mobile-compose, .item-editor'));
  document.addEventListener('focusin',e => { if (active()) { document.body.classList.toggle('mobile-typing', inEntryForm(e.target)); viewport(); } });
  document.addEventListener('focusout',() => setTimeout(() => { if (!inEntryForm(document.activeElement)) document.body.classList.remove('mobile-typing'); viewport(); },0));
  new ResizeObserver(() => document.documentElement.style.setProperty('--mobile-compose-h', Math.ceil($('#flow-mobile-compose').getBoundingClientRect().height)+'px')).observe($('#flow-mobile-compose'));
  viewport();
  return { active, speech, controls, html, reveal, relatedItems, showRelated, panel, panelOpen: () => open, clockLabel, clockMoved };
})();
