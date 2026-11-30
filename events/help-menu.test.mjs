// Why: if the Help menu shows the wrong rows, a judge on a phone sees a shortcut row they cannot use, or loses the guide in a room.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { helpMenuRows, routeEventId, shortcutListHtml, CLOCK_TOAST } from './js/help-menu.js';
import { sheetKeymap } from './js/keys.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const ROOMS = [{ id: 'r1', eventId: 'hi' }, { id: 'c1', eventId: 'custom', customEvent: { id: 'custom', name: 'My event' } }];
const ids = (rows) => rows.map((r) => r.id);
const rows = (hash, more) => helpMenuRows(Object.assign({ hash, rooms: ROOMS }, more));

test('a room: 5 rows with a fine pointer, 4 on touch (no keyboard row)', () => {
  for (const hash of ['#/room/r1', '#/rank/r1', '#/review/r1', '#/round/r1', '#/round/r1/judge']) {
    assert.deepEqual(ids(rows(hash, { fine: true })), ['guide', 'sample', 'tips', 'search', 'keys'], hash);
    assert.deepEqual(ids(rows(hash, { fine: false })), ['guide', 'sample', 'tips', 'search'], hash);
  }
});

test('My day: 4 rows with a fine pointer, 3 on touch, and no guide', () => {
  for (const hash of ['', '#/', '#/history', '#/settings']) {
    assert.deepEqual(ids(rows(hash, { fine: true })), ['sample', 'tips', 'search', 'keys'], hash);
    assert.deepEqual(ids(rows(hash, { fine: false })), ['sample', 'tips', 'search'], hash);
  }
});

test('the guide row goes to the type page of the event the route names', () => {
  assert.equal(rows('#/room/r1').find((r) => r.id === 'guide').href, '#/type/hi');
  assert.equal(rows('#/new/oi').find((r) => r.id === 'guide').href, '#/type/oi');
  assert.equal(routeEventId('#/new', ROOMS), null, 'setup with no event picked');
  assert.equal(routeEventId('#/room/gone', ROOMS), null, 'a room that is not on this device');
  assert.equal(routeEventId('#/room/c1', ROOMS), null, 'a custom event has no guide page');
  assert.equal(routeEventId('#/round/cg1/log', ROOMS), null, 'a Congress session is not a room');
  assert.equal(routeEventId('#/room/r1', ROOMS, (id) => id !== 'hi'), null, 'an event this release does not have');
  assert.equal(routeEventId('#/room/r1', ROOMS, (id) => id === 'hi'), 'hi');
});

test('the sample row opens the sample in the same tab and hides in a sample round', () => {
  const sample = rows('#/', { fine: true }).find((r) => r.id === 'sample');
  assert.equal(sample.href, '?demo=events');
  assert.deepEqual(ids(rows('#/room/r1', { fine: true, demo: true })), ['guide', 'tips', 'search', 'keys']);
  assert.match(read('./js/help-menu.js'), /location\.assign\(row\.href\)/, 'same tab, not a new window');
});

test('the key hints follow the platform and show only with a fine pointer', () => {
  const hint = (more, id) => rows('#/', more).find((r) => r.id === id).hint;
  assert.equal(hint({ fine: true, mac: true }, 'search'), '⌘K');
  assert.equal(hint({ fine: true, mac: false }, 'search'), 'Ctrl+K');
  assert.equal(hint({ fine: true, mac: true }, 'keys'), '?');
  assert.equal(hint({ fine: false, mac: true }, 'search'), undefined);
  for (const r of rows('#/room/r1', { fine: true })) assert.doesNotMatch(r.label, /<|icon/i, 'words only');
});

test('the keyboard sheet marks rows "Off" in words when the single-key switch is off', () => {
  const on = shortcutListHtml(sheetKeymap.shortcutRows(true, true));
  const off = shortcutListHtml(sheetKeymap.shortcutRows(true, false));
  assert.doesNotMatch(on, /ks-off/);
  assert.match(off, /<div class="ks-row is-off"><dt>Start or stop the clock<\/dt><dd><span class="ks-off">Off<\/span><kbd>Space<\/kbd>/);
  assert.match(off, /<div class="ks-row"><dt>Search and commands<\/dt><dd><kbd>⌘K<\/kbd>/, 'a modifier key stays on');
  assert.equal(shortcutListHtml(sheetKeymap.shortcutRows(true, true, 'zzzz')), '<p class="muted ks-empty">No match.</p>');
  assert.match(shortcutListHtml(sheetKeymap.shortcutRows(true, true, 'speaker')), /Pick speaker 1/);
  assert.doesNotMatch(shortcutListHtml(sheetKeymap.shortcutRows(true, true, 'speaker')), /Search and commands/);
});

test('a running clock gets a toast, not the sheet; the header button is labelled and has a tooltip', () => {
  assert.equal(CLOCK_TOAST, 'Stop the clock to see all shortcuts.');
  const html = read('./index.html');
  assert.match(html, /<\/nav>\s*<!--[\s\S]*?-->\s*<button class="iconbtn" id="help-btn" type="button" aria-label="Help" aria-haspopup="menu" aria-expanded="false" data-tip="Help"><svg class="i i-20" aria-hidden="true" focusable="false"><use href="#i-circle-help"\/><\/svg><\/button>\s*<div class="account-navigation"/);
  assert.doesNotMatch(html, /Try a sample round/, 'the sample link left the header');
  assert.match(html, /href="js\/help\/help\.css">\s*<link rel="stylesheet" href="js\/help-menu\.css">/);
});
