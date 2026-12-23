// Speech Events: "My rounds" (#/meet), the judge's assigned rounds, with a status pill each
// (Upcoming, Now, Ballot due, Submitted, Confirmed) and an Open button. It exists only while ASSIGNED_ROUNDS_ON is true
// (assigned-flags.js; routes.js and app.js check it). The rules are in core/assigned.js and events/js/assigned.js.
import { escapeHtml as esc } from '../../core/sheets.js';
import { icon } from './icons.js';
import { statusPillHtml } from './status-pill.js';
import { nextRound, roundStatus, STATUS_LABEL, TEXT, handoffText, dayHtml, createDayLines, createFocusKeeper } from '../../core/assigned.js';
import { roomLabel } from './assigned.js';
import { homeScreenNeeded } from '../../core/assigned-client.js';

const TONE = Object.freeze({ upcoming: 'outline', now: 'live', due: 'caution', submitted: 'ok', confirmed: 'ok' });

// One round as a list row (HTML). item: its ballot on the device, or null. known: this copy has the event. busy: a
// load is out (Open waits for the newer list). big: the next round, as a card: the room first, then one full-width Open.
export function roundRowHtml(r, item, now, known, busy = false, big = false) {
  const st = roundStatus(r, item, now);
  const src = r.source || {};
  const time = r.start == null ? '' : new Date(r.start).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const codes = (Array.isArray(src.speakers) ? src.speakers : []).map((s) => s && s.code).filter((c) => typeof c === 'string');
  const place = esc(roomLabel(src.room));
  const meta = [time, big ? '' : roomLabel(src.room), big ? r.event.name : ''].filter(Boolean).map(esc).join(' · ');
  const btn = known ? `<button class="b${big ? ' primary' : ''}" type="button" data-asg-open="${esc(r.panelId)}"${busy ? ' disabled' : ''}>${TEXT.open}</button>`
    : '<span class="muted">This copy of Tabula does not have this event.</span>';
  return `<li class="asg-row${big ? ' asg-next' : ''}" data-asg-row="${esc(r.panelId)}">${big && place ? `<p class="asg-room">${place}</p>` : ''}<div class="asg-main"><strong>${esc(r.label || TEXT.round)}</strong>
    ${statusPillHtml(TONE[st], STATUS_LABEL[st], '', { attrs: `data-asg-status="${st}"` })}
    <span class="muted asg-meta">${meta}</span>${big ? `<span class="asg-codes">${codes.map(esc).join(', ')}</span>` : ''}</div>${btn}</li>`;
}

