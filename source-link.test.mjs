// The app links to its source code: the account menu's About row opens about.html, which links the source. Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Why: the AGPL requires that users of the hosted app can find its source.
// CHANGED 2026-12-08 the owner asked to remove the app footer; the source link is now one step away, on the About page
// that the account menu's About row opens (about-row.test.mjs checks that row). Old lines:
//   test('the app footer links to the source code', () => {
//     const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
//     const foot = (/<p class="app-foot[^"]*">([\s\S]*?)<\/p>/.exec(html) || [])[1] || '';
//     assert.ok(foot.includes('<a href="https://github.com/TabulaSpeech/tabula" target="_blank" rel="noopener">Source code (AGPL)</a>'), 'footer: ' + foot);
test('the app reaches the source code through the About page', () => {
  const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
  const about = readFileSync(new URL('./about.html', import.meta.url), 'utf8');
  assert.match(html, /<a class="account-about" href="about\.html"/);
  assert.ok(about.includes('<a href="https://github.com/TabulaSpeech/tabula" rel="noopener">Source code (AGPL)</a>'), 'about.html links the source');
});
