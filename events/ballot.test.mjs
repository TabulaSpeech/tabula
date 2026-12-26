// Tests for review and copy in two stages (ranks first, then comments), and the print sheet
// (events/js/ballot.js, events/js/review-screen.js). Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadEventData } from './js/data.js';
import { createRoom, rosterAction, updateEntry } from './js/room.js';
import { openBoard, withRating, withRanks, withOrderSet } from './js/board.js';
import { setNotes, setPrivateNote, toggleCheck, ballotComment, applyInput } from './js/comments.js';
import { migrateRoom } from './js/migrate.js';
import {
  ranksBlock, ranksProblems, critique, cards, checklist, statusText, markCopied, ranksMark, setComment, setRoomComment, setReasonReview, copyAllText, printModel,
} from './js/ballot.js';
import { ranksStageHtml, cardHtml, commentsStageHtml, summaryHtml, reasonCardHtml, menuItems } from './js/review-screen.js';
import { printSheetHtml } from '../core/sheets.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const DATA = await loadEventData(async (p) => JSON.parse(read(p)));
const EXP = DATA.events.get('exp');
const prof = (id) => JSON.parse(JSON.stringify(DATA.profiles.get(id)));
// A judged room: four speakers, B07 went over grace, ranks D41, A12, C33, B07 (speaking order A12, B07, C33, D41).
function judged(profileId) {
  let r = openBoard(createRoom({ event: EXP, profile: prof(profileId), entries: ['A12', 'B07', 'C33', 'D41'].map((code) => ({ code })), round: 'Round 2', tournament: 'Fall Classic', now: 1 }), 2).room;
  const id = (code) => r.entries.find((e) => e.code === code).id;
  r = withRanks(r, { [id('D41')]: '1', [id('A12')]: '2', [id('C33')]: '3', [id('B07')]: '4' }, 3);
  r = updateEntry(r, id('B07'), (e) => Object.assign({}, e, { timing: Object.assign({}, e.timing, { usedMs: 345000, overGrace: true, overLimit: true }) }), 4);
  for (const code of ['A12', 'B07', 'C33', 'D41']) r = updateEntry(r, id(code), (e) => setNotes(e, code + ': clear structure. Next time, slow down. Ranked here because of the close.'), 5);
  r = updateEntry(r, id('A12'), (e) => toggleCheck(setPrivateNote(e, 'blue jacket'), 'noAiText'), 6);
  return Object.assign({}, r, { reasonForRank: 'D41 had the clearest structure.' });
}
const idOf = (r, code) => r.entries.find((e) => e.code === code).id;

// Why: the tab room wants ranks first, and Tabroom locks them on submit (DESIGN.md §4.7); the ranks block must carry
// every entry's rank, rating and over-time answer, in the order the online ballot lists them, so nothing is typed
// against the wrong code. Ranks and ratings copy first, before any comment.
test('stage 1: the ranks block lists code, rank, rating and over time, in speaking order', () => {
  const r0 = judged('nsda-invitational');
  const r = [['A12', '95'], ['B07', '80'], ['C33', '88'], ['D41', '97']].reduce((x, [code, v]) => withRating(x, idOf(r0, code), v, 7), r0);
  const block = ranksBlock(r);
  assert.equal(block.text, ['A12\tRank 2\tRating 95\tOver time: No', 'B07\tRank 4\tRating 80\tOver time: Yes', 'C33\tRank 3\tRating 88\tOver time: No', 'D41\tRank 1\tRating 97\tOver time: No'].join('\n'));
  assert.deepEqual(ranksProblems(r), []);
  assert.doesNotMatch(ranksBlock(judged('nsda-district')).text, /Rating/, 'no rating column when the profile has none');
  const html = ranksStageHtml(r);
  assert.match(html, /<th>Rating<\/th>/);
  assert.match(html, />Copy ranks</);
  // The ranks block holds no comment, private note or flag.
  assert.doesNotMatch(block.text, /structure|blue jacket|Flag/);
});

