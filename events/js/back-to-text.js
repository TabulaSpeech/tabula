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
      held = ev.pointerType === 'mouse' && ev.button === 0 && button && writes(a)
        ? { button, node: a, id: a.id, from: a.selectionStart, to: a.selectionEnd, way: a.selectionDirection, top: a.scrollTop } : null;
    },
    // Call it at the end of the click, after the redraw (which may have made the text box new: then by its id).
    // detail is 0 for a click that a key made.
    back(ev) {
      const h = held; held = null;
      if (!h || !ev || !ev.detail || buttonOf(ev) !== h.button) return false;
      const n = h.node.isConnected ? h.node : h.id ? document.getElementById(h.id) : null;
      if (!writes(n) || n.closest('[inert]')) return false;
      n.focus({ preventScroll: true });
      n.setSelectionRange(h.from, h.to, h.way || 'none');
      n.scrollTop = h.top;
      return true;
    },
  };
}
