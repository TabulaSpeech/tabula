// The demo page for the shared detail sheet (core/sheet.js). Only sheet.browser-test.mjs and scripts/sheet-shots.mjs
// use it; no app loads it. Serve the repo root and fulfil a request with this HTML: its links are root paths (/core/...).
// The demo: a list of six rows that each open the sheet on their item, a long page (for the scroll lock), a row near the
// right edge, a text field, a menu, an ask() and a modal dialog opened from inside the sheet, a sheet opened from a
// modal dialog (core/ui.js modalDialog), header and footer slots, and a live region inside the page (the inert rule).
export const SHEET_DEMO = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sheet demo</title>
<link rel="stylesheet" href="/core/tokens.css"><link rel="stylesheet" href="/core/ui.css"><link rel="stylesheet" href="/core/menu.css"><link rel="stylesheet" href="/core/sheet.css">
<style>body { margin: 0; background: var(--canvas); color: var(--text); font-family: var(--font-sans); }
main { padding: var(--s4); max-width: 640px; }
.rows { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--s1); }
.rows button { width: 100%; text-align: start; min-height: 44px; padding: var(--s2) var(--s3); background: var(--panel); color: var(--text); border: 1px solid var(--border); border-radius: var(--r-md); font: inherit; cursor: pointer; }
#far { position: absolute; right: var(--s2); top: var(--s4); }
.tall { height: 2000px; }
.demo-field { display: grid; gap: var(--s1); margin-top: var(--s3); }
.demo-field input { font: inherit; padding: var(--s1) var(--s2); }
.demo-meta { color: var(--text-2); margin: 0 0 var(--s2); }</style></head><body>
<main id="page">
  <h1>Sheet demo</h1>
  <button type="button" class="b" id="far">Far right</button>
  <ul class="rows" id="rows"></ul>
  <p><button type="button" class="b" id="single">One item</button> <button type="button" class="b" id="open-dialog">Open dialog</button></p>
  <p id="page-live" aria-live="polite"></p>
  <div class="tall"></div>
</main>
<div id="ask" class="overlay ask" hidden>
  <div class="overlay-card ask-card" id="ask-card" role="dialog" aria-modal="true" aria-labelledby="ask-title" aria-describedby="ask-body">
    <h2 id="ask-title"></h2>
    <button class="iconbtn ask-x" id="ask-x" type="button" aria-label="Close">×</button>
    <div class="ask-body" id="ask-body"></div>
    <div class="ask-field" id="ask-field" hidden><label for="ask-input" id="ask-label"></label><input id="ask-input" type="text"><p class="ask-err" id="ask-err" aria-live="polite"></p></div>
    <p class="muted ask-foot" id="ask-foot"></p>
    <div class="ask-btns" id="ask-btns"></div>
  </div>
</div>
<div class="overlay" id="dlg2" hidden><div class="overlay-card" id="dlg2-card" role="dialog" aria-modal="true" aria-label="Second dialog">
  <button type="button" class="b" id="dlg2-close">Done</button>
</div></div>
<div class="overlay" id="dlg" hidden><div class="overlay-card" id="dlg-card" role="dialog" aria-modal="true" aria-label="Demo dialog">
  <button type="button" class="b" id="dlg-sheet">Show detail</button> <button type="button" class="b" id="dlg-close">Close</button>
</div></div>
<div id="sr-status" aria-live="polite"></div>
<script type="module">
import { createUI } from '/core/ui.js';
import { createMenu } from '/core/menu.js';
import { openSheet } from '/core/sheet.js';
const ui = createUI({ behind: '#page' });
window.log = [];
const ITEMS = ['Opening speech', 'Second speech', 'Cross-examination', 'Rebuttal', 'Closing speech', 'Final focus'].map((name, i) => ({
  name, time: (i + 3) + ' min', note: 'Short note for ' + name.toLowerCase() + '. More detail sits here, one tap down from the list.' }));
const render = (el, item, i) => {
  const meta = document.createElement('p'); meta.className = 'demo-meta'; meta.textContent = item.time; el.append(meta);
  const p = document.createElement('p'); p.textContent = item.note; el.append(p);
  const label = document.createElement('label'); label.className = 'demo-field';
  const span = document.createElement('span'); span.textContent = 'Note';
  const input = document.createElement('input'); input.id = 'note-' + i; input.value = '';
  label.append(span, input); el.append(label);
  const more = document.createElement('button'); more.type = 'button'; more.className = 'b'; more.id = 'more'; more.textContent = 'More';
  el.append(more);
  createMenu(more, { items: [{ label: 'Copy', value: 'copy' }, { label: 'Rename', value: 'rename' }], onSelect: (v) => window.log.push(v), escLayer: ui.escLayer });
  const del = document.createElement('button'); del.type = 'button'; del.className = 'b'; del.id = 'ask-from-sheet'; del.textContent = 'Clear';
  del.addEventListener('click', async () => window.log.push('ask:' + await ui.ask({ title: 'Clear the note?', buttons: [{ label: 'Cancel', value: false }, { label: 'Clear', value: true, kind: 'danger' }], cancelValue: false })));
  const dl = document.createElement('button'); dl.type = 'button'; dl.className = 'b'; dl.id = 'modal-from-sheet'; dl.textContent = 'Dialog';
  dl.addEventListener('click', () => dlg2.open());
  el.append(' ', del, ' ', dl);
};
const renderHead = (el, item) => { const s = document.createElement('span'); s.className = 'demo-meta'; s.id = 'head-slot'; s.textContent = item.time; el.append(s); };
const renderFoot = (el, item, i) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'b'; b.id = 'foot-edit'; b.textContent = 'Edit'; b.addEventListener('click', () => window.log.push('edit:' + i)); el.append(b); };
const show = (index, extra) => {
  window.current = openSheet({ title: (item) => item.name, items: ITEMS, index, render, escLayer: ui.escLayer, behind: '#page',
    renderHead, renderFoot, onClose: (r) => window.log.push('closed:' + r.reason + ':' + r.index), onChange: (i) => window.log.push('at:' + i), ...extra });
  return window.current;
};
const rows = document.getElementById('rows');
ITEMS.forEach((item, i) => {
  const li = document.createElement('li'); const b = document.createElement('button');
  b.type = 'button'; b.id = 'row-' + i; b.textContent = item.name + ' · ' + item.time;
  b.addEventListener('click', () => show(i));
  li.append(b); rows.append(li);
});
document.getElementById('far').addEventListener('click', () => show(0, { behind: undefined })); // the default inert rule
document.getElementById('single').addEventListener('click', () => {
  window.current = openSheet({ title: 'One item', render: (el) => { el.textContent = 'Only one thing to see.'; }, escLayer: ui.escLayer, behind: '#page' });
});
const dlg2 = ui.modalDialog(document.getElementById('dlg2'), document.getElementById('dlg2-card'), { name: 'second' });
document.getElementById('dlg2-close').addEventListener('click', () => dlg2.close());
window.dlg2 = dlg2;
window.ITEMS = ITEMS;
const dlg = ui.modalDialog(document.getElementById('dlg'), document.getElementById('dlg-card'), {});
window.dlg = dlg;
document.getElementById('open-dialog').addEventListener('click', () => dlg.open());
document.getElementById('dlg-close').addEventListener('click', () => dlg.close());
document.getElementById('dlg-sheet').addEventListener('click', () => show(1, { behind: '#page, #dlg' }));
window.ready = true;
</script></body></html>`;
