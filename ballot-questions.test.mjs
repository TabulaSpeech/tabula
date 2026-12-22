// "Questions to ask yourself" on the ballot: help text above the reason for decision. It holds no answers. The page
// parts are in ballot-questions.browser-test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
const text = (html) => html.replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const items = (list) => [...list.matchAll(/<li>([\s\S]*?)<\/li>/g)].map((m) => text(m[1]));
const PANEL = /<details class="b-ask[^>]*>[\s\S]*?<\/details>/.exec(read('index.html'))[0];
const GUIDE = read('learn/first-round-judge/index.html');

// Why: a judge who reads the guide first and the ballot later must meet the same questions; two lists would drift apart.
test('the questions are the guide\'s own list, word for word and in order', () => {
  const guide = items(/Then ask yourself:<\/p>\s*<ol>([\s\S]*?)<\/ol>/.exec(GUIDE)[1]);
  assert.equal(guide.length, 4);
  assert.deepEqual(items(PANEL), guide);
});

// Why: a link to a place that is gone drops the judge at the top of a long page in the middle of a decision.
test('the link in the page goes to the deciding part of the app\'s own guide, which exists', () => {
  const [, page, id] = /href="(learn\/first-round-judge\/)#([^"]+)"/.exec(PANEL);
  assert.equal(page, 'learn/first-round-judge/');
  assert.match(GUIDE, new RegExp('<h2 id="' + id + '">After the round: deciding</h2>'));
});

// Why: an answer box here would be one more thing to fill in, and its text could reach a ballot or a debater.
test('the panel is only text: no field, no saved value, no AI mark, and closed in the page itself', () => {
  assert.doesNotMatch(PANEL, /<(input|textarea|select|button)|data-bind|data-ai|data-tag|contenteditable/);
  assert.doesNotMatch(/<details[^>]*>/.exec(PANEL)[0], /\sopen/);
});
