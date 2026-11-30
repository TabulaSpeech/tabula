// Tests for the Congress screens on the shared helpers: the screen wake lock (events/js/wake-lock.js), the Log keys on
// the shared shortcut registry (core/keys.js), and which Congress chambers count as "today" for My day and the backup
// reminder (congress/store.js). No browser: small fakes stand in for the page.
// Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { parseRoom } from './js/parse.js';
import { congressProfile } from './congress/profiles.js';
import { createChamber, newSession } from './congress/chamber.js';
import { startSpeech, endSpeech, startQuestions } from './congress/speech.js';
import { timerHtml, logHtml } from './congress/views.js';
import { congressIO, withChamber, withSession, congressToday, sessionTimes } from './congress/store.js';
import { mountSession } from './congress/session-screen.js';
import { CONGRESS_SHORTCUTS, CONGRESS_SCOPE, congressKeymap } from './congress/keys.js';
import { SHORTCUTS, sheetKeymap } from './js/keys.js';
import { keySheetHtml } from './js/settings-screen.js';
import { shortcutListHtml } from './js/help-menu.js';
import { shortcutProblems } from '../core/keys.js';
import { congressDay, backupReminderDue, lastChangeAt } from './js/settings.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const tickOnce = () => new Promise((r) => setImmediate(r));
const MIN = 60000;

// A fake navigator.wakeLock: counts the locks asked for and still held.
function fakeWake() {
  const locks = [];
  const nav = { wakeLock: { request: async (kind) => {
    const l = { kind, released: false, on: {}, addEventListener(t, f) { this.on[t] = f; }, async release() { this.released = true; if (this.on.release) this.on.release(); } };
    locks.push(l);
    return l;
  } } };
  return { nav, locks, held: () => locks.filter((l) => !l.released).length };
}

// A chamber of four with one session, saved in a fake store.
function chamberWithSession() {
  let n = 0;
  const makeId = (p) => p + (++n);
  const chamber0 = createChamber({ entries: parseRoom('1001\n1002\n1003\n1004').entries, docket: ['A Bill to Fund Rail'], house: 'house', profile: congressProfile('nsda-district'), now: 0, makeId });
  const made = newSession(chamber0, [], { now: 0, makeId });
  return { c: made.chamber, s: made.session, makeId };
}

// A fake shared sheet (core/sheet.js openSheet) for the speech sheet: it renders its body and closes on request.
function fakeSheet() {
  const made = [];
  const open = (o) => {
    let items = o.items.slice(), at = o.index || 0, isOpen = true;
    const body = { html: '', set innerHTML(v) { this.html = v; }, get innerHTML() { return this.html; } };
    const panel = { listeners: {}, addEventListener(t, f) { this.listeners[t] = f; }, removeEventListener(t) { delete this.listeners[t]; }, contains: (x) => x === panel, querySelector: () => null };
    const paint = () => o.render(body, items[at], at);
    paint();
    const sheet = { el: panel, body, item: () => items[at], setItems(l, i) { items = l.slice(); at = i == null ? at : i; paint(); }, refresh: paint,
      close() { if (!isOpen) return; isOpen = false; o.onClose({ index: at, reason: 'api' }); }, isOpen: () => isOpen };
    made.push(sheet);
    return sheet;
  };
  return { open, made };
}

