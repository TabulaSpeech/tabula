// Run with: node --test
// Layout rules for the Slice 4 ballot that a unit test cannot see (spec 4.1, 4.2). The browser checks measure them;
// these lines keep a later CSS edit from bringing the bugs back.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const html = fs.readFileSync(new URL('./index.html', import.meta.url), 'utf8');
const rule = (sel) => {
  const i = html.indexOf('  ' + sel + ' {');
  assert.ok(i > 0, sel + ' rule exists');
  return html.slice(i, html.indexOf('}', i));
};

// Why: the global "td input { min-width: 80px }" made each rank radio cell 96 px, so the table ran past the card and under the draft panel.
test('rank radios opt out of the 80 px number-input minimum', () => {
  assert.match(html, /td input \{ min-width: 80px;/, 'the global rule this guards against');
  assert.match(rule('.rank-cell input'), /min-width: 0;/);
});

// Why: a long speaker name that cannot wrap pushes the rank and Yours columns under the docked panel, where they cannot be clicked.
test('speaker names wrap; only the speaker code stays on one line', () => {
  assert.doesNotMatch(rule('.pts-table .sp-cell'), /nowrap/);
  assert.match(rule('.pts-table .sp-cell'), /overflow-wrap: anywhere;/);
  assert.match(rule('.pts-table .sp-cell strong'), /white-space: nowrap;/);
});

// Why: speech control says the words it sees; a button whose visible words are not in its name cannot be clicked by voice (WCAG 2.5.3).
test('the copy button takes its name from the visible words', () => {
  const btn = html.match(/<button[^>]*id="copy-btn"[^>]*>.*?<\/button>/)[0];
  assert.doesNotMatch(btn, /aria-label=|aria-hidden=/);
});

// Why: on a phone the copy button shows "Copy for tournament"; without the hidden word a screen reader hears a vague name (SPEC.md 5.6c asks for the full name).
test('the narrow copy button keeps its full name for screen readers, and the visible words stay inside it', () => {
  const btn = html.match(/<button[^>]*id="copy-btn"[^>]*>.*?<\/button>/)[0];
  assert.match(btn, /<span class="narrow-only">Copy for tournament<span class="sr-only"> ballot<\/span><\/span>/);
});

const decideJs = fs.readFileSync(new URL('./js/decide.js', import.meta.url), 'utf8');
const narrow = html.slice(html.indexOf('@media (max-width: 819.98px) {'));
const narrowRule = (sel) => { const i = narrow.indexOf('    ' + sel + ' {'); assert.ok(i > 0, sel + ' narrow rule exists'); return narrow.slice(i, narrow.indexOf('}', i)); };

// Why: one AI switch per field put 8 buttons on a phone ballot; each section header now holds one switch.
test('the ballot has one AI switch per section, not one per field', () => {
  const tab = html.slice(html.indexOf('<section class="tab" id="tab-ballot">'), html.indexOf('</section>', html.indexOf('id="tab-ballot"')));
  assert.deepEqual([...tab.matchAll(/data-tag="([^"]+)"/g)].map((m) => m[1]), ['winner', 'speakers', 'rfd', 'comments']);
  assert.doesNotMatch(decideJs, /data-tag="row\./);
  assert.doesNotMatch(decideJs + tab, /tag-cell/);
});

// Why: a bordered, rounded card for each speaker inside the ballot card was the "card in a card" on a phone.
test('on a phone, speaker rows are plain rows with dividers, not cards', () => {
  const tr = narrowRule('.pts-table tr');
  assert.doesNotMatch(tr, /border-radius: var\(--r-lg\)/);
  // CHANGED: the row is a wrapping line, so that large text does not make the page scroll sideways. That it is one line at
  // normal size is measured in ballot-phone.browser-test.mjs (320, 360 and 375 px). Old line:
  // assert.match(tr, /grid-template-columns: minmax\(0, 1fr\) auto auto;/);
  assert.match(tr, /display: flex; flex-wrap: wrap;/);
  assert.match(tr, /border-top: 1px solid var\(--border\);/);
  assert.match(narrowRule('.ballot-card'), /border: 0;/);
});
