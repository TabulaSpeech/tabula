// The practice slot send sheet in js/judging.js, run on a small fake page with a stub fetch. Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const SRC = readFileSync(new URL('./js/judging.js', import.meta.url), 'utf8');
const ROUND = { id: 'round_a', at: 'fixture', format: 'policy',
  aff: [{ id: 'stu_ana', name: 'Ana Aff', getsBallot: true }, { id: 'stu_ben', name: 'Ben Aff', getsBallot: false }],
  neg: [{ id: 'stu_cy', name: 'Cy Neg', getsBallot: true }, { id: 'stu_di', name: 'Di Neg', getsBallot: true }] };
// Values made inside the page's realm, as plain values of this one (deepEqual compares prototypes).
const plain = (x) => JSON.parse(JSON.stringify(x ?? null));
// The policy format's speakers, as FMT() gives them.
const SPEAKERS = [{ id: '1A', label: '1A', side: 'aff', slot: 'd1' }, { id: '2A', label: '2A', side: 'aff', slot: 'd2' }, { id: '1N', label: '1N', side: 'neg', slot: 'd1' }, { id: '2N', label: '2N', side: 'neg', slot: 'd2' }];
const PROFILE = { displayName: 'J', programs: [{ id: 'prog_north', name: 'North High', role: 'judge' }] };

class El {
  constructor(doc, tag) { this.doc = doc; this.tagName = tag.toUpperCase(); this._html = ''; this.hidden = false; this.textContent = ''; }
  set id(v) { this._id = v; this.doc.ids[v] = this; }
  get id() { return this._id; }
  set innerHTML(v) { this._html = String(v); for (const m of this._html.matchAll(/\bid="([^"]+)"/g)) { const c = new El(this.doc, 'div'); c.id = m[1]; } }
  get innerHTML() { return this._html; }
  append(n) { this.child = n; }
  after(n) { this.next = n; }
  remove() { if (this.doc.ids[this._id] === this) delete this.doc.ids[this._id]; }
  focus() { this.doc.activeElement = this; }
}

// The test build's host (switch on) and the production host (switch off).
const TEST_HOST = 'debate.tabulaspeech.dev', PROD_HOST = 'debate.tabulaspeech.com';
// Loads judging.js on a host (on: the test build's host; else production; host: null for no location at all), a
// signed-in profile (or none), a round set after its first speech (locked) or not, and a fetch that answers from `replies`.
function load({ on = false, host = on ? TEST_HOST : PROD_HOST, profile = PROFILE, programId = 'prog_north', locked = false, replies = [], ballot, names } = {}) {
  const doc = { ids: {}, listeners: {}, addEventListener(t, fn) { (this.listeners[t] ||= []).push(fn); }, querySelectorAll: () => [],
    getElementById(id) { return this.ids[id] || null; }, createElement(tag) { return new El(this, tag); } };
  doc.body = new El(doc, 'body');
  const save = new El(doc, 'button'); save.id = 'b-save';
  const calls = [], dlg = { opened: 0, closed: 0 };
  const ctx = {
    document: doc, acctProfile: profile, console, AbortSignal, URL,
    location: host === null ? undefined : { hostname: host, href: host ? 'https://' + host + '/' : 'about:blank' },
    R: { programId, ballot: ballot || { winner: 'aff', rfd: 'Aff won the case debate.', affFb: 'Good case.', negFb: 'Slow down.', pts: {} },
      aff: { d1: '', d2: '', ...(names || {}).aff }, neg: { d1: '', d2: '', ...(names || {}).neg } },
    L: { judgingFor: (v) => v, judgingLocked: () => locked, judgingOptions: () => [], speakerName: (r, sp) => String(((r || {})[sp.side] || {})[sp.slot] || '') },
    FMT: () => ({ speakers: SPEAKERS }),
    store: { get: () => null, set() {} }, save() {}, refreshCaps() {},
    escapeHtml: (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])),
    modalDialog: () => ({ open() { dlg.opened++; }, close() { dlg.closed++; }, isOpen: () => dlg.opened > dlg.closed }),
    fetch: async (url, init) => { calls.push({ url, init, body: JSON.parse(init.body) }); const r = replies.shift() || { status: 500, body: null }; return { status: r.status, json: async () => r.body }; },
  };
  const src = SRC
    + '\nglobalThis.T = { get on() { return PRACTICE_SLOT_ON; }, get slot() { return slot; }, slotBallotCount, renderPracticeSlot, openSlotSheet, slotOpenRound, slotSend, slotNotNow, slotToggleTheme, slotPickTheme, slotBallot, slotSheetHtml, slotCodeFrom };';
  vm.runInNewContext(src, ctx);
  const card = () => doc.ids['slot-card'].innerHTML;
  return { T: ctx.T, ctx, doc, calls, dlg, card };
}

// Teams for the per-team server switch: practiceSend as the server's profile sends it.
const teamProfile = (...programs) => ({ displayName: 'J', programs });
const NORTH_ON = { id: 'prog_north', name: 'North High', role: 'judge', practiceSend: true };
const NORTH_OFF = { id: 'prog_north', name: 'North High', role: 'judge', practiceSend: false };
const SOUTH_ON = { id: 'prog_south', name: 'South High', role: 'judge', practiceSend: true };

// Why: if the switch were on in production, every judge would see a send button and could post ballots before the server is open.
test('hidden by default: on production the switch is off, no button is drawn, the sheet does not open, nothing is called', () => {
  assert.equal((SRC.match(/PRACTICE_SLOT_ON/g) || []).length, 2, 'one switch, read in one place');
  const { T, doc, calls, dlg } = load();
  assert.equal(T.on, false);
  T.renderPracticeSlot(); T.openSlotSheet();
  assert.equal(doc.getElementById('slot-btn'), null);
  assert.equal(doc.getElementById('slot-sheet'), null);
  assert.equal(dlg.opened, 0); assert.equal(calls.length, 0);
});

