// Speech Events step S3 (docs/events/EXPERIENCE.md §1.2, §5.1, §5.3, §5.4): My day, the judge home at #/. It replaces
// the Rooms list. Sections: Now, Later today, Done (comments open), Done. A Standby card shows when today is on standby
// and nothing is in Now or Later today. The Now card counts down to the ranks-due time. Each card can be marked "I
// Mark submitted", moved to another room or cancelled, each with Undo.
// Design build 2026-11-24 (owner decision OD2 A, design review §2.1): one large "Up next" card (the round being judged,
// else the next one), then the other rounds as compact rows with a status pill and a "⋯" menu that holds Change room and
// Cancel round. Ranks due is a pill in words. The room shows as typed (bug 3).
// Groups 2026-11-30: below Up next, the rounds are grouped by tournament under one plain heading each (folds when the
// day has 2 or more groups), the rows are one or two short lines, the "⋯" menu is the shared core/menu.js, and the
// "may clear" banner is one neutral "Back up rounds" chip on the date line that opens a sheet (core/sheet.js).
// The rules are in cards.js; the builders at the top are pure (Node tests call them); createMydayScreen does the DOM.
import { escapeHtml as esc } from '../../core/sheets.js';
import { icon, iconButton } from './icons.js';
import { statusPillHtml } from './status-pill.js';
import { eventPillHtml } from './event-pill.js';
import { mydayModel, cardEvent, cardEventId, duePill, roomText, upNextItem, cancelCard, moveRoom, findById, ROOM_MAX } from './cards.js';
import { CARD_TOAST_KEY, cardChange, markSubmitted } from './card-change.js';
import { goStep } from './round-links.js';
import { sendState } from './assigned.js';
import { patchHtml } from './score-patch.js';
import { roomEvent, present, CUSTOM_EVENT } from './room.js';
import { dayOf } from './rooms.js';
import { routeHash } from './routes.js';
import { START_ROUND, CARD_SHORT_WORDS } from './state-words.js';
import { ranksDueMinOf, lastChangeAt, backupReminderDue, congressDay } from './settings.js';
import { BACKUP_AT_KEY, storageKept } from './store.js';
import { downloadBackup } from './settings-screen.js';
import { congressIO } from '../congress/store.js';
import { isStandalone } from '../../core/install-hint.js';
import { KEEP_BANNER_KEY, pageHint, sheetDue, backupChipDue, backupChipHtml, backupSheetText, backupSheetFootHtml, BACKUP_SHEET_TITLE, createInstallSheet } from './install-sheet.js';
import { openSheet } from '../../core/sheet.js';
import { createMenu } from '../../core/menu.js';

export const MD_TOAST_KEY = CARD_TOAST_KEY; // card-change.js owns the toast; the same key, so one toast shows at a time

// "just now", "12 min ago", "1 h 5 min ago": the time since check-in.
export function sinceText(from, now) {
  const m = Math.floor(Math.max(0, now - from) / 60000);
  if (m < 1) return 'just now';
  return m < 60 ? m + ' min ago' : Math.floor(m / 60) + ' h ' + (m % 60) + ' min ago';
}

// The key of an item: its card id, or its round id when it has no card yet.
export const itemKey = (it) => (it.card ? 'c:' + it.card.id : 'r:' + it.round.id);

// An assigned round whose ballot was submitted (assigned.js sendState id; 'none': not submitted yet): the card says where
// the ballot is, not how many speakers were timed. [status for the pill, word, short word]
const BALLOT_WORDS = Object.freeze({ sent: ['submitted', 'Ballot sent', 'Sent'], waiting: ['ballotOpen', 'Ballot waits to be sent', 'Not sent yet'], changed: ['ballotOpen', 'Changes not sent', 'Changes not sent'],
  refused: ['ballotOpen', 'Ballot refused', 'Refused'], signin: ['ballotOpen', 'Ballot not sent yet', 'Not sent yet'], closed: ['ballotOpen', 'Round closed', 'Closed'] });

