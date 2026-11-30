// Why: the room's "Room options" menu and "Speaker details" fold follow fixed rules (which items, what the value line says); this pins them without a browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadEventData } from './js/data.js';
import { roomMenuItems, speakerDetailsValue, speakerDetailsHtml, rosterHtml } from './js/room-screen.js';
import { createRoom } from './js/room.js';

const DATA = await loadEventData(async (p) => JSON.parse(readFileSync(new URL(p, import.meta.url))));
const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('Room options: the rare actions, Roster only on a phone, Speaker view off with a hint while nobody is up', () => {
  const labels = (s) => roomMenuItems(s).map((i) => i.label);
  assert.deepEqual(labels({ narrow: true, speakerOn: true, aboutHref: '#/type/hi' }), ['Speaker view', 'Show roster', 'Add entry', 'About this event']);
  assert.deepEqual(labels({ narrow: true, rosterOpen: true, speakerOn: true, aboutHref: '#/type/hi' }), ['Speaker view', 'Hide roster', 'Add entry', 'About this event']);
  assert.deepEqual(labels({ narrow: false, speakerOn: true, aboutHref: '#/type/hi' }), ['Speaker view', 'Add entry', 'About this event']);
  const off = roomMenuItems({ speakerOn: false, aboutHref: '#/type/hi' })[0];
  assert.equal(off.disabled, true);
  assert.equal(off.hint, 'When a speaker is up');
  // No item is a risky one, and none is called by two names.
  for (const it of roomMenuItems({ narrow: true, speakerOn: true, aboutHref: 'x' })) assert.ok(!it.danger && it.id && it.label);
});

test('Speaker details: the value line says what is set, in a few words', () => {
  const hi = DATA.events.get('hi');
  const oo = DATA.events.get('oo');
  const [c1, c2] = hi.checks;
  const e = { status: 'waiting', title: '', author: '', checks: {}, privateNote: '' };
  assert.equal(speakerDetailsValue(e, hi), 'Nothing set');
  assert.equal(speakerDetailsValue(Object.assign({}, e, { title: 'Night Shift' }), hi), 'Title set');
  assert.equal(speakerDetailsValue(Object.assign({}, e, { title: 'Night Shift', author: 'K. Wu' }), hi), 'Title and author set');
  assert.equal(speakerDetailsValue(Object.assign({}, e, { title: 'Night Shift', checks: { [c1]: 'flag' }, privateNote: c1 }), hi), 'Title set · 1 check');
  assert.equal(speakerDetailsValue(Object.assign({}, e, { checks: { [c1]: 'flag', [c2]: 'flag' } }), hi), '2 checks');
  assert.equal(speakerDetailsValue(Object.assign({}, e, { privateNote: 'Ask the coach' }), hi), 'Note set');
  // An event with no piece never says "Title set".
  assert.equal(speakerDetailsValue(Object.assign({}, e, { title: 'x' }), oo), 'Nothing set');
  assert.equal(speakerDetailsValue(null, hi), 'Nothing set');
});

test('Speaker details: a native fold with the shared row and value line, closed unless asked', () => {
  const closed = speakerDetailsHtml('Title set', false);
  assert.match(closed, /^<details class="fold speaker-details" id="speaker-details">/);
  assert.match(closed, /<summary class="fold-row"><span class="fold-label">Speaker details<\/span><span class="fold-value muted" id="speaker-details-value">Title set<\/span>/);
  assert.match(speakerDetailsHtml('x', true), /id="speaker-details" open>/);
  assert.match(speakerDetailsHtml('<b>', false), /&lt;b&gt;/, 'the value is escaped');
});

test('room header: one "Room options" button; the roster pane has no Add entry button any more', () => {
  const screen = src('./js/room-screen.js');
  assert.match(screen, /iconButton\('ellipsis', 'Room options', 'iconbtn room-more', 'id="room-more"'\)/);
  assert.match(screen, /createMenu\(\$\('#room-more'\), \{[^}]*escLayer: env\.ui\.escLayer/);
  assert.doesNotMatch(screen, /roster-toggle|eventPillHtml/);
  const r = createRoom({ event: DATA.events.get('hi'), profile: DATA.profiles.get('nsda-district'), entries: [{ code: 'A1' }, { code: 'B2' }], now: 1, makeId: (p) => p + Math.random() });
  assert.doesNotMatch(rosterHtml(r, null), /data-act="add"/);
});

test('page shell: the menu styles are linked and the viewport covers the notch (first menu user on this page)', () => {
  const html = src('./index.html');
  assert.match(html, /<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">/);
  assert.match(html, /<link rel="stylesheet" href="\.\.\/core\/menu\.css">/);
  assert.match(src('./sw-files.js'), /"\.\.\/core\/menu\.css"/);
  assert.match(src('../docs/events/DEVICE-CHECK.md'), /iOS scroll lock and menu position/);
});
