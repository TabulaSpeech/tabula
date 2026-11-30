// Tests for the deep keyboard workflow (docs/design/KEYBOARD.md): the ⌘ / Ctrl + Shift round layer, the flow
// cursor's keys and the shared rules they need in core/keys.js. Run with: node --test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import * as core from './core/keys.js';

const require = createRequire(import.meta.url);
const K = require('./keys.js');
const { readSource } = require('./test-sources.js');
const APP = readSource('app.js');
const FLOW_ITEMS = readSource('js/flow-items.js');
const DECIDE = readSource('js/decide.js');

const at = (over) => Object.assign({ place: 'flow', tab: 'flow', focus: 'none', modal: false, singleKeysOn: true, narrow: false }, over);
const chord = (key, over) => Object.assign({ key, code: key, ctrl: true, shift: true }, over);
const PLACES = [['flow', 'flow'], ['setup', 'setup'], ['decide', 'ballot'], ['log', 'log'], ['ai', 'ai']];

// ---------- core/keys.js ----------

// Why: if a Shift chord also fired without Shift (or ⌘↵ fired with Shift), one press would run two actions: the jump
// would also start the clock.
test('core: a combo that names Shift needs Shift, and a combo without Shift still refuses it', () => {
  const jump = { keys: { mac: 'Meta+Shift+Enter', other: 'Control+Shift+Enter' } };
  const clock = { keys: { mac: 'Meta+Enter', other: 'Control+Enter' } };
  assert.equal(core.keyMatches(jump, { key: 'Enter', meta: true, shift: true }), true);
  assert.equal(core.keyMatches(jump, { key: 'Enter', ctrl: true, shift: true }), true);
  assert.equal(core.keyMatches(jump, { key: 'Enter', ctrl: true }), false, 'no Shift: not the jump');
  assert.equal(core.keyMatches(clock, { key: 'Enter', ctrl: true, shift: true }), false, 'Shift held: not the clock');
  assert.equal(core.keyMatches(jump, { key: 'Enter', ctrl: true, shift: true, alt: true }), false, 'Alt never matches');
});

// Why: Shift turns , into < on most layouts; matching the character would make the prep keys dead for every judge.
test('core: Comma and Period match the physical key, not the shifted character', () => {
  const prep = { keys: { mac: 'Meta+Shift+Comma', other: 'Control+Shift+Comma' } };
  assert.equal(core.keyMatches(prep, { key: '<', code: 'Comma', ctrl: true, shift: true }), true);
  assert.equal(core.keyMatches(prep, { key: ',', code: 'Comma', ctrl: true }), false, 'no Shift');
  assert.equal(core.keyMatches(prep, { key: '<', code: 'IntlBackslash', ctrl: true, shift: true }), false, 'a < key that is not Comma');
});

// Why: the sheet and the palette teach the keys; "ArrowRight" or "Comma" in a key cap is a name no judge can find.
test('core: arrow, comma and period chords read as symbols on Mac and words elsewhere', () => {
  assert.equal(core.formatKeys('Meta+Shift+ArrowRight', true), '⌘⇧→');
  assert.equal(core.formatKeys('Control+Shift+ArrowRight', false), 'Ctrl+Shift+Right');
  assert.equal(core.formatKeys('Meta+Shift+Comma', true), '⌘⇧,');
  assert.equal(core.formatKeys('Control+Shift+Period', false), 'Ctrl+Shift+.');
  assert.equal(core.formatKeys('Meta+Shift+Enter', true), '⌘⇧ Enter');
});

// Why: a judge whose cursor sits on a flow card must still start the clock with Space; without the grid kind, Space
// would be lost the moment they enter the grid.
test('core: the grid focus kind lets no-focus keys run, but never typing-only rules', () => {
  assert.equal(core.focusKind({ tagName: 'BUTTON', keyGrid: true }), 'grid');
  assert.equal(core.focusKind({ tagName: 'DIV', keyGrid: true }), 'grid');
  assert.equal(core.focusKind({ tagName: 'BUTTON' }), 'control');
  assert.equal(core.focusKind({ tagName: 'TEXTAREA', keyGrid: true }), 'text', 'a text box is still a text box');
  const noFocus = { scope: 'global', noFocus: true, single: true, keys: { mac: 'Space', other: 'Space' } };
  assert.equal(core.allowed(noFocus, { focus: 'grid', singleKeysOn: true }), true);
  assert.equal(core.allowed(noFocus, { focus: 'control', singleKeysOn: true }), false);
  assert.equal(core.allowed(noFocus, { focus: 'grid', singleKeysOn: false }), false, 'the single-key switch still wins');
});