// A fake page around mountSession: the document (visibility, keydown, focus), the screen element, the speech sheet and
// the navigator.
function rig(chamber, session, stage = 'log', now = 2 * MIN) {
  const data = {};
  const store = { get: (k, d) => (k in data ? data[k] : d), set: (k, v) => { data[k] = v; } };
  const io = congressIO(store);
  io.write(withSession(withChamber({ v: 1, chambers: [], sessions: [], prefs: {} }, chamber), session));
  const docListeners = {};
  const body = { tagName: 'BODY' };
  const doc = { body, activeElement: body, visibilityState: 'visible',
    addEventListener(t, f) { (docListeners[t] = docListeners[t] || []).push(f); },
    removeEventListener(t, f) { docListeners[t] = (docListeners[t] || []).filter((x) => x !== f); },
    querySelector: () => null };
  const title = { tagName: 'H1', id: 'screen-title', dataset: {}, focus() { doc.activeElement = title; } };
  const el = {
    html: '',
    set innerHTML(v) { this.html = v; },
    get innerHTML() { return this.html; },
    querySelector(sel) {
      if (sel === '#screen-title') return title;
      const m = /^\[data-cact="([a-z-]+)"\]$/.exec(sel) || /^\[data-key="([a-z-]+)"\]$/.exec(sel);
      if (m && this.html.includes(`data-cact="${m[1]}"`)) return { tagName: 'BUTTON', disabled: false, dataset: { cact: m[1], key: m[1] }, focus() { doc.activeElement = this; } };
      return null;
    },
    listeners: {},
    contains: (x) => Boolean(x && x !== body),
    addEventListener(t, f) { this.listeners[t] = f; }, removeEventListener(t) { delete this.listeners[t]; },
  };
  const w = fakeWake();
  const saved = { document: globalThis.document, window: globalThis.window, CSS: globalThis.CSS, setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval };
  const navWas = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: w.nav, configurable: true, writable: true });
  globalThis.document = doc;
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
  globalThis.CSS = { escape: (x) => x };
  globalThis.setInterval = () => 1;
  globalThis.clearInterval = () => {};
  const sheets = fakeSheet();
  const env = { store, now: () => now, ui: { toast() {}, announce() {}, askIsOpen: () => false }, openSheet: sheets.open };
  const unmount = mountSession(el, env, session.id, stage);
  let down = false;
  const restore = () => {
    if (!down) { down = true; unmount(); }
    Object.assign(globalThis, saved);
    if (navWas) Object.defineProperty(globalThis, 'navigator', navWas); else delete globalThis.navigator;
  };
  const setVisible = (v) => { doc.visibilityState = v ? 'visible' : 'hidden'; for (const f of docListeners.visibilitychange || []) f(); };
  const press = (key, target) => {
    if (target) doc.activeElement = target;
    const ev = { key, code: 'Key' + key.toUpperCase(), metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, repeat: false, isComposing: false, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    for (const f of docListeners.keydown || []) f(ev);
    return ev;
  };
  const tap = (cact) => el.listeners.click({ target: { closest: () => ({ dataset: { cact }, disabled: false }) } });
  return { el, doc, io, w, sheets, docListeners, setVisible, press, tap, unmount: () => { down = true; unmount(); }, restore };
}

// ---------- wake lock ----------

// Why: a Congress chamber runs up to three hours; if the phone or Chromebook dims and locks between speeches, the judge
// loses the timer and their place, and may miss a speech or a PO hour on the ballot.
test('an open Congress session keeps the screen awake, lets go when hidden or left, and asks again when shown', async () => {
  const { c, s } = chamberWithSession();
  const r = rig(c, s);
  try {
    await tickOnce();
    assert.equal(r.w.held(), 1, 'the screen is kept awake while the session is open');
    assert.equal(r.w.locks[0].kind, 'screen');
    r.setVisible(false);
    await tickOnce();
    assert.equal(r.w.held(), 0, 'a hidden tab lets the lock go');
    r.setVisible(true);
    await tickOnce();
    assert.equal(r.w.held(), 1, 'the lock is asked for again when the tab is shown');
    assert.equal(r.w.locks.length, 2);
    r.unmount();
    await tickOnce();
    assert.equal(r.w.held(), 0, 'leaving the session lets the lock go');
    assert.equal((r.docListeners.visibilitychange || []).length, 0, 'and stops listening, so a later tab switch asks for nothing');
  } finally { r.restore(); }
});

// Why: a judge who leaves the session before the browser answers must not leave a lock behind that keeps the screen on
// and drains the battery for the rest of the tournament day.
test('leaving the session before the browser answers lets the late lock go', async () => {
  const { c, s } = chamberWithSession();
  const r = rig(c, s);
  try {
    r.unmount();
    await tickOnce(); await tickOnce();
    assert.equal(r.w.locks.length, 1, 'the browser did answer');
    assert.equal(r.w.held(), 0, 'and the late lock was let go');
  } finally { r.restore(); }
});

