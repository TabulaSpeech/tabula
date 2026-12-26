// The item flow grid. The saved model lives in logic/atomic-flow.js.
'use strict';

const FlowItems = (() => {
  const A = L.atomicFlow;
  const AI = L.flowReconcile;
  const grid = $('#flow');
  const tabs = $('#flow-tabs');
  const tools = $('#flow-tools');
  const esc = escapeHtml;
  const flow = () => A.migrate(R);
  const sheet = () => flow()?.sheets[R.flowIdx];
  const level = () => L.FLOW_LEVELS.includes(R.flowLevel) ? R.flowLevel : 'standard';
  const labels = { auto: 'Automatic', approve: 'Ask me first', off: 'Off' };
  const fieldNames = { title: 'Title', author: 'Author', date: 'Date', notes: 'Notes' };
  const grip = '<svg class="item-grip" width="16" height="20" viewBox="0 0 16 20" aria-hidden="true"><g fill="currentColor"><circle cx="5" cy="5" r="1.5"/><circle cx="11" cy="5" r="1.5"/><circle cx="5" cy="10" r="1.5"/><circle cx="11" cy="10" r="1.5"/><circle cx="5" cy="15" r="1.5"/><circle cx="11" cy="15" r="1.5"/></g></svg>';
  let editor, move, reviewSpeech, itemMenu, drag, pending, composing;
  let contextMenu = null;
  let lastRound, phoneRound;
  let detailDialog, detailEntry, detailRound, detailOpener;
  let touchDrag, suppressDragClick = false;
  function closeDetail() {
    const id = detailEntry;
    detailDialog?.remove(); detailDialog = null; detailEntry = null;
    if (detailOpener?.isConnected) detailOpener.focus();
    else grid.querySelector(`[data-entry="${CSS.escape(id || '')}"] .item-text`)?.focus();
  }
  function anchorPanel(node, entry) {
    const card = grid.querySelector(`[data-entry="${CSS.escape(entry.id)}"]`);
    const rect = card?.getBoundingClientRect();
    const height = node.getBoundingClientRect().height, width = node.getBoundingClientRect().width;
    node.style.inset = 'auto';
    node.style.left = Math.max(12, Math.min(rect?.left ?? 12, innerWidth - width - 12)) + 'px';
    node.style.top = Math.max(12, Math.min(rect?.top ?? 12, innerHeight - height - 12)) + 'px';
  }
  window.addEventListener('resize', () => {
    if (detailDialog?.dataset.anchored) {
      const entry = A.byId(A.live(flow()), detailEntry);
      if (entry) anchorPanel(detailDialog, entry);
    }
  });
  function statusHtml(entry) {
    const icons = {unconfirmed: '○', read: '✓', unread: '⊘'};
    return `<div class="item-read-controls" role="group" aria-label="Read status">${['unconfirmed', 'read', 'unread'].map(status => `<button type="button" data-read-status="${status}" aria-label="${esc(A.LABELS[status])}" data-tip="${esc(A.LABELS[status])}" aria-pressed="${entry.status === status}"><span aria-hidden="true">${icons[status]}</span></button>`).join('')}</div>`;
  }
  function showLabelPicker(entry) {
    if (!detailDialog) detailOpener = document.activeElement;
    detailDialog?.remove(); detailEntry = entry.id; detailRound = R;
    const round = R, selected = typeof entry.notation === 'string' ? entry.notation : 'auto';
    const codes = [...Object.keys(FlowNotation.labels), ...Array.from({length: 9}, (_, i) => 'A' + (i + 1))];
    if (FlowNotation.name(selected) && !codes.includes(selected)) codes.push(selected);
    const options = [['auto', 'Automatic'], ['', 'No label'], ...codes.map(code => [code, FlowNotation.name(code)])];
    const node = document.createElement('dialog');
    node.className = 'flow-entry-detail flow-label-picker'; node.dataset.anchored = 'true';
    node.setAttribute('aria-label', 'Argument label');
    node.innerHTML = `<div class="flow-detail-head"><strong>Argument label</strong><button type="button" data-label-close aria-label="Close argument labels">×</button></div><div class="argument-labels">${options.map(([value, label]) => `<button type="button" data-label-value="${esc(value)}" aria-label="${esc(label)}" data-tip="${esc(label)}" aria-pressed="${selected === value}">${esc(value === 'auto' || value === '' ? label : value)}</button>`).join('')}</div>`;
    document.body.append(node); detailDialog = node;
    node.addEventListener('cancel', e => { e.preventDefault(); closeDetail(); });
    node.addEventListener('click', e => {
      if (e.target.closest('[data-label-close]')) return closeDetail();
      const button = e.target.closest('[data-label-value]');
      if (!button || R !== round || !A.live(flow()).includes(entry)) return;
      const value = button.dataset.labelValue;
      if (value === 'auto') delete entry.notation; else entry.notation = value;
      entry.rev++; save(); closeDetail(); render(`[data-entry="${CSS.escape(entry.id)}"] [data-item-action="label"]`);
    });
    node.showModal(); anchorPanel(node, entry); node.querySelector('[aria-pressed="true"]').focus();
  }
  function showDetail(entry) {
    if (!entry) return;
    if (!detailDialog) detailOpener = document.activeElement;
    detailDialog?.remove();
    detailEntry = entry.id; detailRound = R;
    const requested = R.flowDetailLevels?.[entry.id];
    const selected = L.FLOW_LEVELS.includes(requested) ? requested : level();
    const personal = A.hasPersonalNotes(entry);
    const summary = selected === 'brief' ? entry.detail?.brief || entry.title : selected === 'detailed' ? entry.detail?.detailed || entry.title : entry.detail?.standard || entry.title;
    const node = document.createElement('dialog');
    node.className = 'flow-entry-detail'; node.dataset.anchored = 'true';
    node.setAttribute('aria-labelledby', 'flow-detail-title');
    node.innerHTML = `<div class="flow-detail-head"><span>${esc(entry.speech || 'Speech unspecified')}</span><select id="entry-detail-level" aria-label="Level of detail">${L.FLOW_LEVELS.map(x => `<option value="${x}"${x === selected ? ' selected' : ''}>${x[0].toUpperCase() + x.slice(1)}</option>`).join('')}</select><button type="button" data-detail-close aria-label="Close entry details">×</button></div>
      ${notationHtml(entry, true)}<h2 id="flow-detail-title">${esc(entry.title)}</h2><div class="detail-citation">${FlowSource.html(entry)}${esc([entry.author, entry.date].filter(Boolean).join(' · '))}</div>

      ${summary !== entry.title ? `<p class="detail-summary">${esc(summary)}</p>` : ''}
      ${entry.notes && (personal || (selected === 'detailed' && entry.notes !== summary)) ? `<section class="${personal ? 'personal-note' : 'source-note'}"><h3>${personal ? 'My notes' : 'Source notes'}</h3><p>${esc(entry.notes)}</p></section>` : ''}
      ${selected === 'detailed' ? (entry.observations || []).map(e => `<blockquote>${esc(e.quote)}</blockquote>`).join('') : ''}
      ${entry.links.length ? `<h3>Answers</h3><ul>${entry.links.map(id => A.byId(flow().items, id)).filter(Boolean).map(e => `<li>${esc((e.speech || '') + ' · ' + e.title)}</li>`).join('')}</ul>` : ''}

      <div class="flow-detail-footer"><div class="flow-detail-actions"><button type="button" data-detail-edit aria-label="Edit entry">Edit</button><button type="button" data-detail-previous aria-label="Previous"><span class="detail-nav-label">Previous</span><span class="detail-nav-arrow" aria-hidden="true">‹</span></button><button type="button" data-detail-next aria-label="Next"><span class="detail-nav-label">Next</span><span class="detail-nav-arrow" aria-hidden="true">›</span></button></div>${statusHtml(entry)}</div>`;
    document.body.append(node); detailDialog = node;
    const adjacent = (step) => {
      const ids = [...grid.querySelectorAll('.flow-item')].map(el => getItem(el)).filter(e => e?.speech === entry.speech);
      return ids[ids.findIndex(e => e.id === entry.id) + step];
    };
    node.querySelector('[data-detail-previous]').disabled = !adjacent(-1);
    node.querySelector('[data-detail-next]').disabled = !adjacent(1);
    node.addEventListener('cancel', e => { e.preventDefault(); closeDetail(); });
    node.addEventListener('click', e => {
      if (e.target.closest('[data-detail-close]')) closeDetail();
      else if (e.target.closest('[data-item-action="label"]')) showLabelPicker(entry);
      else if (e.target.closest('[data-read-status]')) {
        if (detailRound !== R || !A.live(flow()).includes(entry)) return closeDetail();
        const status = e.target.closest('[data-read-status]').dataset.readStatus;
        if (A.setStatus(entry, status)) { save(); render(); showDetail(entry); detailDialog.querySelector(`[data-read-status="${status}"]`).focus(); }
      }
      else if (e.target.closest('[data-detail-edit]')) { closeDetail(); openEditor(entry.group, entry.speech, entry); }
      else if (e.target.closest('[data-detail-previous]')) showDetail(adjacent(-1));
      else if (e.target.closest('[data-detail-next]')) showDetail(adjacent(1));
    });
    node.querySelector('select').addEventListener('change', e => {
      if (detailRound !== R) return closeDetail();
      if (!R.flowDetailLevels || typeof R.flowDetailLevels !== 'object' || Array.isArray(R.flowDetailLevels)) R.flowDetailLevels = {};
      R.flowDetailLevels[entry.id] = e.target.value; save(); showDetail(entry);
      detailDialog.querySelector('select').focus();
    });
    node.showModal(); anchorPanel(node, entry); node.querySelector('[data-detail-close]').focus();
  }
  function showUse(entry) {
    detailOpener = document.activeElement;
    detailDialog?.remove(); detailEntry = entry.id; detailRound = R;
    const round = R, f = flow(), fmt = FMT();
    const side = fmt.speeches.find(s => s.id === entry.speech)?.side;
    const later = fmt.flowSpeeches.filter(id => A.speechIndex(fmt, id) > A.speechIndex(fmt, entry.speech) &&
      entry.speech && (!side || fmt.speeches.find(s => s.id === id)?.side === side));
    const groups = f.sheets.flatMap(s => s.groups.map(g => ({ id: g.id, sheet: s.name, label: s.name + ' · ' + groupName(g) })));
    const node = document.createElement('dialog');
    node.className = 'flow-entry-detail'; node.setAttribute('aria-labelledby', 'flow-use-title');
    node.innerHTML = `<form><div class="flow-detail-head"><h2 id="flow-use-title">Extend or cross-apply</h2><button type="button" data-use-close aria-label="Close destination panel">×</button></div>
      <p>${esc(entry.title)}</p><label for="flow-use-action">Use this argument</label><select id="flow-use-action"><option value="extend"${later.length ? '' : ' disabled'}>Extend into a later speech</option><option value="reference"${groups.some(g => g.id !== entry.group) ? '' : ' disabled'}>Cross-apply to another group or sheet</option></select>
      <div data-use-speech><label for="flow-use-speech">Speech</label><select id="flow-use-speech">${later.map(id => `<option>${esc(id)}</option>`).join('')}</select></div>
      <label for="flow-use-group">Destination</label><select id="flow-use-group"></select>
      <p data-use-explanation></p><div class="flow-detail-actions"><button type="submit" data-use-apply></button><button type="button" data-use-close>Cancel</button></div></form>`;
    document.body.append(node); detailDialog = node;
    const action = node.querySelector('#flow-use-action'), group = node.querySelector('#flow-use-group'), speech = node.querySelector('#flow-use-speech');
    action.value = later.length ? 'extend' : 'reference';
    function refresh(reset = false) {
      const reference = action.value === 'reference';
      if (reset) { group.innerHTML = groups.filter(g => !reference || g.id !== entry.group).map(g => `<option value="${esc(g.id)}">${esc(g.label)}</option>`).join(''); if (!reference) group.value = entry.group; }
      node.querySelector('[data-use-speech]').hidden = reference;
      const dest = groups.find(g => g.id === group.value);
      const apply = node.querySelector('[data-use-apply]');
      apply.disabled = !dest || (!reference && !later.length);
      apply.textContent = reference ? 'Cross-apply to ' + (dest?.sheet || 'destination') : 'Extend to ' + speech.value;
      node.querySelector('[data-use-explanation]').textContent = reference ? 'Keep the original. Show a linked reference at the destination. This does not mark another card as read.' : 'Keep the original. Create a linked entry with its own notes for this later speech.';
    }
    action.addEventListener('change', () => refresh(true));
    group.addEventListener('change', () => refresh()); speech.addEventListener('change', () => refresh());
    node.addEventListener('cancel', e => { e.preventDefault(); closeDetail(); });
    node.addEventListener('click', e => { if (e.target.closest('[data-use-close]')) closeDetail(); });
    node.querySelector('form').addEventListener('submit', e => {
      e.preventDefault();
      if (!sameRound(round) || !A.live(f).includes(entry)) { closeDetail(); return; }
      const destination = A.groupOf(f, group.value);
      if (!destination) return;
      if (action.value === 'reference') {
        const existed = A.references(f).some(ref => ref.target === entry.id && ref.group === destination.id);
        const ref = A.crossApply(f, entry, destination);
        if (!ref) return;
        closeDetail(); R.flowIdx = f.sheets.indexOf(A.sheetOf(f, destination.id)); FlowMobile.reveal(entry);
        commit(`[data-reference="${CSS.escape(ref.id)}"] [data-item-action="open-reference"]`);
        if (!existed) undoToast('Linked reference added.', 'cross-apply argument', () => { if (!sameFlow(round)) return false; ref.removed = true; save(); render(); }, 'Cross-application undone.');
      } else if (later.includes(speech.value)) {
        const selected = speech.value; closeDetail(); finishMove(entry, destination, selected, null, 'extend');
      }
    });
    refresh(true); node.showModal(); action.focus();
  }
  function referenceHtml(ref) {
    const entry = A.referenceEntry(flow(), ref);
    const origin = entry && A.sheetOf(flow(), entry.group)?.name;
    return `<article class="flow-reference" data-reference="${esc(ref.id)}"><button type="button" data-item-action="open-reference"${entry?.removed ? ' disabled' : ''}><span>↪ ${esc(entry?.removed ? 'Source removed' : entry?.title || 'Source unavailable')}</span><small>Cross-applied · ${esc(origin || 'Removed sheet')} · ${esc(entry?.speech || 'Speech unspecified')}</small></button>${control('×', 'remove-reference', 'Remove linked reference')}</article>`;
  }
  const draftKey = (draft) => draft.id ? "item:" + draft.id : "new:" + draft.group + ":" + draft.speech + ":" + (draft.targets || []).join(",") + (draft.row != null ? ":row:" + draft.row : "");
  function stashEditor() {
    if (!editor) return;
    if (!R.flowDrafts || typeof R.flowDrafts !== "object" || Array.isArray(R.flowDrafts)) R.flowDrafts = {};
    R.flowDrafts[draftKey(editor)] = { fields: { ...editor.fields }, targets: [...(editor.targets || [])] };
  }
  function clearDraft(draft) { if (draft && R.flowDrafts) delete R.flowDrafts[draftKey(draft)]; }
  const sameRound = (round) => R === round;
  // For an Undo: news of an assigned round makes a new object of the same round with the same flow.
  const sameFlow = (round) => sameRound(round) || (R.id === round.id && Boolean(R.itemFlow) && R.itemFlow === round.itemFlow);
  const control = (label, action, name, extra = '', tip = name) =>
    `<button type="button" data-item-action="${action}"${name ? ` aria-label="${esc(name)}" data-tip="${esc(tip)}"` : ''} ${extra}>${label}</button>`;
  const commit = (selector) => { save(); render(selector); };
  const groupName = (group) => group.name === 'General' ? 'Other notes' : group.name;

  function closeContextMenu(restoreFocus = false) {
    if (!contextMenu) return;
    const { node, opener } = contextMenu;
    contextMenu = null;
    node.remove();
    if (restoreFocus && opener.isConnected) opener.focus();
    if (pending) setTimeout(() => { if (pending) redraw(); }, 0);
  }
  function openContextMenu(opener, kind, key, point) {
    closeContextMenu();
    const f = flow(), current = sheet();
    const group = kind === 'group' ? A.groupOf(f, key) : null;
    if (kind === 'group' && !group) return;
    const action = (label, value, disabled = false) => `<button type="button" role="menuitem" data-context-action="${value}"${disabled ? ' disabled' : ''}>${label}</button>`;
    const node = document.createElement('div');
    node.className = 'flow-context-menu';
    node.setAttribute('role', 'menu');
    node.setAttribute('aria-label', kind === 'sheet' ? current.name + ' sheet actions' : groupName(group) + ' argument group actions');
    node.innerHTML = kind === 'sheet'
      ? action('Rename sheet', 'rename') + (f.sheets.length < 2 ? `<button type="button" role="menuitem" data-context-action="delete" aria-disabled="true" data-tip="${esc(ONE_SHEET)}" aria-label="Delete sheet: ${esc(ONE_SHEET)}">Delete sheet</button>` : action('Delete sheet', 'delete')) + sheetLearnLink(current.name).replace('<a ', '<a role="menuitem" ')
      : action('Rename group', 'rename') + action('Move group up', 'up', current.groups[0] === group)
        + action('Move group down', 'down', current.groups.at(-1) === group) + action('Move group to speech…', 'move');
    document.body.append(node);
    const rect = opener.getBoundingClientRect();
    const x = point?.x ?? rect.left, y = point?.y ?? rect.bottom;
    node.style.left = Math.max(8, Math.min(x, innerWidth - node.offsetWidth - 8)) + 'px';
    node.style.top = Math.max(8, Math.min(y, innerHeight - node.offsetHeight - 8)) + 'px';
    contextMenu = { node, opener, round: R };
    node.addEventListener('click', (event) => {
      if (event.target.closest('a')) { closeContextMenu(true); return; }
      const button = event.target.closest('[data-context-action]');
      if (!button || !contextMenu || contextMenu.round !== R) return;
      if (button.getAttribute('aria-disabled') === 'true') { toast(ONE_SHEET); return; }
      const command = button.dataset.contextAction;
      closeContextMenu(true);
      if (kind === 'sheet') {
        if (command === 'rename') renameSheet();
        else if (command === 'delete') deleteSheet();
      } else if (A.groupOf(flow(), key) === group) {
        if (command === 'rename' || command === 'move') groupOptions(group, command);
        else if (A.moveGroup(current, group.id, command === 'up' ? -1 : 1)) commit(`[data-group="${CSS.escape(group.id)}"] [data-item-action="group-options"]`);
      }
    });
    node.querySelector('button:not(:disabled), a')?.focus();
  }
  function sheetContext(index, point, fromOptions = false) {
    if (!flow()?.sheets[index]) return;
    if (R.flowIdx !== index) { R.flowIdx = index; save(); render(); }
    const opener = tabs.querySelector(fromOptions ? '[data-sheet-options]' : `button[data-i="${index}"]`);
    if (opener) openContextMenu(opener, 'sheet', flow().sheets[index].id, point);
  }
  document.addEventListener('pointerdown', (event) => {
    if (contextMenu && !contextMenu.node.contains(event.target)) closeContextMenu();
  });
  escLayer('flow-context-menu', 82, () => Boolean(contextMenu), () => closeContextMenu(true));
  // Esc closes an entry's options row (opened with ⋯ or Shift + F10) and puts the cursor back on the entry.
  escLayer('flow-item-menu', 81, () => R.tab === 'flow' && Boolean(itemMenu) && Boolean(grid.querySelector('[data-entry] > .item-tools')), () => {
    const id = itemMenu; itemMenu = null;
    render(`[data-entry="${CSS.escape(id)}"] .item-text`);
  });
  document.addEventListener('keydown', (event) => {
    if (!contextMenu) return;
    if (!contextMenu.node.contains(document.activeElement)) { closeContextMenu(); return; }
    if (event.key === 'Tab') { closeContextMenu(true); return; }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault(); event.stopImmediatePropagation();
    const items = [...contextMenu.node.querySelectorAll('button:not(:disabled), a')];
    const at = items.indexOf(document.activeElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (at + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length;
    items[next]?.focus();
  }, true);
  window.addEventListener('resize', () => closeContextMenu());
  document.addEventListener('scroll', (event) => {
    if (contextMenu && !contextMenu.node.contains(event.target)) closeContextMenu();
  }, true);

  function notation(entry) {
    const f = flow(), group = A.groupOf(f, entry.group), current = A.sheetOf(f, entry.group);
    return FlowNotation.describe(entry, [current?.name, group?.name].filter(Boolean).join(' '));
  }
  function notationHtml(entry, empty = false) {
    const mark = notation(entry);
    return mark || empty ? `<button type="button" class="item-notation" data-item-action="label" aria-label="${esc(mark ? 'Argument label: ' + mark.label : 'Choose argument label')}" data-tip="Change argument label" aria-haspopup="dialog">${esc(mark?.code || '+ Label')}</button>` : '';
  }
  function relationshipHtml(entry, entries) {
    const links = entry.links.map((key) => A.byId(entries, key)?.title).filter(Boolean);
    const origin = entry.from ? 'Extension' : '';
    return [
      ['↳', origin],
      ['↔', links.length ? 'Answers ' + links.join(', ') : ''],
    ].filter(([, title]) => title).map(([glyph, title]) =>
      `<span class="item-marker" data-tip="${esc(title)}"><span aria-hidden="true">${glyph}</span><span class="sr-only">${esc(title)}</span></span>`).join('');
  }
  function entryHtml(entry, shared, entries) {
    const title = S.flowShorthand && entry.source !== 'manual' && !entry.edited && entry.detail?.brief ? entry.detail.brief : entry.title;
    const personal = A.hasPersonalNotes(entry);
    return `<article class="flow-item" draggable="true" data-entry="${esc(entry.id)}">
      <div class="item-meta">${notationHtml(entry)}${FlowSource.html(entry)}<span class="item-relationships">${relationshipHtml(entry, entries)}</span>
      <div class="item-buttons">${control('↪', 'reuse', 'Extend or cross-apply ' + entry.title)}${control(FlowMobile.active() ? grip : '⋯', 'menu', 'Options for ' + entry.title, 'draggable="true" aria-expanded="' + (itemMenu === entry.id) + '"', 'Drag to place. Click for options. Alt + Up / Down reorders.')}
      </div></div>
      <button class="item-text" type="button" data-key-grid data-item-action="inspect" aria-label="Details for ${esc(entry.title)}" aria-haspopup="dialog">${shared ? `<span class="item-speech">${esc(entry.speech || 'Speech unspecified')}</span>` : ''}<span class="item-title">${L.flowMarkHtml(title)}</span><span class="item-citation">${esc([entry.author, entry.date].filter(Boolean).join(' · '))}</span>${personal && entry.notes ? `<span class="item-note-preview"><span aria-hidden="true">✎ </span><span class="sr-only">My note: </span>${esc(entry.notes)}</span>` : ''}</button>
      ${itemMenu === entry.id ? itemMenuHtml(entry) : ''}
    </article>`;
  }
  function itemMenuHtml(entry) {
    return `<div class="item-tools" aria-label="Options for ${esc(entry.title)}">
      ${control('Edit', 'edit', 'Edit ' + entry.title)}${control('Remove', 'remove', 'Remove ' + entry.title)}${control('↗', 'move', 'Place in another speech or sheet')}${control('Links…', 'links')}${FlowMobile.active() ? control('Related / respond', 'related') : ''}
      <span class="item-menu-reuse">${control('Extend or cross-apply', 'reuse', 'Extend or cross-apply ' + entry.title)}</span><span class="item-menu-relationships">${relationshipHtml(entry, flow().items)}</span>
      ${notationHtml(entry, true)}${statusHtml(entry)}
    </div>`;
  }
  function editorHtml() {
    const fields = Object.keys(fieldNames).map((name) => {
      const val = esc(editor.fields[name] || '');
      const area = name === 'title' || name === 'notes';
      return `<label>${fieldNames[name]}${name === 'title' ? '' : ' <span class="sr-only">optional</span>'}
        ${area ? `<textarea rows="${name === 'title' ? 2 : 3}" name="${name}"${name === 'title' ? ' placeholder="Type here"' : ''} spellcheck="false">${val}</textarea>`
        : `<input type="text" name="${name}" value="${val}" autocomplete="off">`}</label>`;
    });
    const mobileFields = FlowMobile.active()
      ? fields[0] + '<details class="mobile-citation"' + (editor.fields.author || editor.fields.date ? ' open' : '') + '><summary>Citation (optional)</summary>' + fields[1] + fields[2] + '</details>' + fields[3]
      : fields.join('');
    return `<form class="item-editor" aria-label="${editor.id ? 'Edit entry' : 'New entry'}" aria-describedby="item-entry-keys">${editor.targets?.length ? `<p class="item-response-target">Responding to ${editor.targets.map(id => { const target = A.byId(flow().items, id); return esc(target ? (target.speech || "Speech unspecified") + " · " + target.title + (target.removed ? " (removed)" : "") : "Unavailable entry"); }).join("; ")}</p>` : ""}${mobileFields}
      <span class="sr-only" id="item-entry-keys">Enter saves. Shift plus Enter adds a line. Tab moves to the next field.</span>
      <div class="item-tools"><button type="submit">Save</button>${control('Cancel', 'cancel-editor')}</div></form>`;
  }
  const reviewList = (f, speech) => f.suggestions.filter((s) => {
    const entry = A.byId(A.live(f), s.item);
    return s.speech === speech && entry?.rev === s.rev;
  });
  function reviewHtml(f, fmt) {
    if (!reviewSpeech) return '';
    const entries = A.byTime(f, reviewSpeech);
    const reviewEntry = (entry) => `<li class="review-entry" data-entry="${esc(entry.id)}">${esc(entry.title)}
      ${entry.spoken == null || entry.status !== 'read' ? `<span class="muted">· ${A.LABELS[entry.status]}</span>` : ''}
      ${A.targets(f, entry, fmt).length ? control(entry.links.length ? 'Edit links' : 'Add links', 'links', 'Response links for ' + entry.title) : ''}</li>`;
    const suggestions = reviewList(f, reviewSpeech);
    // One heading at every width. A phone shows one plain line and keeps Close next to the heading.
    const phone = FlowMobile.active();
    return `<section class="item-review" aria-label="Check the flow">
      ${phone ? `<div class="item-review-head"><h2>Check the flow</h2>${control('Close', 'close-review')}</div><p>Checks spoken order, unconfirmed entries and suggested matches after a speech.</p>`
        : '<h2>Check the flow</h2><p>Checks spoken order, unconfirmed entries and suggested matches after a speech. Apply or dismiss corrections below.</p>'}
      <label>Speech <select data-item-review>${fmt.flowSpeeches.map((key) => `<option${key === reviewSpeech ? ' selected' : ''}>${esc(key)}</option>`).join('')}</select></label>
      ${phone ? '' : control('Close', 'close-review')}
      ${!entries.length ? '<p>No entries for this speech.</p>' : `
        <h3>Spoken order</h3>
        ${entries.some((e) => e.spoken != null) ? `<ol>${entries.filter((e) => e.spoken != null).map(reviewEntry).join('')}</ol>` : '<p>No spoken positions recorded.</p>'}
        ${entries.some((e) => e.spoken == null) ? `<h3>Position unknown</h3><ul>${entries.filter((e) => e.spoken == null).map(reviewEntry).join('')}</ul>` : ''}`}
      ${suggestions.length ? '<h3>Suggested corrections</h3>' : ''}
      ${suggestions.map((s) => {
        const entry = A.byId(entries, s.item);
        if (!entry) return '';
        return `<div class="item-suggestion" data-suggestion="${esc(s.key)}">
          <strong>${s.kind === 'links' ? 'Possible response links' : s.kind === 'order' ? 'Change spoken position' : 'Confirm match'} · ${esc(entry.title)}</strong>
          ${s.evidence ? `<blockquote>${esc(s.evidence.quote)}</blockquote>` : ''}
          ${s.targets ? s.targets.map((key) => A.byId(A.live(f), key)).filter(Boolean).map((target) =>
            `<label><input type="checkbox" name="target" value="${esc(target.id)}"> ${esc(target.speech + ' · ' + A.sheetOf(f, target.group)?.name + ' · ' + target.title)}</label>`).join('') : ''}
          <div class="item-tools">${control('Apply', 'apply-review')}${control('Dismiss', 'dismiss-review')}</div>
        </div>`;
      }).join('')}
    </section>`;
  }
  function groupHtml(f, current, group, fmt, entries) {
    const groupKey = esc(group.id);
    const add = fmt.flowColumns.map((_, col) => {
      const speeches = A.speechAt(fmt, col);
      return `<div class="item-add" data-group="${groupKey}" data-column="${col}">${speeches.map((id) =>
        control(speeches.length > 1 ? '+ ' + esc(id) : '+ Entry', 'new', 'Add entry in ' + id + ', ' + (current.groups.length === 1 && group.name === 'General' ? current.name : groupName(group)), `data-speech="${esc(id)}" data-key-grid`)).join('')}</div>`;
    }).join('');
    const editingGroup = editor?.group === group.id;
    const composer = (row, col) => editingGroup && editor.row === row && editor.column === col ? editorHtml() : '';
    const items = entries.filter((e) => e.group === group.id);
    const refs = A.references(f).filter(ref => ref.group === group.id);
    const indexed = new Map();
    for (const entry of items) {
      const key = entry.row + ':' + A.columnOf(fmt, entry);
      if (!indexed.has(key)) indexed.set(key, []);
      indexed.get(key).push(entry);
    }
    const occupied = new Set([...items, ...refs].map((entry) => entry.row));
    const cells = group.rows.flatMap((row) => {
      if (!occupied.has(row) && !group.spacers?.[row]) return [];
      return fmt.flowColumns.map((column, col) => {
        const here = indexed.get(row + ':' + col) || [];
        const cellRefs = refs.filter(ref => ref.row === row && A.columnOf(fmt, A.referenceEntry(f, ref)) === col);
        const pinned = editingGroup && !editor.id && editor.row === row && editor.column === col;
        // An empty cell is a stop for the flow cursor (docs/design/KEYBOARD.md): Enter writes there.
        const empty = !here.length && !cellRefs.length && !pinned;
        return `<div class="item-cell" data-group="${groupKey}" data-column="${col}" data-row="${esc(row)}"${empty ? ` tabindex="-1" data-key-grid aria-label="${esc('Empty, ' + column.label + ', ' + groupName(group) + '. Press Enter to write here.')}"` : ''}>
        ${here.map((entry) => entry.id === editor?.id ? composer(row, col) : entryHtml(entry, A.speechAt(fmt, col).length > 1, entries)).join('')}
        ${cellRefs.map(referenceHtml).join('')}${pinned ? editorHtml() : ''}
      </div>`;
      });
    }).join('');
    const orphanDetails = (group.legacyDetails || []).map((old) => `<details class="item-group"><summary>Original details · ${esc(old.speech)}</summary><p>${esc(old[level()] || old.detailed)}</p></details>`).join('');
    const heading = current.groups.length === 1 && group.name === 'General' ? ''
      : `<div class="item-group" data-group="${groupKey}" tabindex="0" aria-haspopup="menu" aria-label="${esc(groupName(group))} argument group"><strong>${esc(groupName(group))}</strong><div class="item-tools">${control('⋯', 'group-options', 'Options for ' + groupName(group) + ' argument group', 'aria-haspopup="menu"')}</div></div>`;
    return `${heading}
      ${add}${cells}${orphanDetails}
      ${editingGroup && editor.row == null ? fmt.flowColumns.map((_, col) => `<div class="item-compose-cell">${composer(null, col)}</div>`).join('') : ''}
    `;
  }
  function render(selector, keepEditor = false) {
    closeContextMenu();
    const f = flow();
    if (!f) return;
    const optionsOpen = lastRound === R && Boolean(tools.querySelector('.flow-options')?.open);
    if (lastRound !== R) {
      editor = move = reviewSpeech = itemMenu = drag = pending = null;
      touchDrag = null;
      composing = false; // its box is gone, so no compositionend comes
      lastRound = R;
    }
    const fmt = FMT();
    R.flowIdx = Math.max(0, Math.min(R.flowIdx || 0, f.sheets.length - 1));
    const current = sheet();
    grid.dataset.flowTypeface = S.flowTypeface === 'mono' ? 'mono' : 'sans';
    grid.dataset.flowDensity = S.flowDensity === 'standard' ? 'standard' : 'compact';
    if (detailDialog && (detailRound !== R || !A.byId(A.live(f), detailEntry))) closeDetail();
    pending = false;
    const entries = A.live(f);
    const count = f.suggestions.filter((s) => A.byId(entries, s.item)?.rev === s.rev).length;
    const aiOptions = can('aiFlow') ? `
      <div class="flow-option-field" data-ai="aiFlow">
      <label class="item-assist" for="flow-match-mode">Match transcript to my notes</label>
      <select id="flow-match-mode" data-item-assist aria-describedby="flow-match-help">
        ${A.MODES.map((mode) => `<option value="${mode}"${AI.modeFor(S.itemFlowAssist) === mode ? ' selected' : ''}>${labels[mode]}</option>`).join('')}</select>
      <p id="flow-match-help">Link spoken arguments to notes you typed. Your words and positions stay unchanged.</p>
      </div>` : '';
    tabs.innerHTML = f.sheets.map((entry, i) => '<span class="flow-sheet-tab">' + sheetTab(entry.name, `data-i="${i}" aria-haspopup="menu" aria-pressed="${i === R.flowIdx}"`, i === R.flowIdx)
      + (i === R.flowIdx ? `<button type="button" data-sheet-options="${i}" aria-label="Options for ${esc(entry.name)} sheet" aria-haspopup="menu" data-tip="Rename or delete this sheet. Same as right-click.">⋯</button>` : '') + '</span>').join('')
      + '<button type="button" data-act="add" aria-label="Add an argument sheet">+ Sheet</button>';
    tools.hidden = false;
    // A phone uses short labels so Documents, + Group and + Options fit on one row; the names stay full.
    const phone = FlowMobile.active();
    tools.innerHTML = `<div class="flow-sheet-tools" role="group" aria-label="Documents and argument groups">
        <button type="button" data-flow-documents aria-controls="flow-documents" aria-expanded="${!$('#flow-documents').hidden}">Documents</button>
        ${control(phone ? '+ Group' : '+ Argument group', 'new-group', 'Add an argument group in ' + current.name)}
      </div>
      <div class="flow-review-tools" role="group" aria-label="Speech review and flow display">
        <button type="button" data-item-action="review" aria-expanded="${Boolean(reviewSpeech)}" data-tip="Compare your flow with this speech. Check spoken order, unconfirmed arguments, and suggested matches.">Flow Check${count ? ' (' + count + ')' : ''}</button>
        <details class="flow-options"${optionsOpen ? ' open' : ''}>
          ${phone ? '<summary aria-label="Flow options"><span>+ Options</span></summary>' : '<summary><span aria-hidden="true">☷ </span><span>Flow options</span></summary>'}
          <div class="flow-options-body">
            <div class="flow-option-field">
              <label for="flow-note-length">${can('aiFlow') ? 'AI note length' : 'Note length'}</label>
              <select id="flow-note-length" data-item-level aria-describedby="flow-length-help">${L.FLOW_LEVELS.map((x) => `<option value="${x}"${x === level() ? ' selected' : ''}>${x[0].toUpperCase() + x.slice(1)}</option>`).join('')}</select>
              <p id="flow-length-help">Default detail when you open an entry. Collapsed entries stay small.</p>
            </div>
            <div class="flow-option-field">
              <label for="flow-typeface">Flow font</label>
              <select id="flow-typeface" data-item-typeface>
                <option value="sans"${S.flowTypeface !== 'mono' ? ' selected' : ''}>System sans</option>
                <option value="mono"${S.flowTypeface === 'mono' ? ' selected' : ''}>Monospace</option>
              </select>
              <p>Compare fonts without changing your notes.</p>
            </div>
            ${aiOptions}
            <div class="flow-option-field"><label for="flow-density">Card size</label><select id="flow-density" data-item-density><option value="compact"${S.flowDensity !== 'standard' ? ' selected' : ''}>Compact</option><option value="standard"${S.flowDensity === 'standard' ? ' selected' : ''}>Standard</option></select></div>
            <div class="flow-option-field"><label for="flow-shorthand">Titles</label><select id="flow-shorthand" data-item-shorthand><option value="full"${!S.flowShorthand ? ' selected' : ''}>Original</option><option value="short"${S.flowShorthand ? ' selected' : ''}>Short summary when available</option></select><p>The original title stays in entry details. Your own titles stay unchanged.</p></div>
          </div>
        </details>
      </div>
      ${can('aiFlow') ? `<div id="ai-flow-status" data-ai="aiFlow" class="flow-ai-status" role="status">${flowStatusHtml()}</div>` : ''}`;
    $('#flow-doc-ai').hidden = !can('aiFlow');
    $('#ai-flow-ago').textContent = R.aiFlowAt ? 'Updated ' + agoText(R.aiFlowAt) + '.' : 'No AI updates yet.';
    const offset = grid.scrollLeft;
    FlowMobile.controls(f, current, editor && (editor.speech === FlowMobile.speech() || (FlowMobile.speech() === 'unspecified' && editor.speech == null)));
    // On a phone the check panel is open exactly when the Check button's panel is the open one.
    if (FlowMobile.active() && (FlowMobile.panelOpen() === 'check') !== Boolean(reviewSpeech)) reviewSpeech = reviewSpeech ? null : reviewStart();
    grid.classList.toggle('mobile-item-flow', FlowMobile.active());
    setFlowCols();
    grid.classList.add('item-flow');
    const headers = fmt.flowColumns.map((c, i) => `<div class="item-head ${c.side}" data-flow-column="${i}"><h3>
      <span>${esc(c.label)}</span><span class="col-mark"></span></h3></div>`).join('');
    const active = document.activeElement;
    const existingForm = keepEditor ? active?.closest('.item-editor') : null;
    const guides = `<div class="item-column-guides" aria-hidden="true">${fmt.flowColumns.map(() => '<div></div>').join('')}</div>`;
    grid.innerHTML = reviewHtml(f, fmt) + (FlowMobile.active()
      ? FlowMobile.html(f, current, entries, entryHtml, editor, editorHtml, referenceHtml)
      : '<div class="item-flow-grid">' + guides + headers + (current?.groups || []).map((group) => groupHtml(f, current, group, fmt, entries)).join('') + '</div>');
    const newForm = existingForm && grid.querySelector('.item-editor');
    if (newForm) {
      newForm.replaceWith(existingForm);
      active.focus({ preventScroll: true });
    }
    grid.scrollLeft = offset;
    mark();
    if (selector) (document.querySelector(selector) || tabs.querySelector('.on'))?.focus();
  }
  function redraw(selector) {
    renderStart();
    if (R.tab !== 'flow' || !flow()) return;
    const active = document.activeElement;
    if (composing || drag || touchDrag || contextMenu || active?.closest('.item-link-picker, .item-move-choice, .item-suggestion')) { pending = true; return; }
    if (!selector && active?.matches('[data-read-status], [data-item-action]')) {
      const article = active.closest('[data-entry]');
      const scope = article ? '[data-entry="' + CSS.escape(article.dataset.entry) + '"] ' : '';
      selector = scope + (active.dataset.itemAction ? '[data-item-action="' + CSS.escape(active.dataset.itemAction) + '"]' : '[data-read-status="' + CSS.escape(active.dataset.readStatus) + '"]');
    }
    // The flow cursor stays where it was when an AI pass or a document redraws the grid.
    if (!selector && active?.matches('.item-flow-grid [data-key-grid]')) selector = stopSelector(active);
    for (const attr of ['data-item-review', 'data-item-level', 'data-item-assist']) if (active?.hasAttribute(attr)) selector = '[' + attr + ']';
    if (active?.matches('.flow-options > summary')) selector = '.flow-options > summary';
    render(selector, true);
  }
  // Another page wrote words of this round. The judge may be in the middle of a word, a choice or a drag here: redraw() waits
  // for the end of it. When the flow itself changed (a new R, js/assigned.js), what is open holds the older flow, and ends.
  // The focus stays on the same + Entry, group menu or linked reference, not on the first one of the sheet.
  const follow = () => {
    if (lastRound !== R) return render();
    const el = document.activeElement;
    const link = el?.matches('[data-item-action]') && el.closest('[data-reference]')?.dataset.reference;
    const menu = el?.matches('[data-group] [data-item-action="group-options"]') && el.closest('[data-group]').dataset.group;
    redraw(el?.matches('.item-flow-grid [data-key-grid]') ? stopSelector(el)
      : link ? `[data-reference="${CSS.escape(link)}"] [data-item-action="${CSS.escape(el.dataset.itemAction)}"]`
        : menu ? `[data-group="${CSS.escape(menu)}"] [data-item-action="group-options"]` : undefined);
  };
  function mark() {
    FlowMobile.clockLabel();
    const fmt = FMT();
    const active = L.flowMarks(R.run?.id, sp().id, fmt);
    grid.querySelectorAll('[data-flow-column]').forEach((header, i) => {
      const badge = header.querySelector('.col-mark');
      header.classList.toggle('item-current', i === active.current);
      badge.classList.toggle('is-now', i === active.now);
      badge.classList.toggle('is-viewing', i === active.viewing && i !== active.now);
      badge.textContent = i === active.now ? 'Now' : i === active.viewing ? 'Viewing' : '';
    });
  }
  // options.row: write in that row (the flow cursor's cell) instead of a new row at the end of the group.
  function openEditor(group, speech, entry, targets = [], options = {}) {
    const at = scrollY; // the focus below can move the page already
    stashEditor();
    const destination = A.sheetOf(flow(), group);
    if (destination) R.flowIdx = flow().sheets.indexOf(destination);
    if (entry) FlowMobile.reveal(entry);
    move = itemMenu = null;
    editor = { id: entry?.id, group, speech, row: entry?.row ?? options.row ?? null,
      column: entry ? A.columnOf(FMT(), entry) : L.speechColumn(speech, FMT()), fields: entry ? { ...entry } : {}, targets: [...targets] };
    const savedDraft = R.flowDrafts?.[draftKey(editor)];
    const savedFields = savedDraft?.fields || savedDraft;
    if (savedFields && typeof savedFields === 'object') for (const field of Object.keys(fieldNames)) if (typeof savedFields[field] === 'string') editor.fields[field] = savedFields[field];
    render('.item-editor [name="title"]');
    // Editing goes on from the end of the text, as in a spreadsheet cell (F2).
    const title = entry && grid.querySelector('.item-editor [name="title"]');
    if (title && document.activeElement === title) title.setSelectionRange(title.value.length, title.value.length);
    seeEditor(at);
  }
  // The open box stands above the clock bar at the bottom, Save too. A box taller than the room shows its field with the
  // cursor. Nothing moves when it is in view already. (The room for the bar: scroll-margin in assets/flow-items.css.)
  // at: where the page stood before the box opened. All pages share one scroll position, so before is kept for keepPlace.
  let before = null, onFlowAt = null;
  function seeEditor(at) {
    if (before != null && at <= before) before = null;
    const box = grid.querySelector('.item-editor');
    for (const el of [box, box?.contains(document.activeElement) && document.activeElement]) if (el) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (before == null && scrollY > at) before = at;
  }
  // Off Flow the page goes back to where it stood before a box moved it, so the ballot opens there as it always did.
  // Back on Flow it stands where the judge left it.
  function keepPlace(onFlow) {
    if (onFlow) { if (onFlowAt != null) window.scrollTo(0, onFlowAt); onFlowAt = null; return; }
    if (before == null || scrollY <= before) return;
    onFlowAt = scrollY; window.scrollTo(0, before);
  }
  function showPhoneNavigation(enabled) {
    $('#phone-show-flow').hidden = !enabled;
    $('#phone-legacy-note').hidden = enabled;
    if (phoneRound !== R && enabled) {
      phoneRound = R; document.body.classList.add('show-phone-flow'); $('#phone-show-clock').hidden = false;
    }
    if (!enabled) { document.body.classList.remove('mobile-flow-enabled'); $('#flow-mobile-head').hidden = true; $('#flow-mobile-compose').hidden = true; }
    if (!enabled) document.body.classList.remove('show-phone-flow');
  }
  function phoneMode(showFlow) {
    document.body.classList.toggle('show-phone-flow', showFlow);
    $('#phone-show-clock').hidden = !showFlow;
    const target = showFlow ? ($('#start-panel').hidden ? tabs.querySelector('.on') : $('#start-flow')) : $('#phone-show-flow');
    target?.focus();
    window.scrollTo(0, 0);
  }
  $('#phone-show-flow').addEventListener('click', () => phoneMode(true));
  $('#phone-show-clock').addEventListener('click', () => phoneMode(false));

  function startEntry() {
    const current = sheet();
    const viewed = FlowMobile.active() ? FlowMobile.speech() : sp().id;
    const speech = FMT().flowSpeeches.includes(viewed) ? viewed : FMT().flowSpeeches[0];
    if (FlowMobile.active()) { $('#mobile-analytic').focus(); return; }
    if (current?.groups[0] && speech) openEditor(current.groups[0].id, speech);
  }
  // The box holds words that are not in the entry yet.
  const written = (draft) => Object.keys(fieldNames).some((name) => String(draft.fields[name] || '').trim() && (!draft.id || draft.fields[name] !== A.byId(flow().items, draft.id)?.[name]));
  function saveEditor(again) {
    if (!editor) return;
    const draft = editor;
    const entry = draft.id && A.byId(A.live(flow()), draft.id);
    // An entry needs a title. Other words without one stay in the open box, with the cursor in Title.
    if (!draft.fields.title?.trim() && written(draft)) { grid.querySelector('.item-editor [name="title"]')?.focus(); return; }
    if (draft.fields.title?.trim() && (!draft.id || entry)) {
      if (entry) A.updateItem(entry, draft.fields);
      else {
        const added = A.addItem(flow(), A.groupOf(flow(), draft.group), draft.speech, draft.fields, draft.row != null ? { row: draft.row } : {});
        if (added && draft.targets) A.setLinks(flow(), added, draft.targets, FMT());
      }
      save();
    }
    clearDraft(draft); save();
    editor = null;
    // A box opened from a cell (the flow cursor) goes down the column line by line (docs/design/KEYBOARD.md).
    if (again && !draft.id && draft.row != null) { stepDown(draft); return; }
    if (again) { openEditor(draft.group, draft.speech || A.speechAt(FMT(), draft.column)[0]); return; }
    render(entry ? `[data-entry="${CSS.escape(entry.id)}"] .item-text` : `[data-group="${CSS.escape(draft.group)}"] [data-speech="${CSS.escape(draft.speech)}"]`);
  }
  // keep: Esc in the box (docs/design/KEYBOARD.md) keeps the draft, so the same box opens with it again. The Cancel
  // button still throws it away. Focus goes back to where the box was opened.
  function cancelEditor(keep = false) {
    const draft = editor;
    const kept = keep && draft && written(draft);
    if (kept) stashEditor(); else clearDraft(draft);
    save();
    editor = null;
    render(draft?.id ? `[data-entry="${CSS.escape(draft.id)}"] .item-text`
      : draft?.row != null ? cellSelector(draft.group, draft.row, draft.column)
      : draft ? addSelector(draft.group, draft.speech) : '[data-item-action="new"]');
    if (kept) announce('Draft kept. Open the same entry box to go on.');
  }
  // focusText: put the flow cursor on the moved or extended entry (the Shift + → key), not on its options button.
  function finishMove(entry, group, speech, row, choice, focusText = false) {
    const changed = A.moveItem(flow(), entry, group, speech, row, choice, FMT());
    if (!changed) { toast('Choose a later speech for an extension.'); return; }
    FlowMobile.reveal(changed);
    const destination = A.sheetOf(flow(), group.id);
    R.flowIdx = flow().sheets.indexOf(destination);
    move = itemMenu = null;
    commit(`[data-entry="${CSS.escape(changed.id)}"] ${focusText ? '.item-text' : '[data-item-action="menu"]'}`);
  }
  function chooseMove(entry, group, speech, row, anchor) {
    if (entry.speech === speech || entry.status !== 'unconfirmed') { finishMove(entry, group, speech, row); return; }
    move = { entry, group, speech, row };
    grid.querySelector('.item-move-choice')?.remove();
    const host = anchor?.closest('[data-group][data-column]') || grid.querySelector('.item-head') || grid;
    if (!host) return;
    host.insertAdjacentHTML('beforeend', `<div class="item-move-choice" role="group" aria-label="Move or extend ${esc(entry.title)}">
      ${control('Move', 'confirm-move')}${A.speechIndex(FMT(), speech) > A.speechIndex(FMT(), entry.speech) ? control('Extend', 'confirm-extend') : ''}
      ${control('Cancel', 'cancel-move')}</div>`);
    host.querySelector('.item-move-choice button').focus();
  }
  async function movePicker(entry, anchor) {
    const round = R;
    const f = flow();
    const groups = f.sheets.flatMap((s) => s.groups.map((g) => ({ value: g.id, label: s.name + ' · ' + groupName(g) })));
    const group = await ask({ title: 'Move ' + entry.title, radios: { legend: 'Destination group', name: 'flow-group-to', options: groups, value: entry.group },
      buttons: [{ label: 'Cancel', value: null }, { label: 'Next', value: true, kind: 'primary' }] });
    if (!group || !sameRound(round)) return;
    const options = FMT().flowSpeeches.filter((speech) => entry.status !== 'read' || speech === entry.speech || A.speechIndex(FMT(), speech) > A.speechIndex(FMT(), entry.speech));
    const selected = await ask({ title: 'Destination speech', radios: { legend: 'Speech', name: 'flow-speech-to', options: options.map((value) => ({ value, label: value })), value: entry.speech || options[0] },
      buttons: [{ label: 'Cancel', value: null }, { label: 'Go', value: true, kind: 'primary' }] });
    if (!selected || !sameRound(round)) return;
    const destination = A.groupOf(f, group.choice);
    const rows = A.rows(f, destination).filter((row) => row.items.some((other) => other !== entry));
    let rowKey = null;
    if (rows.length) {
      const chosenRow = await ask({ title: 'Destination row', radios: { legend: 'Align with an entry', name: 'flow-row-to',
        options: [{ value: 'new', label: 'New row' }, ...rows.map((row, index) => ({
          value: row.id, label: (index + 1) + '. ' + row.items.map((other) => other.title).join(' / '),
        }))], value: 'new' },
        buttons: [{ label: 'Cancel', value: null }, { label: 'Go', value: true, kind: 'primary' }] });
      if (!chosenRow || !sameRound(round)) return;
      rowKey = chosenRow.choice === 'new' ? null : chosenRow.choice;
    }
    chooseMove(entry, destination, selected.choice, rowKey, anchor);
  }
  async function groupOptions(group, action) {
    const round = R;
    if (action === 'rename') {
      const name = await ask({ title: 'Rename argument group', input: { ...SHEET_INPUT, label: 'Group name', value: groupName(group) },
        buttons: [{ label: 'Cancel', value: null }, { label: 'Save', kind: 'primary' }] });
      if (name && sameRound(round)) { group.name = name; commit('[data-item-action="group-options"]'); }
      return;
    }
    const items = A.live(flow()).filter((entry) => entry.group === group.id);
    const latest = Math.max(-1, ...items.filter((e) => e.status === 'read').map((e) => A.speechIndex(FMT(), e.speech)));
    const options = FMT().flowSpeeches.filter((_, index) => index >= latest);
    const destination = await ask({ title: 'Move argument group to speech', radios: { legend: 'Destination speech', name: 'flow-group-speech', options: options.map((key) => ({ value: key, label: key })), value: options[0] },
      buttons: [{ label: 'Cancel', value: null }, { label: 'Next', value: true, kind: 'primary' }] });
    if (!destination || !sameRound(round)) return;
    const changing = items.filter((e) => e.speech !== destination.choice);
    let choice;
    if (changing.some((e) => e.status === 'unconfirmed')) {
      const canExtend = changing.filter((e) => e.status === 'unconfirmed').every((e) => A.speechIndex(FMT(), destination.choice) > A.speechIndex(FMT(), e.speech));
      choice = await ask({ title: 'Read status is unconfirmed', body: 'How should these entries go into ' + destination.choice + '?',
        buttons: [{ label: 'Cancel', value: null }, { label: 'Move', value: 'move', kind: 'primary' }, ...(canExtend ? [{ label: 'Extend', value: 'extend' }] : [])] });
      if (!choice || !sameRound(round)) return;
    }
    for (const entry of changing) A.moveItem(flow(), entry, group, destination.choice, entry.row, entry.status === 'unconfirmed' ? choice : undefined, FMT());
    FlowMobile.reveal({ speech: destination.choice });
    commit('[data-item-action="group-options"]');
  }
  function openLinkPicker(entry, anchor) {
    grid.querySelector('.item-link-picker')?.remove();
    const options = A.targets(flow(), entry, FMT());
    anchor.closest('[data-entry]').insertAdjacentHTML('beforeend', `<fieldset class="item-link-picker"><legend>Earlier entries</legend>
      ${options.length ? options.map((target) => `<label><input name="target" type="checkbox" value="${esc(target.id)}"${entry.links.includes(target.id) ? ' checked data-pick-order="' + entry.links.indexOf(target.id) + '"' : ''}> ${esc(target.speech + ' · ' + A.sheetOf(flow(), target.group)?.name + ' · ' + target.title)}</label>`).join('') : '<p>No earlier entries.</p>'}
      <div class="item-tools">${control('Save links', 'save-links')}${control('Cancel', 'close-links')}</div></fieldset>`);
    grid.querySelector('.item-link-picker input, .item-link-picker button')?.focus();
  }
  function checked(container) {
    const picks = Array.from(container.querySelectorAll('input[name="target"]:checked'));
    return picks.sort((a, b) => Number(a.dataset.pickOrder || 0) - Number(b.dataset.pickOrder || 0)).map((el) => el.value);
  }
  function undoMatch(matches) {
    const round = R;
    const tokens = Array.isArray(matches) ? matches : [matches];
    const label = tokens.length === 1 ? 'Transcript match' : tokens.length + ' transcript matches';
    undoToast(label + ' applied.', label.toLowerCase(), () => {
      if (!sameFlow(round)) return false;
      const undone = tokens.map((token) => AI.undoMatch(flow(), token));
      if (!undone.some(Boolean)) { toast('The entries have changed.'); return false; }
      save(); if (R.tab === 'flow') render('[data-item-action="review"]');
    }, 'Match undone.');
  }
  // ---------- the flow cursor (docs/design/KEYBOARD.md) ----------
  // Stops: each card's text button, each empty cell in a shown row, and each group's + Entry buttons (row "add").
  // The arrows move between stops; the cursor is never saved in the round. Desktop grid only: the phone flow keeps
  // its own composer and keys.
  const cellSelector = (group, row, column) => `.item-cell[data-group="${CSS.escape(group)}"][data-row="${CSS.escape(String(row))}"][data-column="${column}"]`;
  const addSelector = (group, speech) => `.item-add[data-group="${CSS.escape(group)}"] [data-item-action="new"][data-speech="${CSS.escape(String(speech))}"]`;
  const cursorMemo = {}; // sheet id -> the selector of the stop the cursor was on last
  function stopSelector(el) {
    if (el.matches('.item-text')) return `[data-entry="${CSS.escape(el.closest('[data-entry]').dataset.entry)}"] .item-text`;
    if (el.matches('.item-cell')) return cellSelector(el.dataset.group, el.dataset.row, el.dataset.column);
    if (el.matches('[data-item-action="new"]')) return addSelector(el.closest('[data-group]').dataset.group, el.dataset.speech);
    return '';
  }
  // Every stop with its place: g (group order), r (row order; the + Entry row is -1), c (column), k (place in a stack).
  function stops() {
    const current = sheet();
    if (!current) return [];
    const groupAt = new Map(current.groups.map((g, i) => [g.id, i]));
    const list = [];
    for (const el of grid.querySelectorAll('.item-flow-grid [data-key-grid]')) {
      if (!el.getClientRects().length) continue;
      const cell = el.closest('[data-group][data-column]');
      if (!cell) continue;
      const group = current.groups[groupAt.get(cell.dataset.group)];
      if (!group) continue;
      const add = cell.matches('.item-add');
      const r = add ? -1 : group.rows.indexOf(cell.dataset.row);
      const k = el === cell ? 0 : [...cell.querySelectorAll('[data-key-grid]')].indexOf(el);
      list.push({ el, g: groupAt.get(group.id), r, c: Number(cell.dataset.column), k });
    }
    return list;
  }
  const order = (a, b) => a.g - b.g || a.r - b.r || a.k - b.k;
  // Moves the cursor from el. dir: 'up', 'down', 'left', 'right', 'home', 'end'. Returns true when it moved.
  function moveCursor(el, dir) {
    const all = stops();
    const here = all.find((x) => x.el === el);
    if (!here) return false;
    let next;
    if (dir === 'left' || dir === 'right') {
      const step = dir === 'left' ? -1 : 1;
      const width = FMT().flowColumns.length;
      for (let c = here.c + step; c >= 0 && c < width && !next; c += step) {
        const row = all.filter((x) => x.g === here.g && x.r === here.r && x.c === c);
        next = row.sort((a, b) => Math.abs(a.k - here.k) - Math.abs(b.k - here.k))[0];
      }
    } else {
      const column = all.filter((x) => x.c === here.c).sort(order);
      const at = column.indexOf(here);
      next = dir === 'home' ? column[0] : dir === 'end' ? column[column.length - 1] : column[at + (dir === 'up' ? -1 : 1)];
    }
    if (!next || next.el === el) return false;
    next.el.focus();
    next.el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    return true;
  }
  // Puts the cursor in the grid: where it was last on this sheet, else the + Entry of the speech being shown, else
  // the first stop. Returns false when there is no grid to go into (another place, the phone flow, the AI flow).
  function focusCursor() {
    if (R.tab !== 'flow' || !flow() || FlowMobile.active()) {
      if (R.tab === 'flow' && flow() && FlowMobile.active()) { startEntry(); return true; }
      return false;
    }
    // Before the first speech the grid waits behind "Just start flowing": the cursor goes to that button.
    if (!$('#start-panel').hidden) { $('#start-flow').focus(); return true; }
    // An entry box that is still open (the judge jumped away while typing) gets the cursor back.
    const box = editor && grid.querySelector('.item-editor [name="title"]');
    if (box) { const at = scrollY; box.focus(); seeEditor(at); return true; }
    const current = sheet();
    const shown = (el) => (el && el.getClientRects().length ? el : null);
    const remembered = current && cursorMemo[current.id] && shown(grid.querySelector(cursorMemo[current.id]));
    const target = remembered || (current?.groups[0] && shown(grid.querySelector(addSelector(current.groups[0].id, sp().id))))
      || stops()[0]?.el;
    if (!target) return false;
    target.focus();
    target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    return true;
  }
  grid.addEventListener('focusin', (e) => {
    const el = e.target.closest('[data-key-grid]');
    const current = sheet();
    if (el && current) cursorMemo[current.id] = stopSelector(el);
  });
  const sideOf = (speech) => FMT().speeches.find((s) => s.id === speech)?.side;
  // The speech a new entry in this column is for: the running speech, else the one being shown, else the column's first.
  function speechForColumn(column) {
    const here = A.speechAt(FMT(), column);
    if (R.run && here.includes(R.run.id)) return R.run.id;
    if (here.includes(sp().id)) return sp().id;
    return here[0];
  }
  // The entry to the left that a new entry in this cell answers: an earlier speech of the other side in the same row.
  function answerTarget(group, row, column, speech) {
    if (column < 1) return null;
    const fmt = FMT();
    const side = sideOf(speech);
    const left = A.live(flow()).filter((e) => e.group === group && e.row === row && A.columnOf(fmt, e) === column - 1);
    return left.filter((e) => side && sideOf(e.speech) && sideOf(e.speech) !== side && A.speechIndex(fmt, e.speech) < A.speechIndex(fmt, speech)).pop() || null;
  }
  // Enter on an empty cell: write in that row. Next to an entry of the other side, the new entry answers it.
  function enterCell(cell) {
    const group = cell.dataset.group, row = cell.dataset.row, column = Number(cell.dataset.column);
    const speech = speechForColumn(column);
    if (!speech) return;
    const target = answerTarget(group, row, column, speech);
    openEditor(group, speech, null, target ? [target.id] : [], { row });
  }
  // After a save (or Enter on an empty box) in a cell: go down one row in the same column. If that cell is empty and
  // answers an entry on its left, its box opens at once, so a judge can answer an argument line by line.
  function stepDown(draft) {
    const group = A.groupOf(flow(), draft.group);
    const column = draft.column;
    const fmt = FMT();
    const taken = new Set(A.live(flow()).filter((e) => e.group === draft.group && A.columnOf(fmt, e) === column).map((e) => e.row));
    const rows = group ? group.rows : [];
    const shown = new Set(A.live(flow()).filter((e) => e.group === draft.group).map((e) => e.row));
    const next = rows.slice(rows.indexOf(draft.row) + 1).find((row) => shown.has(row));
    const speech = draft.speech || A.speechAt(fmt, column)[0];
    const target = next && !taken.has(next) ? answerTarget(draft.group, next, column, speech) : null;
    if (target) { openEditor(draft.group, speech, null, [target.id], { row: next }); return; }
    render(next ? cellSelector(draft.group, next, column) : addSelector(draft.group, speech));
    if (next && document.activeElement?.matches('.item-cell:not([data-key-grid])')) grid.querySelector(cellSelector(draft.group, next, column) + ' .item-text')?.focus();
  }
  // Shift + →: extend the entry into the next speech of its side, in the same row.
  function extendKey(entry) {
    const fmt = FMT();
    const side = sideOf(entry.speech);
    const next = entry.speech && fmt.flowSpeeches.find((id) => A.speechIndex(fmt, id) > A.speechIndex(fmt, entry.speech) && (!side || sideOf(id) === side));
    if (!next) { toast('There is no later speech for this side to extend into.'); return; }
    finishMove(entry, A.groupOf(flow(), entry.group), next, entry.row, 'extend', true);
    announce('Extended into ' + next + '.');
  }
  // Delete / Backspace: remove the entry (Undo in the toast); the cursor goes to the next entry down, else up, else + Entry.
  function removeKey(el, entry) {
    const all = stops();
    const here = all.find((x) => x.el === el);
    const column = here ? all.filter((x) => x.c === here.c && x.el.matches('.item-text')).sort(order) : [];
    const at = column.findIndex((x) => x.el === el);
    const neighbour = column[at + 1] || column[at - 1];
    const focus = neighbour ? stopSelector(neighbour.el) : addSelector(entry.group, entry.speech);
    remove(entry, focus);
  }

  function getItem(target) {
    const key = target.closest('[data-entry]')?.dataset.entry;
    return A.byId(A.live(flow()), key);
  }
  // focus: where the cursor goes after the entry is gone (the Delete key picks a neighbour).
  function remove(entry, focus = '[data-item-action="new"]') {
    const round = R;
    if (!A.removeItem(entry)) return;
    commit(focus);
    undoToast('Entry removed.', 'remove ' + entry.title, () => {
      if (!sameFlow(round) || !A.restoreItem(entry)) return false;
      save();
      if (R.tab === 'flow') {
        R.flowIdx = flow().sheets.indexOf(A.sheetOf(flow(), entry.group));
        render(`[data-entry="${CSS.escape(entry.id)}"] .item-text`);
      }
    }, 'Entry restored.');
  }
  async function newGroup() {
    const current = sheet();
    const name = await ask({ title: 'Add argument group in ' + current.name, input: { ...SHEET_INPUT, label: 'Argument group name', placeholder: 'For example: Links, Impacts, Solvency' },
      buttons: [{ label: 'Cancel', value: null }, { label: 'Add group', kind: 'primary' }] });
    if (name && sheet() === current) {
      const group = A.addGroup(current, name);
      commit(`[data-group="${CSS.escape(group.id)}"] [data-item-action="new"]`);
    }
  }
  // The speech the check panel opens on: the viewed speech when it is flowed, else the first flowed speech.
  function reviewStart() {
    const viewed = FlowMobile.active() ? FlowMobile.speech() : sp().id;
    return FMT().flowSpeeches.includes(viewed) ? viewed : FMT().flowSpeeches[0];
  }
  // The one way to open or close the check panel: the Flow Check button, Close, the command palette and the phone
  // Check button. No argument toggles it. On a phone the Flow tool buttons decide which one panel is open, so this asks
  // them; render() then reads their choice (see the sync after FlowMobile.controls).
  function review(open = !reviewSpeech) {
    if (FlowMobile.active()) return FlowMobile.panel(open ? 'check' : null);
    reviewSpeech = open ? reviewStart() : null;
    render(reviewSpeech ? '[data-item-review]' : '[data-item-action="review"]');
  }
  function handleReview(button, action) {
    const container = button.closest('[data-suggestion]');
    const suggestion = reviewList(flow(), reviewSpeech).find((s) => s.key === container.dataset.suggestion);
    if (!suggestion) return;
    if (action === 'dismiss-review') AI.discard(flow(), suggestion);
    else {
      if (suggestion.kind === 'links' && !checked(container).length) { toast('Select at least one response target.'); return; }
      if (suggestion.kind === 'match' && AI.modeFor(S.itemFlowAssist) === 'off') { toast('AI matching is off.'); return; }
      const token = AI.resolve(flow(), suggestion, FMT(), checked(container), R.transcripts[suggestion.speech]);
      if (token?.evidence) undoMatch(token);
      if (!token) toast('The source or entry changed. Run the flow again for new suggestions.');
    }
    commit('[data-item-review]');
  }

  grid.addEventListener('click', (event) => {
    const button = event.target.closest('[data-item-action]');
    if (!button || !flow()) return;
    const action = button.dataset.itemAction;
    if (action === 'open-reference' || action === 'remove-reference') {
      const f = flow(), ref = A.references(f).find(ref => ref.id === button.closest('[data-reference]')?.dataset.reference);
      if (!ref) return;
      if (action === 'open-reference') return showDetail(A.byId(A.live(f), ref.target));
      const round = R; ref.removed = true; commit();
      undoToast('Reference removed.', 'remove linked reference', () => { if (!sameFlow(round) || !A.groupOf(f, ref.group)) return false; delete ref.removed; save(); render(); }, 'Reference restored.');
      return;
    }
    if (action === 'close-review') return review(false);
    if (action === 'apply-review' || action === 'dismiss-review') return handleReview(button, action);
    if (action === 'cancel-editor') return cancelEditor();
    if (action === 'cancel-move') {
      move = null;
      button.closest('.item-move-choice').remove();
      tabs.querySelector('.on')?.focus();
      return;
    }
    if (action === 'confirm-move' || action === 'confirm-extend') {
      if (move) finishMove(move.entry, move.group, move.speech, move.row, action === 'confirm-move' ? 'move' : 'extend');
      return;
    }
    const group = A.groupOf(flow(), button.closest('[data-group]')?.dataset.group);
    if (action === 'new') return openEditor(group.id, button.dataset.speech);
    if (action === 'group-options') return openContextMenu(button, 'group', group.id);
    const entry = getItem(button);
    if (!entry) return;
    const options = `[data-entry="${CSS.escape(entry.id)}"] [data-item-action="menu"]`;
    if (action === 'label') return showLabelPicker(entry);
    if (action === 'related') return FlowMobile.showRelated(entry.id);
    if (action === 'reuse') return showUse(entry);
    if (action === 'menu') {
      itemMenu = itemMenu === entry.id ? null : entry.id;
      render(options);
    } else if (action === 'inspect') showDetail(entry);
    else if (action === 'edit') openEditor(entry.group, entry.speech, entry);
    else if (action === 'remove') remove(entry);
    else if (action === 'move') movePicker(entry, button);
    else if (action === 'links') openLinkPicker(entry, button);
    else if (action === 'close-links') {
      if (button.closest('.review-entry')) render('[data-item-review]');
      else render(options);
    }
    else if (action === 'save-links') {
      A.setLinks(flow(), entry, checked(button.closest('fieldset')), FMT());
      R.flowIdx = flow().sheets.indexOf(A.sheetOf(flow(), entry.group));
      commit(options);
    }
  });
  tabs.addEventListener('click', (event) => {
    const button = event.target.closest('[data-sheet-options]');
    if (button) sheetContext(Number(button.dataset.sheetOptions), undefined, true);
  });
  for (const host of [tabs, grid]) {
    const showObjectMenu = (event, point) => {
      if (event.target.closest('input, textarea, select, [contenteditable="true"]')) return;
      const tab = event.target.closest('button[data-i], button[data-sheet-options]');
      const heading = event.target.closest('.item-group[data-group]');
      if (!tab && !heading) return;
      event.preventDefault();
      if (tab) sheetContext(Number(tab.dataset.i ?? tab.dataset.sheetOptions), point);
      else openContextMenu(heading, 'group', heading.dataset.group, point);
    };
    host.addEventListener('contextmenu', (event) => showObjectMenu(event, { x: event.clientX, y: event.clientY }));
    host.addEventListener('keydown', (event) => {
      if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) showObjectMenu(event);
    });
  }
  escLayer('flow-options', 80, () => R.tab === 'flow' && Boolean(tools.querySelector('.flow-options[open]')), () => {
    const disclosure = tools.querySelector('.flow-options[open]');
    disclosure.open = false;
    disclosure.querySelector('summary').focus();
  });
  tools.addEventListener('click', (e) => {
    const action = e.target.closest('[data-item-action]')?.dataset.itemAction;
    if (action === 'new-group') newGroup();
    if (action === 'review') review();
  });
  tools.addEventListener('change', (e) => {
    if (e.target.matches('[data-item-density]')) { S.flowDensity = e.target.value; saveSettings(); render('[data-item-density]'); }
    if (e.target.matches('[data-item-shorthand]')) { S.flowShorthand = e.target.value === 'short'; saveSettings(); render('[data-item-shorthand]'); }
    if (e.target.matches('[data-item-typeface]')) {
      S.flowTypeface = e.target.value === 'mono' ? 'mono' : 'sans';
      saveSettings();
      grid.dataset.flowTypeface = S.flowTypeface;
    }
    if (e.target.matches('[data-item-assist]')) { S.itemFlowAssist = AI.modeFor(e.target.value); saveSettings(); }
    if (e.target.matches('[data-item-level]')) { R.flowLevel = e.target.value; commit('[data-item-level]'); }
  });
  for (const host of [grid, tabs, tools]) {
    host.addEventListener('focusout', () => {
      if (!pending) return;
      setTimeout(() => {
        if (!grid.contains(document.activeElement) && !tabs.contains(document.activeElement) && !tools.contains(document.activeElement)) { pending = false; redraw(); }
      }, 0);
    });
  }
  grid.addEventListener('compositionstart', (e) => { if (e.target.closest('.item-editor')) composing = true; });
  grid.addEventListener('compositionend', () => {
    composing = false;
    if (pending) setTimeout(redraw, 0);
  });
  grid.addEventListener('input', (e) => {
    if (editor && e.target.closest('.item-editor')) { editor.fields[e.target.name] = e.target.value; stashEditor(); save(); }
  });
  grid.addEventListener('click', e => {
    const button = e.target.closest('[data-read-status]');
    const entry = button && getItem(button);
    if (entry && A.setStatus(entry, button.dataset.readStatus)) commit(`[data-entry="${CSS.escape(entry.id)}"] [data-read-status="${button.dataset.readStatus}"]`);
  });
  let pickOrder = 0;
  grid.addEventListener('change', (e) => {
    if (e.target.matches('input[name="target"]')) {
      if (e.target.checked) e.target.dataset.pickOrder = String(++pickOrder + A.live(flow()).length);
      else delete e.target.dataset.pickOrder;
    }
    if (e.target.matches('[data-item-review]')) { reviewSpeech = e.target.value; render('[data-item-review]'); }

  });
  grid.addEventListener('submit', (e) => {
    if (!e.target.matches('.item-editor')) return;
    e.preventDefault();
    saveEditor(false);
  });
  grid.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.target.matches('.item-text') && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && ['ArrowUp', 'ArrowDown'].includes(e.key)) {
      const entry = getItem(e.target);
      e.preventDefault(); e.stopPropagation();
      if (entry && A.stepItem(flow(), entry, e.key === 'ArrowUp' ? -1 : 1)) commit(`[data-entry="${CSS.escape(entry.id)}"] .item-text`);
      return;
    }
    // The flow cursor's keys (keys.js GRID_KEYS, docs/design/KEYBOARD.md), on the desktop grid.
    const stop = !FlowMobile.active() && e.target.matches('.item-flow-grid [data-key-grid]') ? e.target : null;
    if (stop && !e.altKey && !e.ctrlKey && !e.metaKey) {
      const entry = stop.matches('.item-text') ? getItem(stop) : null;
      const dir = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Home: 'home', End: 'end' }[e.key];
      const run = (fn) => { e.preventDefault(); e.stopPropagation(); fn(); };
      if (dir && !e.shiftKey) return run(() => moveCursor(stop, dir));
      if (e.key === 'ArrowRight' && e.shiftKey && entry) return run(() => extendKey(entry));
      if ((e.key === 'Delete' || e.key === 'Backspace') && !e.shiftKey && entry) return run(() => removeKey(stop, entry));
      if (((e.key === 'F10' && e.shiftKey) || e.key === 'ContextMenu') && entry) return run(() => { itemMenu = entry.id; render(`[data-entry="${CSS.escape(entry.id)}"] .item-tools button`); });
      if (e.key === 'F2' && !e.shiftKey) {
        if (entry) return run(() => openEditor(entry.group, entry.speech, entry));
        if (stop.matches('.item-cell')) return run(() => enterCell(stop));
        return run(() => stop.click());
      }
      if (e.key === 'Enter' && !e.shiftKey && stop.matches('.item-cell')) return run(() => enterCell(stop));
    }
    if (e.target.matches('.item-text') && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && ['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) {
      const entry = getItem(e.target);
      if (!entry) return;
      const items = [...grid.querySelectorAll('.item-text')].filter((button) => {
        const candidate = getItem(button);
        return candidate && candidate.speech === entry.speech && button.getClientRects().length;
      });
      const at = items.indexOf(e.target);
      const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : Math.max(0, Math.min(items.length - 1, at + (e.key === 'ArrowUp' ? -1 : 1)));
      e.preventDefault(); e.stopPropagation();
      items[next]?.focus();
      return;
    }
    if (e.key === 'Escape' && e.target.closest('.item-move-choice')) {
      e.stopPropagation(); e.preventDefault();
      e.target.closest('.item-move-choice').querySelector('[data-item-action="cancel-move"]').click();
      return;
    }
    if (!e.target.closest('.item-editor')) return;
    if (e.key === 'Escape') { e.stopPropagation(); cancelEditor(true); return; }
    // ⌘↵ is the clock and ⌘⇧↵ the place jump (keys.js): both go on to the page's key handler.
    if (e.key !== 'Enter' || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.shiftKey && !e.ctrlKey && !e.metaKey) return;
    if (!e.target.matches('input, textarea')) return;
    e.preventDefault(); e.stopPropagation();
    saveEditor(true);
  });
  grid.addEventListener('dragstart', (e) => {
    const button = e.target.closest('.flow-item');
    const entry = button && getItem(button);
    if (!entry) return;
    drag = entry;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('application/x-tabula-flow-entry', entry.id);
  });
  function clearDrop() { grid.querySelectorAll('[data-drop-edge]').forEach(el => delete el.dataset.dropEdge); }
  grid.addEventListener('dragend', () => { drag = null; clearDrop(); if (pending) redraw(); });
  function indicateDrop(entry, node, y) {
    clearDrop();
    const destination = node?.closest('[data-group][data-column]');
    if (!destination || !grid.contains(destination)) return;
    const target = node.closest('.flow-item');
    if (target && getItem(target)?.speech === entry.speech && getItem(target)?.id !== entry.id) {
      const rect = target.getBoundingClientRect();
      target.dataset.dropEdge = y < rect.top + rect.height / 2 ? 'before' : 'after';
    } else destination.dataset.dropEdge = 'into';
  }
  grid.addEventListener('dragover', (e) => {
    if (!drag || !e.target.closest('[data-group][data-column]')) return;
    e.preventDefault(); indicateDrop(drag, e.target, e.clientY);
  });
  async function dropEntry(entry, node) {
    const destination = node?.closest('[data-group][data-column]');
    if (!destination || !grid.contains(destination) || !A.live(flow()).includes(entry)) { clearDrop(); return; }
    const target = node.closest('.flow-item');
    const targetEntry = target && getItem(target);
    const after = target?.dataset.dropEdge === 'after';
    clearDrop(); drag = null;
    if (targetEntry && targetEntry.speech === entry.speech) {
      if (A.reorderItem(flow(), entry, targetEntry, after)) commit(`[data-entry="${CSS.escape(entry.id)}"] .item-text`);
      return;
    }
    const explicit = node.closest('[data-speech]')?.dataset.speech;
    const col = Number(destination.dataset.column);
    const speeches = A.speechAt(FMT(), col);
    const group = A.groupOf(flow(), destination.dataset.group);
    const row = destination.dataset.row;
    const dropInto = speech => {
      if (A.dropAction(entry, speech, FMT()) === 'respond') { FlowMobile.reveal({ ...entry, speech }); respond(entry, speech); }
      else chooseMove(entry, group, speech, row, destination);
    };
    if (explicit || speeches.length === 1 || speeches.includes(entry.speech)) {
      dropInto(explicit || (speeches.length === 1 ? speeches[0] : entry.speech));
    } else {
      const round = R;
      const selected = await ask({ title: 'Destination speech', buttons: [{ label: 'Cancel', value: null }, ...speeches.map((key) => ({ label: key, value: key, kind: 'primary' }))] });
      if (selected && sameRound(round)) dropInto(selected);
    }
  }
  grid.addEventListener('drop', (e) => {
    if (!drag || !e.dataTransfer.types.includes('application/x-tabula-flow-entry')) return;
    e.preventDefault(); e.stopPropagation();
    const entry = drag; drag = null;
    dropEntry(entry, e.target);
  });
  // Touch scrolling remains native on card text. The options handle also provides direct placement.
  grid.addEventListener('pointerdown', e => {
    const handle = e.target.closest('[data-item-action="menu"]');
    if (e.pointerType !== 'touch' || !handle) return;
    const entry = getItem(handle);
    if (!entry) return;
    touchDrag = { entry, handle, pointer: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
    handle.setPointerCapture(e.pointerId);
  });
  grid.addEventListener('pointermove', e => {
    if (!touchDrag || e.pointerId !== touchDrag.pointer) return;
    if (Math.hypot(e.clientX - touchDrag.x, e.clientY - touchDrag.y) > 8) touchDrag.moved = true;
    if (touchDrag.moved) { e.preventDefault(); indicateDrop(touchDrag.entry, document.elementFromPoint(e.clientX, e.clientY), e.clientY); }
  });
  grid.addEventListener('pointerup', e => {
    if (!touchDrag || e.pointerId !== touchDrag.pointer) return;
    const state = touchDrag; touchDrag = null;
    state.handle.releasePointerCapture(e.pointerId);
    if (state.moved) {
      e.preventDefault(); suppressDragClick = true;
      dropEntry(state.entry, document.elementFromPoint(e.clientX, e.clientY));
      setTimeout(() => { suppressDragClick = false; }, 0);
    }
    if (pending) redraw();
  });
  grid.addEventListener('pointercancel', () => { touchDrag = null; clearDrop(); if (pending) redraw(); });
  grid.addEventListener('click', e => {
    if (suppressDragClick) { e.preventDefault(); e.stopImmediatePropagation(); suppressDragClick = false; }
  }, true);
  function respond(entry, speech) {
    openEditor(entry.group, speech, null, [entry.id]);
  }
  return { flow, sheet, render, redraw, follow, mark, showPhoneNavigation, startEntry, review, undoMatch, respond, focusCursor, keepPlace, FIELDS: Object.keys(fieldNames) };
})();
