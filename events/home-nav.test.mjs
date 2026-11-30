// Tests for the "Home and navigation" design build (docs/design/EVENTS-DESIGN-REVIEW.md §2.1–§2.3, §2.11–§2.15, §3
// items 4, 9 and 10, §4 OD2 and OD3, §5 bugs 2, 3, 4, 7 and 9). Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { loadEventData } from './js/data.js';
import { createRoom } from './js/room.js';
import { dayOf } from './js/rooms.js';
import { makeDay, makeCard, cardStatus, mydayModel, duePill, roomText, upNextItem, withStandby } from './js/cards.js';
import { mydayHtml, itemView } from './js/myday-screen.js';
import { setupHtml, previewHtml, eventChoices } from './js/setup-screen.js';
import { parseRoom } from './js/parse.js';
import { paletteRows, GROUP_ORDER } from './js/palette.js';
import { historyRows, historyColumns } from './js/history.js';
import { historyTableHtml } from './js/history-screen.js';
import { pickerListHtml } from './js/picker-screen.js';
import { pickerRows, pickerSections } from './js/picker.js';
import { setupHtml as chamberSetupHtml } from './congress/chamber-screen.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const DATA = await loadEventData(async (p) => JSON.parse(read(p)));
const NOW = new Date(2026, 10, 24, 14, 0, 0).getTime();
let n = 0;
const mk = (p) => p + 'hn' + (++n);
const DAY = makeDay({ date: dayOf(NOW), now: NOW - 3600000, makeId: () => 'd1' });
const card = (eventId, over) => Object.assign(makeCard({ day: DAY, event: DATA.events.get(eventId), round: 'Round 1', now: NOW - 1000, makeId: mk }), over || {});
function round(eventId, profileId, over) {
  const r = createRoom({ event: DATA.events.get(eventId), profile: DATA.profiles.get(profileId), entries: [{ code: 'A1' }, { code: 'B2' }], round: 'Round 1', now: NOW - 1800000, makeId: mk });
  return Object.assign(r, over || {});
}

// ---------- bug 9: a copied round must not say "Judging" ----------

// Why: a judge who sees "Judging" on a round they already copied goes back into it, or thinks the ballot never left;
// a copied round must read as copied, whatever an old card or an old record says.
test('bug 9: a copied round is never "Judging", even when its card says judging', () => {
  const said = card('oo', { status: 'judging' });
  const copied = round('oo', 'rate-only', { state: 'done', copiedAt: NOW - 60000, ranksCopiedAt: NOW - 120000 });
  assert.notEqual(cardStatus(said, copied), 'judging', 'copied with the ranks mark');
  const oldCopied = round('oo', 'rate-only', { state: 'done', copiedAt: NOW - 60000 }); // copied before ranksCopiedAt existed (E8)
  assert.notEqual(cardStatus(said, oldCopied), 'judging', 'copied, from a record with no ranks mark');
});

// ---------- My day: "Up next", compact rows, the "⋯" menu, ranks due in words, the room as typed ----------
function spoken(r, stop) {
  return Object.assign({}, r, { entries: r.entries.map((e) => Object.assign({}, e, { status: 'done', timing: Object.assign({}, e.timing, { usedMs: 60000, runs: [{ kind: 'speech', startedAt: stop - 120000, stoppedAt: stop }] }) })) });
}

// Why: a judge typed "Room 214"; "Room Room 214" looks broken and makes them doubt the room they are walking to.
test('bug 3: the room shows as typed, with "Room" added only to a bare number', () => {
  assert.equal(roomText('Room 214'), 'Room 214');
  assert.equal(roomText('214'), 'Room 214');
  assert.equal(roomText(' 12b '), 'Room 12b');
  assert.equal(roomText('Library'), 'Library');
  assert.equal(roomText(''), '');
  assert.equal(roomText(null), '');
  const v = itemView({ card: card('hi', { roomLabel: 'Room 214' }), round: null, status: 'notStarted', word: 'Not started', due: null }, DATA.events);
  assert.doesNotMatch(v.meta, /Room Room/);
  assert.match(v.meta, /Room 214/);
});

