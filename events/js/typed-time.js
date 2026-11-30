// Recorded and online rounds: the judge types each speaker's time. Pure: no DOM, no storage, no clock (the caller
// passes `now`).
//
// Some rounds are a recorded video, or online with lag. The judge cannot run a live timer there, so the round's
// delivery is 'recorded' and each speaker gets a "Type the time" field in place of Start and Stop.
//   round.delivery  'live' | 'recorded'. A round with no delivery (every round saved before this file) reads as live:
//                   deliveryOf fills nothing in, so the read-time migration (migrate.js) and old backups stay as they are.
// A typed time is written to the same fields a stopped timer writes (entry.timing.usedMs and the over-limit and
// over-grace flags, timer.js), so the roster's time track, the rank rules, Review and the print sheet read it exactly
// as they read a timed run. A typed time never has a running clock (timing.run stays null), so the timer cues
// (timer-cue.js: the buzz and the spoken signal) never fire for it.
// Two runs (F4, PCC, runs.js): one field per run; the clock's time is their sum and entry.runs keeps the split.
// Prep events (F3, prep.js): the field is the speech time only. Prep is not tracked in a recorded round.
import { clockText, maxUsed, flagsFor } from './timer.js';
import { runsAt, eventRuns } from './runs.js';

export const DELIVERIES = Object.freeze(['live', 'recorded']);
export const DELIVERY_DEFAULT = 'live';

// The round's delivery: 'recorded' only when the round says so; anything else (missing, damaged) is live.
export const deliveryOf = (room) => (room && room.delivery === 'recorded' ? 'recorded' : DELIVERY_DEFAULT);
export const isRecorded = (room) => deliveryOf(room) === 'recorded';

// The delivery in words, for the fold's closed row.
export const deliveryLabel = (d) => (d === 'recorded' ? 'Type the time' : 'Live timer');

// The example the messages use.
const EXAMPLE = 'for example 5:40';

// A time the judge types. The shapes it accepts, each read as minutes and seconds:
//   "5:40"   "05:40"   ":40"      a colon (the usual way)
//   "5.40"   "5,40"               a dot or a comma: a phone's number pad has no colon
//   "5 40"                         a space
//   "540"    "1030"               3 or 4 digits with no mark: the last two are the seconds
//   "5"      "12"                 1 or 2 digits: whole minutes
//   "5m40s"  "5m"  "40s"  "40 sec"  minutes and seconds in words
//   "5:40.3"                      tenths from a video player are dropped (the timer also rounds down)
// The seconds after a mark are always two digits ("5:4" is refused, so it is never read as 5:04 or 5:40 by mistake).
// opts.max: the most seconds it may be (the limit plus 9:59, timer.js maxUsed). opts.limit: the limit, for the words.
// Returns { ok: true, sec } (sec null when the text is empty: no time) or { ok: false, error } with a plain sentence.
export function parseTypedTime(text, opts) {
  const o = opts || {};
  const s = String(text == null ? '' : text).trim().toLowerCase();
  if (!s) return { ok: true, sec: null };
  if (/^[-−–]/.test(s)) return { ok: false, error: 'A time cannot be below 0:00. Type the time used, ' + EXAMPLE + '.' };
  let min = null;
  let sec = null;
  let m;
  if ((m = /^(\d{0,3})\s*[:.,\s]\s*(\d+)(?:[.,]\d+)?$/.exec(s))) {
    if (m[2].length !== 2) return { ok: false, error: 'Type two digits for the seconds, ' + EXAMPLE + ' or 5:04.' };
    min = m[1] === '' ? 0 : Number(m[1]); sec = Number(m[2]);
  } else if ((m = /^(\d{1,2})$/.exec(s))) {
    min = Number(m[1]); sec = 0;
  } else if ((m = /^(\d{1,2})(\d{2})$/.exec(s))) {
    min = Number(m[1]); sec = Number(m[2]);
  } else if ((m = /^(?:(\d{1,3})\s*m(?:in(?:utes?)?)?)?\s*(?:(\d{1,3})\s*s(?:ec(?:onds?)?)?)?$/.exec(s)) && (m[1] || m[2])) {
    min = m[1] ? Number(m[1]) : 0; sec = m[2] ? Number(m[2]) : 0;
    if (m[1] && sec > 59) return { ok: false, error: 'Seconds go up to 59. Type the time as minutes and seconds, ' + EXAMPLE + '.' };
  } else if (/\d:\d{1,2}:\d/.test(s)) {
    return { ok: false, error: 'Type minutes and seconds only, ' + EXAMPLE + '. A speech is not hours long.' };
  } else {
    return { ok: false, error: 'Type the time as minutes and seconds, ' + EXAMPLE + '.' };
  }
  if (sec > 59 && !/s/.test(s)) return { ok: false, error: 'Seconds go up to 59. Type ' + clockText(min * 60 + sec) + ' for that time.' };
  const total = min * 60 + sec;
  if (total === 0) return { ok: false, error: 'Type a time above 0:00, or leave the field empty for no time.' };
  if (Number.isFinite(o.max) && total > o.max) {
    const lim = Number.isFinite(o.limit) ? ' the ' + clockText(o.limit) + ' limit' : ' the limit';
    return { ok: false, error: clockText(total) + ' is more than 9:59 over' + lim + '. Check the time.' };
  }
  return { ok: true, sec: total };
}

