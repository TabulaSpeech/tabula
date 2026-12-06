import test from 'node:test';
import assert from 'node:assert/strict';
import { practiceCall, accountChanged, createPracticeFeedbackScreen, PRACTICE_BASE } from './js/practice-feedback.js';

const ACCOUNT = 'coach_1234', PROGRAM = 'program_1234', STUDENT = 'student_1234';
// CHANGED 2026-12-06 because saved drafts moved to a neutral key prefix. Old line: const BASE_KEY = 'tabulaEvents.programPractice.v1.' + ACCOUNT + '.' + PROGRAM + '.' + STUDENT + '.none';
const BASE_KEY = 'tabulaEvents.practiceFeedback.v1.' + ACCOUNT + '.' + PROGRAM + '.' + STUDENT + '.none';
const ROSTER = { students: [{ id: STUDENT, name: 'Synthetic student', practiceBallots: true }], season: { id: 'season_1234' },
  retention: { policyVersion: 1, accessEndsAt: Date.UTC(2027, 5, 15), purgeBy: Date.UTC(2027, 6, 15), previewToken: 'synthetic-preview' } };
const reply = (status, data) => ({ ok: status >= 200 && status < 300, status, json: async () => data });
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };

// A stand-in for the screen element: every selector returns a stub that keeps the handlers render() attaches.
function fakeEl() {
  const nodes = new Map();
  let html = '';
  const node = (q) => {
    if (!nodes.has(q)) nodes.set(q, { hidden: true, disabled: false, textContent: '', innerHTML: '', className: '', focus() {}, querySelector: () => null,
      elements: { worked: { value: '' }, improve: { value: '' }, nextTask: { value: '' } } });
    return nodes.get(q);
  };
  return { get innerHTML() { return html; }, set innerHTML(v) { html = v; nodes.clear(); }, querySelector: node };
}
function fakeStore(seed = {}) {
  const memory = new Map(Object.entries(seed).map(([k, v]) => [k, structuredClone(v)]));
  return { memory, get: (k, d) => (memory.has(k) ? structuredClone(memory.get(k)) : d), set: (k, v) => { memory.set(k, structuredClone(v)); return true; }, del: (k) => { memory.delete(k); return true; } };
}
// route(path, init, calls) may return a reply; otherwise the service answers like a healthy team service.
function harness({ route, seed, me = () => reply(200, { id: ACCOUNT }) } = {}) {
  const calls = [];
  const fetch = async (url, init) => {
    const path = url.replace('/api/v1', '');
    calls.push({ path, method: init.method, headers: { ...init.headers }, body: init.body });
    const custom = route && await route(path, init, calls);
    if (custom) return custom;
    if (path === '/me') return me();
    if (path === '/me/profile') return reply(200, { programs: [{ id: PROGRAM, name: 'Synthetic school', role: 'coach' }] });
    if (path.endsWith('/practice-feedback/students')) return reply(200, ROSTER);
    if (path.endsWith('/practice-feedback') && init.method === 'POST') return reply(201, { id: 'feedback_1234', taskId: 'followup_1234', studentId: STUDENT });
    return reply(404, {});
  };
  const el = fakeEl(), store = fakeStore(seed);
  globalThis.location = { hash: '#/practice-feedback?team=' + PROGRAM + '&student=' + STUDENT, hostname: 'localhost' };
  const screen = createPracticeFeedbackScreen({ el, store, fetch, rooms: () => [], now: () => Date.now() });
  const fill = () => {
    const form = el.querySelector('#practice-form');
    form.elements.worked.value = 'Clear opening.'; form.elements.improve.value = 'Pause first.'; form.elements.nextTask.value = 'Repeat the opening.';
    form.oninput();
  };
  const review = async () => { el.querySelector('#practice-form').onsubmit({ preventDefault() {} }); await settle(); };
  const sendNow = async () => { await el.querySelector('#practice-send').onclick(); await settle(); };
  return { calls, el, store, screen, fill, review, sendNow, team: () => calls.filter((c) => c.path !== '/me') };
}