// env: the app env with env.assigned (createAssigned).
export function createAssignedScreen(env) {
  const part = env.assigned;
  let stop = null;
  const $ = (s) => env.el.querySelector(s);
  // iPhone Safari outside the home-screen app: push needs the home-screen app, so the link page offers both ways.
  const iphoneBrowser = () => homeScreenNeeded(globalThis);
  // The paste-link field (autocomplete off; it never reads the clipboard; it submits only on the button).
  let pasteOpen = false; // "Another link" was pressed on this screen
  const pasteHtml = () => `<div class="asg-paste mt-3"><label for="asg-paste">${TEXT.pasteLabel}</label><div class="row">
    <input id="asg-paste" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" inputmode="url"><button class="b" type="button" data-asg-paste>${TEXT.pasteUse}</button></div></div>`;
  // The rounds of the other kind are in the other app: one line and one button (core/assigned.js otherApp).
  // aria-disabled, not disabled, while the link is asked for, so the keyboard focus stays on the button.
  function otherHtml() {
    const o = part.other(), stray = part.strayBallot() ? `<p class="muted" data-asg-stray>${esc(TEXT.otherWaits)}</p>` : '';
    if (!o) return stray;
    return stray + `<div class="asg-other" data-asg-other><p><strong>${esc(o.line)}</strong></p>${o.waiting ? `<p class="muted" data-asg-other-waiting>${esc(o.waiting)}</p>` : ''}
      <button class="b primary" type="button" data-asg-open-other${o.opening ? ' aria-disabled="true"' : ''}>${esc(o.opening ? handoffText.opening(o.app) : o.button)}</button>
      ${o.message ? `<p class="warn" role="alert" data-asg-other-msg>${esc(o.message)}</p>` : ''}</div>`;
  }
  function linkHtml() {
    const link = part.link(), lm = part.linkMsg();
    const msg = lm ? `<p class="warn" role="alert" data-asg-link-msg>${esc(lm)}</p>` : '';
    if (!link) return msg + `<div class="row mt-3 asg-stack"><a class="b" href="#/meet" data-asg-done>${TEXT.close}</a></div>`;
    if (link.canRenew()) return msg + `<div class="row mt-3 asg-stack"><a class="b" href="#/">${TEXT.close}</a><button class="b primary" type="button" data-asg-renew${part.busy() ? ' disabled' : ''}>${TEXT.askNew}</button></div>`;
    const choose = iphoneBrowser()
      ? `<button class="b" type="button" data-asg-continue${part.busy() ? ' disabled' : ''}>${TEXT.useHere}</button><button class="b primary" type="button" data-asg-copy>${TEXT.copyLink}</button>`
      : `<a class="b" href="#/">${TEXT.notNow}</a><button class="b primary" type="button" data-asg-continue${part.busy() ? ' disabled' : ''}>${TEXT.next}</button>`;
    return msg + `<p>${TEXT.linkIntro}</p><div class="row mt-3 asg-stack">${choose}</div>`;
  }
  const drawDay = createDayLines(() => $('#asg-day'), () => (part.link() || part.linkMsg() || !part.meet() ? '' : dayHtml(part.day(), esc, env.now())));
  const keepFocus = createFocusKeeper(() => (part.busy() ? null : $('#screen-title'))); // a redraw keeps the focus where it was
  function draw() {
    const box = $('#asg-body');
    if (!box) return;
    drawDay();
    keepFocus(box, () => drawBody(box));
  }
  function drawBody(box) {
    const title = $('#screen-title'), head = part.statement() && !part.link() && !part.linkMsg() && part.meet() ? TEXT.statementTitle : TEXT.myRounds;
    if (title.textContent !== head) title.textContent = head;
    const typed = $('#asg-paste') ? $('#asg-paste').value : '';
    if (part.link() || part.linkMsg()) { box.innerHTML = linkHtml(); return; }
    const rounds = part.rounds(), msg = part.message(), st = part.statement();
    if (!part.meet()) { box.innerHTML = `<p class="muted">${TEXT.noMeet}</p>` + pasteHtml(); if (typed) $('#asg-paste').value = typed; return; }
    // The statement comes from the server as plain text; it is shown as text, never as HTML.
    if (st) {
      const said = part.note();
      box.innerHTML = (msg ? `<p class="warn" role="alert" data-asg-msg>${esc(msg)}</p>` : '') + (said ? `<p class="muted" role="status" data-asg-note>${esc(said)}</p>` : '') + `<div class="asg-statement" data-asg-statement>${esc(st.text).replace(/\n/g, '<br>')}</div>`
        + `<div class="row mt-3 asg-stack"><a class="b quiet" href="#/">${TEXT.notNow}</a><button class="b primary" type="button" data-asg-accept${part.busy() ? ' disabled' : ''}>${TEXT.accept}</button></div>` + otherHtml();
      return;
    }
    const other = part.other(), first = other && other.first;
    const list = rounds == null ? `<p class="muted" role="status">${part.busy() ? TEXT.loading : ''}</p>`
      : rounds.length ? listHtml(rounds)
        : first || part.day().freeToGo ? '' : `<p class="muted">${TEXT.none}</p>`;
    const note = part.note();
    const said = (msg ? `<p class="warn" role="alert" data-asg-msg>${esc(msg)}</p>` : '') + (note ? `<p class="muted" role="status" data-asg-note>${esc(note)}</p>` : '');
    const another = `<button class="b quiet" type="button" data-asg-another aria-expanded="${pasteOpen}">${TEXT.another}</button></div>` + (pasteOpen ? pasteHtml() : '');
    // Free to go, and no round left: that line, a ballot or the other app's rounds when there are, and the way to another meet.
    if (part.day().freeToGo && rounds && !rounds.length) { box.innerHTML = said + otherHtml() + '<div class="asg-acts">' + another; if (typed && $('#asg-paste')) $('#asg-paste').value = typed; return; }
    box.innerHTML = said + list + otherHtml()
      + '<div class="asg-acts">' + (part.checkedIn() ? '' : `<button class="b" type="button" data-asg-checkin${part.busy() ? ' disabled' : ''}>${TEXT.checkIn}</button>`)
      + (part.alertsOffer() ? `<button class="b" type="button" data-asg-alerts>${TEXT.alerts}</button>` : '')
      + `<button class="b quiet" type="button" data-asg-reload${part.busy() ? ' disabled' : ''}>${TEXT.checkAgain}</button>` + another;
    if (typed && $('#asg-paste')) $('#asg-paste').value = typed; // a redraw keeps what the judge pasted until they use it
  }
  function listHtml(rounds) {
    const item = (r) => part.itemOf(part.meet(), r.panelId), { next, rest } = nextRound(rounds, item, env.now(), part.usable);
    const row = (r, big) => roundRowHtml(r, item(r), env.now(), Boolean(env.data.events.get(r.event.id)), part.busy(), big);
    return `<ul class="asg-list">${(next ? row(next, true) : '') + rest.map((r) => row(r, false)).join('')}</ul>`;
  }
  function onClick(ev) {
    const b = ev.target.closest('[data-asg-open], [data-asg-reload], [data-asg-accept], [data-asg-checkin], [data-asg-continue], [data-asg-renew], [data-asg-copy], [data-asg-paste], [data-asg-done], [data-asg-alerts], [data-asg-open-other], [data-asg-another]');
    if (!b) return;
    const d = b.dataset;
    if (d.asgReload !== undefined) { part.checkAgain(); return; }
    if (d.asgAnother !== undefined) { pasteOpen = !pasteOpen; draw(); const f = $('#asg-paste'); if (f) f.focus(); return; }
    if (d.asgOpenOther !== undefined) { part.openOther(); return; }
    if (d.asgAccept !== undefined) { part.accept(); return; }
    if (d.asgCheckin !== undefined) { part.checkIn(); return; }
    if (d.asgContinue !== undefined) { part.continueLink(); return; }
    if (d.asgRenew !== undefined) { part.renewLink(); return; }
    if (d.asgCopy !== undefined) { part.copyLink(); return; }
    if (d.asgDone !== undefined) { part.clearLinkMsg(); return; }
    if (d.asgAlerts !== undefined) { part.turnOnAlerts(); return; }
    if (d.asgPaste !== undefined) { const f = $('#asg-paste'); const text = f ? f.value : ''; if (f) f.value = ''; part.usePasted(text); return; }
    const id = part.open(d.asgOpen);
    if (id) env.go('round', id);
  }
  return {
    scope: 'meet',
    // #/meet/<meet id> (a tapped notification): that meet's rounds, when the device holds it.
    show(meetId) {
      part.setListOpen(true); pasteOpen = false; part.statementLine();
      // A meet not held yet (a judge with an account who comes from the other app): the account's meets are read first.
      if (meetId && !part.link() && !part.useMeet(meetId)) part.findMeet(meetId).then((held) => { if (held && stop) part.loadChecked(); });
      env.el.innerHTML = `<div class="screen-head"><a class="b quiet back" href="#/">${icon('chevron-left')}My day</a><h1 id="screen-title" tabindex="-1">${TEXT.myRounds}</h1></div>
        <div id="asg-day" class="asg-day" role="status"></div><div id="asg-body"></div>`;
      env.el.addEventListener('click', onClick);
      stop = part.onChange(draw);
      draw();
      if (part.meet() && !part.link()) part.loadChecked(); // a session check first
      $('#screen-title').focus();
    },
    hide() { env.el.removeEventListener('click', onClick); if (stop) stop(); stop = null; part.dropOther(); if (!part.link()) part.clearLinkMsg(); part.setListOpen(false); queueMicrotask(part.statementLine); }, // after the next screen shows: it may be My rounds again (another meet)
    run() { return false; },
  };
}
