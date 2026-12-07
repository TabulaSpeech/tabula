// Why: if the season file drops a student's rounds or runs, a year of practice is gone on a new device.
// Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadEventData } from '../js/data.js';
import { createRoom } from '../js/room.js';
import { dayOf } from '../js/rooms.js';
import { createEventsStore } from '../js/store.js';
import { heldWriter } from '../fixtures/held-writer.mjs';
import { parse, mergeRounds } from '../../core/season-file.js';
import { speechSeasonRounds } from '../season/season.js';
import { createPracticeStore } from './practice-store.js';
import { practiceForFile, savePracticeSeasonFile } from './practice-file.js';
import { PRACTICE_KEY } from './practice-model.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const DATA = await loadEventData(async (p) => JSON.parse(read('../' + p)));
const PROFILE = DATA.profiles.get('nsda-district');
const DAY1 = new Date(2026, 10, 14, 9).getTime(), DAY2 = new Date(2026, 10, 21, 9).getTime();
let n = 0;
const makeId = (p) => p + 'f' + (++n);

function memory() {
  const values = new Map();
  return { get length() { return values.size; }, key: (i) => [...values.keys()][i] ?? null, getItem: (k) => values.get(k) ?? null,
    setItem: (k, v) => values.set(k, String(v)), removeItem: (k) => values.delete(k) };
}
function room() {
  const r = createRoom({ event: DATA.events.get('oo'), profile: PROFILE, round: 'Round 1', now: DAY1, makeId,
    entries: [{ code: 'A12', name: 'Sam Lee' }, { code: 'B7' }] });
  r.entries[0].comment = 'Clear thesis.';
  r.entries[0].rank = 1; r.entries[1].rank = 2;
  return Object.assign(r, { tournament: 'Lakeside' });
}

// The download helper needs a page; this stands in for it and keeps what was saved.
function withPage(fn, { fail = false } = {}) {
  const saved = [];
  globalThis.document = { createElement: () => ({ click() { if (fail) throw new Error('no download'); }, set href(v) {}, set download(v) { saved.push(v); } }), body: { appendChild() {}, removeChild() {} } };
  const oldURL = globalThis.URL, oldTimeout = globalThis.setTimeout;
  globalThis.setTimeout = () => 0;
  globalThis.URL = Object.assign(function (...a) { return new oldURL(...a); }, oldURL, { createObjectURL: () => 'blob:x', revokeObjectURL() {} });
  try { return fn(saved); } finally { delete globalThis.document; globalThis.URL = oldURL; globalThis.setTimeout = oldTimeout; }
}

function rig({ rooms = [], runs = 0, piece = false } = {}) {
  const ui = { toasts: [], toast(t) { this.toasts.push(t); }, dismissToast() {} };
  const local = memory();
  const store = createEventsStore(ui, local, { writer: heldWriter, nav: null });
  const practice = createPracticeStore(store, { now: () => DAY1, nav: null, makeId });
  let p = null;
  if (piece) p = practice.addPiece({ label: 'Our duo', event: 'duo', partnerCode: 'B7', versionLabel: 'First cut' });
  for (let i = 0; i < runs; i++) {
    practice.saveRun({ event: 'oo', pieceId: p ? p.id : null, startedAt: DAY1 + i * 1000, endedAt: DAY1 + 600000, durationMs: 412345, prepMs: null,
      firstLabel: 'Intro', marks: [{ atMs: 61234, label: 'Point one' }], note: 'Slow the ending.', customLimit: 600 });
  }
  const env = { rooms: () => rooms, data: DATA, now: () => DAY2, ui, store };
  return { env, ui, local, practice };
}

test('practiceForFile: null with no piece and no run; codes and times only by default', () => {
  assert.equal(practiceForFile({ v: 1, pieces: [], runs: [] }), null);
  assert.equal(practiceForFile(null), null);
  const r = rig({ runs: 1, piece: true });
  const part = practiceForFile(r.practice.read(), {});
  const run = part.runs[0];
  assert.deepEqual(run, { id: run.id, date: dayOf(DAY1), event: 'oo', piece: part.pieces[0].id, version: part.pieces[0].current, lengthSec: 412.3, marksSec: [61.2], limitSec: 600 });
  assert.deepEqual(Object.keys(part.pieces[0]), ['id', 'event', 'current', 'versions']);
  assert.doesNotMatch(JSON.stringify(part), /Our duo|First cut|B7|Slow the ending|Point one|Intro|selfFilmed/);
  const full = practiceForFile(r.practice.read(), { includeNotes: true });
  assert.equal(full.pieces[0].label, 'Our duo');
  assert.equal(full.pieces[0].partnerCode, 'B7');
  assert.equal(full.pieces[0].versions[0].label, 'First cut');
  assert.equal(full.runs[0].note, 'Slow the ending.');
  assert.doesNotMatch(JSON.stringify(full), /Point one|Intro|selfFilmed/, 'mark labels stay on the device');
});

