// Practice on your own: the one draft run, kept on this device so a reload or a closed tab never loses it. The draft
// is the run in the practice room before Save run: its event, piece and version, its own time limit, the clock
// (timer.js timing), the marks and the note. There is one draft at a time. The season file never holds it.
// store: the events store ({ get, set, del }). A write the store refuses returns false; a read never throws.
export const DRAFT_KEY = 'tabulaEvents.practiceDraft.v1';

// A new draft for an event. piece: the piece to practice, or null.
export function newDraft(event, piece) {
  return { event: String(event || ''), pieceId: piece ? piece.id : null, versionId: piece ? piece.currentVersionId || null : null, customLimit: null, timing: { run: null, runs: [], usedMs: 0, overLimit: false, overGrace: false }, marks: [], note: '', startedAt: null };
}

// True when the draft holds time: a clock that runs, or a stopped run that is not saved.
export const draftBusy = (d) => Boolean(d && d.timing && (d.timing.run || Number(d.timing.usedMs) > 0));

const valid = (d) => Boolean(d && typeof d === 'object' && typeof d.event === 'string' && d.event && d.timing && typeof d.timing === 'object' && Array.isArray(d.marks));

export function createPracticeDraft(store) {
  return Object.freeze({
    draft() {
      try { const d = store.get(DRAFT_KEY, null); return valid(d) ? d : null; } catch { return null; }
    },
    saveDraft(d) {
      if (!valid(d)) return false;
      try { return store.set(DRAFT_KEY, d) !== false; } catch { return false; }
    },
    clearDraft() {
      try { return store.del(DRAFT_KEY) !== false; } catch { return false; }
    },
  });
}
