// Speech Events, Congress Log: the speech sheet. Work on one speech happens in the shared detail sheet (core/sheet.js),
// one speech at a time, with Previous / Next through the session's speeches ("3 of 9"). In order: the timer while the
// speech is live (one main button), the item, side and type as chips that each open a menu (core/menu.js), the points
// as cells, the notes on what counts, the comment, then "⋯" for the rare actions and "Done".
// The builders and the menu items at the top are pure (Node tests). createSpeechSheet() does the DOM work for
// session-screen.js, which keeps the actions: this file only draws, measures and forwards events.
import { escapeHtml as esc } from '../../core/sheets.js';
import { pointsRange } from '../../core/points.js';
import { openSheet } from '../../core/sheet.js';
import { createMenu } from '../../core/menu.js';
import { mountAdjustBody } from '../js/adjust-time.js';
import { icon, iconButton } from '../js/icons.js';
import { legislatorOf } from './chamber.js';
import { TYPES, TYPE_WORDS, SIDES, SIDE_WORDS, PENALTY_WORDS, minSec, needsReason, countedPoints, timerView } from './speech.js';
import { scaleText, ranksOnly } from './profiles.js';
import { timerHtml, goButton } from './views.js';

// ---------- pure rules ----------
export const CELL_PX = 44; // the smallest tap target a judge can hit fast on a phone (device check)

// How many columns the points cells use: all in one row when they fit at 44 px each, else two rows.
// innerWidth: the measured width of the sheet's body content (px); gap: the space between cells (px).
export function pointColumns(count, innerWidth, gap) {
  if (!(count > 0)) return 0;
  return count * CELL_PX + (count - 1) * gap <= innerWidth ? count : Math.ceil(count / 2);
}

const speechOf = (session, id) => session.speeches.find((s) => s.id === id) || null;
// This speech is the legislator's nth in the session (from 1).
const nthOf = (session, sp) => session.speeches.filter((s) => s.legislatorId === sp.legislatorId).findIndex((s) => s.id === sp.id) + 1;
const isLive = (session, sp) => Boolean(session.live && session.live.speechId === sp.id);

// The sheet title: "A12 · speech 2 · 2 min 51" (the time once the speech has some and is not live).
export function speechTitle(chamber, session, speechId) {
  const sp = speechOf(session, speechId);
  if (!sp) return '';
  const l = legislatorOf(chamber, sp.legislatorId);
  return [l ? l.code : '?', 'speech ' + nthOf(session, sp), !isLive(session, sp) && sp.speakMs ? minSec(sp.speakMs) : ''].filter(Boolean).join(' · ');
}

// The choices behind one chip: field 'itemId' (the docket), 'side' or 'type'. Each is { label, value, hint } and the
// current one says "Current".
export function chipItems(chamber, session, speechId, field) {
  const sp = speechOf(session, speechId);
  if (!sp) return [];
  const mark = (v) => (v === sp[field] ? 'Current' : '');
  if (field === 'itemId') {
    return chamber.docket.map((d) => ({ label: d.title + (d.debatedInSession && d.debatedInSession !== session.number ? ' (done in session ' + d.debatedInSession + ')' : ''), value: d.id, hint: mark(d.id) }));
  }
  if (field === 'side') return SIDES.map((v) => ({ label: SIDE_WORDS[v], value: v, hint: mark(v) }));
  if (field === 'type') return TYPES.map((v) => ({ label: TYPE_WORDS[v], value: v, hint: mark(v) }));
  return [];
}

// The "⋯" menu: "End speech" first while the speech is live and still in its speech phase (the main button then reads
// "Start questions"); the two penalties on rules with points ("On" when set); then "Remove this speech…" last, set
// apart. Each item is { label, value, hint?, group, danger? }; value is the action, key the penalty.
export function speechMenuItems(chamber, session, speechId) {
  const sp = speechOf(session, speechId);
  if (!sp) return [];
  const out = [];
  if (isLive(session, sp) && session.live.phase === 'speech') out.push({ label: 'End speech', value: 'end', group: 'timer' });
  if (!ranksOnly(chamber.profile)) {
    for (const k of Object.keys(PENALTY_WORDS)) out.push({ label: PENALTY_WORDS[k], value: 'penalty', key: k, hint: sp.penalty === k ? 'On' : '', group: 'penalty' });
  }
  out.push({ label: 'Remove this speech…', value: 'remove', group: 'remove', danger: true });
  return out;
}

