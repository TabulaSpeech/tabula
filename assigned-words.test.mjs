// Assigned rounds: the words in the feature's own files (both apps). Run with: node --test
// Two neutral words are checked here. The rest of the word list is private: when TABULA_LEAK_TERMS names the private
// list (as for check-publish.mjs), every term in it is checked too; without it, that part is skipped.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

// The feature's own files, in both apps. This file is left out: it has to name the words it looks for.
const OWN = ['core/assigned.js', 'core/assigned.test.mjs', 'logic/assigned.js', 'js/assigned.js', 'assigned.test.js', 'assigned.browser-test.mjs',
  'events/js/assigned.js', 'events/js/assigned-screen.js', 'events/js/assigned-flags.js', 'events/assigned.test.mjs', 'events/assigned.browser-test.mjs', 'assigned-sw.test.mjs'];
// A word matches only as a whole word: a letter, digit, _, $, - or a dot next to it makes it part of another name
// (location.host, hostname, tabula), so those do not match.
const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const whole = (t, flags = 'i') => new RegExp('(?<![\\w$.-])' + esc(t) + '(?![\\w$-])', flags);
const NEUTRAL = [whole('host'), whole('tab')];
const hits = (text, words) => text.split('\n').flatMap((line, i) => words.filter((w) => w.test(line)).map((w) => (i + 1) + ': ' + w.source));
const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
const LIST = process.env.TABULA_LEAK_TERMS;
const privateWords = () => readFileSync(LIST, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map((t) => whole(t));

// Why: the matcher is the only guard on these files; if it missed a planted word, or flagged a name that only holds
// the word, the tests below would either pass on a leak or fail for nothing.
test('the word matcher finds whole words only', () => {
  assert.equal(hits('the host said', NEUTRAL).length, 1);
  assert.equal(hits('a new tab', NEUTRAL).length, 1);
  assert.equal(hits('two words here', [whole('two words')]).length, 1);
  assert.deepEqual(hits('location.host; hostname; tabula; tabIndex; my-tab', NEUTRAL), []);
});

// Why: these files are public. A neutral word from the list would say more than "assigned rounds" about the feature.
test('the feature\'s own files hold neither neutral word', () => {
  for (const f of OWN) assert.deepEqual(hits(read(f), NEUTRAL), [], f);
});

// Why: the private list holds words that must never be public; they are read only from that list, never written here.
test('the feature\'s own files hold no term from the private list (when TABULA_LEAK_TERMS is set)', { skip: !(LIST && existsSync(LIST)) && 'TABULA_LEAK_TERMS is not set' }, () => {
  const words = privateWords();
  assert.ok(words.length > 0, 'the private list is empty');
  for (const f of OWN) assert.deepEqual(hits(read(f), words), [], f);
});
