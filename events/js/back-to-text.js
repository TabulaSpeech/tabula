// Speech Events: after a MOUSE click on a clock button, the cursor goes back into the text where the judge was writing.
// Without this the focus stays on the button: the next words are lost, and the next space presses the button.
// Not after a touch or a pen (the keyboard of a phone or tablet would open over the clock), and not after a key press
// (a judge who moves with Tab stays on the button). Used by the room clock, the runs, cross-ex and the Congress sheet.
const writes = (n) => Boolean(n && (n.tagName === 'TEXTAREA' || (n.tagName === 'INPUT' && ['text', 'search'].includes(n.type))) && !n.readOnly && !n.disabled);
const buttonOf = (ev) => (ev.target && ev.target.closest ? ev.target.closest('button') : null);

export function createBackToText() {
  let held = null; // the text that had the cursor when the mouse went down on a button
  return {
    // pointerdown comes before the browser moves the focus to the button.
    down(ev) {
      const a = document.activeElement, button = buttonOf(ev);
      held = ev.button === 0 && button && writes(a)
        ? { button, mouse: ev.pointerType === 'mouse', node: a, id: a.id, from: a.selectionStart, to: a.selectionEnd, way: a.selectionDirection, top: a.scrollTop } : null;
    },
    // Call it at the end of the click, after the redraw (which may have made the text box new: then by its id).
    // detail is 0 for a click that a key made. finger: also after a touch or a pen, for a button that is part of the
    // writing (the points beside the comment), not of the clock.
    back(ev, { finger = false } = {}) {
      const h = held; held = null;
      if (!h || !(h.mouse || finger) || !ev || !ev.detail || buttonOf(ev) !== h.button) return false;
      const n = h.node.isConnected ? h.node : h.id ? document.getElementById(h.id) : null;
      if (!writes(n) || n.closest('[inert]')) return false;
      n.focus({ preventScroll: true });
      n.setSelectionRange(h.from, h.to, h.way || 'none');
      n.scrollTop = h.top;
      return true;
    },
  };
}

// The same for a button that opens a menu (a tag, or the chips of the Congress sheet): the judge was writing, pressed the
// button with the mouse or a finger and chose from its menu. trigger: a selector for those buttons; box(): the text box.
export function createBackFromMenu({ trigger, box }) {
  let held = null; // the cursor when the press on the button began, or null: no cursor in the text then
  let press = false; // the last thing the judge did was a press, not a key
  const onPress = (ev) => {
    press = true;
    if (!ev.target.closest || !ev.target.closest(trigger)) return;
    const n = box();
    held = ev.button === 0 && n && document.activeElement === n ? { from: n.selectionStart, to: n.selectionEnd, way: n.selectionDirection, top: n.scrollTop } : null;
  };
  const onKey = (ev) => { if (ev.isTrusted) press = false; };
  return {
    start() { held = null; window.addEventListener('pointerdown', onPress, true); window.addEventListener('keydown', onKey, true); },
    stop() { window.removeEventListener('pointerdown', onPress, true); window.removeEventListener('keydown', onKey, true); },
    // Call it after the choice and its redraw. at: the new cursor, when the choice wrote into the text.
    back(at) {
      const n = box(), h = held;
      if (!h || !press || !writes(n) || n.closest('[inert]')) return; // inert: a sheet is open over the text
      held = null;
      n.focus({ preventScroll: true });
      if (at === undefined) n.setSelectionRange(h.from, h.to, h.way || 'none'); else n.setSelectionRange(at, at);
      n.scrollTop = h.top;
    },
  };
}
