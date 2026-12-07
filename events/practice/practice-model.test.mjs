// Why: a broken practice record loses a student's runs, or keeps text the student never chose to keep.
// Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as model from './practice-model.js';
import * as storeApi from './practice-store.js';
import * as fileApi from './practice-file.js';
import { codeError } from '../js/room.js';
import { limitOf } from '../js/timer.js';

const {
  PRACTICE_KEY, NOTE_MAX, LABEL_MAX, MARKS_MAX, MAX_PIECES, MAX_VERSIONS,
  emptyPractice, cleanPractice, newPiece, newRun, sectionsOf, runLimit, currentVersion, finalVersion, partnerCodeError,
} = model;

const HERE = dirname(fileURLToPath(import.meta.url));
let n = 0;
const ids = (prefix) => prefix + String(++n).padStart(4, '0');

const version = (over = {}) => Object.assign({ id: 'pv1', label: 'First cut', note: '', createdAt: 10, final: false }, over);
const piece = (over = {}) => Object.assign({ id: 'pp1', label: 'My piece', event: 'oo', partnerCode: '', currentVersionId: 'pv1', versions: [version()], createdAt: 10, updatedAt: 20 }, over);
const run = (over = {}) => Object.assign({
  id: 'pr1', event: 'oo', pieceId: 'pp1', versionId: 'pv1', startedAt: 1000, endedAt: 700000, durationMs: 600000, prepMs: null,
  firstLabel: 'Intro', marks: [{ atMs: 60000, label: 'Point one' }], note: 'Slow down.', selfFilmed: false, customLimit: null,
}, over);
const state = (over = {}) => Object.assign({ v: 1, pieces: [piece()], runs: [run()], fileSavedAt: null, sharedDevice: null }, over);

test('the export names match the frozen API', () => {
  assert.deepEqual(Object.keys(model).sort(), [
    'CODE_MAX', 'LABEL_MAX', 'LIMIT_MAX', 'MARKS_MAX', 'MARK_LABEL_MAX', 'MAX_PIECES', 'MAX_VERSIONS', 'NOTE_MAX', 'PRACTICE_KEY', 'PRACTICE_VERSION',
    'cleanPractice', 'currentVersion', 'emptyPractice', 'finalVersion', 'newPiece', 'newRun', 'partnerCodeError', 'runLimit', 'sectionsOf',
  ]);
  assert.deepEqual(Object.keys(storeApi), ['createPracticeStore']);
  assert.deepEqual(Object.keys(fileApi).sort(), ['practiceForFile', 'savePracticeSeasonFile']);
  assert.equal(PRACTICE_KEY, 'tabulaEvents.practice.v1');
  assert.deepEqual([model.PRACTICE_VERSION, NOTE_MAX, LABEL_MAX, model.CODE_MAX, model.MARK_LABEL_MAX, MARKS_MAX, model.LIMIT_MAX, MAX_PIECES, MAX_VERSIONS],
    [1, 140, 60, 12, 40, 50, 3600, 500, 50]);
  const s = storeApi.createPracticeStore({ get: () => null, set: () => true, del: () => true }, { nav: null });
  assert.deepEqual(Object.keys(s).sort(), [
    'addPiece', 'addVersion', 'allRuns', 'clearPractice', 'hasPractice', 'noteFileSaved', 'piece', 'pieces', 'putBackPiece', 'putBackRun',
    'read', 'recentRuns', 'removePiece', 'removeRun', 'run', 'runsOfPiece', 'saveRun', 'setFinal', 'setSharedDevice', 'updatePiece',
    'updateRun', 'updateVersion', 'useVersion',
  ]);
  assert.ok(Object.isFrozen(s));
});

test('the empty state has the frozen shape', () => {
  assert.deepEqual(emptyPractice(), { v: 1, pieces: [], runs: [], fileSavedAt: null, sharedDevice: null });
  assert.deepEqual(cleanPractice(null), emptyPractice());
  assert.deepEqual(cleanPractice('text'), emptyPractice());
  assert.deepEqual(cleanPractice([]), emptyPractice());
});

