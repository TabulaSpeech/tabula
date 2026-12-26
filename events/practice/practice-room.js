// Practice on your own: the solo room, #/practice/<event>. A student times a piece with the real signals of the event,
// taps "Mark section" at each new part, stops, writes a one-line note and saves the run. Everything stays on this
// device. It is not the judge's timer view: it builds its own card from the same parts (core/clock.js createDriver,
// timer.js, timer-card-html.js cardTrack, time-track.js, timer-cue.js, adjust-time.js, speaker-view.js, wake-lock.js).
// One draft (practice-draft.js) holds the run until Save run. It is saved on each change, so a reload brings it back
// (timer.js restoreTiming), and leaving the room keeps the clock running. A room for another event asks first while
// the draft holds time: "Save or discard the run for HI?". Cancel goes back to the draft's room. Leaving practice
// with a stopped run that is not saved asks "Save this run?" (Cancel goes back to the room).
// The practice clock has no grace: it counts up to the limit, and over it only the digits tint (practice-track.js).
// Prep and two-run events time one clock on the full limit for now.
// The builders at the top are pure (Node tests call them); createPracticeRoom does the DOM.
import { escapeHtml as esc } from '../../core/sheets.js';
import { openSheet } from '../../core/sheet.js';
import { createMenu } from '../../core/menu.js';
import { createDriver, leftAt } from '../../core/clock.js';
import { icon, iconButton } from '../js/icons.js';
import { pickerRows } from '../js/picker.js';
import {
  limitOf, clockText, parseClock, usedAt, timerFace, startLeft, stoppedTiming, adjustTiming, setUsedTiming,
  resetTiming, restoreTiming, signalPoints, crossedSignal,
} from '../js/timer.js';
import { miniTrackHtml } from '../js/time-track.js';
import { openAdjustSheet } from '../js/adjust-time.js';
import { createSpeakerView } from '../js/speaker-view.js';
import { createWakeLock } from '../js/wake-lock.js';
import { NOTE_MAX, MARKS_MAX, LIMIT_MAX, currentVersion } from './practice-api.js';
import { newDraft, draftBusy } from './practice-draft.js';
import { practiceHash, parsePracticeRoute } from './practice-routes.js';
import {
  practiceFace, practiceTrack, practiceTrackHtml, practiceTrackParts, practiceSpeakerModel, clockCardHtml, adjustPrimary, practiceCue, patchTrack,
  createStickyWatch,
} from './practice-track.js';
import { openNewPieceSheet } from './practice-pieces-view.js';
import { newestFirst } from './practice-runs-view.js';

// The line every practice screen shows until the first saved run.
export const STORED_LINE = 'Your runs are stored on this device. They leave it only when you save or print a file.';
// Each event the student can practice: the picker's rows, with no Custom event. [{ id, name, short, time }].
export const practiceEvents = (data) => pickerRows(data).filter((r) => r.group !== 'custom').map((r) => ({ id: r.id, name: r.name, short: r.short, time: r.time }));
// The time limit of a draft (seconds): its own, else the event's.
export const draftLimit = (draft, event) => (draft && Number(draft.customLimit) > 0 ? Number(draft.customLimit) : limitOf(event));
// The grace of a practice clock: none. The clock counts up to the limit; there is no grace zone, word or signal.
export const practiceGrace = () => 0;
// The time of a draft's last stop (ms), or null.
export const lastStop = (timing) => { const runs = (timing && timing.runs) || []; return runs.length ? runs[runs.length - 1].stoppedAt : null; };

// The two chips above the card as HTML text. While the clock runs they are plain text: the event and piece stay put.
// m: { event: { short }, limit, custom, piece, version, running }.
export function chipsHtml(m) {
  const ev = m.event.short + ' · ' + clockText(m.limit) + (m.custom ? ' (your limit)' : '');
  const pc = m.piece ? m.piece.label + (m.version ? ' · ' + m.version.label : '') : 'No piece';
  if (m.running) return `<p class="pr-chips"><span class="pr-chip is-fixed">${esc(ev)}</span><span class="pr-chip is-fixed">${esc(pc)}</span></p>`;
  return `<p class="pr-chips"><button class="pr-chip" type="button" data-pr="event" aria-label="${esc('Event: ' + ev + '. Change')}">${esc(ev)}</button>`
    + `<button class="pr-chip" type="button" data-pr="piece" aria-label="${esc('Piece: ' + pc + '. Change')}">${esc(pc)}</button></p>`;
}

