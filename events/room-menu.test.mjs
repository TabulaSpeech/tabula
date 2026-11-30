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
  assert.deepEqual(labels({ narrow: true, speakerOn: true, aboutHref: '#/type/hi' }), ['Speaker view', 'What to listen for', 'Show roster', 'Add entry', 'About this event']);
  assert.deepEqual(labels({ narrow: true, rosterOpen: true, speakerOn: true, aboutHref: '#/type/hi' }), ['Speaker view', 'What to listen for', 'Hide roster', 'Add entry', 'About this event']);
  assert.deepEqual(labels({ narrow: false, speakerOn: true, aboutHref: '#/type/hi' }), ['Speaker view', 'What to listen for', 'Add entry', 'About this event']);
  // A view's items (the round's timing) go after Add entry, in the room group, and keep their own run.
  const run = () => {};
  const withTiming = roomMenuItems({ speakerOn: true, aboutHref: 'x' }, [{ id: 'timing', label: 'Timing: Live timer', run }]);
  assert.deepEqual(withTiming.map((i) => i.label), ['Speaker view', 'What to listen for', 'Add entry', 'Timing: Live timer', 'About this event']);
  assert.equal(withTiming[3].group, 'room');
  assert.equal(withTiming[3].run, run);
  // A recorded round has no clock: no Speaker view at all (hide what cannot work).
  assert.deepEqual(labels({ noClock: true, aboutHref: 'x' }), ['What to listen for', 'Add entry', 'About this event']);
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
  assert.equal(speakerDetailsValue(Object.assign({}, e, { title: 'Night Shift', checks: { [c1]: 'flag' }, privateNote: c1 }), hi), 'Title set · 1 flagged');
  assert.equal(speakerDetailsValue(Object.assign({}, e, { checks: { [c1]: 'flag', [c2]: 'flag' } }), hi), '2 flagged');
  assert.equal(speakerDetailsValue(Object.assign({}, e, { privateNote: 'Ask the coach' }), hi), 'Note set');
  // A pair event says when both performer names are in.
  const duo = DATA.events.get('duo');
  assert.equal(speakerDetailsValue(Object.assign({}, e, { name: 'A. One & B. Two' }), duo), 'Names set');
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
  assert.match(html, /<link rel="stylesheet" href="\.\.\/core\/sheet\.css">/);
  assert.match(src('./sw-files.js'), /"\.\.\/core\/menu\.css"/);
  assert.match(src('../docs/events/DEVICE-CHECK.md'), /iOS scroll lock and menu position/);
});

test('help: the walk ends by pointing to Room options; "What to listen for" opens in the shared sheet', async () => {
  const { walkHtml, WALK_STEPS, listenBodyHtml, listenHtml } = await import('./js/help/help.js');
  const last = walkHtml(WALK_STEPS.length - 1, null);
  assert.match(last, /More help is in Room options/);
  assert.doesNotMatch(walkHtml(0, null), /More help is in Room options/, 'only the last step says it');
  const model = { intro: 'Line <b>', facts: 'Time: 10:00', bullets: ['One.', 'Two.'] };
  assert.equal(listenBodyHtml(model), listenHtml(model, false).match(/<div class="help-body">[\s\S]*<\/div>/)[0], 'the sheet shows the same words as the old fold');
  assert.match(listenBodyHtml(model), /Line &lt;b&gt;/);
  const view = src('./js/help/help-view.js');
  assert.match(view, /export function openListenSheet\(env, room\)[\s\S]*openSheet\(\{[\s\S]*title: 'What to listen for'[\s\S]*escLayer/);
  assert.doesNotMatch(view, /listenHtml\(/, 'the room no longer draws the fold');
});

test('safe area: with viewport-fit=cover the header and the page keep clear of a notch at every width', () => {
  const css = src('./app.css');
  const block = css.slice(css.indexOf('Safe area (index.html has viewport-fit=cover)'));
  assert.ok(block.length > 100, 'the safe-area block is in app.css');
  for (const side of ['top', 'left', 'right']) assert.match(block, new RegExp(`header\\.bar \\{[^}]*env\\(safe-area-inset-${side}\\)`), 'header ' + side);
  for (const side of ['left', 'right', 'bottom']) assert.match(block, new RegExp(`main \\{[^}]*env\\(safe-area-inset-${side}\\)`), 'main ' + side);
  // Each width keeps its own padding as the floor (max(), never a plain env() that would drop it to 0).
  assert.match(block, /@media \(max-width: 820px\) \{\s*main \{ padding-left: max\(var\(--s3\)/);
  assert.match(css, /header\.bar \{ padding: max\(var\(--s1\), env\(safe-area-inset-top\)\)/, 'the phone header too');
});
