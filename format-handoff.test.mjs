// Why: if the speech list drifts from events/defs or the hook moves, a speech judge in Tabula Debate finds no way to Speech Events, or debate shows more than one quiet line.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import vm from 'node:vm';
import { handoffHtml } from './core/handoff.js';

const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
const SRC = read('js/formatsetup.js');
const HTML = read('index.html');
// The list as the page runs it: the one const line, run on its own.
const listLine = (SRC.match(/^const SPEECH_EVENTS = Object\.freeze\(.*\);$/m) || [])[0] || '';
const SPEECH_EVENTS = vm.runInNewContext(listLine + '\nSPEECH_EVENTS');
const defIds = (dir) => readdirSync(new URL(dir, import.meta.url)).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(read(dir + f)).id);

test('the speech list covers every speech event file and Congress, and no debate format', () => {
  assert.ok(listLine, 'js/formatsetup.js has no SPEECH_EVENTS line');
  const ids = SPEECH_EVENTS.map((e) => e[0]);
  const want = [...new Set([...defIds('events/defs/'), ...defIds('events/defs/v2/'), 'congress'])].sort();
  assert.deepEqual([...ids].sort(), want);
  for (const f of ['ld', 'pf', 'policy', 'policy-hs', 'wsd', 'bq']) assert.ok(!ids.includes(f), f);
  for (const [, name] of SPEECH_EVENTS) assert.ok(name && !/[()]/.test(name), 'plain name: ' + name);
});

test('the format pick gets exactly one quiet line, to Speech Events, with plain names and no card box', () => {
  assert.equal(SRC.match(/TabulaCore\.handoff\./g).length, 1);
  assert.match(SRC, /^\$\('#format-pick'\)\.insertAdjacentHTML\('afterend', TabulaCore\.handoff\.handoffHtml\('events', SPEECH_EVENTS\.map\(\(e\) => e\[1\]\), \{ quiet: true, host: location\.hostname \}\)\);$/m);
  const html = handoffHtml('events', SPEECH_EVENTS.map((e) => e[1]), { quiet: true });
  assert.match(html, /^<p class="handoff-quiet">Judging Oratory, Interp, Extemp or another speech event\? <a /);
  assert.match(html, /Judge this round in Speech Events/);
  assert.doesNotMatch(html, /class="handoff"/);
  assert.match(html, /href="https:\/\/events\.tabulaspeech\.com\/"/);
});

test('the page loads the shared card and its styles, and the local helper serves both', () => {
  const bridge = read('bridge.mjs');
  assert.match(bridge, /FILES\['\/core\/handoff\.css'\] = 'core\/handoff\.css';/);
  assert.match(HTML, /<script type="module" src="core\/handoff\.js"><\/script>/);
  assert.match(HTML, /<link rel="stylesheet" href="core\/handoff\.css">/);
});
