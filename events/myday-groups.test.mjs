// Why: if My day stops grouping by tournament or the backup chip rules drift, judges lose the round list layout or the one prompt that saves their data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadEventData } from './js/data.js';
import { createRoom } from './js/room.js';
import { dayOf } from './js/rooms.js';
import { makeDay, makeCard, mydayModel, upNextItem } from './js/cards.js';
import { mydayHtml, mydayGroups, itemView, rowMenuItems, OTHER_ROUNDS } from './js/myday-screen.js';
import { backupChipDue, bannerDue, backupChipHtml, backupSheetText, backupSheetFootHtml, MAY_CLEAR_TEXT, DEVICE_ONLY_TEXT } from './js/install-sheet.js';
import { CARD_WORDS, CARD_SHORT_WORDS } from './js/state-words.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const DATA = await loadEventData(async (p) => JSON.parse(read(p)));
const NOW = new Date(2026, 10, 30, 14, 0, 0).getTime();
const TODAY = dayOf(NOW);
let n = 0;
const mk = (p) => p + 'mg' + (++n);
const DAY = Object.assign(makeDay({ date: TODAY, now: NOW - 3600000, makeId: () => 'd1' }), { tournament: 'Fall Classic' });
const card = (eventId, over) => Object.assign(makeCard({ day: DAY, event: DATA.events.get(eventId), tournament: 'Fall Classic', round: 'Round 1', now: NOW - 1000 + (n++), makeId: mk }), over || {});
function round(eventId, over) {
  const r = createRoom({ event: DATA.events.get(eventId), profile: DATA.profiles.get('nsda-district'), entries: [{ code: 'A1' }, { code: 'B2' }], round: 'Round 1', now: NOW - 1800000, makeId: mk });
  return Object.assign(r, over || {});
}
// A busy one-tournament day: one round judging (Up next), one copied, two later.
function busyDay(more, moreRounds) {
  const judging = round('hi', { state: 'judging' }), copied = round('oo', { state: 'review', ranksCopiedAt: NOW - 500 });
  const cards = [card('hi', { roundId: judging.id }), card('oo', { roundId: copied.id, roomLabel: '214' }), card('di', { round: 'Round 2' }), card('duo', { round: 'Round 3', level: 'elim' }), ...(more || [])];
  return mydayModel({ day: DAY, cards, rounds: [judging, copied, ...(moreRounds || [])], now: NOW });
}
const rowsOf = (html) => [...html.matchAll(/<li class="md-row"[^>]*aria-label="([^"]+)">([\s\S]*?)<\/li>/g)];
const outsideNext = (html) => html.slice(0, html.indexOf('<section class="md-next"')) + html.slice(html.indexOf('</section>', html.indexOf('<section class="md-next"')));

test('groups: Up next is left out, one group per tournament in model order, "Other rounds" last', () => {
  const m = busyDay([card('hi', { tournament: '', round: 'Round 9' }), card('oo', { tournament: 'Spring Open', round: 'Round 4' })]);
  const next = upNextItem(m);
  const g = mydayGroups(m, next);
  assert.deepEqual(g.map((x) => x.name), ['Fall Classic', 'Spring Open', OTHER_ROUNDS]);
  assert.ok(!g.some((x) => x.items.includes(next)), 'Up next is not also a row');
  assert.equal(g.reduce((s, x) => s + x.items.length, 0), m.items.length - 1);
  // The model's order: its sections flattened (Now, Later today, ...).
  const order = m.sections.flatMap((s) => s.items).filter((it) => it !== next && it.card.tournament === 'Fall Classic');
  assert.deepEqual(g[0].items, order);
  // A round with no card yet takes its round's tournament.
  const lone = round('hi', { tournament: 'Room Only Cup', createdAt: NOW - 100 });
  const m2 = mydayModel({ day: DAY, cards: [card('di')], rounds: [lone], now: NOW });
  assert.ok(mydayGroups(m2, null).some((x) => x.name === 'Room Only Cup'));
});

