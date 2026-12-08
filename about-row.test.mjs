// The account menu's About row replaces the app footer (owner request, 2026-12-08). Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { readSource: read } = createRequire(import.meta.url)('./test-sources.js');
const HTML = read('index.html');
const ABOUT = read('about.html');
const panel = /<details class="account-nav" id="family-account">[\s\S]*?<div class="account-nav-panel">([\s\S]*?)\n    <\/div>\n  <\/details>/.exec(HTML)[1];

// Why: the owner said the footer took screen space with no value inside the app; it must not come back on any Debate screen.
test('the Debate app has no page footer', () => {
  assert.doesNotMatch(HTML, /class="app-foot/);
  assert.doesNotMatch(HTML.split('<main>')[1].split('</main>')[0], /Source code \(AGPL\)/);
});

// Why: About must stay one tap away in the account menu, last, after the app rows, and say that it opens a new tab.
test('the account menu ends with an About row that opens about.html in a new tab', () => {
  const rows = [...panel.matchAll(/<(a|div)\b[^>]*>/g)].map((m) => m[0]);
  const last = rows.at(-1);
  assert.match(last, /^<a class="account-about" href="about\.html" target="_blank" rel="noopener"/);
  assert.match(last, /aria-label="About Tabula Debate \(opens a new tab\)" data-brand-aria="About \{name\} \(opens a new tab\)"/);
  assert.match(panel, /<a class="account-about"[^>]*><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">[\s\S]*?<\/svg>About<\/a>/);
  assert.ok(panel.indexOf('id="family-mobile-tools"') < panel.indexOf('account-about'), 'About comes after the app rows');
});

// Why: the app is AGPL; with the footer gone, the About page is where a user finds the source code and the copyright.
test('about.html shows the copyright and the source code link', () => {
  assert.match(ABOUT, /© <span data-year>2026<\/span> <span data-brand-text="\{parent\}">Tabula Speech<\/span>/);
  assert.match(ABOUT, /<a href="https:\/\/github\.com\/TabulaSpeech\/tabula" rel="noopener">Source code \(AGPL\)<\/a>/);
});
