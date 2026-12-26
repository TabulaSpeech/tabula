// Speech Events judge help: the DOM side of help.js. Each screen hooks in with one call:
//   room-screen.js  mountRoomHelp(env, room, el)  the first-room walk (once per device)
//   room-screen.js  openListenSheet(env, room)    "What to listen for" in the shared sheet ("Room options" menu)
//   settings-screen.js  mountTipsPart(env, el)    the "Show the first-room tips again" line
// (The Rank screen's "How to rank" fold is plain HTML text: rank-screen.js puts rankHelpHtml(room) in its page.)
// Nothing here blocks the room: the walk is a card in the page, not a dialog, and the timer keys keep working.
// It reads and writes only tabulaEvents.help.v1 through the page's store (env.store); it sends nothing anywhere.
import { roomEvent } from '../room.js';
import { openSheet } from '../../../core/sheet.js';
import { syncWalkStarters } from '../../comment-kit/kit-view.js';
import { walkDue, markWalkSeen, resetWalk, walkHtml, walkCount, listenModel, listenBodyHtml, tipsPartHtml } from './help.js';

// The room's help, put under the clock and its Start button, so the first thing to press stays in view on a phone.
// env: the room screen's env ({ el, ui, data, store, rooms() }); room: the room being shown; el: the screen element.
// The room screen draws the stage again at each step of the work: keepRoomHelp() carries the card over.
// Shown on this page already: if the browser cannot save the flag (a private window, full storage), the walk still
// shows only once until the page reloads.
let walkShownHere = false;

// "What to listen for" for the room, in the shared sheet (core/sheet.js: a bottom sheet on a phone, a dialog beside
// the opener on a wide screen). The focus goes back to the element that had it (the menu button) when it closes.
export function openListenSheet(env, room) {
  if (!room) return null;
  return openSheet({
    title: 'What to listen for',
    className: 'help-sheet',
    escLayer: env.ui && env.ui.escLayer,
    render(body) { body.innerHTML = listenBodyHtml(listenModel(roomEvent(env.data.events, room), room)); },
  });
}

// Put the help in its place in the stage: right under the Start row (or Save time), above Adjust, so its first line is
// in view on a phone; in a room with no clock, at the end.
function placeHelp(stage, box) {
  const row = stage.querySelector(':is(#timer-box, #typed-box) > .timer-btns');
  if (row) row.after(box); else stage.append(box);
}
// Take the card out of the stage before a redraw. Returns the call that puts the same card back, with its focus.
export function keepRoomHelp(stage) {
  const box = stage.querySelector('.help-room');
  if (!box) return () => {};
  const had = box.contains(document.activeElement) ? document.activeElement : null;
  box.remove();
  return () => { placeHelp(stage, box); if (had) had.focus({ preventScroll: true }); };
}

export function mountRoomHelp(env, room, el) {
  const stage = el && el.querySelector('#stage');
  if (!stage || !room) return null;
  const box = document.createElement('div');
  box.className = 'help-room';
  const showWalk = Boolean(env.store) && walkDue(env.store) && !walkShownHere;
  if (!showWalk) return null; // "What to listen for" lives in the "Room options" menu now (openListenSheet)
  box.innerHTML = walkHtml(0, room.profile, Boolean(room.assigned));
  placeHelp(stage, box);
  // Shown once per device: marked as soon as it shows, so a judge who walks away mid-round never sees it twice.
  if (showWalk) { walkShownHere = true; markWalkSeen(env.store); }
  box.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-hact]');
    if (!b || !box.contains(b)) return;
    const walk = box.querySelector('#help-walk');
    if (!walk) return;
    const at = Number(walk.dataset.step) || 0;
    const act = b.dataset.hact;
    const step = act === 'next' || act === 'back';
    if (step) {
      const to = Math.min(Math.max(at + (act === 'next' ? 1 : -1), 0), walkCount(Boolean(room.assigned)) - 1);
      walk.outerHTML = walkHtml(to, room.profile, Boolean(room.assigned));
    } else box.remove();
    // Step 2 opens the sentence starters once to show them. It is an assigned round's last step: they close with the card.
    if (step || room.assigned) syncWalkStarters(el);
    if (step) {
      const h = box.querySelector('#help-walk-h');
      if (h) h.focus({ preventScroll: true }); // the page does not move under the judge's finger
      return;
    }
    // Skip tips or Got it: the card went; the focus lands on the next real step, the room's title.
    if (env.ui && env.ui.announce) env.ui.announce('Tips closed. Settings can show them again.');
    const t = el.querySelector('#screen-title');
    if (t) t.focus({ preventScroll: true });
  });
  return box;
}

// The Settings line, put just before About. env: the settings screen's env ({ ui, store }); el: the screen element.
// settings-screen.js redraws the whole screen at times, so it calls this after each draw.
export function mountTipsPart(env, el) {
  if (!el || el.querySelector('#help-set')) return;
  const about = el.querySelector('[aria-labelledby="set-about-h"]');
  const holder = document.createElement('div');
  holder.innerHTML = tipsPartHtml();
  const part = holder.firstElementChild;
  if (about) about.parentNode.insertBefore(part, about); else el.appendChild(part);
  part.querySelector('#help-tips-again').addEventListener('click', () => tipsAgain(env));
}

// "Show tips again" (the Settings line and the header's Help menu, help-menu.js): the next room this device opens
// shows the first-room walk. env: { ui, store }.
export function tipsAgain(env) {
  resetWalk(env.store);
  walkShownHere = false;
  env.ui.toast('The tips show in the next room you open.', { key: 'help-tips' });
}
