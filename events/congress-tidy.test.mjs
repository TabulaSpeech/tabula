// Why: if the Congress setup, speech sheet or PO card regrow, a scorer loses the task of this minute under rare controls.
// Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRoom } from './js/parse.js';
import { CONGRESS_PROFILES, congressProfile, SCALE_CHOICES } from './congress/profiles.js';
import { createChamber, newSession } from './congress/chamber.js';
import { startSpeech, startQuestions, endSpeech, adjustLive, timerView } from './congress/speech.js';
import { poCardHtml, logHtml } from './congress/views.js';
import { pointColumns, speechMenuItems, speechSheetHtml, speechTitle, chipItems, adjustStepHtml } from './congress/speech-sheet.js';
import { rulesSummary, setupHtml } from './congress/chamber-screen.js';
import { startTerm } from './congress/po.js';
import { congressIO, withChamber, withSession } from './congress/store.js';
import { mountSession } from './congress/session-screen.js';

const MIN = 60000;
let n = 0;
const makeId = (p) => p + 'ct' + (++n);
const chamberOf = (profileId, docket = ['A Bill to Fund Rail', 'A Resolution on Parks']) => {
  const c0 = createChamber({ entries: parseRoom('1001\n1002\n1003\n1004').entries, docket, house: 'house', profile: congressProfile(profileId), now: 0, makeId });
  return newSession(c0, [], { now: 0, makeId });
};
const rowsOf = (count, width) => Math.ceil(count / pointColumns(count, width, 4));

// ---------- setup: one closed "Rules details" fold ----------

test('the Rules details summary says the rules, the scale, the PO range and how many rules to check, for every profile', () => {
  const want = {
    'nsda-district': 'NSDA district · 1 to 8 · PO 4 to 8 · check 3 rules',
    'nsda-last-chance': 'NSDA Last Chance · 1 to 8 · PO 1 to 8',
    'nsda-nationals': 'NSDA Nationals · 3 to 9 · PO 3 to 9 · check 2 rules',
    uil: 'UIL (Texas) · 1 to 6 · PO 2 to 6 · check 2 rules',
    tfa: 'TFA (Texas) IQT · 0 to 6 · check 2 rules',
    'tfa-state': 'TFA (Texas) State · 1 to 6 · check 3 rules',
    ncfl: 'NCFL Grand Nationals · Ranks only · check 3 rules',
    chssa: 'CHSSA State (prelims) · Ranks only · check 2 rules',
    'chssa-elim': 'CHSSA State (semis and finals) · Ranks only · check 3 rules',
  };
  assert.deepEqual(CONGRESS_PROFILES.map((p) => p.id).sort(), Object.keys(want).sort(), 'every profile has a line here');
  for (const p of CONGRESS_PROFILES) assert.equal(rulesSummary(p), want[p.id], p.id);
  // The judge's own scale shows in place of the rules' scale.
  assert.equal(rulesSummary(congressProfile('nsda-district'), SCALE_CHOICES.find((s) => s.id === '1-6')), 'NSDA district · 1 to 6 · PO 4 to 8 · check 3 rules');
});

test('setup puts the rules, the scale and their notes in one closed fold; the rest stays outside', () => {
  const html = setupHtml({});
  const fold = /<details class="cg-rules fold wide" id="cg-rules">([\s\S]*?)<\/details>/.exec(html);
  assert.ok(fold, 'one fold, closed (no open attribute)');
  assert.match(fold[1], /<span class="fold-label">Rules details<\/span><span class="fold-value muted" id="cg-rules-value">NSDA district · 1 to 8 · PO 4 to 8 · check 3 rules<\/span>/);
  for (const id of ['cg-profile', 'cg-scale', 'cg-open', 'cg-profile-note']) assert.match(fold[1], new RegExp(`id="${id}"`), id + ' is in the fold');
  const outside = html.replace(fold[0], '');
  for (const id of ['cg-tournament', 'cg-room', 'cg-paste', 'cg-docket', 'cg-create']) assert.match(outside, new RegExp(`id="${id}"`), id + ' stays outside');
  assert.match(outside, /name="cg-house" value="house"/);
  assert.equal((html.match(/<details/g) || []).length, 1);
});

