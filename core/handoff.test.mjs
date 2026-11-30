// Why: if the hand-off card breaks, a judge in the wrong app sees no way out, or the link starts to carry data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { HANDOFF_APPS, HANDOFF_NAMES_MAX, handoffWords, handoffMatch, handoffLine, handoffHtml } from './handoff.js';

const { parseHtml, walk } = createRequire(import.meta.url)('../test-html.js');
const nodes = (html) => [...walk(parseHtml(html))];

test('the two apps have fixed addresses with no query, hash or path', () => {
  assert.equal(HANDOFF_APPS.debate.href, 'https://debate.tabulaspeech.com/');
  assert.equal(HANDOFF_APPS.events.href, 'https://events.tabulaspeech.com/');
  for (const a of Object.values(HANDOFF_APPS)) {
    const u = new URL(a.href);
    assert.equal(u.search + u.hash, '');
    assert.equal(u.pathname, '/');
  }
});

test('words split at punctuation and ignore case', () => {
  assert.deepEqual(handoffWords('Lincoln-Douglas (LD)'), ['lincoln', 'douglas', 'ld']);
  assert.deepEqual(handoffWords(''), []);
});

test('a search matches one term by whole word, or by a start of 3 letters or more', () => {
  const terms = ['Lincoln-Douglas LD', 'Policy CX'];
  assert.equal(handoffMatch('ld', terms), true);
  assert.equal(handoffMatch('LD', terms), true);
  assert.equal(handoffMatch('pol', terms), true);
  assert.equal(handoffMatch('lincoln douglas', terms), true);
  assert.equal(handoffMatch('po', terms), false, 'two letters are too few for a start match');
  assert.equal(handoffMatch('l', terms), false);
  assert.equal(handoffMatch('ld cx', terms), false, 'all words must fit one term');
  assert.equal(handoffMatch('', terms), false);
  assert.equal(handoffMatch('   ', terms), false);
  assert.equal(handoffMatch('ld', []), false);
});

test('the line names a short list in full, and a long one as the first few and "other"', () => {
  assert.equal(handoffLine('debate', ['A']), 'For A.');
  assert.equal(handoffLine('debate', ['A', 'B', 'C']), 'For A, B and C.');
  assert.equal(handoffLine('events', ['A', 'A', 'B']), 'For A and B.');
  const many = ['A', 'B', 'C', 'D', 'E', 'F'];
  assert.equal(handoffLine('events', many), 'For A, B, C, D and other speech events.');
  assert.equal(handoffLine('events', many.slice(0, HANDOFF_NAMES_MAX)), 'For A, B, C, D and E.');
  assert.equal(handoffLine('debate', []), 'For debate events.');
  assert.throws(() => handoffLine('nope', ['A']));
});

test('the card is one link to the fixed address, in a new tab, with no referrer, and a decorative icon', () => {
  for (const app of Object.keys(HANDOFF_APPS)) {
    const all = nodes(handoffHtml(app, ['A <b>', 'B']));
    const links = all.filter((n) => n.tag === 'a');
    assert.equal(links.length, 1);
    const a = links[0];
    assert.equal(a.attrs.href, HANDOFF_APPS[app].href);
    assert.equal(a.attrs.target, '_blank');
    assert.match(a.attrs.rel, /\bnoopener\b/);
    assert.match(a.attrs.rel, /\bnoreferrer\b/);
    assert.equal(a.attrs.referrerpolicy, 'no-referrer');
    const svg = all.find((n) => n.tag === 'svg');
    assert.equal(svg.attrs['aria-hidden'], 'true');
    assert.equal(svg.attrs.focusable, 'false');
    assert.ok(!all.some((n) => n.tag === 'b'), 'names are escaped');
  }
  assert.match(handoffHtml('debate', []), /Judge this round in Tabula Debate/);
  assert.match(handoffHtml('events', []), /Judge this round in Speech Events/);
  assert.match(handoffHtml('events', []), /opens a new tab/);
  assert.throws(() => handoffHtml('nope', []));
});
