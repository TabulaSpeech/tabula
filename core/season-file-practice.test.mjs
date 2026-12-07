// Why: if notes or partner codes go into the file by default, a student shares words they never chose to share.
// Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { build, parse, MAX_PRACTICE_RUNS, MAX_ROUNDS, SEASON_VERSION, SeasonFileError } from './season-file.js';

const NOW = Date.UTC(2026, 10, 30, 15, 0, 0);
const round = () => ({
  app: 'events', date: '2026-11-14', tournament: 'Lakeside Invitational', event: 'OO', round: 'Round 1', flight: 'A', level: 'Prelim',
  competitors: 3, myRanks: ['A12', 'B7', 'C3'], state: 'Copied', comments: [{ code: 'A12', name: 'Sam Lee', text: 'Clear thesis.' }],
});
const practice = () => ({
  pieces: [{ id: 'pp1', event: 'duo', label: 'Our duo', partnerCode: 'B7', current: 'pv2', versions: [
    { id: 'pv1', date: '2026-10-01', label: 'First cut', note: 'Too long.' },
    { id: 'pv2', date: '2026-11-01', label: 'Second cut', note: 'Tighter.', final: true },
  ] }],
  runs: [
    { id: 'pr1', date: '2026-11-02', event: 'duo', piece: 'pp1', version: 'pv2', lengthSec: 598.4, prepSec: 0, marksSec: [60, 120.5], limitSec: 600, note: 'Slow the ending.' },
    { id: 'pr2', date: '2026-11-03', event: 'oo', lengthSec: 300, marksSec: [] },
  ],
});

// The output of main's build() for these inputs, taken before the practice part was added.
const MAIN_ONE_ROUND = '{\n  "kind": "tabula-season",\n  "version": 1,\n  "app": "events",\n  "savedAt": "2026-11-30T15:00:00.000Z",\n  "includesComments": true,\n  "rounds": [\n    {\n      "app": "events",\n      "date": "2026-11-14",\n      "tournament": "Lakeside Invitational",\n      "event": "OO",\n      "round": "Round 1",\n      "flight": "A",\n      "level": "Prelim",\n      "competitors": 3,\n      "myRanks": [\n        "A12",\n        "B7",\n        "C3"\n      ],\n      "state": "Copied",\n      "comments": [\n        {\n          "code": "A12",\n          "name": "Sam Lee",\n          "text": "Clear thesis."\n        }\n      ]\n    }\n  ]\n}';
const MAIN_EMPTY = '{\n  "kind": "tabula-season",\n  "version": 1,\n  "app": "events",\n  "savedAt": "2026-11-30T15:00:00.000Z",\n  "includesComments": false,\n  "rounds": []\n}';

test('with no practice, or an empty practice part, the file is the same as main, byte for byte', () => {
  const opts = { app: 'events', now: NOW, includeComments: true };
  assert.equal(JSON.stringify(build([round()], opts), null, 2), MAIN_ONE_ROUND);
  for (const extra of [{}, { practice: { pieces: [], runs: [] } }, { practice: null }, { practice: { pieces: [], runs: [] }, includeNotes: true }, { practice: { runs: [{ id: 'bad' }] } }]) {
    assert.equal(JSON.stringify(build([round()], Object.assign({}, opts, extra)), null, 2), MAIN_ONE_ROUND, JSON.stringify(extra));
    assert.equal(JSON.stringify(build([], Object.assign({ app: 'events', now: NOW }, extra)), null, 2), MAIN_EMPTY, JSON.stringify(extra));
  }
  assert.equal(SEASON_VERSION, 1);
});

