// Why: if the hand-off card breaks, a judge in the wrong app sees no way out, or the link starts to carry data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { HANDOFF_APPS, HANDOFF_TEST_HOSTS, HANDOFF_NAMES_MAX, handoffHref, handoffLine, handoffAsk, handoffHtml } from './handoff.js';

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

test('the quiet form is one line of text with the same link words, icon and safe link, and no card box', () => {
  assert.equal(handoffAsk('events', ['A', 'A', 'B', 'C', 'D']), 'Judging A, B, C or another speech event?');
  assert.equal(handoffAsk('debate', []), 'Judging a debate event?');
  for (const app of Object.keys(HANDOFF_APPS)) {
    const html = handoffHtml(app, ['A'], { quiet: true });
    const all = nodes(html);
    assert.equal(all[0].tag, 'p');
    assert.equal(all[0].attrs.class, 'handoff-quiet');
    const links = all.filter((n) => n.tag === 'a');
    assert.equal(links.length, 1);
    assert.equal(links[0].attrs.href, HANDOFF_APPS[app].href);
    assert.equal(links[0].attrs.target, '_blank');
    assert.match(links[0].attrs.rel, /\bnoreferrer\b/);
    assert.equal(links[0].attrs.referrerpolicy, 'no-referrer');
    assert.equal(all.find((n) => n.tag === 'svg').attrs['aria-hidden'], 'true');
    assert.match(html, new RegExp('Judge this round in ' + HANDOFF_APPS[app].name));
    assert.match(html, /opens a new tab/);
    assert.doesNotMatch(html, /class="handoff"/);
  }
});

test('the address follows a fixed host map: test host to test host, every other host to the live address', () => {
  const rows = [
    ['events.tabulaspeech.dev', 'debate', 'https://debate.tabulaspeech.dev/'],
    ['debate.tabulaspeech.dev', 'events', 'https://events.tabulaspeech.dev/'],
    ['events.tabulaspeech.com', 'debate', 'https://debate.tabulaspeech.com/'],
    ['debate.tabulaspeech.com', 'events', 'https://events.tabulaspeech.com/'],
    ['localhost', 'debate', 'https://debate.tabulaspeech.com/'],
    ['127.0.0.1', 'events', 'https://events.tabulaspeech.com/'],
    ['example.org', 'debate', 'https://debate.tabulaspeech.com/'],
    ['', 'events', 'https://events.tabulaspeech.com/'],
    [undefined, 'debate', 'https://debate.tabulaspeech.com/'],
    ['__proto__', 'debate', 'https://debate.tabulaspeech.com/'],
    ['constructor', 'events', 'https://events.tabulaspeech.com/'],
    ['x.events.tabulaspeech.dev', 'debate', 'https://debate.tabulaspeech.com/'],
  ];
  for (const [host, app, want] of rows) assert.equal(handoffHref(app, host), want, host + ' -> ' + app);
  for (const to of Object.values(HANDOFF_TEST_HOSTS)) for (const href of Object.values(to)) {
    const u = new URL(href);
    assert.equal(u.search + u.hash + u.pathname, '/');
  }
  assert.match(handoffHtml('debate', [], { host: 'events.tabulaspeech.dev' }), /href="https:\/\/debate\.tabulaspeech\.dev\/"/);
  assert.match(handoffHtml('events', [], { host: 'debate.tabulaspeech.dev', quiet: true }), /href="https:\/\/events\.tabulaspeech\.dev\/"/);
  assert.throws(() => handoffHref('nope', 'localhost'));
});
