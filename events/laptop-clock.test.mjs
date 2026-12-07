// Why: a judge who loses the clock while typing, or leaves a live round, times the speaker wrong.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { helpMenuRows, routeClockRunning } from './js/help-menu.js';
import { roomMenuItems } from './js/room-screen.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const ids = (rows) => rows.map((r) => r.id);
const at = Date.now();
// Room A has a running speech; room B has nothing running; room C has a running cross-ex; room D a running prep.
const ROOMS = [
  { id: 'ra', eventId: 'hi', entries: [{ id: 'e1', timing: { usedMs: 0, run: { kind: 'speech', startedAt: at, startLeft: 600000 } } }] },
  { id: 'rb', eventId: 'hi', entries: [{ id: 'e2', timing: { usedMs: 120000 } }] },
  { id: 'rc', eventId: 'ix', entries: [{ id: 'e3', timing: { usedMs: 400000 }, cx: { by: null, ms: 0, run: { startedAt: at } } }] },
  { id: 'rd', eventId: 'imp', entries: [{ id: 'e4', timing: { usedMs: 0, prepRun: { kind: 'prep', startedAt: at, startLeft: 420000 } } }] },
];

test('Help menu: no guide row while a clock runs; the guide comes first when none runs', () => {
  assert.equal(ids(helpMenuRows({ hash: '#/round/rb/judge', rooms: ROOMS, running: true, fine: true })).includes('guide'), false);
  assert.deepEqual(ids(helpMenuRows({ hash: '#/round/rb/judge', rooms: ROOMS, running: false, fine: true })), ['guide', 'sample', 'tips', 'search', 'keys']);
  // The other rows and their order do not change.
  assert.deepEqual(ids(helpMenuRows({ hash: '#/round/rb/judge', rooms: ROOMS, running: true, fine: true })), ['sample', 'tips', 'search', 'keys']);
});

test('Help menu scope: only a clock in the room the route names hides the guide', () => {
  for (const id of ['ra', 'rc', 'rd']) assert.equal(routeClockRunning('#/round/' + id + '/judge', ROOMS), true, id + ' runs');
  assert.equal(routeClockRunning('#/room/ra', ROOMS), true, 'the old room address too');
  // A run saved in room A while the address names room B keeps the guide.
  assert.equal(routeClockRunning('#/round/rb/judge', ROOMS), false);
  const rows = (hash) => ids(helpMenuRows({ hash, rooms: ROOMS, running: routeClockRunning(hash, ROOMS) }));
  assert.equal(rows('#/round/rb/judge')[0], 'guide');
  assert.equal(rows('#/round/ra/judge').includes('guide'), false);
  // A route that names no room: My day, and the setup form for an event (#/new/<eventId> has a guide, never a clock).
  assert.equal(routeClockRunning('#/', ROOMS), false);
  assert.equal(routeClockRunning('#/new/hi', ROOMS), false);
  assert.equal(rows('#/new/hi')[0], 'guide');
  // An unknown room gives no clock.
  assert.equal(routeClockRunning('#/round/nope/judge', ROOMS), false);
});

test('Room options: no "About this event" while a clock runs; it comes back in its group after Stop', () => {
  const on = roomMenuItems({ narrow: false, speakerOn: true, aboutHref: '#/type/hi', running: true });
  assert.equal(on.some((i) => i.id === 'about'), false);
  const off = roomMenuItems({ narrow: false, speakerOn: true, aboutHref: '#/type/hi', running: false });
  const about = off.find((i) => i.id === 'about');
  assert.ok(about);
  assert.equal(about.group, 'about');
  assert.equal(about.label, 'About this event');
});

test('laptop-clock.css: wide screens only, and every rule names the room timer box', () => {
  const css = read('./js/laptop-clock.css');
  assert.equal(/max-width:\s*820px/.test(css), false, 'no narrow-screen rule');
  assert.match(css, /@media \(min-width: 821px\)/);
  const body = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const selectors = [...body.matchAll(/([^{};]+)\{/g)].map((m) => m[1].trim()).filter((s) => !s.startsWith('@'))
    .flatMap((s) => s.split(',').map((x) => x.trim()));
  assert.ok(selectors.length > 5);
  for (const s of selectors) {
    assert.ok(s.startsWith('#timer-box > .timer-mini') || s.startsWith('html:has(#timer-box > .timer-mini'), 'scoped: ' + s);
  }
  for (const line of body.split('\n').filter((l) => l.includes('.timer-mini'))) assert.match(line, /#timer-box > \.timer-mini/, line);
  // The Congress bar and the practice bar are never named.
  assert.equal(/cg-mini|pr-mini/.test(body), false);
  // The page loads it after the Adjust styles.
  const html = read('./index.html');
  assert.ok(html.indexOf('href="js/laptop-clock.css"') > html.indexOf('href="js/adjust-time.css"'));
});