test('a one-tournament day: one plain h2, no fold, the tournament named once outside Up next, not on the date line or the rows', () => {
  const m = busyDay();
  const html = mydayHtml(m, DAY, DATA.events, NOW, []);
  assert.equal((html.match(/<h2 id="md-g-\d+" class="md-grp-h">/g) || []).length, 1, 'one heading for the one tournament');
  assert.match(html, /<h2 id="md-g-0" class="md-grp-h">Fall Classic<\/h2>/);
  assert.doesNotMatch(html, /<details/, 'no fold with one group');
  assert.match(html, new RegExp('<span class="md-date">' + TODAY + '</span>'), 'the date line shows only the date');
  assert.equal(outsideNext(html).split('Fall Classic').length - 1, 1, 'named once, in the heading');
  for (const [, label, body] of rowsOf(html)) assert.doesNotMatch(body, /Fall Classic/, label + ': no tournament on the row');
  assert.doesNotMatch(html, /md-h-now|md-h-later|md-h-open|md-h-done/, 'the old section headings are gone');
  // With no rows to group the date line still names the day's tournament.
  const one = mydayModel({ day: DAY, cards: [card('hi')], rounds: [], now: NOW });
  assert.match(mydayHtml(one, DAY, DATA.events, NOW, []), /<span class="md-date">[^<]*· Fall Classic<\/span>/);
});

test('two or more tournaments: each group is an open fold with the heading in its summary; Congress stays last', () => {
  const m = busyDay([card('oo', { tournament: 'Spring Open', round: 'Round 4' })]);
  const html = mydayHtml(m, DAY, DATA.events, NOW, [{ id: 'ch1', label: 'House 1' }]);
  const folds = html.match(/<details class="fold md-fold" open><summary class="fold-row"><h2 id="md-g-\d+" class="md-grp-h">[^<]+<\/h2>/g) || [];
  assert.equal(folds.length, 2);
  assert.ok(html.indexOf('Spring Open') > html.indexOf('md-g-0'));
  assert.ok(html.indexOf('id="md-h-congress"') > html.lastIndexOf('md-grp'), 'Congress after the groups');
});

test('rows: a copied row has Mark submitted on line 1 and its status first on line 2; a judging row has neither', () => {
  const judging2 = round('di', { state: 'judging' });
  const m = busyDay([card('di', { roundId: judging2.id, round: 'Round 5' })], [judging2]);
  const html = mydayHtml(m, DAY, DATA.events, NOW, []);
  const rows = rowsOf(html);
  const copied = rows.find((x) => x[1].endsWith(CARD_WORDS.ranksIn));
  const line1 = (b) => b.slice(b.indexOf('<div class="md-row-1">'), b.indexOf('</div>'));
  const line2 = (b) => (b.includes('md-row-2') ? b.slice(b.indexOf('<div class="md-row-2">')) : '');
  assert.ok(copied, 'a copied row is drawn');
  assert.match(line1(copied[2]), /data-act="submit">Mark submitted<\/button><button[^>]*data-act="menu"/, 'Mark submitted, then ⋯, on line 1');
  assert.match(line2(copied[2]), /^<div class="md-row-2"><span class="md-pills"><span class="pill live">[\s\S]*?Ranks copied<\/span><\/span>/, 'status first on line 2');
  assert.match(line2(copied[2]), /Room 214/);
  const judging = rows.find((x) => x[1].endsWith(', ' + CARD_WORDS.judging));
  assert.ok(judging, 'a judging row is drawn (not Up next)');
  assert.doesNotMatch(judging[2], /data-act="submit"/, 'no Mark submitted on a judging row');
  assert.match(line1(judging[2]), /Judging<\/span><\/span><button[^>]*data-act="menu"/, 'its status stays on line 1');
  // No facts, no line 2.
  const later = rows.find((x) => x[1] === 'DI Round 2, ' + CARD_WORDS.notStarted);
  assert.doesNotMatch(later[2], /md-row-2/);
  const elim = rows.find((x) => x[1].startsWith('DUO Round 3'));
  assert.match(line2(elim[2]), /<span class="muted md-meta">Elim<\/span>/);
});

test('rows show the short status word as text and keep the long word in the row\'s accessible name; Up next keeps the long word', () => {
  assert.deepEqual(Object.keys(CARD_SHORT_WORDS), Object.keys(CARD_WORDS), 'a short word for each id');
  assert.equal(CARD_SHORT_WORDS.ranksIn, 'Ranks copied');
  for (const w of Object.values(CARD_SHORT_WORDS)) assert.ok(w.length <= 12, w + ' is short');
  const html = mydayHtml(busyDay(), DAY, DATA.events, NOW, []);
  const copied = rowsOf(html).find((x) => x[1].endsWith(CARD_WORDS.ranksIn));
  assert.ok(copied[2].includes('>' + CARD_SHORT_WORDS.ranksIn + '<'));
  assert.ok(!copied[2].includes('>' + CARD_WORDS.ranksIn + '<'), 'the long word is not on the row');
  const next = html.slice(html.indexOf('class="md-next-card"'), html.indexOf('</section>'));
  assert.ok(next.includes('>' + CARD_WORDS.judging + '<'));
});