test('clean twice equals clean once, also for messy input', () => {
  const messy = {
    v: 1, extra: 'x', fileSavedAt: 'soon', sharedDevice: 'yes',
    pieces: [piece({ versions: [version({ final: true }), version({ id: 'pv2', final: true, createdAt: 30 }), version({ id: 'pv1' })] }), piece({ id: 'pp1' }), piece({ id: 'pp2', label: '' }), null],
    runs: [run({ marks: [{ atMs: 5 }, { atMs: 5 }, { atMs: 1e9 }, 'x'] }), run({ id: 'pr2', pieceId: 'gone', versionId: 'pv1' }), run({ id: 'pr3', versionId: 'pv9' }), run({ id: '' })],
  };
  const once = cleanPractice(messy);
  assert.deepEqual(cleanPractice(once), once);
  assert.deepEqual(cleanPractice(JSON.parse(JSON.stringify(once))), once);
  assert.equal(once.fileSavedAt, null);
  assert.equal(once.sharedDevice, null);
  assert.deepEqual(once.pieces.map((p) => p.id), ['pp1']);
  assert.deepEqual(once.pieces[0].versions.map((v) => [v.id, v.final]), [['pv1', false], ['pv2', true]], 'one version id once; at most one final');
  assert.deepEqual(once.runs.map((r) => [r.id, r.pieceId, r.versionId]), [['pr1', 'pp1', 'pv1'], ['pr2', null, null], ['pr3', 'pp1', null]]);
});

test('unknown fields such as script and text drop, everywhere', () => {
  const s = cleanPractice(state({
    script: 'whole speech', text: 'words',
    pieces: [piece({ script: 'whole speech', text: 'x', author: 'A. Person', versions: [version({ script: 'y', text: 'z' })] })],
    runs: [run({ script: 'whole speech', text: 'x', transcript: 'y', marks: [{ atMs: 1000, label: 'a', text: 'b' }] })],
  }));
  assert.doesNotMatch(JSON.stringify(s), /whole speech|script|"text"|transcript|author/);
  assert.deepEqual(Object.keys(s).sort(), ['fileSavedAt', 'pieces', 'runs', 'sharedDevice', 'v']);
  assert.deepEqual(Object.keys(s.pieces[0]).sort(), ['createdAt', 'currentVersionId', 'event', 'id', 'label', 'partnerCode', 'updatedAt', 'versions']);
  assert.deepEqual(Object.keys(s.pieces[0].versions[0]).sort(), ['createdAt', 'final', 'id', 'label', 'note']);
  assert.deepEqual(Object.keys(s.runs[0]).sort(), ['customLimit', 'durationMs', 'endedAt', 'event', 'firstLabel', 'id', 'marks', 'note', 'pieceId', 'prepMs', 'selfFilmed', 'startedAt', 'versionId']);
  assert.deepEqual(Object.keys(s.runs[0].marks[0]).sort(), ['atMs', 'label']);
});

test('readOnly never survives a clean of a v: 1 state, and a v: 2 state comes back unchanged and read-only', () => {
  assert.equal('readOnly' in cleanPractice(state({ readOnly: true })), false);
  assert.equal('readOnly' in cleanPractice({ v: 1 }), false);
  assert.equal('readOnly' in cleanPractice({}), false);
  const future = { v: 2, pieces: 'a new shape', runs: [{ anything: true }], more: 1 };
  const back = cleanPractice(future);
  assert.equal(back.readOnly, true);
  assert.deepEqual(Object.assign({}, back, { readOnly: undefined }), Object.assign({}, future, { readOnly: undefined }));
  assert.deepEqual(cleanPractice(back), back);
  assert.equal(future.readOnly, undefined, 'the input is not changed');
});

test('a note is one line of at most 140 characters; labels are one line and cut', () => {
  const s = cleanPractice(state({
    runs: [run({ note: '  Slow\ndown\tat\r\nthe end  ' + 'x'.repeat(300), firstLabel: 'A\nB' + 'y'.repeat(100) })],
    pieces: [piece({ label: 'L'.repeat(100), versions: [version({ note: 'n\n'.repeat(200), label: 'v\tx' })] })],
  }));
  const r = s.runs[0];
  assert.equal(r.note.length, NOTE_MAX);
  assert.ok(r.note.startsWith('Slow down at the end '));
  assert.doesNotMatch(r.note, /[\r\n\t]/);
  assert.equal(r.firstLabel.length, model.MARK_LABEL_MAX);
  assert.equal(s.pieces[0].label.length, LABEL_MAX);
  assert.ok(s.pieces[0].versions[0].note.length <= NOTE_MAX);
  assert.doesNotMatch(s.pieces[0].versions[0].note, /\n/);
  assert.equal(s.pieces[0].versions[0].label, 'v x');
});

