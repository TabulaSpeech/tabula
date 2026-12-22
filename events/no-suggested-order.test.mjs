// Why: the judge owns the ranks; an AI rank order on the review screen breaks that rule.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../core/policy.js';
import { createRoomComparison, comparisonPanelHtml } from './js/room-comparison-view.js';
import { comparisonMessages, comparisonFromText, comparisonCoverage } from './js/room-comparison.js';
import { ROOM_SCHEMA, ROOM_SYSTEM } from './prompts/room-comparison.v2.js';
import { eventsGate } from '../test-caps.mjs';

// CHANGED: AI needs the server's yes now, so "AI on" here is a live server record (was: no record, the solo app).
const ALLOWED = eventsGate(1800000000000);
const event = { name: 'Original Oratory', prompts: ['Clear reasoning?'] };
const room = () => ({ id: 'r1', profile: {}, entries: [
  { id: 'e1', code: 'A12', status: 'done', order: 1, rank: '2', notes: 'Clear reasoning. Rushed ending.' },
  { id: 'e2', code: 'B7', status: 'done', order: 2, rank: '1', notes: 'Steady pace. Thin evidence.' },
] });
const point = { text: '[Speaker 1] shows reasoning; [Speaker 2] shows pace.', evidence: [{ speaker: '[Speaker 1]', quote: 'Clear reasoning' }, { speaker: '[Speaker 2]', quote: 'Steady pace' }] };
const reply = (extra = {}) => JSON.stringify({ comparisons: [point], gaps: ['Delivery coverage differs.'], ...extra });
const order = [{ speaker: '[Speaker 2]', text: 'Steady pace.', evidence: [point.evidence[1]] }, { speaker: '[Speaker 1]', text: 'Clear reasoning.', evidence: [point.evidence[0]] }];

test('the view source and every panel state have no order action or order text', () => {
  const src = readFileSync(new URL('./js/room-comparison-view.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /Suggest an order|Suggested order|room-order|room-suggested-order/);
  const r = room(), result = { comparisons: [{ text: 'x', evidence: [{ id: 'e1', quote: 'Clear reasoning' }, { id: 'e2', quote: 'Steady pace' }] }], gaps: [] };
  for (const state of [{ status: 'busy', mode: 'compare' }, { status: 'busy', mode: 'order' }, { status: 'ready', mode: 'compare', result }, { status: 'ready', mode: 'order', result: { ...result, order } }, { status: 'error', error: 'Failed' }]) {
    const html = comparisonPanelHtml(state, r);
    assert.doesNotMatch(html, /Suggest an order|Suggested order|suggested order|room-order|order suggested/i, JSON.stringify(state));
  }
  assert.match(comparisonPanelHtml({ status: 'ready', mode: 'compare', result }, r), /Compare again/);
});

test('an order mode is refused before any request is built', () => {
  assert.throws(() => comparisonMessages(room(), event, {}, 'order'), /Choose a room review action\./);
  assert.equal('canOrder' in comparisonCoverage(room()), false);
});

test('a reply with a non-empty order is refused; the parsed result never carries an order', () => {
  const msg = comparisonMessages(room(), event);
  assert.throws(() => comparisonFromText(reply({ order }), msg), /valid note references/);
  assert.throws(() => comparisonFromText(reply({ order: [order[0]] }), msg), /valid note references/);
  assert.throws(() => comparisonFromText(reply({ order: 'B7, A12' }), msg), /valid note references/);
  assert.equal('order' in comparisonFromText(reply({ order: [] }), msg), false);
  assert.equal('order' in comparisonFromText(reply(), msg), false);
});

test('the system prompt and schema have no order mode', () => {
  assert.doesNotMatch(ROOM_SYSTEM, /mode "order"|orderingAllowed|suggest a complete order|firstPlaceEligible/);
  assert.match(ROOM_SYSTEM, /Never suggest a placement or an order/);
  assert.equal(ROOM_SCHEMA.properties.order, undefined); assert.equal(ROOM_SCHEMA.required.includes('order'), false);
  const msg = comparisonMessages(room(), event);
  assert.equal(msg.system, ROOM_SYSTEM); assert.equal(msg.schema, ROOM_SCHEMA);
  const payload = JSON.parse(msg.prompt);
  assert.equal(payload.mode, 'compare'); assert.equal('orderingAllowed' in payload, false);
});

test('compare still works end to end: one click, one request, a rendered review, no ballot change', async () => {
  let r = room(); const before = structuredClone(r), calls = [];
  const env = { ai: { gate: ALLOWED, own: { hasKey: () => true, async compareRoom(g, msg) { calls.push(msg); return comparisonFromText(reply({ order: [] }), msg); } } },
    rooms: () => [r], settings: () => ({}), ui: { announce() {}, toast() {}, async ask() { return null; } } };
  const c = createRoomComparison(env, { roomId: () => r.id, event: () => event, draw() {} });
  c.click('room-order'); assert.equal(calls.length, 0);
  await c.click('room-compare');
  assert.equal(calls.length, 1); assert.equal(calls[0].mode, 'compare');
  const html = c.panel();
  assert.match(html, /shows reasoning/); assert.match(html, /A12/); assert.match(html, /Delivery coverage differs/); assert.match(html, /Compare again/);
  assert.doesNotMatch(html, /Suggest an order|Suggested order/);
  assert.deepEqual(r, before);
});
