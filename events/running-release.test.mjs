// Why: if the page named the newest deployed release instead of the one it runs, a judge's feedback email and backup file would point the team at the wrong code while an update waits.
// Tests for the release id the page carries in its own files (events/js/release.js, stamped by build-events.mjs via
// events/build-sw.mjs) and the "newer release is ready" line in Settings, About. Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { build } from '../build-events.mjs';
import { stampedRelease, RELEASE_FILE } from './build-sw.mjs';
import { tempDir } from '../test-temp.mjs';
import { BUILD } from './js/release.js';
import { releaseId } from './js/settings.js';
import { aboutHtml, lookupRelease, settingsHtml } from './js/settings-screen.js';
import { watchUpdates, updateWaiting, WAITING_TEXT, NOTICE_TEXT } from './js/update-gate.js';

const ROOT = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, ROOT), 'utf8');
const SHA = '1a2b3c4d5e6f7a8b9c0d1a2b3c4d5e6f7a8b9c0d';
const filesIn = (src) => { const ctx = { self: {} }; vm.runInNewContext(src, ctx); return ctx.self.TABULA_EVENTS_FILES; };

// Why: a stamped or changing repo copy would change the release hash with every commit and offer judges updates with no new code; an uncached copy would leave offline pages with no id.
test('the repo copy of release.js is empty, so the release hash does not change with each commit', () => {
  assert.deepEqual({ ...BUILD }, { sha: '', builtAt: '' });
  assert.ok(Object.isFrozen(BUILD));
  // The service worker caches release.js with the rest of the release, so the id is there offline.
  assert.ok(filesIn(read('events/sw-files.js')).includes(RELEASE_FILE));
});

// Why: the build writes this line into a script every judge runs; a bad value must never become code, and a lost line must stop the build.
test('stampedRelease writes the commit and build time, and only well-formed values', () => {
  const src = read('events/js/release.js');
  const out = stampedRelease(src, { sha: SHA, builtAt: '2026-11-30T10:20:30.000Z' });
  assert.match(out, /export const BUILD = Object\.freeze\(\{"sha":"1a2b3c4d5e6f7a8b9c0d1a2b3c4d5e6f7a8b9c0d","builtAt":"2026-11-30T10:20:30\.000Z"\}\);/);
  assert.equal(out.split('\n').length, src.split('\n').length, 'only the BUILD line changes');
  // Text that is not a commit or a time is not copied into a file the page runs.
  const odd = stampedRelease(src, { sha: "x'); alert(1); ('", builtAt: '<b>soon</b>' });
  assert.match(odd, /Object\.freeze\(\{"sha":"unknown","builtAt":""\}\)/);
  assert.match(stampedRelease(src, { sha: SHA + '-dirty', builtAt: '2026-11-30T10:20:30Z' }), /"sha":"[0-9a-f]{40}-dirty"/);
  // A release.js that lost its empty BUILD line stops the build, so no build ships without its id.
  assert.throws(() => stampedRelease('export const BUILD = {};', { sha: SHA }), /BUILD line is missing/);
});

// Why: the id is how the team traces a reported problem to code; it must name the build that made the files this page runs.
test('the id the built page shows matches the build that made its files (version.json)', async () => {
  const out = build(tempDir('events-release-'));
  const version = JSON.parse(readFileSync(join(out, 'version.json'), 'utf8'));
  const built = await import(pathToFileURL(join(out, RELEASE_FILE)).href);
  // assert.deepEqual({ ...built.BUILD }, version); // CHANGED: version.json also names the build's mode; the page's id is the commit and the time
  assert.deepEqual({ ...built.BUILD }, { sha: version.sha, builtAt: version.builtAt });
  // The service worker in the build caches that same stamped copy.
  assert.ok(filesIn(readFileSync(join(out, 'sw-files.js'), 'utf8')).includes(RELEASE_FILE));
  // What Settings shows, the backup carries and the email names: from the page's own file, with no network and no cache.
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('the release lookup used the network'); };
  try {
    const id = await lookupRelease({ build: built.BUILD, caches: null });
    assert.equal(id, releaseId({ version }));
    assert.match(id, /^[0-9a-f]{7}\+? \d{4}-\d{2}-\d{2}$|^build \d{4}-\d{2}-\d{2}$/);
  } finally { globalThis.fetch = realFetch; }
});