// Why: if a team call goes out without the account id, the service cannot tell a coach's request from another account's cookie, so a judge's feedback could land under the wrong account.
test('every team call carries the account id from GET /me, and GET /me carries none', async () => {
  const h = harness();
  await h.screen.show(); h.fill(); await h.review(); await h.sendNow();
  assert.equal(h.calls[0].path, '/me', 'the account is asked for before any team call');
  assert.equal('x-tabula-account' in h.calls[0].headers, false);
  const team = h.team();
  assert.deepEqual(team.map((c) => c.path), ['/me/profile', PRACTICE_BASE + PROGRAM + '/practice-feedback/students', PRACTICE_BASE + PROGRAM + '/practice-feedback/students', PRACTICE_BASE + PROGRAM + '/practice-feedback']);
  for (const c of team) assert.equal(c.headers['x-tabula-account'], ACCOUNT, c.path);
  assert.match(h.el.innerHTML, /Sent\./);
});

// Why: a retry after a lost reply must name the same account as the first try, or the service could refuse or misfile the one feedback the coach already sent.
test('a retry of the same send repeats the same account id and the same bytes', async () => {
  let posts = 0;
  const h = harness({ route: (path, init) => { if (init.method === 'POST' && ++posts === 1) throw new Error('lost reply'); } });
  await h.screen.show(); h.fill(); await h.review(); await h.sendNow();
  assert.match(h.el.querySelector('#practice-status').textContent, /Delivery was not confirmed/);
  await h.review(); await h.sendNow();
  const sent = h.calls.filter((c) => c.method === 'POST');
  assert.equal(sent.length, 2);
  assert.equal(sent[0].headers['x-tabula-account'], ACCOUNT);
  assert.equal(sent[1].headers['x-tabula-account'], ACCOUNT);
  assert.equal(sent[0].body, sent[1].body);
  assert.equal(h.calls.filter((c) => c.path === '/me').length, 1, 'the id is kept for the session, not re-fetched for the retry');
});

// Why: after the coach signs in as someone else, the earlier account's draft and roster must not be shown or re-sent, and the old id must never be retried.
test('409 account_changed on send discards the roster and the draft and does not retry', async () => {
  const h = harness({ route: (path, init) => (init.method === 'POST' ? reply(409, { error: 'account_changed' }) : null) });
  await h.screen.show(); h.fill(); await h.review();
  const attempt = h.store.get(BASE_KEY + '.current', null);
  assert.ok(h.store.memory.has(BASE_KEY + '.' + attempt), 'the draft was on the device before the send');
  const send = h.el.querySelector('#practice-send').onclick;
  await send(); await settle();
  assert.equal(h.store.memory.has(BASE_KEY + '.' + attempt), false, 'the draft is gone from the device');
  assert.equal(h.store.memory.has(BASE_KEY + '.current'), false);
  assert.match(h.el.innerHTML, /You signed in with a different account\. Start again\./);
  assert.doesNotMatch(h.el.innerHTML, /Synthetic student|Clear opening/, 'no roster name or draft text stays on screen');
  const before = h.calls.length;
  await send(); await settle();
  assert.equal(h.calls.length, before, 'the old send cannot be fired again');
  assert.equal(h.calls.filter((c) => c.method === 'POST').length, 1);
});