// One chip: its name and its value, with a menu behind it.
const chipHtml = (field, name, value) => `<button class="chip cg-chip" type="button" data-cact="chip" data-field="${field}" data-key="chip-${field}" aria-haspopup="menu" aria-label="${esc(name)}: ${esc(value)}"><span class="cg-chip-k">${esc(name)}</span> <span class="cg-chip-v">${esc(value)}</span>${icon('chevron-down', 16)}</button>`;

// The quiet "Adjust" under the live timer (icon and word): it swaps the body to the Adjust step.
export const ADJUST_BUTTON = `<button class="b quiet cg-adjust" type="button" data-cact="adjust" data-key="adjust">${icon('sliders-horizontal')}Adjust</button>`;

// The Adjust step for the live speech as HTML text: a slot for the shared Adjust controls (events/js/adjust-time.js
// mountAdjustBody fills it), then "Back" and the same main timer button in its fixed spot. '' with no live speech.
export function adjustStepHtml(session, now, blockMs) {
  const t = timerView(session, now, blockMs);
  if (!t) return '';
  return `<div class="cg-sheet-body cg-adjust-step">
    <div class="cg-adjust-mount"></div>
    <div class="cg-sheet-foot"><button class="b" type="button" data-cact="adjust-back" data-key="adjust-back">Back</button>${goButton(t, 'b primary timer-go', 'go', false)}</div>
  </div>`;
}

// The sheet body for one speech as HTML text.
export function speechSheetHtml(chamber, session, speechId, now) {
  const sp = speechOf(session, speechId);
  if (!sp) return '';
  const p = chamber.profile;
  const noPts = ranksOnly(p);
  const nth = nthOf(session, sp);
  const counted = countedPoints(sp, p, nth);
  const capped = p.scoredSpeechCap && nth > p.scoredSpeechCap;
  const item = chamber.docket.find((d) => d.id === sp.itemId);
  const chips = (chamber.docket.length ? chipHtml('itemId', 'Item', item ? item.title : 'None') : '<button class="chip cg-chip" type="button" data-key="chip-itemId" disabled>No docket items</button>')
    + chipHtml('side', 'Side', SIDE_WORDS[sp.side] || sp.side) + chipHtml('type', 'Type', TYPE_WORDS[sp.type] || sp.type);
  let points = '';
  if (noPts) points = `<p class="field-help">${esc(p.name)} gives no points. Write the comment, then rank at the end.</p>`;
  else {
    const r = pointsRange(p.scale, { min: 1, max: 8 });
    const cells = [];
    for (let n = r.min; n <= r.max; n++) cells.push(`<button class="cg-cell cg-pt${sp.points === n ? ' on' : ''}" type="button" aria-pressed="${sp.points === n}" data-cact="points" data-value="${n}" data-key="pt-${n}">${n}</button>`);
    points = `<div class="field cg-pts-field"><span id="cg-pts-label">Points <span class="muted">(${esc(scaleText(p.scale))})</span></span>
      <div class="cg-pt-grid" role="group" aria-labelledby="cg-pts-label" data-count="${cells.length}">${cells.join('')}</div></div>`;
  }
  const note = [];
  if (counted != null && counted !== sp.points) note.push(`Counts as ${counted}.`);
  if (capped) note.push(`Only the first ${p.scoredSpeechCap} speeches of each legislator get points under ${p.name}.`);
  if (sp.penalty === 'wrongSide') note.push(p.wrongSideMax != null ? `Wrong side: no more than ${p.wrongSideMax} points. It still counts for precedence.` : `Wrong side: ${p.wrongSideOff} points off (at least). It still counts for precedence.`);
  if (sp.penalty === 'offFloor') note.push('Not on the floor: 0 points. It still counts for precedence.');
  return `<div class="cg-sheet-body">
    ${isLive(session, sp) ? timerHtml(session, now, p.questionBlockMs) + ADJUST_BUTTON : ''}
    <div class="cg-chips" role="group" aria-label="Item, side and type">${chips}</div>
    ${points}
    ${note.length ? `<p class="field-help cg-notes">${note.map(esc).join(' ')}</p>` : ''}
    <label class="field cg-comment"><span>Comment</span><textarea id="cg-comment" data-cfield="comment" data-key="comment" rows="5" placeholder="What worked, what to fix. Name a moment.">${esc(sp.comment)}</textarea></label>
    <p class="cg-reason" id="cg-reason" role="status">${needsReason(sp, p) ? esc(`Below ${p.reasonBelow}: write a specific reason. You can still save.`) : ''}</p>
    <div class="cg-sheet-foot">${iconButton('ellipsis', 'More for this speech', 'iconbtn cg-more', 'data-key="more" aria-haspopup="menu"')}<button class="b" type="button" data-cact="close" data-key="close">Done</button></div>
  </div>`;
}