// Why: the switch must be on only for the test build's host; production, a look-alike or an unknown host must stay off.
test('the switch is on for the test build host only: production, unknown and no host are off', () => {
  assert.equal(load({ host: TEST_HOST }).T.on, true, 'test build');
  assert.equal(load({ host: 'DEBATE.TABULASPEECH.DEV' }).T.on, true, 'case does not matter');
  for (const host of [PROD_HOST, 'tabulaspeech.com', 'localhost', 'localhost:8765', '127.0.0.1', '', 'evil-tabulaspeech.dev', 'tabulaspeech.dev.example.com', 'debate.tabulaspeech.com.dev']) {
    assert.equal(load({ host }).T.on, false, host || '(empty)');
  }
  assert.equal(load({ host: null }).T.on, false, 'no location: off');
  const prod = load({ host: PROD_HOST }); prod.T.renderPracticeSlot();
  assert.equal(prod.doc.getElementById('slot-btn'), null, 'no button on production');
});

// Why: with the switch on, the button must still stay away from judges who are signed out or judging for no team.
test('shown only when the switch is on, the judge is signed in and judging for a team', () => {
  const on = load({ on: true }); on.T.renderPracticeSlot();
  assert.equal(on.doc.getElementById('b-save').next, on.doc.getElementById('slot-btn'), 'after Save to History');
  assert.equal(on.doc.getElementById('slot-btn').textContent, 'Send to students');
  const noTeam = load({ on: true, programId: null }); noTeam.T.renderPracticeSlot();
  assert.equal(noTeam.doc.getElementById('slot-btn'), null);
  const out = load({ on: true, profile: null }); out.T.renderPracticeSlot();
  assert.equal(out.doc.getElementById('slot-btn'), null);
});

// Why: on a set "Just me" round the send button never shows; without this line a judge cannot tell why or how to fix it.
test('a set Just me round shows one muted line in the button\'s place, only with the switch on, signed in and a team', () => {
  const LINE = (team) => 'This round is set to Just me, so it cannot go to a team. Start a new round and choose Judging for ' + team + ' before the first speech.';
  const one = load({ on: true, programId: null, locked: true }); one.T.renderPracticeSlot();
  const note = one.doc.getElementById('slot-justme');
  assert.ok(note, 'shown');
  assert.equal(one.doc.getElementById('b-save').next, note, 'where the send button would be');
  assert.equal(note.className, 'muted');
  assert.equal(note.textContent, LINE('North High'), 'names the one team');
  assert.equal(one.doc.getElementById('slot-btn'), null, 'still no send button');
  one.T.renderPracticeSlot();
  assert.equal(one.doc.getElementById('slot-justme'), note, 'drawn once');
  const two = load({ on: true, programId: null, locked: true, profile: { displayName: 'J', programs: [{ id: 'prog_north', name: 'North High', role: 'judge' }, { id: 'prog_south', name: 'South High', role: 'judge' }] } });
  two.T.renderPracticeSlot();
  assert.equal(two.doc.getElementById('slot-justme').textContent, LINE('a team'), 'more than one team: no name');
  const open = load({ on: true, programId: null }); open.T.renderPracticeSlot();
  assert.equal(open.doc.getElementById('slot-justme'), null, 'not shown before the first speech: the picker can still change');
  const none = load({ on: true, programId: null, locked: true, profile: { displayName: 'J', programs: [] } }); none.T.renderPracticeSlot();
  assert.equal(none.doc.getElementById('slot-justme'), null, 'not shown with no team');
  const off = load({ programId: null, locked: true }); off.T.renderPracticeSlot();
  assert.equal(off.doc.getElementById('slot-justme'), null, 'not shown with the switch off');
  const out = load({ on: true, programId: null, locked: true, profile: null }); out.T.renderPracticeSlot();
  assert.equal(out.doc.getElementById('slot-justme'), null, 'not shown when signed out');
  const team = load({ on: true, locked: true }); team.T.renderPracticeSlot();
  assert.equal(team.doc.getElementById('slot-justme'), null, 'not shown when judging for a team');
});

// Why: a wrong URL or body means the judge can never open the round, and the names are how they check it is the right one.
test('code entry calls open for the team and shows both teams by name', async () => {
  const { T, calls, card } = load({ on: true, replies: [{ status: 200, body: ROUND }] });
  T.openSlotSheet();
  assert.match(card(), /Judging for North High/);
  T.slot.code = 'KQXWMRTZ';
  await T.slotOpenRound();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, '/api/v1/practice/slots/open');
  assert.equal(calls[0].init.method, 'POST');
  assert.deepEqual(calls[0].body, { programId: 'prog_north', code: 'KQXWMRTZ' });
  for (const n of ['Ana Aff', 'Ben Aff', 'Cy Neg', 'Di Neg']) assert.match(card(), new RegExp(n));
  assert.doesNotMatch(card(), /no practice ballot/);
  assert.match(card(), />Send to both sides</); assert.match(card(), />Not now</);
  assert.match(card(), /data-slot-code [^>]*readonly>/, 'the opened code is the one the ballot sends');
});

// Why: a short code must not burn one of the judge's limited tries on the server.
test('a code that is not 8 characters is not sent', async () => {
  const { T, calls, card } = load({ on: true });
  T.openSlotSheet(); T.slot.code = 'ABC'; await T.slotOpenRound();
  assert.equal(calls.length, 0); assert.match(card(), /8 characters/);
});