// What one item shows: { key, eventId, short, name, title, meta, facts, tournament, status, word, shortWord, due,
// progress, startHash, openHash, goHash, goWord, canEdit, canSubmit }. goHash and goWord are the one main step
// (round-links.js goStep). meta (Up next) names the tournament; facts (a row, under its group heading) does not.
export function itemView(it, events) {
  const c = it.card, r = it.round;
  const ev = c ? cardEvent(events, c) : roomEvent(events, r);
  const custom = c ? c.eventKey === CUSTOM_EVENT : Boolean(r && r.customEvent);
  const eventId = custom ? CUSTOM_EVENT : c ? cardEventId(c) : r.eventId;
  const src = c || r;
  const title = [src.round, src.flight ? 'Flight ' + src.flight : ''].filter(Boolean).join(' · ') || 'Untitled round';
  const room = roomText(c ? c.roomLabel : r.roomLabel); // bug 3: "Room 214" as typed, never "Room Room 214"
  const meta = [it.earlier ? 'From ' + dayOf(src.createdAt) : '', room, src.tournament, src.level === 'elim' ? 'Elim' : ''].filter(Boolean).join(' · ');
  const facts = [it.earlier ? 'From ' + dayOf(src.createdAt) : '', room, src.level === 'elim' ? 'Elim' : ''].filter(Boolean).join(' · ');
  const live = it.status !== 'cancelled' && it.status !== 'done';
  const here = r ? present(r) : [];
  const startHash = c && it.status === 'notStarted' ? routeHash('start', c.id) : '';
  const openHash = r ? routeHash('round', r.id) : '';
  const ballot = live ? BALLOT_WORDS[it.ballot] : null; // set by draw() on an assigned round
  const go = ballot ? { word: 'Open the ballot', hash: openHash + '/review' } : goStep(it);
  return {
    key: itemKey(it),
    eventId,
    short: custom ? (r && r.customEvent && r.customEvent.short) || 'Custom' : ev ? ev.short || ev.name : eventId.toUpperCase(),
    name: custom ? 'Custom event' : ev ? ev.name : 'Event not on this device',
    title, meta, facts, tournament: tournamentOf(it), status: ballot ? ballot[0] : it.status, word: ballot ? ballot[1] : it.word, shortWord: ballot ? ballot[2] : CARD_SHORT_WORDS[it.status] || it.word, due: ballot ? null : it.due,
    progress: here.length && !ballot ? here.filter((e) => e.status === 'done').length + ' of ' + here.length + ' done' : '',
    startHash, openHash,
    goHash: go.hash, // round-links.js goStep: Start, Continue, Rank (or Rate) the room, Review and copy, or Open
    goWord: go.word,
    canEdit: live && it.status !== 'submitted',
    canSubmit: !ballot && (it.status === 'judging' || it.status === 'ranksIn'),
  };
}

// The tournament of an item: its card's, else its round's ('' when none).
export const tournamentOf = (it) => String((it.card && it.card.tournament) || (it.round && it.round.tournament) || '').trim();

// The heading of the group with no tournament.
export const OTHER_ROUNDS = 'Other rounds';

// The groups below Up next (pure): [{ name, items }]. next (the Up next item, or null) is left out. Items keep the
// model's order (its sections flattened: Now, Later today, Done (comments open), Done); groups keep the order in which
// they first appear, and the group with no tournament, "Other rounds", goes last.
export function mydayGroups(m, next) {
  const by = new Map(), other = [];
  for (const s of m.sections) {
    for (const it of s.items) {
      if (it === next) continue;
      const t = tournamentOf(it);
      if (!t) { other.push(it); continue; }
      if (!by.has(t)) by.set(t, []);
      by.get(t).push(it);
    }
  }
  const out = [...by].map(([name, items]) => ({ name, items }));
  if (other.length) out.push({ name: OTHER_ROUNDS, items: other });
  return out;
}

// The status pill of a round (top 10 #4, D2-A): a tint, an icon and the word, never the solid fill (the one solid
// shape on My day is the Up next card's main button). Finished work is green; in progress is a quiet tint.
const PILL = Object.freeze({ notStarted: ['outline', 'circle'], judging: ['live', 'circle-dashed'], ranksIn: ['live', 'list-ordered'], submitted: ['ok', 'circle-check'], done: ['ok', 'circle-check'], cancelled: ['outline', ''], ballotOpen: ['caution', 'circle'] });
export const roundPill = (v, word) => { const [tone, ic] = PILL[v.status] || ['', '']; return statusPillHtml(tone, word || v.word, ic); };
const DUE_TONE = { caution: 'caution', late: 'err' };

