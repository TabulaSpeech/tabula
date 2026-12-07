// Why: grace words or a red track read as a judged result, and a lost run loses the student's work.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadEventData } from './js/data.js';
import { speakerViewHtml } from './js/speaker-view.js';
import { timerFace, signalPoints } from './js/timer.js';
import { PATTERNS } from './js/timer-cue.js';
import { trackHtml } from './js/time-track.js';
import {
  practiceFace, practiceTrack, practiceTrackLabel, practiceTrackHtml, practiceSpeakerModel, practiceCue, clockCardHtml, stickyHtml,
} from './practice/practice-track.js';
import { practiceGrace, practiceEvents } from './practice/practice-room.js';
import { pieceHtml } from './practice/practice-pieces-view.js';
import { createPracticeStore } from './practice/practice-api.js';

const DATA = await loadEventData(async (p) => JSON.parse(readFileSync(new URL(p, import.meta.url))));
const EVENTS = practiceEvents(DATA);
const eventOf = (id) => EVENTS.find((e) => e.id === id) || null;
const NOW = new Date(2026, 11, 7, 12, 0, 0).getTime();
const LIMIT = 600;
const G = practiceGrace();

// A timing with `used` seconds on the clock: running (it ends at NOW + the time left) or stopped.
const running = (used) => ({ run: { kind: 'speech', endAt: NOW + (LIMIT - used) * 1000, startLeft: LIMIT }, runs: [], usedMs: 0 });
const stopped = (used) => ({ run: null, runs: [{ kind: 'speech', startedAt: NOW - used * 1000, stoppedAt: NOW }], usedMs: used * 1000 });
const face = (tm) => practiceFace(tm, LIMIT, G, NOW);
const track = (tm) => practiceTrack(tm, 'hi', face(tm), LIMIT, G, NOW);
const card = (tm) => clockCardHtml({ face: face(tm), track: track(tm), canMark: true, note: '', noteMax: 140 });
const speaker = (tm) => practiceSpeakerModel(timerFace({ timing: tm }, LIMIT, G, NOW), face(tm), { limit: LIMIT, code: 'HI' });

// What a person reads (a copy of practice-words.test.mjs readable).
function readable(html) {
  const attrs = [...html.matchAll(/\s(?:aria-label|title|placeholder|value)="([^"]*)"/g)].map((m) => m[1]);
  const text = html.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"');
  return (text + ' \n ' + attrs.join(' \n ')).replace(/[ \t]+/g, ' ');
}

test('face: the line under the digits is "of 10:00" under, at and over the limit', () => {
  for (const used of [468, 600, 639]) for (const tm of [running(used), stopped(used)]) assert.equal(face(tm).sub, 'of 10:00', 'used ' + used);
  assert.equal(face(stopped(468)).digits, '7:48');
  assert.equal(face(stopped(639)).digits, '10:39');
  assert.equal(face(stopped(639)).over, true);
  assert.equal(face(stopped(600)).over, false);
  assert.deepEqual(['Ready', 'Running', 'Stopped'], [face({ run: null, runs: [], usedMs: 0 }).word, face(running(10)).word, face(stopped(10)).word]);
});

test('face: over the limit, is-over is on the two digit lines only', () => {
  const html = card(stopped(639)); // the card holds the sticky bar (stickyHtml)
  assert.ok(html.includes(stickyHtml(face(stopped(639)), track(stopped(639)))));
  const tinted = [...html.matchAll(/<[^>]*class="[^"]*\bis-over\b[^"]*"[^>]*>/g)].map((m) => (/id="([^"]+)"/.exec(m[0]) || [])[1]);
  assert.deepEqual(tinted.sort(), ['pr-digits', 'pr-mini-digits']);
  assert.doesNotMatch(card(stopped(468)), /is-over/);
});

test('track: the speech zone only, no grace or over zone, at any time', () => {
  for (const tm of [running(0), running(468), running(639), stopped(639)]) {
    const kinds = track(tm).model.zones.map((z) => z.kind);
    assert.deepEqual(kinds, ['speech']);
  }
  assert.doesNotMatch(card(stopped(639)), /track-zone z-(?:over|grace)/);
});

