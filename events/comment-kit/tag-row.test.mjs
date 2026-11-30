// Why: each tag showed twice (a Strengths row and a To work on row); one row with the polarity one tap deeper must keep every old round readable and save the same data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TAG_TITLE, TAG_HINT, TAG_GLYPH, tagMarks, tagChipHtml, tagRowHtml, chipsInLines, tagMenuItems, tagSheetGroups, TAG_SEARCH_FROM } from './kit-view.js';
import { menuMatch } from '../../core/menu.js';
import { sheetHtml } from '../js/comment-view.js';
import { tapChip } from '../js/comments.js';
import { SHORTCUTS, keymap, tagKeyKind, TAG_KEY_CHARS } from '../js/keys.js';
import { shortcutProblems } from '../../core/keys.js';

const HI = JSON.parse(readFileSync(new URL('../defs/hi.v1.json', import.meta.url)));
const OLD = JSON.parse(readFileSync(new URL('../fixtures/old/room-hi.json', import.meta.url)));
const entry = (tags) => ({ id: 'e1', code: 'A1', status: 'done', notes: '', tags });
const room = { entries: [entry([])], current: 'e1' };

test('one Tags row: each tag once, the title and the hint, no second row', () => {
  const html = sheetHtml(room, room.entries[0], HI);
  assert.match(html, new RegExp('>' + TAG_TITLE + '<'));
  assert.match(html, new RegExp(TAG_HINT));
  assert.equal(TAG_HINT, 'Tap a tag to add a strength or a tip');
  assert.equal((html.match(/data-cact="tag"/g) || []).length, HI.tags.length, 'N chips, not 2N');
  assert.doesNotMatch(html, />Strengths<|data-cact="chip"/);
  assert.match(html, /data-cact="tag-more" hidden>More</, '"More (N)" waits until the row is past two lines');
  // A Custom event has no tags, so no row at all.
  assert.equal(tagRowHtml([], []), '');
});

test('a marked chip: solid class, a "+" or "−" glyph for the eye, the state in words for a screen reader', () => {
  const t = HI.tags[0];
  assert.equal(tagChipHtml(t, []), `<button class="chip tag-chip" type="button" data-cact="tag" data-tag="${t.id}" aria-label="${t.label}">${t.label}</button>`);
  const s = tagChipHtml(t, ['strength']);
  assert.match(s, /class="chip tag-chip on"/);
  assert.match(s, new RegExp(`aria-label="${t.label}, strength"`), 'the name starts with the visible word');
  assert.match(s, /<span class="tag-glyph" aria-hidden="true">\+<\/span>/);
  assert.match(tagChipHtml(t, ['toWork']), /aria-hidden="true">−<\/span>.*aria-label|aria-label="[^"]*, to work on"/s);
  assert.equal(TAG_GLYPH.toWork, '−');
});

test('old rounds with tags in either row (or both) show on the one row', () => {
  const t = HI.tags[1];
  assert.deepEqual(tagMarks(['strength:' + t.id], t.id), ['strength']);
  assert.deepEqual(tagMarks(['toWork:' + t.id], t.id), ['toWork']);
  assert.deepEqual(tagMarks(['toWork:' + t.id, 'strength:' + t.id], t.id), ['strength', 'toWork']);
  assert.match(tagChipHtml(t, ['strength', 'toWork']), /aria-label="[^"]*, strength and to work on">.*\+−/s);
  // An old saved HI room (the fixture) whose first speaker was marked with the old two rows' taps: one tag in the
  // Strengths row, one in the To work on row, one in both. Each mark draws on the single row.
  const [a, b, c] = HI.tags;
  let e = Object.assign({}, OLD.entries[0], { tags: [], notes: '' });
  for (const [t, k] of [[a, 'strength'], [b, 'toWork'], [c, 'strength'], [c, 'toWork']]) e = tapChip(e, t, k).entry;
  assert.deepEqual(e.tags, ['strength:' + a.id, 'toWork:' + b.id, 'strength:' + c.id, 'toWork:' + c.id]);
  const html = sheetHtml(Object.assign({}, OLD, { entries: [e].concat(OLD.entries.slice(1)), current: e.id }), e, HI);
  assert.equal((html.match(/class="chip tag-chip on"/g) || []).length, 3);
  assert.match(html, new RegExp(`data-tag="${a.id}" aria-label="${a.label}, strength"`));
  assert.match(html, new RegExp(`data-tag="${b.id}" aria-label="${b.label}, to work on"`));
  assert.match(html, new RegExp(`data-tag="${c.id}" aria-label="${c.label}, strength and to work on"`));
});