// The timing for a typed time of `sec` seconds (null or 0: no time). The typed time is the whole speech, so it
// replaces the time and the flags (a retyped, shorter time takes a wrong flag away); the flags are worked out as a
// stopped timer works them out (timer.js flagsFor). No clock runs. Each typed time is one finished speech record, so
// the timing keeps the same shape a stopped clock leaves. Prep is not tracked in a recorded round: prep time left from
// a live part goes, so the speech is judged against the whole limit (the caller saves only a changed time, with Undo).
// limit: the event's limit. Returns a new timing; the one given is not changed.
export function typedTiming(timing, sec, limit, grace, now) {
  const t = timing || {};
  const used = Math.min(maxUsed(limit), Math.max(0, Math.round(Number(sec) || 0)));
  const flags = flagsFor({}, used, limit, grace);
  // The stop time is stamped only when the speaker's time is first set: a later correction keeps it, so the ranks-due
  // time (cards.js) and the draw-gap line (draw-gap.js), which read the last stop, do not move when the judge fixes a
  // typo. Prep records stay as they were, for the same reason.
  const all = Array.isArray(t.runs) ? t.runs.filter((r) => r && typeof r === 'object') : [];
  const prior = all.filter((r) => r.kind === 'speech' && Number.isFinite(r.stoppedAt));
  const stoppedAt = prior.length ? Math.max(...prior.map((r) => r.stoppedAt)) : now;
  const startedAt = prior.length && Number.isFinite(prior[0].startedAt) ? prior[0].startedAt : stoppedAt;
  const speech = used > 0 ? [{ kind: 'speech', startedAt, stoppedAt, typed: true }] : [];
  const out = Object.assign({}, t, { run: null, usedMs: used * 1000, runs: all.filter((r) => r.kind === 'prep').concat(speech) }, flags);
  if ('prepRun' in t || 'prepMs' in t) Object.assign(out, { prepRun: null, prepMs: 0 });
  return out;
}

// The status that goes with a typed time: done once it has time, else waiting. A no show or a cross-entered entry
// keeps its status until it has time.
export function typedStatus(entry, used) {
  if (used > 0) return 'done';
  return entry && (entry.status === 'noShow' || entry.status === 'crossEntered') ? entry.status : 'waiting';
}

// One entry with a typed time. Returns a new entry.
export function withTypedTime(entry, sec, limit, grace, now) {
  const timing = typedTiming(entry.timing, sec, limit, grace, now);
  return Object.assign({}, entry, { timing, status: typedStatus(entry, timing.usedMs / 1000) });
}

