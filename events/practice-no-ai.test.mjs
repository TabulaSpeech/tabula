// Why: an AI or network path in practice sends a student's work off the device.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { jsRefs } from './build-sw.mjs';

const ROOT = new URL('../', import.meta.url);
const FOLDER = new URL('./practice/', import.meta.url);
const rel = (u) => u.href.slice(ROOT.href.length);

// Every module practice-screen.js reaches by a static import or re-export (the same reader the offline cache uses).
function walk(start) {
  const seen = new Set();
  const todo = [start];
  while (todo.length) {
    const u = todo.pop();
    const path = rel(u);
    if (seen.has(path)) continue;
    seen.add(path);
    for (const ref of jsRefs(readFileSync(u, 'utf8'), path)) todo.push(new URL(ref, u));
  }
  return [...seen].sort();
}

const BANNED_MODULES = [/(^|\/)page-ai[^/]*\.js$/, /(^|\/)ai-[^/]*\.js$/, /^core\/ai[^/]*\.js$/, /(^|\/)settings[^/]*\.js$/, /(^|\/)room-comparison[^/]*\.js$/, /(^|\/)cleanup[^/]*\.js$/, /(^|\/)timer-view\.js$/, /(^|\/)timer-cue-view\.js$/];

test('no AI, settings or comparison module is reachable from the practice screen', () => {
  const files = walk(new URL('practice-screen.js', FOLDER));
  assert.ok(files.includes('events/practice/practice-room.js') && files.includes('events/js/timer.js'), 'the walk reaches the room and the timer rules');
  for (const f of files) for (const re of BANNED_MODULES) assert.doesNotMatch(f, re, f + ' is reachable from practice-screen.js');
});

// The modules a file in events/practice/ may import directly. icons.js and status-pill.js are plain HTML helpers
// (the icon sprite and the status pill) with no imports of their own beyond core/sheets.js.
const ALLOWED = new Set(['timer.js', 'timer-card-html.js', 'time-track.js', 'timer-cue.js', 'adjust-time.js', 'speaker-view.js', 'wake-lock.js',
  'picker.js', 'rooms.js', 'store.js', 'icons.js', 'status-pill.js'].map((n) => 'events/js/' + n).concat(['events/season/season.js']));
test('each file in events/practice/ imports only from the allowed list', () => {
  for (const n of readdirSync(fileURLToPath(FOLDER)).filter((x) => x.endsWith('.js'))) {
    const u = new URL(n, FOLDER);
    for (const ref of jsRefs(readFileSync(u, 'utf8'), rel(u))) {
      const to = rel(new URL(ref, u));
      assert.ok(to.startsWith('events/practice/') || /^core\/[^/]+\.js$/.test(to) || ALLOWED.has(to), n + ' imports ' + to);
    }
  }
});

test('no network, recording or AI call in events/practice/', () => {
  const names = readdirSync(fileURLToPath(FOLDER)).filter((n) => n.endsWith('.js'));
  assert.ok(names.includes('practice-screen.js'));
  const BAD = [/\bfetch\s*\(/, /\bXMLHttpRequest\b/, /\bsendBeacon\b/, /\bWebSocket\b/, /\bgetUserMedia\b/, /\bMediaRecorder\b/, /\benv\.ai\b/, /\.ai\./, /\bcreatePageAI\b/, /\bEventSource\b/];
  for (const n of names) {
    const src = readFileSync(new URL(n, FOLDER), 'utf8');
    for (const re of BAD) assert.doesNotMatch(src, re, n + ' has ' + re);
  }
});
