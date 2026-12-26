// Why: a banned word or a count on a student screen reads as a grade.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadEventData } from './js/data.js';
import { adjustModel, adjustSheetHtml } from './js/adjust-time.js';
// CHANGED 2026-12-07 because practice shows no grace. Old line: import { speakerModel, speakerViewHtml } from './js/speaker-view.js';
import { speakerViewHtml } from './js/speaker-view.js';
import { timerFace, signalPoints } from './js/timer.js';
// CHANGED 2026-12-07 because practice shows no grace. Old line: import { practiceFace, practiceTrack, clockCardHtml, stickyHtml, adjustPrimary } from './practice/practice-track.js';
import { practiceFace, practiceTrack, practiceTrackHtml, practiceSpeakerModel, clockCardHtml, stickyHtml, adjustPrimary } from './practice/practice-track.js';
// CHANGED 2026-12-07 because practice shows no grace. Old line: import { roomHtml, chipsHtml, eventSheetHtml, pieceSheetHtml, practiceEvents, readLimit, STORED_LINE } from './practice/practice-room.js';
import { roomHtml, chipsHtml, eventSheetHtml, pieceSheetHtml, practiceEvents, readLimit, STORED_LINE, practiceGrace } from './practice/practice-room.js';
import { homeHtml } from './practice/practice-home.js';
import { groupRuns, runsPageHtml, runBodyHtml, runRowHtml, homeSub, runsPageSub } from './practice/practice-runs-view.js';
import { shelfHtml, pieceHtml, newPieceHtml } from './practice/practice-pieces-view.js';
import { seasonSheetHtml } from './practice/practice-season.js';
import { practiceRowHtml } from './practice/practice-row.js';
import { createPracticeStore, MARKS_MAX } from './practice/practice-api.js';

const DATA = await loadEventData(async (p) => JSON.parse(readFileSync(new URL(p, import.meta.url))));
const EVENTS = practiceEvents(DATA);
const eventOf = (id) => EVENTS.find((e) => e.id === id) || null;
const NOW = new Date(2026, 11, 7, 12, 0, 0).getTime();
const DAY = 86400000;

function memoryStore() {
  const m = new Map();
  return { get: (k, f) => (m.has(k) ? structuredClone(m.get(k)) : f), set: (k, v) => { m.set(k, structuredClone(v)); return true; }, del: (k) => { m.delete(k); return true; } };
}

// Every practice screen and sheet, as HTML text, with a busy store: two pieces (one Duo, one with a Final version),
// many runs over many days with marks and notes, over and under the limit.
function everyScreen() {
  let t = NOW - 30 * DAY;
  const practice = createPracticeStore(memoryStore(), { now: () => t, nav: null });
  const hi = practice.addPiece({ label: 'A Quiet Room', event: 'hi', partnerCode: '', versionLabel: 'Starting cut' });
  t += DAY; practice.addVersion(hi.id, { label: 'Second cut' });
  t += DAY; practice.addVersion(hi.id, { label: 'Third cut' });
  practice.setFinal(hi.id, practice.piece(hi.id).versions[1].id);
  const duo = practice.addPiece({ label: 'Paper Boats', event: 'duo', partnerCode: 'B07', versionLabel: 'First version' });
  for (let i = 0; i < 40; i++) {
    t = NOW - i * DAY / 3;
    const piece = i % 2 ? duo : practice.piece(hi.id);
    const dur = (i % 3 ? 420 + i * 7 : 630) * 1000;
    practice.saveRun({ event: piece.event, pieceId: piece.id, versionId: piece.currentVersionId, startedAt: t, endedAt: t + dur, durationMs: dur, prepMs: null, firstLabel: '',
      marks: Array.from({ length: Math.min(MARKS_MAX, 6) }, (_, k) => ({ atMs: (k + 1) * 55000, label: '' })), note: 'Hold the pause after the turn', customLimit: i % 5 ? null : 480 });
  }
  const names = { pieceOf: (id) => practice.piece(id), eventOf };
  const runs = practice.allRuns();
  const out = [];
  out.push(homeHtml({ last: { event: eventOf('hi'), piece: practice.piece(hi.id), version: practice.piece(hi.id).versions[2] }, runs: practice.recentRuns(3), names, firstRun: false }));
  out.push(homeHtml({ last: null, runs: [], names, firstRun: true }));
  out.push(runsPageHtml(groupRuns(runs, NOW), names), runsPageHtml([], names));
  for (const r of runs.slice(0, 8)) out.push(runBodyHtml(r, names, DATA.events.get(r.event)), runRowHtml(r, names, homeSub), runRowHtml(r, names, runsPageSub));
  out.push(shelfHtml(practice.pieces(), eventOf), shelfHtml([], eventOf));
  for (const p of practice.pieces()) out.push(pieceHtml(p, eventOf));
  out.push(newPieceHtml(EVENTS, 'duo'), newPieceHtml(EVENTS, 'hi'), seasonSheetHtml(), practiceRowHtml(), STORED_LINE);
  out.push(eventSheetHtml(EVENTS, 'hi', null), eventSheetHtml(EVENTS, 'duo', 480), pieceSheetHtml(practice.pieces(), hi.id), pieceSheetHtml([], null));
  out.push(readLimit('99:99').error || '', readLimit('0:00').error || '');
  const timings = [
    { run: null, runs: [], usedMs: 0 },
    { run: { kind: 'speech', endAt: NOW + 466000, startLeft: 600 }, runs: [], usedMs: 0 },
    { run: null, runs: [{ kind: 'speech', startedAt: NOW - 134000, stoppedAt: NOW }], usedMs: 134000 },
    { run: null, runs: [{ kind: 'speech', startedAt: NOW - 700000, stoppedAt: NOW }], usedMs: 700000 },
    { run: { kind: 'speech', endAt: NOW - 50000, startLeft: 600 }, runs: [], usedMs: 0 },
  ];
  for (const tm of timings) {
    for (const limit of [600, 420]) {
      // CHANGED 2026-12-07 because practice shows no grace. Old line: const f = practiceFace(tm, limit, 30, NOW);
      const f = practiceFace(tm, limit, practiceGrace(), NOW);
      // CHANGED 2026-12-07 because practice shows no grace. Old line: const track = practiceTrack(tm, 'hi', f, limit, 30, NOW);
      const track = practiceTrack(tm, 'hi', f, limit, practiceGrace(), NOW);
      const piece = practice.piece(hi.id);
      for (const canMark of [true, false]) {
        out.push(roomHtml({ title: 'Practice Humorous Interpretation', chips: chipsHtml({ event: eventOf('hi'), limit, custom: limit !== 600, piece, version: piece.versions[0], running: f.running }), card: clockCardHtml({ face: f, track, canMark, note: 'Hold the pause', noteMax: 140 }), intro: true }));
      }
      out.push(stickyHtml(f, track));
      out.push(adjustSheetHtml(adjustModel({ title: 'Adjust time', limit, used: () => f.used, nudge: false, primary: { label: () => adjustPrimary(f.stage) } })));
      // CHANGED 2026-12-07 because practice shows no grace. Old line: const tf = timerFace({ timing: tm }, limit, 30, NOW);
      const tf = timerFace({ timing: tm }, limit, practiceGrace(), NOW);
      // CHANGED 2026-12-07 because practice shows no grace. Old line: out.push(speakerViewHtml(speakerModel(tf, { points: signalPoints(limit, 30), grace: 30, code: 'HI' }), ''));
      out.push(speakerViewHtml(practiceSpeakerModel(tf, f, { limit, code: 'HI' }), practiceTrackHtml(track.model, 'sv-track')));
    }
  }
  return out;
}

