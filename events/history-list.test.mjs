// Why: on a phone History must read as a short list with one control per row, a Filter chip and an Export sheet that shares names and comments only when the judge turns them on each time; this pins those rules without a browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadEventData } from './js/data.js';
import { createRoom } from './js/room.js';
import { historyRows, filterChoices, filterRows, historyGroups, dayLabel, rowTitle, filterLabel, roundCount, exportTable, toTSV, toCSV,
  readExportKind, saveExportKind, EXPORT_KIND_KEY } from './js/history.js';
import { historyHtml, historyListHtml, historyTableHtml, filterChipHtml, filterSheetHtml, exportSheetHtml, exportGoHtml, showLabel, rowName } from './js/history-screen.js';
import { historyColumns } from './js/history.js';
import { roomMenuItems } from './js/room-screen.js';
import { menuGroups } from '../core/menu.js';
import { ROOM_WORDS, ROOM_SHORT_WORDS } from './js/state-words.js';

const DATA = await loadEventData(async (p) => JSON.parse(readFileSync(new URL(p, import.meta.url))));
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 10, 30, 17);
let n = 0;
function round(eventId, extra, at) {
  const r = createRoom({ event: DATA.events.get(eventId), profile: DATA.profiles.get('nsda-district'), entries: [{ code: 'A1', name: 'Pat Example' }, { code: 'B2', name: 'Sam Example' }],
    tournament: 'Northfield', round: 'Round 2', now: at || NOW, makeId: (p) => p + 'hl' + (++n) });
  return Object.assign(r, extra || {});
}

