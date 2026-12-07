// Why: a no-show that vanishes from the copied ballot makes the judge's Tabroom ballot incomplete.
// Tests that a "No show" entry is on every output (Copy ranks, Copy all, the print sheet, Review) with no rank, after
// the ranked entries, and never blocks the rank checks (events/js/ballot.js, events/js/review-screen.js).
// Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadEventData } from './js/data.js';
import { createRoom, rosterAction, updateEntry } from './js/room.js';
import { openBoard, withRanks, withRating, withOrderSet } from './js/board.js';
import { setNotes } from './js/comments.js';
import { ranksBlock, ranksProblems, cards, checklist, markCopied, setComment, copyAllText, printModel } from './js/ballot.js';
import { ranksStageHtml, commentsStageHtml, cardHtml, nextCopy } from './js/review-screen.js';
import { printSheetHtml } from '../core/sheets.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const DATA = await loadEventData(async (p) => JSON.parse(read(p)));
const EXP = DATA.events.get('exp');
const prof = (id) => JSON.parse(JSON.stringify(DATA.profiles.get(id)));
const idOf = (r, code) => r.entries.find((e) => e.code === code).id;
// Speaking order A12, B07, C33, D41. C33 is a no-show; the others rank D41 1, A12 2, B07 3. Every entry has a comment.
function withNoShow(profileId, comment = true) {
  let r = openBoard(createRoom({ event: EXP, profile: prof(profileId), entries: ['A12', 'B07', 'C33', 'D41'].map((code) => ({ code })), round: 'Round 2', tournament: 'Fall Classic', now: 1 }), 2).room;
  for (const code of ['A12', 'B07', 'C33', 'D41']) r = updateEntry(r, idOf(r, code), (e) => setNotes(e, code + ': clear structure. Next time, slow down.'), 3);
  r = rosterAction(r, 'noshow', idOf(r, 'C33'), 4).room;
  if (!comment) r = updateEntry(r, idOf(r, 'C33'), (e) => setNotes(e, ''), 5);
  r = withRanks(r, { [idOf(r, 'D41')]: '1', [idOf(r, 'A12')]: '2', [idOf(r, 'B07')]: '3', [idOf(r, 'C33')]: '4' }, 6);
  return Object.assign({}, r, { reasonForRank: 'D41 had the clearest structure.' });
}

test('Copy ranks: the ranked lines keep their order, then one "<code>\\tNo show" line with no rank', () => {
  const r = withNoShow('nsda-district');
  assert.equal(r.entries.find((e) => e.code === 'C33').rank, '', 'a no-show never keeps a rank');
  assert.equal(ranksBlock(r).text, ['A12\tRank 2\tOver time: No', 'B07\tRank 3\tOver time: No', 'D41\tRank 1\tOver time: No', 'C33\tNo show'].join('\n'));
  assert.deepEqual(ranksBlock(r).rows.map((x) => x.code), ['A12', 'B07', 'D41'], 'rank 1..N covers present entries only');
  assert.deepEqual(ranksBlock(r).noShows.map((x) => x.code), ['C33']);
  assert.deepEqual(ranksProblems(r), [], 'a no-show never blocks the ranks');
  // CHANGED 2026-12-07 because the order must be set before Ready. Old line: assert.deepEqual(checklist(r)[0], { label: '3 of 3 ranked', ok: true });
  assert.deepEqual(checklist(withOrderSet(r))[0], { label: '3 of 3 ranked', ok: true });
});

test('Copy ranks on a Rate round: the no-show line has no rating', () => {
  let r = withNoShow('rate-only');
  for (const code of ['A12', 'B07', 'D41']) r = withRating(r, idOf(r, code), '3', 7);
  const lines = ranksBlock(r).text.split('\n');
  assert.equal(lines.length, 4);
  assert.equal(lines[3], 'C33\tNo show');
  assert.doesNotMatch(lines.slice(0, 3).join('\n'), /C33/);
});

