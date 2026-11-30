// Coach-operated practice feedback. Identity is checked by the service, never supplied by a speaker name.
// State matrix: loading, signed out/refused, unavailable/no season, ready, local save failure,
// preview/cancel, sending, uncertain delivery/retry (frozen bytes), sent. No AI or demo transport is used.
import { escapeHtml as esc } from '../../core/sheets.js';
import { createRoom, findRoom, newId } from './room.js';

const BASE = '/api/v1';
// Server path for this feature; switches to a neutral alias later.
export const PRACTICE_BASE = '/programs/';
const ID = /^[A-Za-z0-9_-]{8,64}$/;
// The team id travels as team=. The old hash named it program= and is still read for one release.
export function practiceParams(hash) {
  const q = new URLSearchParams(String(hash).split('?')[1] || '');
  const program = q.has('team') ? q.get('team') : q.get('program'), student = q.get('student'), task = q.get('task'), attempt = q.get('attempt');
  return ID.test(program || '') && ID.test(student || '') && (!task || ID.test(task)) && (!attempt || ID.test(attempt)) ? { program, student, task, attempt } : null;
}
export function practiceHash(p) {
  const q = new URLSearchParams({ team: p.program, student: p.student });
  if (p.task) q.set('task', p.task);
  if (p.attempt) q.set('attempt', p.attempt);
  return '#/practice-feedback?' + q;
}
export function feedbackPayload(draft, p, retention) {
  const out = { clientEventId: draft.eventId, studentId: p.student, sourceRoundId: draft.roomId, event: 'oo', purpose: 'practice',
    worked: draft.worked.trim(), improve: draft.improve.trim(), nextTask: draft.nextTask.trim() };
  if (p.task) out.sourceTaskId = p.task;
  if (retention) out.retention = { ...retention };
  return out;
}
export const feedbackReady = (d) => ['worked', 'improve', 'nextTask'].every((k) => typeof d[k] === 'string' && d[k].trim().length > 0 && d[k].trim().length <= (k === 'nextTask' ? 200 : 3000));
export function practiceRetention(season) {
  if (season && Number.isFinite(season.accessEndsAt) && Number.isFinite(season.purgeBy)) {
    const format = value => new Date(value).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
    return 'Normal access ends by ' + format(season.accessEndsAt) + '. Final deletion is due by ' + format(season.purgeBy) + '. Earlier school, removal, or deletion rules may apply.';
  }
  if (!season || !Number.isFinite(season.cleanupAt)) return null;
  const date = new Date(season.cleanupAt);
  if (!Number.isFinite(date.getTime())) return null;
  return 'The destination season is scheduled for cleanup by ' + date.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }) + '. Earlier school, removal, or deletion rules may apply.';
}
const ERROR = {
  practice_ballots_off: 'This student’s practice ballots are off. They can turn them on in Who sees what, then reload.',
  no_season: 'Your program needs a current season before you can send feedback.',
  not_allowed: 'Only an authorized coach can open this practice.',
  not_a_student: 'This student is no longer in this program.',
  no_such_task: 'The source task is no longer available for this student.',
  idempotency_conflict: 'This send has a conflicting receipt. Keep this draft and ask support for help.',
  delivery_removed: 'The saved feedback or next task was removed from this student’s Feedback. This receipt will not create it again.',
  bad_feedback: 'Check the feedback fields. Use up to 3,000 characters for comments and 200 for the next task.',
  team_data_closed: 'Team saving is not open yet. Your local practice remains available.',
  team_data_off: 'Team saving is not available yet. Your local practice remains available.',
  practice_policy_unavailable: 'Saved practice needs your school’s approved data settings. You can still run practice.',
  retention_preview_changed: 'The approved preview changed or expired. Keep this draft and check the student page before starting another send.',
};
export async function practiceCall(path, body, fetcher = globalThis.fetch) {
  if (globalThis.TabulaDemo) return { ok: false, status: 403, data: { error: 'demo_unavailable' } };
  try {
    const r = await fetcher(BASE + path, { method: body ? 'POST' : 'GET', credentials: 'same-origin',
      headers: body ? { 'Content-Type': 'application/json', 'X-Tabula': '1' } : {},
      ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(20000) });
    const data = (await r.json()) || {};
    return { ok: r.ok, status: r.status, data };
  } catch { return { ok: false, status: 0, data: {} }; }
}