test('the phone list: date headers, a bold first line, the tournament under it, the state word and a chevron', () => {
  const rooms = [round('hi', { state: 'review', ranksCopiedAt: 1 }), round('oo', { state: 'done', ranksCopiedAt: 1, round: 'Round 1' }, NOW - 60000),
    round('di', { state: 'judging', tournament: '' }, NOW - 8 * DAY)];
  const rows = historyRows(rooms, DATA.events);
  const html = historyListHtml(rows);
  const heads = [...html.matchAll(/<h2 class="hist-day">([^<]+)<\/h2>/g)].map((m) => m[1]);
  assert.deepEqual(heads, [dayLabel(rows[0].date), dayLabel(rows[2].date)], 'one header per day, newest first');
  assert.match(html, /<span class="hist-row-title">HI · Round 2<\/span><span class="hist-row-sub">Northfield<\/span>/);
  assert.match(html, />Comments open<\/span><span class="hist-word-short">Comments</);
  // Green only for the done state.
  assert.equal((html.match(/is-done/g) || []).length, 1);
  assert.match(html, /hist-row-state is-done"><span class="hist-word-long">All copied</);
  // One control per row: a single link, no buttons, no "⋯".
  const items = html.split('<li>').slice(1);
  assert.equal(items.length, 3);
  for (const li of items) { assert.equal((li.match(/<a /g) || []).length, 1); assert.doesNotMatch(li, /<button|data-del|data-more/); }
  assert.match(html, /#i-chevron-right/);
  // The long words are the accessible name; a round with no tournament shows the event name on line 2.
  assert.match(html, /aria-label="HI · Round 2, Northfield, Comments open"/);
  assert.match(html, /<span class="hist-row-sub">Dramatic Interpretation<\/span>/);
  assert.equal(rowName(rows[2]), 'DI · Round 2, Dramatic Interpretation, Timing speeches', 'the name says what line 2 shows');
});

test('every room state has a short word, and the list uses the words from state-words.js', () => {
  assert.deepEqual(Object.keys(ROOM_SHORT_WORDS).sort(), Object.keys(ROOM_WORDS).sort());
  for (const [id, word] of Object.entries(ROOM_SHORT_WORDS)) assert.ok(word.length <= ROOM_WORDS[id].length, id);
  for (const id of Object.keys(ROOM_WORDS)) {
    const rows = historyRows([round('hi', { state: id })], DATA.events);
    assert.equal(rows[0].stateId, id);
    const html = historyListHtml(rows);
    assert.ok(html.includes('>' + ROOM_WORDS[id] + '</span><span class="hist-word-short">' + ROOM_SHORT_WORDS[id] + '<'), id);
  }
  assert.equal(historyRows([round('hi', { state: 'odd' })], DATA.events)[0].stateId, 'setup', 'an unknown state reads as not started');
});

test('day labels and groups', () => {
  assert.equal(dayLabel('2026-11-30'), 'Mon, Nov 30, 2026');
  assert.equal(dayLabel('2027-01-01'), 'Fri, Jan 1, 2027');
  assert.equal(dayLabel('not a day'), 'not a day');
  const g = historyGroups([{ date: 'b' }, { date: 'b' }, { date: 'a' }]);
  assert.deepEqual(g.map((x) => [x.day, x.rows.length]), [['b', 2], ['a', 1]]);
  assert.equal(rowTitle({ event: 'HI', round: '' }), 'HI · Untitled round');
  assert.equal(roundCount(1), '1 round');
  assert.equal(roundCount(8), '8 rounds');
});

test('the title row: count, Filter chip and Export; a set filter is a solid chip with its value and a ×', () => {
  const rooms = [round('hi'), round('oo', { tournament: 'Lakeside' })];
  const rows = historyRows(rooms, DATA.events);
  const html = historyHtml(rows, {});
  assert.match(html, /id="hist-count" role="status">2 rounds</);
  assert.match(html, /<button class="chip hist-filter" type="button" id="hist-filter" aria-haspopup="dialog">Filter<\/button>/);
  assert.match(html, /id="hist-export" aria-haspopup="dialog">Export<\/button>/);
  assert.match(html, /<p class="hist-season"><a href="#\/season">My season<\/a><\/p>/, 'My season stays a quiet text link');
  assert.match(html, /<div class="hist-wrap" id="hist-table"><div class="hist-list">/, 'the density seed selector holds the list');
  assert.doesNotMatch(html, /<select|type="checkbox"|id="hist-tsv"|id="hist-csv"/, 'no export or filter controls above the data');
  const f = { eventId: 'hi', tournament: 'Northfield' };
  assert.equal(filterLabel(f, filterChoices(rows)), 'HI · Northfield');
  const set = historyHtml(rows, f);
  assert.match(set, /class="chip hist-filter is-set"[^>]*aria-label="Filter: HI · Northfield">HI · Northfield<\/button><button class="hist-chip-x"[^>]*data-clear aria-label="Clear filter">/);
  assert.match(set, /role="status">1 round</);
  assert.equal(filterChipHtml(''), '<button class="chip hist-filter" type="button" id="hist-filter" aria-haspopup="dialog">Filter</button>');
});

test('empty states: no tools with no rounds; "No rounds match" with a Clear filter and no Export', () => {
  const none = historyHtml([], {});
  assert.match(none, /No rounds yet\./);
  assert.doesNotMatch(none, /hist-filter|hist-export|Clear filter/);
  const rows = historyRows([round('hi')], DATA.events);
  const miss = historyHtml(rows, { tournament: 'Gone' });
  assert.match(miss, />No rounds match\.<\/span> <button class="b quiet hist-clear-link" type="button" data-clear>Clear filter<\/button>/);
  assert.doesNotMatch(miss, /id="hist-export"/, 'nothing to export: no Export');
  assert.match(miss, /id="hist-filter"/, 'the chip stays so the filter can change');
});

test('the table (820 px and up) keeps the columns and has one control per row', () => {
  const rows = historyRows([round('hi'), round('oo')], DATA.events);
  const html = historyTableHtml(rows, historyColumns(rows, {}));
  for (const tr of html.split('<tr data-id=').slice(1)) {
    assert.equal((tr.match(/<a /g) || []).length, 1, 'only the round link');
    assert.doesNotMatch(tr, /<button/);
  }
  assert.doesNotMatch(html, /#\/type\//, 'the event is text, not a second link');
});

test('the Filter sheet: two selects with the choices, and a live "Show N rounds"', () => {
  const rows = historyRows([round('hi'), round('oo', { tournament: 'Lakeside' })], DATA.events);
  const body = filterSheetHtml({ eventId: 'oo', tournament: '' }, filterChoices(rows));
  assert.match(body, /<select id="hist-event"><option value="">All events<\/option>.*<option value="oo" selected>Original Oratory<\/option>/);
  assert.match(body, /<select id="hist-tour"><option value="" selected>All tournaments<\/option><option value="Northfield">Northfield<\/option><option value="Lakeside">Lakeside<\/option>/);
  assert.equal(showLabel(filterRows(rows, { eventId: 'oo' }).length), 'Show 1 round');
  assert.equal(showLabel(rows.length), 'Show 2 rounds');
  const src = read('./js/history-screen.js');
  assert.match(src, /openSheet\(\{\s*title: 'Filter'/);
  assert.match(src, />Clear<\/button>/);
  assert.match(src, /class="b primary" type="button" id="hist-show"/);
});

test('the Export sheet: TSV or CSV, the names switch always starts off, and one primary that follows the choice', () => {
  for (const kind of ['tsv', 'csv']) {
    const body = exportSheetHtml(kind);
    assert.match(body, new RegExp('<div class="seg">.*value="' + kind + '" checked'));
    assert.equal((body.match(/ checked/g) || []).length, 1, 'only the kind is checked; the switch is off');
    assert.match(body, /<input type="checkbox" role="switch" id="hist-private" aria-describedby="hist-private-help"> Include names and comments/);
    assert.match(body, /<p class="field-help" id="hist-private-help">Codes only, unless you turn this on\.<\/p>/);
  }
  assert.match(exportGoHtml('tsv'), /Copy as TSV$/);
  assert.match(exportGoHtml('csv'), /Download CSV$/);
  // Only the TSV/CSV choice is kept, in try/catch storage.
  const mem = new Map();
  const st = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, v) };
  assert.equal(readExportKind(st), 'tsv');
  assert.equal(saveExportKind(st, 'csv'), true);
  assert.equal(readExportKind(st), 'csv');
  assert.deepEqual([...mem.keys()], [EXPORT_KIND_KEY]);
  assert.match(EXPORT_KIND_KEY, /^tabulaEvents\./, '"Clear this device" removes it');
  const broken = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  assert.equal(readExportKind(broken), 'tsv');
  assert.equal(saveExportKind(broken, 'csv'), false);
  assert.equal(readExportKind(null), 'tsv');
  const src = read('./js/history-screen.js');
  assert.doesNotMatch(src, /setItem\([^)]*private|hist-private[^\n]*save/i, 'the names switch is never saved');
});

test('the export text formats did not change', () => {
  const r = round('hi', { state: 'done', ranksCopiedAt: 1 });
  const t = exportTable([r], DATA.events, [r.id]);
  assert.deepEqual(t[0], ['Date', 'Tournament', 'Round', 'Flight', 'Level', 'Event', 'State', 'Order', 'Code', 'Status', 'Rank']);
  assert.equal(t.length, 3);
  assert.doesNotMatch(toTSV(t) + toCSV(t), /Pat Example/, 'codes only by default');
  const named = exportTable([r], DATA.events, [r.id], { names: true, comments: true });
  assert.deepEqual(named[0].slice(-2), ['Name', 'Comment']);
});

test('Delete is the last item of the round\'s Room options menu, in a group of its own, in body colour', () => {
  const items = roomMenuItems({ narrow: true, speakerOn: true, aboutHref: '#/type/hi', canDelete: true });
  const last = items[items.length - 1];
  assert.equal(last.id, 'delete');
  assert.equal(last.label, 'Delete round');
  assert.ok(!last.danger, 'no error colour');
  const groups = menuGroups(items);
  assert.deepEqual(groups[groups.length - 1].map((i) => i.id), ['delete'], 'set apart after a separator');
  assert.ok(!roomMenuItems({ speakerOn: true, aboutHref: 'x' }).some((i) => i.id === 'delete'), 'no Delete without a way to delete');
  const src = read('./js/room-screen.js');
  assert.match(src, /delete: \(\) => \{ const id = roomId; if \(id\) env\.deleteRound\(id, \(\) => location\.replace\(routeHash\('history'\)\)\); \}/);
  assert.match(src, /canDelete: typeof env\.deleteRound === 'function'/);
});

test('history.css: a list under 820 px, the table from 820 px, 56 px rows, dividers, no stripes; one link in the page', () => {
  const css = read('./js/history.css');
  assert.match(css, /\.hist-table \{ display: none;/);
  assert.match(css, /@media \(min-width: 820px\) \{[\s\S]*?\.hist-list \{ display: none; \}\s*\.hist-table \{ display: table; \}/);
  assert.match(css, /\.hist-row \{[^}]*min-height: 56px;/);
  assert.match(css, /\.hist-rows li \+ li \{ border-top: 1px solid var\(--border\); \}/);
  assert.doesNotMatch(css, /nth-child|nth-of-type/, 'no striped rows');
  // A long filter value is cut with an ellipsis inside the chip; the toolbar never pushes the page sideways.
  assert.match(css, /\.hist-bar \{[^}]*min-width: 0; max-width: 100%;/);
  assert.match(css, /\.hist-bar \.hist-filter\.is-set \{ display: block; flex: 0 1 auto; min-width: 0;[^}]*text-overflow: ellipsis;/);
  assert.match(css, /@media \(max-width: 359px\) \{\s*\.hist-word-long \{ display: none; \}\s*\.hist-word-short \{ display: inline; \}/);
  assert.equal((read('./index.html').match(/<link rel="stylesheet" href="js\/history\.css">/g) || []).length, 1);
  assert.doesNotMatch(read('./app.css'), /\.hist-/, 'the History rules live in one file');
  assert.match(read('./density-seed.mjs'), /ready: '#hist-table'/);
});
