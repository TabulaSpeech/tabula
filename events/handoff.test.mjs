// Why: if the debate list or the match drifts, a debate judge in Speech Events finds no way to Tabula Debate, or a speech judge is sent away from an event judged here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { EVENT_LINES } from './js/guide.js';
import { GROUPS } from './js/picker.js';
import { searchText, searchMatch, DEBATE_EVENTS, debateHandoffShows, debateHandoffHtml, mountDebateHandoff } from './js/handoff.js';

const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
// Every speech event file (v1 and v2), as the words a judge may type for it.
const DEFS = [...readdirSync(new URL('defs/', import.meta.url)).filter((f) => f.endsWith('.json')).map((f) => 'defs/' + f),
  ...readdirSync(new URL('defs/v2/', import.meta.url)).filter((f) => f.endsWith('.json')).map((f) => 'defs/v2/' + f)]
  .map((f) => JSON.parse(read(f)));

test('the search text is lower case words with one space', () => {
  assert.equal(searchText('  Lincoln-Douglas (L.D.) '), 'lincoln douglas l d');
  assert.equal(searchText(''), '');
});

test('a search matches a whole name or alias, or a start of a name that goes past its first word', () => {
  assert.equal(searchMatch('ld', ['lincoln douglas'], ['ld']), true);
  assert.equal(searchMatch('worl', [], ['worlds']), false, 'an alias matches only whole');
  const phrases = ['lincoln douglas', 'policy', 'world schools'];
  assert.equal(searchMatch('Lincoln-Douglas', phrases), true);
  assert.equal(searchMatch('lincoln d', phrases), true);
  assert.equal(searchMatch('pol', phrases), true, 'a one-word phrase matches from 3 letters');
  assert.equal(searchMatch('world s', phrases), true);
  assert.equal(searchMatch('world', phrases), false, 'the first word alone of a longer phrase is not enough');
  assert.equal(searchMatch('lincoln', phrases), false);
  assert.equal(searchMatch('po', phrases), false, 'two letters are too few');
  assert.equal(searchMatch('policy debate', phrases), true, 'a trailing "debate" is ignored');
  assert.equal(searchMatch('policyx', phrases), false);
  assert.equal(searchMatch('', phrases), false);
  assert.equal(searchMatch('   ', phrases), false);
  assert.equal(searchMatch('policy', []), false);
});

test('the debate list names the five debate events, and not Congress', () => {
  assert.deepEqual(DEBATE_EVENTS.map((e) => e.name), ['Lincoln-Douglas', 'Public Forum', 'Policy', 'World Schools', 'Big Questions']);
  assert.ok(Object.isFrozen(DEBATE_EVENTS) && DEBATE_EVENTS.every(Object.isFrozen));
  for (const e of DEBATE_EVENTS) assert.doesNotMatch([e.name, ...e.also].join(' '), /congress/i);
});

test('a search for a debate event puts the card on top of the results', () => {
  for (const q of ['LD', 'ld', 'Lincoln-Douglas', 'lincoln', 'PF', 'public forum', 'Policy', 'pol', 'CX', 'World Schools', 'wsd', 'Big Questions', 'bq', 'debate', 'LD debate',
    'Worlds', 'WS', 'cross-ex', 'cross ex', 'policy-hs', 'debates', 'debating', 'big q', 'l.d.', 'p.f.', 'team policy', 'Lincoln', 'Douglas', 'Forum']) {
    assert.equal(debateHandoffShows(q), true, q);
  }
});

test('no search shows no card', () => {
  for (const q of ['', '   ', undefined]) assert.equal(debateHandoffShows(q), false, String(q));
});

test('Congress and every speech event judged here show no card', () => {
  for (const q of ['congress', 'Congressional Debate', 'Congressional', 'public address', 'poetry', 'p', 'po',
    'world', 'question', 'public', 'big', 'cross', 'exam', 'schools', 'for', 'pub', 'sch', 'que', 'questions']) assert.equal(debateHandoffShows(q), false, q);
  assert.ok(DEFS.length >= 17, 'the speech event files are read');
  for (const d of DEFS) for (const q of [d.id, d.name, d.short]) assert.equal(debateHandoffShows(q), false, d.id + ': ' + q);
  // The picker also searches each event's line; no word of a line, a chip or a group title may show the card.
  const words = [...Object.values(EVENT_LINES), ...GROUPS.map((g) => g.title), 'Question Title Pair Prep in room Pro then con Timer you set Points per speech Top 8']
    .flatMap((t) => searchText(t).split(' ')).filter(Boolean);
  assert.ok(words.length > 50, 'the line words are read');
  for (const w of new Set(words)) assert.equal(debateHandoffShows(w), false, 'line word: ' + w);
});

test('the card says where to go and names the debate events', () => {
  const html = debateHandoffHtml();
  assert.match(html, /Judge this round in Tabula Debate/);
  assert.match(html, /For Lincoln-Douglas, Public Forum, Policy, World Schools and Big Questions\./);
  assert.match(html, /href="https:\/\/debate\.tabulaspeech\.com\/"/);
});

test('mount puts the card on top of the list for a debate search, and nothing for other searches', () => {
  const calls = [];
  const el = { insertAdjacentHTML: (where, html) => calls.push([where, html]) };
  mountDebateHandoff(el, 'ld');
  mountDebateHandoff(el, '');
  mountDebateHandoff(el, 'oratory');
  mountDebateHandoff(null, 'ld');
  assert.deepEqual(calls.map((c) => c[0]), ['afterbegin']);
  assert.ok(calls.every((c) => c[1] === debateHandoffHtml()));
  const test = [];
  mountDebateHandoff({ insertAdjacentHTML: (w, html) => test.push(html) }, 'ld', 'events.tabulaspeech.dev');
  assert.match(test[0], /href="https:\/\/debate\.tabulaspeech\.dev\/"/, 'a test host links to the test host');
});

test('the picker draws the card each time it draws the list, and the page links the card styles', () => {
  const src = read('js/picker-screen.js');
  assert.match(src, /^import \{ mountDebateHandoff \} from '\.\/handoff\.js';$/m);
  assert.equal(src.match(/mountDebateHandoff\(/g).length, 1);
  assert.match(src, /innerHTML = pickerListHtml\([^\n]*\n\s*mountDebateHandoff\(\$\('#pk-list'\), \$\('#pk-search'\)\.value\);/);
  assert.match(read('index.html'), /<link rel="stylesheet" href="\.\.\/core\/handoff\.css">/);
});

test('the hand-off makes no network call and stores nothing', () => {
  for (const f of ['js/handoff.js', '../core/handoff.js']) assert.doesNotMatch(read(f), /\bfetch\(|XMLHttpRequest|sendBeacon|localStorage|indexedDB|navigator\./, f);
});
