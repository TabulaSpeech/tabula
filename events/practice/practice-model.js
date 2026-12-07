// Solo practice on this device: the shape of the practice state and its rules. Pure: no DOM, no storage, no clock, no
// network, and no import from events/js. practice-store.js keeps the state under one key; practice-file.js turns it
// into the season file's practice part (core/season-file.js).
//
// The state keeps known fields only. A record is cleaned when it is read and before it is written, so no script text
// or other free text can get in, and running the clean twice gives the same result as running it once (the rule of
// events/js/migrate.js). A state from a newer version (v above 1) comes back unchanged and read-only.
//
// Typedefs (the frozen shape):
/**
 * @typedef {{ v: 1, pieces: Piece[], runs: Run[], fileSavedAt: number|null, sharedDevice: boolean|null, readOnly?: true }} PracticeState
 * @typedef {{ id: string, label: string, event: string, partnerCode: string, currentVersionId: string|null,
 *   versions: Version[], createdAt: number, updatedAt: number }} Piece
 *   label: 1 to 60 characters. event: an event id or 'custom'. partnerCode: '' or a code (letters, digits, a hyphen).
 *   versions: at most 50, oldest first; at most one has final: true.
 * @typedef {{ id: string, label: string, note: string, createdAt: number, final: boolean }} Version
 *   label: 1 to 60 characters. note: one line, at most 140 characters.
 * @typedef {{ atMs: number, label: string }} Mark
 * @typedef {{ id: string, event: string, pieceId: string|null, versionId: string|null, startedAt: number, endedAt: number,
 *   durationMs: number, prepMs: number|null, firstLabel: string, marks: Mark[], note: string, selfFilmed: false,
 *   customLimit: number|null }} Run
 *   durationMs: the speech time the timer used, after any Adjust (not endedAt minus startedAt). prepMs: the prep time
 *   for limited-prep events, else null. marks: sorted by time, each inside the run, at most 50. firstLabel names the
 *   section from 0:00 to the first mark; marks[i].label names the section that starts at mark i. customLimit: whole
 *   seconds, 1 to 3600, or null for the event's limit. A versionId always belongs to the run's piece.
 */

export const PRACTICE_KEY = 'tabulaEvents.practice.v1';
export const PRACTICE_VERSION = 1;
export const NOTE_MAX = 140;
export const LABEL_MAX = 60;
export const CODE_MAX = 12;
export const MARK_LABEL_MAX = 40;
export const MARKS_MAX = 50;
export const LIMIT_MAX = 3600;
export const MAX_PIECES = 500;
export const MAX_VERSIONS = 50;

const EVENT_MAX = 40;
const DAY_MS = 24 * 60 * 60 * 1000;
// The latest time kept: the end of the year 9999, so every kept time has a real YYYY-MM-DD day.
const TIME_MAX = 253402300799999;
// An event id as the event files name them ('oo', 'duo', 'custom'): no free text.
const EVENT_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
// The entry code rule of events/js/room.js (CODE_RE and normCode), copied so this file stays pure.
const CODE_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,11}$/;
const normCode = (s) => String(s == null ? '' : s).trim().toUpperCase();

const isObj = (x) => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
// One line of text: line breaks and tabs become spaces, then trim and cut (the rule of line() in core/season-file.js).
const line = (v, max) => (typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v)) ? String(v).replace(/[\r\n\t]+/g, ' ').trim().slice(0, max) : '');
const idOf = (v) => (typeof v === 'string' && ID_RE.test(v) ? v : '');
const time = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= TIME_MAX ? v : 0);
const span = (v, max) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(Math.round(v), max) : null);
const eventOf = (v) => { const e = line(v, EVENT_MAX).toLowerCase(); return EVENT_RE.test(e) ? e : 'custom'; };

