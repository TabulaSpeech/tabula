// Coach-operated practice feedback. Identity is checked by the service, never supplied by a speaker name.
// State matrix: loading, signed out/refused, unavailable/no season, ready, local save failure,
// preview/cancel, sending, uncertain delivery/retry (frozen bytes), sent. No AI or demo transport is used.
import { escapeHtml as esc } from '../../core/sheets.js';
import { createRoom, findRoom, newId } from './room.js';

const BASE = '/api/v1';
// Server path for this feature: the neutral /teams/ alias.
export const PRACTICE_BASE = '/teams/';
// Saved drafts on this device. Keys under the first prefix move to the current one the first time they are read.
export const DRAFT_PREFIX = 'tabulaEvents.practiceFeedback.v1.';
const OLD_DRAFT_PREFIX = 'tabulaEvents.programPractice.v1.';
const oldDraftKey = (k) => (k.startsWith(DRAFT_PREFIX) ? OLD_DRAFT_PREFIX + k.slice(DRAFT_PREFIX.length) : null);
// Read a saved draft value. If only the old key holds it, move it to the new key and delete the old key.
export function readDraft(store, k, d = null) {
  const v = store.get(k, undefined);
  if (v !== undefined) return v;
  const old = oldDraftKey(k);
  const prior = old ? store.get(old, undefined) : undefined;
  if (prior === undefined) return d;
  if (store.set(k, prior)) store.del(old);
  return prior;
}
// Delete a saved draft value under the new key and under the old key.
function dropDraft(store, k) { store.del(k); const old = oldDraftKey(k); if (old) store.del(old); }
const ID = /^[A-Za-z0-9_-]{8,64}$/;
// The screen address is always #/practice-feedback: the team and student ids never sit in a query string, where they
// would stay in history, bookmarks and shared links. The selection lives in this tab only, in sessionStorage so a
// reload keeps it and Settings, Clear this device removes it; memory holds it only when sessionStorage fails.
// An old link with ?team=&student= is taken at page start (takePracticeLink) before anything draws or calls out.
export const PRACTICE_HASH = '#/practice-feedback';
export const SELECTION_KEY = 'tabulaEvents.practiceSelection.v1';
const OLD_LINK = /^#\/practice-feedback\?/;
let fallback = null;
function tabStore() { try { return globalThis.sessionStorage || null; } catch { return null; } }
function remember(p) {
  const value = { program: p.program ?? null, student: p.student ?? null, task: p.task || null, attempt: p.attempt || null };
  try { tabStore().setItem(SELECTION_KEY, JSON.stringify(value)); fallback = null; } catch { fallback = value; }
}
function recalled() {
  if (fallback) return fallback;
  try { const raw = tabStore().getItem(SELECTION_KEY); return raw ? JSON.parse(raw) : null; } catch { return null; }
}
const valid = (p) => Boolean(p) && ID.test(p.program || '') && ID.test(p.student || '') && (!p.task || ID.test(p.task)) && (!p.attempt || ID.test(p.attempt));
// The selection for the screen: from an old query link (remembered, so the address can drop it), else from this tab.
export function practiceParams(hash) {
  const query = String(hash || '').split('?')[1];
  if (query !== undefined) {
    const q = new URLSearchParams(query);
    remember({ program: q.get('team'), student: q.get('student'), task: q.get('task'), attempt: q.get('attempt') });
  }
  const p = recalled();
  return valid(p) ? { program: p.program, student: p.student, task: p.task || null, attempt: p.attempt || null } : null;
}
// Remembers the selection in this tab and returns the screen address, which carries no ids.
export function practiceHash(p) {
  remember(p);
  return PRACTICE_HASH;
}
// At page start, and only while school accounts are on: an old link's ids move into this tab and leave the address
// and its history entry, before the first render, the sign-in link or any request. True when it took a link.
export function takePracticeLink(loc = globalThis.location, hist = globalThis.history) {
  if (!OLD_LINK.test(loc.hash)) return false;
  practiceParams(loc.hash);
  hist.replaceState(null, '', loc.pathname + loc.search + PRACTICE_HASH);
  return true;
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
    return 'Tabula keeps this until ' + format(season.purgeBy) + '.';
  }
  if (!season || !Number.isFinite(season.cleanupAt)) return null;
  const date = new Date(season.cleanupAt);
  if (!Number.isFinite(date.getTime())) return null;
  return 'Tabula keeps this until ' + date.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }) + '.';
}
const ERROR = {
  practice_ballots_off: 'This student’s practice ballots are off. They can turn them on in their Tabula settings, then reload.',
  no_season: 'Your team has no season yet. Ask a team admin to start one.',
  not_allowed: 'Only an authorized coach can open this practice.',
  not_a_student: 'This student is no longer on the team.',
  no_such_task: 'The source task is no longer available for this student.',
  idempotency_conflict: 'This send has a conflicting receipt. Keep this draft and ask support for help.',
  delivery_removed: 'The saved feedback or next task was removed from this student’s Feedback. This receipt will not create it again.',
  bad_feedback: 'Check the feedback fields. Use up to 3,000 characters for comments and 200 for the next task.',
  team_data_closed: 'Saving to your team is off. You can still practice here.',
  team_data_off: 'Saving to your team is off. You can still practice here.',
  team_data_not_enabled: 'Saving to your team is off. You can still practice here.',
  practice_policy_unavailable: 'Your team admin must turn on team data first. You can still practice.',
  retention_preview_changed: 'The approved preview changed or expired. Keep this draft and check the student page before starting another send.',
  account_changed: 'You signed in with a different account. Start again.',
};
// The service refuses a team call whose x-tabula-account no longer matches the signed-in account.
export const accountChanged = (r) => r?.status === 409 && r?.data?.error === 'account_changed';
// Team calls carry the account id from GET /me. Without a valid one, a team call is never sent.
// GET /me itself is the only call made without it.
export async function practiceCall(path, body, fetcher = globalThis.fetch, account = null) {
  if (globalThis.TabulaDemo) return { ok: false, status: 403, data: { error: 'demo_unavailable' } };
  const team = path !== '/me';
  if (team && !ID.test(account || '')) return { ok: false, status: 0, data: { error: 'no_account' } };
  try {
    const r = await fetcher(BASE + path, { method: body ? 'POST' : 'GET', credentials: 'same-origin',
      headers: { ...(team ? { 'x-tabula-account': account } : {}), ...(body ? { 'Content-Type': 'application/json', 'X-Tabula': '1' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(20000) });
    const data = (await r.json()) || {};
    return { ok: r.ok, status: r.status, data };
  } catch { return { ok: false, status: 0, data: {} }; }
}

// A small existing Room-screen extension adds the return path beside the real timer and notes.
export function createPracticeFeedbackLink() {
  // The selection is remembered when the link is used, not when the room draws.
  return { footHtml(room) {
    const p = !globalThis.TabulaDemo && room && !(room.assigned || room.meet_id || room.panel_id) && room.practiceFeedback; // an assigned round goes only to the organiser
    return p ? `<p><a class="b primary" id="practice-feedback-link" href="${esc(PRACTICE_HASH)}">Review practice feedback</a></p><p class="muted">Original Oratory practice. Room notes stay on this device. Only the three feedback fields you approve are sent.</p>` : '';
  }, footMounted(ctx) {
    const a = ctx.env.el.querySelector('#practice-feedback-link');
    if (a) a.addEventListener('click', () => { const p = ctx.room()?.practiceFeedback; if (p) practiceHash(p); });
  } };
}

export function createPracticeFeedbackScreen(env) {
  let generation = 0, previewRevision = 0, key, baseKey, draft, params, person, program, enabled, retention, retentionProof, active = false, previewed = null, sending = false;
  // The account id from GET /me, kept for this screen session. Every team call (and any retry) sends this same value.
  let account = null;
  const call = async (path, body, id) => { const r = await practiceCall(path, body, env.fetch, id); if (r.status === 401) env.ai?.signedOut?.(); return r; };
  const $ = (q) => env.el.querySelector(q);
  const message = (text, err = false) => { const out = $('#practice-status'); if (out) { out.className = err ? 'form-err' : 'muted'; out.textContent = text; } };
  const save = () => env.store.set(key, draft);
  const fail = (text) => { env.el.innerHTML = `<div class="screen-head"><h1 id="screen-title" tabindex="-1">Original Oratory practice</h1></div><p role="alert">${esc(text)}</p><button type="button" class="b" id="practice-reload">Try again</button>`; $('#practice-reload').onclick = () => show(); };

  // The service says a different account is now signed in. The roster and this account's draft are discarded from
  // memory and from this device, and nothing is retried with the old id. `held` names the draft the failed call used.
  function discardForAccountChange(held) {
    const pointer = held.baseKey ? readDraft(env.store, held.baseKey + '.current', null) : null;
    const attempt = held.key || (ID.test(pointer || '') ? held.baseKey + '.' + pointer : null);
    if (attempt && held.baseKey && attempt.startsWith(held.baseKey + '.')) dropDraft(env.store, attempt);
    // The pointer goes only if it names the discarded attempt; any other attempt of that account keeps its place.
    if (held.baseKey && attempt === held.baseKey + '.' + pointer) dropDraft(env.store, held.baseKey + '.current');
    // Memory is cleared only if it still holds this call's screen or draft, never a newer one opened since.
    if (held.n !== generation && !(held.key && key === held.key)) return;
    generation++; previewRevision++;
    account = null; draft = null; key = null; baseKey = null; person = null; program = null;
    retention = null; retentionProof = null; previewed = null; enabled = false; sending = false;
    if (active) fail(ERROR.account_changed);
  }
  function render() {
    previewRevision++;
    previewed = null;
    const sent = Boolean(draft.receipt), pending = Boolean(draft.pending), locked = sent || pending;
    const room = findRoom(env.rooms(), draft.roomId);
    env.el.innerHTML = `<div class="screen-head"><h1 id="screen-title" tabindex="-1">Original Oratory practice</h1></div>
      <p>${esc(person.name || 'Student')} · ${esc(program.name)}</p>
      <p class="muted">Live practice with your coach. Feedback is shared only after you review and send it.</p>
      <div class="setup practice-feedback">
      ${sent ? '' : `<section class="preview"><h2>Run the practice</h2><p>Use the Original Oratory timer and take notes. Return here to write focused feedback.</p><button class="b" type="button" id="practice-room" ${pending ? 'disabled aria-describedby="practice-status"' : ''}>${room ? 'Open practice timer' : 'Start practice timer'}</button></section>`}
      <form class="setup" id="practice-form"><fieldset class="piece" ${locked ? 'disabled' : ''}><legend>Coach feedback</legend>
      ${[['worked','What worked'],['improve','One thing to improve'],['nextTask','Next practice task']].map(([id,label]) => `<label class="field" for="practice-${id}">${label}<textarea id="practice-${id}" name="${id}" rows="3" maxlength="${id === 'nextTask' ? 200 : 3000}" required>${esc(draft[id] || '')}</textarea></label>`).join('')}
      </fieldset>
      <p class="muted">These three boxes go to the student and the team’s coaches. Room notes stay here.</p>
      <p id="practice-status" role="status" aria-live="polite">${sent ? 'Sent. This student and the team’s coaches can see the feedback and the next task.' : pending ? 'We are not sure it was sent. Press Retry. It will not send twice.' : enabled ? 'Draft stays on this device until you send it.' : ERROR.practice_ballots_off}</p>
      ${sent ? '' : `<button class="b primary" type="submit" ${!enabled ? 'disabled aria-describedby="practice-status"' : ''}>${pending ? 'Review and retry' : 'Review before sending'}</button>`}
      </form>
      ${sent ? `<div class="cleanup-btns">${studentPageUrl(person) ? `<a class="b" href="${esc(studentPageUrl(person))}">Open ${esc(person.name || 'student')}’s page</a>` : ''}<button class="b" type="button" id="practice-new">New practice</button></div>` : ''}
      <section class="preview" id="practice-preview" hidden aria-labelledby="practice-preview-title"><h2 id="practice-preview-title" tabindex="-1">Send to your team?</h2><p>${esc(person.name || 'Student')} · ${esc(program.name)}</p><p>Includes: what worked, one improvement, and the next practice task.</p><p>This student and the team’s coaches will see this. Teammates won’t.</p><p id="practice-retention">${esc(retention || '')}</p><dl id="practice-preview-fields"></dl><div class="cleanup-btns"><button class="b primary" type="button" id="practice-send">Send to your team</button><button class="b" type="button" id="practice-cancel">Cancel</button></div></section></div>`;
    if ($('#practice-new')) $('#practice-new').onclick = () => {
      const next = { eventId: newId('practice'), roomId: newId('practice'), worked: '', improve: '', nextTask: '' };
      if (!env.store.set(baseKey + '.' + next.eventId, next) || !env.store.set(baseKey + '.current', next.eventId)) { message('The new practice could not be saved. Try again.', true); return; }
      const target = practiceHash({ ...params, attempt: next.eventId });
      if (location.hash === target) show(); else location.hash = target;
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
      const held = { n, key, baseKey };
      const roster = await call(PRACTICE_BASE + params.program + '/practice-feedback/students' + (params.task ? '?sourceTaskId=' + encodeURIComponent(params.task) : ''), null, account);
      if (accountChanged(roster)) { discardForAccountChange(held); return; }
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
    const saved = draft, savedKey = key, savedBase = baseKey, n = generation, studentId = params.student, programId = params.program, id = account;
    $('#practice-send').disabled = true; $('#practice-cancel').disabled = true;
    $('#practice-form fieldset').disabled = true;
    if ($('#practice-room')) $('#practice-room').disabled = true;
    message('Sending…');
    const r = await call(PRACTICE_BASE + programId + '/practice-feedback', saved.pending, id);
    sending = false;
    if (accountChanged(r)) { discardForAccountChange({ n, key: savedKey, baseKey: savedBase }); return; }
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
    if (globalThis.TabulaDemo) { fail('Practice feedback is not available in the sample. Exit the sample to open a real practice.'); return; }
    params = practiceParams(location.hash);
    // Drop an old query from the address (and its history entry) once its selection is held in this tab.
    if (OLD_LINK.test(location.hash)) globalThis.history?.replaceState?.(null, '', location.pathname + location.search + PRACTICE_HASH);
    if (!params) { fail('Open this from the student’s page.'); return; }
    env.el.innerHTML = '<h1 id="screen-title" tabindex="-1">Original Oratory practice</h1><p role="status">Checking your team and student…</p>';
    const unverified = (r) => fail(ERROR[r.data?.error] || (r.status === 401 ? 'Sign in to open this practice from the student page.' : 'We could not verify this practice. Check your connection and try again.'));
    // The account id comes first: no team call is sent until GET /me has named a valid account.
    account = null; key = null; baseKey = null; draft = null;
    const me = await call('/me', null, null);
    if (!active || n !== generation) return;
    if (!me.ok) { unverified(me); return; }
    if (!ID.test(me.data?.id || '')) { fail('Open this from the student’s page in your team.'); return; }
    account = me.data.id;
    const accountBase = DRAFT_PREFIX + account + '.' + params.program + '.' + params.student + '.' + (params.task || 'none');
    const [profile, roster] = await Promise.all([call('/me/profile', null, account), call(PRACTICE_BASE + params.program + '/practice-feedback/students' + (params.task ? '?sourceTaskId=' + encodeURIComponent(params.task) : ''), null, account)]);
    if ([profile, roster].some(accountChanged)) {
      const attempt = params.attempt && ID.test(params.attempt) ? accountBase + '.' + params.attempt : null;
      discardForAccountChange({ n, key: attempt, baseKey: accountBase }); return;
    }
    if (!active || n !== generation) return;
    const bad = [profile, roster].find((r) => !r.ok);
    if (bad) { unverified(bad); return; }
    program = profile.data.programs?.find((p) => p.id === params.program && p.role === 'coach');
    person = roster.data.students?.find((s) => s.id === params.student);
    if (!program || !person) { fail('Open this from the student’s page in your team.'); return; }
    retentionProof = roster.data.retention;
    retention = practiceRetention(retentionProof);
    enabled = person.practiceBallots && Boolean(retentionProof?.previewToken) && Boolean(retention);
    baseKey = accountBase;
    const attempt = params.attempt || readDraft(env.store, baseKey + '.current', null);
    key = attempt && ID.test(attempt) ? baseKey + '.' + attempt : null;
    draft = key ? readDraft(env.store, key, null) : null;
    if (params.attempt && !draft) { fail('This practice is not saved for this account on this device. Open it from the student page.'); return; }
    if (!draft) {
      draft = { eventId: newId('practice'), roomId: newId('practice'), worked: '', improve: '', nextTask: '' };
      key = baseKey + '.' + draft.eventId;
      if (!save() || !env.store.set(baseKey + '.current', draft.eventId)) { fail('The practice could not be saved on this device. Try again.'); return; }
    }
    params = { ...params, attempt: draft.eventId };
    render();
    if (!roster.data.season) message(ERROR.no_season, true);
    else if (!retention) message('We could not check how long Tabula keeps this. Reload before you send.', true);
  }
  return { scope: 'setup', show, hide() { active = false; generation++; } };
}
// The student's page address comes only from the roster answer (students[i].studentPageUrl). It is used only if it is
// an https URL; otherwise no link shows. This file holds no address of its own.
export function studentPageUrl(student) {
  const raw = student?.studentPageUrl;
  if (typeof raw !== 'string') return null;
  try { const url = new URL(raw); return url.protocol === 'https:' ? url.href : null; } catch { return null; }
}