// The ranks-due pill in words (design review §2.1 change 3). update() redraws its text and tone each second.
export function dueHtml(due, now) {
  const p = duePill(due, now);
  return p ? statusPillHtml(DUE_TONE[p.tone] || '', p.text, '', { cls: 'md-due', attrs: `data-due="${due}"` }) : '';
}

// The "⋯" button: the rare steps sit behind it, with the destructive one last and set apart. The menu itself is the
// shared core/menu.js, made after each draw (createMydayScreen).
function moreHtml(v) {
  if (!v.canEdit) return '';
  return iconButton('ellipsis', 'More for ' + v.short + ' ' + v.title, 'iconbtn md-more', 'data-act="menu"');
}
// The items of a round's "⋯" menu (pure): Mark submitted, Change room, Cancel round (danger: last, set apart).
// withSubmit: on a row still judging, "Mark submitted" is not the next step, so it waits here as the first item instead of on the row. Up next passes false (its own
// button shows it). value is the step createMydayScreen runs.
export function rowMenuItems(v, withSubmit) {
  if (!v.canEdit) return [];
  return [
    withSubmit && v.canSubmit ? { label: 'Mark submitted', value: 'submit' } : null,
    { label: 'Change room', value: 'room' },
    { label: 'Cancel round', value: 'cancel', danger: true },
  ].filter(Boolean);
}
// D5 A: the row keeps the button only where submitting is the next step (the ranks are copied, status "ranksIn").
const rowSubmits = (v) => v.status === 'ranksIn';
const rowSubmitHtml = (v) => (v.canSubmit ? '<button class="b small md-submit" type="button" data-act="submit">Mark submitted</button>' : '');
const nextSubmitHtml = (v) => (v.canSubmit ? '<button class="b" type="button" data-act="submit">Mark submitted</button>' : '');
const evPill = (v) => eventPillHtml(v.eventId, v.name, v.short, { title: true });

// One compact row as HTML text (groups 2026-11-30). Line 1: event pill, round title (the link
// that opens it; it holds "Flight X"), the short status word, "Mark submitted" when it is the next step, and "⋯".
// Line 2, only when there are facts: "From <day>", room, Elim, the ranks-due pill. A row whose ranks are copied puts
// its status first on line 2, so line 1 still fits at 340 px. The full status word is in the row's accessible name.
// The tournament is the group heading, not on the row.
export function cardHtml(v, now) {
  const label = v.short + ' ' + v.title;
  const submits = rowSubmits(v);
  const pill = `<span class="md-pills">${roundPill(v, v.shortWord)}</span>`;
  const title = `<span class="md-title">${esc(v.title)}</span>`;
  const due = dueHtml(v.due, now);
  const line2 = [submits ? pill : '', v.facts ? `<span class="muted md-meta">${esc(v.facts)}</span>` : '', due].filter(Boolean).join('');
  return `<li class="md-row" data-item="${esc(v.key)}" tabindex="-1" aria-label="${esc(label + ', ' + v.word)}">
    <div class="md-row-1">${evPill(v)}${v.goHash ? `<a class="md-row-main" href="${esc(v.goHash)}" aria-label="${esc(v.goWord + ' ' + label)}">${title}</a>` : `<span class="md-row-main">${title}</span>`}${submits ? '' : pill}${submits ? rowSubmitHtml(v) : ''}${moreHtml(v)}</div>
    ${line2 ? `<div class="md-row-2">${line2}</div>` : ''}
  </li>`;
}

