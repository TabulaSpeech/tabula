// Practice on your own: the pieces. #/practice/pieces is the shelf (one row per piece: its label, its event and
// current version, and "Final" when one version is marked final), with "+ New piece". #/practice/pieces/<id> is one
// piece: "Practice this", its versions newest first ("Current" or "Final"; a version that is both shows "Final" only),
// each with a small menu, and "+ New version".
// A piece's label is never in the address: only its opaque id. There is no text area anywhere: a label, a code and a
// version name are one line each.
// The builders at the top are pure (Node tests call them); the DOM is in createPiecesView and openNewPieceSheet.
import { escapeHtml as esc } from '../../core/sheets.js';
import { openSheet } from '../../core/sheet.js';
import { createMenu } from '../../core/menu.js';
import { icon, iconButton } from '../js/icons.js';
import { statusPillHtml } from '../js/status-pill.js';
import { LABEL_MAX, CODE_MAX, currentVersion, finalVersion, partnerCodeError } from './practice-api.js';
import { practiceHash } from './practice-routes.js';
import { dateText } from './practice-runs-view.js';

// Only Duo has a partner.
export const hasPartner = (eventId) => eventId === 'duo';

// The shelf as HTML text. pieces: the store's pieces; eventOf(id) -> { short, name } | null.
export function shelfHtml(pieces, eventOf) {
  const rows = pieces.map((p) => {
    const ev = eventOf(p.event);
    const cur = currentVersion(p);
    const fin = finalVersion(p);
    return `<li class="pr-row"><a class="pr-piece" href="${esc(practiceHash('piece', p.id))}">
      <span class="pr-run-main">${esc(p.label)}</span>
      <span class="pr-run-sub">${esc([ev ? ev.short : p.event, cur ? cur.label : ''].filter(Boolean).join(' · '))}</span>
      ${fin ? `<span class="pr-run-time">${statusPillHtml('outline', 'Final')}</span>` : ''}</a></li>`;
  }).join('');
  return `<div class="screen-head pr-head"><a class="b quiet back" href="#/practice">${icon('chevron-left')}Practice</a>
      <h1 id="screen-title" tabindex="-1">Pieces</h1></div>
    <div class="pr-pieces" id="pr-pieces">
      ${pieces.length ? `<ul class="pr-list">${rows}</ul>` : '<p class="muted">No pieces yet. A piece holds the versions of one script.</p>'}
      <p class="pr-add"><button class="b" type="button" data-pp="new">${icon('plus')}New piece</button></p>
    </div>`;
}

// One piece's page as HTML text.
export function pieceHtml(piece, eventOf) {
  const ev = eventOf(piece.event);
  const fin = finalVersion(piece);
  const versions = piece.versions.slice().sort((a, b) => b.createdAt - a.createdAt).map((v) => {
    // One word per row: a version that is both current and final shows "Final" only.
    const words = [fin && fin.id === v.id ? 'Final' : v.id === piece.currentVersionId ? 'Current' : ''].filter(Boolean);
    return `<li class="pr-row pr-version"><div class="pr-version-text">
        <span class="pr-run-main">${esc(v.label)}</span>
        <span class="pr-run-sub">${esc(dateText(v.createdAt))}${words.length ? ' · ' + words.map((w) => `<strong>${esc(w)}</strong>`).join(' · ') : ''}</span></div>
        ${iconButton('ellipsis', 'Options for ' + v.label, 'iconbtn pr-more', `data-pv="${esc(v.id)}"`)}</li>`;
  }).join('');
  const line = [ev ? ev.name : piece.event, hasPartner(piece.event) && piece.partnerCode ? 'Partner ' + piece.partnerCode : ''].filter(Boolean).join(' · ');
  return `<div class="screen-head pr-head"><a class="b quiet back" href="#/practice/pieces">${icon('chevron-left')}Pieces</a>
      <h1 id="screen-title" tabindex="-1">${esc(piece.label)}</h1>
      ${iconButton('ellipsis', 'Piece options', 'iconbtn pr-more', 'id="pr-piece-more"')}</div>
    <p class="muted pr-piece-line">${esc(line)}</p>
    <p class="pr-piece-go"><button class="b primary" type="button" data-pp="practice">${icon('play', 20)}Practice this</button></p>
    <section class="pr-group" aria-labelledby="pr-versions-h"><h2 id="pr-versions-h">Versions</h2>
      <ul class="pr-list" id="pr-versions">${versions}</ul>
      <p class="pr-add"><button class="b quiet" type="button" data-pp="version">${icon('plus')}New version</button></p></section>`;
}