test('selfFilmed: true in gives false out', () => {
  assert.equal(cleanPractice(state({ runs: [run({ selfFilmed: true })] })).runs[0].selfFilmed, false);
  assert.equal(newRun({ event: 'oo', durationMs: 1000, marks: [], selfFilmed: true }, 5, ids).selfFilmed, false);
});

test('marks are sorted, unique, inside the run, and at most 50', () => {
  const marks = [{ atMs: 3000, label: 'c' }, { atMs: 1000, label: 'a' }, { atMs: 1000, label: 'dup' }, { atMs: 0, label: 'zero' },
    { atMs: -5 }, { atMs: 600000, label: 'end' }, { atMs: 700000, label: 'after' }, { atMs: 'x' }, { atMs: 2000.4, label: 'b' }];
  assert.deepEqual(cleanPractice(state({ runs: [run({ marks })] })).runs[0].marks, [{ atMs: 1000, label: 'a' }, { atMs: 2000, label: 'b' }, { atMs: 3000, label: 'c' }]);
  const many = Array.from({ length: 80 }, (_, i) => ({ atMs: (80 - i) * 1000, label: 'm' + (80 - i) }));
  const kept = cleanPractice(state({ runs: [run({ marks: many })] })).runs[0].marks;
  assert.equal(kept.length, MARKS_MAX);
  assert.deepEqual(kept.map((m) => m.atMs), Array.from({ length: 50 }, (_, i) => (i + 1) * 1000));
});

test('sectionsOf: 0, 1 and 50 marks make 1, 2 and 51 sections', () => {
  assert.deepEqual(sectionsOf(run({ marks: [], firstLabel: 'All' })), [{ fromMs: 0, toMs: 600000, label: 'All' }]);
  assert.deepEqual(sectionsOf(run()), [{ fromMs: 0, toMs: 60000, label: 'Intro' }, { fromMs: 60000, toMs: 600000, label: 'Point one' }]);
  const fifty = run({ firstLabel: '', marks: Array.from({ length: 50 }, (_, i) => ({ atMs: (i + 1) * 10000, label: 'S' + (i + 1) })) });
  const parts = sectionsOf(fifty);
  assert.equal(parts.length, 51);
  assert.deepEqual(parts[0], { fromMs: 0, toMs: 10000, label: '' });
  assert.deepEqual(parts[50], { fromMs: 500000, toMs: 600000, label: 'S50' });
  for (let i = 1; i < parts.length; i++) assert.equal(parts[i].fromMs, parts[i - 1].toMs);
  assert.deepEqual(sectionsOf(null), [{ fromMs: 0, toMs: 0, label: '' }]);
});

test('partner code: "Maya Lee" is refused and "A12" is kept', () => {
  assert.notEqual(partnerCodeError('Maya Lee'), '');
  assert.equal(partnerCodeError('A12'), '');
  assert.equal(partnerCodeError(''), '', 'the partner code is optional');
  const s = cleanPractice(state({ pieces: [piece({ partnerCode: 'Maya Lee' }), piece({ id: 'pp2', partnerCode: ' a12 ' })] }));
  assert.deepEqual(s.pieces.map((p) => [p.id, p.partnerCode]).sort(), [['pp1', ''], ['pp2', 'A12']]);
  assert.equal(newPiece({ label: 'Duo', event: 'duo', partnerCode: 'Maya Lee', versionLabel: 'First' }, 1, ids), null);
  assert.equal(newPiece({ label: 'Duo', event: 'duo', partnerCode: 'b-7', versionLabel: 'First' }, 1, ids).partnerCode, 'B-7');
});