// Why: the judge's name must reach students only when the judge chose it; and only the ballot fields may leave the device.
test('name hidden unless toggled; the ballot body holds only the contract fields', async () => {
  const { T, calls, card } = load({ on: true, replies: [{ status: 200, body: ROUND }, { status: 200, body: { ok: true, sentTo: ['stu_ana', 'stu_cy', 'stu_di'], leftOut: ['stu_ben'] } }] });
  T.openSlotSheet(); T.slot.code = 'KQXWMRTZ'; await T.slotOpenRound();
  assert.match(card(), /<input type="checkbox" data-slot-name> Show my name/, 'unchecked at first');
  assert.equal(T.slotBallot().body.showName, false);
  T.slot.pts.stu_ana = '28.5';
  await T.slotSend();
  const sent = calls[1];
  assert.equal(sent.url, '/api/v1/practice/slots/round_a/ballot');
  assert.deepEqual(Object.keys(sent.body).sort(), ['code', 'comments', 'points', 'programId', 'rfd', 'showName', 'themes', 'winner']);
  assert.deepEqual(sent.body, { programId: 'prog_north', code: 'KQXWMRTZ', winner: 'aff', points: { stu_ana: 28.5 }, rfd: 'Aff won the case debate.', comments: { aff: 'Good case.', neg: 'Slow down.' }, themes: {}, showName: false });
  assert.match(card(), /Sent to 3 of 4 debaters\./);
  const t = load({ on: true, replies: [{ status: 200, body: ROUND }] });
  t.T.openSlotSheet(); t.T.slot.code = 'KQXWMRTZ'; await t.T.slotOpenRound();
  t.T.slot.showName = true;
  assert.equal(t.T.slotBallot().body.showName, true);
});

// Why: without this line a judge could send a reason for decision not knowing both teams will read it.
test('the send sheet says both sides see the reason for decision, before sending', async () => {
  const { T, calls, card } = load({ on: true, replies: [{ status: 200, body: ROUND }] });
  T.openSlotSheet(); T.slot.code = 'KQXWMRTZ'; await T.slotOpenRound();
  assert.match(card(), /<p class="muted">Both sides see your reason for decision\.<\/p>[\s\S]*>Send to both sides</);
  assert.equal(calls.length, 1, 'only the open call; nothing sent yet');
});

// Why: the server refuses more than 4 themes; the sheet must stop at 4 so the judge never loses a ballot to bad_themes.
test('0 to 4 theme chips per student', async () => {
  const { T, card } = load({ on: true, replies: [{ status: 200, body: ROUND }] });
  T.openSlotSheet(); T.slot.code = 'KQXWMRTZ'; await T.slotOpenRound();
  assert.deepEqual(plain(T.slotBallot().body.themes), {}, '0 is allowed');
  for (const th of ['too_fast', 'time_use', 'cx_use', 'conduct', 'strong']) T.slotToggleTheme('stu_ana', th);
  assert.deepEqual(plain(T.slot.themes.stu_ana), ['too_fast', 'time_use', 'cx_use', 'conduct']);
  T.slotToggleTheme('stu_cy', 'not_a_theme');
  assert.deepEqual(plain(T.slot.themes.stu_cy || []), []);
  T.slotToggleTheme('stu_ana', 'time_use');
  assert.deepEqual(plain(T.slot.themes.stu_ana), ['too_fast', 'cx_use', 'conduct']);
  assert.deepEqual(plain(T.slotBallot().body.themes), { stu_ana: ['too_fast', 'cx_use', 'conduct'] });
  assert.match(T.slotSheetHtml(), /id="slot-th-0-too_fast" aria-pressed="true" data-slot-theme="too_fast" data-slot-for="stu_ana">Too fast</);
});

// Why: sending is per round and never automatic; "Not now" must close the sheet without posting a ballot.
test('"Not now" sends nothing', async () => {
  const { T, calls, dlg } = load({ on: true, replies: [{ status: 200, body: ROUND }] });
  T.openSlotSheet(); T.slot.code = 'KQXWMRTZ'; await T.slotOpenRound();
  T.slotNotNow();
  assert.equal(dlg.closed, 1);
  assert.equal(calls.length, 1, 'only the open call');
  assert.ok(!calls.some((c) => c.url.endsWith('/ballot')));
});

// Why: a judge who sees no reason after a refused code or a second send keeps retrying or thinks the ballot went out.
test('409, 404 and 429 show a clear message', async () => {
  const cases = [[404, 'no_such_round', /No round has that code/], [429, 'too_many_tries', /Too many tries/], [409, 'already_judged', /already has a ballot\. Nothing was sent/]];
  for (const [status, error, re] of cases) {
    const { T, card } = load({ on: true, replies: [{ status, body: { error } }] });
    T.openSlotSheet(); T.slot.code = 'KQXWMRTZ'; await T.slotOpenRound();
    assert.match(card(), re, String(status));
    assert.equal(T.slot.round, null);
  }
  const { T, card } = load({ on: true, replies: [{ status: 200, body: ROUND }, { status: 409, body: { error: 'already_judged' } }] });
  T.openSlotSheet(); T.slot.code = 'KQXWMRTZ'; await T.slotOpenRound(); await T.slotSend();
  assert.match(card(), /already has a ballot\. Nothing was sent/);
  assert.equal(T.slot.sent, null);
});

// Why: when the server has writes closed, the judge must get a short neutral line, not a raw error or server detail.
test('writes closed (403) shows a short neutral message', async () => {
  const { T, card } = load({ on: true, replies: [{ status: 200, body: ROUND }, { status: 403, body: { error: 'closed', detail: 'internal' } }] });
  T.openSlotSheet(); T.slot.code = 'KQXWMRTZ'; await T.slotOpenRound(); await T.slotSend();
  assert.match(card(), /You cannot send for this team\. Ask its coach\. Nothing was sent\./);
  assert.doesNotMatch(card(), /internal/);
  assert.equal(T.slot.sent, null);
});