test('labels, notes and partner codes are out by default', () => {
  const f = build([], { app: 'events', now: NOW, practice: practice() });
  assert.equal(f.includesNotes, false);
  const json = JSON.stringify(f);
  assert.doesNotMatch(json, /Our duo|First cut|Second cut|Too long|Tighter|Slow the ending|B7|"label"|"note"|"partnerCode"/);
  assert.deepEqual(f.practice.pieces[0], { id: 'pp1', event: 'duo', current: 'pv2', versions: [{ id: 'pv1', date: '2026-10-01' }, { id: 'pv2', date: '2026-11-01', final: true }] });
  assert.deepEqual(f.practice.runs[1], { id: 'pr1', date: '2026-11-02', event: 'duo', piece: 'pp1', version: 'pv2', lengthSec: 598.4, prepSec: 0, marksSec: [60, 120.5], limitSec: 600 });
  assert.equal(build([], { app: 'events', now: NOW, practice: practice(), includeNotes: 'yes' }).includesNotes, false);
});

test('labels, notes and partner codes are in with includeNotes', () => {
  const f = build([], { app: 'events', now: NOW, practice: practice(), includeNotes: true });
  assert.equal(f.includesNotes, true);
  assert.equal(f.practice.pieces[0].label, 'Our duo');
  assert.equal(f.practice.pieces[0].partnerCode, 'B7');
  assert.deepEqual(f.practice.pieces[0].versions.map((v) => [v.label, v.note]), [['First cut', 'Too long.'], ['Second cut', 'Tighter.']]);
  assert.equal(f.practice.runs.find((r) => r.id === 'pr1').note, 'Slow the ending.');
  assert.deepEqual(Object.keys(f), ['kind', 'version', 'app', 'savedAt', 'includesComments', 'includesNotes', 'rounds', 'practice']);
});

test('the data survives build then parse, with and without notes', () => {
  for (const includeNotes of [false, true]) {
    const f = build([round()], { app: 'events', now: NOW, practice: practice(), includeNotes, includeComments: true });
    const p = parse(JSON.stringify(f, null, 2));
    assert.equal(p.includesNotes, includeNotes);
    assert.deepEqual(p.practice, f.practice);
    assert.deepEqual(p.rounds, f.rounds);
  }
});

test('parse keeps labels, notes and partner codes only when the file says includesNotes', () => {
  const f = build([], { app: 'events', now: NOW, practice: practice(), includeNotes: true });
  f.includesNotes = false;
  assert.doesNotMatch(JSON.stringify(parse(JSON.stringify(f)).practice), /Our duo|Too long|B7|Slow the ending/);
  delete f.includesNotes;
  assert.doesNotMatch(JSON.stringify(parse(JSON.stringify(f)).practice), /Our duo/);
});

test('a file from main with no practice part opens as before', () => {
  const p = parse(MAIN_ONE_ROUND);
  assert.equal(p.practice, null);
  assert.equal(p.includesNotes, false);
  assert.equal(p.rounds.length, 1);
  assert.equal(p.rounds[0].comments[0].name, 'Sam Lee');
});

test('a file with practice only and an empty rounds list is valid', () => {
  const f = build([], { app: 'events', now: NOW, practice: practice() });
  assert.deepEqual(f.rounds, []);
  const p = parse(JSON.stringify(f));
  assert.deepEqual(p.rounds, []);
  assert.equal(p.practice.runs.length, 2);
});

test('a damaged run or piece is left out and the rest stay', () => {
  const bad = practice();
  bad.runs.push(
    { id: 'pr3', date: '2026-02-30', event: 'oo', lengthSec: 1, marksSec: [] }, { id: 'pr4', date: '2026-11-04', event: '', lengthSec: 1, marksSec: [] },
    { id: 'pr5', date: '2026-11-04', event: 'oo', lengthSec: -1, marksSec: [] }, { id: 'has space', date: '2026-11-04', event: 'oo', lengthSec: 1, marksSec: [] },
    null, 'x', { id: 'pr1', date: '2026-11-09', event: 'oo', lengthSec: 1, marksSec: [] },
    { id: 'pr6', date: '2026-11-05', event: 'oo', lengthSec: 10, marksSec: [3, 3, 0, 10, 12, 'x', 1.26], limitSec: 9999, prepSec: 'x', selfFilmed: true, script: 'whole speech' },
  );
  bad.pieces.push({ id: 'pp2' }, { id: 'pp3', event: 'oo', versions: [{ id: 'pv9', date: 'soon' }, { id: 'pv8', date: '2026-01-01', final: true }, { id: 'pv7', date: '2026-01-02', final: true }] });
  const text = JSON.stringify({ kind: 'tabula-season', version: 1, app: 'events', savedAt: '', includesComments: false, rounds: [], practice: bad });
  const p = parse(text);
  assert.deepEqual(p.practice.runs.map((r) => r.id), ['pr6', 'pr2', 'pr1']);
  const six = p.practice.runs[0];
  assert.deepEqual(six.marksSec, [1.3, 3]);
  assert.equal('limitSec' in six, false);
  assert.equal('prepSec' in six, false);
  assert.equal('selfFilmed' in six, false);
  assert.equal('script' in six, false);
  assert.deepEqual(p.practice.pieces.map((x) => x.id), ['pp1', 'pp3']);
  assert.deepEqual(p.practice.pieces[1].versions, [{ id: 'pv8', date: '2026-01-01' }, { id: 'pv7', date: '2026-01-02', final: true }], 'the last final keeps it, as on the device');
  assert.equal(parse(JSON.stringify({ kind: 'tabula-season', version: 1, app: 'events', rounds: [], practice: 'junk' })).practice, null);
});