test('the copied code rule agrees with codeError, and the limit rule with limitOf', () => {
  for (const c of ['A12', 'a12', ' AB-104 ', '1024', 'Maya Lee', '-A1', 'A_1', 'ABCDEFGHIJKL', 'ABCDEFGHIJKLM', 'é1', 'A12!', '12-']) {
    assert.equal(partnerCodeError(c) === '', codeError(c) === '', c);
  }
  for (const ev of [{ timing: { limit: 600 } }, { timing: { limit: '420' } }, { timing: {} }, {}, null, undefined, { timing: { limit: 0 } }]) {
    assert.equal(runLimit({ customLimit: null }, ev), limitOf(ev), JSON.stringify(ev));
    assert.equal(runLimit({}, ev), limitOf(ev));
  }
  assert.equal(runLimit({ customLimit: 300 }, { timing: { limit: 600 } }), 300);
  assert.equal(runLimit({ customLimit: 4000 }, { timing: { limit: 600 } }), 600);
  assert.equal(cleanPractice(state({ runs: [run({ customLimit: 4000 })] })).runs[0].customLimit, null);
  assert.equal(cleanPractice(state({ runs: [run({ customLimit: 3600 })] })).runs[0].customLimit, 3600);
  assert.equal(cleanPractice(state({ runs: [run({ customLimit: 0 })] })).runs[0].customLimit, null);
});

test('an empty version label is refused; the model never makes a label such as "v2"', () => {
  assert.equal(newPiece({ label: 'My piece', event: 'oo', versionLabel: '' }, 1, ids), null);
  assert.equal(newPiece({ label: 'My piece', event: 'oo', versionLabel: '  \n ' }, 1, ids), null);
  assert.equal(newPiece({ label: '', event: 'oo', versionLabel: 'First' }, 1, ids), null);
  assert.deepEqual(cleanPractice(state({ pieces: [piece({ versions: [version({ label: '' })] })] })).pieces[0].versions, []);
  assert.equal(cleanPractice(state({ pieces: [piece({ versions: [version({ label: '' })] })] })).pieces[0].currentVersionId, null);
  const p = newPiece({ label: 'My piece', event: 'oo', versionLabel: 'Draft' }, 7, ids);
  assert.equal(p.versions.length, 1);
  assert.equal(currentVersion(p).label, 'Draft');
  assert.equal(finalVersion(p), null);
  assert.doesNotMatch(JSON.stringify(p), /"v\d+"/);
});

test('caps: 500 pieces (newest kept) and 50 versions (newest kept)', () => {
  const pieces = Array.from({ length: 520 }, (_, i) => piece({ id: 'pp' + i, updatedAt: i, versions: [], currentVersionId: null }));
  const s = cleanPractice({ v: 1, pieces, runs: [] });
  assert.equal(s.pieces.length, MAX_PIECES);
  assert.equal(s.pieces[0].id, 'pp519');
  assert.equal(s.pieces.at(-1).id, 'pp20');
  const versions = Array.from({ length: 60 }, (_, i) => version({ id: 'pv' + i, createdAt: i }));
  const p = cleanPractice(state({ pieces: [piece({ versions, currentVersionId: 'pv59' })], runs: [] })).pieces[0];
  assert.equal(p.versions.length, MAX_VERSIONS);
  assert.equal(p.versions[0].id, 'pv10');
  assert.equal(currentVersion(p).id, 'pv59');
});

test('lists sort newest first, then by id', () => {
  const s = cleanPractice({
    v: 1,
    pieces: [piece({ id: 'pb', createdAt: 1, updatedAt: 5 }), piece({ id: 'pa', createdAt: 1, updatedAt: 5 }), piece({ id: 'pc', createdAt: 1, updatedAt: 9 })],
    runs: [run({ id: 'rb', startedAt: 5 }), run({ id: 'ra', startedAt: 5 }), run({ id: 'rc', startedAt: 9 })],
  });
  assert.deepEqual(s.pieces.map((p) => p.id), ['pc', 'pa', 'pb']);
  assert.deepEqual(s.runs.map((r) => r.id), ['rc', 'ra', 'rb']);
});

test('time fields: durationMs is kept as given, prepMs is null unless a time', () => {
  const r = cleanPractice(state({ runs: [run({ startedAt: 1000, endedAt: 900000, durationMs: 420000.6, prepMs: 'x' })] })).runs[0];
  assert.equal(r.durationMs, 420001, 'the timer time, not endedAt minus startedAt');
  assert.equal(r.prepMs, null);
  assert.equal(cleanPractice(state({ runs: [run({ prepMs: 120000 })] })).runs[0].prepMs, 120000);
  assert.equal(cleanPractice(state({ runs: [run({ endedAt: 5 })] })).runs[0].endedAt, 1000, 'an end before the start is the start');
});