// Why: a team whose team saving is off must be told that, not that the judge may not send; the two 403s need different fixes.
test('403 team_data_not_enabled says team saving is not on, and nothing was sent', async () => {
  const { T, card } = load({ on: true, replies: [{ status: 200, body: ROUND }, { status: 403, body: { error: 'team_data_not_enabled' } }] });
  T.openSlotSheet(); T.slot.code = 'KQXWMRTZ'; await T.slotOpenRound(); await T.slotSend();
  assert.match(card(), /Team saving is not on for this team yet\. Nothing was sent\./);
  assert.doesNotMatch(card(), /You cannot send for this team/);
  assert.equal(T.slot.sent, null);
});

// Why: any other 403 (but not_your_round) is a permission refusal; the judge must be sent to the coach, not told to wait.
test('any other 403 says the judge cannot send for this team, and not_your_round keeps its own text', async () => {
  for (const body of [{ error: 'not_member' }, { error: 'not_allowed' }, {}, null]) {
    const { T, card } = load({ on: true, replies: [{ status: 200, body: ROUND }, { status: 403, body }] });
    T.openSlotSheet(); T.slot.code = 'KQXWMRTZ'; await T.slotOpenRound(); await T.slotSend();
    assert.match(card(), /You cannot send for this team\. Ask its coach\. Nothing was sent\./, JSON.stringify(body));
    assert.doesNotMatch(card(), /Team saving is not on/, JSON.stringify(body));
    assert.equal(T.slot.sent, null);
  }
  const mine = load({ on: true, replies: [{ status: 403, body: { error: 'not_your_round' } }] });
  mine.T.openSlotSheet(); mine.T.slot.code = 'KQXWMRTZ'; await mine.T.slotOpenRound();
  assert.match(mine.card(), /This round code is for a different judge\./);
});

// Why: each chip press redraws the card; if focus fell off the chip, keyboard and screen-reader users would lose their place.
test('a theme chip press keeps focus on the pressed chip', async () => {
  const { T, doc, card } = load({ on: true, replies: [{ status: 200, body: ROUND }] });
  T.openSlotSheet(); T.slot.code = 'KQXWMRTZ'; await T.slotOpenRound();
  T.slotPickTheme('stu_cy', 'weak_weighing');
  assert.equal(doc.activeElement && doc.activeElement.id, 'slot-th-2-weak_weighing');
  assert.match(card(), /id="slot-th-2-weak_weighing" aria-pressed="true"/);
  T.slotPickTheme('stu_cy', 'weak_weighing');
  assert.equal(doc.activeElement.id, 'slot-th-2-weak_weighing', 'also when the chip is dropped');
  assert.match(card(), /id="slot-th-2-weak_weighing" aria-pressed="false"/);
});

// Why: if the sheet did not take the ballot's points, the judge would type every score twice and could send different ones.
test('points come from the ballot: by Round setup name, else in order', async () => {
  const ballot = { winner: 'neg', rfd: 'Neg won on the DA.', affFb: '', negFb: '', pts: { '1A': 27, '2A': 28.5, '1N': 28, '2N': 29 } };
  const { T, calls, card } = load({ on: true, ballot, names: { aff: { d1: 'ben aff ', d2: 'Ana Aff' } },
    replies: [{ status: 200, body: ROUND }, { status: 200, body: { ok: true, sentTo: [], leftOut: [] } }] });
  T.openSlotSheet(); T.slot.code = 'KQXWMRTZ'; await T.slotOpenRound();
  assert.match(card(), /data-slot-pts="stu_ana" value="28.5"> <span class="muted">from the ballot: 2A<\/span>/, 'matched by name, not order');
  assert.match(card(), /data-slot-pts="stu_ben" value="27">/);
  assert.match(card(), /data-slot-pts="stu_cy" value="28"> <span class="muted">from the ballot: 1N/, 'no names on neg: in order');
  T.slot.pts.stu_di = '29.5';
  await T.slotSend();
  assert.deepEqual(calls[1].body.points, { stu_ana: 28.5, stu_ben: 27, stu_cy: 28, stu_di: 29.5 }, 'an edited value wins');
});

// Why: a guess by order with unequal counts would put one debater's points on another student's ballot.
test('no points are guessed when the counts differ and no name matches', async () => {
  const ballot = { winner: 'aff', rfd: 'Aff.', affFb: '', negFb: '', pts: { '1A': 27, '2A': 28, '1N': 28, '2N': 29 } };
  const round = { ...ROUND, aff: [ROUND.aff[0]], neg: [...ROUND.neg, { id: 'stu_eve', name: 'Eve Neg', getsBallot: true }] };
  const { T, card } = load({ on: true, ballot, replies: [{ status: 200, body: round }] });
  T.openSlotSheet(); T.slot.code = 'KQXWMRTZ'; await T.slotOpenRound();
  assert.deepEqual(plain(T.slot.pts), {});
  assert.doesNotMatch(card(), /from the ballot/);
});

// Why: a typed Round setup name that matches no student means the judge's names differ from the server's; guessing by order could swap two debaters' points.
test('no points are guessed for a speaker whose typed name matches no student', async () => {
  const ballot = { winner: 'aff', rfd: 'Aff.', affFb: '', negFb: '', pts: { '1A': 27, '2A': 28, '1N': 28, '2N': 29 } };
  const { T, card } = load({ on: true, ballot, names: { aff: { d1: 'Someone Else', d2: 'Ana Aff' } }, replies: [{ status: 200, body: ROUND }] });
  T.openSlotSheet(); T.slot.code = 'KQXWMRTZ'; await T.slotOpenRound();
  assert.equal(T.slot.pts.stu_ana, '28', 'the name match still fills');
  assert.equal(T.slot.pts.stu_ben, undefined, '1A has a typed name that is not Ben');
  assert.match(card(), /data-slot-pts="stu_ben" value="">/);
});

