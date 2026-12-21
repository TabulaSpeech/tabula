// Why: the Review screen must stay simple (one main button, one Copy per row, rare actions in "⋯", no AI without a key) while the copied text the tab room receives never changes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../core/policy.js';
import { loadEventData } from './js/data.js';
import { ranksBlock, cards, copyAllText, printModel, markCopied } from './js/ballot.js';
import { limitOf } from './js/timer.js';
import { printSheetHtml } from '../core/sheets.js';
import { ranksStageHtml, commentsStageHtml, saveStageHtml, summaryHtml, menuItems, rowOrder, nextCopy, firstLine, cardHtml, reasonCardHtml } from './js/review-screen.js';
import { createCleanup, cleanupShown } from './js/cleanup-view.js';
import { createRoomComparison } from './js/room-comparison-view.js';
import { eventsGate } from '../test-caps.mjs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const DATA = await loadEventData(async (p) => JSON.parse(read(p)));
// Made on origin/main before this change: the room and every text the screen copies or prints from it.
const FX = JSON.parse(read('./fixtures/review-copy.json'));
const room = () => JSON.parse(JSON.stringify(FX.room));
const page = (r, order = 'rank') => {
  const list = cards(r, rowOrder(r, order));
  return ranksStageHtml(r) + commentsStageHtml(r, { order, editing: null }) + saveStageHtml(r, nextCopy(r, list));
};
const primaries = (html) => (html.match(/class="b primary[ "]/g) || []);
const rows = (html) => html.split('<li class="review-row"').slice(1);

test('Copy ranks is the one solid button on a fresh Review', () => {
  const html = page(room());
  assert.equal(primaries(html).length, 1);
  assert.match(html, /class="b primary" type="button" data-vact="copy" data-what="ranks"/);
  assert.match(html, />Copy ranks</);
});

test('each comment row has one Copy and one tap target that opens the sheet, and no Edit', () => {
  const r = room();
  const html = commentsStageHtml(r, { order: 'rank', editing: null });
  const list = rows(html);
  assert.equal(list.length, 4, 'three speakers and the reason for rank');
  for (const row of list) {
    const text = /data-row="([^"]+)"/.exec(row)[1];
    const copies = (row.match(/data-vact="copy"/g) || []).length;
    const empty = /Empty<\/span>/.test(row);
    assert.equal(copies, empty ? 0 : 1, text + ': one Copy (none when there is nothing to copy)');
    assert.equal((row.match(/data-vact="open"/g) || []).length, 1, text + ': one row button');
    assert.match(row, /aria-haspopup="dialog"/);
    assert.doesNotMatch(row, /data-vact="edit"|card-edit|critique/, text + ': Edit and the checks are in the sheet');
  }
  assert.match(html, /<p class="muted review-hint">The reason for rank goes to every student in the room\.<\/p>/);
  // The detail sheet's card keeps the full text, the checks, Edit and Copy.
  const c = cards(r, 'speaking')[0];
  assert.match(cardHtml(c, false), /class="critique"[\s\S]*>Copy comment</);
  assert.match(cardHtml(c, false), /data-vact="edit"/);
  assert.match(reasonCardHtml(r, false), /data-vact="edit"[\s\S]*>Copy reason</);
});

test('a row shows code, rank, the first line and one status word', () => {
  const r = room();
  const html = commentsStageHtml(r, { order: 'rank', editing: null });
  const a12 = rows(html).find((x) => x.includes('>A12<'));
  assert.match(a12, /<span class="rr-meta muted">Rank 2<\/span><span class="rr-line">Strong open\.<\/span>/, 'only the first line');
  assert.match(a12, />Not copied</);
  const copied = commentsStageHtml(markCopied(r, FX.room.entries.find((e) => e.code === 'A12').id, 9), { order: 'rank', editing: null });
  assert.match(rows(copied).find((x) => x.includes('>A12<')), /class="pill ok"[^>]*>[\s\S]*Copied<\/span>/);
  assert.match(rows(html).find((x) => x.includes('>B07<')), /class="pill caution"[^>]*>[\s\S]*Empty<\/span>/);
  assert.equal(firstLine('  \nOne two three\nfour'), 'One two three');
  assert.equal(firstLine('x'.repeat(200)).length, 90);
});