// Why: a judge in a room with no signal still needs a release id for the backup file and the feedback email.
test('offline: a built page still names its release, and the repo page falls back to the cache name', async () => {
  const built = { sha: SHA, builtAt: '2026-11-30T10:20:30.000Z' };
  // Two release caches exist while an update waits; a built page does not need either.
  const caches = { keys: async () => ['tabula-events-1111111aaaa', 'tabula-events-2222222bbbb'] };
  assert.equal(await lookupRelease({ build: built, caches }), '1a2b3c4 2026-11-30');
  assert.equal(await lookupRelease({ build: BUILD, caches }), 'offline 1111111');
});

// ---------- the waiting-update line ----------

// Why: the line explains why the id differs from the newest release; shown with no update waiting it would send judges to reload for nothing.
test('Settings, About shows the waiting line only when a newer release waits', () => {
  assert.equal(WAITING_TEXT, 'A newer release is ready. It starts when you reload.');
  assert.ok(!aboutHtml('1a2b3c4 2026-11-30').includes(WAITING_TEXT));
  assert.ok(!aboutHtml('1a2b3c4 2026-11-30', false).includes('set-update-waiting'));
  const html = aboutHtml('1a2b3c4 2026-11-30', true);
  assert.match(html, /Release: <span id="set-release">1a2b3c4 2026-11-30<\/span><\/p>\s*<p class="field-help" id="set-update-waiting">A newer release is ready\. It starts when you reload\.<\/p>/);
  const base = { page: 'about', settings: {}, ai: null, offline: null, kept: null, release: '1a2b3c4 2026-11-30' };
  assert.ok(!settingsHtml(base).includes(WAITING_TEXT));
  assert.ok(settingsHtml({ ...base, updateWaiting: true }).includes(WAITING_TEXT));
});

// A small page and worker registration: enough for watchUpdates to check and show its notice.
function fakeBrowser({ waiting }) {
  const listeners = {};
  const on = (name) => (type, fn) => { (listeners[name + type] = listeners[name + type] || []).push(fn); };
  const el = () => ({ style: {}, kids: [], setAttribute() {}, addEventListener() {}, append(...k) { this.kids.push(...k); }, remove() { this.removed = true; }, contains: () => false });
  const main = el();
  const doc = { createElement: el, getElementById: (id) => (id === 'main' ? main : null), body: el(), activeElement: null, addEventListener: on('doc') };
  const win = { setTimeout: (fn) => fn(), addEventListener: on('win'), location: { reload() {} } };
  const reg = { waiting: waiting ? { postMessage() {} } : null, addEventListener: on('reg') };
  const nav = { onLine: false, serviceWorker: { controller: {}, addEventListener: on('sw') } };
  return { reg, deps: { win, doc, nav, Channel: null }, main, fire: (name) => (listeners[name] || []).forEach((fn) => fn()) };
}

// Why: Settings reads this when it draws; if it lagged the worker (a stale flag), the line would show at the wrong times.
test('updateWaiting follows the update gate, offline too, and the notice text is unchanged', async () => {
  const quiet = () => ({ roundOpen: false, timerRunning: false });
  const none = fakeBrowser({ waiting: false });
  watchUpdates(Promise.resolve(none.reg), quiet, none.deps);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(updateWaiting(), false, 'no newer release: no line');

  const one = fakeBrowser({ waiting: true });
  let busy = { roundOpen: true, timerRunning: false };
  watchUpdates(Promise.resolve(one.reg), () => busy, one.deps);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(updateWaiting(), true, 'a newer release waits, even while a round holds the notice back');
  assert.equal(one.main.kids.length, 0, 'the notice itself still waits for a quiet page');
  busy = quiet();
  one.fire('winfocus');
  assert.equal(one.main.kids.length, 1);
  assert.equal(one.main.kids[0].kids[0].textContent, NOTICE_TEXT);
  // The waiting release took over and this tab reloaded into it: nothing waits.
  one.reg.waiting = null;
  assert.equal(updateWaiting(), false, 'read live: no event needed before Settings draws');
  one.reg.waiting = { postMessage() {} };
  assert.equal(updateWaiting(), true);
});

// Why: without the stamp every built page shows only the cache hash; a version.json fetch would again name the newest deployed release.
test('the deploy build stamps the release, and the page never fetches version.json', () => {
  assert.match(read('build-events.mjs'), /^\s*stampRelease\(out\);/m);
  const screen = read('events/js/settings-screen.js');
  assert.ok(!screen.includes('version.json'), 'settings-screen.js must not read the deployed version.json');
  assert.ok(!/\bfetch\(/.test(screen), 'settings-screen.js makes no network call');
});