// Why: the judge must not learn which debaters get the ballot; a count tells them enough to know it goes out.
test('before sending the sheet shows "N of M debaters get this ballot" and marks no debater as getting or not getting the ballot', async () => {
  const { T, card } = load({ on: true, replies: [{ status: 200, body: ROUND }] });
  T.openSlotSheet(); T.slot.code = 'KQXWMRTZ'; await T.slotOpenRound();
  assert.match(card(), /<p data-slot-count>3 of 4 debaters get this ballot\.<\/p>/);
  for (const n of ['Ana Aff', 'Ben Aff', 'Cy Neg', 'Di Neg']) assert.match(card(), new RegExp(`<strong>${n}</strong>\\s*<label class="row">Points `), n + ' has a mark after the name');
  assert.doesNotMatch(card(), /practice ballot/i);
  // Ben (no ballot) and Ana (ballot) are drawn the same way, apart from id and name.
  const strip = (id, name) => card().slice(card().indexOf(`data-slot-student="${id}"`)).split('</fieldset>')[0].split('<div class="mt-2"')[0]
    .replaceAll(id, 'X').replaceAll(name, 'N').replace(/slot-th-\d+-/g, 'slot-th-#-');
  assert.equal(strip('stu_ben', 'Ben Aff'), strip('stu_ana', 'Ana Aff'));
  assert.ok(!JSON.stringify(T.slot.round).includes('getsBallot'), 'the sheet does not keep per-debater ballot status');
});

// Why: after sending, naming who was left out would tell the judge which debaters do not get practice ballots.
test('after sending the result is a count only, with no left-out names', async () => {
  const { T, card } = load({ on: true, replies: [{ status: 200, body: ROUND }, { status: 200, body: { ok: true, sentTo: ['stu_ana', 'stu_cy', 'stu_di'], leftOut: ['stu_ben'] } }] });
  T.openSlotSheet(); T.slot.code = 'KQXWMRTZ'; await T.slotOpenRound(); await T.slotSend();
  assert.match(card(), /<p role="status">Sent to 3 of 4 debaters\.<\/p>/);
  for (const n of ['Ana Aff', 'Ben Aff', 'Cy Neg', 'Di Neg', 'stu_ben']) assert.doesNotMatch(card(), new RegExp(n), n);
  assert.doesNotMatch(card(), /Not sent|left out/i);
  assert.ok(!JSON.stringify(T.slot.sent).includes('stu_'), 'no ids are kept after sending');
});

// Why: the server may stop sending getsBallot per debater and send a count instead; the sheet must keep working either way.
test('ballotCount and debaterCount are used when present; else getsBallot is counted', async () => {
  assert.deepEqual(plain(load().T.slotBallotCount(ROUND)), { n: 3, of: 4 }, 'fallback: counts getsBallot');
  const bare = (l) => l.map(({ id, name }) => ({ id, name }));
  const counted = { id: 'round_a', aff: bare(ROUND.aff), neg: bare(ROUND.neg), ballotCount: 2, debaterCount: 4 };
  assert.deepEqual(plain(load().T.slotBallotCount(counted)), { n: 2, of: 4 });
  assert.deepEqual(plain(load().T.slotBallotCount({ ...ROUND, ballotCount: 1 })), { n: 1, of: 4 }, 'the count wins over getsBallot; of falls back to the list');
  assert.deepEqual(plain(load().T.slotBallotCount({ ...ROUND, ballotCount: '2', debaterCount: -1 })), { n: 3, of: 4 }, 'non-numbers are ignored');
  const { T, card } = load({ on: true, replies: [{ status: 200, body: counted }, { status: 200, body: { ok: true, sentTo: ['stu_ana', 'stu_cy'] } }] });
  T.openSlotSheet(); T.slot.code = 'KQXWMRTZ'; await T.slotOpenRound();
  assert.match(card(), /2 of 4 debaters get this ballot\./);
  for (const n of ['Ana Aff', 'Ben Aff', 'Cy Neg', 'Di Neg']) assert.match(card(), new RegExp(n), 'names still shown to score');
  await T.slotSend();
  assert.match(card(), /Sent to 2 of 4 debaters\./);
});

// Why: the server may send a count instead of ids after sending; the sheet must show it, and fall back to sentTo only when it is absent.
test('after sending, sentCount is used when present; else sentTo is counted', async () => {
  const { T, card } = load({ on: true, replies: [{ status: 200, body: ROUND }, { status: 200, body: { ok: true, sentCount: 2 } }] });
  T.openSlotSheet(); T.slot.code = 'KQXWMRTZ'; await T.slotOpenRound(); await T.slotSend();
  assert.match(card(), /<p role="status">Sent to 2 of 4 debaters\.<\/p>/);
  const both = load({ on: true, replies: [{ status: 200, body: ROUND }, { status: 200, body: { ok: true, sentCount: 1, sentTo: ['stu_ana', 'stu_cy', 'stu_di'] } }] });
  both.T.openSlotSheet(); both.T.slot.code = 'KQXWMRTZ'; await both.T.slotOpenRound(); await both.T.slotSend();
  assert.match(both.card(), /Sent to 1 of 4 debaters\./, 'sentCount wins over sentTo');
  const big = load({ on: true, replies: [{ status: 200, body: ROUND }, { status: 200, body: { ok: true, sentCount: 9, sentTo: ['stu_ana'] } }] });
  big.T.openSlotSheet(); big.T.slot.code = 'KQXWMRTZ'; await big.T.slotOpenRound(); await big.T.slotSend();
  assert.match(big.card(), /Sent to 4 of 4 debaters\./, 'capped at the number of debaters');
  const bad = load({ on: true, replies: [{ status: 200, body: ROUND }, { status: 200, body: { ok: true, sentCount: '2', sentTo: ['stu_ana', 'stu_cy', 'stu_di'] } }] });
  bad.T.openSlotSheet(); bad.T.slot.code = 'KQXWMRTZ'; await bad.T.slotOpenRound(); await bad.T.slotSend();
  assert.match(bad.card(), /Sent to 3 of 4 debaters\./, 'a non-integer sentCount falls back to sentTo');
});