test('rows default to rank order; speaking order is a menu choice; a ballot with no ranks keeps speaking order', () => {
  const r = room();
  const codes = (html) => rows(html).map((x) => (/class="code">([^<]+)</.exec(x) || [])[1]).filter(Boolean);
  assert.deepEqual(codes(commentsStageHtml(r, { editing: null })), ['C33', 'A12', 'B07']);
  assert.deepEqual(codes(commentsStageHtml(r, { order: 'speaking', editing: null })), ['A12', 'B07', 'C33']);
  const comments = Object.assign(room(), { profile: JSON.parse(JSON.stringify(DATA.profiles.get('comments-only'))) });
  assert.equal(rowOrder(comments, 'rank'), 'speaking');
  assert.equal(rowOrder(r, undefined), 'rank');
});

test('Copy all, Print and the order are in the "⋯" menu, not on the page', () => {
  const r = room();
  assert.deepEqual(menuItems(r, 'rank').map((i) => [i.label, i.value]), [['Copy all', 'copyall'], ['Print', 'print'], ['Show speaking order', 'order-speaking']]);
  assert.equal(menuItems(r, 'speaking')[2].value, 'order-rank');
  const html = summaryHtml(r) + page(r);
  assert.doesNotMatch(html, /data-vact="copyall"|Print \/ PDF|order-toggle/);
  assert.match(html, /data-key="print-save"[\s\S]*Save as PDF/, 'Save as PDF stays as step 3');
  // One line of checks at the top.
  assert.match(summaryHtml(r), /<p class="review-checks" id="review-checks">[\s\S]*Still open: 2 of 3 comments<\/span><\/p>/);
  const all = Object.assign(room(), { entries: room().entries.map((e) => Object.assign({}, e, { notes: 'Done.', comment: null })) });
  assert.match(summaryHtml(all), /All checks met\./);
});

test('no AI control renders without a connected key, even when AI is allowed', () => {
  // CHANGED: AI needs the server's yes now, so "AI on" here is a live server record (was: no record, the solo app).
  const gate = eventsGate(1_800_000_000_000);
  const r = Object.assign(room(), { state: 'review' });
  for (const hasKey of [false, true]) {
    const own = { hasKey: () => hasKey, providerName: () => 'Test' };
    const env = { now: () => 1, rooms: () => [r], settings: () => ({}), saveRoom() {}, ui: { toast() {}, announce() {} }, ai: { gate, own } };
    const clean = createCleanup(env, { roomId: () => r.id, event: () => null, draw() {} });
    const compare = createRoomComparison(env, { roomId: () => r.id, event: () => null, draw() {} });
    const html = commentsStageHtml(r, { order: 'rank', editing: null, ai: (c) => ({ button: clean.button(c) }) }) + compare.button();
    if (hasKey) { assert.equal(cleanupShown(clean.path()), true); assert.match(html, /data-vact="clean"/); assert.match(html, /data-vact="room-compare"/); }
    else { assert.equal(cleanupShown(clean.path()), false); assert.doesNotMatch(html, /data-vact="clean|data-vact="room-|aria-disabled|disabled/); }
  }
});

test('copy and print text is byte-identical to before for the fixture room', () => {
  const r = room();
  const ev = DATA.events.get(r.eventId);
  assert.equal(ranksBlock(r).text, FX.ranks);
  for (const c of cards(r, 'speaking')) assert.equal(c.comment, FX.comments[c.id]);
  assert.equal(String(r.reasonForRank || '').trim(), FX.reason);
  assert.equal(copyAllText(r, ev), FX.copyAll);
  assert.equal(printSheetHtml(printModel(r, ev, limitOf(ev))), FX.print);
  assert.doesNotMatch(FX.copyAll + FX.print, /blue jacket/, 'never the private note');
});
