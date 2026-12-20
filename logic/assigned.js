// Assigned rounds (core/assigned.js has the shared rules): the Debate side. For a round assigned to this judge,
// opening it fills the round from the server's answer, and Submit sends the ballot fields below, and nothing else.
// The switch is logic/flags.js assignedRounds (off by default). The page part is js/assigned.js.
// One part of logic.js (pure logic, no DOM). logic.js joins the parts into one API; index.html loads the parts first.
(function (root) {
  'use strict';

  const part = (name) => (typeof module !== 'undefined' && module.exports ? require('./' + name + '.js') : root.PolicyLogicParts[name]);
  const F = part('format');
  const str = (v, max = 120) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const num = (v) => (v === '' || v == null ? NaN : Number(v));

  // The format of an assigned round: the event id is a format id (policy-hs, ld, pf). null for a format this copy lacks.
  function assignedFormat(round) {
    const id = round && round.event && round.event.id;
    return id && F.FORMAT_IDS.includes(id) ? F.getFormat(id) : null;
  }

  // The fields of a new round (js/core.js freshRound) that come from the assigned round. round: a round from
  // core/assigned.js parseRounds; its source holds sides { aff: { code, speakers: [names] }, neg: {...} } and room.
  // owner: the session mark the round is opened under (core/assigned-client.js owner): another account never sees it.
  function assignedRoundFields(round, meetId, owner) {
    const src = round.source || {};
    const sides = src.sides && typeof src.sides === 'object' ? src.sides : {};
    const side = (s) => {
      const x = sides[s] && typeof sides[s] === 'object' ? sides[s] : {};
      const names = Array.isArray(x.speakers) ? x.speakers : [];
      return { team: str(x.code, 40), d1: str(names[0], 80), d2: str(names[1], 80) };
    };
    const p = round.rules.points;
    const raw = round.rules.source || {}; // the Debate rules: off unless the server says true
    return {
      roundName: str(round.label, 80), room: str(src.room, 40), start: '', flight: '',
      meet_id: meetId, panel_id: round.panelId, // the wire names: js/judging.js slotShown checks them
      aff: side('aff'), neg: side('neg'),
      ptsRange: { min: Math.floor(p.min), max: Math.ceil(p.max) },
      assigned: {
        meetId, panelId: round.panelId, panelVersion: round.panelVersion, schemaVersion: round.schemaVersion, owner, kind: round.kind || 'debate',
        label: str(round.label, 80), event: str(round.event && round.event.name, 80),
        rules: { points: { ...p }, lowPointWin: raw.low_point_win === true, ties: raw.ties === true }, recordingAllowed: round.recordingAllowed === true,
      },
    };
  }

  // The round as core/assigned.js outbox wants it.
  const assignedOutboxRound = (a) => ({ panelId: a.panelId, panelVersion: a.panelVersion, schemaVersion: a.schemaVersion, kind: a.kind || 'debate' });

  // The ballot that leaves the device for an assigned round -> { payload } or { err }. Checks the round's own rules:
  // the points range and step, the low-point win (refused unless the round allows it), and ties in the ranks (refused
  // unless the round allows them).
  function assignedPayload(round, fmt) {
    const a = round && round.assigned;
    if (!a) return { err: 'This is not an assigned round.' };
    const b = round.ballot || {}, pts = b.pts || {}, ranks = b.ranks || {};
    const { min, max, step } = a.rules.points;
    if (b.winner !== 'aff' && b.winner !== 'neg') return { err: 'Pick the winner first.' };
    const points = {};
    for (const sp of fmt.speakers) {
      const p = num(pts[sp.id]);
      if (Number.isNaN(p)) return { err: 'Give ' + sp.label + ' speaker points.' };
      if (p < min || p > max) return { err: sp.label + ' has ' + p + ' points. Use ' + min + ' to ' + max + '.' };
      const k = (p - min) / step;
      if (Math.abs(k - Math.round(k)) > 1e-6) return { err: sp.label + ' has ' + p + ' points. Use steps of ' + step + '.' };
      points[sp.id] = p;
    }
    const sum = (side) => F.speakersOn(fmt, side).reduce((t, sp) => t + points[sp.id], 0);
    const lowPointWin = (b.winner === 'aff' && sum('aff') < sum('neg')) || (b.winner === 'neg' && sum('neg') < sum('aff'));
    if (lowPointWin && !a.rules.lowPointWin) return { err: 'This event does not allow a low-point win. Check the points or the winner.' };
    const out = {};
    if (fmt.ballot.speakerRanks) {
      const n = fmt.speakers.length;
      for (const sp of fmt.speakers) {
        const r = num(ranks[sp.id]);
        if (!Number.isInteger(r) || r < 1 || r > n) return { err: 'Give ' + sp.label + ' a rank from 1 to ' + n + '.' };
        out[sp.id] = r;
      }
      if (!a.rules.ties && new Set(Object.values(out)).size !== n) return { err: 'Each speaker needs a different rank. This event does not allow ties.' };
    }
    const rfd = String(b.rfd || '').trim();
    if (!rfd) return { err: 'Write a reason for decision first.' };
    return { payload: { winner: b.winner, low_point_win: lowPointWin, points, ranks: out, rfd, comments: { aff: String(b.affFb || ''), neg: String(b.negFb || '') } } };
  }

  const api = { assignedFormat, assignedRoundFields, assignedOutboxRound, assignedPayload };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else (root.PolicyLogicParts = root.PolicyLogicParts || {}).assigned = api;
})(typeof window !== 'undefined' ? window : globalThis);
