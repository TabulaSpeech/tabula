// Speech Events: how the Rank screen and the rating sheet follow a score box the judge just left, with no redraw. The
// box is left while the judge presses the next control (or Tabs to it). A redraw then takes that control away: the
// press does nothing, and the focus falls back to the page. So the boxes and buttons stay the same elements, and what
// is around them (error lines, pills, notes) waits until the press is over, so nothing moves under the finger.

const same = (a, b) => a.nodeType === b.nodeType && a.nodeName === b.nodeName;
// Make el's children read like those of next, and keep each element that is still there. A typed value and an open
// fold belong to the judge: they are not touched.
const MENU = ['aria-haspopup', 'aria-expanded', 'aria-controls']; // set on a menu button after the draw (core/menu.js)
function patch(el, next) {
  const had = [...el.childNodes];
  [...next.childNodes].forEach((n, i) => {
    const o = had[i];
    if (!o) return el.append(n);
    if (!same(o, n)) return o.replaceWith(n);
    if (n.nodeType !== 1) { if (o.nodeValue !== n.nodeValue) o.nodeValue = n.nodeValue; return; }
    for (const a of [...o.attributes]) if (a.name !== 'open' && !MENU.includes(a.name) && !n.hasAttribute(a.name)) o.removeAttribute(a.name);
    const at = el.ownerDocument.activeElement; // a button that has the focus never turns off under it
    for (const a of [...n.attributes]) if (a.name !== 'open' && !(a.name === 'disabled' && o === at) && o.getAttribute(a.name) !== a.value) o.setAttribute(a.name, a.value);
    patch(o, n);
  });
  for (const o of had.slice(next.childNodes.length)) o.remove();
}
export function patchHtml(el, html) {
  const t = el.ownerDocument.createElement('template');
  t.innerHTML = html;
  patch(el, t.content);
}

// Runs a job at once after this event (a Tab has then moved the focus), or, while a finger or a mouse button is down,
// right after that press (its click comes first).
// flush() runs a waiting job at once: a click handler calls it first, so it reads the newest state. stop() drops it.
export function createPressGate(doc) {
  let down = false, job = null, timer = 0;
  const flush = () => { const f = job; job = null; if (f) f(); };
  const start = () => { clearTimeout(timer); down = true; };
  const later = () => { clearTimeout(timer); timer = setTimeout(() => { down = false; flush(); }, 0); };
  const on = [['pointerdown', start], ['mousedown', start], ['pointerup', later], ['mouseup', later], ['pointercancel', later], ['dragend', later], ['contextmenu', later]];
  for (const [t, f] of on) doc.addEventListener(t, f, true);
  const win = doc.defaultView;
  win.addEventListener('blur', later); // a release outside the page may never be seen
  return {
    run(fn) { job = fn; if (!down) later(); },
    flush,
    stop() { clearTimeout(timer); job = null; win.removeEventListener('blur', later); for (const [t, f] of on) doc.removeEventListener(t, f, true); },
  };
}

(globalThis.TabulaEvents = globalThis.TabulaEvents || {}).scorePatch = Object.freeze({ patchHtml, createPressGate });