test('Copy all: the no-show is listed with "No show", no rank, and its comment when there is one', () => {
  const r = withNoShow('nsda-district');
  const text = copyAllText(r, EXP);
  assert.match(text, /\nRanks\n[^]*\nC33\tNo show\n/);
  assert.match(text, /\nC33 \(No show\)\nC33: clear structure\. Next time, slow down\.\n/);
  assert.doesNotMatch(text, /C33 \(rank/);
  const bare = copyAllText(withNoShow('nsda-district', false), EXP);
  assert.match(bare, /\nD41 \(rank 1\)\nD41: clear structure\. Next time, slow down\.\n\nC33 \(No show\)\n\nReason for rank\n/, 'no "(no comment)" line under a no-show with no comment');
  // Comments only: no ranks stage, but the no-show still has its card.
  assert.match(copyAllText(withNoShow('comments-only'), EXP), /\nC33 \(No show\)\nC33: clear/);
});

test('comment cards: the no-show card comes last in either order, has no rank and no comment check, and its comment copies', () => {
  const r = withNoShow('nsda-district');
  for (const order of ['speaking', 'rank']) {
    const list = cards(r, order, EXP);
    assert.equal(list.length, 4);
    assert.equal(list[3].code, 'C33');
    assert.equal(list[3].noShow, true);
    assert.equal(list[3].rank, '');
    assert.deepEqual(list[3].critique, []);
    assert.ok(list.slice(0, 3).every((c) => c.noShow === false));
  }
  assert.deepEqual(cards(r, 'rank').map((c) => c.code), ['D41', 'A12', 'B07', 'C33']);
  const html = cardHtml(cards(r, 'speaking')[3], false);
  assert.match(html, /<span class="muted">No show<\/span>/);
  assert.doesNotMatch(html, /No rank|class="critique"/);
  assert.match(html, />Copy comment</, 'a comment the judge wrote for a no-show still copies');
});

test('print sheet: one "No show" row after the ranked rows, and a "No show" comment section', () => {
  const r = withNoShow('nsda-district');
  const sheet = printModel(r, EXP, 300);
  const table = sheet.sections.find((s) => s.kind === 'table');
  assert.deepEqual(table.rows.map((row) => row[0].text), ['A12', 'B07', 'D41', 'C33']);
  assert.deepEqual(table.rows[3].map((c) => c.text), ['C33', 'No show', '–', '–']);
  const html = printSheetHtml(sheet);
  assert.match(html, /<tr><td>C33<\/td><td>No show<\/td><td>–<\/td><td>–<\/td><\/tr><\/tbody>/);
  assert.match(html, /<h2 class="ps-entry">C33 · No show<\/h2><div class="ps-text">C33: clear structure/);
  // A Rate round: "No show" sits in the Rating column.
  const rate = printModel(withNoShow('rate-only'), EXP, 300).sections.find((s) => s.kind === 'table');
  assert.deepEqual(rate.head.map((h) => h.text), ['Code', 'Rating', 'Time', 'Over time']);
  assert.deepEqual(rate.rows[3].map((c) => c.text), ['C33', 'No show', '–', '–']);
  // Comments only: no table, but the section is there.
  const only = printModel(withNoShow('comments-only'), EXP, 300);
  assert.ok(only.sections.some((s) => s.title === 'C33 · No show'));
});

test('Review: a "No show" row in the ranks table and in the comment rows, and it never holds the room open', () => {
  const r = withNoShow('nsda-district', false);
  const stage = ranksStageHtml(r);
  assert.match(stage, /<tr class="no-show-row"><td class="code">C33<\/td><td class="muted" colspan="1">No show<\/td><td>–<\/td><\/tr><\/tbody>/);
  assert.match(stage, /data-what="ranks"/, 'the no-show does not block Copy ranks');
  const rows = commentsStageHtml(r, { order: 'rank' });
  const row = rows.slice(rows.indexOf('data-row="' + idOf(r, 'C33') + '"'));
  assert.match(row, /<span class="rr-meta muted">No show<\/span><span class="rr-line muted">No comment\.<\/span><\/button>/, 'no Empty cue for a no-show');
  // The no-show's comment is never the next copy step, and the room is done without it.
  const withComment = withNoShow('nsda-district');
  const done = ['ranks', 'reason', ...['A12', 'B07', 'D41'].map((c) => idOf(withComment, c))].reduce((x, w) => markCopied(x, w, 9), withComment);
  assert.equal(nextCopy(done, cards(done, 'rank')), '');
  assert.equal(done.state, 'done');
});

test('editing a no-show comment keeps a finished room done; a room of only no-shows can still copy its ranks', () => {
  const r = withNoShow('nsda-district');
  const done = ['ranks', 'reason', ...['A12', 'B07', 'D41'].map((c) => idOf(r, c))].reduce((x, w) => markCopied(x, w, 9), r);
  assert.equal(done.state, 'done');
  assert.equal(setComment(done, idOf(r, 'C33'), 'Did not come.', 10).state, 'done');
  assert.equal(setComment(done, idOf(r, 'A12'), 'New words.', 10).state, 'review', 'a present entry still reopens the room');
  let all = createRoom({ event: EXP, profile: prof('nsda-district'), entries: [{ code: 'A1' }, { code: 'B2' }], round: 'Round 1', now: 1 });
  for (const e of all.entries) all = rosterAction(all, 'noshow', e.id, 2).room;
  assert.deepEqual(ranksProblems(all), []);
  assert.equal(ranksBlock(all).text, 'A1\tNo show\nB2\tNo show');
  assert.match(ranksStageHtml(all), /data-what="ranks"/);
});

test('top-N and rubric rounds: the no-show line and row carry no rank and no scores', () => {
  for (const id of ['top-three', 'rubric-five']) {
    const r = withNoShow(id);
    assert.equal(ranksBlock(r).text.split('\n').pop(), 'C33\tNo show', id);
    const table = printModel(r, EXP, 300).sections.find((s) => s.kind === 'table');
    const row = table.rows[table.rows.length - 1].map((c) => c.text);
    assert.deepEqual(row, ['C33', 'No show'].concat(Array(table.head.length - 2).fill('–')), id);
    assert.match(ranksStageHtml(r), /<td class="code">C33<\/td><td class="muted" colspan="\d">No show<\/td><td>–<\/td><\/tr><\/tbody>/, id);
  }
});

test('the AI edit button is not offered on a no-show row', () => {
  const r = withNoShow('nsda-district');
  const html = commentsStageHtml(r, { order: 'rank', ai: (c) => ({ button: '<button data-test-ai="' + c.code + '"></button>' }) });
  assert.match(html, /data-test-ai="A12"/);
  assert.doesNotMatch(html, /data-test-ai="C33"/);
});