// The new piece form as HTML text. events: [{ id, name, short }]; event: the event picked first.
export function newPieceHtml(events, event) {
  const opts = events.map((e) => `<option value="${esc(e.id)}"${e.id === event ? ' selected' : ''}>${esc(e.name + ' (' + e.short + ')')}</option>`).join('');
  return `<form id="pr-new-form" class="pr-form" novalidate>
    <label class="field"><span>Label</span><input id="pr-new-label" maxlength="${LABEL_MAX}" autocomplete="off" required></label>
    <label class="field"><span>Event</span><select id="pr-new-event">${opts}</select></label>
    <div class="field pr-partner" id="pr-new-partner-box"${hasPartner(event) ? '' : ' hidden'}><label for="pr-new-partner">Partner code</label>
      <input id="pr-new-partner" maxlength="${CODE_MAX}" autocomplete="off" spellcheck="false" aria-describedby="pr-new-partner-help">
      <p class="field-help" id="pr-new-partner-help">A code, not a name.</p></div>
    <label class="field"><span>First version label</span><input id="pr-new-version" maxlength="${LABEL_MAX}" autocomplete="off" value="First version"></label>
    <p class="form-err" id="pr-new-err" role="status"></p>
    <div class="ask-btns"><button class="b primary" type="submit">Save piece</button></div>
  </form>`;
}

// ---------- DOM ----------
// The new piece sheet. shared: practice-screen.js. event: the event picked first. done(piece): after a save.
export function openNewPieceSheet(shared, event, opener, done) {
  const { env, practice } = shared;
  const events = shared.events();
  const first = events.some((e) => e.id === event) ? event : (events[0] || {}).id;
  const sheet = openSheet({
    title: 'New piece',
    className: 'pr-new-sheet',
    escLayer: env.ui.escLayer,
    behind: 'header, main',
    opener,
    focus: '#pr-new-label',
    keys: false,
    render(el) {
      el.innerHTML = newPieceHtml(events, first);
      const q = (s) => el.querySelector(s);
      q('#pr-new-event').addEventListener('change', () => { q('#pr-new-partner-box').hidden = !hasPartner(q('#pr-new-event').value); });
      q('#pr-new-form').addEventListener('submit', (e) => {
        e.preventDefault();
        const err = (msg, at) => {
          for (const f of el.querySelectorAll('[aria-invalid]')) f.removeAttribute('aria-invalid');
          q('#pr-new-err').textContent = msg;
          if (at) { at.setAttribute('aria-invalid', 'true'); at.focus(); }
        };
        const label = q('#pr-new-label').value.trim();
        const ev = q('#pr-new-event').value;
        const code = hasPartner(ev) ? q('#pr-new-partner').value.trim() : '';
        if (!label) { err('Type a label for the piece.', q('#pr-new-label')); return; }
        const codeErr = partnerCodeError(code);
        if (codeErr) { err(codeErr, q('#pr-new-partner')); return; }
        const piece = practice.addPiece({ label, event: ev, partnerCode: code, versionLabel: q('#pr-new-version').value.trim() || 'First version' });
        if (!piece) { err('The piece was not saved. The device storage is full or blocked.'); return; }
        sheet.close(false);
        if (done) done(piece);
      });
    },
  });
  return sheet;
}

