// Touch targets on phones (docs/events/A11Y.md "Touch targets"). Node has no layout engine, so this test runs a small
// cascade over the CSS text: every stylesheet events/index.html loads, in load order, with each @media block matched
// against a phone. For each key control it takes the last rule that sets a size and checks it is at least 44 px.
// Limits: it matches selectors by exact text (it does not weigh specificity), and it reads sizes in px or from the
// core tokens. The browser proof is the measuring pass described in A11Y.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const HTML = read('./index.html');
const SHEETS = [...HTML.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map((m) => m[1]);
const strip = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const TOKENS = Object.fromEntries([...strip(read('../core/tokens.css')).matchAll(/(--[a-z0-9-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));

// Every rule as { media: [conditions], sel: [selectors], decl: 'text' }, in source order across all sheets.
function rules(css, media = [], out = []) {
  let i = 0;
  while (i < css.length) {
    const open = css.indexOf('{', i);
    if (open < 0) break;
    const head = css.slice(i, open).trim();
    let depth = 1, j = open + 1;
    for (; j < css.length && depth; j++) { if (css[j] === '{') depth++; else if (css[j] === '}') depth--; }
    const body = css.slice(open + 1, j - 1);
    if (head.startsWith('@media')) rules(body, [...media, head.slice(6).trim()], out);
    else if (!head.startsWith('@')) out.push({ media, sel: head.split(/\s*,\s*/).map((s) => s.trim()), decl: body });
    i = j;
  }
  return out;
}
const ALL = SHEETS.flatMap((href) => rules(strip(read('./' + href))));

// Does one media condition list (commas = or) match this device? Unknown features never match.
function feature(f, dev) {
  let m;
  if ((m = /^\(max-width:\s*(\d+)px\)$/.exec(f))) return dev.width <= +m[1];
  if ((m = /^\(min-width:\s*(\d+)px\)$/.exec(f))) return dev.width >= +m[1];
  if ((m = /^\(max-height:\s*(\d+)px\)$/.exec(f))) return dev.height <= +m[1];
  if ((m = /^\((any-)?pointer:\s*(coarse|fine)\)$/.exec(f))) return dev.pointer === m[2];
  if ((m = /^\((any-)?hover:\s*(none|hover)\)$/.exec(f))) return (dev.pointer === 'coarse') === (m[2] === 'none');
  if ((m = /^\(orientation:\s*(portrait|landscape)\)$/.exec(f))) return (dev.height >= dev.width) === (m[1] === 'portrait');
  if (f === 'screen' || f === 'all') return true;
  return false; // print, forced-colors, prefers-*: not the phone this test models
}
const matches = (cond, dev) => cond.split(/\s*,\s*/).some((alt) => alt.split(/\s+and\s+/).every((f) => feature(f.trim(), dev)));
const applies = (rule, dev) => rule.media.every((c) => matches(c, dev));

// The last value of one property for one exact selector on this device, in px (null when no rule sets it).
function px(sel, prop, dev) {
  let val = null;
  for (const r of ALL) {
    if (!r.sel.includes(sel) || !applies(r, dev)) continue;
    const m = new RegExp('(?:^|;)\\s*' + prop + ':\\s*([^;]+)').exec(r.decl);
    if (m) val = m[1].trim();
  }
  if (val == null) return null;
  const t = /^var\((--[a-z0-9-]+)\)$/.exec(val);
  if (t) val = TOKENS[t[1]];
  const n = /^(\d+(?:\.\d+)?)px$/.exec(val || '');
  return n ? +n[1] : NaN;
}

// The phone the earlier device pass used (an emulator reports a fine pointer) and a real phone (coarse pointer).
const PHONES = [
  { id: '360 emulator', width: 360, height: 780, pointer: 'fine' },
  { id: '390 emulator', width: 390, height: 844, pointer: 'fine' },
  { id: '390 real phone', width: 390, height: 844, pointer: 'coarse' },
];
const MIN = 44;

// The controls that were under 44 px on a phone, by the selector that sizes them, and which sides must reach 44.
const GROWN = [
  ['.pick-row .pick', ['min-width']], ['.pick', ['min-height']], // Rate: 1–10 buttons
  ['.board-moves .b.move', ['min-width', 'min-height']], // Rank: Move up / Move down
  ['.board-comment', ['min-height']], // Rank: read the comment
  ['.prob-jump', ['min-height']], // Rank and Rate: jump to a row that still needs a rating
  ['.md-more', ['min-width', 'min-height']], // My day: More for a round
  ['.row-more', ['min-width', 'min-height']], // Room: Change a speaker
  // CHANGED 2026-11-30: History rows have one control (the round link); Delete moved to the round's Room options menu.
  ['.hist-filter', ['min-height']], ['.hist-export-btn', ['min-height']], ['.hist-chip-x', ['min-width', 'min-height']], // History: Filter, Export, Clear filter
  ['.ask-x', ['min-width', 'min-height']], // Dialogs: Close
  ['.field select', ['min-height']], ['.field input', ['min-height']], ['#pal-input', ['min-height']], // fields
  ['.chk-code', ['min-height']], // Setup: the code box on a line to check
  ['.cf-radios .radio', ['min-width', 'min-height']], // Picker: Flight and Level
  ['.hist-switch', ['min-height']], ['.hist-kind .seg-opt', ['min-height']], // History export sheet: the names switch, TSV / CSV
  ['.hist-season a', ['min-height']], // History: My season
  ['.hist-table td a', ['min-height']], // History table: the round link (the table shows from exactly 820 px)
  ['.ty-rounds a', ['min-height']], // Type page: your rounds
  ['.pal-row', ['min-height']], // Command palette rows
  ['.toast-act', ['min-width', 'min-height']], ['.toast button.b.quiet', ['min-height']], // Toast: Undo, Dismiss
  ['a.brand', ['min-width', 'min-height']], // Header: the brand mark
];

// Why: a judge taps these between speeches on a phone, often standing or with a pen in hand. Under 44 px they hit the
// wrong rating, move the wrong speaker or miss the button, and a wrong rank or rating can go onto the ballot.
test('touch targets: each key control is at least 44 px on a phone', () => {
  for (const dev of PHONES) {
    for (const [sel, props] of GROWN) {
      for (const prop of props) {
        const v = px(sel, prop, dev);
        assert.ok(v != null && v >= MIN, `${sel} ${prop} is ${v} px on the ${dev.id}; it must be at least ${MIN} px`);
      }
    }
  }
});

// Why: the sizes above must come from rules that reach a phone. If the number grid stays one row of ten at 360 px each
// button is about 28 px wide, and a judge giving a 7 can tap the 6 or the 8.
test('touch targets: ten number buttons wrap into rows of 5 on a narrow phone', () => {
  const r = ALL.filter((x) => x.sel.includes('.pick-row:has(> .pick:nth-child(7))') && applies(x, PHONES[0]));
  assert.ok(r.length, 'a phone rule wraps a long number row');
  const decl = r[r.length - 1].decl;
  assert.match(decl, /grid-template-columns:\s*repeat\(5,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(decl, /grid-auto-flow:\s*row/);
  // 5 buttons at 44 px plus 4 gaps fit the narrowest row on a 360 px phone (about 300 px).
  const gap = px('.pick-row', 'gap', PHONES[0]) ?? parseFloat(TOKENS['--s1']);
  assert.ok(5 * MIN + 4 * gap <= 300, '5 columns of 44 px fit');
});

// Why: the event pill and the word-scale buttons keep their look and take a 44 px hit area from ::after. If the hit
// area goes, "About Original Oratory" and "Superior / Excellent / Good / Fair" are 24–32 px tall again.
test('touch targets: small marks keep a 44 x 44 hit area', () => {
  for (const dev of PHONES) {
    for (const sel of ['a.md-ev', '.rate-word']) {
      const host = ALL.filter((r) => r.sel.includes(sel) && applies(r, dev) && /position:/.test(r.decl)).pop();
      assert.match(host?.decl || '', /position:\s*relative/, `${sel} holds its hit area on the ${dev.id}`);
      const after = ALL.filter((r) => r.sel.includes(sel + '::after') && applies(r, dev)).pop();
      assert.ok(after, `${sel}::after exists on the ${dev.id}`);
      assert.match(after.decl, /content:\s*""/);
      assert.match(after.decl, /position:\s*absolute/);
      assert.match(after.decl, /width:\s*max\(100%,\s*44px\)/);
      assert.match(after.decl, /height:\s*max\(100%,\s*44px\)/);
    }
    assert.ok(px('.rate-word', 'min-width', dev) >= MIN, `.rate-word is at least 44 px wide on the ${dev.id}`);
  }
  // Wrapped word buttons sit at least 44 px apart (32 px tall plus a 12 px line gap), so their hit areas do not overlap.
  const gap = ALL.filter((r) => r.sel.includes('.rate:has(> .rate-word)') && applies(r, PHONES[0])).pop();
  assert.match(gap?.decl || '', /row-gap:\s*var\(--s3\)/);
  assert.ok(px('.rate-word', 'min-height', PHONES[0]) + parseFloat(TOKENS['--s3']) >= MIN);
});

// A tablet and a touch laptop: wider than the 820 px phone layout, but tapped with a finger.
const WIDE_TOUCH = [
  { id: '1024 touch tablet', width: 1024, height: 768, pointer: 'coarse' },
  { id: '1366 touch laptop', width: 1366, height: 768, pointer: 'coarse' },
];
// Settings controls a judge taps on a phone or tablet, by the selector that sizes them.
// Settings pages: the theme cells, the switch rows, the "Include my AI key" tick in the backup sheet and the fold rows.
const SETTINGS = ['.set-theme .seg-opt', '.set-list .switch-row', '.set-sheet .tick', '.set-list .fold-row', '.set-part .fold-row'];

// Why: a judge sets the theme, the AI key backup and the folded parts of Settings with a finger, on a phone or a
// tablet. Under 44 px they pick the wrong theme or tick "Include my AI key" by mistake and put their key in a backup.
test('touch targets: Settings theme cells, switches, tick box and fold rows are 44 x 44 on phones and wide touch screens', () => {
  for (const dev of [...PHONES, ...WIDE_TOUCH]) {
    for (const sel of SETTINGS) {
      for (const prop of ['min-width', 'min-height']) {
        const v = px(sel, prop, dev);
        assert.ok(v != null && v >= MIN, `${sel} ${prop} is ${v} px on the ${dev.id}; it must be at least ${MIN} px`);
      }
    }
  }
  // The rule must follow the pointer, not only the width: a wide touch screen gets it, a wide mouse screen does not.
  assert.equal(px('.set-list .switch-row', 'min-height', { width: 1366, height: 768, pointer: 'fine' }), null);
  // The selectors must match what Settings draws: the theme cells, a switch row, the AI key tick box in the backup
  // sheet and a fold row.
  const pages = read('./js/settings-pages.js'), screen = read('./js/settings-screen.js');
  assert.match(pages, /<fieldset class="set-theme"><legend class="set-label">Theme<\/legend>\$\{segHtml\('set-theme'/);
  assert.match(pages, /<label class="seg-opt"><input type="radio"/);
  assert.match(pages, /<label class="set-line switch-row"/);
  assert.match(screen, /className: 'set-sheet'/);
  assert.match(screen, /<label class="tick"><input type="checkbox" id="set-backup-keys"> Include my saved key<\/label>/); // CHANGED: was 'Include my AI key'
  assert.match(screen, /<div class="set-item"><details class="fold">\$\{foldSummaryHtml\(/);
  assert.match(read('./js/fold.js'), /class="fold-row"/);
});

// Why: the test must not pass on a cascade that sees nothing. It has to read the stylesheets and tell a phone from a
// laptop, or every check above could pass on empty rules.
test('touch targets: the cascade reads the real stylesheets and tells a phone from a laptop', () => {
  assert.ok(SHEETS.includes('app.css') && SHEETS.includes('../core/ui.css'));
  assert.ok(SHEETS.indexOf('../core/ui.css') < SHEETS.indexOf('app.css'), 'app.css loads after core/ui.css');
  assert.equal(TOKENS['--h-md'], '32px');
  const laptop = { width: 1366, height: 768, pointer: 'fine' };
  assert.equal(px('.board-moves .b.move', 'min-width', laptop), 32, 'at laptop size the move buttons stay compact');
  assert.equal(px('.board-moves .b.move', 'min-width', PHONES[0]), 44);
  assert.equal(px('.no-such-control', 'min-height', PHONES[0]), null);
});