// Why: copying a broken ballot (a missing rating, a tie) would send the tab room ranks it must reject; the screen
// must name the problem and send the judge back to Rank instead of offering the copy.
test('stage 1 refuses to copy until the board is right, and names why', () => {
  const r = judged('nsda-invitational');
  assert.ok(ranksProblems(r).some((p) => /Give A12 a rating\./.test(p)));
  const html = ranksStageHtml(r);
  assert.doesNotMatch(html, /data-what="ranks"/);
  assert.match(html, /Fix these before you copy the ranks/);
  assert.match(html, /href="#\/rank\//);
});

// Why: each comment copies on its own, because the online ballot has one box per speaker; a comment
// that carried the private note or a rule-check flag would show the student the judge's private memory.
test('stage 2: one card per speaker, each comment on its own, never the private note or a flag', () => {
  const r = judged('nsda-district');
  const list = cards(r, 'speaking');
  assert.deepEqual(list.map((c) => c.code), ['A12', 'B07', 'C33', 'D41']);
  assert.deepEqual(cards(r, 'rank').map((c) => c.code), ['D41', 'A12', 'C33', 'B07']);
  const a = list[0];
  assert.equal(a.comment, 'A12: clear structure. Next time, slow down. Ranked here because of the close.');
  assert.ok(!a.comment.includes('blue jacket') && !a.comment.includes('Flag'));
  const html = cardHtml(a, false);
  assert.match(html, />Copy comment</);
  assert.match(html, />Edit</);
  // CHANGED 2026-11-24 because the owner approved EVENTS-COLOR-ICON-REVIEW.md (§5.3: Lucide icons replace the text marks). Old line:
  //   assert.match(cardHtml(Object.assign({}, a, { copied: true }), false), />✓ Copied</);
  assert.match(cardHtml(Object.assign({}, a, { copied: true }), false), /<use href="#i-check"\/><\/svg>Copied</);
  assert.doesNotMatch(cardHtml(Object.assign({}, a, { comment: '' }), false), /Copy comment/, 'nothing to copy, no button');
  assert.match(cardHtml(a, true), /<textarea id="edit-[^"]+" class="card-edit"/);
  // CHANGED 2026-11-30 because the owner approved the Review simplification (compact rows, detail sheet, page "⋯" menu). Old line:
  //   assert.match(commentsStageHtml(r, { order: 'speaking', editing: null }), />Copy reason</);
  assert.match(commentsStageHtml(r, { order: 'speaking', editing: null }), /data-what="reason"[^>]*aria-label="Copy reason for rank"/);
  assert.match(reasonCardHtml(r, false), />Copy reason</, 'the detail sheet keeps the full Copy reason');
  assert.doesNotMatch(copyAllText(r, EXP), /blue jacket|Flag:/, 'Copy all carries no private note either');
});

// Why: the room's state tells the judge what is left; "Copied" while a speaker still has no comment, or after a
// comment changed, would let a ballot go out unfinished.
test('copy marks: ranks first, then every comment and the reason; an edit means copy again', () => {
  let r = judged('nsda-district');
  // CHANGED: this app does not send an ordinary round's ballot; the judge copies it. Old line:
  //   assert.equal(statusText(r), 'Ranks not sent');
  assert.equal(statusText(r), 'Ranks not copied');
  for (const x of [{ assigned: {} }, { teamRound: {} }]) assert.equal(statusText({ ...r, ...x }), 'Ranks not sent', 'a round that is sent keeps its word');
  r = markCopied(r, 'ranks', 10);
  // CHANGED 2026-11-30 because the architect approved one word per state (state-words.js): the review stage reads "Comments open" on every screen. Old line:
  //   assert.equal(statusText(r), 'Ranks sent, comments open');
  assert.equal(statusText(r), 'Comments open');
  assert.equal(r.state, 'review');
  for (const e of r.entries) r = markCopied(r, e.id, 11);
  assert.equal(r.state, 'review', 'the reason for rank is not copied yet');
  r = markCopied(r, 'reason', 12);
  // CHANGED 2026-11-30 because the architect approved one word per state (state-words.js): the room's done stage is "All copied" everywhere. Old line:
  //   assert.equal(r.state, 'done'); assert.equal(statusText(r), 'Copied'); assert.equal(r.copiedAt, 12);
  assert.equal(r.state, 'done'); assert.equal(statusText(r), 'All copied'); assert.equal(r.copiedAt, 12);
  const edited = setComment(r, idOf(r, 'B07'), 'B07: new words.', 13);
  assert.equal(edited.state, 'review');
  assert.equal(cards(edited, 'speaking')[1].copied, false, 'the changed comment must be copied again');
  assert.match(cardHtml(cards(edited, 'speaking')[1], true), />Copy comment</, 'the card offers the copy again while the box is open');
  assert.doesNotMatch(cardHtml(cards(edited, 'speaking')[1], true), /✓ Copied/);
  assert.equal(edited.entries.find((e) => e.code === 'B07').commentSource, 'judge');
  assert.equal(setReasonReview(r, 'New reason.', 14).reasonCopiedAt, null);
  // A speaker with no comment keeps the room open.
  const base = judged('nsda-district');
  let empty = updateEntry(base, idOf(base, 'C33'), (e) => setNotes(e, ''), 15);
  empty = ['ranks', 'reason'].concat(empty.entries.map((e) => e.id)).reduce((x, w) => markCopied(x, w, 16), empty);
  assert.equal(empty.state, 'review');
  // A no-show does not hold the room open.
  let ns = rosterAction(base, 'noshow', idOf(base, 'C33'), 17);
  assert.equal(ns.refused, '');
  ns = ['ranks', 'reason'].concat(ns.room.entries.filter((e) => e.status !== 'noShow').map((e) => e.id)).reduce((x, w) => markCopied(x, w, 18), ns.room);
  assert.equal(ns.state, 'done');
  // CHANGED 2026-12-06 because a no-show that vanishes from the copied ranks leaves the online ballot's No-show box unset; it now copies as "C33\tNo show" after the ranked lines, with no rank. Old line:
  //   assert.ok(!ranksBlock(ns).text.includes('C33'));
  assert.match(ranksBlock(ns).text, /\nC33\tNo show$/);
  assert.doesNotMatch(ranksBlock(ns).text, /C33\tRank/);
});

// Why: the critique helper nudges a lay judge toward kind, useful comments (DESIGN.md §4.4); it must tick from the
// text and never block copying, or a judge could not send a comment the checks do not like.
test('the critique checklist ticks from the text, and the top checklist counts in words', () => {
  assert.deepEqual(critique('Great energy. Next time, slow down. I ranked you 2nd because of the close.').map((k) => k.ok), [true, true, true]);
  assert.deepEqual(critique('').map((k) => k.ok), [false, false, false]);
  assert.deepEqual(critique('You spoke.').map((k) => k.label), ['Names one strength', 'Names one thing to work on', 'Says why this rank']);
  const base = judged('nsda-district');
  const html = cardHtml(cards(updateEntry(base, idOf(base, 'A12'), (e) => setNotes(e, 'You spoke.'), 1), 'speaking')[0], false);
  assert.match(html, />Copy comment</, 'unticked checks never hide the copy button');
  // CHANGED 2026-12-07 because the order must be set before Ready. Old line: const r = updateEntry(base, idOf(base, 'C33'), (e) => setNotes(e, ''), 1);
  const r = withOrderSet(updateEntry(base, idOf(base, 'C33'), (e) => setNotes(e, ''), 1));
  assert.deepEqual(checklist(r).map((c) => [c.label, c.ok]), [['4 of 4 ranked', true], ['3 of 4 comments', false], ['Reason for rank written', true]]);
  // CHANGED 2026-11-30 because the owner approved the Review simplification (compact rows, detail sheet, page "⋯" menu). Old lines (Copy all and Print are in the "⋯" menu; the top shows what is still open):
  //   assert.match(summaryHtml(r), />Copy all</);
  //   assert.match(summaryHtml(r), />Print \/ PDF</);
  assert.match(summaryHtml(r), /Still open: 3 of 4 comments</);
  assert.deepEqual(menuItems(r, 'rank').map((i) => i.label).slice(0, 2), ['Copy all', 'Print']);
});

// Why: the print sheet is the paper ballot when the Wi-Fi is down; it must hold
// every rank and comment and never the private note or a flag.
test('the print sheet has the facts, the ranks table, each comment and the reason, and nothing private', () => {
  const r = judged('nsda-district');
  const sheet = printModel(r, EXP, 300);
  assert.equal(sheet.title, 'Ballot · EXP · Round 2');
  const html = printSheetHtml(sheet);
  assert.match(html, /<dt>Event<\/dt><dd>Expository<\/dd>/);
  assert.match(html, /<dt>Tournament<\/dt><dd>Fall Classic<\/dd>/);
  assert.match(html, /<dt>Time limit<\/dt><dd>5:00<\/dd>/);
  assert.match(html, /<th>Code<\/th><th>Rank<\/th><th>Time<\/th><th>Over time<\/th>/);
  assert.match(html, /<tr><td>B07<\/td><td>4<\/td><td>5:45<\/td><td>Yes<\/td><\/tr>/);
  assert.match(html, /<h2 class="ps-entry">D41 · rank 1<\/h2><div class="ps-text">D41: clear structure/);
  assert.match(html, /<h2 class="ps-reason">Reason for rank<\/h2><div class="ps-text">D41 had the clearest structure\.<\/div>/);
  assert.doesNotMatch(html, /blue jacket|Flag:/);
  assert.match(read('app.css'), /body\.printing > :not\(#print-sheet\) \{ display: none !important; \}/, 'only the sheet prints');
});

// Why: after an edit on Review the room's box still showed the notes from before. Words the judge added there never
// reached the ballot, and nothing on the screen said so. There is one comment for each student.
test('setRoomComment: before an edit on Review it is the notes; after it the one text, and no older words are lost', () => {
  const base = { id: 'r', state: 'review', copiedAt: null, updatedAt: 1, entries: [{ id: 'a', code: 'A12', status: 'done', notes: '', comment: null }, { id: 'b', code: 'B07', status: 'done', notes: 'Other.', comment: null }] };
  const a = (r) => r.entries[0];
  let r = setRoomComment(base, 'a', 'Room words.', 2);
  assert.deepEqual([a(r).notes, a(r).comment, r.updatedAt], ['Room words.', null, 2]);
  r = setComment(r, 'a', 'Edited words.', 3);
  r = Object.assign({}, r, { state: 'done', entries: r.entries.map((e) => Object.assign({}, e, { commentCopiedAt: 4 })) });
  const more = setRoomComment(r, 'a', 'Edited words. And more.', 5);
  assert.deepEqual([ballotComment(a(more)), a(more).notes], ['Edited words. And more.', 'Room words.'], 'the older notes stay in the saved round');
  assert.deepEqual([more.state, a(more).commentCopiedAt], ['review', null], 'a changed text must be copied again');
  assert.equal(setRoomComment(r, 'a', 'Edited words.', 6), r, 'the same text changes nothing');
  // An emptied box is an empty ballot, not the older notes; a backup still has them.
  const none = setRoomComment(more, 'a', '', 7);
  assert.deepEqual([ballotComment(a(none)), a(none).oldNotes], ['', 'Room words.']);
  assert.equal(migrateRoom(JSON.parse(JSON.stringify(none))).entries[0].oldNotes, 'Room words.');
  const again = setRoomComment(none, 'a', 'New.', 8);
  assert.deepEqual([ballotComment(a(again)), a(again).oldNotes], ['New.', 'Room words.']);
  // An older page of the app writes the room's box into notes: both texts stay, now and after the next edit here.
  const older = Object.assign({}, more, { entries: more.entries.map((e, i) => (i ? e : setNotes(e, 'Typed in the older page.'))) });
  assert.deepEqual([ballotComment(a(older)), a(older).notes], ['Edited words. And more.', 'Typed in the older page.']);
  assert.equal(a(setRoomComment(older, 'a', 'Edited words. And more!', 9)).notes, 'Typed in the older page.');
  assert.deepEqual(more.entries[1], r.entries[1], 'the other student is not touched');
});

// Why: a judge copied a comment, then added to it in the room. Review still said "Copied" and "done", so the new words
// were never pasted into the ballot. The same for the reason for rank, which also has a box in the room and on Rank.
test('a change in the room after Copy takes the "Copied" mark away, as an edit on Review does', () => {
  const entry = (id, extra) => Object.assign({ id, code: id.toUpperCase(), status: 'done', notes: 'Words.', comment: null, commentCopiedAt: 5 }, extra);
  const done = { id: 'r', state: 'done', copiedAt: 5, ranksCopiedAt: 5, reasonForRank: 'Why.', reasonCopiedAt: 5, updatedAt: 5, entries: [entry('a'), entry('b'), entry('c', { status: 'noShow' })] };
  const typed = setRoomComment(done, 'a', 'Words. And more.', 6);
  assert.deepEqual([typed.state, typed.copiedAt, typed.ranksCopiedAt, typed.entries[0].commentCopiedAt, typed.entries[1].commentCopiedAt], ['review', null, 5, null, 5]);
  assert.equal(setRoomComment(done, 'a', 'Words.', 6), done, 'the same text keeps the mark');
  assert.deepEqual([setRoomComment(done, 'c', 'Did not come.', 6).state, setRoomComment(done, 'c', 'Did not come.', 6).entries[2].commentCopiedAt], ['done', null], 'a no-show never holds the round open');
  for (const reason of [applyInput(done, 'reason', 'Why. More.', 6), setReasonReview(done, 'Why. More.', 6)]) assert.deepEqual([reason.state, reason.copiedAt, reason.reasonCopiedAt, reason.ranksCopiedAt], ['review', null, null, 5]);
  // An empty reason needs no copy; words written again do. A sent team round has nothing to copy, so it stays done.
  const empty = applyInput(done, 'reason', '', 6);
  assert.deepEqual([empty.state, empty.copiedAt, applyInput(empty, 'reason', 'N', 7).state], ['done', 5, 'review']);
  const team = Object.assign({}, done, { ranksCopiedAt: null, teamRound: { sent: { n: 1, of: 1 } } });
  for (const r of [applyInput(team, 'reason', 'More.', 6), setComment(team, 'a', 'More.', 6), setRoomComment(team, 'a', 'More.', 6)]) assert.equal(r.state, 'done');
  const old = Object.assign({}, done, { ranksCopiedAt: undefined, reasonCopiedAt: undefined });
  assert.equal(applyInput(old, 'reason', 'More.', 6).state, 'done', 'a done round from before the copy marks');
  const plain = { id: 'r', state: 'judging', reasonForRank: '', entries: [] };
  assert.deepEqual(applyInput(plain, 'reason', 'Why.', 6), { id: 'r', state: 'judging', reasonForRank: 'Why.', updatedAt: 6, entries: [] }, 'nothing copied: only the words change');
});

// Why: a judge copied the ranks, then moved a speaker. Review still said "Copied", so the old ranks stayed on the ballot.
test('a changed rank or rating after Copy asks for the copy again, and the same numbers again bring the mark back', () => {
  let r = judged('nsda-invitational'); const id = (code) => idOf(r, code), swap = (x, a, b, now) => withRanks(x, { [id('D41')]: a, [id('A12')]: b, [id('C33')]: '3', [id('B07')]: '4' }, now);
  for (const code of ['A12', 'B07', 'C33', 'D41']) r = withRating(r, id(code), '90', 7);
  const marks = (x) => [x.state, x.ranksCopiedAt, x.copiedAt];
  const ranks = markCopied(r, 'ranks', 10); assert.deepEqual(marks(ranks).slice(0, 2), ['review', 10]);
  const done = ['reason', ...r.entries.map((e) => e.id)].reduce((x, what) => markCopied(x, what, 11), ranks); assert.deepEqual(marks(done), ['done', 10, 11]);
  assert.equal(ranksMark(done, done), done);
  const moved = ranksMark(done, swap(done, '2', '1', 12)); assert.deepEqual(marks(moved), ['review', null, null]);
  assert.match(ranksStageHtml(moved), />Copy ranks</); assert.doesNotMatch(ranksStageHtml(moved), /Copied/);
  assert.deepEqual(marks(ranksMark(moved, swap(moved, '1', '2', 13))).slice(0, 2), ['done', 10], 'back to what was copied');
  const again = ranksMark(moved, markCopied(moved, 'ranks', 14)); assert.deepEqual([...marks(again).slice(0, 2), again.ranksWas], ['done', 14, undefined]);
  assert.equal(ranksMark(again, swap(again, '1', '2', 15)).ranksCopiedAt, null, 'the older copy does not count any more');
  assert.equal(ranksMark(done, withRating(done, id('A12'), '91', 12)).ranksCopiedAt, null, 'a rating is part of the copy');
  // A rating that the copied text does not hold, a comment and a tag change nothing.
  const plain = markCopied(judged('nsda-district'), 'ranks', 10); assert.equal(ranksMark(plain, withRating(plain, idOf(plain, 'A12'), '91', 12)).ranksCopiedAt, 10);
  assert.equal(ranksMark(done, setComment(done, id('A12'), 'Other words.', 12)).ranksCopiedAt, 10);
  const team = Object.assign({}, done, { teamRound: { sent: { n: 1, of: 1 } } }), sent = swap(team, '2', '1', 12); assert.equal(ranksMark(team, sent), sent, 'nothing to copy');
  assert.equal(ranksMark(null, r), r);
  // The copied words are not kept; the speaking order alone changes nothing; an older room never brings the mark back.
  assert.doesNotMatch(JSON.stringify(moved.ranksWas), /A12|Rank/);
  assert.equal(ranksMark(done, Object.assign({}, done, { entries: [...done.entries].reverse() })).ranksCopiedAt, 10);
  const older = ranksMark(moved, swap(done, '3', '1', 16)); assert.deepEqual([older.ranksCopiedAt, older.state, older.ranksWas.at], [null, 'review', 10]);
});