// Why: a roster read refused for a changed account must also drop that account's saved draft, or the next person on the device could reopen it.
test('409 account_changed while opening or reviewing discards that account’s draft', async () => {
  const seed = { [BASE_KEY + '.current']: 'practice_1234', [BASE_KEY + '.practice_1234']: { eventId: 'practice_1234', roomId: 'practice_5678', worked: 'Old text', improve: 'x', nextTask: 'y' } };
  const opening = harness({ seed, route: (path) => (path.endsWith('/students') ? reply(409, { error: 'account_changed' }) : null) });
  await opening.screen.show();
  assert.equal(opening.store.memory.size, 0);
  assert.match(opening.el.innerHTML, /different account/);
  let reads = 0;
  const reviewing = harness({ seed, route: (path) => (path.endsWith('/students') && ++reads === 2 ? reply(409, { error: 'account_changed' }) : null) });
  await reviewing.screen.show(); reviewing.fill(); await reviewing.review();
  assert.equal(reviewing.store.memory.size, 0);
  assert.match(reviewing.el.innerHTML, /different account/);
  assert.equal(reviewing.calls.filter((c) => c.method === 'POST').length, 0);
});

// Why: without a known account id the client would have to guess or omit it, and a coach's request could be filed against the wrong account.
test('no team call and no header when GET /me fails or names no valid account', async () => {
  for (const me of [() => reply(401, {}), () => reply(200, {}), () => reply(200, { id: 'x' }), () => { throw new Error('offline'); }]) {
    const h = harness({ me });
    await h.screen.show();
    assert.deepEqual(h.calls.map((c) => c.path), ['/me']);
    assert.equal('x-tabula-account' in h.calls[0].headers, false);
    assert.match(h.el.innerHTML, /role="alert"/);
  }
});

// Why: the transport itself must refuse a team call with no valid account id, so no future caller can send one by mistake.
test('transport refuses a team call without a valid account id and never invents one', async () => {
  for (const account of [null, undefined, '', 'bad', 'x'.repeat(65)]) {
    let called = 0;
    const r = await practiceCall('/me/profile', null, async () => { called++; return reply(200, {}); }, account);
    assert.equal(called, 0);
    assert.equal(r.ok, false);
  }
  let headers;
  await practiceCall('/me', null, async (url, init) => { headers = init.headers; return reply(200, { id: ACCOUNT }); });
  assert.deepEqual(headers, {});
  assert.equal(accountChanged({ status: 409, data: { error: 'account_changed' } }), true);
  assert.equal(accountChanged({ status: 409, data: { error: 'idempotency_conflict' } }), false);
});

// Why: a coach who signs in on a shared device must never see, edit or send another account's saved feedback, and that account's older attempts must come back only when the same account signs in again.
test('saved drafts are keyed by account id: another account never sees them, and the same account gets them back', async () => {
  const other = 'coach_5678';
  // CHANGED 2026-12-06 because saved drafts moved to a neutral key prefix. Old line: const otherBase = 'tabulaEvents.programPractice.v1.' + other + '.' + PROGRAM + '.' + STUDENT + '.none';
  const otherBase = 'tabulaEvents.practiceFeedback.v1.' + other + '.' + PROGRAM + '.' + STUDENT + '.none';
  const seed = { [BASE_KEY + '.current']: 'practice_1234', [BASE_KEY + '.practice_1234']: { eventId: 'practice_1234', roomId: 'practice_5678', worked: 'First account text', improve: 'x', nextTask: 'y' } };
  const h = harness({ seed, me: () => reply(200, { id: other }) });
  await h.screen.show();
  assert.doesNotMatch(h.el.innerHTML, /First account text/);
  assert.match(h.el.innerHTML, /<textarea id="practice-worked"[^>]*><\/textarea>/, 'the signed-in account starts with an empty draft');
  assert.deepEqual(h.store.get(BASE_KEY + '.practice_1234', null), seed[BASE_KEY + '.practice_1234'], 'the earlier account’s attempt stays on the device, untouched');
  assert.equal(h.store.get(BASE_KEY + '.current', null), 'practice_1234');
  const mine = h.store.get(otherBase + '.current', null);
  assert.ok(h.store.memory.has(otherBase + '.' + mine), 'the new draft is saved under the signed-in account id');
  for (const k of h.store.memory.keys()) assert.ok(k.startsWith(BASE_KEY + '.') || k.startsWith(otherBase + '.'), k);
  // A link that names the first account's attempt still does not open it for another account.
  globalThis.location.hash += '&attempt=practice_1234';
  await h.screen.show();
  assert.doesNotMatch(h.el.innerHTML, /First account text/);
  const back = harness({ seed: Object.fromEntries(h.store.memory) });
  await back.screen.show();
  assert.match(back.el.innerHTML, /First account text/, 'the same account sees its own attempt again');
});

