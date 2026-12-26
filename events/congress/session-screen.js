// Speech Events step S6 (docs/events/CONGRESS.md §4.2 to §4.4): the session stages Log, Rank and Review in the page.
// views.js builds the HTML; the rules are in speech.js, po.js, rank.js and review.js. This file wires the buttons,
// runs the tick (timer and session clock), and saves after each change: every action writes the whole Congress value
// at once (env.store, key tabulaEvents.congress.v1). The comment box saves after a short pause and on leaving it.
// On the Log, one speech at a time opens in the speech sheet (speech-sheet.js): a pick, a grid cell or "Open" opens it,
// never the mount. Its panel lives outside el, so the same handlers are bound on it too.
import { congressIO, findSession, findChamber, withSession, withChamber, chamberSessions } from './store.js';
import { startSpeech, updateSpeech, removeSpeech, startQuestions, endSpeech, adjustLive, timerView, clockText, refusesAction } from './speech.js';
import { startTerm, endTerm, reopenTerm, setHourScore } from './po.js';
import { toggleRank } from './rank.js';
import { reviewBlocks, rankProblems } from './review.js';
import { markDebated, firstOpenItem, reopenItem, setSubmitted, closeSession } from './chamber.js';
import { barHtml, logHtml, rankHtml, reviewHtml, sessionClock, enterPick, pickerMatches, poFocusKey, poCardHtml, timerSub, stageOf } from './views.js';
import { createSpeechSheet } from './speech-sheet.js';
import { congressKeymap, buttonFor, CONGRESS_SCOPE } from './keys.js';
import { createWakeLock } from '../js/wake-lock.js';
import { copyMark } from '../js/comments.js';
import { createBackToText, createBackFromMenu } from '../js/back-to-text.js';
import { keyOf } from '../js/keys.js';
import { singleKeysOn } from '../js/settings.js';
import { focusKind } from '../../core/keys.js';
import { copyText } from '../js/review-screen.js';
import { newId } from '../js/room.js';

const COMMENT_PAUSE_MS = 400;

