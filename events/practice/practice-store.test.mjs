// Why: if a save, an Undo or a delete goes wrong, a student loses a year of runs or keeps data they asked to remove.
// Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEventsStore as makeEventsStore, PREFIX, ROOMS_KEY, PERSIST_ASKED_KEY } from '../js/store.js';
import { JOURNAL_PREFIX } from '../js/data-journal.js';
import { makeBackup, restoreItems, readBackup } from '../js/settings.js';
import { heldWriter } from '../fixtures/held-writer.mjs';
import { createPracticeStore } from './practice-store.js';
import { PRACTICE_KEY, emptyPractice } from './practice-model.js';

function memory(initial = {}) {
  const values = new Map(Object.entries(initial));
  const writes = [];
  return {
    get length() { return values.size; }, key: (n) => [...values.keys()][n] ?? null,
    getItem: (k) => values.get(k) ?? null,
    setItem: (k, v) => { writes.push(k); values.set(k, String(v)); },
    removeItem: (k) => { writes.push(k); values.delete(k); },
    dump: () => Object.fromEntries(values), writes,
  };
}
const ui = () => { const toasts = []; return { toasts, toast: (t) => toasts.push(t), dismissToast() {} }; };
// A navigator whose storage.persist is a stub: asks counts how often the browser was asked to keep the data.
const fakeNav = () => { const n = { asks: 0 }; n.storage = { persisted: async () => false, persist: async () => { n.asks++; return true; } }; return n; };
const tick = () => new Promise((r) => setTimeout(r, 0));

function rig(initial = {}, opts = {}) {
  const local = memory(initial);
  const u = ui();
  const nav = 'nav' in opts ? opts.nav : fakeNav();
  const events = makeEventsStore(u, local, { writer: heldWriter, nav, now: () => 5 });
  let t = 1000;
  let n = 0;
  const practice = createPracticeStore(events, { now: () => (t += 1000), nav, makeId: (p) => p + String(++n).padStart(3, '0') });
  return { local, ui: u, nav, events, practice };
}
const input = (over = {}) => Object.assign({ event: 'oo', startedAt: 10000, endedAt: 500000, durationMs: 420000, marks: [{ atMs: 60000, label: 'Point one' }], firstLabel: 'Intro', note: 'Slow down.' }, over);
const block = (local) => local.setItem(JOURNAL_PREFIX + 'stuck', JSON.stringify({ id: 'stuck', phase: 'write', intent: 'change' }));

test('practice writes touch only the practice key, plus the ask flag once', async () => {
  const r = rig({ [ROOMS_KEY]: '[]' });
  const p = r.practice.addPiece({ label: 'My speech', event: 'oo', versionLabel: 'First cut' });
  r.practice.saveRun(input({ pieceId: p.id }));
  r.practice.saveRun(input({ startedAt: 20000 }));
  r.practice.addVersion(p.id, { label: 'Second cut' });
  r.practice.updateRun(r.practice.allRuns()[0].id, { note: 'Better.' });
  r.practice.setSharedDevice(false);
  r.practice.noteFileSaved(77);
  await tick();
  assert.deepEqual([...new Set(r.local.writes)].sort(), [PERSIST_ASKED_KEY, PRACTICE_KEY].sort());
  assert.equal(r.local.writes.filter((k) => k === PERSIST_ASKED_KEY).length, 1);
  assert.equal(r.local.getItem(ROOMS_KEY), '[]');
  assert.ok(PRACTICE_KEY.startsWith(PREFIX));
});

test('a blocked journal makes saveRun return null with no change', () => {
  const r = rig();
  r.practice.saveRun(input());
  const before = r.local.getItem(PRACTICE_KEY);
  block(r.local);
  assert.equal(r.practice.saveRun(input({ startedAt: 99999 })), null);
  assert.equal(r.practice.addPiece({ label: 'x', event: 'oo', versionLabel: 'y' }), null);
  assert.equal(r.local.getItem(PRACTICE_KEY), before);
});

test('a full storage makes a write return null; the events store shows its toast', () => {
  const r = rig();
  r.practice.saveRun(input());
  const before = r.local.getItem(PRACTICE_KEY);
  r.local.setItem = () => { throw new Error('QuotaExceededError'); };
  assert.equal(r.practice.saveRun(input({ startedAt: 99999 })), null);
  assert.equal(r.local.getItem(PRACTICE_KEY), before);
  assert.equal(r.ui.toasts.length, 1);
});

