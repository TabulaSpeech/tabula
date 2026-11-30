// Tests for the Congress fixes found by the device check (docs/events/DEVICE-CHECK.md, CONGRESS-REVIEW.md, section 6): the
// screen stays awake during a session (congress-shared.test.mjs), the PO hour prompt shows while the judge types a comment, the timer reads
// "0:00" at the limit, and the points chips are big enough to tap. No browser: small fakes stand in for the page.
// Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseRoom } from './js/parse.js';
import { congressProfile } from './congress/profiles.js';
import { createChamber, newSession } from './congress/chamber.js';
import { startSpeech, endSpeech, clockText } from './congress/speech.js';
import { timerHtml } from './congress/views.js';
import { startTerm, HOUR_MS } from './congress/po.js';
import { congressIO, withChamber, withSession } from './congress/store.js';
import { mountSession } from './congress/session-screen.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const MIN = 60000;

// The wake lock tests moved to congress-shared.test.mjs (the Congress screens now use events/js/wake-lock.js).

// ---------- the PO hour prompt while the judge types ----------

// A fake shared sheet (core/sheet.js openSheet) for the speech sheet: its panel holds the comment box.
function fakeSheet(comment) {
  const made = [];
  const open = (o) => {
    let items = o.items.slice(), at = o.index || 0, isOpen = true;
    const body = { html: '', set innerHTML(v) { this.html = v; }, get innerHTML() { return this.html; } };
    const panel = { listeners: {}, addEventListener(t, f) { this.listeners[t] = f; }, removeEventListener(t) { delete this.listeners[t]; },
      contains: (x) => x === comment || x === panel,
      querySelector: (sel) => ((sel === '#cg-comment' || sel === '[data-key="comment"]') && body.html.includes('id="cg-comment"') ? comment : null) };
    const paint = () => o.render(body, items[at], at);
    paint();
    const sheet = { el: panel, body, item: () => items[at], index: () => at, setItems(l, i) { items = l.slice(); at = i == null ? at : i; paint(); }, refresh: paint,
      close() { if (!isOpen) return; isOpen = false; o.onClose({ index: at, reason: 'api' }); }, isOpen: () => isOpen };
    made.push(sheet);
    return sheet;
  };
  return { open, made };
}

// A fake page around mountSession: enough of the DOM for the Log stage, the speech sheet with the comment box that
// keeps the focus, and the PO card the tick may redraw.
function rig(chamber, session, now0) {
  const data = {};
  const store = { get: (k, d) => (k in data ? data[k] : d), set: (k, v) => { data[k] = v; } };
  const io = congressIO(store);
  io.write(withSession(withChamber({ v: 1, chambers: [], sessions: [], prefs: {} }, chamber), session));
  let now = now0;
  const doc = { activeElement: null, visibilityState: 'visible', addEventListener() {}, removeEventListener() {} };
  const comment = { id: 'cg-comment', dataset: { cfield: 'comment', key: 'comment' }, value: '', focus() { doc.activeElement = comment; } };
  const title = { id: 'screen-title', dataset: {}, focus() { doc.activeElement = title; } };
  const po = { writes: [], set outerHTML(v) { this.writes.push(v); } };
  const listeners = {};
  const el = {
    fullDraws: 0,
    html: '',
    set innerHTML(v) { this.fullDraws++; this.html = v; },
    get innerHTML() { return this.html; },
    querySelector(sel) {
      if (sel === '.cg-po') return po;
      if (sel === '#screen-title') return title;
      return null;
    },
    contains: (x) => x === title || Boolean(x && x.inside),
    addEventListener(t, f) { listeners[t] = f; },
    removeEventListener(t) { delete listeners[t]; },
  };
  let tick = null;
  const saved = { document: globalThis.document, window: globalThis.window, CSS: globalThis.CSS, setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval };
  globalThis.document = doc;
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
  globalThis.CSS = { escape: (s) => s };
  globalThis.setInterval = (f) => { tick = f; return 1; };
  globalThis.clearInterval = () => {};
  const sheets = fakeSheet(comment);
  const env = { store, now: () => now, ui: { toast() {}, announce() {} }, openSheet: sheets.open };
  const unmount = mountSession(el, env, session.id, 'log');
  const restore = () => { unmount(); Object.assign(globalThis, saved); };
  const fire = (type, target) => listeners[type]({ target });
  const fireSheet = (type, target) => sheets.made[sheets.made.length - 1].el.listeners[type]({ target });
  return { el, doc, comment, po, io, sheets, tick: () => tick(), at: (t) => { now = t; }, fire, fireSheet, restore };
}