// ---------- the page part ----------
// createSpeechSheet(deps) returns the controller of the one speech sheet on the Log.
// deps: {
//   env        the screen's env: ui.escLayer (the Esc stack), and openSheet / createMenu to replace the shared ones
//              (Node rigs pass fakes).
//   parts()    the saved { s: session, c: chamber } now.
//   now()      the clock.
//   on         { click, input, change, focusout }: the screen's own handlers, bound on the sheet's panel too (the
//              panel lives at the end of <body>, outside the screen element).
//   choose(field, value)  a chip menu choice; menu(item)  a "⋯" menu choice.
//   opener()   where the focus goes back to when the sheet closes; moved(id)  after Previous / Next;
//   closed()   after the sheet has closed.
//   adjustOpts()  the options for mountAdjustBody on the live speech (used, limit, onAdjust, onSet, onReset, ...).
// }
// Returns { show(id, focusKey), refresh(focusKey), close(), isOpen(), item(), contains(node), find(selector),
//           adjust(on), adjusting(), paint(now), destroy() }. adjust(true) swaps the body to the Adjust step (only
//   on the live speech; it goes back by itself when the speech ends or another speech shows).
export function createSpeechSheet(deps) {
  const env = deps.env;
  let sheet = null;
  let menus = [];
  let adjusting = false;
  let adj = null; // the mounted Adjust controls, while the Adjust step shows
  const drop = () => { menus.forEach((m) => m.destroy()); menus = []; if (adj) { adj.destroy(); adj = null; } };

  // The points cells: one row when all fit at 44 px, else two (pointColumns), from the body's measured width.
  function fit() {
    const grid = sheet && sheet.body && sheet.body.querySelector ? sheet.body.querySelector('.cg-pt-grid') : null;
    if (!grid || typeof getComputedStyle !== 'function') return;
    const cs = getComputedStyle(sheet.body);
    const w = sheet.body.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
    if (!(w > 0)) return;
    const gap = parseFloat(getComputedStyle(grid).columnGap) || 4;
    grid.style.setProperty('--cols', String(pointColumns(Number(grid.dataset.count), w, gap)));
  }

  function menusFor(body, id) {
    const make = env.createMenu || createMenu;
    for (const chip of body.querySelectorAll('[data-cact="chip"]')) {
      const field = chip.dataset.field;
      menus.push(make(chip, { items: () => { const { s, c } = deps.parts(); return s && c ? chipItems(c, s, id, field) : []; },
        onSelect: (value) => deps.choose(field, value), escLayer: env.ui.escLayer, label: chip.getAttribute('aria-label') }));
    }
    const more = body.querySelector('.cg-more');
    if (more) {
      menus.push(make(more, { items: () => { const { s, c } = deps.parts(); return s && c ? speechMenuItems(c, s, id) : []; },
        onSelect: (value, it) => deps.menu(it), escLayer: env.ui.escLayer, align: 'end', label: 'More for this speech' }));
    }
  }

  function render(body, id) {
    drop();
    const { s, c } = deps.parts();
    if (adjusting && !(s && s.live && s.live.speechId === id)) adjusting = false;
    if (adjusting) {
      body.innerHTML = adjustStepHtml(s, deps.now(), c.profile.questionBlockMs);
      const slot = typeof body.querySelector === 'function' ? body.querySelector('.cg-adjust-mount') : null;
      if (slot) adj = (env.mountAdjustBody || mountAdjustBody)(slot, deps.adjustOpts());
      return;
    }
    body.innerHTML = s && c ? speechSheetHtml(c, s, id, deps.now()) : '';
    if (typeof body.querySelectorAll === 'function') menusFor(body, id);
    fit();
  }

  const focusIn = (key) => {
    const n = key && sheet ? sheet.el.querySelector(`[data-key="${CSS.escape(key)}"]`) : null;
    if (n && !n.disabled) n.focus();
  };

  function show(id, focusKey) {
    const { s, c } = deps.parts();
    if (!s || !c) return;
    const list = s.speeches.map((x) => x.id);
    const at = list.indexOf(id);
    if (at < 0) return;
    if (sheet) { if (sheet.item() !== id) adjusting = false; sheet.setItems(list, at); focusIn(focusKey); return; }
    const open = env.openSheet || openSheet;
    sheet = open({
      items: list, index: at,
      title: (sid) => { const p = deps.parts(); return p.s && p.c ? speechTitle(p.c, p.s, sid) : ''; },
      render,
      opener: () => deps.opener(),
      escLayer: env.ui.escLayer, behind: 'header, main', className: 'cg-sheet',
      onChange: (i, sid) => { adjusting = false; deps.moved(sid); },
      onClose: () => { const el = sheet && sheet.el; adjusting = false; drop(); sheet = null; if (el) unbind(el); unfit(); deps.closed(); },
    });
    bind(sheet.el);
    // A turn of the phone or a resize changes the body width: measure the cells again.
    if (typeof addEventListener === 'function') addEventListener('resize', fit);
    fit();
    focusIn(focusKey);
  }

  const unfit = () => { if (typeof removeEventListener === 'function') removeEventListener('resize', fit); };
  const kinds = ['pointerdown', 'click', 'input', 'change', 'focusout'];
  const bind = (el) => { for (const k of kinds) el.addEventListener(k, deps.on[k]); };
  const unbind = (el) => { for (const k of kinds) el.removeEventListener(k, deps.on[k]); };

  // After a save: the same speech again, with the speech list as it is now, and the focus back on the same control.
  function refresh(focusKey) {
    if (!sheet) return;
    const { s } = deps.parts();
    const list = s ? s.speeches.map((x) => x.id) : [];
    const id = sheet.item();
    if (list.includes(id)) sheet.setItems(list, list.indexOf(id)); else sheet.refresh();
    focusIn(focusKey);
  }

  // Swap the body to the Adjust step (on) or back (off), and put the focus on its first control.
  function adjust(on) {
    if (!sheet) return;
    adjusting = Boolean(on);
    sheet.refresh();
    if (adjusting) { const first = sheet.el.querySelector('[data-adjust="minus"]'); if (first) first.focus(); } else focusIn('adjust');
  }

  return {
    show, refresh, adjust,
    adjusting: () => Boolean(sheet && adjusting),
    paint: (now) => { if (adj) adj.paint(now); },
    close: () => { if (sheet) sheet.close(); },
    isOpen: () => Boolean(sheet),
    item: () => (sheet ? sheet.item() : null),
    contains: (n) => Boolean(sheet && n && sheet.el.contains(n)),
    find: (sel) => (sheet ? sheet.el.querySelector(sel) : null),
    destroy: () => { if (sheet) { const el = sheet.el; sheet.close(false); unbind(el); } drop(); unfit(); },
  };
}