// Why: a local row belongs to one widget's handler; if the page dispatcher matched it too, one key would act twice.
test('core: matchKey skips local rows, and the sheet still lists them', () => {
  const list = [{ id: 'w.move', action: 'move', label: 'Move', group: 'W', scope: 'global', local: true, keys: { mac: 'ArrowRight', other: 'ArrowRight' } }];
  const km = core.createKeymap(list);
  assert.equal(km.matchKey({ key: 'ArrowRight' }, { focus: 'none' }), null);
  assert.deepEqual(km.shortcutRows(false, true, '').flatMap((g) => g.rows).map((r) => r.id), ['w.move']);
});

// ---------- debate's keys (keys.js) ----------

// Why: ⌘⇧Enter is the one way between the flow and the ballot; if it failed on a place or while typing, a judge in the
// middle of an RFD sentence would have to reach for the mouse.
test('debate: ⌘ / Ctrl + Shift + Enter jumps on every place and while typing, never under a dialog, never as the clock', () => {
  for (const [place, tab] of PLACES) {
    assert.equal(K.keyAction(chord('Enter', { ctrl: false, meta: true }), at({ place, tab })), 'jump', place);
    assert.equal(K.keyAction(chord('Enter'), at({ place, tab, focus: 'text' })), 'jump', place + ' while typing');
  }
  assert.equal(K.keyAction(chord('Enter'), at({ modal: true })), null);
  assert.equal(K.keyAction({ key: 'Enter', ctrl: true }, at({ focus: 'text' })), 'clock', '⌘↵ is still the clock');
});

// Why: in a text box ⌘⇧ arrows select words; if the sheet and speech chords ran there, a judge could not select text.
test('debate: the sheet and speech chords run on Flow only and not while typing', () => {
  const pairs = [['ArrowRight', 'sheet-next'], ['ArrowLeft', 'sheet-prev'], ['ArrowDown', 'speech-next'], ['ArrowUp', 'speech-prev']];
  for (const [key, act] of pairs) {
    for (const focus of ['none', 'control', 'grid']) assert.equal(K.keyAction(chord(key), at({ focus })), act, key + ' on ' + focus);
    assert.equal(K.keyAction(chord(key), at({ focus: 'text' })), null, key + ' while typing');
    assert.equal(K.keyAction(chord(key), at({ place: 'decide', tab: 'ballot' })), null, key + ' off Flow');
    assert.equal(K.keyAction({ key, code: key, ctrl: true }, at()), null, key + ' without Shift');
  }
});

// Why: prep starts while the judge is typing the last line of a speech; a prep key that needs an empty focus is useless.
test('debate: the prep chords run while typing, on Flow only', () => {
  assert.equal(K.keyAction(chord(',', { code: 'Comma', key: '<' }), at({ focus: 'text' })), 'prep-aff');
  assert.equal(K.keyAction(chord('.', { code: 'Period', key: '>' }), at({ focus: 'text' })), 'prep-neg');
  assert.equal(K.keyAction(chord('.', { code: 'Period', key: '>' }), at({ place: 'decide', tab: 'ballot' })), null);
});

// Why: Enter is how a keyboard judge gets into the flow; it must not steal Enter from a focused button or a text box.
test('debate: bare Enter goes into the flow only with nothing focused on Flow, whatever the single-key switch says', () => {
  assert.equal(K.keyAction({ key: 'Enter' }, at()), 'cursor');
  assert.equal(K.keyAction({ key: 'Enter' }, at({ singleKeysOn: false })), 'cursor', 'Enter types no character (WCAG 2.1.4)');
  for (const focus of ['control', 'text']) assert.equal(K.keyAction({ key: 'Enter' }, at({ focus })), null, focus);
  assert.equal(K.keyAction({ key: 'Enter' }, at({ place: 'decide', tab: 'ballot' })), null);
});

// Why: the grid keys belong to the flow cursor's own handler; if the page dispatcher also ran them, an arrow or F2 on
// the flow would act twice.
test('debate: the page dispatcher never runs a flow grid key', () => {
  for (const key of ['ArrowRight', 'ArrowDown', 'Home', 'F2', 'Delete', 'Backspace']) {
    for (const focus of ['none', 'grid']) assert.equal(K.keyAction({ key, code: key }, at({ focus })), null, key + ' on ' + focus);
  }
  assert.equal(K.keyAction({ key: 'ArrowRight', code: 'ArrowRight', shift: true }, at({ focus: 'grid' })), null, 'Shift + →');
});

