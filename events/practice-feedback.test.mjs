import test from 'node:test';
import assert from 'node:assert/strict';
import { practiceParams, practiceHash, takePracticeLink, createPracticeFeedbackLink, feedbackPayload, feedbackReady, practiceCall, practiceRetention, PRACTICE_BASE } from './js/practice-feedback.js';
import { parseRoute } from './js/routes.js';

const p = { program: 'program_1234', student: 'student_1234', task: null, attempt: null };
const d = { eventId: 'practice_1234', roomId: 'round_1234', worked: 'Clear opening', improve: 'Slow down', nextTask: 'Repeat the opening', privateNote: 'PRIVATE' };
// Why: sending needs a real destination cleanup schedule, rather than an invented keep period.
// CHANGED 2026-12-06 because the retention line now gives one plain date. Old line: test('retention preview names the service date and preserves earlier school limits', () => {
test('retention preview names the service date', () => {
  assert.equal(practiceRetention(null), null);
  assert.equal(practiceRetention({ id: 'season_1234' }), null);
  assert.equal(practiceRetention({ cleanupAt: Infinity }), null);
  const text = practiceRetention({ cleanupAt: Date.UTC(2027, 6, 15) });
  assert.match(text, /2027/);
  // CHANGED 2026-12-06 because the season line now reads "Tabula keeps this until {date}." Old line: assert.match(text, /Earlier school, removal, or deletion rules may apply/);
  assert.match(text, /^Tabula keeps this until .*2027\.$/);
});
// CHANGED 2026-12-06 because both retention lines now give one plain date. Old line: // Why: a coach must see the access cutoff separately from final disposal before approving a saved copy.
// Why: a coach must see the date the saved copy is deleted before approving it.
// CHANGED 2026-12-06 because both retention lines now give one plain date. Old line: test('approved retention preview names both service deadlines', () => {
test('approved retention preview names the deletion date', () => {
  const proof = { accessEndsAt: Date.UTC(2027, 2, 15), purgeBy: Date.UTC(2027, 3, 14), policyVersion: 1, previewToken: 'sealed-preview' };
  const text = practiceRetention(proof);
  // CHANGED 2026-12-06 because both retention lines now give one plain date. Old lines: assert.match(text, /Normal access ends by/); assert.match(text, /Final deletion is due by/); assert.match(text, /Earlier school, removal, or deletion rules may apply/);
  assert.match(text, /^Tabula keeps this until .*2027\.$/);
  assert.equal(text, practiceRetention({ cleanupAt: proof.purgeBy }), 'both retention lines read the same for the same date');
  assert.equal(text.includes(proof.previewToken), false);
  const payload = feedbackPayload(d, p, proof);
  assert.deepEqual(payload.retention, proof);
  assert.notEqual(payload.retention, proof);
  assert.equal('privateNote' in payload, false);
});
// Why: an account must be identified by a validated ID, not a speaker name or a forwarded display label.
test('practice launch keeps only validated opaque context', () => {
  assert.deepEqual(practiceParams(practiceHash(p)), p);
  assert.equal(parseRoute(practiceHash(p), { accountOn: true }).screen, 'practice-feedback');
  assert.equal(practiceParams('#/practice-feedback?team=bad&student=bad'), null);
  assert.equal(practiceParams(practiceHash({ ...p, task: '../private' })), null);
});
// Why: private room notes must never be included in the feedback approved for the program.
test('focused payload excludes scratch data and follows field limits', () => {
  assert.deepEqual(feedbackPayload(d, p), { clientEventId: 'practice_1234', studentId: p.student, sourceRoundId: 'round_1234', event: 'oo', purpose: 'practice', worked: d.worked, improve: d.improve, nextTask: d.nextTask });
  assert.equal(feedbackReady(d), true);
  assert.equal(feedbackReady({ ...d, nextTask: 'x'.repeat(201) }), false);
  assert.equal(feedbackReady({ ...d, worked: ' ' }), false);
  assert.equal(feedbackReady({ ...d, improve: 'x'.repeat(3000) }), true);
});
// Why: a lost response must stay unconfirmed so a coach can retry the same request instead of losing feedback.
test('transport distinguishes acknowledgement from lost response and sends CSRF header', async () => {
  let tried = 0;
  assert.equal((await practiceCall(PRACTICE_BASE + p.program + '/practice-feedback', d, async () => { tried++; throw new Error('offline'); }, 'coach_1234')).ok, false);
  assert.equal(tried, 1);
  let request;
  const r = await practiceCall(PRACTICE_BASE + p.program + '/practice-feedback', d, async (...args) => { request = args; return { ok: true, status: 201, json: async () => ({ id: 'saved' }) }; }, 'coach_1234');
  assert.equal(r.ok, true);
  assert.equal(request[1].headers['X-Tabula'], '1');
  assert.equal(request[1].credentials, 'same-origin');
});