// The "Up next" card as HTML text (owner decision OD2 A): the one round to go to now, large, with one primary button.
export function upNextHtml(v, now) {
  const label = v.short + ' ' + v.title;
  const facts = [v.progress ? `<span class="md-progress">${esc(v.progress)}</span>` : '', dueHtml(v.due, now)].filter(Boolean).join('');
  return `<section class="md-next" aria-labelledby="md-h-next"><h2 id="md-h-next">Up next</h2>
    <div class="md-next-card" data-item="${esc(v.key)}" tabindex="-1" aria-label="${esc(label + ', ' + v.word)}">
      <div class="md-card-top">${evPill(v)}<span class="md-next-title">${esc(v.title)}</span>${roundPill(v)}</div>
      ${v.meta ? `<p class="md-next-meta">${esc(v.meta)}</p>` : ''}
      ${facts ? `<p class="md-facts">${facts}</p>` : ''}
      <div class="md-act">${v.goHash ? `<a class="b primary md-go" href="${esc(v.goHash)}">${esc(v.goWord)}${icon('arrow-right', 20)}</a>` : ''}${nextSubmitHtml(v)}${moreHtml(v)}</div>
    </div></section>`;
}

// The end-of-day reminder (settings.js backupReminderDue says when): the rounds live only in this browser, so a backup
// file is the copy that survives a cleared browser or a shared laptop.
export const backupReminderHtml = () => `<section class="md-backup" aria-labelledby="md-bk-h">
      <h2 id="md-bk-h">Done for the day?</h2>
      <p>Your rounds are saved only in this browser. Download a backup so you keep a copy.</p>
      <div class="md-act"><button class="b" type="button" id="md-backup">Download backup</button>
        <button class="b quiet" type="button" id="md-backup-later">Not now</button></div>
    </section>`;

// The whole screen as HTML text. m: mydayModel(...); day: today's Day or null; events: the registry.
// congress (optional): [{ id, label }], today's Congress chambers (events/congress/store.js congressToday, via env). A Congress chamber in use counts as a ballot, so Standby does not show.
// unused (slot 6): it held the key of the item whose "⋯" menu was open; the menu is now core/menu.js, made after the
// draw. The slot stays so the 8 arguments keep their places.
// reminder (optional): true shows the end-of-day backup reminder.
// chip (optional): HTML text for the date line, the "Back up rounds" chip (install-sheet.js backupChipHtml). It does
// not show while the end-of-day reminder shows.
export function mydayHtml(m, day, events, now, congress, unused, reminder, chip) {
  const next = upNextItem(m);
  const groups = mydayGroups(m, next);
  // When a group heading names a tournament, the date line shows only the date. With no named group (no rows, or only
  // "Other rounds") it still names the day's tournament, so the name never drops off the screen.
  const named = groups.filter((g) => g.name !== OTHER_ROUNDS).length;
  const date = named ? dayOf(now) : [dayOf(now), day && day.tournament].filter(Boolean).join(' · ');
  const chipHtml = reminder ? '' : chip || '';
  const chambers = Array.isArray(congress) ? congress : [];
  const busy = m.sections[0].items.length + m.sections[1].items.length + chambers.length > 0;
  const standby = m.standby && !chambers.length ? `<section class="md-standby" aria-labelledby="md-sb-h">
      <h2 id="md-sb-h">On standby</h2>
      <p>No ballot yet.</p>
      ${Number.isFinite(day.checkInAt) ? `<p class="muted">Checked in <span data-since="${day.checkInAt}">${esc(sinceText(day.checkInAt, now))}</span>.</p>` : ''}
      <div class="md-act"><a class="b primary" href="${esc(routeHash('pick'))}" id="md-got">I got a ballot</a>
        <button class="b quiet" type="button" id="md-standby-off">Leave standby</button></div>
    </section>` : '';
  const note = m.commentsNote ? `<p class="md-note" role="note"><strong>Comments still open.</strong> Finish them before you leave.</p>` : '';
  const nextHtml = next ? upNextHtml(itemView(next, events), now) : '';
  // One heading per tournament. With 2 or more tournaments each group folds (open at first); with one there is no
  // fold ("Other rounds" alone does not count as a second tournament).
  const fold = named > 1;
  const secs = groups.map((g, i) => {
    const h = `<h2 id="md-g-${i}" class="md-grp-h">${esc(g.name)}</h2>`;
    const list = `<ul class="md-list">${g.items.map((it) => cardHtml(itemView(it, events), now)).join('')}</ul>`;
    // The fold is the shared one (fold.js, app.css .fold-row): a plus / minus cue, never a chevron.
    return `<section class="md-sec md-grp" aria-labelledby="md-g-${i}">${fold ? `<details class="fold md-fold" open><summary class="fold-row">${h}${icon('plus', 20)}${icon('minus', 20)}</summary>${list}</details>` : h + list}</section>`;
  }).join('');
  const cong = chambers.length ? `<section class="md-sec" aria-labelledby="md-h-congress"><h2 id="md-h-congress">Congress <span class="muted">${chambers.length}</span></h2>
      <ul class="md-list">${chambers.map((c) => `<li class="md-row">${statusPillHtml('', 'Congress', '', { cls: 'md-ev' })}<a class="md-row-main" href="${esc(routeHash('chamber', c.id))}" aria-label="${esc('Open ' + c.label)}"><span class="md-title">${esc(c.label)}</span></a></li>`).join('')}</ul></section>` : '';
  const empty = !m.items.length && !m.standby && !chambers.length ? '<p class="muted md-empty">No ballots yet today.</p>' : '';
  const standbyOn = !m.standby && !busy ? '<button class="b" type="button" id="md-standby-on">I am on standby</button>' : '';
  return `<div class="screen-head"><h1 id="screen-title" tabindex="-1">My day</h1><a class="b${next ? '' : ' primary'}" id="md-start" href="${esc(routeHash('pick'))}">${icon('plus')}${esc(START_ROUND)}</a>${standbyOn}</div>
    <p class="muted md-sub"><span class="md-date">${esc(date)}</span>${chipHtml}</p>
    ${standby}${note}${reminder ? backupReminderHtml() : ''}${empty}${nextHtml}${secs}${cong}
    <p class="muted md-foot">Older rounds are in <a href="${esc(routeHash('history'))}">History</a>.</p>`;
}