// ---------- the points cells ----------

test('pointColumns: one row when every cell fits at 44 px, else two rows', () => {
  assert.equal(rowsOf(8, 398), 1, '1 to 8 on a desktop dialog: one row');
  assert.equal(rowsOf(8, 358), 2, '1 to 8 on a 390 px phone: two rows');
  assert.equal(pointColumns(8, 358, 4), 4);
  assert.equal(rowsOf(7, 358), 1, '3 to 9 on a phone: one row');
  assert.equal(rowsOf(7, 358), 1, '0 to 6 on a phone: one row');
  assert.equal(rowsOf(6, 358), 1, '1 to 6 on a phone: one row');
  assert.equal(pointColumns(0, 358, 4), 0);
});

test('the sheet draws one solid cell per point of the scale, and no Clear button', () => {
  for (const [pid, scale, count] of [['nsda-district', null, 8], ['nsda-nationals', null, 7], ['tfa', null, 7], ['nsda-district', '1-6', 6]]) {
    const c0 = createChamber({ entries: parseRoom('1001\n1002').entries, docket: ['A Bill'], house: 'house', profile: congressProfile(pid), scale: scale ? SCALE_CHOICES.find((s) => s.id === scale) : null, now: 0, makeId });
    const { chamber, session } = newSession(c0, [], { now: 0, makeId });
    let s = startSpeech(session, chamber.legislators[0].id, { now: 0, makeId });
    s = Object.assign({}, s, { speeches: s.speeches.map((x) => Object.assign({}, x, { points: chamber.profile.scale.min + 1 })) });
    const html = speechSheetHtml(chamber, s, s.live.speechId, 1000);
    assert.equal((html.match(/class="cg-cell cg-pt[ "]/g) || []).length, count, pid + ' ' + (scale || ''));
    assert.equal((html.match(/class="cg-cell cg-pt on"/g) || []).length, 1, 'the set cell is solid');
    assert.match(html, new RegExp(`data-count="${count}"`));
    assert.doesNotMatch(html, /Clear/);
  }
});

// ---------- adjust the live speech ----------

test('adjustLive: more time used moves the start back, less time used never goes below 0, in both phases', () => {
  const { chamber, session } = chamberOf('nsda-district');
  const s = startSpeech(session, chamber.legislators[0].id, { now: 10 * MIN, makeId });
  const now = 10 * MIN + 30000; // 0:30 used
  const used = (x) => timerView(x, now).elapsedMs;
  assert.equal(used(adjustLive(s, 10000, now)), 40000, '+10 s: 10 s more used');
  assert.equal(used(adjustLive(s, -10000, now)), 20000, '−10 s: 10 s less used');
  assert.equal(used(adjustLive(s, -60000, now)), 0, 'never below 0');
  assert.equal(adjustLive(s, -60000, now).live.at, now, 'the start never passes now');
  const q = startQuestions(s, now);
  assert.equal(adjustLive(q, 15000, now + 5000).live.at, now - 15000, 'questions too');
  assert.equal(adjustLive(q, 15000, now + 5000).live.phase, 'questions');
  const ended = endSpeech(s, now);
  assert.equal(adjustLive(ended, 10000, now), ended, 'no live speech: no change');
  assert.equal(adjustLive(s, 0, now), s);
});

// ---------- the "⋯" menu ----------