// Why: the Rank and Review stages are part of the same long session; a judge ranking at the end of a chamber must not
// have the screen lock on them either.
test('the Rank and Review stages keep the screen awake too', async () => {
  for (const stage of ['rank', 'review']) {
    const { c, s } = chamberWithSession();
    const r = rig(c, s, stage);
    try { await tickOnce(); assert.equal(r.w.held(), 1, stage); } finally { r.restore(); }
  }
});

// Why: two copies of the wake lock drift apart (one gets a fix, the other keeps the bug); the Congress screens must use
// the one helper the room timer uses.
test('the Congress screens use the shared wake lock helper and keep no copy of their own', () => {
  const src = read('./congress/session-screen.js');
  assert.match(src, /import \{ createWakeLock \} from '\.\.\/js\/wake-lock\.js';/);
  assert.equal(existsSync(new URL('./congress/wake.js', import.meta.url)), false, 'the old Congress copy is gone');
  for (const f of ['chamber-screen.js', 'session-screen.js', 'workspace.js', 'views.js']) assert.doesNotMatch(read('./congress/' + f), /wakeLock\.request/, f);
});

// ---------- Log keys on the shared registry ----------

// Why: a Congress key that took a key the app already uses would fire two things at once (for example a speaker pick
// and a new speech); the shared registry must accept the Congress keys next to every app key.
test('the Congress keys pass the registry rules next to the app keys', () => {
  assert.deepEqual(shortcutProblems(SHORTCUTS.concat(CONGRESS_SHORTCUTS)), []);
  const { keymap, remove } = congressKeymap();
  assert.deepEqual(keymap.list().filter((x) => x.scope === CONGRESS_SCOPE).map((x) => x.keys.other), ['n', 'q', 'e']);
  remove();
  assert.equal(keymap.list().some((x) => x.scope === CONGRESS_SCOPE), false, 'remove() takes them out again');
  for (const x of CONGRESS_SHORTCUTS) assert.equal(x.single, true, x.id + ' obeys the single-key rules');
});

