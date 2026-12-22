// The one door for AI (core/policy.js createAiDoor). AI is off unless the server allows it, so no page code may start an
// AI or transcription request any other way. This reads the source of both apps; the runtime half is in
// core/policy.test.mjs, hosted.test.js, events/page-ai.test.mjs and ai-off.browser-test.mjs. Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
const dir = (d) => readdirSync(new URL(d, import.meta.url)).filter((f) => /\.m?js$/.test(f) && !/test/.test(f)).map((f) => d + f);
const FILES = ['app.js', 'keys.js', 'tour.js', 'logic.js', 'providers.js', ...dir('js/'), ...dir('logic/'), ...dir('core/'), ...dir('assets/'), ...dir('events/js/'), ...dir('events/js/help/'), ...dir('events/practice/'), ...dir('events/sample-guide/'), 'sw.js', 'events/sw.js', 'learn/check.js'];
const code = (src) => src.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
// Everything that can start a request, speech recognition or a provider's client.
// CHANGED: more ways are found (was: no Image, Worker, or fetch taken from window under another name).
const WAYS = /(?<![\w.$])(?:window\.|globalThis\.|self\.|w\.|o\.|root\.)?fetch\(|sendBeacon\(|new (?:XMLHttpRequest|WebSocket|EventSource|Anthropic|SR|SpeechRecognition|webkitSpeechRecognition)\b|\brec\.start\(\)|getUserMedia\(L\.|new (?:Image|Worker|SharedWorker)\(|\b(?:window|globalThis|self)\.fetch\b(?!\()|= *fetch *[;,)]|\[['"`]fetch['"`]\]|\{[^{}\n]*\bfetch\b[^{}\n]*\} *= *(?:window|globalThis|self)\b/g;

// The known ones, as file: count. The account, assigned-round and practice files talk only to this site's own /api/v1, and
// the last group is the door itself with the files behind it. A new entry here must say which.
const KNOWN = {
  // Not AI: this site's account, rounds, documents and own files.
  'js/account.js': 2, 'js/docs.js': 1, 'js/judging.js': 1, 'core/assigned-client.js': 2, 'core/assigned.js': 4, 'assets/assigned-sw.js': 1, 'events/js/app.js': 1,
  'events/js/practice-feedback.js': 1, 'sw.js': 2, 'events/sw.js': 1,
  // CHANGED: the round code screen (off now) opens a round and sends its ballot to this site's own /api/v1. No AI.
  'events/js/round-code.js': 1,
  // caps.js: the door's own fetch, the question to the account server, and the local fixture file.
  'js/caps.js': 3,
  // page-ai.js: the question to the account server, and the fetch ai-key.js uses inside the door.
  'events/js/page-ai.js': 2, 'events/js/ai-key.js': 1,
  'js/ai.js': 1, // the provider's client, given aiFetch (checked below)
  'js/recording.js': 4, // the browser's speech service inside aiRequest (below), and the microphone (blocked by the headers)
};
const ways = (src) => (code(src).match(WAYS) || []).length;

// Why: a request started beside the door would leave the browser with a judge's key while AI is off.
test('no page code starts a request outside the known list', () => {
  const found = Object.fromEntries(FILES.map((f) => [f, ways(read(f))]).filter(([, n]) => n));
  assert.deepEqual(found, KNOWN);
});
// Why: the known AI files must still go through the door; a plain fetch there would skip the server's answer.
test('the AI files start their requests inside the door', () => {
  assert.match(read('js/caps.js'), /const aiFetch = async \(need, url, init\) => aiRequest\(need, \(\) => fetch\(url, init\)\);/);
  assert.match(read('js/ai.js'), /new Anthropic\(\{ apiKey: keys\.anthropic, dangerouslyAllowBrowser: true, fetch: \(url, init\) => aiFetch\(/);
  assert.match(read('js/recording.js'), /const listen = \(\) => aiRequest\(\{ feature: 'transcription', own: false \}, \(\) => rec\.start\(\)\);/);
  assert.match(read('events/js/ai-key.js'), /o\.door\.start\(\{ feature, own: true \}, \(\) => o\.fetch\(/);
  // The hosted, limits, helper and upload addresses are used only as an aiFetch argument.
  for (const [f, n] of [['js/ai.js', 4], ['js/limits.js', 1], ['js/settings.js', 1], ['js/recording.js', 1]]) assert.ok((code(read(f)).match(/aiFetch\(/g) || []).length >= n, f);
});
// Why: only the files that build provider requests may name a provider's address. A new file that does is a new way out.
test('AI addresses are named only in the files behind the door', () => {
  const named = FILES.filter((f) => /https:\/\/(?:api\.(?:anthropic|openai|x)\.|generativelanguage|openrouter\.ai\/api)|['"`]\/api\/(?:ai|health|v1\/ai)/.test(code(read(f)))).sort();
  assert.deepEqual(named, ['core/ai.js', 'js/ai.js', 'js/recording.js', 'js/settings.js', 'logic/hosted.js', 'logic/limits.js']);
});
// Why: a check that cannot fail proves nothing.
test('negative: a new fetch, a beacon and a second speech start are found', () => {
  assert.equal(ways("const r = await fetch('/x');"), 1);
  assert.equal(ways('navigator.sendBeacon(u, b); new WebSocket(u); window.fetch(u);'), 3);
  assert.equal(ways('// fetch(u)\nrec.start();'), 1);
  assert.equal(ways('aiFetch(need, u); refetch(u);'), 0);
});