test('the speech menu: End speech first while live in the speech phase, the penalties on points rules, Remove last', () => {
  const { chamber, session } = chamberOf('nsda-district');
  const s = startSpeech(session, chamber.legislators[0].id, { now: 0, makeId });
  const id = s.live.speechId;
  assert.deepEqual(speechMenuItems(chamber, s, id).map((x) => x.label), ['End speech', 'Wrong side', 'Not on the floor', 'Remove this speech…']);
  const q = startQuestions(s, 1000);
  assert.deepEqual(speechMenuItems(chamber, q, id).map((x) => x.label), ['Wrong side', 'Not on the floor', 'Remove this speech…'], 'in questions the main button ends the speech');
  const pen = Object.assign({}, q, { speeches: q.speeches.map((x) => Object.assign({}, x, { penalty: 'wrongSide' })) });
  assert.deepEqual(speechMenuItems(chamber, pen, id).map((x) => x.hint || ''), ['On', '', ''], 'a set penalty says On');
  const last = speechMenuItems(chamber, s, id).at(-1);
  assert.equal(last.group, 'remove', 'Remove sits in its own last group');

  const ro = chamberOf('ncfl');
  const rs = startSpeech(ro.session, ro.chamber.legislators[0].id, { now: 0, makeId });
  assert.deepEqual(speechMenuItems(ro.chamber, rs, rs.live.speechId).map((x) => x.label), ['End speech', 'Remove this speech…'], 'ranks only, live');
  const re = endSpeech(rs, 1000);
  assert.deepEqual(speechMenuItems(ro.chamber, re, rs.live.speechId).map((x) => x.label), ['Remove this speech…'], 'ranks only, ended');
  assert.doesNotMatch(speechSheetHtml(ro.chamber, re, rs.live.speechId, 2000), /data-cact="points"/, 'ranks only: no cells');
  assert.match(speechSheetHtml(ro.chamber, re, rs.live.speechId, 2000), /gives no points/);
});