test('clearPractice returns false when del fails, and true when it works', () => {
  const r = rig();
  r.practice.saveRun(input());
  block(r.local);
  assert.equal(r.practice.clearPractice(), false);
  assert.notEqual(r.local.getItem(PRACTICE_KEY), null);
  r.local.removeItem(JOURNAL_PREFIX + 'stuck');
  assert.equal(r.practice.clearPractice(), true);
  assert.equal(r.local.getItem(PRACTICE_KEY), null);
  assert.equal(createPracticeStore({ get: () => null, set: () => true, del: () => false }, { nav: null }).clearPractice(), false);
});

test('read() during a pending recovery returns an empty read-only state and does not throw; writes are refused', () => {
  const r = rig();
  r.practice.saveRun(input());
  block(r.local);
  const s = r.practice.read();
  assert.deepEqual(s, Object.assign(emptyPractice(), { readOnly: true }));
  assert.deepEqual(r.practice.allRuns(), []);
  assert.equal(r.practice.hasPractice(), false);
  assert.equal(r.practice.setSharedDevice(true), null);
  assert.equal(r.practice.noteFileSaved(5), null);
  const notMine = createPracticeStore(makeEventsStore(ui(), memory(), { writer: { assertHeld() { throw new Error('another tab writes'); }, isHeld: () => false, state: () => ({}) }, nav: null }), { nav: null });
  assert.equal(notMine.read().readOnly, true);
  assert.equal(notMine.saveRun(input()), null);
});

test('a read-only state from a newer version refuses all writes and is kept as it is', () => {
  const future = JSON.stringify({ v: 2, pieces: 'new', runs: [] });
  const r = rig({ [PRACTICE_KEY]: future });
  assert.equal(r.practice.read().readOnly, true);
  assert.equal(r.practice.read().pieces, 'new');
  for (const call of [
    () => r.practice.saveRun(input()), () => r.practice.addPiece({ label: 'a', event: 'oo', versionLabel: 'b' }), () => r.practice.setSharedDevice(true),
    () => r.practice.noteFileSaved(1), () => r.practice.putBackRun({ id: 'pr9' }), () => r.practice.putBackPiece({ piece: { id: 'pp9' }, runs: [] }),
  ]) assert.equal(call(), null);
  assert.equal(r.local.getItem(PRACTICE_KEY), future);
});

test('the first saveRun asks to keep the data once, never twice', async () => {
  const r = rig();
  r.practice.addPiece({ label: 'x', event: 'oo', versionLabel: 'y' });
  await tick();
  assert.equal(r.nav.asks, 0, 'a piece alone does not ask');
  r.practice.saveRun(input());
  r.practice.saveRun(input());
  await tick();
  assert.equal(r.nav.asks, 1);
  const again = createPracticeStore(r.events, { nav: r.nav, now: () => 1 });
  again.saveRun(input());
  await tick();
  assert.equal(r.nav.asks, 1, 'a new store on the same device does not ask again');
});

test('the ask never happens in the demo, after an earlier judge ask, or with no navigator', async () => {
  globalThis.TabulaDemo = {};
  try {
    const r = rig();
    r.practice.saveRun(input());
    await tick();
    assert.equal(r.nav.asks, 0);
    assert.equal(r.local.getItem(PERSIST_ASKED_KEY), null);
  } finally { delete globalThis.TabulaDemo; }
  const earlier = rig({ [PERSIST_ASKED_KEY]: '123' });
  earlier.practice.saveRun(input());
  await tick();
  assert.equal(earlier.nav.asks, 0);
  assert.equal(earlier.local.getItem(PERSIST_ASKED_KEY), '123');
  const none = rig({}, { nav: null });
  none.practice.saveRun(input());
  await tick();
  assert.equal(none.local.getItem(PERSIST_ASKED_KEY), null, 'nav: null writes nothing');
});

test('a failed saveRun does not ask', async () => {
  const r = rig();
  block(r.local);
  r.practice.saveRun(input());
  await tick();
  assert.equal(r.nav.asks, 0);
});

