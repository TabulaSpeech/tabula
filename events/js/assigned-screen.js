// Speech Events: "My rounds" (#/meet), the judge's assigned rounds, with a status pill each
// (Upcoming, Now, Ballot due, Submitted, Confirmed) and an Open button. It exists only while ASSIGNED_ROUNDS_ON is true
// (assigned-flags.js; routes.js and app.js check it). The rules are in core/assigned.js and events/js/assigned.js.
import { escapeHtml as esc } from '../../core/sheets.js';
import { icon } from './icons.js';
import { statusPillHtml } from './status-pill.js';
import { roundStatus, STATUS_LABEL } from '../../core/assigned.js';

const TONE = Object.freeze({ upcoming: 'outline', now: 'live', due: 'caution', submitted: 'ok', confirmed: 'ok' });

// One round as a list row (HTML). item: its ballot on the device, or null. known: this copy has the event.
export function roundRowHtml(r, item, now, known) {
  const st = roundStatus(r, item, now);
  const src = r.source || {};
  const time = r.start == null ? '' : new Date(r.start).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const codes = (Array.isArray(src.speakers) ? src.speakers : []).map((s) => s && s.code).filter((c) => typeof c === 'string');
  const meta = [time, src.room ? 'Room ' + String(src.room) : '', r.event.name].filter(Boolean).map(esc).join(' · ');
  const btn = known ? `<button class="b${st === 'now' || st === 'due' ? ' primary' : ''}" type="button" data-asg-open="${esc(r.panelId)}">Open</button>`
    : '<span class="muted">This copy of Tabula does not have this event.</span>';
  return `<li class="asg-row" data-asg-row="${esc(r.panelId)}"><div class="asg-main"><strong>${esc(r.label || 'Round')}</strong>
    ${statusPillHtml(TONE[st], STATUS_LABEL[st], '', { attrs: `data-asg-status="${st}"` })}
    <span class="muted asg-meta">${meta}</span><span class="asg-codes">${codes.map(esc).join(', ')}</span></div>${btn}</li>`;
}

// env: the app env with env.assigned (createAssigned).
export function createAssignedScreen(env) {
  const part = env.assigned;
  let stop = null;
  const $ = (s) => env.el.querySelector(s);
  function draw() {
    const box = $('#asg-body');
    if (!box) return;
    const rounds = part.rounds(), msg = part.message(), st = part.statement();
    // The statement comes from the server as plain text; it is shown as text, never as HTML.
    if (st) {
      box.innerHTML = (msg ? `<p class="warn" role="alert" data-asg-msg>${esc(msg)}</p>` : '') + `<div class="asg-statement" data-asg-statement>${esc(st.text).replace(/\n/g, '<br>')}</div>`
        + `<div class="row mt-3"><a class="b" href="#/">Not now</a><button class="b primary" type="button" data-asg-accept${part.busy() ? ' disabled' : ''}>Accept</button></div>`;
      return;
    }
    const list = rounds == null ? `<p class="muted" role="status">${part.busy() ? 'Loading your rounds…' : ''}</p>`
      : rounds.length ? `<ul class="asg-list">${rounds.map((r) => roundRowHtml(r, part.outbox.find(part.meet(), r.panelId), env.now(), Boolean(env.data.events.get(r.event.id)))).join('')}</ul>`
        : '<p class="muted">The organiser has not assigned you a round yet.</p>';
    const note = part.note();
    box.innerHTML = (msg ? `<p class="warn" role="alert" data-asg-msg>${esc(msg)}</p>` : '') + (note ? `<p class="muted" role="status" data-asg-note>${esc(note)}</p>` : '') + list
      + `<div class="row mt-3"><button class="b" type="button" data-asg-checkin${part.busy() ? ' disabled' : ''}>Check in</button><button class="b" type="button" data-asg-reload>Check again</button></div>`;
  }
  function onClick(ev) {
    const b = ev.target.closest('[data-asg-open], [data-asg-reload], [data-asg-accept], [data-asg-checkin]');
    if (!b) return;
    if (b.dataset.asgReload !== undefined) { part.load(); return; }
    if (b.dataset.asgAccept !== undefined) { part.accept(); return; }
    if (b.dataset.asgCheckin !== undefined) { part.checkIn(); return; }
    const id = part.open(b.dataset.asgOpen);
    if (id) env.go('round', id);
  }
  return {
    scope: 'meet',
    show() {
      env.el.innerHTML = `<div class="screen-head"><a class="b quiet back" href="#/">${icon('chevron-left')}My day</a><h1 id="screen-title" tabindex="-1">My rounds</h1></div>
        <div id="asg-body"></div>`;
      env.el.addEventListener('click', onClick);
      stop = part.onChange(draw);
      draw();
      if (part.meet()) part.load();
      $('#screen-title').focus();
    },
    hide() { env.el.removeEventListener('click', onClick); if (stop) stop(); stop = null; },
    run() { return false; },
  };
}