// Why: the single-key switch label names Space, [, ], \ and ?; a new single key would fire for voice-control users
// although the label says the switch covers every one.
test('debate: the workflow adds no single-key shortcut', () => {
  const singles = K.REGISTRY.filter((e) => e.single).map((e) => e.id).sort();
  assert.deepEqual(singles, ['clock.toggle', 'pane.focus', 'pane.insights', 'pane.speeches', 'sheet.toggle']);
  for (const e of K.GRID_KEYS) assert.equal(e.single, false, e.id);
});

// Why: a clash would make one key run two things; a reserved key would be taken by the browser before Tabula sees it.
test('debate: the page keys and the flow grid keys together have no clash and no reserved key', () => {
  assert.deepEqual(core.shortcutProblems(K.REGISTRY.concat(K.GRID_KEYS)), []);
  for (const e of K.GRID_KEYS) assert.equal(e.local, true, e.id + ' runs in the grid, not the dispatcher');
});

// Why: the sheet is how a judge learns the grid keys; if it showed only the dispatcher's list, the arrows, F2 and
// Delete would be invisible.
test('debate: the shortcut sheet lists the flow grid keys and the round layer', () => {
  const groups = K.sheetRows(true, true, '');
  const grid = groups.find((g) => g.group === 'Flow grid');
  assert.ok(grid, 'a Flow grid group');
  for (const id of ['grid.move', 'grid.edit', 'grid.extend', 'grid.remove', 'grid.menu', 'editor.save']) assert.ok(grid.rows.some((r) => r.id === id), id);
  const sheetsGroup = groups.find((g) => g.group === 'Sheets and speeches');
  assert.equal(sheetsGroup.rows.find((r) => r.id === 'sheet.next.key').keys, '⌘⇧→');
  assert.ok(APP.includes('K.sheetRows('), 'js/shell.js builds the sheet from sheetRows');
});

// Why: a palette row shows its key; the prep and sheet rows must teach the new chords so judges find them by search.
test('debate: the palette rows for prep and sheets show the new chords', () => {
  const rows = K.buildCommands({ place: 'flow', sheets: ['Case', 'DA'], sheetIdx: 0, speeches: [{ id: '1AC', label: '1AC' }] });
  for (const [id, key] of [['prep.aff', 'prep.aff.key'], ['prep.neg', 'prep.neg.key'], ['sheet.next', 'sheet.next.key'], ['sheet.prev', 'sheet.prev.key']]) {
    assert.equal(rows.find((r) => r.id === id).keyId, key, id);
  }
});

// ---------- the page code (static checks) ----------

// Why: an action with no branch in the dispatcher would match the key, call preventDefault nowhere and do nothing.
test('page: the dispatcher runs every new action', () => {
  for (const act of ['sheet-next', 'sheet-prev', 'speech-next', 'speech-prev', 'prep-aff', 'prep-neg', 'jump', 'cursor']) {
    assert.ok(APP.includes(`act === '${act}'`), act);
  }
  for (const fn of ['function stepSheetKey(', 'function viewSpeech(', 'function jumpPlace(', 'function focusBallotArrival(']) assert.ok(APP.includes(fn), fn);
});

// Why: the speech chord must only change the view; if it paused, a judge peeking at the 1NC would stop the 2AC clock.
test('page: viewSpeech changes the view and never pauses the clock', () => {
  const body = APP.slice(APP.indexOf('function viewSpeech('), APP.indexOf('\n}', APP.indexOf('function viewSpeech(')));
  assert.ok(body.includes('selectSpeech('));
  assert.equal(/pauseSpeech\(|stepSpeech\(/.test(body), false);
});

// Why: if the entry box caught ⌘⇧↵ as "save and repeat", the jump would save a half-typed entry and open a new box.
test('page: the entry box lets every ⌘ / Ctrl + Enter go on to the page, with or without Shift', () => {
  assert.ok(FLOW_ITEMS.includes("if (e.key !== 'Enter' || e.altKey || e.ctrlKey || e.metaKey) return;"));
  assert.ok(DECIDE.includes("if (e.key !== 'Enter' || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.isComposing) return;"), 'Draft ignores ⌘⇧↵');
});

// Why: the flow's entry details, label and extend panels are modal <dialog>s; keys firing behind them would change the
// round the judge cannot see.
test('page: shortcuts are off while a modal <dialog> is open', () => {
  assert.ok(/function modalOpen\(\) \{[^\n]*dialog\[open\]:modal/.test(APP));
});

// Why: Space on a cursor button must start the clock only; if the button also clicked on key-up, the details panel
// would open over the flow at every Space.
test('page: Space on a flow cursor button does not also click it', () => {
  assert.ok(/matches\('button\[data-key-grid\]'\)\) ae\.addEventListener\('keyup'/.test(APP));
});
