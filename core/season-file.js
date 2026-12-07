// The season file: one plain JSON shape for "my rounds this season", shared by Tabula Debate and Speech Events.
// The two apps run at different web addresses, so the browser keeps their saved data apart. A judge who judges both
// can bring one year of their own judging together only through a file they save and open themselves. Nothing here
// touches the DOM, the network or storage: build() makes the object (the app saves it with its download helper) and
// parse() reads the text of a file the judge opened.
//
// The file holds codes only by default. Student names and comments go in only when the judge sets includeComments.
//
//   { kind: 'tabula-season', version: 1, app, savedAt, includesComments,
//     rounds: [{ app, date, tournament?, event, round, flight?, level?, competitors, myRanks?, state, comments? }] }
//
// app: 'events' or 'debate' (another short id is kept as it is). date: YYYY-MM-DD. competitors: how many
// competitors the round had. myRanks: the judge's ranks, competitor codes from first to last. comments (only with includesComments):
// [{ code, name?, text }].
//
// A file can also hold solo practice from Speech Events: two more keys, present only when there is a piece or a run.
//   includesNotes, practice: { pieces: [{ id, event, label?, partnerCode?, current?, versions: [{ id, date, label?, note?, final? }] }],
//     runs: [{ id, date, event, piece?, version?, lengthSec, prepSec?, marksSec, limitSec?, note? }] }
// label, note and partnerCode are in the file only with includesNotes. The file holds no mark labels and no names.
// A file with no practice is the same, byte for byte, as before, and an older reader skips the key.

export const SEASON_KIND = 'tabula-season';
export const SEASON_VERSION = 1;
// The longest file parse() reads, and the most rounds one file may hold. A season is a few hundred rounds at most.
export const MAX_FILE_CHARS = 5 * 1024 * 1024;
export const MAX_ROUNDS = 5000;
// The most practice runs one file may hold. Pieces and versions keep the device's own caps (500 and 50 each).
export const MAX_PRACTICE_RUNS = 5000;
const MAX_PIECES = 500;
const MAX_VERSIONS = 50;
const MAX_MARKS = 50;

const APP_ID = /^[a-z][a-z0-9-]{0,19}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const appId = (v) => typeof v === 'string' && APP_ID.test(v);
const APP_LABEL = Object.freeze({ events: 'Speech Events', debate: 'Tabula Debate' });

/** The name an app id shows as: "Speech Events", "Tabula Debate", or the id itself. */
export const appLabel = (app) => APP_LABEL[app] || String(app || '');

/** A season file that cannot be read. message is a plain sentence for the judge. */
export class SeasonFileError extends Error {
  constructor(message) { super(message); this.name = 'SeasonFileError'; }
}

// One short line of text: a string or a number, trimmed, with line breaks and tabs made spaces, at most max chars.
const line = (v, max = 120) => (typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v)) ? String(v).replace(/[\r\n\t]+/g, ' ').trim().slice(0, max) : '');
const text = (v, max = 20000) => (typeof v === 'string' ? v.replace(/\r\n?/g, '\n').trim().slice(0, max) : '');
const realDay = (d) => { if (!DAY.test(d)) return false; const t = new Date(d + 'T00:00:00Z'); return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d; };

// One round in the file's shape, or null when it has no real date or no event. withComments keeps names and comments.
function cleanRound(r, fallbackApp, withComments) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return null;
  const date = line(r.date, 20);
  const event = line(r.event, 80);
  if (!realDay(date) || !event) return null;
  const app = appId(r.app) ? r.app : fallbackApp;
  const out = { app, date };
  const tournament = line(r.tournament);
  if (tournament) out.tournament = tournament;
  out.event = event;
  out.round = line(r.round, 80);
  const flight = line(r.flight, 20);
  if (flight) out.flight = flight;
  const level = line(r.level, 20);
  if (level) out.level = level;
  const n = Number(r.competitors);
  out.competitors = Number.isInteger(n) && n >= 0 && n <= 999 ? n : 0;
  if (Array.isArray(r.myRanks)) {
    const ranks = r.myRanks.map((c) => line(c, 40)).filter(Boolean).slice(0, 999);
    if (ranks.length) out.myRanks = ranks;
  }
  out.state = line(r.state, 40);
  if (withComments && Array.isArray(r.comments)) {
    const comments = r.comments.filter((c) => c && typeof c === 'object').map((c) => {
      const one = { code: line(c.code, 40) };
      const name = line(c.name);
      if (name) one.name = name;
      one.text = text(c.text);
      return one;
    }).filter((c) => c.code && (c.text || c.name)).slice(0, 999);
    if (comments.length) out.comments = comments;
  }
  return out;
}

