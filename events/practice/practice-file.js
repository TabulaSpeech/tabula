// Solo practice on this device: the season file part. practiceForFile turns the practice state into the file's
// practice shape (core/season-file.js); savePracticeSeasonFile saves one season file with this device's rounds and
// practice. Nothing leaves the device unless the student or judge saves the file. The file holds no mark labels, no
// script text and no names. Labels, notes and partner codes go in only with includeNotes.
import { downloadFile } from '../../core/store.js';
import { build, fileName } from '../../core/season-file.js';
import { dayOf } from '../js/rooms.js';
import { APP, speechSeasonRounds } from '../season/season.js';
import { createPracticeStore } from './practice-store.js';

const sec = (ms) => Math.round(ms / 100) / 10;

/**
 * The practice state in the season file's shape, or null when there is no piece and no run. Dates are the device's
 * local day (dayOf). opts: { includeNotes } (false by default: ids, events, dates and times only).
 */
export function practiceForFile(state, opts) {
  const withNotes = Boolean(opts && opts.includeNotes === true);
  const s = state || {};
  const pieces = Array.isArray(s.pieces) ? s.pieces : [];
  const runs = Array.isArray(s.runs) ? s.runs : [];
  if (!pieces.length && !runs.length) return null;
  return {
    pieces: pieces.map((p) => {
      const out = { id: p.id, event: p.event };
      if (withNotes) out.label = p.label;
      if (withNotes && p.partnerCode) out.partnerCode = p.partnerCode;
      if (p.currentVersionId) out.current = p.currentVersionId;
      out.versions = (p.versions || []).map((v) => {
        const one = { id: v.id, date: dayOf(v.createdAt) };
        if (withNotes) one.label = v.label;
        if (withNotes && v.note) one.note = v.note;
        if (v.final) one.final = true;
        return one;
      });
      return out;
    }),
    runs: runs.map((r) => {
      const out = { id: r.id, date: dayOf(r.startedAt), event: r.event };
      if (r.pieceId) out.piece = r.pieceId;
      if (r.pieceId && r.versionId) out.version = r.versionId;
      out.lengthSec = sec(r.durationMs);
      if (r.prepMs != null) out.prepSec = sec(r.prepMs);
      out.marksSec = (r.marks || []).map((m) => sec(m.atMs));
      if (r.customLimit != null) out.limitSec = r.customLimit;
      if (withNotes && r.note) out.note = r.note;
      return out;
    }),
  };
}

/**
 * Save this device's season file to the downloads: the rounds (speechSeasonRounds) and the practice part.
 * env: { rooms(), data, now(), ui, store } (the app env Settings has). opts: { includeComments, includeNotes }.
 * Returns the file object, or null when there is nothing to save. When the file holds practice, the time it was saved
 * is noted (noteFileSaved) after the download call returns.
 */
export function savePracticeSeasonFile(env, opts) {
  const o = opts || {};
  const includeComments = o.includeComments === true;
  const includeNotes = o.includeNotes === true;
  const rounds = speechSeasonRounds(env.rooms(), env.data.events, { includeComments });
  const practiceStore = createPracticeStore(env.store, { now: env.now, nav: null });
  // A state this copy cannot read (a recovery is pending, or a newer version saved it) stays out of the file, and
  // the toast says so, so the file never looks complete when it is not.
  const state = practiceStore.read();
  const practice = state.readOnly ? null : practiceForFile(state, { includeNotes });
  if (!rounds.length && !practice) { env.ui.toast('There is nothing to save yet.', { key: 'season' }); return null; }
  const now = env.now();
  const file = build(rounds, { app: APP, now, includeComments, practice, includeNotes });
  downloadFile(fileName(APP, dayOf(now)), JSON.stringify(file, null, 2), 'application/json');
  if (practice) practiceStore.noteFileSaved(now);
  env.ui.toast(state.readOnly ? 'The season file is in your downloads. Practice on this device could not be read, so it is not in the file.' : 'The season file is in your downloads.', { key: 'season' });
  return file;
}