test('a run keeps only a piece and a version that are in the file', () => {
  const p = practice();
  p.runs = [
    { id: 'r1', date: '2026-11-02', event: 'oo', piece: 'ghost', version: 'ghost-v', lengthSec: 1, marksSec: [] },
    { id: 'r2', date: '2026-11-02', event: 'oo', piece: 'pp1', version: 'zzz', lengthSec: 1, marksSec: [] },
    { id: 'r3', date: '2026-11-02', event: 'oo', piece: 'pp1', version: 'pv1', lengthSec: 1, marksSec: [] },
  ];
  const runs = parse(JSON.stringify(build([], { app: 'events', now: NOW, practice: p }))).practice.runs;
  assert.deepEqual(runs.map((r) => [r.id, r.piece, r.version]), [['r1', undefined, undefined], ['r2', 'pp1', undefined], ['r3', 'pp1', 'pv1']], 'same day: by id');
});

test('an event is an event id, never free text', () => {
  const p = practice();
  p.runs[0].event = 'My speech about grandma';
  p.pieces[0].event = 'Secret title';
  const f = build([], { app: 'events', now: NOW, practice: p });
  assert.doesNotMatch(JSON.stringify(f), /grandma|Secret/);
  assert.deepEqual(f.practice.pieces, []);
  assert.deepEqual(f.practice.runs.map((r) => r.id), ['pr2']);
});

test('runs above MAX_PRACTICE_RUNS are cut, in build and in parse', () => {
  assert.equal(MAX_PRACTICE_RUNS, 5000);
  const runs = Array.from({ length: MAX_PRACTICE_RUNS + 20 }, (_, i) => ({ id: 'pr' + i, date: '2026-11-01', event: 'oo', lengthSec: 60, marksSec: [] }));
  const f = build([], { app: 'events', now: NOW, practice: { pieces: [], runs } });
  assert.equal(f.practice.runs.length, MAX_PRACTICE_RUNS);
  const raw = { kind: 'tabula-season', version: 1, app: 'events', rounds: [], practice: { pieces: [], runs } };
  assert.equal(parse(JSON.stringify(raw)).practice.runs.length, MAX_PRACTICE_RUNS);
  assert.ok(MAX_ROUNDS > 0);
});

test('the file holds no selfFilmed, no mark labels and no script', () => {
  const p = practice();
  p.runs[0].selfFilmed = true;
  p.runs[0].marks = [{ atMs: 60000, label: 'Point one' }];
  p.runs[0].script = 'whole speech';
  p.pieces[0].script = 'whole speech';
  const json = JSON.stringify(build([], { app: 'events', now: NOW, practice: p, includeNotes: true }));
  assert.doesNotMatch(json, /selfFilmed|Point one|whole speech|script|"marks"/);
});

test('a newer version is still refused, with practice or not', () => {
  assert.throws(() => parse(JSON.stringify({ kind: 'tabula-season', version: 2, app: 'events', rounds: [], practice: practice() })), SeasonFileError);
});