// The shelf and the piece page. shared: practice-screen.js.
export function createPiecesView(shared) {
  const { env, practice } = shared;
  let pieceId = null;
  let menus = [];
  let sheet = null;
  const dropMenus = () => { for (const m of menus) m.destroy(); menus = []; };
  const $ = (s) => env.el.querySelector(s);
  const toastFail = () => env.ui.toast('That change was not saved. The device storage is full or blocked.', { kind: 'error', key: 'pr-piece' });

  function draw() {
    dropMenus();
    if (!pieceId) { env.el.innerHTML = shelfHtml(practice.pieces(), shared.eventOf); return; }
    const p = practice.piece(pieceId);
    if (!p) { location.hash = practiceHash('pieces'); return; }
    env.el.innerHTML = pieceHtml(p, shared.eventOf);
    menus.push(createMenu($('#pr-piece-more'), { items: pieceItems, label: 'Piece options', escLayer: env.ui.escLayer, align: 'end' }));
    for (const b of env.el.querySelectorAll('[data-pv]')) {
      const vid = b.dataset.pv;
      menus.push(createMenu(b, { items: () => versionItems(vid), label: 'Version options', escLayer: env.ui.escLayer, align: 'end' }));
    }
  }
  const redraw = (focusSel) => { draw(); const f = (focusSel && $(focusSel)) || $('#screen-title'); if (f) f.focus(); };

  function versionItems(vid) {
    const p = practice.piece(pieceId);
    if (!p) return [];
    const fin = finalVersion(p);
    const items = [];
    if (p.currentVersionId !== vid) items.push({ label: 'Use this version', run: () => { if (!practice.useVersion(p.id, vid)) toastFail(); redraw(`[data-pv="${CSS.escape(vid)}"]`); } });
    items.push(fin && fin.id === vid
      ? { label: 'Remove the Final mark', run: () => { if (!practice.setFinal(p.id, null)) toastFail(); redraw(`[data-pv="${CSS.escape(vid)}"]`); } }
      : { label: 'Mark as Final', run: () => { if (!practice.setFinal(p.id, vid)) toastFail(); redraw(`[data-pv="${CSS.escape(vid)}"]`); } });
    return items;
  }
  function pieceItems() {
    const p = practice.piece(pieceId);
    if (!p) return [];
    const items = [{ label: 'Rename', run: rename }];
    if (hasPartner(p.event)) items.push({ label: 'Partner code', run: partner });
    items.push({ label: 'Delete piece', danger: true, run: remove });
    return items;
  }
  async function rename() {
    const p = practice.piece(pieceId);
    const txt = await env.ui.ask({ title: 'Rename piece', input: { label: 'Label', value: p.label, maxLength: LABEL_MAX, required: true, emptyError: 'Type a label.' }, buttons: [{ label: 'Cancel', value: null }, { label: 'Rename', value: 'ok', kind: 'primary' }] });
    if (txt == null || pieceId !== p.id) return;
    if (!practice.updatePiece(p.id, { label: txt })) toastFail();
    redraw();
  }
  async function partner() {
    const p = practice.piece(pieceId);
    const txt = await env.ui.ask({ title: 'Partner code', body: 'A code, not a name.', input: { label: 'Partner code', value: p.partnerCode || '', maxLength: CODE_MAX }, buttons: [{ label: 'Cancel', value: null }, { label: 'Save code', value: 'ok', kind: 'primary' }] });
    if (txt == null || pieceId !== p.id) return;
    const bad = partnerCodeError(txt);
    if (bad) { env.ui.toast(bad, { kind: 'error', key: 'pr-code' }); return; }
    if (!practice.updatePiece(p.id, { partnerCode: txt })) toastFail();
    redraw();
  }
  function remove() {
    const p = practice.piece(pieceId);
    const gone = p && practice.removePiece(p.id);
    if (!gone) { toastFail(); return; }
    location.hash = practiceHash('pieces');
    env.ui.toast('Piece deleted.', { key: 'pr-piece', action: { label: 'Undo', name: 'Undo: delete piece', run: () => { practice.putBackPiece(gone); if (shared.refresh) shared.refresh(); } } });
  }
  async function newVersion(opener) {
    const p = practice.piece(pieceId);
    const txt = await env.ui.ask({ title: 'New version', input: { label: 'Version label', value: '', maxLength: LABEL_MAX, required: true, emptyError: 'Type a label, for example Second cut.' }, buttons: [{ label: 'Cancel', value: null }, { label: 'Add version', value: 'ok', kind: 'primary' }] });
    if (txt == null || pieceId !== p.id) { if (opener) opener.focus(); return; }
    if (!practice.addVersion(p.id, { label: txt })) toastFail();
    redraw('#pr-versions [data-pv]');
  }

  function onClick(e) {
    const b = e.target.closest('[data-pp]');
    if (!b) return;
    const act = b.dataset.pp;
    if (act === 'new') sheet = openNewPieceSheet(shared, shared.lastEvent(), b, (piece) => { location.hash = practiceHash('piece', piece.id); });
    else if (act === 'practice') { const p = practice.piece(pieceId); if (p) { shared.pending.pieceId = p.id; location.hash = practiceHash('room', p.event); } }
    else if (act === 'version') newVersion(b);
  }

  return {
    show(id) { pieceId = id || null; draw(); env.el.addEventListener('click', onClick); $('#screen-title').focus(); },
    hide() { env.el.removeEventListener('click', onClick); dropMenus(); if (sheet && sheet.isOpen()) sheet.close(false); sheet = null; },
    refresh: draw,
  };
}