// Why: a refused call for one attempt must not hide or delete a different saved attempt of the same account, or a coach could lose feedback they never chose to discard.
test('409 account_changed on an attempt opened by link leaves the account’s other attempt and its pointer in place', async () => {
  const kept = { eventId: 'practice_9999', roomId: 'practice_8888', worked: 'Other attempt', improve: 'x', nextTask: 'y' };
  const seed = { [BASE_KEY + '.current']: 'practice_9999', [BASE_KEY + '.practice_9999']: kept,
    [BASE_KEY + '.practice_1234']: { eventId: 'practice_1234', roomId: 'practice_5678', worked: 'Linked attempt', improve: 'x', nextTask: 'y' } };
  const h = harness({ seed, route: (path) => (path.endsWith('/students') ? reply(409, { error: 'account_changed' }) : null) });
  globalThis.location.hash += '&attempt=practice_1234';
  await h.screen.show();
  assert.equal(h.store.memory.has(BASE_KEY + '.practice_1234'), false, 'the attempt the refused call used is discarded');
  assert.deepEqual(h.store.get(BASE_KEY + '.practice_9999', null), kept);
  assert.equal(h.store.get(BASE_KEY + '.current', null), 'practice_9999');
  assert.match(h.el.innerHTML, /different account/);
});

// Why: a coach at a school without team saving must see a calm, true message, not a sign-in or permission error.
test('403 team_data_not_enabled on the roster shows the calm team saving message', async () => {
  const h = harness({ route: (path) => (path.endsWith('/students') ? reply(403, { error: 'team_data_not_enabled' }) : null) });
  await h.screen.show();
  // CHANGED 2026-12-06 because all team-saving answers now share one plain text. Old line: assert.match(h.el.innerHTML, /Team saving is not available yet\./);
  assert.match(h.el.innerHTML, /Saving to your team is off\. You can still practice here\./);
  assert.doesNotMatch(h.el.innerHTML, /Sign in|Only an authorized coach|could not verify/);
});

// Why: the older 503 team_data_off answer must keep showing the same calm message while the service moves to the new code.
test('503 team_data_off on the roster shows the same calm team saving message', async () => {
  const h = harness({ route: (path) => (path.endsWith('/students') ? reply(503, { error: 'team_data_off' }) : null) });
  await h.screen.show();
  // CHANGED 2026-12-06 because all team-saving answers now share one plain text. Old line: assert.match(h.el.innerHTML, /Team saving is not available yet\./);
  assert.match(h.el.innerHTML, /Saving to your team is off\. You can still practice here\./);
  assert.doesNotMatch(h.el.innerHTML, /Sign in|Only an authorized coach|could not verify/);
});

// Why: the same school can turn team saving off between opening and sending, and the review step must give the same calm message, not a retry prompt.
test('403 team_data_not_enabled on the review roster read shows the same calm message', async () => {
  let reads = 0;
  const h = harness({ route: (path) => (path.endsWith('/students') && ++reads === 2 ? reply(403, { error: 'team_data_not_enabled' }) : null) });
  await h.screen.show(); h.fill(); await h.review();
  // CHANGED 2026-12-06 because all team-saving answers now share one plain text. Old line: assert.match(h.el.querySelector('#practice-status').textContent, /Team saving is not available yet\./);
  assert.match(h.el.querySelector('#practice-status').textContent, /Saving to your team is off\. You can still practice here\./);
  assert.equal(h.calls.filter((c) => c.method === 'POST').length, 0);
});