// A practice round may come without a ballot count: null means "not given". Opens a round, sends, and returns both cards.
async function openAndSend(openCounts, reply) {
  const { T, card, calls } = load({ on: true, replies: [{ status: 200, body: { ...ROUND, ...openCounts } }, { status: 200, body: { ok: true, ...reply } }] });
  T.openSlotSheet(); T.slot.code = 'KQXWMRTZ'; await T.slotOpenRound();
  const opened = card(); await T.slotSend();
  return { opened, sent: card(), calls };
}
const NO_COUNT = /data-slot-count|debaters get this ballot|\d+ of \d+|\bnull\b/;

// Why: a judge who reads "0 of 4 debaters get this ballot" may not send a ballot that does reach a debater.
test('a null ballotCount at Open: the sheet gives no count, and the judge can still score and send', async () => {
  const { opened, calls } = await openAndSend({ ballotCount: null, debaterCount: 4 }, { sentCount: null });
  assert.doesNotMatch(opened, NO_COUNT);
  for (const n of ['Ana Aff', 'Ben Aff', 'Cy Neg', 'Di Neg']) assert.match(opened, new RegExp(n), 'names still shown to score');
  assert.match(opened, /data-slot="send">Send to both sides</);
  assert.equal(calls.length, 2, 'the ballot was sent');
});

// Why: "Sent to 0 debaters" would make a judge think that the ballot was lost, and send it again or by hand.
test('a null sentCount at Send: the message says only "Ballot sent.", also when Open gave a count or the reply has a list', async () => {
  for (const open of [{ ballotCount: null }, { ballotCount: 1, debaterCount: 4 }, {}]) for (const extra of [{}, { sentTo: [] }, { sentTo: ['stu_ana'] }]) {
    const { sent } = await openAndSend(open, { sentCount: null, ...extra });
    assert.match(sent, /<p role="status">Ballot sent\.<\/p>/);
    assert.doesNotMatch(sent, NO_COUNT);
    assert.doesNotMatch(sent, /Sent to|Ana Aff|stu_/);
  }
});

// Why: a real 0 is true news (nobody gets the ballot); a judge who does not see it thinks that the ballot arrived.
test('0 as a number still shows as 0, at Open and at Send', async () => {
  const { opened, sent } = await openAndSend({ ballotCount: 0, debaterCount: 4 }, { sentCount: 0 });
  assert.match(opened, /<p data-slot-count>0 of 4 debaters get this ballot\.<\/p>/);
  assert.match(sent, /<p role="status">Sent to 0 of 4 debaters\.<\/p>/);
});

// Why: an older server sends no count fields; its judges must keep the count that they have today.
test('absent count fields keep the fallback: the lists are counted', async () => {
  const { opened, sent } = await openAndSend({}, { sentTo: ['stu_ana', 'stu_cy', 'stu_di'] });
  assert.match(opened, /<p data-slot-count>3 of 4 debaters get this ballot\.<\/p>/);
  assert.match(sent, /<p role="status">Sent to 3 of 4 debaters\.<\/p>/);
});

// Why: the server now decides per team; a team it marks practiceSend gets the send button on the real site too.
test('per-team switch: shown on a non-test host when the profile marks the round\'s team practiceSend', async () => {
  const { T, doc, calls, dlg, card } = load({ profile: teamProfile(NORTH_ON), replies: [{ status: 200, body: ROUND }] });
  T.renderPracticeSlot();
  assert.equal(doc.getElementById('b-save').next, doc.getElementById('slot-btn'), 'after Save to History');
  assert.equal(doc.getElementById('slot-btn').textContent, 'Send to students');
  T.openSlotSheet();
  assert.equal(dlg.opened, 1);
  assert.match(card(), /Judging for North High/);
  T.slot.code = 'KQXWMRTZ'; await T.slotOpenRound();
  assert.equal(calls.length, 1); assert.deepEqual(calls[0].body, { programId: 'prog_north', code: 'KQXWMRTZ' });
  assert.match(card(), /Both sides see your reason for decision\./);
});

// Why: fail closed; any doubt about the team's switch must keep the button off and send nothing.
test('per-team switch: hidden when false, missing, on for another team only, signed out, or no fresh profile', () => {
  const { cachedProfile } = createRequire(import.meta.url)('./logic.js');
  const cases = {
    false: teamProfile(NORTH_OFF),
    missing: teamProfile({ id: 'prog_north', name: 'North High', role: 'judge' }),
    'not exactly true': teamProfile({ ...NORTH_OFF, practiceSend: 'true' }),
    'another team only': teamProfile(NORTH_OFF, SOUTH_ON),
    'team not in the list': teamProfile(SOUTH_ON),
    'profile call failed: only the cached copy': cachedProfile(teamProfile(NORTH_ON)),
    'signed out': null,
  };
  for (const [why, profile] of Object.entries(cases)) {
    const { T, doc, calls, dlg } = load({ profile });
    T.renderPracticeSlot(); T.openSlotSheet();
    assert.equal(doc.getElementById('slot-btn'), null, why);
    assert.equal(doc.getElementById('slot-sheet'), null, why);
    assert.equal(dlg.opened, 0, why); assert.equal(calls.length, 0, why);
  }
  const none = load({ profile: teamProfile(NORTH_ON), programId: null }); none.T.renderPracticeSlot();
  assert.equal(none.doc.getElementById('slot-btn'), null, 'judging for no team');
});

