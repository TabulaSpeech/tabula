// Why: a switched-off screen still ships its code, so it must name no private address.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PRACTICE_BASE, DRAFT_PREFIX, readDraft, studentPageUrl } from './js/practice-feedback.js';

const SOURCE = readFileSync(new URL('./js/practice-feedback.js', import.meta.url), 'utf8');
const OLD = 'tabulaEvents.programPractice.v1.';
function fakeStore(seed = {}) {
  const memory = new Map(Object.entries(seed));
  return { memory, get: (k, d) => (memory.has(k) ? structuredClone(memory.get(k)) : d), set: (k, v) => { memory.set(k, structuredClone(v)); return true; }, del: (k) => { memory.delete(k); return true; } };
}

test('the coach practice feedback file names no account-site host and uses the neutral server path', () => {
  assert.equal(SOURCE.includes('my.tabulaspeech'), false);
  assert.equal(SOURCE.includes('/team/?'), false);
  assert.equal(SOURCE.includes('/programs/'), false);
  assert.equal(PRACTICE_BASE, '/teams/');
});

test('the student page address is used only when the roster gives an https URL', () => {
  assert.equal(studentPageUrl({ studentPageUrl: 'https://example.test/student/1' }), 'https://example.test/student/1');
  for (const bad of [undefined, null, '', 42, {}, 'http://example.test/student/1', 'javascript:alert(1)', '/student/1', 'not a url', 'data:text/html,x'])
    assert.equal(studentPageUrl({ studentPageUrl: bad }), null, String(bad));
  assert.equal(studentPageUrl({}), null);
  assert.equal(studentPageUrl(null), null);
});

// The text a person can read: string and template-literal text outside \${...}, with HTML tags removed.
// Code identifiers, keys and paths have no space, so only text with a space counts.
function userText(src) {
  const out = []; let i = 0;
  const skipExpr = () => { let depth = 1; while (i < src.length && depth) { const c = src[i]; if (c === "'" || c === '"' || c === '`') readString(c, false); else { if (c === '{') depth++; else if (c === '}') depth--; i++; } } };
  function readString(q, keep) {
    i++; let buf = '';
    while (i < src.length && src[i] !== q) {
      if (src[i] === '\\') { buf += src[i + 1]; i += 2; continue; }
      if (q === '`' && src[i] === '$' && src[i + 1] === '{') { i += 2; skipExpr(); buf += ' '; continue; }
      buf += src[i++];
    }
    i++; if (keep) out.push(buf);
  }
  while (i < src.length) {
    const c = src[i];
    if (c === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (c === "'" || c === '"' || c === '`') { readString(c, true); continue; }
    i++;
  }
  return out.map((t) => t.replace(/<[^>]*>/g, ' ').trim()).filter((t) => /[A-Za-z]+ [A-Za-z]+/.test(t));
}

test('no text a person can read in the file says "program"', () => {
  const texts = userText(SOURCE);
  assert.ok(texts.some((t) => t.includes('Coach feedback')), 'the scan finds the screen text');
  assert.ok(texts.some((t) => t.includes('Your team has no season yet')), 'the scan finds the message text');
  assert.deepEqual(texts.filter((t) => /program/i.test(t)), []);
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