// ---------- the practice part ----------
const PRACTICE_ID = /^[A-Za-z0-9_-]{1,40}$/;
const PARTNER_CODE = /^[A-Za-z0-9][A-Za-z0-9-]{0,11}$/;
const EVENT_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const eventId = (v) => { const e = line(v, 40).toLowerCase(); return EVENT_ID.test(e) ? e : ''; };
const pid = (v) => (typeof v === 'string' && PRACTICE_ID.test(v) ? v : '');
const isObj = (x) => Boolean(x) && typeof x === 'object' && !Array.isArray(x);
// Seconds: a number from 0 to one day, to one tenth of a second.
const secs = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 86400 ? Math.round(v * 10) / 10 : null);

function cleanVersion(v, withNotes) {
  if (!isObj(v)) return null;
  const id = pid(v.id);
  const date = line(v.date, 20);
  if (!id || !realDay(date)) return null;
  const out = { id, date };
  const label = withNotes ? line(v.label, 60) : '';
  if (label) out.label = label;
  const note = withNotes ? line(v.note, 140) : '';
  if (note) out.note = note;
  if (v.final === true) out.final = true;
  return out;
}

function cleanPiece(p, withNotes) {
  if (!isObj(p)) return null;
  const id = pid(p.id);
  const event = eventId(p.event);
  if (!id || !event) return null;
  const seen = new Set();
  const versions = (Array.isArray(p.versions) ? p.versions : []).map((v) => cleanVersion(v, withNotes))
    .filter((v) => v && !seen.has(v.id) && seen.add(v.id)).slice(-MAX_VERSIONS);
  // At most one final version: the last one marked final keeps it (the same rule as the device).
  const finals = versions.filter((v) => v.final);
  for (const v of finals.slice(0, -1)) delete v.final;
  const out = { id, event };
  const label = withNotes ? line(p.label, 60) : '';
  if (label) out.label = label;
  const code = withNotes && typeof p.partnerCode === 'string' ? p.partnerCode.trim().toUpperCase() : '';
  if (code && PARTNER_CODE.test(code)) out.partnerCode = code;
  if (versions.some((v) => v.id === p.current)) out.current = p.current;
  out.versions = versions;
  return out;
}

function cleanRun(r, withNotes) {
  if (!isObj(r)) return null;
  const id = pid(r.id);
  const date = line(r.date, 20);
  const event = eventId(r.event);
  const lengthSec = secs(r.lengthSec);
  if (!id || !realDay(date) || !event || lengthSec == null) return null;
  const out = { id, date, event };
  const piece = pid(r.piece);
  if (piece) out.piece = piece;
  const version = piece ? pid(r.version) : '';
  if (version) out.version = version;
  out.lengthSec = lengthSec;
  const prep = secs(r.prepSec);
  if (prep != null) out.prepSec = prep;
  const marks = [...new Set((Array.isArray(r.marksSec) ? r.marksSec : []).map(secs).filter((m) => m != null && m > 0 && m < lengthSec))];
  out.marksSec = marks.sort((a, b) => a - b).slice(0, MAX_MARKS);
  if (Number.isInteger(r.limitSec) && r.limitSec >= 1 && r.limitSec <= 3600) out.limitSec = r.limitSec;
  const note = withNotes ? line(r.note, 140) : '';
  if (note) out.note = note;
  return out;
}

// The practice part with known fields only, or null when it has no piece and no run. A damaged piece or run is left
// out and the rest stay. Runs come newest first, at most MAX_PRACTICE_RUNS.
function cleanPractice(p, withNotes) {
  if (!isObj(p)) return null;
  const once = (list) => { const seen = new Set(); return list.filter((x) => x && !seen.has(x.id) && seen.add(x.id)); };
  const pieces = once((Array.isArray(p.pieces) ? p.pieces : []).map((x) => cleanPiece(x, withNotes))).slice(0, MAX_PIECES);
  // A run keeps its piece only when the piece is in the file, and its version only when it is that piece's.
  const byId = new Map(pieces.map((x) => [x.id, x]));
  const runs = once((Array.isArray(p.runs) ? p.runs : []).map((x) => cleanRun(x, withNotes))).map((r) => {
    const piece = byId.get(r.piece);
    if (!piece) { delete r.piece; delete r.version; } else if (r.version && !piece.versions.some((v) => v.id === r.version)) delete r.version;
    return r;
  }).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).slice(0, MAX_PRACTICE_RUNS);
  return pieces.length || runs.length ? { pieces, runs } : null;
}

// Newest first; on one day, by tournament, then event, then round, so the order never depends on where a round came from.
const order = (a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)
  || (a.tournament || '').localeCompare(b.tournament || '') || a.event.localeCompare(b.event) || a.round.localeCompare(b.round, undefined, { numeric: true })
  || a.app.localeCompare(b.app);