// Why: the test site keeps working exactly as before, whatever the server's per-team field says.
test('per-team switch: the test host still shows the button with practiceSend false or missing', () => {
  for (const profile of [PROFILE, teamProfile(NORTH_OFF)]) {
    const { T, doc } = load({ on: true, profile }); T.renderPracticeSlot();
    assert.equal(doc.getElementById('slot-btn').textContent, 'Send to students');
  }
});

// Why: the Just me line explains a missing send button, so it must show only where the sheet could show for a team.
test('per-team switch: the Just me line follows the same rule and names only a team that may send', () => {
  const LINE = (team) => 'This round is set to Just me, so it cannot go to a team. Start a new round and choose Judging for ' + team + ' before the first speech.';
  const just = (profile, extra = {}) => { const p = load({ profile, programId: null, locked: true, ...extra }); p.T.renderPracticeSlot(); return p.doc.getElementById('slot-justme'); };
  assert.equal(just(teamProfile(NORTH_ON)).textContent, LINE('North High'), 'non-test host, team on');
  assert.equal(just(teamProfile(NORTH_OFF, SOUTH_ON)).textContent, LINE('South High'), 'names the one team that may send');
  assert.equal(just(teamProfile(NORTH_ON, SOUTH_ON)).textContent, LINE('a team'), 'two teams may send: no name');
  assert.equal(just(teamProfile(NORTH_OFF)), null, 'false');
  assert.equal(just(teamProfile({ id: 'prog_north', name: 'North High', role: 'judge' })), null, 'missing');
  assert.equal(just(null), null, 'signed out');
  assert.equal(just(teamProfile(NORTH_ON), { locked: false }), null, 'before the first speech');
  assert.equal(just(teamProfile(NORTH_OFF, SOUTH_ON), { on: true }).textContent, LINE('a team'), 'test host: every team, as before');
});

// Why: when a fresh profile turns the team off or the judge signs out, the button must go and an open sheet must call nothing.
test('per-team switch: a later profile without the switch removes the button, and an open sheet sends nothing', async () => {
  for (const next of [teamProfile(NORTH_OFF), null]) {
    const { T, ctx, doc, calls, dlg } = load({ profile: teamProfile(NORTH_ON), replies: [{ status: 200, body: ROUND }] });
    T.renderPracticeSlot(); T.openSlotSheet();
    assert.ok(doc.getElementById('slot-btn'));
    ctx.acctProfile = next; T.renderPracticeSlot();
    assert.equal(doc.getElementById('slot-btn'), null, 'button removed');
    T.slot.code = 'KQXWMRTZ'; await T.slotOpenRound(); await T.slotSend();
    assert.equal(calls.length, 0, 'nothing called'); assert.equal(dlg.closed >= 1, true, 'sheet closed');
  }
});

// Why: the fail-closed start depends on the page reading its device copy through cachedProfile, not parseProfile.
test('per-team switch: the page starts from the cached profile with the switch off', () => {
  const acct = readFileSync(new URL('./js/account.js', import.meta.url), 'utf8');
  assert.match(acct, /let acctProfile = L\.cachedProfile\(store\.get\(PROFILE_CACHE, null\)\);/);
});

// Why: a judge who pastes a whole line or a link must get the 8-character code out of it, not a cut value or a wasted try.
test('the round code box takes a pasted line and finds the one code in it', () => {
  const { T } = load({ on: true });
  const cases = [
    ['KQXWMRTZ', 'KQXWMRTZ'],
    ['Round code: KQXWMRTZ', 'KQXWMRTZ'],
    ['https://example.test/r/KQXWMRTZ', 'KQXWMRTZ'],
    ['https://example.test/open?code=KQXWMRTZ&from=round', 'KQXWMRTZ'],
    ['  KQXWMRTZ \n', 'KQXWMRTZ'],
    ['kqxwmrtz', 'KQXWMRTZ'],
    ['Round code: kqxw-mrtz', 'KQXWMRTZ'],
    ['KQXW MRTZ', 'KQXWMRTZ'],
    ['KQXWMRTZ, again: KQXWMRTZ', 'KQXWMRTZ'], // the same code twice is one code
    ['Codes: KQXWMRTZ and HJ7P4WXN', ''],
    ['KQXW MRTZ HJ7P', ''], // two ways to join: no guess
    ['Round code: none yet', ''],
    ['ROUNDCODE', ''],
    ['ABCD1234', ''], // 1 and I are not code characters
    ['KQXW--MRTZ', ''],
    ['ABC', ''],
    ['', ''],
  ];
  for (const [text, want] of cases) assert.equal(T.slotCodeFrom(text), want, JSON.stringify(text));
  assert.match(SRC, /data-slot-code maxlength="2000"/, 'the box no longer cuts a pasted line or a long link');
});

// Why: the open call must send only the found code, and two codes or none must keep the old message and send nothing.
test('open sends the code found in a pasted line; two codes or none send nothing', async () => {
  const one = load({ on: true, replies: [{ status: 200, body: ROUND }] });
  one.T.openSlotSheet(); one.T.slot.code = 'Round code: https://example.test/r/kqxw-mrtz\n'; await one.T.slotOpenRound();
  assert.equal(one.calls.length, 1); assert.deepEqual(one.calls[0].body, { programId: 'prog_north', code: 'KQXWMRTZ' });
  assert.equal(one.T.slot.code, 'KQXWMRTZ');
  for (const text of ['KQXWMRTZ HJ7P4WXN', 'Round code: none yet']) {
    const { T, calls, card } = load({ on: true });
    T.openSlotSheet(); T.slot.code = text; await T.slotOpenRound();
    assert.equal(calls.length, 0, text); assert.match(card(), /The round code has 8 characters\./);
  }
});

