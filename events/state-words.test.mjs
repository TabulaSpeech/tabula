// Why: two state machines named the same round state with different words on different screens; one word per state, held in state-words.js, keeps My day, History, the type page, the palette and Review saying the same thing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadEventData } from './js/data.js';
import { createRoom, ENABLED_EVENTS } from './js/room.js';
import { dayOf, roomRow, STATE_LABEL } from './js/rooms.js';
import { CARD_WORDS, ROOM_WORDS, RANKS_IN_WORD, roomWord, START_ROUND } from './js/state-words.js';
import { makeDay, makeCard, mydayModel, STATUS_WORDS } from './js/cards.js';
import { mydayHtml } from './js/myday-screen.js';
import { historyRows, historyColumns, exportTable } from './js/history.js';
import { historyTableHtml } from './js/history-screen.js';
import { typeHtml } from './js/type-screen.js';
import { paletteRows } from './js/palette.js';
import { statusText } from './js/ballot.js';
import { eventChoices } from './js/setup-screen.js';
import { searchCommands } from '../core/keys.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const DATA = await loadEventData(async (p) => JSON.parse(read(p)));
const NOW = new Date(2026, 10, 30, 14, 0, 0).getTime();
const DAY = makeDay({ date: dayOf(NOW), now: NOW - 3600000, makeId: () => 'd1' });
let n = 0;
const mk = (p) => p + 'sw' + (++n);
const room = (state, over) => Object.assign(createRoom({ event: DATA.events.get('hi'), profile: DATA.profiles.get('nsda-district'), entries: [{ code: 'A1' }, { code: 'B2' }], round: 'Round 1', tournament: 'Fall', now: NOW - 1800000, makeId: mk }), { state }, over || {});

// The ids each machine can hold (cards.js cardStatus; room.state from room.js, board.js, ballot.js markCopied).
const CARD_IDS = ['notStarted', 'judging', 'ranksIn', 'submitted', 'done', 'cancelled'];
const ROOM_IDS = ['setup', 'judging', 'ranking', 'review', 'done'];

test('every state id has exactly one word, and the same word never names two meanings', () => {
  assert.deepEqual(Object.keys(CARD_WORDS), CARD_IDS);
  assert.deepEqual(Object.keys(ROOM_WORDS), ROOM_IDS);
  for (const [id, w] of Object.entries(CARD_WORDS).concat(Object.entries(ROOM_WORDS))) assert.ok(typeof w === 'string' && w.trim() === w && w.length > 0, id);
  assert.equal(new Set(Object.values(CARD_WORDS)).size, CARD_IDS.length, 'one word per card status');
  assert.equal(new Set(Object.values(ROOM_WORDS)).size, ROOM_IDS.length, 'one word per room stage');
  // A word both machines use must mean the same thing: only "not started" and "ranks copied, comments open" are shared.
  const shared = Object.values(CARD_WORDS).filter((w) => Object.values(ROOM_WORDS).includes(w)).sort();
  assert.deepEqual(shared, ['Not started', RANKS_IN_WORD].sort());
  assert.equal(CARD_WORDS.ranksIn, ROOM_WORDS.review);
  assert.equal(CARD_WORDS.notStarted, ROOM_WORDS.setup);
  // The saved words stay.
  assert.equal(CARD_WORDS.ranksIn, 'Ranks copied (comments open)');
  assert.equal(CARD_WORDS.submitted, 'Submitted');
  // The old maps are the new words, not copies that can drift.
  assert.equal(STATUS_WORDS, CARD_WORDS);
  assert.equal(STATE_LABEL, ROOM_WORDS);
});

test('old saved data keeps working: ids are read, a missing or unknown state reads as not started', () => {
  assert.equal(roomWord('setup'), 'Not started');
  assert.equal(roomWord(undefined), 'Not started');
  assert.equal(roomWord('someOldState'), 'Not started');
  assert.equal(roomWord('toString'), 'Not started', 'an object key is not a state');
  assert.equal(roomRow({ id: 'x', eventId: 'hi', entries: [] }, DATA.events).state, 'Not started');
});

