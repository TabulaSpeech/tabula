// Solo practice on this device: the store. One key holds every piece and run (PRACTICE_KEY, under the events PREFIX),
// so a backup and Clear this device include it with no change. Each write reads, changes, cleans and saves the whole
// state. A write that cannot save returns null and the state does not change; the events store shows the toast.
// The rules of the shape are in practice-model.js. The room draft lives in the room screen's own key, not in this state.
import { askToKeepOnce } from '../js/store.js';
import {
  PRACTICE_KEY, MAX_PIECES, MAX_VERSIONS, LABEL_MAX, NOTE_MAX, MARK_LABEL_MAX,
  emptyPractice, cleanPractice, newPiece, newRun, currentVersion, partnerCodeError,
} from './practice-model.js';

const RECENT_MAX = 3;
const line = (v, max) => (typeof v === 'string' ? v.replace(/[\r\n\t]+/g, ' ').trim().slice(0, max) : '');
const clone = (x) => (x == null ? x : JSON.parse(JSON.stringify(x)));
function randomId(prefix) {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(6));
  return prefix + [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * The practice store. store: the events store (createEventsStore in events/js/store.js) or any { get, set, del }.
 * opts: { now (the clock, ms), nav (the navigator, for the one ask to keep the data; null asks nothing), makeId(prefix)
 * (for tests) }.
 *
 * Reads: read() → PracticeState (never throws: when the store cannot be read it is the empty state with readOnly: true),
 * recentRuns(limit = 3, at most 3), allRuns(), runsOfPiece(pieceId), run(id), piece(id), pieces(), hasPractice().
 * Lists come newest first.
 *
 * Writes return null when they fail (a read-only state, a refused value, or a save that did not happen). On success:
 * addPiece({ label, event, partnerCode?, versionLabel }) → the new Piece; updatePiece(id, { label?, partnerCode? }),
 * updateVersion(pieceId, versionId, { label?, note? }), useVersion(pieceId, versionId) and
 * setFinal(pieceId, versionId|null) → the Piece after the change; addVersion(pieceId, { label, note? }) → the new
 * Version (it becomes the current one); removePiece(id) → { piece, runs } (the piece and its runs, for Undo);
 * putBackPiece(removed) → true; saveRun(input) → the saved Run; updateRun(id, { note?, sectionLabels?, pieceId?,
 * versionId? }) → the Run as it was before, for Undo; removeRun(id) → the Run; putBackRun(run) → true;
 * setSharedDevice(true|false) → true; noteFileSaved(at) → true; clearPractice() → true, or false when the key could
 * not be removed. clearPractice also drops fileSavedAt and sharedDevice, so the next person is asked again.
 *
 * saveRun input: { event, pieceId?, versionId?, startedAt, endedAt, durationMs, prepMs?, firstLabel?,
 * marks: [{ atMs, label }], note?, customLimit? }. With a pieceId and no versionId, the run goes to that piece's
 * current version. The store makes the id and sets selfFilmed: false. The first good saveRun asks the browser once to
 * keep the data (not in the demo, and not when the app asked before).
 */
export function createPracticeStore(store, opts = {}) {
  const now = typeof opts.now === 'function' ? opts.now : () => Date.now();
  const nav = 'nav' in opts ? opts.nav : globalThis.navigator;
  const makeId = typeof opts.makeId === 'function' ? opts.makeId : randomId;
  // A new id that is valid and not taken; a bad or repeated one from makeId falls back to a random one.
  const freshId = (prefix, taken) => {
    let id = makeId(prefix);
    while (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(id) || taken.has(id)) id = randomId(prefix);
    return id;
  };
  const allIds = (s) => new Set([...s.pieces.flatMap((p) => [p.id, ...p.versions.map((v) => v.id)]), ...s.runs.map((r) => r.id)]);
  let asked = false;

  function read() {
    let raw;
    try { raw = store.get(PRACTICE_KEY, null); } catch { return Object.assign(emptyPractice(), { readOnly: true }); }
    return cleanPractice(raw == null ? emptyPractice() : raw);
  }

  // change(state) changes the copy and returns what the write returns (from the saved state, through pick), or null.
  function write(change, pick) {
    const state = read();
    if (state.readOnly) return null;
    const draft = clone(state);
    const out = change(draft);
    if (out == null || out === false) return null;
    const next = cleanPractice(draft);
    let ok;
    try { ok = store.set(PRACTICE_KEY, next); } catch { ok = false; }
    if (ok === false) return null;
    return pick ? pick(next, out) : out;
  }

  const findPiece = (s, id) => s.pieces.find((p) => p.id === id) || null;
  const savedPiece = (s, out) => clone(findPiece(s, out.id));
  // A run's piece and version, checked: { pieceId, versionId }, or null when the version is not the piece's.
  function link(s, pieceId, versionId) {
    if (pieceId == null) return versionId == null ? { pieceId: null, versionId: null } : null;
    const p = findPiece(s, pieceId);
    if (!p) return null;
    if (versionId == null) { const cur = currentVersion(p); return { pieceId: p.id, versionId: cur ? cur.id : null }; }
    return p.versions.some((x) => x.id === versionId) ? { pieceId: p.id, versionId } : null;
  }

  function askOnce() {
    if (asked || globalThis.TabulaDemo) return;
    asked = true;
    try { askToKeepOnce(store, now, nav).catch(() => {}); } catch { /* the ask is a nicety; the run is saved */ }
  }

  const api = {
    read,
    recentRuns(limit = RECENT_MAX) {
      const n = Math.max(0, Math.min(RECENT_MAX, Number.isInteger(limit) ? limit : RECENT_MAX));
      return read().runs.slice(0, n);
    },
    allRuns: () => read().runs,
    runsOfPiece: (pieceId) => read().runs.filter((r) => r.pieceId === pieceId),
    run: (id) => read().runs.find((r) => r.id === id) || null,
    piece: (id) => findPiece(read(), id),
    pieces: () => read().pieces,
    hasPractice() { const s = read(); return s.pieces.length > 0 || s.runs.length > 0; },

    addPiece(input) {
      return write((s) => {
        if (s.pieces.length >= MAX_PIECES) return null;
        const taken = allIds(s);
        const p = newPiece(input, now(), (prefix) => freshId(prefix, taken));
        if (!p) return null;
        s.pieces.push(p);
        return p;
      }, savedPiece);
    },
    updatePiece(id, change) {
      const c = change || {};
      return write((s) => {
        const p = findPiece(s, id);
        if (!p) return null;
        if ('label' in c) { const label = line(c.label, LABEL_MAX); if (!label) return null; p.label = label; }
        if ('partnerCode' in c) { if (typeof c.partnerCode !== 'string' || partnerCodeError(c.partnerCode)) return null; p.partnerCode = c.partnerCode.trim().toUpperCase(); }
        p.updatedAt = Math.max(p.updatedAt, now());
        return p;
      }, savedPiece);
    },
    addVersion(pieceId, input) {
      const o = input || {};
      return write((s) => {
        const p = findPiece(s, pieceId);
        const label = line(o.label, LABEL_MAX);
        if (!p || !label || p.versions.length >= MAX_VERSIONS) return null;
        const at = now();
        const v = { id: freshId('pv', allIds(s)), label, note: line(o.note, NOTE_MAX), createdAt: at, final: false };
        p.versions.push(v);
        p.currentVersionId = v.id;
        p.updatedAt = Math.max(p.updatedAt, at);
        return v;
      }, (s, v) => clone(findPiece(s, pieceId).versions.find((x) => x.id === v.id) || null));
    },
    updateVersion(pieceId, versionId, change) {
      const c = change || {};
      return write((s) => {
        const p = findPiece(s, pieceId);
        const v = p && p.versions.find((x) => x.id === versionId);
        if (!v) return null;
        if ('label' in c) { const label = line(c.label, LABEL_MAX); if (!label) return null; v.label = label; }
        if ('note' in c) v.note = line(c.note, NOTE_MAX);
        p.updatedAt = Math.max(p.updatedAt, now());
        return p;
      }, savedPiece);
    },
    useVersion(pieceId, versionId) {
      return write((s) => {
        const p = findPiece(s, pieceId);
        if (!p || !p.versions.some((x) => x.id === versionId)) return null;
        p.currentVersionId = versionId;
        p.updatedAt = Math.max(p.updatedAt, now());
        return p;
      }, savedPiece);
    },
    setFinal(pieceId, versionId) {
      return write((s) => {
        const p = findPiece(s, pieceId);
        if (!p || (versionId != null && !p.versions.some((x) => x.id === versionId))) return null;
        for (const v of p.versions) v.final = versionId != null && v.id === versionId;
        p.updatedAt = Math.max(p.updatedAt, now());
        return p;
      }, savedPiece);
    },
    removePiece(id) {
      return write((s) => {
        const p = findPiece(s, id);
        if (!p) return null;
        const runs = s.runs.filter((r) => r.pieceId === id);
        s.pieces = s.pieces.filter((x) => x.id !== id);
        s.runs = s.runs.filter((r) => r.pieceId !== id);
        return { piece: clone(p), runs: clone(runs) };
      });
    },
    putBackPiece(removed) {
      const r = removed || {};
      if (!r.piece || typeof r.piece !== 'object') return null;
      return write((s) => {
        if (findPiece(s, r.piece.id) || s.pieces.length >= MAX_PIECES) return null;
        s.pieces.push(clone(r.piece));
        const have = new Set(s.runs.map((x) => x.id));
        for (const run of Array.isArray(r.runs) ? r.runs : []) if (run && !have.has(run.id)) s.runs.push(clone(run));
        return true;
      }, (next) => (findPiece(next, r.piece.id) ? true : null));
    },
    saveRun(input) {
      const o = input || {};
      const saved = write((s) => {
        const taken = allIds(s);
        const run = newRun(o, now(), (prefix) => freshId(prefix, taken));
        const l = link(s, o.pieceId == null ? null : o.pieceId, o.versionId == null ? null : o.versionId);
        if (!l) return null;
        Object.assign(run, l);
        s.runs.push(run);
        return run;
      }, (next, run) => clone(next.runs.find((x) => x.id === run.id) || null));
      if (saved) askOnce();
      return saved;
    },
    updateRun(id, change) {
      const c = change || {};
      return write((s) => {
        const run = s.runs.find((r) => r.id === id);
        if (!run) return null;
        const before = clone(run);
        if ('pieceId' in c || 'versionId' in c) {
          const pieceId = 'pieceId' in c ? c.pieceId : run.pieceId;
          const l = link(s, pieceId == null ? null : pieceId, c.versionId == null ? null : c.versionId);
          if (!l) return null;
          Object.assign(run, l);
        }
        if ('note' in c) run.note = line(c.note, NOTE_MAX);
        if (Array.isArray(c.sectionLabels)) {
          c.sectionLabels.forEach((label, i) => {
            if (typeof label !== 'string') return;
            if (i === 0) run.firstLabel = line(label, MARK_LABEL_MAX);
            else if (run.marks[i - 1]) run.marks[i - 1].label = line(label, MARK_LABEL_MAX);
          });
        }
        return before;
      });
    },
    removeRun(id) {
      return write((s) => {
        const run = s.runs.find((r) => r.id === id);
        if (!run) return null;
        s.runs = s.runs.filter((r) => r.id !== id);
        return clone(run);
      });
    },
    putBackRun(run) {
      if (!run || typeof run !== 'object') return null;
      return write((s) => {
        if (s.runs.some((r) => r.id === run.id)) return null;
        s.runs.push(clone(run));
        return true;
      }, (next) => (next.runs.some((r) => r.id === run.id) ? true : null));
    },
    setSharedDevice(value) {
      if (typeof value !== 'boolean') return null;
      return write((s) => { s.sharedDevice = value; return true; });
    },
    noteFileSaved(at) {
      if (typeof at !== 'number' || !Number.isFinite(at) || at < 0) return null;
      return write((s) => { s.fileSavedAt = at; return true; });
    },
    clearPractice() {
      let ok;
      try { ok = store.del(PRACTICE_KEY); } catch { ok = false; }
      return ok !== false;
    },
  };
  return Object.freeze(api);
}