/**
 * Make a season file object. rounds: the app's rounds, already in the round shape above (a round with no real date
 * or no event is left out). opts: { app (required: who saves it), now (ms or ISO text; the clock when left out),
 * includeComments (false by default: codes only), practice ({ pieces, runs } in the practice shape above; left out
 * when it has neither), includeNotes (false by default: practice labels, notes and partner codes stay out) }.
 */
export function build(rounds, opts) {
  const o = opts || {};
  if (!appId(o.app)) throw new TypeError('season-file build: opts.app must be a short app id such as "events".');
  const withComments = o.includeComments === true;
  const at = o.now == null ? new Date() : new Date(o.now);
  const list = (Array.isArray(rounds) ? rounds : []).map((r) => cleanRound(r, o.app, withComments)).filter(Boolean).sort(order).slice(0, MAX_ROUNDS);
  const head = { kind: SEASON_KIND, version: SEASON_VERSION, app: o.app, savedAt: Number.isNaN(at.getTime()) ? '' : at.toISOString(), includesComments: withComments };
  const withNotes = o.includeNotes === true;
  const practice = cleanPractice(o.practice, withNotes);
  if (!practice) return Object.assign(head, { rounds: list });
  return Object.assign(head, { includesNotes: withNotes, rounds: list, practice });
}

/** The file name for a season file saved by app on a day (YYYY-MM-DD). */
export const fileName = (app, day) => 'tabula-' + (appId(app) ? app : 'app') + '-season-' + String(day || '').slice(0, 10) + '.json';

/**
 * Read the text of a season file. Returns { app, savedAt, includesComments, rounds, includesNotes, practice } in the
 * same shape build() makes; practice is null when the file has none.
 * Throws a SeasonFileError with a plain sentence when the file is not a season file, is damaged, or is newer than
 * this copy of the app can read. A round that is damaged is left out, and the rest still open.
 */
export function parse(input) {
  if (typeof input === 'string' && input.length > MAX_FILE_CHARS) throw new SeasonFileError('This file is too big to be a season file.');
  if (typeof input !== 'string' || !input.trim()) throw new SeasonFileError('This file is empty.');
  let j;
  try { j = JSON.parse(input); } catch { throw new SeasonFileError('This is not a season file. It could not be read.'); }
  if (!j || typeof j !== 'object' || Array.isArray(j)) throw new SeasonFileError('This is not a season file.');
  if (j.kind === 'backup') throw new SeasonFileError('This is a backup file, not a season file.');
  if (j.kind !== SEASON_KIND) throw new SeasonFileError('This is not a season file.');
  if (!Number.isInteger(j.version) || j.version < 1) throw new SeasonFileError('This season file is damaged: it has no version.');
  if (j.version > SEASON_VERSION) throw new SeasonFileError('This season file is from a newer version of Tabula. Update the app, then open it again.');
  if (!appId(j.app)) throw new SeasonFileError('This season file is damaged: it does not say which app saved it.');
  if (!Array.isArray(j.rounds)) throw new SeasonFileError('This season file is damaged: it has no list of rounds.');
  if (j.rounds.length > MAX_ROUNDS) throw new SeasonFileError('This season file has more rounds than Tabula can open.');
  const withComments = j.includesComments === true;
  const rounds = j.rounds.map((r) => cleanRound(r, j.app, withComments)).filter(Boolean).sort(order);
  const withNotes = j.includesNotes === true;
  const practice = cleanPractice(j.practice, withNotes);
  return { app: j.app, savedAt: typeof j.savedAt === 'string' ? j.savedAt.slice(0, 40) : '', includesComments: withComments, rounds, includesNotes: withNotes, practice };
}

// What makes two rounds the same round: one app, one day, one tournament, one event, one round and flight, and the
// same codes. The same round saved in two files shows once.
const roundKey = (r) => JSON.stringify([r.app, r.date, (r.tournament || '').toLowerCase(), r.event.toLowerCase(), r.round.toLowerCase(), (r.flight || '').toLowerCase(), r.competitors, r.myRanks || []]);

/**
 * Merge lists of rounds (each in the file's round shape) into one list, newest first, with each round once.
 * When the same round is in two lists, the first copy wins, so pass this device's rounds first.
 */
export function mergeRounds(...lists) {
  const seen = new Set();
  const out = [];
  for (const list of lists) for (const r of Array.isArray(list) ? list : []) {
    if (!r || !r.date || !r.event) continue;
    const k = roundKey(r);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(r);
  }
  return out.sort(order);
}

(globalThis.TabulaCore = globalThis.TabulaCore || {})['season-file'] = Object.freeze({ SEASON_KIND, SEASON_VERSION, MAX_FILE_CHARS, MAX_ROUNDS, MAX_PRACTICE_RUNS, appLabel, SeasonFileError, build, fileName, parse, mergeRounds });