test('removePiece then putBackPiece gives back the piece and its runs', () => {
  const r = rig();
  const p = r.practice.addPiece({ label: 'My speech', event: 'oo', versionLabel: 'First cut' });
  const other = r.practice.addPiece({ label: 'Other', event: 'oo', versionLabel: 'One' });
  const a = r.practice.saveRun(input({ pieceId: p.id }));
  const b = r.practice.saveRun(input({ pieceId: p.id, startedAt: 30000 }));
  const c = r.practice.saveRun(input({ pieceId: other.id }));
  const before = r.practice.read();
  const removed = r.practice.removePiece(p.id);
  assert.deepEqual(removed.piece, before.pieces.find((x) => x.id === p.id));
  assert.deepEqual(removed.runs.map((x) => x.id).sort(), [a.id, b.id].sort());
  assert.deepEqual(r.practice.allRuns().map((x) => x.id), [c.id]);
  assert.equal(r.practice.piece(p.id), null);
  assert.equal(r.practice.putBackPiece(removed), true);
  assert.deepEqual(r.practice.read(), before);
  assert.equal(r.practice.putBackPiece(removed), null, 'a second put back changes nothing');
  assert.equal(r.practice.removePiece('nope'), null);
});

test('updateRun moves a run to another version, and Undo moves it back', () => {
  const r = rig();
  const p = r.practice.addPiece({ label: 'My speech', event: 'oo', versionLabel: 'First cut' });
  const first = p.currentVersionId;
  const run = r.practice.saveRun(input({ pieceId: p.id }));
  assert.equal(run.versionId, first, 'no versionId: the current version');
  const second = r.practice.addVersion(p.id, { label: 'Second cut', note: 'New ending.' });
  assert.equal(r.practice.piece(p.id).currentVersionId, second.id);
  const before = r.practice.updateRun(run.id, { versionId: second.id });
  assert.deepEqual(before, run);
  assert.equal(r.practice.run(run.id).versionId, second.id);
  assert.equal(r.practice.removeRun(run.id).versionId, second.id);
  assert.equal(r.practice.putBackRun(before), true);
  assert.deepEqual(r.practice.run(run.id), run);
  const other = r.practice.addPiece({ label: 'Other', event: 'oo', versionLabel: 'Only' });
  r.practice.updateRun(run.id, { pieceId: other.id });
  assert.deepEqual([r.practice.run(run.id).pieceId, r.practice.run(run.id).versionId], [other.id, other.currentVersionId], 'pieceId alone: that piece\'s current version');
  r.practice.updateRun(run.id, { pieceId: null });
  assert.deepEqual([r.practice.run(run.id).pieceId, r.practice.run(run.id).versionId], [null, null]);
});

test('a version from another piece is refused', () => {
  const r = rig();
  const p = r.practice.addPiece({ label: 'One', event: 'oo', versionLabel: 'A' });
  const q = r.practice.addPiece({ label: 'Two', event: 'oo', versionLabel: 'B' });
  const run = r.practice.saveRun(input({ pieceId: p.id }));
  assert.equal(r.practice.updateRun(run.id, { versionId: q.currentVersionId }), null);
  assert.equal(r.practice.updateRun(run.id, { pieceId: p.id, versionId: q.currentVersionId }), null);
  assert.equal(r.practice.saveRun(input({ pieceId: p.id, versionId: q.currentVersionId })), null);
  assert.equal(r.practice.saveRun(input({ versionId: q.currentVersionId })), null, 'a version with no piece');
  assert.equal(r.practice.saveRun(input({ pieceId: 'gone' })), null);
  assert.equal(r.practice.useVersion(p.id, q.currentVersionId), null);
  assert.equal(r.practice.setFinal(p.id, q.currentVersionId), null);
  assert.equal(r.practice.run(run.id).versionId, p.currentVersionId);
});

test('section labels, notes and piece edits keep to the rules', () => {
  const r = rig();
  const run = r.practice.saveRun(input({ marks: [{ atMs: 1000, label: 'a' }, { atMs: 2000, label: 'b' }] }));
  r.practice.updateRun(run.id, { sectionLabels: ['Open', null, 'Close\nnow', 'extra'], note: 'one\ntwo' });
  const after = r.practice.run(run.id);
  assert.equal(after.firstLabel, 'Open');
  assert.deepEqual(after.marks.map((m) => m.label), ['a', 'Close now']);
  assert.equal(after.note, 'one two');
  const p = r.practice.addPiece({ label: 'Duo piece', event: 'duo', partnerCode: 'b7', versionLabel: 'First' });
  assert.equal(p.partnerCode, 'B7');
  assert.equal(r.practice.updatePiece(p.id, { partnerCode: 'Maya Lee' }), null);
  assert.equal(r.practice.updatePiece(p.id, { label: ' ' }), null);
  assert.equal(r.practice.updatePiece(p.id, { label: 'New name', partnerCode: '' }).label, 'New name');
  assert.equal(r.practice.addVersion(p.id, { label: '' }), null, 'an empty version label is refused');
  const v = r.practice.addVersion(p.id, { label: 'Second' });
  assert.equal(r.practice.updateVersion(p.id, v.id, { note: 'Cut the middle.' }).versions.find((x) => x.id === v.id).note, 'Cut the middle.');
  assert.equal(r.practice.setFinal(p.id, v.id).versions.filter((x) => x.final).length, 1);
  assert.equal(r.practice.setFinal(p.id, null).versions.filter((x) => x.final).length, 0);
  assert.equal(r.practice.useVersion(p.id, p.currentVersionId).currentVersionId, p.currentVersionId);
  const saved = r.practice.saveRun(input({ selfFilmed: true, script: 'whole speech' }));
  assert.equal(saved.selfFilmed, false);
  assert.equal('script' in saved, false);
});