// The room as HTML text. m: { title, chips (chipsHtml), card (clockCardHtml), intro (true until the first saved run) }.
export function roomHtml(m) {
  const intro = m.intro ? `<div class="pr-intro"><p>${esc(STORED_LINE)}</p><p>Start the clock.</p><p>Tap Mark section at each new part.</p></div>` : '';
  return `<div class="screen-head pr-head"><a class="b quiet back" href="#/practice">${icon('chevron-left')}Practice</a>
      <h1 id="screen-title" tabindex="-1">${esc(m.title)}</h1>
      ${iconButton('ellipsis', 'Practice options', 'iconbtn pr-more', 'id="pr-room-more"')}</div>
    ${m.chips}
    <div id="pr-stage">${m.card}</div>
    ${intro}`;
}

// The events sheet's body as HTML text: one button per event, then the time limit. events: practiceEvents(...).
export function eventSheetHtml(events, current, customLimit) {
  const rows = events.map((e) => `<li class="pk-row"><button class="pk-pick pr-ev" type="button" data-ev="${esc(e.id)}"${e.id === current ? ' aria-current="true"' : ''}>
      <span class="pk-name">${esc(e.name)} <span class="muted pk-code">${esc(e.short)}</span></span><span class="pr-run-time">${esc(e.time)}</span></button></li>`).join('');
  return `<ul class="pk-list pr-ev-list">${rows}</ul>
    <form class="pr-limit" id="pr-limit-form" novalidate>
      <label class="field"><span>Time limit</span><input id="pr-limit" inputmode="numeric" autocomplete="off" placeholder="7:00" value="${customLimit ? esc(clockText(customLimit)) : ''}" aria-describedby="pr-limit-err"></label>
      <div class="pr-limit-btns"><button class="b" type="submit">Set limit</button><button class="b quiet" type="button" data-ev-limit="reset">Use the event's limit</button></div>
      <p class="form-err" id="pr-limit-err" role="status"></p>
    </form>`;
}
// A typed limit: seconds, or an error sentence. From 0:01 to LIMIT_MAX.
export function readLimit(text) {
  const sec = parseClock(text);
  if (sec == null) return { error: 'Type the limit as minutes and seconds, for example 7:00.' };
  if (sec < 1 || sec > LIMIT_MAX) return { error: 'Use a limit from 0:01 to ' + clockText(LIMIT_MAX) + '.' };
  return { sec };
}

// The pieces sheet's body as HTML text. pieces: this event's pieces; current: the draft's piece id.
export function pieceSheetHtml(pieces, current) {
  const row = (id, label, sub) => `<li class="pk-row"><button class="pk-pick pr-pc" type="button" data-pc="${esc(id)}"${id === (current || '') ? ' aria-current="true"' : ''}>
      <span class="pk-name">${esc(label)}</span>${sub ? `<span class="pk-line">${esc(sub)}</span>` : ''}</button></li>`;
  return `<ul class="pk-list">${pieces.map((p) => row(p.id, p.label, (currentVersion(p) || {}).label || '')).join('')}${row('', 'No piece', '')}</ul>
    <p class="pr-add"><button class="b quiet" type="button" data-pc-new>${icon('plus')}New piece</button></p>`;
}