// Draw one stage of a session in el. Returns unmount().
export function mountSession(el, env, sessionId, stage) {
  const io = congressIO(env.store);
  const view = { selectedId: null, picking: false, query: '', choosingPO: false };
  let commentTimer = null;
  let pendingComment = null;
  let speechSheet = null;  // the speech sheet's controller (Log only), made once the handlers exist
  let openedFrom = null;   // the data-key of the control that opened the sheet, for the focus when it closes
  let closeKey = null;     // where the focus goes when the sheet closes, when the opener is gone (a removed speech)
  let gone = false;

  const state = () => io.read();
  const parts = () => { const st = state(); const s = findSession(st, sessionId); return { st, s, c: s ? findChamber(st, s.chamberId) : null }; };
  // Every save stamps updatedAt, so a session started one day and handed in the next counts for the day of the hand-in
  // everywhere My day and the backup reminder look (store.js sessionTimes reads it too).
  function save(session, chamber) {
    let st = withSession(state(), Object.assign({}, session, { updatedAt: env.now() }));
    if (chamber) st = withChamber(st, chamber);
    io.write(st);
  }
  function flushComment() {
    clearTimeout(commentTimer); commentTimer = null;
    if (!pendingComment) return;
    const { id, text } = pendingComment; pendingComment = null;
    const { s } = parts();
    if (s) save(updateSpeech(s, id, { comment: text }));
  }

  // focusKey: the data-key of the control to focus after the draw. If that control is gone, the focus goes to the page
  // title, never to nowhere (a keyboard judge would have to Tab from the top). keep: the focus was outside this screen
  // (a timer-tick draw), so leave it alone.
  // While the speech sheet is open the focus stays in it: a draw only repaints the page behind.
  function draw(focusKey, keep) {
    if (gone) return; // an Undo in the toast after the judge left the Log must not draw over the next screen
    const { s, c } = parts();
    if (!s || !c) { unwatch(); el.innerHTML = '<p class="muted">This session is not on this device.</p><a class="b" href="#/chamber">Chambers</a>'; return; }
    if (speechSheet && speechSheet.isOpen()) { focusKey = null; keep = true; }
    const now = env.now();
    const body = stage === 'log' ? logHtml(c, s, view, now) : stage === 'rank' ? rankHtml(c, s, now) : reviewHtml(c, s, now);
    el.innerHTML = `<div class="cg-screen">${barHtml(c, s, stage, now)}<h1 class="sr-only" id="screen-title" tabindex="-1">${stage === 'log' ? 'Speech log' : stage === 'rank' ? 'Rank' : 'Review and copy'}</h1>${body}</div>`;
    const target = focusKey ? el.querySelector(`[data-key="${CSS.escape(focusKey)}"]`) : null;
    if (target) target.focus(); else if (!keep) el.querySelector('#screen-title').focus({ preventScroll: true });
    if (focusKey === 'search') { const box = el.querySelector('#cg-search'); if (box) { box.focus(); box.setSelectionRange(box.value.length, box.value.length); } }
    watchOpen();
  }

  // After an Undo: the toast outlives this screen, so another screen that shows this session is drawn again.
  const drawUndone = (focusKey) => { if (gone) { if (env.redrawRound) env.redrawRound(sessionId); } else draw(focusKey); };

  // The sticky timer bar (phones) shows while the "Open" button of the live speech is scrolled out of view above, as
  // the room's timer bar does (timer-view.js). One observer at a time; a draw makes a new button, so it watches the
  // new one, and keeps the bar on when it was on. No live speech: no bar, no observer.
  let seen = null;
  let barOn = false;
  function unwatch() { if (seen) { seen.disconnect(); seen = null; } }
  function watchOpen() {
    unwatch();
    const btn = el.querySelector('[data-key="open"]');
    const mini = btn ? el.querySelector('#timer-mini') : null;
    if (!mini) { barOn = false; return; }
    if (typeof IntersectionObserver !== 'function') return;
    mini.classList.toggle('is-on', barOn);
    seen = new IntersectionObserver((list) => { const it = list[list.length - 1]; barOn = !it.isIntersecting && it.boundingClientRect.top < 0; mini.classList.toggle('is-on', barOn); });
    seen.observe(btn);
  }

  // The data-key of the focused control on the page, if any.
  const here = () => { const a = document.activeElement; return a && a !== document.body && (el.contains(a) || (speechSheet && speechSheet.contains(a))) && a.dataset ? a.dataset.key || null : null; };
  const find = (sel) => (speechSheet && speechSheet.find(sel)) || el.querySelector(sel);

  // Open the speech sheet on one speech (or show that speech in the open sheet). focusKey: the control to focus in it.
  function openSpeech(id, focusKey) {
    if (!speechSheet || gone) return;
    if (!speechSheet.isOpen()) openedFrom = here();
    view.selectedId = id; view.picking = false;
    draw(null, true);
    speechSheet.show(id, focusKey);
  }
  // After a save: repaint the page and, when it is open, the sheet, with the focus back on the same control.
  function after(focusKey) {
    if (speechSheet && speechSheet.isOpen()) { draw(); speechSheet.refresh(focusKey); } else draw(focusKey, true);
  }
  // The sheet has closed: save the comment, and put the focus back on the cell or button that opened it.
  function sheetClosed() {
    flushComment();
    const { s } = parts();
    const back = closeKey || (openedFrom && openedFrom.startsWith('cell-') && view.selectedId ? 'cell-' + view.selectedId : s && s.live ? 'open' : 'next');
    view.selectedId = null; closeKey = null; openedFrom = null;
    if (!gone) draw(back);
  }
  // The Adjust step's options (events/js/adjust-time.js mountAdjustBody). Times there are in seconds; +10 = 10 s more
  // time used (speech.js adjustLive). Each fix saves and repaints the page behind; the Adjust digits paint in place.
  const liveUsedMs = (now) => { const { s, c } = parts(); const t = s && c ? timerView(s, now, c.profile.questionBlockMs) : null; return t ? t.elapsedMs : 0; };
  function fixLive(deltaMs) { const { s } = parts(); if (s && s.live) { save(adjustLive(s, deltaMs, env.now())); draw(); } }
  const adjustOpts = () => {
    const { s, c } = parts();
    const t = s && c ? timerView(s, env.now(), c.profile.questionBlockMs) : null;
    return {
      title: 'Adjust time', setLabel: 'Type the time used', limit: t ? Math.round(t.limitMs / 1000) : 0, nudge: false,
      used: (target, now) => liveUsedMs(now == null ? env.now() : now) / 1000,
      onAdjust: (sec) => fixLive(sec * 1000),
      onSet: (sec) => fixLive(sec * 1000 - liveUsedMs(env.now())),
      onReset: () => {
        const before = parts().s;
        const at = before && before.live ? before.live.at : null, used = liveUsedMs(env.now());
        fixLive(-used);
        if (at == null || used < 1000) return; // a second tap on Reset: nothing to bring back, and the Undo that waits stays
        env.ui.toast('Time reset.', { key: 'cg-undo', action: { label: 'Undo', name: 'Undo: reset time', run: () => {
          const cur = parts().s;
          if (cur && cur.live && cur.live.speechId === before.live.speechId) { save(Object.assign({}, cur, { live: Object.assign({}, cur.live, { at }) })); drawUndone(); if (speechSheet && !gone) speechSheet.paint(env.now()); }
        } } });
      },
      onError: (msg) => env.ui.toast(msg, { kind: 'error', key: 'cg-adjust' }),
    };
  };
  const openerEl = () => { const { s } = parts(); return el.querySelector(`[data-key="${CSS.escape(view.selectedId ? 'cell-' + view.selectedId : '')}"]`) || el.querySelector(s && s.live ? '[data-key="open"]' : '[data-key="next"]'); };

  // The tick: only the timer digits and the session clock change, so a draw never steals the comment box's focus.
  // A full hour of a PO term redraws once, so its score prompt shows. While the judge types in the comment box, only
  // the PO card is redrawn: the prompt shows now, and the typing and the focus stay in the box.
  let lastHourKey = '';
  const tick = setInterval(() => {
    const { s, c } = parts();
    if (!s || !c) return;
    const now = env.now();
    const clock = el.querySelector('#cg-session-clock');
    if (clock) clock.textContent = sessionClock(s, now);
    // The live speech's time: in the sheet's timer, the sticky bar and the "Open" button.
    const t = timerView(s, now, c.profile.questionBlockMs);
    if (t) {
      const stageCls = (node) => { const on = stageOf(t); for (const k of ['stage-over', 'stage-last', 'stage-speaking']) node.classList.toggle(k, k === on); };
      const digits = find('#cg-digits');
      const card = find('#cg-timer');
      if (digits && card) {
        digits.textContent = clockText(t.leftMs);
        stageCls(card);
        const sub = find('#cg-timer-sub');
        if (t.phase === 'questions' && sub) sub.textContent = timerSub(t);
      }
      const mini = el.querySelector('#timer-mini');
      const md = el.querySelector('#tm-digits');
      if (mini && md) { md.textContent = clockText(t.leftMs); stageCls(mini); }
      const open = el.querySelector('#cg-open-time');
      if (open) open.textContent = clockText(t.leftMs);
      if (speechSheet) speechSheet.paint(now);
    }
    const hourKey = s.poTerms.map((x) => Math.floor(((x.endedAt != null ? x.endedAt : now) - x.startedAt) / 3600000)).join(',');
    if (hourKey !== lastHourKey) {
      const first = !lastHourKey;
      lastHourKey = hourKey;
      // Focus inside the screen goes back to the same control (or the page title if it has none); focus outside is left alone.
      const a = document.activeElement;
      const inside = Boolean(a && el.contains(a));
      // With the speech sheet open (the comment box is in it) only the PO card behind it is redrawn.
      if (!first && stage === 'log' && a && (a.id === 'cg-comment' || (speechSheet && speechSheet.contains(a)))) redrawPO(s, c, now);
      else if (!first && stage === 'log' && a && a.id !== 'cg-comment') draw(inside ? (a.id === 'cg-search' ? 'search' : a.dataset.key || null) : null, !inside);
    }
  }, 250);

  // Redraw the PO card alone (the comment box is outside it, so it is never touched).
  function redrawPO(s, c, now) {
    const card = el.querySelector('.cg-po');
    if (card) card.outerHTML = poCardHtml(c, s, now, view.choosingPO);
  }

  async function copyBlock(id) {
    const { s, c } = parts();
    const now = env.now();
    if (id === 'ranks' && rankProblems(c, s, now).length) { draw(); return; }
    const b = reviewBlocks(c, s).find((x) => x.id === id);
    if (!b || !b.text) return;
    if (!(await copyText(b.text))) { env.ui.toast('This browser blocked copying. Select the text and press Ctrl+C (⌘C on Mac).', { kind: 'error', key: 'copy' }); return; }
    const fresh = parts().s;
    // Copying the ranks hands the ballot in: the session keeps the statuses it has now (chamber.js closeSession).
    if (id === 'ranks') save(Object.assign({}, closeSession(fresh, parts().c), { copiedAt: env.now(), copiedMark: copyMark(b.text) }));
    else if (b.kind === 'speech') save(Object.assign({}, fresh, { speeches: fresh.speeches.map((x) => (x.id === id ? Object.assign({}, x, { copiedAt: env.now(), copiedMark: copyMark(b.text) }) : x)) }));
    draw('copy-' + id);
    env.ui.announce(id === 'ranks' ? 'Ranks copied. Paste them into the online ballot.' : 'Copied.');
  }

  function act(b) {
    flushComment();
    const { s, c } = parts();
    if (!s || !c) return;
    const now = env.now();
    const a = b.dataset.cact;
    if (refusesAction(c.profile, a)) return undefined; // ranks only: no points
    const mk = (p) => newId(p);
    switch (a) {
      case 'next': view.picking = true; view.query = ''; return draw('search');
      case 'cancel-pick': view.picking = false; return draw('next');
      case 'pick': {
        const next = startSpeech(s, b.dataset.id, { now, makeId: mk });
        save(next);
        env.ui.announce('Speech started. The timer runs.');
        return openSpeech(next.live.speechId, 'go');
      }
      case 'open': return s.live ? openSpeech(s.live.speechId, 'go') : undefined;
      // Q, the main button or the sticky bar: the focus stays on the same spot ("go" in the sheet, "bar-go" on the bar).
      case 'questions': save(startQuestions(s, now)); return after(b.dataset.key || here());
      // After the end, the sheet shows the ended speech with the focus in its comment box: the comment is the next task.
      // (A tap on a cell does not focus the box, so a phone keyboard does not cover the points while browsing.)
      case 'end': {
        const id = s.live ? s.live.speechId : null;
        save(endSpeech(s, now));
        if (!id) return draw('next');
        if (speechSheet && speechSheet.isOpen()) draw();
        return openSpeech(id, 'comment');
      }
      // A cell sets the points; the set cell tapped again clears them.
      case 'points': {
        const sp = s.speeches.find((x) => x.id === view.selectedId);
        const v = b.dataset.value === '' ? null : Number(b.dataset.value);
        save(updateSpeech(s, view.selectedId, { points: sp && sp.points === v ? null : v }));
        return after(b.dataset.key);
      }
      case 'penalty': {
        const sp = s.speeches.find((x) => x.id === view.selectedId);
        save(updateSpeech(s, view.selectedId, { penalty: sp && sp.penalty === b.dataset.value ? null : b.dataset.value }));
        return after(b.dataset.key);
      }
      case 'select': return openSpeech(b.dataset.id, null);
      // Adjust: the sheet's body swaps to the shared Adjust controls for the live speech; Back swaps it back.
      case 'adjust': return speechSheet && s.live ? speechSheet.adjust(true) : undefined;
      case 'adjust-back': return speechSheet ? speechSheet.adjust(false) : undefined;
      case 'close':
        if (speechSheet && speechSheet.isOpen()) return speechSheet.close();
        view.selectedId = null; return draw('next');
      case 'remove': {
        const id = view.selectedId;
        const at = s.speeches.findIndex((x) => x.id === id);
        const was = s.speeches[at];
        const wasLive = s.live && s.live.speechId === id ? s.live : null;
        const next = removeSpeech(s, id);
        save(next);
        closeKey = next.live ? 'open' : 'next';
        if (speechSheet && speechSheet.isOpen()) speechSheet.close(); else { view.selectedId = null; draw(closeKey); closeKey = null; }
        // Undo puts the speech back in its place and opens it again in the sheet.
        env.ui.toast('Speech removed.', { key: 'cg-undo', action: { label: 'Undo', name: 'Undo: remove speech', run: () => {
          const cur = parts().s;
          // A live speech comes back live, its timer still counting from when it started, unless another is live now.
          if (cur && was && !cur.speeches.some((x) => x.id === id)) { const speeches = cur.speeches.slice(); speeches.splice(Math.min(at, speeches.length), 0, was); save(Object.assign({}, cur, { speeches }, wasLive && !cur.live ? { live: wasLive } : {})); }
          if (gone) drawUndone(); else openSpeech(id, null);
        } } });
        return undefined;
      }
      case 'next-item': {
        // One tap moves the whole chamber on, so it gets an Undo: the item and the docket go back as they were.
        const before = s.itemId;
        const chamber = markDebated(c, s.itemId, s.number);
        const item = firstOpenItem(chamber);
        save(Object.assign({}, s, { itemId: item ? item.id : null }), chamber);
        draw('next-item');
        env.ui.toast(item ? 'Next item: ' + item.title : 'No items left on the docket.', { key: 'cg-undo', action: before ? { label: 'Undo', name: 'Undo: next item', run: () => {
          const cur = parts();
          if (cur.s && cur.c) { const back = reopenItem(cur.c, cur.s, before); save(back.session, back.chamber); }
          drawUndone('next-item');
        } } : undefined });
        return undefined;
      }
      case 'po-choose': view.choosingPO = !view.choosingPO; return draw('po-choose');
      case 'po-start': save(startTerm(s, b.dataset.id, now)); view.choosingPO = false; return draw('po-end');
      case 'po-end': {
        // Ending a term by mistake would restart the PO's hour count, so it gets an Undo: the term opens again.
        const count = s.poTerms.length;
        save(endTerm(s, now));
        draw('po-choose');
        env.ui.toast('PO term ended.', { key: 'cg-undo', action: { label: 'Undo', name: 'Undo: end PO term', run: () => {
          const cur = parts().s;
          if (cur && cur.poTerms.length === count) save(reopenTerm(cur));
          else env.ui.announce('Cannot undo: a new PO term has started.');
          drawUndone('po-end');
        } } });
        return undefined;
      }
      case 'po-score': save(setHourScore(s, Number(b.dataset.term), Number(b.dataset.hour), Number(b.dataset.value), now)); return draw(poFocusKey(a, b.dataset.term, b.dataset.hour));
      case 'po-clear': save(setHourScore(s, Number(b.dataset.term), Number(b.dataset.hour), null, now)); return draw(poFocusKey(a, b.dataset.term, b.dataset.hour, c.profile.poScale || c.profile.scale));
      case 'rank': case 'unrank': save(toggleRank(c, s, b.dataset.id)); return draw(b.dataset.key);
      case 'copy': copyBlock(b.dataset.id); return undefined;
      case 'submitted': {
        const was = s.submittedAt || null;
        const latest = () => { const st = state(); const list = chamberSessions(st, c.id); return !list.some((x) => x.number > s.number); };
        // Submitted: the session keeps the statuses it has now, so a later absence never changes this ballot.
        save(setSubmitted(s, c, !was, now, latest()));
        draw('submitted');
        if (!was) env.ui.toast('Marked as submitted.', { key: 'cg-undo', action: { label: 'Undo', name: 'Undo: submitted', run: () => { const cur = parts(); if (cur.s && cur.c) save(setSubmitted(cur.s, cur.c, false, env.now(), latest())); drawUndone('submitted'); } } });
        return undefined;
      }
      default: return undefined;
    }
  }

  const inScreen = (n) => el.contains(n) || Boolean(speechSheet && speechSheet.contains(n));
  const text = createBackToText(); // a mouse click on Start questions or End speech leaves the cursor in the comment, and so does a press on the points
  // The same after a choice from the item, side and type menus and from the "…" menu: a letter typed there would end the speech.
  const fromMenu = createBackFromMenu({ trigger: '.cg-sheet [aria-haspopup="menu"]', box: () => document.getElementById('cg-comment') });
  const onClick = (ev) => {
    const b = ev.target.closest('[data-cact]');
    if (!b || !inScreen(b) || b.disabled) return;
    act(b);
    if (b.dataset.cact === 'questions' || b.dataset.cact === 'end') text.back(ev);
    if (b.dataset.cact === 'points') text.back(ev, { finger: true });
  };
  const onInput = (ev) => {
    const t = ev.target;
    if (t.id === 'cg-search') { view.query = t.value; return draw('search'); }
    if (t.dataset.cfield === 'comment') {
      pendingComment = { id: view.selectedId, text: t.value };
      clearTimeout(commentTimer);
      commentTimer = setTimeout(flushComment, COMMENT_PAUSE_MS);
      const { s, c } = parts();
      const reason = find('#cg-reason');
      const sp = s && s.speeches.find((x) => x.id === view.selectedId);
      if (reason && sp && c) reason.textContent = c.profile.reasonBelow != null && sp.points != null && sp.points < c.profile.reasonBelow && !t.value.trim() ? `Below ${c.profile.reasonBelow}: write a specific reason. You can still save.` : '';
    }
    return undefined;
  };
  const onChange = (ev) => {
    const t = ev.target;
    if (t.dataset && t.dataset.cfield && t.dataset.cfield !== 'comment') {
      const { s } = parts();
      save(updateSpeech(s, view.selectedId, { [t.dataset.cfield]: t.value }));
      after(t.dataset.key);
    }
  };
  const onKey = (ev) => {
    // Esc in the speaker search closes the picker, like Cancel, and the focus goes back to "Next speech".
    if (ev.target.id === 'cg-search' && ev.key === 'Escape') {
      ev.preventDefault();
      const cancel = el.querySelector('[data-cact="cancel-pick"]');
      if (cancel) act(cancel);
      return;
    }
    if (ev.target.id === 'cg-search' && ev.key === 'Enter') {
      ev.preventDefault();
      const { s, c } = parts();
      const q = ev.target.value.trim();
      if (!q || !s || !c) return;
      const who = enterPick(c, s, q);
      const btn = who ? el.querySelector(`[data-cact="pick"][data-id="${CSS.escape(who.id)}"]`) : null;
      if (btn) act(btn);
      else env.ui.announce(pickerMatches(c, s, q).length ? 'More than one code matches. Type the full code, or tap a name.' : 'No present legislator matches.');
    }
  };
  // Page keys on the Log (keys.js): N Next speech, Q Start questions, E End speech. Off while a text box, a dialog or
  // the palette has focus; on with the focus in the speech sheet (its panel is outside el, on purpose let through).
  // Q and E act on the live speech whether or not the sheet is open: Q in its speech phase, E in either phase. N presses
  // "Next speech" and only with the sheet closed. The page unmounts this screen when another tab takes over or the data
  // is blocked, so those cases need no check here.
  const keys = stage === 'log' ? congressKeymap() : null;
  const onPageKey = (ev) => {
    if (!keys || ev.defaultPrevented || (env.el && env.el.inert)) return; // the sample tour holds the page
    const a = document.activeElement;
    const inSheet = Boolean(speechSheet && speechSheet.contains(a));
    if (a && a !== document.body && !el.contains(a) && !inSheet) return; // the palette or a dialog has the focus
    const action = keys.keymap.keyAction(keyOf(ev), { scopes: ['global', CONGRESS_SCOPE], focus: focusKind(a), singleKeysOn: singleKeysOn(env.settings && env.settings()),
      modal: Boolean(env.ui.askIsOpen && env.ui.askIsOpen()) || Boolean(document.querySelector && document.querySelector('.overlay:not([hidden])')) });
    const cact = buttonFor(action);
    if (!cact) return;
    const { s } = parts();
    const live = s && s.live;
    let b = null;
    if (cact === 'questions') { if (live && live.phase === 'speech') b = { dataset: { cact } }; }
    else if (cact === 'end') { if (live) b = { dataset: { cact } }; }
    else if (!(speechSheet && speechSheet.isOpen())) { const btn = el.querySelector(`[data-cact="${cact}"]`); if (btn && !btn.disabled) b = btn; }
    if (!b) return;
    ev.preventDefault();
    act(b);
  };
  const onBlur = (ev) => { if (ev.target.id === 'cg-comment') flushComment(); };
  const onHide = () => flushComment();

  el.addEventListener('click', onClick);
  el.addEventListener('input', onInput);
  el.addEventListener('change', onChange);
  el.addEventListener('keydown', onKey);
  el.addEventListener('focusout', onBlur);
  window.addEventListener('pagehide', onHide);
  if (keys) document.addEventListener('keydown', onPageKey);
  if (stage === 'log') {
    fromMenu.start();
    speechSheet = createSpeechSheet({
      env, parts, now: () => env.now(),
      on: { pointerdown: text.down, click: onClick, input: onInput, change: onChange, focusout: onBlur },
      choose: (field, value) => { const { s } = parts(); if (s && view.selectedId) { save(updateSpeech(s, view.selectedId, { [field]: value })); after('chip-' + field); fromMenu.back(); } },
      menu: (it) => { act({ dataset: it.value === 'penalty' ? { cact: 'penalty', value: it.key, key: 'more' } : { cact: it.value } }); if (it.value !== 'remove') fromMenu.back(); },
      opener: openerEl,
      moved: (id) => { flushComment(); view.selectedId = id; draw(); },
      closed: sheetClosed,
      adjustOpts,
    });
  }
  draw();
  // A chamber can run three hours: keep the screen awake while this session is open (the shared helper the room timer
  // uses; it lets go when the tab is hidden and asks again when the tab is shown).
  const wake = createWakeLock();
  wake.request();
  return function unmount() {
    gone = true;
    fromMenu.stop();
    if (speechSheet) speechSheet.destroy();
    unwatch();
    wake.dispose();
    if (keys) { document.removeEventListener('keydown', onPageKey); keys.remove(); }
    flushComment();
    clearInterval(tick);
    el.removeEventListener('click', onClick);
    el.removeEventListener('input', onInput);
    el.removeEventListener('change', onChange);
    el.removeEventListener('keydown', onKey);
    el.removeEventListener('focusout', onBlur);
    window.removeEventListener('pagehide', onHide);
    el.innerHTML = '';
  };
}