test('clearPractice removes the practice key and keeps rooms; the shared answer and file time go too', () => {
  const r = rig({ [ROOMS_KEY]: '[{"id":"r1"}]' });
  r.practice.saveRun(input());
  r.practice.setSharedDevice(true);
  r.practice.noteFileSaved(123);
  assert.equal(r.practice.read().sharedDevice, true);
  assert.equal(r.practice.read().fileSavedAt, 123);
  assert.equal(r.practice.clearPractice(), true);
  assert.equal(r.local.getItem(PRACTICE_KEY), null);
  assert.equal(r.local.getItem(ROOMS_KEY), '[{"id":"r1"}]');
  assert.deepEqual(r.practice.read(), emptyPractice());
  assert.equal(r.practice.setSharedDevice('yes'), null);
});

test('makeBackup includes the practice key and restoreItems brings it back', () => {
  const r = rig();
  r.practice.addPiece({ label: 'My speech', event: 'oo', versionLabel: 'First' });
  r.practice.saveRun(input());
  const saved = r.events.snapshot(PREFIX);
  assert.ok(PRACTICE_KEY in saved);
  const file = makeBackup(saved, { now: '2026-12-07T00:00:00.000Z' });
  const back = readBackup(JSON.stringify(file));
  const items = restoreItems({}, back);
  assert.equal(items[PRACTICE_KEY], saved[PRACTICE_KEY]);
  const fresh = rig();
  fresh.events.replaceAll(PREFIX, items);
  assert.deepEqual(fresh.practice.read(), r.practice.read());
});

test('a bad or repeated id from makeId never clashes or leaves a half write', () => {
  const r = rig();
  const fixed = createPracticeStore(r.events, { nav: null, now: () => 1, makeId: (p) => (p === 'pv' ? 'bad id!' : p + 'same') });
  const p = fixed.addPiece({ label: 'One', event: 'oo', versionLabel: 'A' });
  const q = fixed.addPiece({ label: 'Two', event: 'oo', versionLabel: 'B' });
  assert.notEqual(p.id, q.id);
  assert.match(p.currentVersionId, /^pv[0-9a-f]{12}$/);
  const v = fixed.addVersion(p.id, { label: 'C' });
  assert.equal(fixed.piece(p.id).currentVersionId, v.id);
  const a = fixed.saveRun(input()), b = fixed.saveRun(input());
  assert.notEqual(a.id, b.id);
  assert.equal(fixed.allRuns().length, 2);
});

test('recentRuns gives at most 3, newest first', () => {
  const r = rig();
  for (let i = 0; i < 5; i++) r.practice.saveRun(input({ startedAt: 10000 * (i + 1) }));
  assert.deepEqual(r.practice.recentRuns().map((x) => x.startedAt), [50000, 40000, 30000]);
  assert.equal(r.practice.recentRuns(10).length, 3);
  assert.equal(r.practice.recentRuns(1).length, 1);
  assert.equal(r.practice.recentRuns(0).length, 0);
  assert.equal(r.practice.allRuns().length, 5);
  assert.equal(r.practice.hasPractice(), true);
});

test('runsOfPiece and the lists come newest first', () => {
  const r = rig();
  const p = r.practice.addPiece({ label: 'One', event: 'oo', versionLabel: 'A' });
  const q = r.practice.addPiece({ label: 'Two', event: 'oo', versionLabel: 'B' });
  r.practice.saveRun(input({ pieceId: p.id, startedAt: 1 }));
  r.practice.saveRun(input({ pieceId: p.id, startedAt: 3 }));
  r.practice.saveRun(input({ pieceId: q.id, startedAt: 2 }));
  assert.deepEqual(r.practice.runsOfPiece(p.id).map((x) => x.startedAt), [3, 1]);
  assert.deepEqual(r.practice.pieces().map((x) => x.id), [q.id, p.id]);
});