// Why: a judge who opens the keyboard list in Settings must see every key that works; if N, Q and E were missing, a
// scorer would never learn the Log keys, and if a label differed from its button the judge would not know what it does.
test('the Settings keyboard sheet lists the Congress keys with the Log button labels', () => {
  const sheet = keySheetHtml(sheetKeymap.shortcutRows(true, true));
  // CHANGED 2026-11-30: the buttons are now built from parts, so the test checks the drawn markup, not the source text.
  // Old lines:
  //   const views = read('./congress/views.js');
  //   assert.match(views, new RegExp('aria-keyshortcuts="' + key + '">' + label + '</button>'), label + ' is the Log button text');
  const { c, s: s0, makeId } = chamberWithSession();
  const s = startSpeech(s0, c.legislators[0].id, { now: 0, makeId });
  const drawn = { N: logHtml(c, s0, { selectedId: null, picking: false, query: '', choosingPO: false }, 0), Q: timerHtml(s, 1000), E: timerHtml(startQuestions(s, 1000), 2000) };
  for (const [label, key] of [['Next speech', 'N'], ['Start questions', 'Q'], ['End speech', 'E']]) {
    assert.match(sheet, new RegExp(label + '</dt><dd><kbd>' + key + '</kbd>'), label + ' is on the sheet as ' + key);
    assert.match(drawn[key], new RegExp('aria-keyshortcuts="' + key + '">' + label + '</button>'), label + ' is the Log button text');
  }
  assert.match(sheet, /<h3>Congress<\/h3>/);
  // MOVED (Help menu): Settings opens the shared keyboard sheet (help-menu.js), which draws the same rows.
  assert.match(read('./js/settings-screen.js'), /openShortcutSheet\(env\)/, 'Settings opens the shared keyboard sheet');
  assert.match(read('./js/help-menu.js'), /const groups = sheetKeymap\.shortcutRows\([\s\S]*?shortcutListHtml\(groups\)/, 'the shared sheet draws the rows that hold the Congress keys');
  assert.equal(shortcutListHtml(sheetKeymap.shortcutRows(true, true)), keySheetHtml(sheetKeymap.shortcutRows(true, true)), 'the shared sheet draws the same list');
});

// Why: a scorer with a keyboard logs speeches fast; N must open the speaker picker, Q start questions and E end the
// speech, or the judge loses time and may miss the start of the next speech.
test('on the Log, N opens the speaker picker, Q starts questions and E ends the speech', async () => {
  const { c, s: s0, makeId } = chamberWithSession();
  const s = startSpeech(s0, c.legislators[1].id, { now: 0, makeId });
  const r = rig(c, s);
  try {
    const q = r.press('q');
    assert.equal(q.defaultPrevented, true);
    assert.equal(r.io.read().sessions[0].live.phase, 'questions', 'questions started');
    const e = r.press('e');
    assert.equal(e.defaultPrevented, true);
    assert.equal(r.io.read().sessions[0].live, null, 'the speech ended');
    // CHANGED 2026-11-30: the ended speech shows in the speech sheet (not a card on the Log). Old comment:
    //   The ended speech's card stays open for its comment, so "Next speech" is not on the screen and N does nothing.
    // The ended speech's sheet opens for its comment, and N acts only with the sheet closed, so N does nothing.
    assert.equal(r.sheets.made.length, 1, 'E opened the speech sheet');
    assert.equal(r.sheets.made[0].item(), s.live.speechId, 'on the ended speech');
    assert.match(r.sheets.made[0].body.html, /id="cg-comment"/);
    assert.equal(r.press('n').defaultPrevented, false);
  } finally { r.restore(); }
  const fresh = chamberWithSession();
  const t = rig(fresh.c, fresh.s);
  try {
    const n = t.press('n');
    assert.equal(n.defaultPrevented, true);
    assert.match(t.el.html, /id="cg-search"/, 'the speaker picker opened');
  } finally { t.restore(); }
});

// Why: a judge typing a comment or a speaker code must get the letter in the box, never a speech started or ended.
test('the Log keys do nothing while a text box has focus, and nothing on Rank or Review', () => {
  const { c, s: s0, makeId } = chamberWithSession();
  const s = endSpeech(startSpeech(s0, c.legislators[1].id, { now: 0, makeId }), MIN);
  const r = rig(c, s);
  try {
    const box = { tagName: 'TEXTAREA', id: 'cg-comment', dataset: {} };
    const ev = r.press('n', box);
    assert.equal(ev.defaultPrevented, false);
    assert.doesNotMatch(r.el.html, /id="cg-search"/);
  } finally { r.restore(); }
  for (const stage of ['rank', 'review']) {
    const t = rig(c, s, stage);
    try { assert.equal((t.docListeners.keydown || []).length, 0, stage + ' adds no Log keys'); } finally { t.restore(); }
  }
});

// Why: a key left listening after the judge leaves the Log would start or end speeches from another screen.
test('leaving the Log stops the keys', () => {
  const { c, s } = chamberWithSession();
  const r = rig(c, s);
  try {
    assert.equal((r.docListeners.keydown || []).length, 1);
    r.unmount();
    assert.equal((r.docListeners.keydown || []).length, 0);
  } finally { r.restore(); }
});

// ---------- which chambers count as today ----------

// Why: a judge who only scored Congress today would get no backup reminder (and no chamber on My day) when the session
// was started yesterday and handed in today with nothing else changed.
test('a session started yesterday and handed in today counts for today', () => {
  const today = new Date(2026, 10, 24, 10).getTime();
  const yesterday = new Date(2026, 10, 23, 16).getTime();
  const chambers = [{ id: 'ch1', house: 'house', createdAt: yesterday }];
  const base = { id: 's1', chamberId: 'ch1', number: 1, startedAt: yesterday, speeches: [], poTerms: [] };
  assert.deepEqual(congressToday({ chambers, sessions: [base] }, today), [], 'nothing done today');
  for (const extra of [{ copiedAt: today }, { submittedAt: today }, { speeches: [{ startedAt: yesterday, endedAt: today }] },
    { speeches: [{ startedAt: yesterday, copiedAt: today }] }, { poTerms: [{ startedAt: yesterday, endedAt: today, hourScores: [] }] }]) {
    const list = congressToday({ chambers, sessions: [Object.assign({}, base, extra)] }, today);
    assert.deepEqual(list.map((x) => x.id), ['ch1'], JSON.stringify(extra));
  }
});

// Why: a judge who only scored Congress today, on a session started yesterday, must still be offered a backup once the
// ballot is handed in; without it a lost or cleared phone loses the whole chamber.
test('handing in yesterday\'s session today ends the Congress-only day and offers a backup', () => {
  const today = new Date(2026, 10, 24, 15).getTime();
  const { c, s: s0 } = chamberWithSession();
  const yesterday = new Date(2026, 10, 23, 16).getTime();
  const s = Object.assign({}, s0, { startedAt: yesterday });
  const chamber = Object.assign({}, c, { createdAt: yesterday });
  const r = rig(chamber, s, 'review', today);
  try {
    const before = r.io.read();
    assert.deepEqual(congressDay(before, today), [], 'nothing done today yet');
    r.tap('submitted');
    const after = r.io.read();
    assert.equal(after.sessions[0].submittedAt, today, 'the ballot is marked submitted today');
    assert.deepEqual(congressDay(after, today).map((x) => [x.id, x.open]), [[chamber.id, false]], 'the chamber is listed for today and done');
    assert.equal(backupReminderDue({ model: null, chambers: congressDay(after, today), lastChange: lastChangeAt([], [], after), lastBackupAt: null, dismissedAt: null }), true);
  } finally { r.restore(); }
});

// Why: a session started yesterday and still open today must keep the day open, or the reminder would say "the day is
// over" while the judge is still scoring.
test('saving work today on yesterday\'s open session keeps today open', () => {
  const today = new Date(2026, 10, 24, 15).getTime();
  const { c, s: s0 } = chamberWithSession();
  const yesterday = new Date(2026, 10, 23, 16).getTime();
  const r = rig(Object.assign({}, c, { createdAt: yesterday }), Object.assign({}, s0, { startedAt: yesterday }), 'log', today);
  try {
    r.tap('next');
    r.tap('cancel-pick');
    assert.equal(r.io.read().sessions[0].updatedAt, undefined, 'opening the picker saves nothing');
    // A real save: start a speech for the second legislator.
    r.el.listeners.click({ target: { closest: () => ({ dataset: { cact: 'pick', id: c.legislators[1].id }, disabled: false }) } });
    const after = r.io.read();
    assert.equal(after.sessions[0].updatedAt, today, 'a save stamps the time');
    assert.deepEqual(congressDay(after, today).map((x) => x.open), [true]);
    assert.equal(backupReminderDue({ model: null, chambers: congressDay(after, today), lastChange: lastChangeAt([], [], after), lastBackupAt: null, dismissedAt: null }), false);
  } finally { r.restore(); }
});

// Why: a session started yesterday whose ranks were copied today (with no other time stamped) must count as today's
// and done; if My day used a narrower test than the chamber list, the chamber would show as open all day and the judge
// would never be offered the end-of-day backup.
test('congressDay counts a session for today by any of its times, the same test the chamber list uses', () => {
  const today = new Date(2026, 10, 24, 15).getTime();
  const yesterday = new Date(2026, 10, 23, 16).getTime();
  const { c, s: s0 } = chamberWithSession();
  const chamber = Object.assign({}, c, { createdAt: yesterday });
  const base = { createdAt: yesterday, startedAt: yesterday, updatedAt: undefined };
  const copied = { chambers: [chamber], sessions: [Object.assign({}, s0, base, { copiedAt: today })] };
  assert.deepEqual(congressDay(copied, today).map((x) => [x.id, x.open]), [[chamber.id, false]], 'copied today: listed and done');
  const spoke = { chambers: [chamber], sessions: [Object.assign({}, s0, base, { speeches: [{ startedAt: today }] })] };
  assert.deepEqual(congressDay(spoke, today).map((x) => x.open), [true], 'a speech today on an open session keeps the day open');
  const old = { chambers: [chamber], sessions: [Object.assign({}, s0, base)] };
  assert.deepEqual(congressDay(old, today), [], 'nothing done today: not listed');
});

// Why: a damaged or partial session record must never break My day or the backup reminder.
test('sessionTimes reads only real times and never throws on a damaged record', () => {
  assert.deepEqual(sessionTimes(null), []);
  assert.deepEqual(sessionTimes({ startedAt: 5, copiedAt: 'x', speeches: [null, { startedAt: 6 }], poTerms: 'bad' }), [5, 6]);
});
