// Why: a "?" key that ignores the single-key switch breaks WCAG 2.1.4.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SHORTCUTS, GROUP_ORDER, byGroup, keymap, rateKeymap, sheetKeymap } from './js/keys.js';
import { singleKeysOn, withSetting, SINGLE_KEYS_KEY } from './js/settings.js';
import { congressKeymap, CONGRESS_SCOPE } from './congress/keys.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const key = (k, more) => Object.assign({ key: k, code: k === ' ' ? 'Space' : '' }, more);

test('"?" is a single, global key that opens the keyboard sheet', () => {
  const q = SHORTCUTS.find((s) => s.id === 'shortcuts');
  assert.deepEqual(q, { id: 'shortcuts', keys: { mac: '?', other: '?' }, single: true, scope: 'global', action: 'shortcuts', label: 'Keyboard shortcuts', group: 'Anywhere' });
  assert.equal(keymap.keyAction(key('?', { shift: true }), { scopes: ['global'], focus: 'none' }), 'shortcuts');
  assert.equal(keymap.keyAction(key('?', { shift: true }), { scopes: ['global'], focus: 'text' }), null, 'it types in a text box');
  assert.equal(keymap.keyAction(key('?', { shift: true }), { scopes: ['global'], focus: 'none', singleKeysOn: false }), null);
});

test('with the switch off no single key acts, and ⌘K still does', () => {
  const ctx = { scopes: ['global', 'room'], focus: 'none', singleKeysOn: false };
  for (const k of [' ', '1', '9', 'Enter', '?']) assert.equal(keymap.keyAction(key(k), ctx), null, JSON.stringify(k));
  for (const k of ['1', '0', 'Enter', '[', ']']) assert.equal(rateKeymap.keyAction(key(k), { scopes: ['rate'], focus: 'none', singleKeysOn: false }), null, k);
  assert.equal(keymap.keyAction(key('k', { meta: true }), ctx), 'palette');
  const cg = congressKeymap();
  for (const k of ['n', 'q', 'e']) {
    assert.equal(cg.keymap.keyAction(key(k), { scopes: ['global', CONGRESS_SCOPE], focus: 'none', singleKeysOn: false }), null, 'Congress ' + k + ' off');
    assert.ok(cg.keymap.keyAction(key(k), { scopes: ['global', CONGRESS_SCOPE], focus: 'none' }), 'Congress ' + k + ' on');
  }
  cg.remove();
  assert.equal(keymap.keyAction(key(' '), Object.assign({}, ctx, { singleKeysOn: true })), 'startStop');
});

test('the keyboard sheet groups follow GROUP_ORDER; Space is in Timer and the palette in Anywhere', () => {
  // CHANGED 2026-12-07 because the practice room adds a 'Practice' group after 'Room' (events/practice/). Old line:
  // assert.deepEqual([...GROUP_ORDER], ['Timer', 'Room', 'Rate', 'Congress', 'Setup', 'Anywhere']);
  assert.deepEqual([...GROUP_ORDER], ['Timer', 'Room', 'Practice', 'Rate', 'Congress', 'Setup', 'Anywhere']);
  const groups = sheetKeymap.shortcutRows(true, true).map((g) => g.group);
  assert.deepEqual(groups, GROUP_ORDER.filter((g) => groups.includes(g)), 'the groups the sheet shows, in order');
  assert.equal(new Set(groups).size, groups.length, 'each group once');
  for (const g of groups) assert.ok(GROUP_ORDER.includes(g), g + ' is on the list');
  assert.equal(SHORTCUTS.find((s) => s.id === 'startStop').group, 'Timer');
  assert.equal(SHORTCUTS.find((s) => s.id === 'palette').group, 'Anywhere');
  assert.equal(SHORTCUTS.some((s) => s.group === 'Page'), false, '"Page" is now "Anywhere"');
});

test('the group sort is stable, puts Setup before Anywhere, and puts an unknown group last, never first', () => {
  const list = [
    { id: 'a', group: 'Anywhere' }, { id: 'x', group: 'Something new' }, { id: 's', group: 'Setup' },
    { id: 't1', group: 'Timer' }, { id: 'r', group: 'Room' }, { id: 't2', group: 'Timer' },
  ];
  assert.deepEqual(byGroup(list).map((e) => e.id), ['t1', 't2', 'r', 's', 'a', 'x']);
  assert.deepEqual(list.map((e) => e.id), ['a', 'x', 's', 't1', 'r', 't2'], 'the list itself is not changed');
});

test('the single-key setting: missing reads as on, only a boolean is saved', () => {
  assert.equal(SINGLE_KEYS_KEY, 'singleKeys');
  assert.equal(singleKeysOn({}), true);
  assert.equal(singleKeysOn(undefined), true);
  assert.equal(singleKeysOn({ singleKeys: false }), false);
  assert.equal(singleKeysOn(withSetting({}, 'singleKeys', false)), false);
  assert.equal(withSetting({}, 'singleKeys', 'off').singleKeys, undefined, 'a value that is not a boolean is refused');
  assert.equal(singleKeysOn(withSetting({ singleKeys: false }, 'singleKeys', true)), true);
});

test('every key path passes the single-key switch', () => {
  const flag = /singleKeysOn: singleKeysOn\(env\.settings(\(\)| && env\.settings\(\))\)/;
  assert.match(read('./js/app.js'), flag, 'app keys');
  assert.match(read('./js/app.js'), /if \(action === 'shortcuts'\) \{ ev\.preventDefault\(\); help\.showShortcuts\(\); return; \}/);
  assert.match(read('./js/rate-screen.js'), flag, 'rating keys');
  assert.match(read('./js/help-menu.js'), /if \(e\.key !== '\[' && e\.key !== '\]'\) return;[\s\S]*?closest\('\.sheet-wrap'\)[\s\S]*?singleKeysOn\(env\.settings\(\)\)\) return;\s*e\.stopPropagation\(\);\s*\}, true\);/, '[ and ] of every shared sheet');
  assert.match(read('./js/comment-view.js'), /keyKind: \(ev\) => \(singleKeysOn\(env\(\)\.settings\(\)\) \? tagKeyKind\(ev\) : null\)/, 'tag keys + and -');
  assert.match(read('./congress/session-screen.js'), flag, 'Congress Log keys');
});