// A random id with a prefix, as newId in events/js/room.js makes it. It holds no name, code or label.
function randomId(prefix) {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(6));
  return prefix + [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const idFrom = (makeId, prefix) => idOf(typeof makeId === 'function' ? makeId(prefix) : randomId(prefix)) || randomId(prefix);

/** '' when code is empty or a valid partner code, else a plain sentence. The code rule of events/js/room.js. */
export function partnerCodeError(code) {
  const c = normCode(code);
  if (!c) return '';
  return CODE_RE.test(c) ? '' : 'Use letters, numbers and a hyphen only, for example A12.';
}
const partnerOf = (v) => { const c = typeof v === 'string' ? normCode(v) : ''; return c && CODE_RE.test(c) ? c : ''; };

/** The empty practice state. */
export const emptyPractice = () => ({ v: PRACTICE_VERSION, pieces: [], runs: [], fileSavedAt: null, sharedDevice: null });

const byNewest = (field) => (a, b) => b[field] - a[field] || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const byOldest = (a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const unique = (list) => { const seen = new Set(); return list.filter((x) => (seen.has(x.id) ? false : (seen.add(x.id), true))); };

function cleanVersion(raw) {
  if (!isObj(raw)) return null;
  const id = idOf(raw.id);
  const label = line(raw.label, LABEL_MAX);
  if (!id || !label) return null;
  return { id, label, note: line(raw.note, NOTE_MAX), createdAt: time(raw.createdAt), final: raw.final === true };
}

function cleanPiece(raw) {
  if (!isObj(raw)) return null;
  const id = idOf(raw.id);
  const label = line(raw.label, LABEL_MAX);
  if (!id || !label) return null;
  const versions = unique((Array.isArray(raw.versions) ? raw.versions : []).map(cleanVersion).filter(Boolean)).sort(byOldest).slice(-MAX_VERSIONS);
  // At most one final version: the newest one marked final keeps it.
  const finals = versions.filter((x) => x.final);
  for (const x of finals.slice(0, -1)) x.final = false;
  const current = idOf(raw.currentVersionId);
  const createdAt = time(raw.createdAt);
  return {
    id, label, event: eventOf(raw.event), partnerCode: partnerOf(raw.partnerCode),
    currentVersionId: versions.some((x) => x.id === current) ? current : null,
    versions, createdAt, updatedAt: Math.max(createdAt, time(raw.updatedAt)),
  };
}

// Marks: whole ms, inside the run (after 0:00 and before its end), one per time, sorted, at most MARKS_MAX.
function cleanMarks(list, durationMs) {
  const seen = new Set();
  return (Array.isArray(list) ? list : []).filter(isObj)
    .map((m) => ({ atMs: typeof m.atMs === 'number' && Number.isFinite(m.atMs) ? Math.round(m.atMs) : -1, label: line(m.label, MARK_LABEL_MAX) }))
    .filter((m) => m.atMs > 0 && m.atMs < durationMs)
    .sort((a, b) => a.atMs - b.atMs)
    .filter((m) => (seen.has(m.atMs) ? false : (seen.add(m.atMs), true)))
    .slice(0, MARKS_MAX);
}

function cleanRun(raw, pieces) {
  if (!isObj(raw)) return null;
  const id = idOf(raw.id);
  if (!id) return null;
  const startedAt = time(raw.startedAt);
  const durationMs = span(raw.durationMs, DAY_MS) || 0;
  const piece = pieces.get(idOf(raw.pieceId)) || null;
  const versionId = piece && piece.versions.some((x) => x.id === raw.versionId) ? raw.versionId : null;
  return {
    id, event: eventOf(raw.event), pieceId: piece ? piece.id : null, versionId,
    startedAt, endedAt: Math.max(startedAt, time(raw.endedAt)), durationMs, prepMs: span(raw.prepMs, DAY_MS),
    firstLabel: line(raw.firstLabel, MARK_LABEL_MAX), marks: cleanMarks(raw.marks, durationMs), note: line(raw.note, NOTE_MAX),
    selfFilmed: false, customLimit: Number.isInteger(raw.customLimit) && raw.customLimit >= 1 && raw.customLimit <= LIMIT_MAX ? raw.customLimit : null,
  };
}

/**
 * The practice state with known fields only. Anything that is not a state gives the empty state. A state with v above
 * 1 comes back unchanged with readOnly: true. A v: 1 state never keeps readOnly. Pieces come newest first (updatedAt),
 * runs newest first (startedAt), then by id. Clean twice gives the same result as clean once.
 * @returns {PracticeState}
 */
export function cleanPractice(raw) {
  if (!isObj(raw)) return emptyPractice();
  if (typeof raw.v === 'number' && raw.v > PRACTICE_VERSION) return Object.assign({}, raw, { readOnly: true });
  const pieces = unique((Array.isArray(raw.pieces) ? raw.pieces : []).map(cleanPiece).filter(Boolean)).sort(byNewest('updatedAt')).slice(0, MAX_PIECES);
  const byId = new Map(pieces.map((p) => [p.id, p]));
  const runs = unique((Array.isArray(raw.runs) ? raw.runs : []).map((r) => cleanRun(r, byId)).filter(Boolean)).sort(byNewest('startedAt'));
  const saved = raw.fileSavedAt;
  return {
    v: PRACTICE_VERSION, pieces, runs,
    fileSavedAt: typeof saved === 'number' && Number.isFinite(saved) && saved >= 0 ? saved : null,
    sharedDevice: typeof raw.sharedDevice === 'boolean' ? raw.sharedDevice : null,
  };
}

/**
 * A new piece with its first version, which is the current one. input: { label, event, partnerCode?, versionLabel }.
 * Returns null when the label or the version label is empty, or the partner code is not a code.
 * @returns {Piece|null}
 */
export function newPiece(input, now, makeId) {
  const o = isObj(input) ? input : {};
  const label = line(o.label, LABEL_MAX);
  const versionLabel = line(o.versionLabel, LABEL_MAX);
  if (!label || !versionLabel || partnerCodeError(o.partnerCode)) return null;
  const at = time(now);
  const version = { id: idFrom(makeId, 'pv'), label: versionLabel, note: '', createdAt: at, final: false };
  return cleanPiece({ id: idFrom(makeId, 'pp'), label, event: o.event, partnerCode: o.partnerCode, currentVersionId: version.id, versions: [version], createdAt: at, updatedAt: at });
}

/**
 * A new run from the timer. input: { event, pieceId?, versionId?, startedAt, endedAt, durationMs, prepMs?, firstLabel?,
 * marks: [{ atMs, label }], note?, customLimit? }. The id is made here and selfFilmed is false. The piece and version
 * are checked by the store, which knows the pieces; here they are kept as given.
 * @returns {Run}
 */
export function newRun(input, now, makeId) {
  const o = isObj(input) ? input : {};
  const at = time(now);
  const startedAt = typeof o.startedAt === 'number' ? o.startedAt : at;
  const run = cleanRun(Object.assign({}, o, { id: idFrom(makeId, 'pr'), startedAt, endedAt: typeof o.endedAt === 'number' ? o.endedAt : at }), new Map());
  run.pieceId = idOf(o.pieceId) || null;
  run.versionId = run.pieceId ? idOf(o.versionId) || null : null;
  return run;
}

/** The sections of a run: N marks make N + 1 sections, [{ fromMs, toMs, label }]. */
export function sectionsOf(run) {
  const r = isObj(run) ? run : {};
  const end = span(r.durationMs, DAY_MS) || 0;
  const marks = cleanMarks(r.marks, end);
  const starts = [{ atMs: 0, label: line(r.firstLabel, MARK_LABEL_MAX) }, ...marks];
  return starts.map((m, i) => ({ fromMs: m.atMs, toMs: i + 1 < starts.length ? starts[i + 1].atMs : end, label: m.label }));
}

/** The time limit of a run in seconds: its custom limit, else the event's (the rule of limitOf in events/js/timer.js). */
export function runLimit(run, event) {
  const own = run && run.customLimit;
  if (Number.isInteger(own) && own >= 1 && own <= LIMIT_MAX) return own;
  return Number(event && event.timing && event.timing.limit) || 0;
}

/** The piece's current version, or null. */
export const currentVersion = (piece) => (piece && Array.isArray(piece.versions) && piece.versions.find((x) => x.id === piece.currentVersionId)) || null;
/** The piece's final version, or null. */
export const finalVersion = (piece) => (piece && Array.isArray(piece.versions) && piece.versions.find((x) => x.final === true)) || null;