test('rounds only: the file holds the rounds, no practice part, and writes no practice key', () => {
  const r = rig({ rooms: [room()] });
  withPage((saved) => {
    const file = savePracticeSeasonFile(r.env, { includeComments: false });
    assert.equal(saved[0], 'tabula-events-season-' + dayOf(DAY2) + '.json');
    assert.equal(file.rounds.length, 1);
    assert.equal('practice' in file, false);
    assert.equal('includesNotes' in file, false);
    assert.deepEqual(file.rounds[0].myRanks, ['A12', 'B7']);
    assert.deepEqual(parse(JSON.stringify(file)).rounds, file.rounds);
    assert.doesNotMatch(JSON.stringify(file), /Sam Lee|Clear thesis/);
    assert.equal(r.local.getItem(PRACTICE_KEY), null);
    assert.deepEqual(r.ui.toasts, ['The season file is in your downloads.']);
  });
});

test('practice only: the file saves, My season opens it with no error, and its rounds do not change', () => {
  const r = rig({ runs: 2 });
  withPage((saved) => {
    assert.equal(r.practice.read().fileSavedAt, null);
    const file = savePracticeSeasonFile(r.env, { includeComments: false, includeNotes: false });
    assert.equal(saved.length, 1);
    assert.deepEqual(file.rounds, []);
    assert.equal(file.practice.runs.length, 2);
    assert.equal(file.includesNotes, false);
    const opened = parse(JSON.stringify(file, null, 2));
    assert.deepEqual(opened.rounds, []);
    assert.equal(opened.practice.runs.length, 2);
    const device = speechSeasonRounds([room()], DATA.events);
    assert.deepEqual(mergeRounds(device, opened.rounds), mergeRounds(device));
    assert.equal(r.practice.read().fileSavedAt, DAY2);
    assert.deepEqual(r.ui.toasts, ['The season file is in your downloads.']);
  });
});

test('both: the rounds and the practice go in one file; comments and notes follow their ticks', () => {
  const r = rig({ rooms: [room()], runs: 1, piece: true });
  withPage(() => {
    const plain = savePracticeSeasonFile(r.env, { includeComments: false, includeNotes: false });
    assert.equal(plain.rounds.length, 1);
    assert.equal(plain.practice.runs.length, 1);
    assert.doesNotMatch(JSON.stringify(plain), /Sam Lee|Our duo|Slow the ending/);
    const full = savePracticeSeasonFile(r.env, { includeComments: true, includeNotes: true });
    assert.equal(full.includesComments, true);
    assert.equal(full.includesNotes, true);
    assert.match(JSON.stringify(full), /Sam Lee/);
    assert.match(JSON.stringify(full), /Our duo/);
    const back = parse(JSON.stringify(full));
    assert.deepEqual(back.practice, full.practice);
    assert.deepEqual(back.rounds, full.rounds);
  });
});

test('neither: nothing is saved, the toast says so, and no file time is noted', () => {
  const r = rig();
  withPage((saved) => {
    assert.equal(savePracticeSeasonFile(r.env, { includeComments: true }), null);
    assert.equal(saved.length, 0);
    assert.deepEqual(r.ui.toasts, ['There is nothing to save yet.']);
    assert.equal(r.local.getItem(PRACTICE_KEY), null);
  });
});

test('fileSavedAt is set only after the download call returns', () => {
  const r = rig({ runs: 1 });
  assert.throws(() => withPage(() => savePracticeSeasonFile(r.env, {}), { fail: true }), /no download/);
  assert.equal(r.practice.read().fileSavedAt, null);
  withPage(() => savePracticeSeasonFile(r.env, {}));
  assert.equal(r.practice.read().fileSavedAt, DAY2);
});

test('practice from a newer version stays out of the file, the rounds still save, and the toast says so', () => {
  for (const future of [{ v: 2, pieces: [null] }, { v: 2, pieces: [{ id: 'a', versions: {} }] }, { v: 2, runs: [{ id: 'r', marks: {} }] }]) {
    const r = rig({ rooms: [room()] });
    r.local.setItem(PRACTICE_KEY, JSON.stringify(future));
    withPage(() => {
      const file = savePracticeSeasonFile(r.env, {});
      assert.equal(file.rounds.length, 1);
      assert.equal('practice' in file, false);
      assert.match(r.ui.toasts[0], /could not be read/);
      assert.equal(r.local.getItem(PRACTICE_KEY), JSON.stringify(future), 'the newer data is kept as it is');
    });
  }
});

test('a store that cannot be read still saves the rounds', () => {
  const r = rig({ rooms: [room()] });
  const blocked = Object.assign({}, r.env, { store: { get() { throw new Error('recovery pending'); }, set: () => false, del: () => false } });
  withPage(() => {
    const file = savePracticeSeasonFile(blocked, { includeComments: false });
    assert.equal(file.rounds.length, 1);
    assert.equal('practice' in file, false);
  });
});
