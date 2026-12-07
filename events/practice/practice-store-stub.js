// Practice on your own: a stand-in for the practice data modules (practice-model.js, practice-store.js and
// practice-file.js) until they land on main. It has the same export names and the same shapes, so the screens in this
// folder import them only through practice-api.js, and one change there swaps this file out. Delete this file then.
// It keeps the data in the events store under PRACTICE_KEY, like the real store. Pure but for savePracticeSeasonFile,
// which saves a file to the downloads.
import { downloadFile } from '../../core/store.js';
import { build, fileName } from '../../core/season-file.js';
import { APP, speechSeasonRounds } from '../season/season.js';
import { dayOf } from '../js/rooms.js';

export const PRACTICE_KEY = 'tabulaEvents.practice.v1';
export const NOTE_MAX = 140;
export const LABEL_MAX = 60;
export const CODE_MAX = 12;
export const MARK_LABEL_MAX = 40;
export const MARKS_MAX = 30;
export const LIMIT_MAX = 3600;

let seq = 0;
const makeId = (prefix) => prefix + Date.now().toString(36) + (++seq).toString(36);
const text = (v, max) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max);
const empty = () => ({ v: 1, pieces: [], runs: [] });

// ---------- the model ----------
// The sections of a run: one range per mark, from the start (or the mark before) to the mark, then the last mark to
// the end. [{ fromMs, toMs, label }]. A run with no marks has no sections.
export function sectionsOf(run) {
  const marks = ((run && run.marks) || []).filter((m) => m && Number.isFinite(m.atMs) && m.atMs > 0 && m.atMs < run.durationMs).sort((a, b) => a.atMs - b.atMs);
  if (!marks.length) return [];
  const out = [];
  let from = 0;
  for (const m of marks) { out.push({ fromMs: from, toMs: m.atMs, label: '' }); from = m.atMs; }
  out.push({ fromMs: from, toMs: run.durationMs, label: '' });
  const names = (run.sectionLabels || []);
  return out.map((s, i) => Object.assign(s, { label: text(names[i], MARK_LABEL_MAX) }));
}
// The limit a run was timed on, in seconds: its own limit, else the event's.
export const runLimit = (run, event) => (run && Number(run.customLimit) > 0 ? Number(run.customLimit) : Number(event && event.timing && event.timing.limit) || 0);
export const currentVersion = (piece) => (piece && (piece.versions || []).find((v) => v.id === piece.currentVersionId)) || null;
export const finalVersion = (piece) => (piece && (piece.versions || []).find((v) => v.final)) || null;
// '' when the partner code is fine, else a plain sentence.
export function partnerCodeError(code) {
  const c = String(code == null ? '' : code).trim();
  if (!c) return '';
  if (c.length > CODE_MAX) return 'Use ' + CODE_MAX + ' characters or fewer.';
  if (!/^[A-Za-z0-9-]+$/.test(c)) return 'Use letters and digits only. A code, not a name.';
  if (/^[A-Za-z]{4,}$/.test(c)) return 'That looks like a name. Use a code, for example B07.';
  return '';
}