test('an event is an event id; free text becomes custom', () => {
  const s = cleanPractice(state({ pieces: [piece({ event: 'My speech about grandma' })], runs: [run({ event: 'DUO' }), run({ id: 'pr2', event: 'a\nb' })] }));
  assert.equal(s.pieces[0].event, 'custom');
  assert.deepEqual(s.runs.map((r) => r.event).sort(), ['custom', 'duo']);
});

test('a time past the year 9999, NaN or below 0 becomes 0, so every kept time has a real day', () => {
  for (const bad of [9e15, 1e300, NaN, -1, Infinity, '5']) {
    const s = cleanPractice(state({ runs: [run({ startedAt: bad, endedAt: bad })], pieces: [piece({ createdAt: bad, updatedAt: bad, versions: [version({ createdAt: bad })] })] }));
    assert.equal(s.runs[0].startedAt, 0, String(bad));
    assert.equal(s.pieces[0].versions[0].createdAt, 0);
    assert.deepEqual(cleanPractice(s), s);
  }
});

test('ids: made with the given makeId and prefixes pp, pv and pr; the default is random hex', () => {
  const seen = [];
  const make = (prefix) => { seen.push(prefix); return prefix + 'x' + seen.length; };
  const p = newPiece({ label: 'Lakeside speech', event: 'oo', versionLabel: 'First' }, 1, make);
  const r = newRun({ event: 'oo', durationMs: 1, marks: [] }, 1, make);
  assert.deepEqual(seen.sort(), ['pp', 'pr', 'pv']);
  assert.match(p.id, /^ppx\d$/);
  assert.match(r.id, /^prx\d$/);
  const d = newPiece({ label: 'Lakeside speech', event: 'oo', versionLabel: 'First' }, 1);
  assert.match(d.id, /^pp[0-9a-f]{12}$/);
  assert.match(d.versions[0].id, /^pv[0-9a-f]{12}$/);
  assert.match(newRun({ event: 'oo' }, 1).id, /^pr[0-9a-f]{12}$/);
});

// ---------- the word and source scan, over every events/practice/*.js source ----------
const SOURCES = readdirSync(HERE).filter((f) => f.endsWith('.js') && !/\.test\./.test(f)).map((f) => ({ name: f, src: readFileSync(join(HERE, f), 'utf8') }));