test('the sheet: one main timer button, three prefilled chips, title with code, speech number and time', () => {
  const { chamber, session } = chamberOf('nsda-district');
  const s = startSpeech(session, chamber.legislators[1].id, { now: 0, makeId });
  const id = s.live.speechId;
  const live = speechSheetHtml(chamber, s, id, 1000);
  assert.equal((live.match(/class="b primary/g) || []).length, 1, 'one solid button');
  assert.match(live, /data-cact="questions" data-key="go" aria-keyshortcuts="Q">Start questions<\/button>/);
  assert.doesNotMatch(live, /End speech/, 'End speech is in the menu while the speech runs');
  assert.match(speechSheetHtml(chamber, startQuestions(s, 1000), id, 2000), /data-cact="end" data-key="go" aria-keyshortcuts="E">End speech<\/button>/, 'the same spot');
  assert.deepEqual([...live.matchAll(/data-cact="chip" data-field="(\w+)"/g)].map((m) => m[1]), ['itemId', 'side', 'type']);
  assert.match(live, /aria-label="Item: A Bill to Fund Rail"/);
  assert.match(live, /aria-label="Side: Aff"/);
  assert.match(live, /aria-label="Type: Authorship"/);
  assert.ok(live.indexOf('id="cg-timer"') < live.indexOf('data-cact="chip"') && live.indexOf('data-cact="chip"') < live.indexOf('data-cact="points"')
    && live.indexOf('data-cact="points"') < live.indexOf('id="cg-comment"') && live.indexOf('id="cg-comment"') < live.indexOf('id="cg-reason"')
    && live.indexOf('id="cg-reason"') < live.indexOf('cg-more') && live.indexOf('cg-more') < live.indexOf('data-cact="close"'), 'the order: timer, chips, points, comment, reason, ⋯, Done');
  assert.equal(speechTitle(chamber, s, id), '1002 · speech 1');
  assert.equal(speechTitle(chamber, endSpeech(s, 171000), id), '1002 · speech 1 · 2 min 51');
  assert.deepEqual(chipItems(chamber, s, id, 'side').map((x) => [x.label, x.hint]), [['Aff', 'Current'], ['Neg', ''], ['Neutral', '']]);
  // No docket: the item chip is a disabled "No docket items".
  const bare = chamberOf('nsda-district', []);
  const bs = startSpeech(bare.session, bare.chamber.legislators[0].id, { now: 0, makeId });
  assert.match(speechSheetHtml(bare.chamber, bs, bs.live.speechId, 1000), /<button class="chip cg-chip" type="button" data-key="chip-itemId" disabled>No docket items<\/button>/);
});

test('the Log: while live the Next speech spot opens the live speech, and the sticky bar is drawn; neither without a live speech', () => {
  const { chamber, session } = chamberOf('nsda-district');
  const view = { selectedId: null, picking: false, query: '', choosingPO: false };
  const idle = logHtml(chamber, session, view, 0);
  assert.match(idle, /data-cact="next"/);
  assert.doesNotMatch(idle, /id="timer-mini"|data-cact="open"/);
  const s = startSpeech(session, chamber.legislators[0].id, { now: 0, makeId });
  const live = logHtml(chamber, s, view, 19000);
  assert.match(live, /data-cact="open" data-key="open">Open 1001 · <span id="cg-open-time">2:41<\/span><\/button>/);
  assert.doesNotMatch(live, /data-cact="next"/);
  assert.match(live, /<div class="timer-mini cg-mini stage-speaking" id="timer-mini" role="group" aria-label="Timer">/);
  assert.match(live, /id="tm-digits" aria-hidden="true">2:41</);
  assert.ok(live.indexOf('cg-docket') < live.indexOf('data-cact="open"') && live.indexOf('data-cact="open"') < live.indexOf('cg-grid'), 'under debate, the Next speech spot, the grid');
  assert.doesNotMatch(live, /id="cg-comment"/, 'the speech itself is in the sheet, not on the Log');
});

// ---------- the PO card ----------

test('the PO card is one line until the first term: one button, the short note, no full note', () => {
  const { chamber, session } = chamberOf('tfa');
  const card = poCardHtml(chamber, session, 0, false);
  assert.match(card, /class="stage cg-po cg-po-line"/);
  assert.equal((card.match(/<button/g) || []).length, 1, 'one button');
  assert.match(card, />Start a PO term<\/button><span class="muted">Log it so speech counts stay right\.<\/span>/);
  assert.doesNotMatch(card, /Under TFA|No PO term is open|parliamentarian scores/, 'no full note');
  const dist = chamberOf('nsda-district');
  const dcard = poCardHtml(dist.chamber, dist.session, 0, false);
  assert.doesNotMatch(dcard, /Log it|PO points:|Check your/, 'rules with no PO note: the title and the button only');
  // Once a term exists the full notes show.
  const t = startTerm(session, chamber.legislators[0].id, 0);
  const full = poCardHtml(chamber, t, 1000, false);
  assert.match(full, /Under TFA \(Texas\) IQT the parliamentarian scores the PO\. Log the term so the speech counts stay right\./);
  assert.doesNotMatch(full, /cg-po-line/);
});

// ---------- keys on the Log ----------

// A fake page around mountSession, with a fake speech sheet.
function rig(chamber, session, now) {
  const data = {};
  const store = { get: (k, d) => (k in data ? data[k] : d), set: (k, v) => { data[k] = v; } };
  const io = congressIO(store);
  io.write(withSession(withChamber({ v: 1, chambers: [], sessions: [], prefs: {} }, chamber), session));
  const keyListeners = [];
  const body = { tagName: 'BODY' };
  const doc = { body, activeElement: body, visibilityState: 'visible', querySelector: () => null,
    addEventListener(t, f) { if (t === 'keydown') keyListeners.push(f); }, removeEventListener(t, f) { const i = keyListeners.indexOf(f); if (i >= 0 && t === 'keydown') keyListeners.splice(i, 1); } };
  const title = { tagName: 'H1', dataset: {}, focus() { doc.activeElement = title; } };
  const el = { html: '', set innerHTML(v) { this.html = v; }, get innerHTML() { return this.html; }, listeners: {},
    querySelector: (sel) => (sel === '#screen-title' ? title : null), contains: (x) => x === title || Boolean(x && x.inEl),
    addEventListener(t, f) { this.listeners[t] = f; }, removeEventListener(t) { delete this.listeners[t]; } };
  const sheets = [];
  const comment = { tagName: 'TEXTAREA', id: 'cg-comment', value: '', dataset: { key: 'comment', cfield: 'comment' }, focus() { doc.activeElement = comment; } };
  const openSheet = (o) => {
    let items = o.items.slice(), at = o.index, open = true;
    const sb = { html: '', set innerHTML(v) { this.html = v; }, querySelector: (sel) => (sel === '.cg-adjust-mount' && sb.html.includes('cg-adjust-mount') ? { slot: true } : null) };
    const panel = { listeners: {}, addEventListener(t, f) { this.listeners[t] = f; }, removeEventListener(t) { delete this.listeners[t]; }, contains: (x) => x === panel || x === comment || Boolean(x && x.inSheet),
      querySelector: (sel) => (sel === '[data-key="comment"]' && sb.html.includes('id="cg-comment"') ? comment : null) };
    const paint = () => o.render(sb, items[at], at);
    paint();
    const sh = { el: panel, body: sb, item: () => items[at], setItems(l, i) { items = l.slice(); at = i; paint(); }, refresh: paint, close() { if (open) { open = false; o.onClose({ index: at }); } },
      isOpen: () => open, go(i) { at = i; paint(); o.onChange(at, items[at]); } };
    sheets.push(sh);
    return sh;
  };
  const saved = { document: globalThis.document, window: globalThis.window, CSS: globalThis.CSS, setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval };
  globalThis.document = doc;
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
  globalThis.CSS = { escape: (x) => x };
  globalThis.setInterval = () => 1;
  globalThis.clearInterval = () => {};
  const toasts = [];
  const mounts = [];
  const mountAdjustBody = (slot, opts) => { mounts.push(opts); return { paint() {}, destroy() {} }; };
  const unmount = mountSession(el, { store, now: () => now, ui: { toast: (msg, o) => toasts.push(Object.assign({ msg }, o)), announce() {}, askIsOpen: () => false }, openSheet, mountAdjustBody }, session.id, 'log');
  const press = (key) => {
    const ev = { key, code: 'Key' + key.toUpperCase(), metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, repeat: false, isComposing: false, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    for (const f of keyListeners.slice()) f(ev);
    return ev;
  };
  const sheetTap = (dataset) => sheets.at(-1).el.listeners.click({ target: { closest: () => ({ dataset, disabled: false, inSheet: true }) } });
  let down = false;
  const leave = () => { if (!down) { down = true; unmount(); } };
  return { io, el, doc, sheets, comment, press, toasts, mounts, sheetTap, leave, restore: () => { leave(); Object.assign(globalThis, saved); } };
}

test('E in the speech phase ends the speech; the sheet shows the ended speech with the focus in its comment', () => {
  const { chamber, session } = chamberOf('nsda-district');
  const s = startSpeech(session, chamber.legislators[0].id, { now: 0, makeId });
  const r = rig(chamber, s, 90000);
  try {
    assert.equal(r.sheets.length, 0, 'the mount opens no sheet');
    assert.match(r.el.html, /data-cact="open"/);
    const e = r.press('e');
    assert.equal(e.defaultPrevented, true);
    const saved = r.io.read().sessions[0];
    assert.equal(saved.live, null, 'the speech ended');
    assert.equal(saved.speeches[0].speakMs, 90000, 'from the speech phase: the speech time is kept');
    assert.equal(r.sheets.length, 1);
    assert.equal(r.sheets[0].item(), s.live.speechId);
    assert.equal(r.doc.activeElement, r.comment, 'the focus is in the comment box');
    assert.equal(r.press('q').defaultPrevented, false, 'Q does nothing with no live speech');
    assert.equal(r.press('e').defaultPrevented, false, 'E does nothing with no live speech');
  } finally { r.restore(); }
});

test('Q acts only in the speech phase, with the focus in the open sheet; N waits until the sheet closes', () => {
  const { chamber, session } = chamberOf('nsda-district');
  const s = startSpeech(session, chamber.legislators[0].id, { now: 0, makeId });
  const r = rig(chamber, s, 60000);
  try {
    r.el.listeners.click({ target: { closest: () => ({ dataset: { cact: 'open' }, disabled: false, inEl: true }) } });
    assert.equal(r.sheets.length, 1, 'Open opens the sheet on the live speech');
    r.doc.activeElement = r.sheets[0].el; // the focus is on the sheet's panel, outside the screen element
    assert.equal(r.press('q').defaultPrevented, true);
    assert.equal(r.io.read().sessions[0].live.phase, 'questions');
    assert.equal(r.press('q').defaultPrevented, false, 'Q again: already in questions');
    assert.equal(r.press('n').defaultPrevented, false, 'N with the sheet open does nothing');
    r.sheets[0].close();
    r.doc.activeElement = r.doc.body;
    assert.match(r.el.html, /data-cact="open"/, 'closed while live: the Open button shows');
  } finally { r.restore(); }
});

test('Remove then Undo: the live speech comes back live with its timer, and the sheet opens on it again', () => {
  const { chamber, session } = chamberOf('nsda-district');
  const s = startSpeech(session, chamber.legislators[0].id, { now: 0, makeId });
  const r = rig(chamber, s, 40000);
  try {
    r.el.listeners.click({ target: { closest: () => ({ dataset: { cact: 'open' }, disabled: false, inEl: true }) } });
    r.sheetTap({ cact: 'remove' });
    assert.equal(r.io.read().sessions[0].speeches.length, 0, 'removed');
    assert.equal(r.io.read().sessions[0].live, null);
    assert.equal(r.sheets[0].isOpen(), false, 'the sheet closed');
    assert.match(r.el.html, /data-cact="next"/);
    const undo = r.toasts.at(-1);
    assert.equal(undo.action.label, 'Undo');
    undo.action.run();
    const back = r.io.read().sessions[0];
    assert.equal(back.speeches.length, 1);
    assert.deepEqual(back.live, s.live, 'the timer goes on from when the speech started');
    assert.equal(r.sheets.length, 2, 'Undo opens the sheet again');
    assert.equal(r.sheets[1].item(), s.live.speechId);
  } finally { r.restore(); }
});

test('an Undo after leaving the Log draws nothing and opens no sheet', () => {
  const { chamber, session } = chamberOf('nsda-district');
  const s = endSpeech(startSpeech(session, chamber.legislators[0].id, { now: 0, makeId }), 1000);
  const r = rig(chamber, s, 2000);
  try {
    r.el.listeners.click({ target: { closest: () => ({ dataset: { cact: 'select', id: s.speeches[0].id }, disabled: false, inEl: true }) } });
    r.sheetTap({ cact: 'remove' });
    r.leave();
    r.el.html = 'another screen';
    r.toasts.at(-1).action.run();
    assert.equal(r.el.html, 'another screen', 'the next screen is left alone');
    assert.equal(r.sheets.length, 1, 'no new sheet');
    assert.equal(r.io.read().sessions[0].speeches.length, 1, 'the speech is still put back');
  } finally { r.restore(); }
});

test('Previous / Next moves the chosen grid cell, and a comment saves to the speech it was typed on', () => {
  const { chamber, session } = chamberOf('nsda-district');
  let s = endSpeech(startSpeech(session, chamber.legislators[0].id, { now: 0, makeId }), 1000);
  s = endSpeech(startSpeech(s, chamber.legislators[1].id, { now: 2000, makeId }), 3000);
  const [a, b] = s.speeches.map((x) => x.id);
  const r = rig(chamber, s, 4000);
  try {
    r.el.listeners.click({ target: { closest: () => ({ dataset: { cact: 'select', id: b }, disabled: false, inEl: true }) } });
    assert.match(r.el.html, new RegExp(`class="cg-cell on[^"]*"[^>]*data-id="${b}"`));
    r.comment.value = 'On the second speech';
    r.sheets[0].el.listeners.input({ target: r.comment });
    r.sheets[0].go(0);
    assert.match(r.el.html, new RegExp(`class="cg-cell on[^"]*"[^>]*data-id="${a}"`), 'the chosen cell follows');
    const saved = r.io.read().sessions[0].speeches;
    assert.equal(saved.find((x) => x.id === b).comment, 'On the second speech');
    assert.equal(saved.find((x) => x.id === a).comment, '');
  } finally { r.restore(); }
});

test('Adjust: the quiet button shows only on the live speech; its step has Back and the same main button', () => {
  const { chamber, session } = chamberOf('nsda-district');
  const s = startSpeech(session, chamber.legislators[0].id, { now: 0, makeId });
  const id = s.live.speechId;
  assert.match(speechSheetHtml(chamber, s, id, 1000), /class="b quiet cg-adjust" type="button" data-cact="adjust" data-key="adjust">.*Adjust<\/button>/);
  assert.doesNotMatch(speechSheetHtml(chamber, endSpeech(s, 2000), id, 3000), /cg-adjust/, 'an ended speech has no Adjust');
  const step = adjustStepHtml(s, 1000, chamber.profile.questionBlockMs);
  assert.match(step, /class="cg-adjust-mount"/);
  assert.match(step, /data-cact="adjust-back" data-key="adjust-back">Back<\/button><button class="b primary timer-go" type="button" data-cact="questions" data-key="go">Start questions<\/button>/);
  assert.equal((step.match(/class="b primary/g) || []).length, 1);
  assert.equal(adjustStepHtml(endSpeech(s, 2000), 3000), '', 'no live speech: no step');
});

test('Adjust in the sheet: +10 s, a typed time and Reset (with Undo) change the time used of the live speech', () => {
  const { chamber, session } = chamberOf('nsda-district');
  const s = startSpeech(session, chamber.legislators[0].id, { now: 0, makeId });
  const r = rig(chamber, s, 30000); // 0:30 used
  const used = () => 30000 - r.io.read().sessions[0].live.at;
  try {
    r.el.listeners.click({ target: { closest: () => ({ dataset: { cact: 'open' }, disabled: false, inEl: true }) } });
    r.sheetTap({ cact: 'adjust' });
    assert.equal(r.mounts.length, 1, 'the Adjust controls mount in the same sheet');
    assert.equal(r.sheets.length, 1, 'no second sheet');
    assert.match(r.sheets[0].body.html, /cg-adjust-step/);
    const o = r.mounts[0];
    assert.equal(o.setLabel, 'Type the time used');
    assert.equal(o.used(), 30);
    o.onAdjust(10);
    assert.equal(used(), 40000, '+10 s: 10 s more used');
    o.onAdjust(-10);
    assert.equal(used(), 30000);
    o.onSet(95);
    assert.equal(used(), 95000, 'the typed time is the time used');
    o.onReset();
    assert.equal(used(), 0, 'reset: no time used');
    r.toasts.at(-1).action.run();
    assert.equal(used(), 95000, 'Undo puts the time back');
    r.sheetTap({ cact: 'adjust-back' });
    assert.match(r.sheets[0].body.html, /data-cact="adjust"/, 'Back shows the speech again');
  } finally { r.restore(); }
});
