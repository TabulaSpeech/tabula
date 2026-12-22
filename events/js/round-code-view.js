// Speech Events: the HTML of a team round opened with a code (events/js/round-code.js): the folded "Open a round with a
// code" on My day, the line on the Review screen, and the send sheet's body and buttons. Pure: text in, HTML text out.
// Styles: round-code.css (tokens only). No primary fill here: the screens keep their one main action.
import { escapeHtml as esc } from '../../core/sheets.js';
import { foldSummaryHtml } from './fold.js';
import { icon } from './icons.js';

// The fold on My day, below the day's cards. Closed until the judge opens it. A team picker only with 2 or more teams.
// s: { open, teams: [{ id, name }], team, code, msg, busy, text }
export function foldHtml(s) {
  const t = s.text;
  const pick = s.teams.length > 1 ? `<label class="field" for="rc-team">${esc(t.team)}<select id="rc-team">${s.teams.map((x) => `<option value="${esc(x.id)}"${x.id === s.team ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>` : '';
  return `<details class="fold rc-fold" id="rc-fold"${s.open ? ' open' : ''}>${foldSummaryHtml(esc(t.fold))}
    <form class="rc-form" id="rc-form" novalidate>${pick}
      <label class="field" for="rc-code">${esc(t.code)}<input id="rc-code" name="code" value="${esc(s.code || '')}" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="40" aria-describedby="rc-msg"></label>
      <button class="b" type="submit" id="rc-open"${s.busy ? ' aria-disabled="true"' : ''}>${esc(t.open)}</button>
      <p class="rc-msg" id="rc-msg" role="status" aria-live="polite">${esc(s.msg || '')}</p>
    </form></details>`;
}

// The Review screen's line for a team round. st: { text, button, done, ok, busy }. Send is the screen's one primary
// button while the ballot is not sent (a team round has no copy step). After an answer focus moves to the line (data-key rc-line), so it is read. Only a
// ballot the server took (ok) gets the done tint and check; an ended code or a ballot already there is plain text.
export function lineHtml(st, t, roomId = '') {
  const room = roomId ? ` data-rc-room="${esc(roomId)}"` : '';
  if (st.done) return `<div class="review-submit-line rc-line${st.ok ? ' is-done' : ''}"${room}><p tabindex="-1" data-key="rc-line" data-rc-line>${st.ok ? icon('circle-check') : ''}<span>${esc(st.text)}</span></p></div>`;
  return `<div class="review-submit-line rc-line"${room}><p tabindex="-1" data-key="rc-line" data-rc-line>${esc(st.text)}</p>${st.button ? `<button class="b primary" type="button" data-vact="rc-send" data-key="rc-send"${st.busy ? ' aria-disabled="true"' : ''}>${esc(st.button)}</button>` : ''}</div>`;
}

// The send sheet's body. s: { count: { n, of }, showName, err, text }. n null: the count is not given, so no count line, and no "each student".
export function sheetBodyHtml(s) {
  const t = s.text;
  return `<div class="rc-sheet-body">
    ${s.count.n === null ? '' : `<p>${esc(t.about(s.count.n, s.count.of))}</p>`}
    <p>${esc(s.count.n === null ? t.ownNoCount : t.own)}</p>
    <p class="muted">${esc(t.only)}</p>
    <label class="rc-check" for="rc-show-name"><input type="checkbox" id="rc-show-name"${s.showName ? ' checked' : ''}> ${esc(t.showName)}</label>
    <p class="rc-final">${esc(t.final)}</p>
    ${s.err ? `<p class="form-err" role="alert">${esc(s.err)}</p>` : ''}
  </div>`;
}
export const sheetFootHtml = (t) => `<div class="rc-sheet-acts"><button class="b quiet" type="button" data-rc="not-now">${esc(t.notNow)}</button><button class="b primary" type="button" data-rc="send">${esc(t.sendButton)}</button></div>`;

// The Review summary on a team round: whether the ballot was sent (the send sheet's words), never "Ranks not sent".
export function teamStatusText(room) {
  const t = room && room.teamRound;
  if (!t) return '';
  if (t.sent) return t.sent.n == null && t.sent.ok !== true ? 'Already has a ballot' : 'Ballot sent';
  if (t.uncertain) return 'Not confirmed'; // a try got no answer: the ballot may have gone
  return t.ended ? 'Code ended' : 'Ballot not sent';
}
// The line under the ranks on a team round: the ranks go with the ballot (there is nothing to copy).
export const TEAM_RANKS_NOTE = 'These ranks go with the ballot. Each student sees only their own rank.';
// The note under the reason for rank on a team round: it is not sent (the send sheet says the same).
export const TEAM_REASON_HINT = (title) => 'Your ' + String(title || 'reason for rank').toLowerCase() + ' stays on this device. It is not sent.';
// The tone of that state's pill: done when sent, in progress while not sent, neutral when the round is closed another
// way (a code that ended, a ballot already there), so a finished round never looks open.
export const teamStatusTone = (room) => { const w = teamStatusText(room); return w === 'Ballot sent' ? 'ok' : w === 'Ballot not sent' ? 'live' : w === 'Not confirmed' ? 'caution' : ''; };