// The code with its comments taken out, and its string literals (template text without the ${} parts).
function scan(src) {
  const strings = [];
  let code = '';
  let i = 0;
  const regexStart = () => /[(,=:[!&|?{};+\-*%<>~^]$|^$|\breturn$|\btypeof$/.test(code.trimEnd());
  while (i < src.length) {
    const c = src[i], d = src[i + 1];
    if (c === '/' && d === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (c === '/' && d === '*') { i = src.indexOf('*/', i + 2) + 2; if (i < 2) break; continue; }
    if (c === '\'' || c === '"') {
      let j = i + 1, s = '';
      while (j < src.length && src[j] !== c) { if (src[j] === '\\') { s += src[j + 1]; j += 2; } else s += src[j++]; }
      strings.push(s); code += c + c; i = j + 1; continue;
    }
    if (c === '`') {
      let j = i + 1, s = '';
      while (j < src.length && src[j] !== '`') {
        if (src[j] === '\\') { s += src[j + 1]; j += 2; continue; }
        if (src[j] === '$' && src[j + 1] === '{') {
          let depth = 1; j += 2; let expr = '';
          while (j < src.length && depth) { if (src[j] === '{') depth++; else if (src[j] === '}') depth--; if (depth) expr += src[j]; j++; }
          strings.push(s); s = ''; code += ' ' + expr + ' '; continue;
        }
        s += src[j++];
      }
      strings.push(s); code += '``'; i = j + 1; continue;
    }
    if (c === '/' && regexStart()) {
      let j = i + 1, inClass = false;
      while (j < src.length && (src[j] !== '/' || inClass)) { if (src[j] === '\\') j++; else if (src[j] === '[') inClass = true; else if (src[j] === ']') inClass = false; j++; }
      code += '/re/'; i = j + 1; continue;
    }
    code += c; i++;
  }
  return { code, strings };
}

const BANNED = ['late', 'overdue', 'behind', 'missing', 'streak', 'rank', 'leaderboard', 'score', 'grade', 'owed', 'registration', 'count', 'total', 'average'];
const BANNED_RE = new RegExp('\\b(' + BANNED.join('|') + ')(s|d|ed|ing)?\\b', 'i');
const KEY_LITERAL = /^tabulaEvents\.[A-Za-z]+\.v\d+$/;

test('the scan reads strings and code apart, so it can be trusted', () => {
  const { code, strings } = scan("const a = 'one'; // fetch('x')\nconst b = `two ${c + 'three'} four`; /* rank */ const r = /['\"]/; x.fetch();");
  assert.deepEqual(strings, ['one', 'two ', ' four']);
  assert.match(code, /\bfetch\b/);
  assert.doesNotMatch(code, /rank/);
});

test('there are practice sources to scan', () => {
  assert.ok(SOURCES.length >= 3, SOURCES.map((s) => s.name).join(', '));
  for (const f of ['practice-model.js', 'practice-store.js', 'practice-file.js']) assert.ok(existsSync(join(HERE, f)), f);
});

test('no export name has count, total, average, streak or rank', () => {
  for (const { name, src } of SOURCES) {
    const names = [...src.matchAll(/export\s+(?:const|let|function\*?|class|async\s+function)\s+([A-Za-z_$][\w$]*)/g)].map((m) => m[1]);
    for (const m of src.matchAll(/export\s*\{([^}]*)\}/g)) names.push(...m[1].split(',').map((x) => x.trim().split(/\s+as\s+/).pop()).filter(Boolean));
    for (const x of names) assert.doesNotMatch(x, /count|total|average|streak|rank/i, name + ': ' + x);
  }
  for (const x of Object.keys(model).concat(Object.keys(storeApi), Object.keys(fileApi))) assert.doesNotMatch(x, /count|total|average|streak|rank/i, x);
});

test('no string literal has a banned word or a word like "v2"', () => {
  for (const { name, src } of SOURCES) {
    for (const s of scan(src).strings) {
      assert.doesNotMatch(s, BANNED_RE, name + ': ' + JSON.stringify(s));
      if (!KEY_LITERAL.test(s)) assert.doesNotMatch(s, /\bv\d+\b/i, name + ': ' + JSON.stringify(s));
    }
  }
});

test('no network, camera, microphone or storage-permission call', () => {
  for (const { name, src } of SOURCES) {
    const { code } = scan(src);
    for (const word of ['fetch', 'XMLHttpRequest', 'WebSocket', 'sendBeacon', 'getUserMedia', 'MediaRecorder', 'mediaDevices', 'EventSource']) {
      assert.doesNotMatch(code, new RegExp('\\b' + word + '\\b'), name + ': ' + word);
    }
    assert.doesNotMatch(code, /navigator\s*\.\s*storage/, name + ': navigator.storage (core/keep-data.js does that)');
  }
});

// The import walk: every file a practice source reaches through relative imports, then none of them is an AI or
// account module.
const BANNED_IMPORT = /^(ai[^/]*\.js|page-ai\.js|practice-feedback\.js|account-[^/]*\.js)$/;
function walk(start) {
  const seen = new Set();
  const todo = [start];
  while (todo.length) {
    const file = todo.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(/^\s*(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|^\s*import\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/gm)) {
      const spec = m[1] || m[2] || m[3];
      if (spec && spec.startsWith('.')) todo.push(join(dirname(file), spec));
    }
  }
  return [...seen];
}

test('no practice source imports an AI or account module, directly or through another file', () => {
  for (const { name } of SOURCES) {
    const reached = walk(join(HERE, name));
    for (const f of reached) assert.doesNotMatch(basename(f), BANNED_IMPORT, name + ' reaches ' + f);
  }
  const modelSrc = readFileSync(join(HERE, 'practice-model.js'), 'utf8');
  assert.doesNotMatch(modelSrc, /^\s*import\s/m, 'the model imports nothing');
});