test('My day shows the card word from state-words.js', () => {
  const card = (over) => Object.assign(makeCard({ day: DAY, event: DATA.events.get('hi'), round: 'Round 1', now: NOW - 1000, makeId: mk }), over || {});
  const judging = room('judging');
  const copied = room('review', { ranksCopiedAt: NOW - 500 });
  const cards = [card(), card({ roundId: judging.id }), card({ roundId: copied.id }), card({ status: 'cancelled', cancelledAt: NOW - 10 })];
  const m = mydayModel({ day: DAY, cards, rounds: [judging, copied], now: NOW });
  const html = mydayHtml(m, DAY, DATA.events, NOW, []);
  for (const id of ['notStarted', 'judging', 'ranksIn', 'cancelled']) assert.ok(html.includes('>' + CARD_WORDS[id] + '<'), id + ' shows ' + CARD_WORDS[id]);
});

test('History shows the room word from state-words.js, and the CSV/TSV export uses the same word', () => {
  const rooms = ROOM_IDS.filter((s) => s !== 'setup').map((s) => room(s, s === 'review' || s === 'done' ? { ranksCopiedAt: NOW - 100 } : {}));
  const rows = historyRows(rooms, DATA.events);
  const html = historyTableHtml(rows, historyColumns(rows, {}));
  for (const s of ['judging', 'ranking', 'review', 'done']) assert.ok(html.includes('</svg>' + ROOM_WORDS[s] + '</span>'), s + ' shows ' + ROOM_WORDS[s] + ' with its icon');
  assert.doesNotMatch(html, />Comments open</, 'the review word already says comments are open');
  const table = exportTable(rooms, DATA.events, rooms.map((r) => r.id));
  const col = table[0].indexOf('State');
  assert.deepEqual([...new Set(table.slice(1).map((row) => row[col]))].sort(), ['judging', 'ranking', 'review', 'done'].map((s) => ROOM_WORDS[s]).sort());
});

test('the type page shows the room word and the one start verb', () => {
  const html = typeHtml(DATA, 'hi', [room('ranking'), room('done')]);
  assert.ok(html.includes(' · ' + ROOM_WORDS.ranking + '</span>'));
  assert.ok(html.includes(' · ' + ROOM_WORDS.done + '</span>'));
  assert.ok(html.includes('</svg>' + START_ROUND + '</a>'));
  assert.doesNotMatch(html, /New round/);
});

test('the palette has "Start a round" and no "New round"; its hints use the room word; old words still find the rows', () => {
  const r = room('judging');
  const rows = paletteRows({ events: DATA.events, choices: eventChoices(DATA), rooms: [r], undo: '' });
  assert.ok(!rows.some((x) => /New round/.test(x.label) || /^New .* round$/.test(x.label)), 'no "New round" row');
  assert.ok(!rows.some((x) => x.hash === '#/new'), 'the bare #/new row is merged into Start a round');
  assert.equal(rows.filter((x) => x.label === START_ROUND).length, 1);
  assert.equal(rows.find((x) => x.label === START_ROUND).hash, '#/pick');
  for (const id of ENABLED_EVENTS) assert.ok(rows.some((x) => x.hash === '#/new/' + id && x.label.startsWith(START_ROUND + ': ')), id);
  assert.match(rows.find((x) => x.id === 'open-' + r.id).hint, new RegExp(ROOM_WORDS.judging + '$'));
  assert.equal(searchCommands('new round', rows)[0].label, START_ROUND);
});

test('Review uses the shared words for the copied stages', () => {
  assert.equal(statusText(room('review', { ranksCopiedAt: 1 })), RANKS_IN_WORD);
  assert.equal(statusText(room('done', { ranksCopiedAt: 1 })), ROOM_WORDS.done);
});