// Two runs (PCC): one typed time per run. sides: the event's runs [{ side, label }] in order. secs: { side: seconds
// or null }. The clock's time is the sum, against the one limit (runs.js); entry.runs keeps each run's own time, in
// the event's order, up to the last run that has a time (an earlier run with no time is 0:00, so the split stays in
// order). Returns { entry, error }: error is '' or a plain sentence (the entry is then unchanged).
export function withTypedRuns(entry, sides, secs, limit, grace, now) {
  const list = Array.isArray(sides) ? sides : [];
  const got = list.map((s) => Math.max(0, Math.round(Number(secs && secs[s.side]) || 0)));
  const total = got.reduce((a, b) => a + b, 0);
  if (total > maxUsed(limit)) return { entry, error: 'The runs add up to ' + clockText(total) + ', more than 9:59 over the ' + clockText(limit) + ' limit. Check the times.' };
  let last = -1;
  got.forEach((v, i) => { if (v > 0) last = i; });
  const runs = list.slice(0, last + 1).map((s, i) => ({ side: s.side, startedAt: null, ms: got[i] * 1000, typed: true }));
  const next = withTypedTime(entry, total, limit, grace, now);
  return { entry: Object.assign(next, { runs }), error: '' };
}

// What a typed save changes on an entry, kept for its Undo: the timing, the status, the runs (PCC) and the cross-ex time. An entry that
// had no runs field gets none back on Undo (restoreTyped removes the one the save added).
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
export const typedBefore = (entry) => ({ timing: entry.timing, status: entry.status, hadRuns: own(entry, 'runs'), runs: entry.runs, hadCx: own(entry, 'cx'), cx: entry.cx });
export function restoreTyped(entry, before) {
  const out = Object.assign({}, entry, { timing: before.timing, status: before.status });
  if (before.hadRuns) out.runs = before.runs; else delete out.runs;
  if (before.hadCx) out.cx = before.cx; else delete out.cx;
  return out;
}

// The time of each run as it stands, for the fields: { side: seconds } (0 when a run has none). It reads runs.js
// runsAt, which caps a run at the clock (after a −10 s under a live split), so the fields always add up to the clock.
export function typedRunSecs(entry, event, now, limit) {
  const runs = runsAt(entry, event, now, limit);
  const out = {};
  for (const s of eventRuns(event)) {
    const r = runs.find((x) => x && x.side === s.side);
    out[s.side] = r ? Math.floor(Math.max(0, Number(r.ms) || 0) / 1000) : 0;
  }
  return out;
}

// The text a field starts with: the time it holds ("5:40"), or '' for none.
export const fieldText = (sec) => (sec > 0 ? clockText(sec) : '');

// Is a clock running anywhere in the room (a speech or a prep run)?
// The cross-ex clock of an extemp elim (cross-ex.js, entry.cx.run) counts too: no live clock runs in a recorded round.
export const clockRunning = (room) => ((room && room.entries) || []).some((e) => e && ((e.timing && (e.timing.run || e.timing.prepRun)) || (e.cx && e.cx.run)));

// The typed cross-ex time (seconds; 0 or null: none) on an entry. The asker stays; no clock runs. Returns a new entry.
export function withTypedCx(entry, sec) {
  const c = entry && entry.cx && typeof entry.cx === 'object' ? entry.cx : { by: null, ms: 0, run: null };
  return Object.assign({}, entry, { cx: Object.assign({}, c, { ms: Math.max(0, Math.round(Number(sec) || 0)) * 1000, run: null }) });
}
// The most a typed cross-ex time may be: its limit plus 9:59, or 30:00 when the profile sets no length.
export const cxMax = (limitSec) => (Number.isInteger(limitSec) && limitSec > 0 ? limitSec + 599 : 1800);

// Change the round's delivery. Refused while a clock runs: the judge stops it first, so no running time is lost.
// The typed or timed times stay as they are either way (both live in the same fields). Returns { room, refused }.
export function setDelivery(room, delivery, now) {
  if (!DELIVERIES.includes(delivery)) return { room, refused: 'Pick live timer or type the time.' };
  if (deliveryOf(room) === delivery) return { room, refused: '' };
  if (delivery === 'recorded' && clockRunning(room)) return { room, refused: 'Stop the clock first, then switch to typed times.' };
  return { room: Object.assign({}, room, { delivery, updatedAt: now }), refused: '' };
}

(globalThis.TabulaEvents = globalThis.TabulaEvents || {}).typedTime = Object.freeze({
  DELIVERIES, DELIVERY_DEFAULT, deliveryOf, isRecorded, deliveryLabel, parseTypedTime, typedTiming, typedStatus, withTypedTime,
  withTypedRuns, typedBefore, restoreTyped, typedRunSecs, fieldText, clockRunning, withTypedCx, cxMax, setDelivery,
});