// A small existing Room-screen extension adds the return path beside the real timer and notes.
export function createPracticeFeedbackLink() {
  return { footHtml(room) {
    // Rooms saved before the rename keep the link under the old field name.
    const p = !globalThis.TabulaDemo && room && (room.practiceFeedback || room.programsPractice);
    return p ? `<p><a class="b primary" href="${esc(practiceHash(p))}">Review practice feedback</a></p><p class="muted">Original Oratory practice. Room notes stay on this device. Only the three feedback fields you approve are sent.</p>` : '';
  } };
}

export function createPracticeFeedbackScreen(env) {
  let generation = 0, previewRevision = 0, key, baseKey, draft, params, person, program, enabled, retention, retentionProof, active = false, previewed = null, sending = false;
  const $ = (q) => env.el.querySelector(q);
  const message = (text, err = false) => { const out = $('#practice-status'); if (out) { out.className = err ? 'form-err' : 'muted'; out.textContent = text; } };
  const save = () => env.store.set(key, draft);
  const fail = (text) => { env.el.innerHTML = `<div class="screen-head"><h1 id="screen-title" tabindex="-1">Original Oratory practice</h1></div><p role="alert">${esc(text)}</p><button type="button" class="b" id="practice-reload">Try again</button>`; $('#practice-reload').onclick = () => show(); };

  function render() {
    previewRevision++;
    previewed = null;
    const sent = Boolean(draft.receipt), pending = Boolean(draft.pending), locked = sent || pending;
    const room = findRoom(env.rooms(), draft.roomId);
    env.el.innerHTML = `<div class="screen-head"><h1 id="screen-title" tabindex="-1">Original Oratory practice</h1></div>
      <p>${esc(person.name || 'Student')} · ${esc(program.name)}</p>
      <p class="muted">Live practice with your coach. Feedback is shared only after you review and send it.</p>
      <div class="setup program-practice">
      ${sent ? '' : `<section class="preview"><h2>Run the practice</h2><p>Use the Original Oratory timer and take notes. Return here to write focused feedback.</p><button class="b" type="button" id="practice-room" ${pending ? 'disabled aria-describedby="practice-status"' : ''}>${room ? 'Open practice timer' : 'Start practice timer'}</button></section>`}
      <form class="setup" id="practice-form"><fieldset class="piece" ${locked ? 'disabled' : ''}><legend>Focused coaching feedback</legend>
      ${[['worked','What worked'],['improve','One thing to improve'],['nextTask','Next practice task']].map(([id,label]) => `<label class="field" for="practice-${id}">${label}<textarea id="practice-${id}" name="${id}" rows="3" maxlength="${id === 'nextTask' ? 200 : 3000}" required>${esc(draft[id] || '')}</textarea></label>`).join('')}
      </fieldset>
      <p class="muted">These three fields go to the student and authorized coaches in ${esc(program.name)}. Private room notes are excluded. Reflection is optional.</p>
      <p id="practice-status" role="status" aria-live="polite">${sent ? 'Sent. This student and the team’s coaches can see the feedback and the next task.' : pending ? 'Delivery has not been confirmed. Retry sends the same saved feedback without making a second copy.' : enabled ? 'Draft stays on this device until you send it.' : ERROR.practice_ballots_off}</p>
      ${sent ? '' : `<button class="b primary" type="submit" ${!enabled ? 'disabled aria-describedby="practice-status"' : ''}>${pending ? 'Review and retry' : 'Review before sending'}</button>`}
      </form>
      ${sent ? `<div class="cleanup-btns"><a class="b" href="${esc(teamUrl(params.program, params.student))}">Open student page</a><button class="b" type="button" id="practice-new">New practice</button></div>` : ''}
      <section class="preview" id="practice-preview" hidden aria-labelledby="practice-preview-title"><h2 id="practice-preview-title" tabindex="-1">Send to your team?</h2><p>${esc(person.name || 'Student')} · ${esc(program.name)}</p><p>Includes: what worked, one improvement, and the next practice task.</p><p>This student and the team’s coaches will see this. Teammates won’t.</p><p id="practice-retention">${esc(retention || '')}</p><dl id="practice-preview-fields"></dl><div class="cleanup-btns"><button class="b primary" type="button" id="practice-send">Send to Programs</button><button class="b" type="button" id="practice-cancel">Cancel</button></div></section></div>`;
    if ($('#practice-new')) $('#practice-new').onclick = () => {
      const next = { eventId: newId('practice'), roomId: newId('practice'), worked: '', improve: '', nextTask: '' };
      if (!env.store.set(baseKey + '.' + next.eventId, next) || !env.store.set(baseKey + '.current', next.eventId)) { message('The new practice could not be saved. Try again.', true); return; }
      location.hash = practiceHash({ ...params, attempt: next.eventId });
    };
    if ($('#practice-room')) $('#practice-room').onclick = openRoom;
    const form = $('#practice-form');
    form.oninput = () => { if (locked || draft.pending) return; previewRevision++; previewed = null; $('#practice-preview').hidden = true; for (const k of ['worked','improve','nextTask']) draft[k] = form.elements[k].value; if (!save()) message('This browser could not save the draft. Keep this page open and copy your feedback.', true); };
    form.onsubmit = (e) => { e.preventDefault(); preview(); };
    if ($('#practice-cancel')) $('#practice-cancel').onclick = () => { previewRevision++; previewed = null; $('#practice-preview').hidden = true; form.querySelector('button')?.focus(); };
    if ($('#practice-send')) $('#practice-send').onclick = send;
  }
  function openRoom() {
    let room = findRoom(env.rooms(), draft.roomId);
    if (!room) {
      room = createRoom({ event: env.data.events.get('oo'), profile: env.data.profiles.get('nsda-district'),
        entries: [{ code: 'OO1', name: person.name || '' }], tournament: 'Practice', round: 'Coach-led practice', now: env.now() });
      room.purpose = 'practice'; room.practiceFeedback = params;
      if (!env.saveRoom(room)) { message('The practice could not be saved on this device. Try again.', true); return; }
      draft.roomId = room.id;
      if (!save()) { message('The practice link could not be saved. Try again.', true); return; }
    }
    env.go('round', room.id);
  }
  async function preview() {
    if (!draft.pending && !feedbackReady(draft)) { message(ERROR.bad_feedback, true); return; }
    const n = generation, revision = ++previewRevision, snapshot = { ...draft };
    if (!draft.pending) {
      const roster = await practiceCall(PRACTICE_BASE + params.program + '/practice-feedback/students' + (params.task ? '?sourceTaskId=' + encodeURIComponent(params.task) : ''));
      if (!active || n !== generation || revision !== previewRevision) return;
      if (!roster.ok) { message(ERROR[roster.data?.error] || 'Could not refresh the approved preview. Keep this draft and retry.', true); return; }
      const current = roster.data.students?.find(s => s.id === params.student);
      retentionProof = roster.data.retention;
      if (!current?.practiceBallots || !retentionProof?.previewToken) { message(current?.practiceBallots ? ERROR.practice_policy_unavailable : ERROR.practice_ballots_off,true); return; }
    }
    if (!active || n !== generation || revision !== previewRevision) return;
    const p = snapshot.pending || feedbackPayload(snapshot, params, retentionProof);
    retention = practiceRetention(p.retention);
    if (!retention || !p.retention?.previewToken) { message(ERROR.practice_policy_unavailable,true); return; }
    previewed = Object.freeze({ ...p, retention: Object.freeze({ ...p.retention }) });
    $('#practice-retention').textContent = retention;
    $('#practice-preview-fields').innerHTML = [['worked','What worked'],['improve','One thing to improve'],['nextTask','Next practice task']].map(([k,label]) => `<dt>${label}</dt><dd>${esc(p[k])}</dd>`).join('');
    $('#practice-preview').hidden = false; $('#practice-preview-title').focus();
  }
  async function send() {
    if (!enabled || draft.receipt || sending || !previewed) return;
    if (!draft.pending) { draft.pending = { ...previewed }; if (!save()) { delete draft.pending; message('The send could not be saved for retry. Nothing was sent.', true); return; } }
    sending = true;
    const saved = draft, savedKey = key, n = generation, studentId = params.student, programId = params.program;
    $('#practice-send').disabled = true; $('#practice-cancel').disabled = true;
    $('#practice-form fieldset').disabled = true;
    if ($('#practice-room')) $('#practice-room').disabled = true;
    message('Sending…');
    const r = await practiceCall(PRACTICE_BASE + programId + '/practice-feedback', saved.pending);
    sending = false;
    if (r.ok && typeof r.data.id === 'string' && typeof r.data.taskId === 'string' && r.data.studentId === studentId) {
      saved.receipt = r.data;
      const persisted = env.store.set(savedKey, saved);
      if (n === generation && active) { render(); if (!persisted) message('Sent. This student and the team’s coaches can see the feedback and the next task. This device could not save the receipt, but the feedback is saved.', true); }
      return;
    }
    // Frozen payload stays after any failed request. A lost response may follow a successful server commit.
    if (n === generation && active) { render(); message(ERROR[r.data?.error] || (r.status === 401 ? 'Sign in again, then reopen this practice to retry.' : 'Delivery was not confirmed. Keep this draft and retry when connected.'), true); }
  }
  async function show() {
    active = true; const n = ++generation;
    if (globalThis.TabulaDemo) { fail('Programs practice is not available in the sample. Exit the sample to open a real practice.'); return; }
    params = practiceParams(location.hash);
    if (!params) { fail('Open this practice from Programs with a valid student selection.'); return; }
    env.el.innerHTML = '<h1 id="screen-title" tabindex="-1">Original Oratory practice</h1><p role="status">Checking your program and student…</p>';
    const [me, profile, roster] = await Promise.all([practiceCall('/me'), practiceCall('/me/profile'), practiceCall(PRACTICE_BASE + params.program + '/practice-feedback/students' + (params.task ? '?sourceTaskId=' + encodeURIComponent(params.task) : ''))]);
    if (!active || n !== generation) return;
    const bad = [me, profile, roster].find((r) => !r.ok);
    if (bad) { fail(ERROR[bad.data?.error] || (bad.status === 401 ? 'Sign in to open this practice from Programs.' : 'We could not verify this practice. Check your connection and try again.')); return; }
    program = profile.data.programs?.find((p) => p.id === params.program && p.role === 'coach');
    person = roster.data.students?.find((s) => s.id === params.student);
    if (!program || !person || !ID.test(me.data.id || '')) { fail('This practice needs a current coach and student in the same program.'); return; }
    retentionProof = roster.data.retention;
    retention = practiceRetention(retentionProof);
    enabled = person.practiceBallots && Boolean(retentionProof?.previewToken) && Boolean(retention);
    baseKey = 'tabulaEvents.programPractice.v1.' + me.data.id + '.' + params.program + '.' + params.student + '.' + (params.task || 'none');
    const attempt = params.attempt || env.store.get(baseKey + '.current', null);
    key = attempt && ID.test(attempt) ? baseKey + '.' + attempt : null;
    draft = key ? env.store.get(key, null) : null;
    if (params.attempt && !draft) { fail('This practice is not saved for this account on this device. Open it from Programs.'); return; }
    if (!draft) {
      draft = { eventId: newId('practice'), roomId: newId('practice'), worked: '', improve: '', nextTask: '' };
      key = baseKey + '.' + draft.eventId;
      if (!save() || !env.store.set(baseKey + '.current', draft.eventId)) { fail('The practice could not be saved on this device. Try again.'); return; }
    }
    params = { ...params, attempt: draft.eventId };
    render();
    if (!roster.data.season) message(ERROR.no_season, true);
    else if (!retention) message('The destination retention schedule could not be loaded. Reload before sending. You can still run practice.', true);
  }
  return { scope: 'setup', show, hide() { active = false; generation++; } };
}
function teamUrl(program, student) {
  const host = location.hostname.endsWith('.dev') ? 'https://my.tabulaspeech.dev' : 'https://my.tabulaspeech.com';
  return host + '/team/?p=' + encodeURIComponent(program) + '#feedback/' + encodeURIComponent(student);
}