test('the menu: Strength and To work on with the sentence as the hint; the glyph never starts a label; Remove when marked', () => {
  const t = HI.tags[0];
  const items = tagMenuItems(t, []);
  assert.deepEqual(items.map((i) => i.label), ['Strength', 'To work on']);
  assert.equal(items[0].hint, '+ ' + t.strength);
  assert.equal(items[1].hint, '− ' + t.toWork);
  // Type-ahead: S finds Strength, T finds To work on.
  assert.equal(menuMatch(items, -1, 's'), 0);
  assert.equal(menuMatch(items, -1, 't'), 1);
  const marked = tagMenuItems(t, ['toWork']);
  assert.deepEqual(marked.map((i) => [i.label, i.value]), [['Strength', 'strength'], ['To work on', 'toWork'], ['Remove', 'remove']]);
  assert.equal(marked[2].danger, undefined, 'Remove is quiet, in body colour');
  assert.equal(marked[2].group, 'remove', 'set apart, last');
  assert.match(marked[1].hint, /^Marked\. /);
});

test('a choice saves exactly what the old chip tap saved', () => {
  const t = HI.tags[2];
  const old = tapChip(entry([]), t, 'toWork', 0).entry;
  assert.deepEqual(old.tags, ['toWork:' + t.id]);
  assert.equal(old.notes, t.toWork);
});

test('two lines at most: chipsInLines counts the chips on the first lines', () => {
  assert.equal(chipsInLines([]), 0);
  assert.equal(chipsInLines([0, 0, 0]), 3);
  assert.equal(chipsInLines([0, 0, 50, 50, 100, 100]), 4);
  assert.equal(chipsInLines([0, 1, 50, 51, 100], 1), 2, 'a 1 px wobble is the same line');
});

test('the "More (N)" sheet lists the tags used in this room first; search only above 12 tags', () => {
  const tags = HI.tags;
  const g = tagSheetGroups(tags, new Set([tags[3].id]));
  assert.deepEqual(g.map((x) => x.title), ['Used in this room', 'Other tags']);
  assert.deepEqual(g[0].tags.map((x) => x.id), [tags[3].id]);
  assert.equal(g[1].tags.length, tags.length - 1);
  assert.deepEqual(tagSheetGroups(tags, new Set()).map((x) => x.title), ['All tags']);
  assert.equal(tagSheetGroups(tags, new Set(), tags[0].label.toUpperCase())[0].tags[0].id, tags[0].id);
  assert.equal(TAG_SEARCH_FROM, 13);
});

test('the tag keys: + and - (hyphen or U+2212), room scope, single keys, run by the Tags row only', () => {
  const s = SHORTCUTS.find((x) => x.id === 'tagStrength'), w = SHORTCUTS.find((x) => x.id === 'tagToWork');
  for (const x of [s, w]) { assert.equal(x.single, true); assert.equal(x.scope, 'room'); assert.equal(x.local, true); }
  assert.deepEqual(shortcutProblems(SHORTCUTS), []);
  assert.equal(tagKeyKind({ key: '+' }), 'strength');
  assert.equal(tagKeyKind({ key: '-' }), 'toWork');
  assert.equal(tagKeyKind({ key: '−' }), 'toWork');
  assert.deepEqual([...TAG_KEY_CHARS.toWork], ['-', '−']);
  assert.equal(tagKeyKind({ key: '+', ctrlKey: true }), null);
  assert.equal(tagKeyKind({ key: '-', metaKey: true }), null, 'browser zoom keys stay the browser\'s');
  assert.equal(tagKeyKind({ key: '+', repeat: true }), null);
  assert.equal(tagKeyKind({ key: 'a' }), null);
  // The app's key handler never runs them (the Tags row does, on the focused chip).
  assert.equal(keymap.keyAction({ key: '+', code: 'Equal' }, { scopes: ['room'], focus: 'control' }), null);
  assert.equal(keymap.keyAction({ key: '-', code: 'Minus' }, { scopes: ['room'], focus: 'control' }), null);
});