test('track label: the limit, the signals, the time used and "over the limit"; never grace', () => {
  const under = practiceTrackLabel(track(stopped(468)).model);
  assert.match(under, /^Time track: 10:00 limit\./);
  assert.match(under, /Signals at 5 min left, 4 min left, 3 min left, 2 min left, 1 min left, 0:30 left, time\./);
  assert.match(under, /7:48 used\./);
  assert.doesNotMatch(under, /over/);
  const over = practiceTrackLabel(track(stopped(639)).model);
  assert.match(over, /10:39 used\. 0:39 over the limit\./);
  for (const s of [under, over]) assert.doesNotMatch(s, /grace/i);
  assert.match(practiceTrackHtml(track(stopped(639)).model, 'pr-track'), /id="pr-track"[\s\S]*role="img" aria-label="Time track: 10:00 limit\./);
});

test('signals: no grace, no "Grace is over" point; 5..1 min, 0:30 and 0 stay', () => {
  assert.equal(G, 0);
  const pts = signalPoints(LIMIT, G);
  assert.deepEqual(pts.map((p) => p.at), [300, 240, 180, 120, 60, 30, 0]);
  assert.ok(!pts.some((p) => /grace/i.test(p.label)));
});

test('cue: at 0 the cue says "Time" with two taps; nothing fires after the limit', () => {
  let state = null;
  const fired = [];
  for (let used = 590; used <= 700; used++) {
    const res = practiceCue(state, face(running(used)), LIMIT, G);
    state = res.state;
    if (res.cue) fired.push(Object.assign({ used }, res.cue));
  }
  assert.equal(fired.length, 1);
  assert.equal(fired[0].used, 600);
  assert.equal(fired[0].text, 'Time');
  assert.deepEqual([...fired[0].pattern], [...PATTERNS.grace]);
  // A point before the limit keeps its own words and one tap.
  const one = practiceCue(null, face(running(0)), LIMIT, G);
  const at60 = practiceCue(one.state, face(running(540)), LIMIT, G);
  assert.equal(at60.cue.text, '1 minute left');
  assert.deepEqual([...at60.cue.pattern], [...PATTERNS.point]);
});

test('speaker view: phase words kept, every tone neutral, stage never grace or over', () => {
  assert.equal(speaker(running(540)).phase.word, '1:00 left');
  assert.equal(speaker(running(600)).phase.word, 'Time');
  assert.equal(speaker(running(639)).phase.word, 'Over time');
  for (const used of [0, 100, 540, 600, 601, 639, 700]) {
    for (const tm of [running(used), stopped(used)]) {
      const m = speaker(tm);
      assert.ok(!['err', 'caution'].includes(m.phase.tone), 'tone ' + m.phase.tone + ' at ' + used);
      assert.ok(!['grace', 'over'].includes(m.stage), 'stage ' + m.stage + ' at ' + used);
      assert.equal(m.sub, 'of 10:00');
      assert.equal(m.digits, face(tm).digits);
    }
  }
  assert.equal(speaker(running(639)).stage, 'practice-over');
  assert.equal(speaker(running(468)).stage, 'speaking');
  assert.equal(speaker(stopped(639)).stage, 'stopped');
  assert.equal(speaker({ run: null, runs: [], usedMs: 0 }).stage, 'ready');
  // The phase key changes at each signal, so the live region still speaks.
  assert.notEqual(speaker(running(540)).phase.key, speaker(running(600)).phase.key);
});

test('words: the card and the speaker view over time say no grace, late, lap or section number', () => {
  for (const tm of [running(639), stopped(639)]) {
    const m = speaker(tm);
    const texts = [card(tm), speakerViewHtml(m, practiceTrackHtml(track(tm).model, 'sv-track'))].map(readable);
    for (const s of texts) {
      for (const w of ['grace', 'late', 'lap']) assert.doesNotMatch(s, new RegExp('\\b' + w + '\\b', 'i'), w + ' in: ' + s.slice(0, 160));
      assert.doesNotMatch(s, /\bSection \d/);
    }
  }
});

test('pieces: a row both current and final shows "Final" only; a row only current shows "Current"', () => {
  const m = new Map();
  const store = { get: (k, f) => (m.has(k) ? structuredClone(m.get(k)) : f), set: (k, v) => { m.set(k, structuredClone(v)); return true; }, del: (k) => { m.delete(k); return true; } };
  let t = NOW - 3 * 86400000;
  const practice = createPracticeStore(store, { now: () => t, nav: null });
  const p = practice.addPiece({ label: 'A Quiet Room', event: 'hi', partnerCode: '', versionLabel: 'Starting cut' });
  t += 86400000; practice.addVersion(p.id, { label: 'Second cut' });
  const rowOf = (html, label) => html.split('<li').find((r) => r.includes(label)) || '';
  let page = pieceHtml(practice.piece(p.id), eventOf);
  assert.match(rowOf(page, 'Second cut'), /<strong>Current<\/strong>/);
  assert.doesNotMatch(rowOf(page, 'Starting cut'), /Current|Final/);
  practice.setFinal(p.id, practice.piece(p.id).currentVersionId);
  page = pieceHtml(practice.piece(p.id), eventOf);
  assert.match(rowOf(page, 'Second cut'), /<strong>Final<\/strong>/);
  assert.doesNotMatch(rowOf(page, 'Second cut'), /Current/);
  practice.setFinal(p.id, practice.piece(p.id).versions.find((v) => v.label === 'Starting cut').id);
  page = pieceHtml(practice.piece(p.id), eventOf);
  assert.match(rowOf(page, 'Second cut'), /<strong>Current<\/strong>/);
  assert.match(rowOf(page, 'Starting cut'), /<strong>Final<\/strong>/);
});

test('track markup: practiceTrackHtml is trackHtml with the practice label', () => {
  for (const tm of [running(0), stopped(468), stopped(639)]) {
    const m = track(tm).model;
    const label = (h) => /aria-label="([^"]*)"/.exec(h)[1];
    const mine = practiceTrackHtml(m, 'pr-track');
    const theirs = trackHtml(m, { id: 'pr-track' });
    assert.equal(mine.replace(label(mine), 'L'), theirs.replace(label(theirs), 'L'));
  }
});