// Why: a pasted line shows the judge the code that will be used, in the box itself; with no single code it stays as typed.
test('pasting a line into the box replaces it with the code', () => {
  const { T, doc } = load({ on: true });
  T.openSlotSheet();
  const box = { value: 'Round code: KQXWMRTZ', closest: (s) => s === '#slot-card' ? {} : null, matches: (s) => s === '[data-slot-code]' };
  for (const fn of doc.listeners.input) fn({ target: box });
  assert.equal(box.value, 'KQXWMRTZ'); assert.equal(T.slot.code, 'KQXWMRTZ');
  const two = { ...box, value: 'KQXWMRTZ HJ7P4WXN' };
  for (const fn of doc.listeners.input) fn({ target: two });
  assert.equal(two.value, 'KQXWMRTZ HJ7P4WXN', 'two codes: left as typed');
});

// Why: 8 characters that are not all code characters must reach the server as before, not get a false "has 8 characters".
test('an 8-character entry with a non-code character is sent as typed and gets the server message', async () => {
  const { T, calls, card } = load({ on: true, replies: [{ status: 404, body: { error: 'no_such_round' } }] });
  T.openSlotSheet(); T.slot.code = ' KQXW0RTZ '; await T.slotOpenRound();
  assert.equal(calls.length, 1); assert.deepEqual(calls[0].body, { programId: 'prog_north', code: 'KQXW0RTZ' });
  assert.match(card(), /No round has that code/); assert.doesNotMatch(card(), /The round code has 8 characters/);
});

// Why: a student who left the team comes back with a null id; drawn as "null" with a points box, or sent in the ballot, it misleads the judge and the server.
test('a student who left the team (id null) is one plain line, with no points or themes, and is never in the ballot or the prefill', async () => {
  const ballot = { winner: 'aff', rfd: 'Aff won.', affFb: '', negFb: '', pts: { '1A': 27, '2A': 28.5, '1N': 28, '2N': 29 } };
  const round = { ...ROUND, aff: [{ id: null, name: null, getsBallot: false }, ROUND.aff[0]] };
  const { T, calls, card } = load({ on: true, ballot, names: { aff: { d2: 'Ana Aff' } },
    replies: [{ status: 200, body: round }, { status: 200, body: { ok: true, sentCount: 3 } }] });
  T.openSlotSheet(); T.slot.code = 'KQXWMRTZ'; await T.slotOpenRound();
  const aff = card().split('<legend>Aff</legend>')[1].split('</fieldset>')[0];
  assert.ok(aff.startsWith('<p class="mt-2">No longer on the team</p><div class="mt-2" data-slot-student="stu_ana">'), aff);
  assert.doesNotMatch(card(), /null/, 'no "null" anywhere on the sheet');
  assert.equal((card().match(/data-slot-pts=/g) || []).length, 3, 'a points box for each student still on the team only');
  assert.equal((card().match(/data-slot-student=/g) || []).length, 3);
  assert.match(card(), /<p data-slot-count>3 of 4 debaters get this ballot\.<\/p>/, 'the count line is unchanged');
  assert.match(card(), /<p class="muted">Both sides see your reason for decision\.<\/p>/);
  // The prefill skips the entry: the one unnamed aff speaker (1A) is not guessed onto it, and nothing is kept under it.
  assert.deepEqual(plain(T.slot.pts), { stu_ana: '28.5', stu_cy: '28', stu_di: '29' });
  assert.deepEqual(plain(T.slot.from), { stu_ana: '2A', stu_cy: '1N', stu_di: '2N' });
  // Even with values kept under it, the ballot body leaves it out.
  T.slot.pts[null] = '25'; T.slot.themes[null] = ['strong'];
  T.slotToggleTheme('stu_ana', 'strong');
  const body = T.slotBallot().body;
  assert.deepEqual(plain(body.points), { stu_ana: 28.5, stu_cy: 28, stu_di: 29 });
  assert.deepEqual(plain(body.themes), { stu_ana: ['strong'] });
  await T.slotSend();
  for (const key of ['points', 'themes']) assert.ok(!Object.keys(calls[1].body[key]).includes('null'), key + ' has no "null" key');
  assert.doesNotMatch(JSON.stringify(calls[1].body), /null/, 'no null id in what is sent');
  assert.match(card(), /Sent to 3 of 4 debaters\./);
});

// Why: a student who left the team still counts in the room size but never gets the ballot, with or without the server's counts.
test('the count line keeps the room size and never counts a student who left the team as getting the ballot', async () => {
  const left = { id: 'round_b', aff: [{ id: null, name: null, getsBallot: true }, { id: 'stu_ana', name: 'Ana Aff', getsBallot: true }], neg: [{ id: 'stu_cy', name: 'Cy Neg', getsBallot: true }] };
  const withCounts = { ...left, debaterCount: 3, ballotCount: 2 };
  assert.deepEqual(plain(load().T.slotBallotCount(withCounts)), { n: 2, of: 3 }, 'server counts');
  assert.deepEqual(plain(load().T.slotBallotCount(left)), { n: 2, of: 3 }, 'fallback: room size counts every entry, the ballot count skips the null id');
  for (const body of [withCounts, left]) {
    const { T, card } = load({ on: true, replies: [{ status: 200, body }] });
    T.openSlotSheet(); T.slot.code = 'KQXWMRTZ'; await T.slotOpenRound();
    assert.match(card(), /<p data-slot-count>2 of 3 debaters get this ballot\.<\/p>/, 'debaterCount' in body ? 'with counts' : 'without counts');
  }
});