// ---------- DOM ----------
// shared: practice-screen.js ({ env, practice, drafts, events(), eventOf(id), pending, names() }).
export function createPracticeRoom(shared) {
  const { env, practice, drafts } = shared;
  const $ = (s) => env.el.querySelector(s);
  let draft = null;
  let active = false;
  let showNo = 0;
  let prevLeft = null;
  let chipUntil = 0;
  let cue = null;
  let menu = null;
  let adj = null;
  let sheet = null;
  let speaker = null;
  let warned = false;
  let asking = false;
  let leaving = false; // a "Save this run?" ask is queued or open (its own flag: hide never closes it)
  const sticky = createStickyWatch();
  const awake = createWakeLock();
  const grace = practiceGrace();
  const eventFile = () => (draft ? env.data.events.get(draft.event) : null);
  const limit = () => draftLimit(draft, eventFile());
  const now = () => env.now();
  const face = () => practiceFace(draft.timing, limit(), grace, now());

  function save(d) {
    draft = d;
    if (!drafts.saveDraft(d) && !warned) { warned = true; env.ui.toast('This run is not being saved. The device storage is full or blocked.', { kind: 'error', key: 'pr-draft' }); }
  }
  const setTiming = (timing) => save(Object.assign({}, draft, { timing }));

  const driver = createDriver({
    kind: 'speech',
    get: () => (active && draft && draft.timing.run ? draft.timing.run : null),
    set: (run) => setTiming(Object.assign({}, draft.timing, { run })),
    onStart: () => awake.request(),
    onStop: (run, left) => { setTiming(stoppedTiming(draft.timing, run, left, limit(), grace, now())); prevLeft = null; awake.release(); },
    onTick: tick,
    now,
  });

  // ---- the clock ----
  function start() {
    if (!draft || draft.timing.run) return;
    if (!draft.startedAt) save(Object.assign({}, draft, { startedAt: now() }));
    prevLeft = null;
    driver.start({ kind: 'speech' }, startLeft(draft.timing, now(), limit()));
    drawStage(true);
  }
  function stop() {
    if (!draft || !draft.timing.run) return;
    driver.stop();
    drawStage(true);
    const n = $('#pr-note');
    if (n && !speakerOpen()) n.focus();
  }
  function mainAction() { if (!draft) return; if (draft.timing.run) stop(); else start(); }
  function mark() {
    if (!draft || !draft.timing.run || draft.marks.length >= MARKS_MAX) return;
    const sec = usedAt(draft.timing, now(), limit());
    // A second tap in the same second makes no empty section: the clock has not moved since the last mark.
    const last = draft.marks[draft.marks.length - 1];
    if (sec < 1 || (last && last.atMs >= sec * 1000)) return;
    const m = { atMs: sec * 1000, label: '' };
    save(Object.assign({}, draft, { marks: draft.marks.concat([m]) }));
    // At the most marks the button goes; the focus moves to Stop (no number on screen).
    if (draft.marks.length >= MARKS_MAX) drawStage(true);
    env.ui.toast('Marked ' + clockText(sec), { key: 'pr-mark', action: { label: 'Undo', name: 'Undo: mark at ' + clockText(sec), run: () => {
      if (!draft) return;
      const i = draft.marks.lastIndexOf(m);
      if (i < 0) return;
      save(Object.assign({}, draft, { marks: draft.marks.filter((_, j) => j !== i) }));
      if (active) drawStage(false);
    } } });
  }
  // Save the draft as a run. d: a draft (a running one is stopped at now first). Returns the run or null.
  function saveAsRun(d, note) {
    const ev = env.data.events.get(d.event);
    const lim = draftLimit(d, ev);
    let timing = d.timing;
    if (timing.run) timing = stoppedTiming(timing, timing.run, leftAt(timing.run.endAt, now()), lim, grace, now());
    return practice.saveRun({
      event: d.event, pieceId: d.pieceId, versionId: d.versionId, startedAt: d.startedAt || lastStop(timing) || now(), endedAt: lastStop(timing) || now(),
      durationMs: Number(timing.usedMs) || 0, prepMs: null, firstLabel: '', marks: d.marks, note: note == null ? d.note : note, customLimit: d.customLimit,
    });
  }
  function saveRun() {
    if (!draft || draft.timing.run || !(draft.timing.usedMs > 0)) return;
    const n = $('#pr-note');
    const run = saveAsRun(draft, n ? n.value : draft.note);
    if (!run) { env.ui.toast('The run was not saved. The device storage is full or blocked.', { kind: 'error', key: 'pr-save' }); return; }
    const piece = draft.pieceId ? practice.piece(draft.pieceId) : null;
    save(Object.assign(newDraft(draft.event, piece), { customLimit: draft.customLimit }));
    cue = null;
    draw();
    env.ui.toast('Run saved.', { key: 'pr-save' });
    const go = $('[data-key="pr-go"]');
    if (go) go.focus();
  }

  // ---- the tick and the paint ----
  function tick() {
    if (!active || !draft) return;
    const f = face();
    const lim = limit();
    if (f.running) {
      const sig = crossedSignal(prevLeft, f.left, signalPoints(lim, grace));
      prevLeft = f.left;
      if (sig) { chipUntil = now() + 3000; const chip = $('#pr-chip'); if (chip) { chip.textContent = sig.label; chip.hidden = false; } }
      const res = practiceCue(cue, f, lim, grace);
      cue = res.state;
      if (res.cue) {
        const s = env.settings ? env.settings() : {};
        if (s && s.timerVibrate === true && globalThis.navigator && typeof globalThis.navigator.vibrate === 'function') { try { globalThis.navigator.vibrate(res.cue.pattern.slice()); } catch { /* refused */ } }
        if (!speakerOpen()) env.ui.announce(res.cue.text);
      }
    }
    paint(f);
  }
  function paint(f) {
    const set = (sel, v) => { const el = $(sel); if (el && el.textContent !== v) el.textContent = v; };
    set('#pr-word', f.word); set('#pr-digits', f.digits); set('#pr-sub', f.sub);
    set('#pr-mini-word', f.word); set('#pr-mini-digits', f.digits);
    for (const sel of ['#pr-digits', '#pr-mini-digits']) { const el = $(sel); if (el) el.classList.toggle('is-over', f.over); }
    const track = practiceTrack(draft.timing, draft.event, f, limit(), grace, now());
    patchTrack($('#pr-track'), practiceTrackParts(track.model));
    const mt = $('#pr-mini-track');
    if (mt) mt.innerHTML = miniTrackHtml(track.model);
    const chip = $('#pr-chip');
    if (chip && now() >= chipUntil) chip.hidden = true;
    if (adj) adj.paint(now());
    if (speakerOpen()) paintSpeaker();
  }

  // ---- drawing ----
  const pieceOf = () => (draft && draft.pieceId ? practice.piece(draft.pieceId) : null);
  function cardModel() {
    const f = face();
    return { face: f, track: practiceTrack(draft.timing, draft.event, f, limit(), grace, now()), canMark: draft.marks.length < MARKS_MAX, note: draft.note, noteMax: NOTE_MAX };
  }
  function chipModel() {
    const piece = pieceOf();
    const ev = shared.eventOf(draft.event) || { short: draft.event.toUpperCase() };
    return { event: ev, limit: limit(), custom: Number(draft.customLimit) > 0, piece, version: piece ? (piece.versions.find((v) => v.id === draft.versionId) || currentVersion(piece)) : null, running: Boolean(draft.timing.run) };
  }
  function draw() {
    if (menu) { menu.destroy(); menu = null; }
    const ev = shared.eventOf(draft.event);
    env.el.innerHTML = roomHtml({ title: ev ? ev.name : draft.event.toUpperCase(), chips: chipsHtml(chipModel()), card: clockCardHtml(cardModel()), intro: !practice.allRuns().length });
    menu = createMenu($('#pr-room-more'), { items: menuItems, label: 'Practice options', escLayer: env.ui.escLayer, align: 'end' });
    sticky.watch($('#pr-card'), $('#pr-mini'));
  }
  // Redraw the chips and the card only (the head keeps its menu). focusGo: move focus to the card's primary.
  function drawStage(focusGo) {
    const chips = env.el.querySelector('.pr-chips');
    if (chips) chips.outerHTML = chipsHtml(chipModel());
    const st = $('#pr-stage');
    if (st) st.innerHTML = clockCardHtml(cardModel());
    sticky.watch($('#pr-card'), $('#pr-mini'));
    if (focusGo) { const b = $('[data-key="pr-go"]'); if (b && !speakerOpen()) b.focus({ preventScroll: true }); }
  }

  // ---- the menu, the sheets and the speaker view ----
  function menuItems() {
    if (!draft) return [];
    const items = [{ label: 'Adjust', run: openAdjust }, { label: 'Speaker view', run: openSpeaker }];
    if (!draft.timing.run && draft.timing.usedMs > 0) items.push({ label: 'Resume', run: start });
    return items;
  }
  function openAdjust() {
    if (!draft) return;
    adj = openAdjustSheet({
      title: 'Adjust time',
      limit: limit(),
      used: () => (draft ? usedAt(draft.timing, now(), limit()) : 0),
      nudge: false,
      onAdjust: (d) => { if (draft) fixTime(adjustTiming(draft.timing, d, now(), limit(), grace)); },
      onSet: (sec) => { if (draft) fixTime(setUsedTiming(draft.timing, sec, now(), limit(), grace)); },
      onReset: () => resetTime(),
      onError: (msg) => env.ui.toast(msg, { kind: 'error', key: 'pr-settime' }),
      primary: { label: () => (draft ? adjustPrimary(face().stage) : ''), run: () => mainAction() },
      escLayer: env.ui.escLayer,
      opener: () => $('#pr-room-more'),
      onClose: () => { adj = null; },
    });
  }
  function resetTime() {
    if (!draft) return;
    // Taken before the stop, so Undo brings a running clock back running (its end time is on the wall clock).
    const before = { timing: draft.timing, marks: draft.marks, startedAt: draft.startedAt };
    const event = draft.event;
    if (draft.timing.run) driver.stop();
    save(Object.assign({}, draft, { timing: resetTiming(draft.timing), marks: [], startedAt: null }));
    cue = null; prevLeft = null;
    drawStage(false);
    if (!before.timing.run && !before.timing.usedMs && !before.marks.length) return; // nothing to bring back: an Undo that waits stays
    // Undo only puts the time back on the same event's draft, and only while that draft has no new time.
    env.ui.toast('Time reset.', { key: 'pr-reset', action: { label: 'Undo', name: 'Undo: reset time', run: () => {
      const d = drafts.draft();
      if (!d || d.event !== event || draftBusy(d)) { env.ui.toast('The time was not put back: this run has moved on.', { key: 'pr-reset' }); return; }
      draft = Object.assign({}, d, before);
      save(draft);
      if (active) { driver.follow(); if (draft.timing.run) awake.request(); drawStage(false); }
    } } });
  }
  // A fix to the time (Adjust): marks past the new time used go, so the sections stay on one timeline.
  function fixTime(timing) {
    const cut = usedAt(timing, now(), limit()) * 1000;
    save(Object.assign({}, draft, { timing, marks: draft.marks.filter((m) => m.atMs < cut) }));
    prevLeft = null;
    drawStage(false);
  }
  const speakerOpen = () => Boolean(speaker && speaker.isOpen());
  function speakerParts() {
    const lim = limit();
    const tf = timerFace({ timing: draft.timing }, lim, grace, now());
    const ev = shared.eventOf(draft.event);
    return { model: practiceSpeakerModel(tf, face(), { limit: lim, code: ev ? ev.short : draft.event }), track: practiceTrack(draft.timing, draft.event, tf, lim, grace, now()).model };
  }
  function openSpeaker() {
    if (!draft) return;
    if (!speaker) speaker = createSpeakerView({ onMain: () => { mainAction(); paintSpeaker(); }, escLayer: env.ui.escLayer, onClose: () => { if (!active) return; const b = $('[data-key="pr-go"]'); if (b) b.focus(); } });
    const s = speakerParts();
    speaker.open(s.model, practiceTrackHtml(s.track, 'sv-track'));
  }
  function paintSpeaker() {
    if (!speakerOpen() || !draft) return;
    const s = speakerParts();
    speaker.update(s.model);
    patchTrack(speaker.trackEl(), practiceTrackParts(s.track));
  }
  function openEvents(opener) {
    sheet = openSheet({
      title: 'Event',
      className: 'pr-ev-sheet',
      escLayer: env.ui.escLayer,
      behind: 'header, main',
      opener,
      keys: false,
      render(el) {
        el.innerHTML = eventSheetHtml(shared.events(), draft.event, draft.customLimit);
        el.addEventListener('click', (e) => {
          const b = e.target.closest('[data-ev]');
          if (b) { sheet.close(false); if (b.dataset.ev === draft.event) { focusChip('event'); return; } location.hash = practiceHash('room', b.dataset.ev); return; }
          if (e.target.closest('[data-ev-limit="reset"]')) { save(Object.assign({}, draft, { customLimit: null })); sheet.close(false); drawStage(false); focusChip('event'); }
        });
        el.querySelector('#pr-limit-form').addEventListener('submit', (e) => {
          e.preventDefault();
          const r = readLimit(el.querySelector('#pr-limit').value);
          if (r.error) { el.querySelector('#pr-limit-err').textContent = r.error; el.querySelector('#pr-limit').focus(); return; }
          save(Object.assign({}, draft, { customLimit: r.sec }));
          sheet.close(false); drawStage(false); focusChip('event');
        });
      },
      onClose() { sheet = null; },
    });
  }
  function openPieces(opener) {
    const mine = practice.pieces().filter((p) => p.event === draft.event);
    sheet = openSheet({
      title: 'Piece',
      className: 'pr-pc-sheet',
      escLayer: env.ui.escLayer,
      behind: 'header, main',
      opener,
      keys: false,
      render(el) {
        el.innerHTML = pieceSheetHtml(mine, draft.pieceId);
        el.addEventListener('click', (e) => {
          const b = e.target.closest('[data-pc]');
          if (b) { setPiece(b.dataset.pc ? practice.piece(b.dataset.pc) : null); sheet.close(false); drawStage(false); focusChip('piece'); return; }
          if (e.target.closest('[data-pc-new]')) {
            sheet.close(false);
            openNewPieceSheet(shared, draft.event, () => $('[data-pr="piece"]'), (piece) => {
              if (piece.event === draft.event) setPiece(piece);
              else { shared.pending.pieceId = piece.id; location.hash = practiceHash('room', piece.event); return; }
              drawStage(false); focusChip('piece');
            });
          }
        });
      },
      onClose() { sheet = null; },
    });
  }
  const focusChip = (k) => { const b = $(`[data-pr="${k}"]`); if (b) b.focus(); };
  function setPiece(piece) { save(Object.assign({}, draft, { pieceId: piece ? piece.id : null, versionId: piece ? piece.currentVersionId || null : null })); }

  function onClick(e) {
    const b = e.target.closest('[data-pr]');
    if (!b) return;
    const act = b.dataset.pr;
    if (act === 'start') start();
    else if (act === 'stop') stop();
    else if (act === 'mark') mark();
    else if (act === 'save') saveRun();
    else if (act === 'event') openEvents(b);
    else if (act === 'piece') openPieces(b);
  }
  function onInput(e) { if (e.target.id === 'pr-note' && draft) save(Object.assign({}, draft, { note: e.target.value.slice(0, NOTE_MAX) })); }
  function onKey(e) { if (e.key === 'Enter' && e.target.id === 'pr-note') { e.preventDefault(); saveRun(); } }

  // ---- show and hide ----
  // The piece a new draft starts with: the one asked for, else the piece of the last run of this event (if it still
  // exists), else none.
  function startPiece(event) {
    const asked = shared.pending.pieceId ? practice.piece(shared.pending.pieceId) : null;
    if (asked && asked.event === event) return asked;
    const last = newestFirst(practice.allRuns()).find((r) => r.event === event && r.pieceId && practice.piece(r.pieceId));
    return last ? practice.piece(last.pieceId) : null;
  }
  async function show(event) {
    const no = ++showNo;
    // A "Save this run?" ask left open by a Back to a room: close it (its address has gone, so its answer is dropped).
    if (leaving) closeLeaveAsk();
    let d = drafts.draft();
    if (d && d.event !== event && draftBusy(d)) {
      const ev = shared.eventOf(d.event);
      env.el.innerHTML = `<div class="screen-head pr-head"><a class="b quiet back" href="#/practice">${icon('chevron-left')}Practice</a><h1 id="screen-title" tabindex="-1">Practice</h1></div>`;
      asking = true;
      const choice = await env.ui.ask({ title: 'Save or discard the run for ' + (ev ? ev.short : d.event.toUpperCase()) + '?', body: 'Only one run waits at a time. Save it, or discard it to start a new one.',
        buttons: [{ label: 'Cancel', value: null }, { label: 'Discard', value: 'discard', kind: 'danger' }, { label: 'Save run', value: 'save', kind: 'primary' }], cancelValue: null });
      asking = false;
      if (no !== showNo) return;
      if (!choice) { location.hash = practiceHash('room', d.event); return; }
      if (choice === 'save' && !saveAsRun(d)) { env.ui.toast('The run was not saved. The device storage is full or blocked.', { kind: 'error', key: 'pr-save' }); location.hash = practiceHash('room', d.event); return; }
      drafts.clearDraft();
      env.ui.toast(choice === 'save' ? 'Run saved.' : 'Run discarded.', { key: 'pr-save' });
      d = null;
    }
    if (!d || d.event !== event) d = newDraft(event, startPiece(event));
    else if (shared.pending.pieceId) { const p = practice.piece(shared.pending.pieceId); if (p && p.event === event) d = Object.assign({}, d, { pieceId: p.id, versionId: p.currentVersionId || null }); }
    shared.pending.pieceId = null;
    draft = d;
    // A reload: bring the running clock back (timer.js restoreTiming).
    const res = restoreTiming(draft.timing, now(), limit(), grace);
    draft = Object.assign({}, draft, { timing: res.timing });
    if (res.note) env.ui.toast(res.note, { kind: 'error', key: 'pr-restore' });
    save(draft);
    active = true; prevLeft = null; cue = null;
    draw();
    env.el.addEventListener('click', onClick);
    env.el.addEventListener('input', onInput);
    env.el.addEventListener('keydown', onKey);
    driver.follow();
    if (draft.timing.run) awake.request();
    // The focus goes to the one primary (Start, Stop or Save run), so Space presses it at once; a screen reader reads
    // its name, and the title is the next stop up.
    const go = $('[data-key="pr-go"]');
    if (go) go.focus({ preventScroll: true }); else $('#screen-title').focus();
    if (shared.pending.speaker) { shared.pending.speaker = false; openSpeaker(); }
  }
  function hide() {
    // A "Save or discard" ask still open belongs to a room that is going: close it (its answer is then dropped).
    if (asking && !leaveAskOpen() && env.ui.askIsOpen && env.ui.askIsOpen()) { const x = document.getElementById('ask-x'); if (x) x.click(); }
    const wasActive = active;
    showNo++;
    active = false;
    env.el.removeEventListener('click', onClick);
    env.el.removeEventListener('input', onInput);
    env.el.removeEventListener('keydown', onKey);
    if (adj) adj.close(false);
    if (sheet) sheet.close(false);
    if (speaker) speaker.close();
    if (menu) { menu.destroy(); menu = null; }
    driver.follow();
    awake.release();
    sticky.stop();
    if (wasActive) queueLeaveAsk();
  }

  // ---- "Save this run?" on leave ----
  // app.js route() hides the room before it draws the next screen, and the new address is already set. The ask is for
  // a stopped run with time only: a running clock runs on, the next room asks for itself (show), and the same room
  // (the app stopped the screen without a move) asks nothing.
  // leaveAskOpen and closeLeaveAsk read core/ui.js ask markup (#ask-title, #ask-x), as hide() already does for #ask-x.
  const LEAVE_TITLE = 'Save this run?';
  const leaveAskOpen = () => Boolean(leaving && env.ui.askIsOpen && env.ui.askIsOpen() && (document.getElementById('ask-title') || {}).textContent === LEAVE_TITLE);
  const stoppedWithTime = (d) => Boolean(d && draftBusy(d) && !d.timing.run);
  function closeLeaveAsk() { if (leaveAskOpen()) { const x = document.getElementById('ask-x'); if (x) x.click(); } }
  const routeOf = (hash) => parsePracticeRoute(hash, shared.events().map((e) => e.id));
  function nextIsRoom() { const r = routeOf(location.hash); return Boolean(r && r.view === 'room'); }
  // An address in one form: practice-screen.js cleans "#/practice/" or "#/practice?x" to "#/practice" with
  // replaceState (no hashchange), so the leave token is compared in this form.
  const placeOf = (hash) => { const r = routeOf(hash); return r ? practiceHash(r.view, r.arg) : String(hash || ''); };
  const stillAt = (place) => placeOf(location.hash) === place;
  function queueLeaveAsk() {
    if (leaving) return;
    const d = drafts.draft();
    if (!stoppedWithTime(d) || nextIsRoom()) return;
    const leftTo = placeOf(location.hash);
    leaving = true;
    setTimeout(() => { leaveAsk(leftTo).finally(() => { leaving = false; }); }, 0);
  }
  // The app drew the waiting view (another tab holds the data) or the recovery view: no ask over them.
  const appBlocked = () => { const ds = document.documentElement.dataset; return ds.writer !== 'held' || ds.recovery === 'blocked'; };
  async function leaveAsk(leftTo) {
    const d = drafts.draft();
    // Another ask is open (it would queue this one behind it, to open later over another screen): none.
    if (!stillAt(leftTo) || appBlocked() || active || !stoppedWithTime(d) || (env.ui.askIsOpen && env.ui.askIsOpen())) return;
    // Closes the ask when the address moves on while it is open (Back): the answer is then dropped.
    const onMove = () => { if (!stillAt(leftTo)) closeLeaveAsk(); };
    window.addEventListener('hashchange', onMove);
    let choice;
    try {
      choice = await env.ui.ask({ title: LEAVE_TITLE, body: 'Stays on this device.',
        buttons: [{ label: 'Cancel', value: null }, { label: 'Discard', value: 'discard', kind: 'danger' }, { label: 'Save run', value: 'save', kind: 'primary' }], cancelValue: null });
    } finally { window.removeEventListener('hashchange', onMove); }
    // The address moved on while the ask was open: the draft stays, and the address is not touched.
    if (!stillAt(leftTo)) return;
    const piece = d.pieceId ? practice.piece(d.pieceId) : null;
    const empty = () => Object.assign(newDraft(d.event, piece), { customLimit: d.customLimit });
    if (!choice) { location.hash = practiceHash('room', d.event); return; }
    if (choice === 'save') {
      if (!saveAsRun(d)) { env.ui.toast('The run was not saved. The device storage is full or blocked.', { kind: 'error', key: 'pr-save' }); return; }
      save(empty());
      env.ui.toast('Run saved.', { key: 'pr-save' });
      refreshKeepFocus();
      return;
    }
    save(empty());
    env.ui.toast('Run discarded.', { key: 'pr-save', action: { label: 'Undo', name: 'Undo: discard run', run: () => {
      const now2 = drafts.draft();
      // The same guard as the Undo of Reset time: only while the draft holds no new time, and only on its own event.
      if (!now2 || draftBusy(now2) || (active && draft && draft.event !== d.event)) { env.ui.toast('The run was not put back: practice has moved on.', { key: 'pr-save' }); return; }
      save(d);
      if (active) { cue = null; prevLeft = null; drawStage(false); } else refreshKeepFocus();
    } } });
    refreshKeepFocus();
  }
  // Redraw the open view (it shows the new run), and give the focus to its title when the redraw took it away.
  function refreshKeepFocus() {
    shared.refresh();
    const f = document.activeElement;
    if (!f || f === document.body || !document.contains(f)) { const t = document.getElementById('screen-title'); if (t) t.focus(); }
  }

  return {
    show,
    hide,
    // A key from app.js in the practice scope. Returns true when it ran.
    run(action) {
      if (!active || !draft) return false;
      if (action === 'startStop') { mainAction(); return true; }
      if (action === 'markSection') { if (!draft.timing.run) return false; mark(); return true; }
      return false;
    },
    // Delete my practice data: the clock stops and the draft goes. Returns nothing.
    forget() { if (active && draft && draft.timing.run) driver.stop(); draft = null; driver.follow(); awake.release(); cue = null; },
  };
}
