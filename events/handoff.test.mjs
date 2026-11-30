// Why: if the debate list or the match drifts, a debate judge in Speech Events finds no way to Tabula Debate, or a speech judge is sent away from an event judged here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DEBATE_EVENTS, debateHandoffPlace, debateHandoffHtml, mountDebateHandoff } from './js/handoff.js';

const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
// Every speech event file (v1 and v2), as the words a judge may type for it.
const DEFS = [...readdirSync(new URL('defs/', import.meta.url)).filter((f) => f.endsWith('.json')).map((f) => 'defs/' + f),
  ...readdirSync(new URL('defs/v2/', import.meta.url)).filter((f) => f.endsWith('.json')).map((f) => 'defs/v2/' + f)]
  .map((f) => JSON.parse(read(f)));

test('the debate list names the five debate events, and not Congress', () => {
  assert.deepEqual(DEBATE_EVENTS.map((e) => e.name), ['Lincoln-Douglas', 'Public Forum', 'Policy', 'World Schools', 'Big Questions']);
  assert.ok(Object.isFrozen(DEBATE_EVENTS) && DEBATE_EVENTS.every(Object.isFrozen));
  for (const e of DEBATE_EVENTS) assert.doesNotMatch(e.name + ' ' + e.words, /congress/i);
});

test('a search for a debate event puts the card on top of the results', () => {
  for (const q of ['LD', 'ld', 'Lincoln-Douglas', 'lincoln', 'PF', 'public forum', 'Policy', 'pol', 'CX', 'World Schools', 'wsd', 'Big Questions', 'bq', 'debate', 'LD debate']) {
    assert.equal(debateHandoffPlace(q), 'top', q);
  }
});

test('no search puts the card at the end of the list, after every speech event', () => {
  assert.equal(debateHandoffPlace(''), 'end');
  assert.equal(debateHandoffPlace('   '), 'end');
  assert.equal(debateHandoffPlace(undefined), 'end');
});

test('Congress and every speech event judged here show no card', () => {
  for (const q of ['congress', 'Congressional Debate', 'Congressional', 'public address', 'poetry', 'p', 'po']) assert.equal(debateHandoffPlace(q), '', q);
  assert.ok(DEFS.length >= 17, 'the speech event files are read');
  for (const d of DEFS) for (const q of [d.id, d.name, d.short]) assert.equal(debateHandoffPlace(q), '', d.id + ': ' + q);
});

test('the card says where to go and names the debate events', () => {
  const html = debateHandoffHtml();
  assert.match(html, /Judge this round in Tabula Debate/);
  assert.match(html, /For Lincoln-Douglas, Public Forum, Policy, World Schools and Big Questions\./);
  assert.match(html, /href="https:\/\/debate\.tabulaspeech\.com\/"/);
});

test('mount adds the card at the place the search asks for, and nothing for other searches', () => {
  const calls = [];
  const el = { insertAdjacentHTML: (where, html) => calls.push([where, html]) };
  mountDebateHandoff(el, 'ld');
  mountDebateHandoff(el, '');
  mountDebateHandoff(el, 'oratory');
  mountDebateHandoff(null, 'ld');
  assert.deepEqual(calls.map((c) => c[0]), ['afterbegin', 'beforeend']);
  assert.ok(calls.every((c) => c[1] === debateHandoffHtml()));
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
