// The demo page for the shared options menu (core/menu.js). Only menu.browser-test.mjs and scripts/menu-shots.mjs
// use it; no app loads it. Serve the repo root and fulfil a request with this HTML: its links are root paths (/core/...).
// The demo: one trigger with groups, a disabled item, a hint and a danger item; a second trigger; a trigger in the
// bottom-right corner; and a modal dialog (core/ui.js modalDialog) with a menu inside it, for the Esc order.
export const MENU_DEMO = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Menu demo</title>
<link rel="stylesheet" href="/core/tokens.css"><link rel="stylesheet" href="/core/ui.css"><link rel="stylesheet" href="/core/menu.css">
<style>body { margin: 0; background: var(--canvas); color: var(--text); font-family: var(--font-sans); }
main { padding: var(--s4); display: flex; gap: var(--s2); align-items: center; flex-wrap: wrap; }
#corner { position: fixed; right: var(--s2); bottom: var(--s2); }</style></head><body>
<main id="page">
  <button type="button" class="b" id="before">Before</button>
  <button type="button" class="b" id="one" aria-label="Sheet options">⋯</button>
  <button type="button" class="b" id="after">After</button>
  <button type="button" class="b" id="two">More</button>
  <button type="button" class="b" id="open-dialog">Open dialog</button>
  <p id="plain">Plain text</p>
  <button type="button" class="b" id="plain-trigger">Hooks</button>
  <button type="button" class="b" id="empty">Empty</button>
  <button type="button" class="b" id="corner" aria-label="Corner options">⋯</button>
</main>
<div class="overlay" id="dlg" hidden><div class="overlay-card" id="dlg-card" role="dialog" aria-modal="true" aria-label="Demo dialog">
  <button type="button" class="b" id="in-dialog">Options</button> <button type="button" class="b" id="dlg-close">Close</button>
</div></div>
<script type="module">
import { createUI } from '/core/ui.js';
import { createMenu } from '/core/menu.js';
const ui = createUI({ behind: '#page' });
window.log = [];
const items = () => [
  { label: 'Delete sheet', value: 'delete', danger: true },
  { label: 'Rename', value: 'rename', group: 'edit' },
  { label: 'Copy', value: 'copy', group: 'edit' },
  { label: 'Move up', value: 'up', group: 'move', disabled: true, hint: 'Already first' },
  { label: 'Move down', value: 'down', group: 'move' },
];
const onSelect = (v) => window.log.push(v);
window.menus = {
  one: createMenu(document.getElementById('one'), { items, onSelect, escLayer: ui.escLayer }),
  two: createMenu(document.getElementById('two'), { items: [{ label: 'Print', value: 'print' }, { label: 'Share', run: () => window.log.push('share-run') }], escLayer: ui.escLayer }),
  corner: createMenu(document.getElementById('corner'), { items, onSelect, escLayer: ui.escLayer }),
  dialog: createMenu(document.getElementById('in-dialog'), { items, onSelect, escLayer: ui.escLayer }),
  plain: createMenu(document.getElementById('plain-trigger'), { items, onSelect, escLayer: ui.escLayer,
    onDisabled: (it) => window.log.push('disabled:' + it.value), onClose: () => window.log.push('closed') }),
  empty: createMenu(document.getElementById('empty'), { items: () => [], escLayer: ui.escLayer }),
};
const dlg = ui.modalDialog(document.getElementById('dlg'), document.getElementById('dlg-card'), {});
window.dlg = dlg;
document.getElementById('open-dialog').addEventListener('click', () => dlg.open());
document.getElementById('dlg-close').addEventListener('click', () => dlg.close());
window.ready = true;
</script></body></html>`;
