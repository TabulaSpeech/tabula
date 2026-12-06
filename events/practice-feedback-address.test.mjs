// Why: a switched-off screen still ships its code, so it must name no private address.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PRACTICE_BASE, DRAFT_PREFIX, readDraft } from './js/practice-feedback.js';

const SOURCE = readFileSync(new URL('./js/practice-feedback.js', import.meta.url), 'utf8');
const OLD = 'tabulaEvents.programPractice.v1.';
function fakeStore(seed = {}) {
  const memory = new Map(Object.entries(seed));
  return { memory, get: (k, d) => (memory.has(k) ? structuredClone(memory.get(k)) : d), set: (k, v) => { memory.set(k, structuredClone(v)); return true; }, del: (k) => { memory.delete(k); return true; } };
}

test('the coach practice feedback file names no account-site host and no first server path', () => {
  assert.equal(SOURCE.includes('my.tabulaspeech'), false);
  assert.equal(SOURCE.includes("'/programs/'"), false);
  assert.equal(PRACTICE_BASE, '/teams/');
  assert.equal(SOURCE.includes('Open student page'), false);
});

test('reading a draft moves exactly one old key to the new key and deletes the old key', () => {
  const tail = 'coach_1234.program_1234.student_1234.none.current';
  const store = fakeStore({ [OLD + tail]: 'practice_1234', [OLD + 'coach_1234.program_1234.student_1234.none.practice_1234']: { worked: 'Kept.' }, 'tabulaEvents.other': 1 });
  assert.equal(DRAFT_PREFIX, 'tabulaEvents.practiceFeedback.v1.');
  assert.equal(readDraft(store, DRAFT_PREFIX + tail, null), 'practice_1234');
  assert.equal(store.memory.get(DRAFT_PREFIX + tail), 'practice_1234');
  assert.equal(store.memory.has(OLD + tail), false);
  // Only the key that was read moved; the other old key and unrelated keys stay as they were.
  assert.deepEqual([...store.memory.keys()].sort(), [DRAFT_PREFIX + tail, OLD + 'coach_1234.program_1234.student_1234.none.practice_1234', 'tabulaEvents.other'].sort());
});

test('a new key wins over an old key, and a missing pair gives the fallback without writing', () => {
  const tail = 'coach_1234.program_1234.student_1234.none.current';
  const store = fakeStore({ [DRAFT_PREFIX + tail]: 'practice_new1', [OLD + tail]: 'practice_old1' });
  assert.equal(readDraft(store, DRAFT_PREFIX + tail, null), 'practice_new1');
  assert.equal(store.memory.get(OLD + tail), 'practice_old1', 'the old key is left alone when the new key exists');
  const empty = fakeStore();
  assert.equal(readDraft(empty, DRAFT_PREFIX + tail, 'none'), 'none');
  assert.equal(empty.memory.size, 0);
});

test('if the new key cannot be written, the old key is kept', () => {
  const tail = 'coach_1234.program_1234.student_1234.none.current';
  const store = fakeStore({ [OLD + tail]: 'practice_1234' });
  store.set = () => false;
  assert.equal(readDraft(store, DRAFT_PREFIX + tail, null), 'practice_1234');
  assert.equal(store.memory.get(OLD + tail), 'practice_1234');
});