// Why: a public sample must never contact the team service or read real practice state.
test('demo refuses practice transport and screen before any data access', async () => {
  const { createPracticeFeedbackScreen, createPracticeFeedbackLink } = await import('./js/practice-feedback.js');
  const original = Object.getOwnPropertyDescriptor(globalThis, 'TabulaDemo');
  Object.defineProperty(globalThis, 'TabulaDemo', { value: { param: 'events' }, configurable: true });
  try {
    let calls = 0;
    const reply = await practiceCall('/me', null, async () => { calls++; throw new Error('must not run'); });
    assert.equal(reply.ok, false);
    assert.equal(calls, 0);
    let html = '';
    const el = { set innerHTML(value) { html = value; }, querySelector() { return {}; } };
    await createPracticeFeedbackScreen({ el }).show();
    assert.match(html, /Practice feedback is not available in the sample/);
    assert.equal(createPracticeFeedbackLink().footHtml({ practiceFeedback: p }), '');
  } finally {
    if (original) Object.defineProperty(globalThis, 'TabulaDemo', original);
    else delete globalThis.TabulaDemo;
  }
});

// Why: a team or student id in the address stays in browser history and shared links, so a coach could leak a student's identity by sharing a screen link.
test('the practice address never carries a team or student id', () => {
  const hash = practiceHash({ ...p, task: 'task_123456', attempt: 'practice_1234' });
  assert.equal(hash, '#/practice-feedback');
  assert.equal(hash.includes('?'), false);
  for (const id of [p.program, p.student, 'task_123456', 'practice_1234']) assert.equal(hash.includes(id), false);
  assert.deepEqual(practiceParams(hash), { ...p, task: 'task_123456', attempt: 'practice_1234' });
  // An old link is read once into this tab; the selection then opens from the plain address.
  assert.deepEqual(practiceParams('#/practice-feedback?team=program_5678&student=student_5678'), { program: 'program_5678', student: 'student_5678', task: null, attempt: null });
  assert.deepEqual(practiceParams('#/practice-feedback'), { program: 'program_5678', student: 'student_5678', task: null, attempt: null });
});

// Why: if an old practice link's ids stayed in the address, a coach who reloads or copies the address would expose a student's id.
test('an old practice link moves its ids into the tab and out of the address', () => {
  const loc = { hash: '#/practice-feedback?team=program_9012&student=student_9012', pathname: '/', search: '?ai=off' };
  const moves = [];
  assert.equal(takePracticeLink(loc, { replaceState: (...args) => moves.push(args[2]) }), true);
  assert.deepEqual(moves, ['/?ai=off#/practice-feedback']);
  assert.deepEqual(practiceParams('#/practice-feedback'), { program: 'program_9012', student: 'student_9012', task: null, attempt: null });
  assert.equal(takePracticeLink({ hash: '#/practice-feedback', pathname: '/', search: '' }, { replaceState: () => assert.fail('no move') }), false);
  assert.equal(takePracticeLink({ hash: '#/history', pathname: '/', search: '' }, { replaceState: () => assert.fail('no move') }), false);
});

// Why: if just showing a practice room stored its student id, a coach could open the wrong student's feedback from a room they only looked at.
test('the room link carries no ids and remembers its selection only when used', () => {
  practiceHash(p);
  const link = createPracticeFeedbackLink();
  const other = { program: 'program_3456', student: 'student_3456', task: null, attempt: null };
  const html = link.footHtml({ practiceFeedback: other });
  assert.match(html, /href="#\/practice-feedback"/);
  assert.equal(html.includes('3456'), false);
  assert.deepEqual(practiceParams('#/practice-feedback'), p);
  let click;
  link.footMounted({ room: () => ({ practiceFeedback: other }), env: { el: { querySelector: () => ({ addEventListener: (type, fn) => { assert.equal(type, 'click'); click = fn; } }) } } });
  click();
  assert.deepEqual(practiceParams('#/practice-feedback'), other);
});