// Why: "Ranks due in 1:39" read as code, and as 1 hour 39 or 1 minute 39; a late ballot must look late in words, not
// only in a color.
test('ranks due is a pill in words: minutes, caution at 2 minutes, then late', () => {
  assert.deepEqual(duePill(NOW + 7 * 60000 + 20000, NOW), { text: 'Ranks due in 8 min', tone: '' });
  assert.deepEqual(duePill(NOW + 3 * 60000, NOW), { text: 'Ranks due in 3 min', tone: '' });
  assert.deepEqual(duePill(NOW + 2 * 60000, NOW), { text: 'Ranks due in 2 min', tone: 'caution' });
  assert.deepEqual(duePill(NOW + 10000, NOW), { text: 'Ranks due in 1 min', tone: 'caution' });
  assert.deepEqual(duePill(NOW - 20000, NOW), { text: 'Ranks due now', tone: 'late' });
  assert.deepEqual(duePill(NOW - 3 * 60000 - 5000, NOW), { text: 'Ranks 3 min late', tone: 'late' });
  assert.equal(duePill(null, NOW), null);
  for (const p of [duePill(NOW + 60000, NOW), duePill(NOW - 600000, NOW)]) assert.doesNotMatch(p.text, /\d:\d/, 'no clock digits');
});

// Why: with three flights the home must answer "which room now?" in one glance; the round being judged wins over a
// later one, and with nothing being judged the next round to start is the one to show.
test('Up next is the round being judged, else a copied one, else the first later round', () => {
  const r1 = round('hi', 'nsda-district'), r2 = round('oo', 'nsda-district', { ranksCopiedAt: 5, state: 'review' });
  const judging = card('hi', { roundId: r1.id }), copied = card('oo', { roundId: r2.id, createdAt: NOW - 5000 }), later = card('di');
  const m = mydayModel({ day: DAY, cards: [copied, judging, later], rounds: [r1, r2], now: NOW });
  assert.equal(upNextItem(m).card.id, judging.id);
  const m2 = mydayModel({ day: DAY, cards: [copied, later], rounds: [r2], now: NOW });
  assert.equal(upNextItem(m2).card.id, copied.id);
  const m3 = mydayModel({ day: DAY, cards: [later, card('hi', { createdAt: NOW })], rounds: [], now: NOW });
  assert.equal(upNextItem(m3).card.id, later.id);
  assert.equal(upNextItem(mydayModel({ day: DAY, cards: [], rounds: [], now: NOW })), null);
});