// What a person reads: the text between the tags, plus the aria-label, title, placeholder and value attributes.
function readable(html) {
  const attrs = [...html.matchAll(/\s(?:aria-label|title|placeholder|value)="([^"]*)"/g)].map((m) => m[1]);
  const text = html.replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"');
  return (text + ' \n ' + attrs.join(' \n ')).replace(/[ \t]+/g, ' ');
}

const SCREENS = everyScreen().map(readable);
// CHANGED 2026-12-07 because practice shows no grace. Old line: const BANNED = ['late', 'overdue', 'behind', 'missing', 'streak', 'rank', 'leaderboard', 'score', 'grade', 'owed', 'registration', 'drill'];
const BANNED = ['late', 'overdue', 'behind', 'missing', 'streak', 'rank', 'leaderboard', 'score', 'grade', 'owed', 'registration', 'drill', 'grace', 'lap'];
// A bare number: digits that are not part of a clock time ("7:48") or a date range.
const NUM = String.raw`(?<![\d:])\d+(?![\d:])`;
const COUNTED = ['runs?', 'days?', 'in a row', 'total', 'average', 'versions?', 'marks?', 'sections?', 'pieces?'];

test('words: no banned word on any practice screen, sheet, Adjust sheet or Speaker view', () => {
  for (const s of SCREENS) {
    for (const w of BANNED) assert.doesNotMatch(s, new RegExp('\\b' + w + '\\b', 'i'), w + ' in: ' + s.slice(0, 160));
  }
});

test('words: no number next to runs, days, in a row, total, average, versions, marks, sections or pieces', () => {
  for (const s of SCREENS) {
    for (const w of COUNTED) {
      assert.doesNotMatch(s, new RegExp(NUM + String.raw`\s*(?:[:·x×-]\s*)?` + '\\b' + w + '\\b', 'i'), 'a number before "' + w + '" in: ' + s.slice(0, 160));
      assert.doesNotMatch(s, new RegExp('\\b' + w + String.raw`\b\s*[:(·-]?\s*` + NUM, 'i'), 'a number after "' + w + '" in: ' + s.slice(0, 160));
    }
    assert.doesNotMatch(s, /\bv\s?\d/i, 'a version number');
    assert.doesNotMatch(s, /\bsection\s*\d/i, 'a section number');
    assert.doesNotMatch(s, /\btotal\b|\baverage\b|\bstreak\b/i);
  }
});

test('words: the season and storage lines say "stored on this device", never that nothing is stored', () => {
  const all = SCREENS.join('\n');
  assert.match(all, /stored on this device/);
  assert.doesNotMatch(all, /store nothing|stores nothing|nothing is stored/i);
  assert.doesNotMatch(all, /\bAI\b/);
});

// Why: the season file does not hold the run in the practice room. The question before a delete must not promise a copy of it.
test('the question before the practice data goes says what goes, that there is no Undo, and what the season file keeps', () => {
  const src = readFileSync(new URL('./practice/practice-home.js', import.meta.url), 'utf8');
  assert.ok(src.includes(`"This deletes all your pieces and runs from this device, including the one in the practice room. You can't undo it.", 'To keep your pieces and saved runs, save your season file first.'`));
});