// Why: if the send itself is refused because team saving is not switched on, the coach must see the calm message and keep the draft.
test('403 team_data_not_enabled on send shows the same calm message', async () => {
  const h = harness({ route: (path, init) => (init.method === 'POST' ? reply(403, { error: 'team_data_not_enabled' }) : null) });
  await h.screen.show(); h.fill(); await h.review(); await h.sendNow();
  // CHANGED 2026-12-06 because all team-saving answers now share one plain text. Old line: assert.match(h.el.querySelector('#practice-status').textContent, /Team saving is not available yet\./);
  assert.match(h.el.querySelector('#practice-status').textContent, /Saving to your team is off\. You can still practice here\./);
});

// Why: a draft saved before the key rename must still open, or a coach loses feedback written on this device.
test('a draft saved under the old key prefix opens and moves to the new prefix', async () => {
  const OLD_BASE = 'tabulaEvents.programPractice.v1.' + ACCOUNT + '.' + PROGRAM + '.' + STUDENT + '.none';
  const saved = { eventId: 'practice_old1234', roomId: 'practice_room1234', worked: 'Kept opening.', improve: '', nextTask: '' };
  const h = harness({ seed: { [OLD_BASE + '.current']: saved.eventId, [OLD_BASE + '.' + saved.eventId]: saved } });
  await h.screen.show();
  assert.match(h.el.innerHTML, /Kept opening\./);
  assert.equal(h.store.memory.get(BASE_KEY + '.current'), saved.eventId);
  assert.deepEqual(h.store.memory.get(BASE_KEY + '.' + saved.eventId), saved);
  assert.equal([...h.store.memory.keys()].some((k) => k.startsWith('tabulaEvents.programPractice.v1.')), false);
});

// Why: a draft still under the old key prefix must also be dropped when the account changes, or the next person on the device could reopen it.
test('409 account_changed while opening discards a draft saved under the old key prefix', async () => {
  const OLD_BASE = 'tabulaEvents.programPractice.v1.' + ACCOUNT + '.' + PROGRAM + '.' + STUDENT + '.none';
  const seed = { [OLD_BASE + '.current']: 'practice_1234', [OLD_BASE + '.practice_1234']: { eventId: 'practice_1234', roomId: 'practice_5678', worked: 'Old text', improve: 'x', nextTask: 'y' } };
  const h = harness({ seed, route: (path) => (path.endsWith('/students') ? reply(409, { error: 'account_changed' }) : null) });
  await h.screen.show();
  assert.equal(h.store.memory.size, 0);
  assert.match(h.el.innerHTML, /different account/);
});

// Why: the student page link must come only from the server, so a sent screen never points at a guessed or unsafe address.
test('after a send, the student page link shows only for an https address from the roster', async () => {
  const cases = [['https://example.test/student/1', true], [undefined, false], ['http://example.test/student/1', false], ['javascript:alert(1)', false]];
  for (const [url, shown] of cases) {
    const roster = { ...ROSTER, students: [{ ...ROSTER.students[0], ...(url === undefined ? {} : { studentPageUrl: url }) }] };
    const h = harness({ route: (path) => (path.endsWith('/practice-feedback/students') ? reply(200, roster) : null) });
    await h.screen.show(); h.fill(); await h.review(); await h.sendNow();
    assert.match(h.el.innerHTML, /id="practice-new"/, 'the sent state is drawn');
    assert.equal(/Open Synthetic student’s page/.test(h.el.innerHTML), shown, String(url));
    if (shown) assert.match(h.el.innerHTML, /href="https:\/\/example\.test\/student\/1"/);
    else assert.doesNotMatch(h.el.innerHTML, /<a [^>]*href="(?!#)/, 'no outside link');
  }
});
