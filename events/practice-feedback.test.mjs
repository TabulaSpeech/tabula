import test from 'node:test';
import assert from 'node:assert/strict';
import { practiceParams, practiceHash, feedbackPayload, feedbackReady, practiceCall, practiceRetention, PRACTICE_BASE } from './js/practice-feedback.js';
import { parseRoute } from './js/routes.js';

const p = { program: 'program_1234', student: 'student_1234', task: null, attempt: null };
const d = { eventId: 'practice_1234', roomId: 'round_1234', worked: 'Clear opening', improve: 'Slow down', nextTask: 'Repeat the opening', privateNote: 'PRIVATE' };
// Why: sending needs a real destination cleanup schedule, rather than an invented keep period.
test('retention preview names the service date and preserves earlier school limits', () => {
  assert.equal(practiceRetention(null), null);
  assert.equal(practiceRetention({ id: 'season_1234' }), null);
  assert.equal(practiceRetention({ cleanupAt: Infinity }), null);
  const text = practiceRetention({ cleanupAt: Date.UTC(2027, 6, 15) });
  assert.match(text, /2027/);
  assert.match(text, /Earlier school, removal, or deletion rules may apply/);
});
// Why: a coach must see the access cutoff separately from final disposal before approving a saved copy.
test('approved retention preview names both service deadlines', () => {
  const proof = { accessEndsAt: Date.UTC(2027, 2, 15), purgeBy: Date.UTC(2027, 3, 14), policyVersion: 1, previewToken: 'sealed-preview' };
  const text = practiceRetention(proof);
  assert.match(text, /Normal access ends by/);
  assert.match(text, /Final deletion is due by/);
  assert.match(text, /Earlier school, removal, or deletion rules may apply/);
  assert.equal(text.includes(proof.previewToken), false);
  const payload = feedbackPayload(d, p, proof);
  assert.deepEqual(payload.retention, proof);
  assert.notEqual(payload.retention, proof);
  assert.equal('privateNote' in payload, false);
});
// Why: an account must be identified by a validated ID, not a speaker name or a forwarded display label.
test('practice launch keeps only validated opaque context', () => {
  assert.deepEqual(practiceParams(practiceHash(p)), p);
  assert.equal(parseRoute(practiceHash(p)).screen, 'practice-feedback');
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
  assert.equal((await practiceCall(PRACTICE_BASE + p.program + '/practice-feedback', d, async () => { throw new Error('offline'); })).ok, false);
  let request;
  const r = await practiceCall(PRACTICE_BASE + p.program + '/practice-feedback', d, async (...args) => { request = args; return { ok: true, status: 201, json: async () => ({ id: 'saved' }) }; });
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
    assert.match(html, /Programs practice is not available in the sample/);
    assert.equal(createPracticeFeedbackLink().footHtml({ practiceFeedback: p }), '');
  } finally {
    if (original) Object.defineProperty(globalThis, 'TabulaDemo', original);
    else delete globalThis.TabulaDemo;
  }
});

// Why: links and bookmarks made before the rename must open the same practice for one release.
test('old and new practice hashes parse to the same screen and params', () => {
  const full = { program: 'program_1234', student: 'student_1234', task: 'task_12345', attempt: 'practice_1234' };
  const now = '#/practice-feedback?team=program_1234&student=student_1234&task=task_12345&attempt=practice_1234';
  const old = '#/practice-programs?program=program_1234&student=student_1234&task=task_12345&attempt=practice_1234';
  assert.deepEqual(parseRoute(old), parseRoute(now));
  assert.deepEqual(parseRoute(now), { screen: 'practice-feedback', id: null });
  assert.deepEqual(practiceParams(old), practiceParams(now));
  assert.deepEqual(practiceParams(now), full);
  assert.equal(practiceHash(practiceParams(old)), now);
});

// Why: a practice room saved before the rename must still show its way back to the saved feedback.
test('a room saved under the old field still links to the practice', async () => {
  const { createPracticeFeedbackLink } = await import('./js/practice-feedback.js');
  const link = createPracticeFeedbackLink();
  const now = link.footHtml({ practiceFeedback: p });
  assert.match(now, /#\/practice-feedback\?team=program_1234&amp;student=student_1234/);
  assert.equal(link.footHtml({ programsPractice: p }), now);
  assert.equal(link.footHtml({}), '');
});