// env: { el, ui, data, now, rooms(), day (day-store.js), settings() }.
export function createMydayScreen(env) {
  const $ = (s) => env.el.querySelector(s);
  let showing = false, tick = null, model = null;
  let menus = []; // the "⋯" menus (core/menu.js) of the rounds drawn now
  let backup = null; // the open backup sheet (core/sheet.js), or null
  let dismissedAt = null; // the last-change time the judge said "Not now" to (this tab only: it shows again after a new change)
  let kept = 'unknown'; // storageKept's answer, read each time My day shows
  let redrawAfterSheet = false; // the storage answer came while the sheet was open
  let lateRedraw = false; // the storage answer came while a row menu or the backup sheet was open
  let drawnBallots = ''; // where the ballots of the assigned rounds were at the last draw
  let fromChip = false; // the install sheet was opened from the backup sheet ("How to keep it")
  // When the sheet closes after a deferred redraw, the element it would give focus back to is gone: focus the title.
  const sheet = createInstallSheet(env, () => downloadBackup(env, false), () => {
    const chip = fromChip; fromChip = false;
    if ((!redrawAfterSheet && !lateRedraw) || !showing) return;
    redrawAfterSheet = false;
    draw(null);
    // Opened from the backup sheet's "How to keep it": focus goes back to the chip when it is still there.
    if (chip) { const c = $('#md-backup-chip'); if (c) c.focus(); }
  });
  const congressState = () => (env.store ? congressIO(env.store).read() : null);
  const hasWork = () => lastChangeAt(env.rooms(), env.day.cards(), congressState()) > 0;

  const dropMenus = () => { for (const m of menus) m.destroy(); menus = []; };
  const layerOpen = () => Boolean(backup && backup.isOpen()) || menus.some((m) => m.isOpen());
  const mayClear = () => kept === 'may-clear' && !isStandalone();

  // Where the submitted ballot of an assigned round is now ('' for any other round).
  // One stopped by the sign-in alone was not refused by the organiser: it is only not sent yet.
  const ballotOf = (r) => {
    if (!env.assigned || !r || !r.assigned) return '';
    const item = env.assigned.itemOfRoom(r);
    return item && item.status === 'refused' && item.error === 'signin' ? 'signin' : sendState(r, item).id;
  };
  const ballotsOf = (rounds) => rounds.map(ballotOf).join();

  function draw(focusKey) {
    dropMenus();
    lateRedraw = false; // this draw reads the latest storage answer
    const day = env.day.today();
    const cards = env.day.cards(), rounds = env.rooms();
    model = mydayModel({ day, cards, rounds, now: env.now(), ranksDueMin: ranksDueMinOf(env.settings()) });
    for (const it of model.items) it.ballot = ballotOf(it.round);
    drawnBallots = ballotsOf(rounds);
    // Today's Congress chambers, each marked open until its sessions today are handed in (settings.js congressDay), so
    // a Congress-only day gets the backup reminder too.
    const cong = congressState();
    const chambers = cong ? congressDay(cong, env.now()) : env.congressToday ? env.congressToday(env.now()) : [];
    const reminder = Boolean(env.store) && backupReminderDue({ model, chambers, lastChange: lastChangeAt(rounds, cards, cong), lastBackupAt: env.store.get(BACKUP_AT_KEY, null), dismissedAt });
    const chip = Boolean(env.store) && backupChipDue({ kept, standalone: isStandalone(), dismissedDay: env.store.get(KEEP_BANNER_KEY, null), now: env.now(),
      hasWork: lastChangeAt(rounds, cards, cong) > 0, lastBackupAt: env.store.get(BACKUP_AT_KEY, null) }) ? backupChipHtml() : '';
    env.el.innerHTML = mydayHtml(model, day, env.data.events, env.now(), chambers, null, reminder, chip);
    if (env.roundCode) env.roundCode.mountFold(env.el); // the folded "Open a round with a code" (round-code.js), only while it is on
    makeMenus();
    focusItem(focusKey);
  }
  // One core/menu.js menu per "⋯" button. Each item runs the step for its own round (the key is held here).
  function makeMenus() {
    for (const b of env.el.querySelectorAll('[data-act="menu"]')) {
      const el = b.closest('[data-item]');
      if (!el) continue;
      const key = el.dataset.item, onRow = el.classList.contains('md-row');
      menus.push(createMenu(b, {
        items: () => {
          const it = model && model.items.find((x) => itemKey(x) === key);
          if (!it) return [];
          const v = itemView(it, env.data.events);
          return rowMenuItems(v, onRow && !rowSubmits(v)).map((x) => Object.assign({}, x, { run: () => act(key, x.value) }));
        },
        escLayer: env.ui.escLayer, align: 'end', onClose: afterLayer,
      }));
    }
  }
  // After a row menu or the backup sheet closes: the storage answer that came while it was open redraws now, unless
  // another dialog is up (the step's own draw then shows it). Focus stays on the same round, else the title.
  function afterLayer() {
    setTimeout(() => {
      if (!lateRedraw || !showing || layerOpen() || sheet.isOpen() || document.querySelector('[aria-modal="true"]')) return;
      const a = document.activeElement, inside = env.el.contains(a);
      const item = inside && a.closest('[data-item]'), onMore = Boolean(item && a.dataset.act === 'menu'), onChip = a && a.id === 'md-backup-chip';
      draw(item || onChip ? undefined : inside ? null : undefined);
      if (item) { const el = itemEl(item.dataset.item); const b = el && onMore ? el.querySelector('[data-act="menu"]') : el; (b || $('#screen-title')).focus(); }
      if (onChip) ($('#md-backup-chip') || $('#screen-title')).focus();
    }, 0);
  }

  // The backup sheet, from the "Back up rounds" chip: one sentence and up to three buttons.
  function openBackup() {
    const howTo = Boolean(pageHint());
    backup = openSheet({
      title: BACKUP_SHEET_TITLE, escLayer: env.ui.escLayer, behind: 'header, main', className: 'md-bk-sheet', keys: false,
      opener: () => $('#md-backup-chip') || $('#screen-title'),
      onClose: () => { backup = null; afterLayer(); },
      render(body) { body.innerHTML = `<p class="md-bk-text">${esc(backupSheetText(mayClear()))}</p>`; },
      renderFoot(foot) {
        foot.innerHTML = backupSheetFootHtml(howTo);
        if (foot.dataset.bkWired) return; // renderFoot runs again on a refresh: one listener only
        foot.dataset.bkWired = '1';
        foot.addEventListener('click', (e) => {
          const b = e.target.closest('button[data-bk]');
          if (!b || !backup) return;
          const s = backup;
          if (b.dataset.bk === 'how') { s.close(); fromChip = true; sheet.open(pageHint(), { hasWork: hasWork(), auto: false }); return; } // focus comes back to the chip
          s.close(false);
          if (b.dataset.bk === 'download') downloadBackup(env, false);
          env.store.set(KEEP_BANNER_KEY, dayOf(env.now()));
          draw(null); // the chip is gone: focus goes to the title
        });
      },
    });
  }
  // The item element of a key, found by position (an id never goes in a CSS selector).
  const itemEl = (key) => [...env.el.querySelectorAll('[data-item]')].find((x) => x.dataset.item === key) || null;
  // Focus an item by its key (found by position, never by putting an id in a CSS selector), else the title.
  function focusItem(key) {
    if (key === undefined) return;
    const el = key ? itemEl(key) : null;
    (el || $('#screen-title')).focus();
  }
  // The countdowns and the check-in time redraw each second; nothing else changes, so focus stays put.
  function update() {
    const now = env.now();
    // A ballot that waited went (or was refused): the card says so. Not under an open menu or sheet.
    if (env.assigned && !layerOpen() && !sheet.isOpen() && ballotsOf(env.rooms()) !== drawnBallots) {
      drawnBallots = ballotsOf(env.rooms());
      let whole = false;
      for (const it of model.items) {
        const is = it.round && env.rooms().find((r) => r.id === it.round.id), el = itemEl(itemKey(it));
        if (!is || !el || ballotOf(is) === it.ballot) continue;
        // In place, so the focus and the folds stay. A card with no ballot before or after has other buttons: all is drawn.
        if (!BALLOT_WORDS[it.ballot] || !BALLOT_WORDS[ballotOf(is)]) { whole = true; continue; }
        Object.assign(it, { round: is, ballot: ballotOf(is) });
        const v = itemView(it, env.data.events), t = document.createElement('template');
        t.innerHTML = el.classList.contains('md-row') ? cardHtml(v, now) : upNextHtml(v, now);
        const next = t.content.querySelector('[data-item]');
        el.setAttribute('aria-label', next.getAttribute('aria-label'));
        patchHtml(el, next.innerHTML);
      }
      if (whole) { const a = document.activeElement, item = env.el.contains(a) && a.closest('[data-item]'); draw(item ? item.dataset.item : undefined); }
    }
    for (const el of env.el.querySelectorAll('[data-due]')) {
      const p = duePill(Number(el.dataset.due), now);
      if (!p) continue;
      el.textContent = p.text;
      el.classList.toggle('caution', p.tone === 'caution');
      el.classList.toggle('err', p.tone === 'late');
    }
    for (const el of env.el.querySelectorAll('[data-since]')) el.textContent = sinceText(Number(el.dataset.since), now);
  }

  // The item of a key, with a card made for it when it has none (a round from before S3). null when that fails.
  function cardFor(key) {
    const it = model && model.items.find((x) => itemKey(x) === key);
    if (!it) return null;
    if (it.card) return findById(env.day.cards(), it.card.id);
    const c = env.day.adopt(it.round);
    if (!c) env.ui.toast('This change was not saved. The device storage is full or blocked.', { kind: 'error', key: MD_TOAST_KEY });
    return c;
  }

  // Save a changed card, with a toast whose Undo puts back the card as it was (card-change.js). Focus stays on the card.
  const redrawFor = (card) => () => { if (!showing) return false; draw('c:' + card.id); return true; };
  const change = (before, after, message, what) => cardChange(env, before, after, message, what, redrawFor(after));

  function onClick(e) {
    const t = e.target;
    if (t.id === 'md-standby-on') { if (env.day.setStandby(true)) { draw(); $('#md-got').focus(); } return; }
    if (t.id === 'md-backup') { downloadBackup(env, false); draw(null); return; }
    if (t.id === 'md-backup-later') { dismissedAt = lastChangeAt(env.rooms(), env.day.cards(), congressState()); draw(null); return; }
    if (t.closest('#md-backup-chip')) { openBackup(); return; }
    if (t.id === 'md-standby-off') { if (env.day.setStandby(false)) { draw(); const b = $('#md-standby-on') || $('#screen-title'); b.focus(); } return; }
    const b = t.closest('button[data-act]');
    if (!b) return;
    // The "⋯" button is core/menu.js's own: it opens the menu. It must not reach cardFor(), which would save a card.
    if (b.dataset.act === 'menu') return;
    const li = b.closest('[data-item]');
    if (li) act(li.dataset.item, b.dataset.act);
  }

  // One step on one round (a row button or a "⋯" menu item): submit, cancel or room.
  async function act(key, what) {
    const c = cardFor(key);
    if (!c) { draw(); return; }
    const name = [c.round || 'the round', c.tournament].filter(Boolean).join(', ');
    if (what === 'submit') markSubmitted(env, c, redrawFor(c));
    if (what === 'cancel') change(c, cancelCard(c, env.now()), 'Cancelled ' + name + '.', 'cancel ' + name);
    if (what === 'room') {
      const label = await env.ui.ask({ title: 'Moved to another room?', input: { label: 'Room', value: c.roomLabel || '', maxLength: ROOM_MAX, emptyError: 'Type the room, for example 204.' },
        buttons: [{ label: 'Cancel', value: null }, { label: 'Save room', value: true, kind: 'primary' }], cancelValue: null });
      if (typeof label !== 'string' || !showing) { if (showing) draw('c:' + c.id); return; }
      const cur = findById(env.day.cards(), c.id) || c;
      change(cur, moveRoom(cur, label), 'Moved to ' + roomText(label) + '.', 'move to ' + roomText(label)); // bug 3: never "room Room 214"
    }
  }

  return {
    scope: 'myday',
    show() {
      showing = true;
      env.el.addEventListener('click', onClick);
      draw(null);
      tick = setInterval(update, 1000);
      // The browser's answer on keeping the data comes later; the banner appears only if it changes what shows, and
      // focus is not moved.
      storageKept().then((state) => {
        if (state === kept) return;
        kept = state;
        if (!showing) return;
        // A redraw now would remove the element the open sheet gives focus back to, so it waits for the sheet to close.
        if (sheet.isOpen()) { redrawAfterSheet = true; return; }
        if (layerOpen()) { lateRedraw = true; return; } // the backup sheet or a row menu: runs when it closes
        const inside = env.el.contains(document.activeElement), was = inside ? document.activeElement.id : '';
        draw();
        if (inside) { const el = was && document.getElementById(was); (el || $('#screen-title')).focus(); }
      }).catch(() => {});
      // Safari on iPhone and iPad: the "Add to Home Screen" sheet, at most once a day.
      const hint = pageHint();
      if (env.store && sheetDue({ hint, standalone: isStandalone(), pref: sheet.pref(), now: env.now() })) { fromChip = false; sheet.open(hint, { hasWork: hasWork(), auto: true }); }
    },
    hide() {
      showing = false;
      redrawAfterSheet = false;
      lateRedraw = false;
      if (backup && backup.isOpen()) backup.close(false);
      backup = null;
      dropMenus();
      sheet.close(); // leaving My day (browser Back) never leaves the sheet over the next screen
      clearInterval(tick); tick = null;
      env.el.removeEventListener('click', onClick);
    },
    // After a delete's Undo (History or a round), the list redraws; focus goes to the title, not the page body.
    refresh() { if (showing) draw(null); },
  };
}

(globalThis.TabulaEvents = globalThis.TabulaEvents || {}).myday = Object.freeze({ MD_TOAST_KEY, OTHER_ROUNDS, backupReminderHtml, sinceText, itemKey, itemView, tournamentOf, mydayGroups, rowMenuItems, dueHtml, cardHtml, upNextHtml, mydayHtml });