// ---------- the store ----------
export function createPracticeStore(store, opts) {
  const o = opts || {};
  const now = () => (typeof o.now === 'function' ? o.now() : Date.now());
  const read = () => {
    try { const v = store.get(PRACTICE_KEY, null); return v && Array.isArray(v.pieces) && Array.isArray(v.runs) ? v : empty(); } catch { return empty(); }
  };
  const write = (v) => store.set(PRACTICE_KEY, v) !== false;
  const change = (fn) => { const v = structuredClone(read()); const out = fn(v); return out === false ? false : write(v) ? (out === undefined ? true : out) : false; };
  const byNew = (a, b) => b.startedAt - a.startedAt;

  return Object.freeze({
    read,
    pieces: () => read().pieces.slice().sort((a, b) => b.updatedAt - a.updatedAt),
    piece: (id) => read().pieces.find((p) => p.id === id) || null,
    allRuns: () => read().runs.slice().sort(byNew),
    recentRuns: (n) => read().runs.slice().sort(byNew).slice(0, n),
    run: (id) => read().runs.find((r) => r.id === id) || null,
    addPiece({ label, event, partnerCode, versionLabel }) {
      const t = now();
      const v = { id: makeId('v'), label: text(versionLabel, LABEL_MAX) || 'First version', createdAt: t, final: false, note: '' };
      const p = { id: makeId('p'), event: String(event), label: text(label, LABEL_MAX), partnerCode: event === 'duo' ? text(partnerCode, CODE_MAX) : '', versions: [v], currentVersionId: v.id, createdAt: t, updatedAt: t };
      if (!p.label || partnerCodeError(p.partnerCode)) return null;
      return change((s) => { s.pieces.push(p); return p; }) || null;
    },
    updatePiece(id, patch) {
      return change((s) => {
        const p = s.pieces.find((x) => x.id === id);
        if (!p) return false;
        if ('label' in patch) { const l = text(patch.label, LABEL_MAX); if (!l) return false; p.label = l; }
        if ('partnerCode' in patch) { if (partnerCodeError(patch.partnerCode)) return false; p.partnerCode = text(patch.partnerCode, CODE_MAX); }
        p.updatedAt = now();
        return p;
      });
    },
    removePiece(id) {
      return change((s) => {
        const i = s.pieces.findIndex((x) => x.id === id);
        if (i < 0) return false;
        const piece = s.pieces.splice(i, 1)[0];
        const runs = s.runs.filter((r) => r.pieceId === id);
        s.runs = s.runs.filter((r) => r.pieceId !== id);
        return { piece, runs, index: i };
      });
    },
    putBackPiece(removed) {
      if (!removed || !removed.piece) return false;
      return change((s) => { if (s.pieces.some((p) => p.id === removed.piece.id)) return false; s.pieces.splice(removed.index || 0, 0, removed.piece); s.runs.push(...(removed.runs || [])); });
    },
    addVersion(pieceId, { label }) {
      const l = text(label, LABEL_MAX);
      if (!l) return null;
      return change((s) => {
        const p = s.pieces.find((x) => x.id === pieceId);
        if (!p) return false;
        const v = { id: makeId('v'), label: l, createdAt: now(), final: false, note: '' };
        p.versions.push(v); p.currentVersionId = v.id; p.updatedAt = now();
        return v;
      }) || null;
    },
    useVersion(pieceId, versionId) {
      return change((s) => { const p = s.pieces.find((x) => x.id === pieceId); if (!p || !p.versions.some((v) => v.id === versionId)) return false; p.currentVersionId = versionId; p.updatedAt = now(); });
    },
    setFinal(pieceId, versionId) {
      return change((s) => {
        const p = s.pieces.find((x) => x.id === pieceId);
        if (!p || (versionId && !p.versions.some((v) => v.id === versionId))) return false;
        for (const v of p.versions) v.final = v.id === versionId;
        p.updatedAt = now();
      });
    },
    saveRun(input) {
      const i = input || {};
      const durationMs = Math.max(0, Math.round(Number(i.durationMs) || 0));
      const run = {
        id: makeId('r'), event: String(i.event || ''), pieceId: i.pieceId || null, versionId: i.versionId || null,
        startedAt: Number(i.startedAt) || now(), endedAt: Number(i.endedAt) || now(), durationMs,
        prepMs: null, firstLabel: '',
        marks: (i.marks || []).filter((m) => m && m.atMs > 0 && m.atMs < durationMs).slice(0, MARKS_MAX).map((m) => ({ atMs: Math.round(m.atMs), label: text(m.label, MARK_LABEL_MAX) })),
        note: text(i.note, NOTE_MAX), selfFilmed: false,
        customLimit: Number(i.customLimit) > 0 ? Math.min(LIMIT_MAX, Math.round(i.customLimit)) : null,
      };
      if (!run.event || !durationMs) return null;
      return change((s) => { s.runs.push(run); return run; }) || null;
    },
    updateRun(id, patch) {
      return change((s) => {
        const r = s.runs.find((x) => x.id === id);
        if (!r) return false;
        const before = structuredClone(r);
        if ('note' in patch) r.note = text(patch.note, NOTE_MAX);
        if ('sectionLabels' in patch) r.sectionLabels = (patch.sectionLabels || []).map((l) => text(l, MARK_LABEL_MAX));
        if ('pieceId' in patch) r.pieceId = patch.pieceId || null;
        if ('versionId' in patch) r.versionId = patch.versionId || null;
        return before;
      }) || null;
    },
    removeRun(id) {
      return change((s) => { const i = s.runs.findIndex((x) => x.id === id); if (i < 0) return false; return s.runs.splice(i, 1)[0]; }) || null;
    },
    putBackRun(run) {
      if (!run || !run.id) return false;
      return change((s) => { const i = s.runs.findIndex((x) => x.id === run.id); if (i >= 0) s.runs[i] = run; else s.runs.push(run); });
    },
    clearPractice() { try { return store.del(PRACTICE_KEY) !== false; } catch { return false; } },
    hasPractice() { const v = read(); return v.pieces.length > 0 || v.runs.length > 0; },
  });
}

// ---------- the season file ----------
// Save the season file with this device's rounds and practice to the downloads. env: { store, rooms(), data, now(),
// ui }. opts: { includeComments, includeNotes }. Returns the file object, or null when there is nothing to save.
export function savePracticeSeasonFile(env, opts) {
  const o = opts || {};
  const rounds = speechSeasonRounds(env.rooms(), env.data.events, { includeComments: Boolean(o.includeComments) });
  const p = createPracticeStore(env.store).read();
  if (!rounds.length && !p.pieces.length && !p.runs.length) { env.ui.toast('There is nothing to save yet.', { key: 'season' }); return null; }
  const now = env.now();
  const file = build(rounds, { app: APP, now, includeComments: Boolean(o.includeComments) });
  file.practice = {
    pieces: p.pieces.map((x) => Object.assign({}, x)),
    runs: p.runs.map((r) => (o.includeNotes ? Object.assign({}, r) : Object.assign({}, r, { note: '' }))),
  };
  downloadFile(fileName(APP, dayOf(now)), JSON.stringify(file, null, 2), 'application/json');
  env.ui.toast('The season file is in your downloads.', { key: 'season' });
  return file;
}