// Why: the session redraw for a new PO hour was skipped while the comment box had focus, so a judge typing a comment as
// the hour passed never saw "Score the PO's hour" until a later tap, and could hand in a ballot with a PO hour missing.
test('in screen order: typing a comment as a PO hour passes shows the prompt now, and keeps the typing and the focus', () => {
  let n = 0;
  const makeId = (p) => p + (++n);
  const DIST = congressProfile('nsda-district');
  const chamber0 = createChamber({ entries: parseRoom('1001\n1002\n1003\n1004').entries, docket: ['A Bill to Fund Rail'], house: 'house', profile: DIST, now: 0, makeId });
  const made = newSession(chamber0, [], { now: 0, makeId });
  const c = made.chamber;
  let s = startTerm(made.session, c.legislators[0].id, 0); // 1001 presides from minute 0
  s = startSpeech(s, c.legislators[1].id, { now: 50 * MIN, makeId }); // 1002 speaks at minute 50
  const speechId = s.live.speechId;
  s = endSpeech(s, 53 * MIN);

  // 1. Minute 55: the Log opens; the first tick only notes the hour count.
  const r = rig(c, s, 55 * MIN);
  try {
    r.tick();
    const drawsAtOpen = r.el.fullDraws;
    assert.doesNotMatch(r.el.html, /1st hour as PO/, 'no PO hour is due yet');

    // 2. The judge taps 1002's speech box: the speech sheet opens on it, and the judge taps its comment box.
    // CHANGED 2026-11-30: the speech opens in the speech sheet, whose panel is outside the screen, and a tap on a cell
    // no longer puts the focus in the comment box (on a phone that would raise the keyboard over the points). Old lines:
    //   r.fire('click', { closest: () => ({ dataset: { cact: 'select', id: speechId }, disabled: false, inside: true }) });
    //   assert.equal(r.doc.activeElement, r.comment, 'the focus is in the comment box');
    r.fire('click', { closest: () => ({ dataset: { cact: 'select', id: speechId }, disabled: false, inside: true }) });
    assert.equal(r.sheets.made.length, 1, 'the speech sheet opened');
    assert.equal(r.sheets.made[0].item(), speechId, 'on that speech');
    assert.notEqual(r.doc.activeElement, r.comment, 'a tap on a cell leaves the focus out of the comment box');
    r.comment.focus();
    assert.equal(r.doc.activeElement, r.comment, 'the focus is in the comment box');

    // 3. The judge types (the sheet's panel has the same handlers as the screen).
    r.comment.value = 'Strong refutation of the cost claim';
    r.fireSheet('input', r.comment);
    const drawsWhileTyping = r.el.fullDraws;
    assert.ok(drawsWhileTyping > drawsAtOpen);

    // 4. The hour passes while the focus is still in the comment box.
    r.at(HOUR_MS + 5000);
    r.tick();
    assert.equal(r.po.writes.length, 1, 'the PO card is redrawn at once');
    assert.match(r.po.writes[0], /Score 1001’s 1st hour as PO/, 'the PO score prompt shows');
    assert.match(r.po.writes[0], /data-cact="po-score" data-term="0" data-hour="1"/, 'with its score buttons');
    assert.equal(r.el.fullDraws, drawsWhileTyping, 'the rest of the screen is not redrawn');
    assert.equal(r.doc.activeElement, r.comment, 'the focus stays in the comment box');
    assert.equal(r.comment.value, 'Strong refutation of the cost claim', 'the typing is kept');

    // 5. The next tick in the same hour draws nothing more.
    r.at(HOUR_MS + 6000);
    r.tick();
    assert.equal(r.po.writes.length, 1);

    // 6. The judge leaves the box: the comment is saved.
    r.fireSheet('focusout', r.comment);
    const saved = r.io.read().sessions[0].speeches.find((x) => x.id === speechId);
    assert.equal(saved.comment, 'Strong refutation of the cost claim');
  } finally {
    r.restore();
  }
});

// ---------- timer sign ----------

// Why: "−0:00" at the limit reads as "over time" to a lay judge, who may then penalize a speaker who finished on time.
test('the speech timer reads 0:00 at the limit, and the minus starts only past it', () => {
  assert.equal(clockText(0), '0:00');
  assert.equal(clockText(-1), '0:00');
  assert.equal(clockText(-999), '0:00');
  assert.equal(clockText(-1000), '−0:01');
  assert.equal(clockText(-12000), '−0:12');
  assert.equal(clockText(-61000), '−1:01');
  assert.equal(clockText(500), '0:00');
  assert.equal(clockText(171000), '2:51');
  assert.equal(clockText(-0), '0:00');
});

// Why: a red "over" card with "0:00" on it tells a lay judge two different things in the same second, and they may
// mark a speaker over time who finished on time.
test('the timer card turns to over-time at the same moment the minus shows', () => {
  let n = 0;
  const makeId = (p) => p + (++n);
  const c = createChamber({ entries: parseRoom('1001\n1002').entries, docket: ['A Bill'], house: 'house', profile: congressProfile('nsda-district'), now: 0, makeId });
  const s = startSpeech(newSession(c, [], { now: 0, makeId }).session, c.legislators[0].id, { now: 0, makeId });
  const at = (ms) => timerHtml(s, ms, 30000);
  const limit = 3 * MIN;
  for (const past of [0, 1, 999]) {
    assert.doesNotMatch(at(limit + past), /stage-over/, past + ' ms past');
    assert.match(at(limit + past), />0:00</);
  }
  assert.match(at(limit + 1000), /stage-over/);
  assert.match(at(limit + 1000), />−0:01</);
});

// ---------- tap targets ----------

// Why: the points and PO score chips sat at 40 px; on a phone a judge tapping fast hit the next number and gave a
// speaker the wrong points.
test('points and PO score chips are at least 44 px, and no later rule makes them smaller', () => {
  const css = read('./congress/congress.css');
  const rules = [...css.matchAll(/([^{}]*\.cg-pt\b[^{}]*)\{([^}]*)\}/g)];
  assert.ok(rules.length >= 1, 'a .cg-pt rule exists');
  const px = (v) => { const m = /^([\d.]+)(px|rem)$/.exec(v.trim()); return m ? Number(m[1]) * (m[2] === 'rem' ? 16 : 1) : NaN; };
  let w = 0, h = 0;
  for (const [, , body] of rules) {
    const mw = /min-width:\s*([^;]+);/.exec(body), mh = /min-height:\s*([^;]+);/.exec(body);
    if (mw) w = px(mw[1]);
    if (mh) h = px(mh[1]);
    assert.doesNotMatch(body, /(?:^|[^-])(?:width|height):/, 'no fixed width or height on the chips');
  }
  assert.ok(w >= 44, 'min-width ' + w);
  assert.ok(h >= 44, 'min-height ' + h);
});