test('rowMenuItems: Mark submitted (rows still judging), Change room, Cancel round last as the danger item', () => {
  const m = busyDay();
  const v = (st) => itemView(m.items.find((it) => it.status === st), DATA.events);
  assert.deepEqual(rowMenuItems(v('judging'), true).map((i) => i.value), ['submit', 'room', 'cancel']);
  assert.deepEqual(rowMenuItems(v('judging'), false).map((i) => i.value), ['room', 'cancel'], 'Up next passes false');
  assert.deepEqual(rowMenuItems(v('notStarted'), true).map((i) => i.value), ['room', 'cancel'], 'nothing to submit before judging');
  const items = rowMenuItems(v('judging'), true);
  assert.equal(items[items.length - 1].label, 'Cancel round');
  assert.equal(items[items.length - 1].danger, true);
  assert.ok(items.slice(0, -1).every((i) => !i.danger));
  assert.deepEqual(rowMenuItems(Object.assign(v('judging'), { canEdit: false }), true), [], 'a finished round has no menu');
});

test('the "⋯" click never reaches cardFor (which would save a card for a round with none); the hand-built menu is gone', () => {
  const src = read('./js/myday-screen.js');
  const click = src.slice(src.indexOf('function onClick(e)'), src.indexOf('async function act('));
  assert.ok(click.indexOf("if (b.dataset.act === 'menu') return;") >= 0);
  assert.ok(click.indexOf("if (b.dataset.act === 'menu') return;") < click.indexOf('act(li.dataset.item'), 'the early return comes first');
  assert.doesNotMatch(click, /= cardFor\(|\bcardFor\(li/, 'no card is made in the click handler');
  assert.doesNotMatch(src, /md-menu|menuFor|toggleMenu|menuHtml/);
  assert.match(src, /createMenu\(b, \{/);
  assert.match(src, /escLayer: env\.ui\.escLayer, align: 'end'/);
  assert.match(src, /function draw\(focusKey\) \{\n    dropMenus\(\);/, 'menus are destroyed before each redraw');
  assert.match(src, /hide\(\) \{[\s\S]*?dropMenus\(\);[\s\S]*?\n    \},/, 'and on hide');
});

test('backupChipDue keeps the may-clear rule, adds "rounds saved, no backup yet", and hides for the day after Not today or a download', () => {
  const base = { kept: 'may-clear', standalone: false, dismissedDay: null, now: NOW, hasWork: false, lastBackupAt: null };
  assert.equal(backupChipDue(base), true, 'the browser may clear');
  assert.equal(backupChipDue({ ...base, standalone: true }), false, 'an installed app keeps its data');
  assert.equal(backupChipDue({ ...base, kept: 'unknown' }), false, 'no warning without a real answer');
  for (const k of ['may-clear', 'kept', 'unknown']) for (const s of [true, false]) {
    const c = { ...base, kept: k, standalone: s };
    assert.equal(backupChipDue(c), bannerDue(c), 'with no saved rounds it is the banner rule: ' + k + ' ' + s);
  }
  const work = { ...base, kept: 'kept', hasWork: true };
  assert.equal(backupChipDue(work), true, 'rounds saved and never backed up');
  assert.equal(backupChipDue({ ...work, lastBackupAt: NOW - 60e3 }), false, 'a backup was made');
  assert.equal(backupChipDue({ ...work, hasWork: false }), false, 'nothing saved yet');
  // "Not today" and a download from the sheet both save today's date under KEEP_BANNER_KEY.
  assert.equal(backupChipDue({ ...base, dismissedDay: TODAY }), false);
  assert.equal(backupChipDue({ ...work, dismissedDay: TODAY }), false);
  assert.equal(backupChipDue({ ...work, dismissedDay: dayOf(NOW - 86400e3) }), true, 'back the next day');
});

test('the chip is one neutral outline button with words; the sheet has one sentence and up to three buttons', () => {
  const chip = backupChipHtml();
  assert.match(chip, /^<button class="b small md-chip" type="button" id="md-backup-chip">Back up rounds<\/button>$/);
  assert.doesNotMatch(chip, /caution|warn|err|primary|<svg/, 'no tint, not icon-only');
  assert.equal(backupSheetText(true), MAY_CLEAR_TEXT);
  assert.equal(backupSheetText(false), DEVICE_ONLY_TEXT);
  assert.equal(DEVICE_ONLY_TEXT, 'Your rounds are stored on this device only.');
  const foot = backupSheetFootHtml(true);
  assert.deepEqual([...foot.matchAll(/data-bk="(\w+)">([^<]+)</g)].map((x) => x[2]), ['Download a backup', 'How to keep it', 'Not today']);
  assert.equal((foot.match(/class="b primary"/g) || []).length, 1);
  // The chip hides while the end-of-day reminder shows.
  const m = busyDay();
  assert.match(mydayHtml(m, DAY, DATA.events, NOW, [], null, false, chip), /md-backup-chip/);
  const both = mydayHtml(m, DAY, DATA.events, NOW, [], null, true, chip);
  assert.match(both, /md-backup"/);
  assert.doesNotMatch(both, /md-backup-chip/);
  // The amber banner and its rules are gone.
  assert.doesNotMatch(read('./install.css'), /md-keep/);
  assert.doesNotMatch(read('./js/install-sheet.js') + read('./js/myday-screen.js'), /keepBannerHtml|md-keep/);
});

test('myday.css: short rows (line 1 never wraps, the title gives way with an ellipsis), sticky headings, linked once after install.css', () => {
  const css = read('./js/myday.css');
  assert.match(css, /\.md-grp \.md-row \{ display: block; min-width: 0; padding: var\(--s0\) var\(--s2\) var\(--s1\) var\(--s3\); scroll-margin-top: var\(--s7\); \}/);
  assert.doesNotMatch(css, /^\.md-row \{/m, 'the Congress rows keep the app.css row');
  assert.match(css, /\.md-row-1 \.md-submit, \.md-chip \{ min-height: 44px; \}/, '44 px targets on a phone');
  assert.match(css, /\.md-row-1 \{ display: flex; align-items: center;[^}]*\}/);
  assert.doesNotMatch(css.match(/\.md-row-1 \{[^}]*\}/)[0], /flex-wrap: wrap/);
  assert.match(css, /\.md-row-1 > \* \{ flex: none; \}/, 'Mark submitted and ⋯ never shrink');
  assert.match(css, /\.md-row-1 \.md-title \{ flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; \}/);
  assert.match(css, /\.md-row-2 \.pill \{ min-height: 20px; \}/);
  assert.match(css, /\.md-grp-h \{ position: sticky; top: 0; z-index: 1; background: var\(--canvas\);/);
  assert.match(css, /\.md-fold > \.fold-row \{ position: sticky; top: 0;/);
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b/i, 'colors come from the shared tokens');
  assert.doesNotMatch(css, /caution|nth-child|nth-of-type/, 'no tint on the chip, no stripes');
  const page = read('./index.html');
  assert.equal((page.match(/<link rel="stylesheet" href="js\/myday\.css">/g) || []).length, 1);
  assert.match(page, /<link rel="stylesheet" href="install\.css">\n<link rel="stylesheet" href="js\/myday\.css">/);
  assert.match(read('./sw-files.js'), /"js\/myday\.css"/);
});

test('"Other rounds" is not a second tournament: no fold, and with no named group the date line keeps the day\'s tournament', () => {
  const m = busyDay([card('hi', { tournament: '', round: 'Round 9' })]);
  const html = mydayHtml(m, DAY, DATA.events, NOW, []);
  assert.equal((html.match(/class="md-grp-h"/g) || []).length, 2, 'Fall Classic and Other rounds');
  assert.doesNotMatch(html, /<details/, 'one tournament plus "Other rounds": no fold');
  const bare = mydayModel({ day: DAY, cards: [card('hi', { tournament: '' }), card('di', { tournament: '', round: 'Round 2' })], rounds: [], now: NOW });
  const page = mydayHtml(bare, DAY, DATA.events, NOW, []);
  assert.match(page, /class="md-grp-h">Other rounds</);
  assert.match(page, /<span class="md-date">[^<]*· Fall Classic<\/span>/, 'the day\'s tournament stays on the date line');
});

test('Congress rows keep the app.css row: the grouped-row rules never reach them', () => {
  const html = mydayHtml(busyDay(), DAY, DATA.events, NOW, [{ id: 'ch1', label: 'House 1' }]);
  const cong = html.slice(html.indexOf('id="md-h-congress"'));
  assert.doesNotMatch(cong, /md-grp|md-row-1/);
  for (const rule of read('./js/myday.css').match(/^[^/@\s][^{]*\{/gm)) assert.ok(!/(^|,\s*)\.md-row[\s{]/.test(rule), 'a bare .md-row rule: ' + rule);
});

