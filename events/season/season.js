// My season (#/season): the rules. Pure: no DOM, no storage, no clock. season-screen.js draws the page and saves the
// file. The file's shape and its reader live in core/season-file.js, shared with Tabula Debate.
//
// The page shows this device's Speech Events rounds plus any season files the judge opens (one saved from Tabula
// Debate, say), merged by date. Opened files stay in memory only: nothing here writes to storage.
import { historyRows } from '../js/history.js';
import { ballotComment } from '../js/comments.js';
import { migrateRoom } from '../js/migrate.js';
import { appLabel } from '../../core/season-file.js';

export const APP = 'events';

// This device's rounds in the season file's round shape, newest first. Codes only, unless includeComments: then each
// round also carries the names and the ballot comments. A Congress session is not a round here (it has no ranks for
// one room), the same as on History.
export function speechSeasonRounds(rooms, events, opts) {
  const withComments = Boolean(opts && opts.includeComments);
  const byId = new Map((rooms || []).filter((r) => r && r.id).map((r) => [r.id, migrateRoom(r)]));
  return historyRows(rooms, events).map((row) => {
    const room = byId.get(row.id) || {};
    const list = Array.isArray(room.entries) ? room.entries : [];
    const ranked = list.filter((e) => e && Number.isFinite(e.rank) && e.code).sort((a, b) => a.rank - b.rank);
    const out = { app: APP, date: row.date, tournament: row.tournament, event: row.event, round: row.round, flight: row.flight, level: row.level, competitors: row.entries, state: row.state };
    if (ranked.length) out.myRanks = ranked.map((e) => String(e.code));
    if (withComments) out.comments = list.filter((e) => e && e.code).map((e) => ({ code: String(e.code), name: String(e.name || ''), text: ballotComment(e) }));
    return out;
  });
}

// Counts for the top of the page: { rounds, byEvent: [{ label, n }], byTournament: [{ label, n }], apps: [{ label, n }] },
// each list biggest first, then by name. A round with no tournament counts under "No tournament".
export const NO_TOURNAMENT = 'No tournament';
// Names that differ only in letter case count as one, shown as first seen (the same rule as core mergeRounds).
const tally = (rounds, labelOf) => {
  const m = new Map();
  for (const r of rounds) { const label = labelOf(r); const k = label.toLowerCase(); const had = m.get(k); m.set(k, { label: had ? had.label : label, n: (had ? had.n : 0) + 1 }); }
  return [...m.values()].sort((a, b) => b.n - a.n || a.label.localeCompare(b.label));
};
export function seasonCounts(rounds) {
  const list = Array.isArray(rounds) ? rounds : [];
  return {
    rounds: list.length,
    byEvent: tally(list, (r) => r.event),
    byTournament: tally(list, (r) => r.tournament || NO_TOURNAMENT),
    apps: tally(list, (r) => appLabel(r.app)),
  };
}

// The rounds folded by tournament: [{ tournament, first, last, rounds }], the newest tournament first. first and last
// are the earliest and latest dates (YYYY-MM-DD). rounds: newest first. Rounds with no tournament fold together.
export function groupByTournament(rounds) {
  // The key is the name in lower case ('' for none), so "Lakeside" and "lakeside" fold together and a tournament
  // really named "No tournament" stays apart from the rounds with none.
  const groups = new Map();
  for (const r of Array.isArray(rounds) ? rounds : []) {
    const key = (r.tournament || '').toLowerCase();
    if (!groups.has(key)) groups.set(key, { tournament: r.tournament || NO_TOURNAMENT, list: [] });
    groups.get(key).list.push(r);
  }
  return [...groups.values()].map(({ tournament, list }) => {
    const sorted = list.slice().sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    return { tournament, first: sorted[sorted.length - 1].date, last: sorted[0].date, rounds: sorted };
  }).sort((a, b) => (a.last < b.last ? 1 : a.last > b.last ? -1 : a.tournament.localeCompare(b.tournament)));
}