// Why: the Up next card must be the one big target with one primary button, and it must not also show again as a row,
// or the judge sees two copies of one round and wonders which is real.
test('My day draws one Up next card with one primary step, and the other rounds as compact rows', () => {
  const r1 = round('hi', 'nsda-district', { entries: round('hi', 'nsda-district').entries.map((e, i) => Object.assign({}, e, { status: i === 0 ? 'done' : 'waiting' })) });
  const judging = card('hi', { roundId: r1.id, roomLabel: '214' }), later = card('di', { round: 'Round 3' });
  const m = mydayModel({ day: DAY, cards: [judging, later], rounds: [r1], now: NOW });
  const html = mydayHtml(m, DAY, DATA.events, NOW, []);
  assert.equal((html.match(/class="md-next-card"/g) || []).length, 1);
  assert.equal((html.match(/data-item="c:/g) || []).length, 2, 'each round once: the card, and one row');
  assert.match(html, /class="b primary md-go" href="#\/round\/[^"]+">Continue</);
  assert.equal((html.match(/class="b primary/g) || []).length, 1, 'one primary button on the screen');
  assert.match(html, /1 of 2 done/);
  assert.match(html, /Room 214/);
  assert.match(html, /class="md-row"[^>]*>[\s\S]*?href="#\/start\/c/, 'the later row opens its start');
});

// Why: "Cancel round" sat next to "Open" and was easy to tap by mistake on a phone; it must live behind "⋯", last.
test('Change room and Cancel round live in the "⋯" menu, closed until opened, with Cancel last', async () => {
  const { rowMenuItems } = await import('./js/myday-screen.js'); // CHANGED 2026-11-30: the menu is core/menu.js; its items are rowMenuItems
  const later = card('di');
  const m = mydayModel({ day: DAY, cards: [card('hi'), later], rounds: [], now: NOW });
  const shut = mydayHtml(m, DAY, DATA.events, NOW, []);
  assert.doesNotMatch(shut, /data-act="cancel"|data-act="room"|Change room|Cancel round/, 'no rare step on the page: the menu is made only when opened');
  // CHANGED 2026-11-30: core/menu.js sets aria-haspopup and aria-expanded on the button when it takes it over. Old line:
  //   assert.match(shut, /data-act="menu" aria-expanded="false" aria-label="More for DI Round 1"><svg class="i i-20" aria-hidden="true" focusable="false"><use href="#i-ellipsis"\/><\/svg></);
  assert.match(shut, /data-act="menu" aria-label="More for DI Round 1"><svg class="i i-20" aria-hidden="true" focusable="false"><use href="#i-ellipsis"\/><\/svg></);
  const items = rowMenuItems(itemView(m.items.find((it) => it.card.id === later.id), DATA.events), true);
  assert.deepEqual(items.map((i) => i.label), ['Change room', 'Cancel round'], 'a round not started: no Mark submitted; Cancel is the last item');
  assert.equal(items[items.length - 1].danger, true, 'Cancel sits apart as the danger item');
  const done = mydayModel({ day: withStandby(DAY, false, NOW), cards: [card('hi', { status: 'cancelled' })], rounds: [], now: NOW });
  assert.doesNotMatch(mydayHtml(done, DAY, DATA.events, NOW, []), /data-act="menu"/, 'a cancelled round has nothing to change');
});

// Why: the countdown pill is what tells a judge their ballot is late; it must show on the round being judged.
test('the ranks-due pill shows on Up next once every speaker has spoken', () => {
  const r = spoken(round('hi', 'nsda-district'), NOW - 60000);
  const m = mydayModel({ day: DAY, cards: [card('hi', { roundId: r.id })], rounds: [r], now: NOW, ranksDueMin: 10 });
  assert.match(mydayHtml(m, DAY, DATA.events, NOW, []), /<span class="pill md-due" data-due="\d+">Ranks due in 9 min<\/span>/);
});

// ---------- OD3 A: the green Speech Events mark, in the header only ----------

// Why: OD3 allows the brand green in one place only; if it leaked into a button, pill or outline, color would start to
// carry meaning in the chrome. Brand color is a logo, never a signal (DESIGN.md).
test('OD3: the header shows the green mark next to the name, and the greens appear nowhere else in the app', () => {
  const html = read('index.html');
  const bar = html.slice(html.indexOf('<header class="bar">'), html.indexOf('</header>'));
  assert.match(bar, /<a class="brand" href="#\/"><svg class="brand-mark"[^>]*aria-hidden="true"[^>]*>[\s\S]*fill="#1e7a55"[\s\S]*fill="#5ec796"[\s\S]*fill="currentColor"[\s\S]*<\/svg><span>Tabula Speech Events<\/span><\/a>/);
  const outside = html.replace(bar, '');
  assert.doesNotMatch(outside, /#1e7a55|#5ec796/i, 'no green outside the header');
  const files = ['app.css', 'congress/congress.css', ...readdirSync(new URL('./js/', import.meta.url)).filter((f) => f.endsWith('.js')).map((f) => 'js/' + f),
    ...readdirSync(new URL('./congress/', import.meta.url)).filter((f) => f.endsWith('.js')).map((f) => 'congress/' + f)];
  for (const f of files) assert.doesNotMatch(read(f), /#1e7a55|#5ec796/i, f + ' uses no brand green');
});

// ---------- setup: live preview beside the paste box, rare fields under a disclosure ----------

// Why: the judge must see each parsed entry and the doubtful lines while pasting, before the round starts; a parse
// mistake found after the first speaker is a wrong ballot.
test('setup: the preview counts the entries and the lines to check, and shows each name and title', () => {
  const p = parseRoom('Code\tName\tTitle\nA12\tAna Lee\tThe Raven\nB07\tBo Ng\tIf\n???');
  const html = previewHtml(p);
  assert.match(html, /<p class="muted pv-count">2 entries found( · \d+ to check)?<\/p>/);
  assert.match(html, /<span class="code">A12<\/span> <span class="pv-name">Ana Lee<\/span> <span class="muted pv-title">The Raven<\/span>/);
  const k = parseRoom('A12\nB07 C33 x').check.length;
  assert.ok(k > 0);
  assert.match(previewHtml(parseRoom('A12\nB07 C33 x')), new RegExp('<h3>Check these \\(' + k + '\\)</h3>'));
  assert.match(previewHtml(parseRoom('')), /Paste the room and each entry shows here/);
});

// Why: level, judges and panel note are rare; on the form's first screen they pushed the paste box below the fold.
test('setup: Level, Judges in the room and Panel note sit in a closed "Elim or panel?" disclosure, and the preview sits beside the paste box', () => {
  const html = setupHtml(DATA);
  // CHANGED 2026-11-24 because the owner approved EVENTS-COLOR-ICON-REVIEW.md (§5.4: the one fold style). Old line:
  //   const more = html.slice(html.indexOf('<details class="setup-more" id="setup-more">'), html.indexOf('</details>'));
  const more = html.slice(html.indexOf('<details class="setup-more fold" id="setup-more">'), html.indexOf('</details>'));
  // CHANGED 2026-11-24 because the owner approved EVENTS-COLOR-ICON-REVIEW.md (§5.4: a chevron row with the current value). Old line:
  //   assert.match(more, /<summary>Elim or panel\?<\/summary>/);
  // CHANGED 2026-11-30 because the setup fold now holds Rules and Flight too: it is "Round details", and its value names the rules first. Old line:
  //   assert.match(more, /<summary class="fold-row"><span class="fold-label">Elim or panel\?<\/span><span class="fold-value muted" id="setup-more-value">Prelim · Only me<\/span><svg class="i i-20" aria-hidden="true" focusable="false"><use href="#i-plus"\/><\/svg><svg class="i i-20" aria-hidden="true" focusable="false"><use href="#i-minus"\/><\/svg><\/summary>/);
  assert.match(more, /<summary class="fold-row"><span class="fold-label">Round details<\/span><span class="fold-value muted" id="setup-more-value">NSDA district rules · Prelim · Only me<\/span><svg class="i i-20" aria-hidden="true" focusable="false"><use href="#i-plus"\/><\/svg><svg class="i i-20" aria-hidden="true" focusable="false"><use href="#i-minus"\/><\/svg><\/summary>/);
  for (const id of ['setup-level', 'setup-panel', 'setup-panel-note']) assert.match(more, new RegExp('id="' + id + '"'), id + ' is in the disclosure');
  assert.doesNotMatch(more, /<details[^>]* open/, 'closed for a prelim');
  assert.match(html, /<div class="setup-paste-area">\s*<div class="setup-paste-col">[\s\S]*id="setup-paste"[\s\S]*<\/div>\s*<div class="preview" id="setup-preview"/);
});

// ---------- bug 4: the palette shows each group once ----------

// Why: "Go to" and "New" showed twice, so a judge scanning for a command read the list twice; the rounds of the day
// are the common pick, so they come first.
test('bug 4: palette groups each show once, in a fixed order with Rounds first, and a round row names its room and state', () => {
  const r = round('hi', 'nsda-district', { roomLabel: '214', state: 'ranking' });
  const rows = paletteRows({ events: DATA.events, choices: eventChoices(DATA), rooms: [r], undo: 'Undo: delete R1' });
  const runs = rows.map((x) => x.group).filter((g, i, a) => g !== a[i - 1]);
  assert.deepEqual(runs, GROUP_ORDER.filter((g) => runs.includes(g)), 'one run per group, in order');
  assert.deepEqual(runs, ['Undo', 'Rounds', 'Go to', 'New', 'Guide']);
  assert.ok(rows.some((x) => x.id === 'go-chambers' && x.group === 'Go to'));
  assert.equal(rows.find((x) => x.id === 'open-' + r.id).hint, 'Room 214 · Ranking');
});

// ---------- History: row menu, state pills ----------

// Why: "Delete" was the loudest word on every row; one slip on a phone deletes a ballot. It must sit behind "⋯".
// CHANGED 2026-11-30: Delete moved off the row into the round's Room options menu; the title said it sat in a row "⋯".
test('History: no Delete on the row, the state is a pill, and Comments open is a pill only when true', () => {
  const open = round('hi', 'nsda-district', { ranksCopiedAt: 1, state: 'review' }), done = round('oo', 'nsda-district', { state: 'done', ranksCopiedAt: 1 });
  const rows = historyRows([open, done], DATA.events);
  const cols = historyColumns(rows, {});
  assert.ok(!cols.some((c) => c.key === 'commentsOpen'), 'no Comments open column');
  const html = historyTableHtml(rows, cols);
  // CHANGED 2026-11-24 because the owner approved EVENTS-COLOR-ICON-REVIEW.md (§5.3: Lucide icons replace the text marks). Old line:
  //   assert.match(html, /<button class="iconbtn hist-more-btn" type="button" data-more aria-expanded="false" aria-label="More for HI Round 1 from [^"]+">⋯<\/button><div class="hist-menu" role="group" aria-label="[^"]+" hidden><button[^>]*data-del=/);
  // CHANGED 2026-11-30: Delete left the History row; it is the last item of the round's Room options menu
  // (history-list.test.mjs and room-menu.browser-test.mjs pin it there). Each row has one control. Old line:
  //   assert.match(html, /<button class="iconbtn hist-more-btn" type="button" data-more aria-expanded="false" aria-label="More for HI Round 1 from [^"]+"><svg class="i i-20" aria-hidden="true" focusable="false"><use href="#i-ellipsis"\/><\/svg><\/button><div class="hist-menu" role="group" aria-label="[^"]+" hidden><button[^>]*data-del=/);
  assert.doesNotMatch(html, /data-del=|data-more|hist-more-btn/, 'no Delete and no "⋯" on the row');
  // CHANGED 2026-11-30 because the architect approved one word per state (state-words.js): the review stage word is "Comments open", so no second caution pill doubles it. Old line:
  //   assert.equal((html.match(/>Comments open</g) || []).length, 1, 'only the open round has the pill');
  assert.equal((html.match(/>Comments open</g) || []).length, 1, 'only the state pill says it');
  assert.doesNotMatch(html, /pill caution">Comments open/, 'no second caution pill');
  const odd = historyRows([round('hi', 'nsda-district', { ranksCopiedAt: 1, state: 'ranking' })], DATA.events);
  assert.match(historyTableHtml(odd, historyColumns(odd, {})), /pill caution">Comments open</, 'open comments with another state word still get the pill');
  // CHANGED 2026-11-24 because the owner approved EVENTS-COLOR-ICON-REVIEW.md (D2-A status tints with words and icons; top 10 #4: no solid status pills). Old line:
  //   assert.match(html, /<span class="pill solid">Review<\/span> <span class="pill">Comments open<\/span>/);
  // CHANGED 2026-11-30 because the architect approved one word per state (state-words.js): Review is now "Comments open", one live pill with its icon. Old line:
  //   assert.match(html, /<span class="pill live"><svg class="i i-14" aria-hidden="true" focusable="false"><use href="#i-copy"\/><\/svg>Review<\/span> <span class="pill caution">Comments open<\/span>/);
  assert.match(html, /<span class="pill live"><svg class="i i-14" aria-hidden="true" focusable="false"><use href="#i-copy"\/><\/svg>Comments open<\/span><\/td>/);
  // CHANGED 2026-11-24 because the owner approved EVENTS-COLOR-ICON-REVIEW.md (D2-A status tints with words and icons; top 10 #4: no solid status pills). Old line:
  //   assert.match(html, /<span class="pill outline">Copied<\/span>/);
  // CHANGED 2026-11-30 because the architect approved one word per state (state-words.js): done is "All copied". Old line:
  //   assert.match(html, /<span class="pill ok"><svg class="i i-14" aria-hidden="true" focusable="false"><use href="#i-circle-check"\/><\/svg>Copied<\/span>/);
  assert.match(html, /<span class="pill ok"><svg class="i i-14" aria-hidden="true" focusable="false"><use href="#i-circle-check"\/><\/svg>All copied<\/span>/);
});

// ---------- picker: readable chips ----------

// Why: an italic "i" with no word did not tell a first-time parent it opens the Guide; all-caps mono chips read as code.
// CHANGED 2026-11-30: the per-row Guide button is removed on purpose (one target per row; the Guide stays on the type
// page and in the room's Room options menu), and the rule chips show only in search results. Old title:
//   'picker: each row has a "Guide" text button and plain grey chips, Congress too'
test('picker: no per-row Guide button; plain grey chips in search results; Congress shows a plain chip', () => {
  const html = pickerListHtml(pickerSections(pickerRows(DATA), [], 'humorous'));
  assert.doesNotMatch(html, />i<\/a>/);
  assert.doesNotMatch(html, /pk-guide/);
  // CHANGED 2026-11-24 because the owner approved EVENTS-COLOR-ICON-REVIEW.md (§5.3: Lucide icons replace the text marks). Old line:
  //   assert.match(html, /<a class="b small quiet pk-guide" href="#\/type\/hi" aria-label="Guide for Humorous Interpretation">Guide<\/a>/);
  // CHANGED 2026-11-30 (Guide button removed, see above). Old line:
  //   assert.match(html, /<a class="b small quiet pk-guide" href="#\/type\/hi" aria-label="Guide for Humorous Interpretation"><svg class="i i-16" aria-hidden="true" focusable="false"><use href="#i-book-open"\/><\/svg>Guide<\/a>/);
  // CHANGED 2026-11-24 because the owner approved EVENTS-COLOR-ICON-REVIEW.md (§6 Picker: no "Rank" chip on every card). Old line:
  //   assert.match(html, /<span class="pill outline pk-chip">Rank<\/span><span class="pill outline pk-chip">Title<\/span><span class="pill outline pk-chip">10:00<\/span>/);
  // CHANGED 2026-11-30: the time chip sits on the right of the row; the rule chips (here Title) sit under the line, in
  // search results only. Old line:
  //   assert.match(html, /<span class="pk-chips"><span class="pill outline pk-chip">Title<\/span><span class="pill outline pk-chip">10:00<\/span><\/span>/);
  assert.match(html, /<span class="pill outline pk-chip pk-time">10:00<\/span>/);
  assert.match(html, /<span class="pk-chips"><span class="pill outline pk-chip">Title<\/span><\/span>/);
  assert.doesNotMatch(html, /POINTS\/SPEECH|TIMER /);
  // CHANGED 2026-11-30: the Congress row is one line now (name, code, Beta chip); "Points per speech" is on its setup
  // screen. Old line:
  //   assert.match(html, /pk-chip">Points per speech</);
  assert.match(pickerListHtml(pickerSections(pickerRows(DATA), [], '')), /Congressional Debate <span class="muted pk-code">Congress<\/span><\/span>\s*<span class="pill outline pk-chip pk-time">Beta<\/span>/);
});

// ---------- bug 7: Congress setup layout ----------

// Why: radios above their words and a "Role" label with no control made the chamber form look broken and unclear.
test('bug 7: House or Senate is a segmented pair with each word on its option, and Role is one line with its space', () => {
  const html = chamberSetupHtml({});
  assert.match(html, /<label class="seg-opt"><input type="radio" name="cg-house" value="house" checked><span>House<\/span><\/label><label class="seg-opt"><input type="radio" name="cg-house" value="senate"><span>Senate<\/span><\/label>/);
  assert.match(html, /<p class="cg-role"><span class="cg-role-k">Role:<\/span> Scorer <span class="muted">\(parliamentarian tools come later\)<\/span><\/p>/);
  assert.doesNotMatch(html, /<span>Role<\/span>/, 'no label without a control');
});
