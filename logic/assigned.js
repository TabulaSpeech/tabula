// Assigned rounds (core/assigned.js has the shared rules): the Debate side. For a round assigned to this judge,
// opening it fills the round from the server's answer, and Submit sends the ballot fields below, and nothing else.
// The switch is logic/flags.js assignedRounds (off by default). The page part is js/assigned.js.
// One part of logic.js (pure logic, no DOM). logic.js joins the parts into one API; index.html loads the parts first.
(function (root) {
  'use strict';

  const part = (name) => (typeof module !== 'undefined' && module.exports ? require('./' + name + '.js') : root.PolicyLogicParts[name]);
  const F = part('format');
  const CORE_POINTS = typeof module !== 'undefined' && module.exports ? require('../core/points.js') : root.TabulaCore.points;
  const str = (v, max = 120) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const num = (v) => (v === '' || v == null ? NaN : Number(v));

  // The format of an assigned round: the event id is a format id (policy-hs, ld, pf). null for a format this copy lacks.
  function assignedFormat(round) {
    const id = round && round.event && round.event.id;
    return id && F.FORMAT_IDS.includes(id) ? F.getFormat(id) : null;
  }

  // The room of a round for the list: 'Room B-114', or the name as it is when it begins with the word itself.
  function assignedRoomLabel(name) {
    const s = str(name, 80);
    return !s || /^room(?![a-z])/i.test(s) ? s : 'Room ' + s;
  }

  // The fields of a new round (js/core.js freshRound) that come from the assigned round. round: a round from
  // core/assigned.js parseRounds; its source holds sides { aff: { code, speakers: [names] }, neg: {...} } and room.
  // owner: the owner the round is opened under (core/assigned-client.js ownerFor: the link's device owner for a meet
  // reached by a link, else the account's session mark): no other owner sees it.
  // No name yet: nothing, "TBA", "Speaker 1", or the code again. (core/assigned.js roundNames has the same rule.)
  const noName = (n, code) => { const v = String(n || '').trim().toLowerCase(); return !v || /^(tba|speaker [12])$/.test(v) || v === String(code || '').trim().toLowerCase(); };
  function assignedRoundFields(round, meetId, owner) {
    const src = round.source || {};
    const sides = src.sides && typeof src.sides === 'object' ? src.sides : {};
    const side = (s) => {
      const x = sides[s] && typeof sides[s] === 'object' ? sides[s] : {};
      const names = (Array.isArray(x.speakers) ? x.speakers : []).slice(0, 2).map((n) => (noName(n, x.code) ? '' : n));
      return { team: str(x.code, 40), d1: str(names[0], 80), d2: str(names[1], 80) };
    };
    const raw = (s) => (sides[s] && typeof sides[s].code === 'string' ? sides[s].code : ''); // the server's code as sent
    const p = round.rules.points;
    const ruleSrc = round.rules.source || {}; // the Debate rules: off unless the server says true
    return {
      roundName: str(round.label, 80), room: str(src.room, 40), start: '', flight: '',
      meet_id: meetId, panel_id: round.panelId, // the wire names: js/judging.js slotShown checks them
      aff: side('aff'), neg: side('neg'),
      ptsRange: { min: Math.floor(p.min), max: Math.ceil(p.max) },
      assigned: {
        meetId, panelId: round.panelId, panelVersion: round.panelVersion, schemaVersion: round.schemaVersion, owner, kind: round.kind,
        label: str(round.label, 80), event: str(round.event && round.event.name, 80),
        rules: { points: { ...p }, lowPointWin: ruleSrc.low_point_win === true, ties: ruleSrc.ties === true }, recordingAllowed: round.recordingAllowed === true,
        names: { aff: [side('aff').d1, side('aff').d2], neg: [side('neg').d1, side('neg').d2] }, // the server's names (the ones on screen may be edited)
        codes: { aff: raw('aff'), neg: raw('neg') }, // what the ballot names (the fields on screen may be edited)
      },
    };
  }

  // Whose numbers are they? The server reads points and ranks by place (the first name is the first speaker), and the page shows
  // the server's names in the server's order. When the organiser changes the names of a two-person side, a number stays with its student.
  const nameKey = (v) => String(v || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(' ');
  // was, now: the two names before and after. -> for each new place, the old place its number comes from, or null: a student
  // the judge has not rated, so the place starts empty.
  function namePlaces(was, now) {
    const a = was.map(nameKey), b = now.map(nameKey);
    // The same student with a name put right: the last word agrees, and each word before it begins like the other's ("Ben Cole", "Benjamin Cole"), or one name holds
    // every word of the other ("Ben J. Cole", "Cole"). Never when it could be the partner as well. One shared word is not enough.
    const same = (x, y) => { const [m, n] = [x, y].map((v) => v.split(' ').filter(Boolean)); return Boolean(m.length && n.length) && ((m.at(-1) === n.at(-1) && m.slice(0, -1).every((w, i) => i >= n.length - 1 || w.startsWith(n[i]) || n[i].startsWith(w))) || m.every((w) => n.includes(w)) || n.every((w) => m.includes(w))); };
    // The partner did not change, or was put right too.
    const near = (j, p = j) => same(a[p], b[j]) && !same(a[1 - p], b[j]) && !same(a[p], b[1 - j]);
    const corrected = (j) => near(j) && (a[1 - j] === b[1 - j] || !a[1 - j] || near(1 - j));
    // Only one name was there, and it is the start of the name that now stands in the other place: its number goes there.
    const one = a.findIndex((n, p) => n && !a[1 - p] && b[0] && b[1] && !near(p) && near(1 - p, p));
    if (one > -1) return one ? [1, null] : [null, 0];
    const from = [0, 1].map((j) => (a[j] === b[j] ? j : b[j] && a[1 - j] === b[j] && b[1 - j] !== b[j] ? 1 - j : !a[j] || !b[j] || corrected(j) ? j : null));
    return from.map((p, j) => (p === j && from[1 - j] === j ? null : p)); // the number went along with its student
  }
  const placeIds = (fmt, side) => { const on = F.speakersOn(fmt, side), ids = ['d1', 'd2'].map((slot) => (on.find((sp) => sp.slot === slot) || {}).id); return on.length === 2 && ids[0] && ids[1] ? ids : null; };
  // The points and ranks of b after the names of the two-person sides changed. was, now: { aff: [d1, d2], neg: [d1, d2] }. -> b itself when nothing moves.
  function carryNumbers(fmt, b, was, now) {
    let next = b;
    for (const side of ['aff', 'neg']) {
      const ids = placeIds(fmt, side); if (!ids || !b) continue;
      const from = namePlaces(was[side], now[side]);
      if (from[0] === 0 && from[1] === 1) continue;
      const put = (o) => { const out = Object.assign({}, o); from.forEach((p, j) => { const v = p === null ? undefined : (o || {})[ids[p]]; if (v === undefined) delete out[ids[j]]; else out[ids[j]] = v; }); return out; };
      next = Object.assign({}, next, { pts: put(next.pts), ranks: put(next.ranks) });
    }
    return next;
  }
  // The new names on the page, and the numbers with them. asked: the judge has to look, because a rated side has other names now.
  // whose: the last names given for each place. When the organiser takes a name away and gives it again, the number still finds its student.
  function withNames(kept, now) {
    const fmt = F.formatOf(kept), b = kept.ballot || {}, shown = shownNames(kept), old = realNames(kept.assigned.whose || {}), whose = {}, was = {}; let asked = false;
    for (const side of ['aff', 'neg']) {
      was[side] = [0, 1].map((i) => shown[side][i] || (old[side] || [])[i] || '');
      const from = namePlaces(was[side], now[side]), ids = placeIds(fmt, side);
      whose[side] = now[side].map((n, j) => n || (from[j] === null ? '' : was[side][from[j]]) || '');
      if (ids && ids.some((id) => [b.pts, b.ranks].some((o) => String((o || {})[id] ?? '') !== '')) && shown[side].some((n, i) => nameKey(n) !== nameKey(now[side][i]))) asked = true;
    }
    return { ballot: carryNumbers(fmt, b, was, now), whose, asked };
  }
  // An older version kept words such as "TBA" as names: they name no student.
  const realNames = (n, codes = {}) => ({ aff: (n.aff || []).map((x) => (noName(x, codes.aff) ? '' : x)), neg: (n.neg || []).map((x) => (noName(x, codes.neg) ? '' : x)) });
  const shownNames = (round) => realNames({ aff: [(round.aff || {}).d1, (round.aff || {}).d2], neg: [(round.neg || {}).d1, (round.neg || {}).d2] }, (round.assigned || {}).codes);
  // A name on a two-person side that the server gives stands as the organiser has it (js/assigned.js: its box cannot be typed over). i: 0 or 1.
  const nameFixed = (round, side, i) => { const n = round && round.assigned && round.assigned.names && round.assigned.names[side]; return Boolean(n && nameKey(n[i]) && placeIds(F.formatOf(round), side)); };

  // A kept round the organiser changed since it was opened (a new panel version, or other codes): the round takes the server's fields
  // again (round name, room, sides with their codes and names, points range, rules). If the aff or neg code changed, the
  // winner, the points and the speaker ranks go (they were for other teams), and so do the comments of a side whose code
  // changed; the RFD stays. changed: the
  // line "Check it before you send." shows until the next submit.
  function refreshAssignedRound(kept, round, meetId) {
    const fresh = assignedRoundFields(round, meetId, kept.assigned.owner);
    const codesChanged = assignedCodesChanged(kept, round);
    const now = fresh.assigned.codes, had = kept.assigned.codes || { aff: kept.aff && kept.aff.team, neg: kept.neg && kept.neg.team };
    const b = kept.ballot || {};
    // A side whose team changed loses its comments too (they were for another team); the RFD stays.
    const own = codesChanged ? null : withNames(kept, shownNames(fresh));
    const fb = { ...(had.aff !== now.aff ? { affFb: '' } : {}), ...(had.neg !== now.neg ? { negFb: '' } : {}) };
    return Object.assign({}, kept, {
      roundName: fresh.roundName, room: fresh.room, meet_id: fresh.meet_id, panel_id: fresh.panel_id,
      aff: Object.assign({}, kept.aff, fresh.aff), neg: Object.assign({}, kept.neg, fresh.neg), ptsRange: fresh.ptsRange,
      assigned: Object.assign({}, fresh.assigned, { changed: true }, own ? { whose: own.whose } : {}),
      ballot: codesChanged ? Object.assign({}, b, { winner: '', pts: {}, ranks: {} }, fb) : own.ballot,
    });
  }

  // The same teams on the same sides, and only the rest changed (the room, the time, another judge): the round takes it
  // from the list and keeps all the judge's work, with nothing to check. seq: that list's number. -> kept itself when
  // nothing changed. A speaker's name is taken when the organiser changed that name;
  // else it stays, as the judge may have put it right. The room is taken also when the teams changed: it is where the judge must be.
  // A name of a two-person side that the server gives stands as the server has it. Other names beside numbers ask for a check (changed).
  // hold: other names wait (the ballot went as it is on the page, or the judge is in a points box); the room does not.
  function takeAssignedPlace(kept, round, seq, hold = false) {
    const a = kept.assigned, src = round.source || {};
    const fresh = assignedRoundFields(round, a.meetId, a.owner), room = typeof src.room === 'string' ? fresh.room : kept.room; // '' : no room now
    // A round kept by an older version may show a given name in the other place.
    const turned = ['aff', 'neg'].some((s) => [0, 1].some((i) => nameFixed(Object.assign({}, kept, { assigned: fresh.assigned }), s, i) && (kept[s] || {})['d' + (i + 1)] !== fresh[s]['d' + (i + 1)]));
    // The organiser can change a name and nothing else: the panel version then stays as it is.
    const renamed = Boolean(a.names) && ['aff', 'neg'].some((s) => [0, 1].some((i) => (a.names[s][i] || '') !== fresh.assigned.names[s][i]));
    const one = !assignedCodesChanged(kept, round), rest = one && (a.panelVersion !== round.panelVersion || a.label !== fresh.assigned.label || turned || renamed);
    const roomOnly = () => (room === kept.room ? kept : Object.assign({}, kept, { room, assigned: Object.assign({}, a, { roomSeq: seq }) }));
    if (!rest) return roomOnly();
    const side = (s) => {
      const out = Object.assign({}, kept[s]);
      ['d1', 'd2'].forEach((d, i) => { if (nameFixed(Object.assign({}, kept, { assigned: fresh.assigned }), s, i)) { out[d] = fresh[s][d]; return; } const was = a.names ? a.names[s][i] : '', now = fresh[s][d]; if (now !== was && (now || out[d] === was)) out[d] = now; });
      // The one name given stood in the other box: the partners change places, and no name stands twice.
      [0, 1].forEach((i) => { const g = nameKey(fresh[s]['d' + (i + 1)]), other = 'd' + (2 - i), mine = kept[s]['d' + (i + 1)] || '';
        if (g && !nameKey(fresh[s][other]) && placeIds(F.formatOf(kept), s) && nameKey(out[other]) === g && nameKey(mine) !== g) out[other] = a.names && a.names[s][i] === mine ? '' : mine; });
      return out;
    };
    const next = { aff: side('aff'), neg: side('neg') }, was = shownNames(kept), now = shownNames(next);
    if (hold && ['aff', 'neg'].some((s) => placeIds(F.formatOf(kept), s) && was[s].some((n, i) => nameKey(n) !== nameKey(now[s][i])))) return roomOnly();
    const own = withNames(kept, now);
    return Object.assign({}, kept, { room, roundName: fresh.roundName, ptsRange: fresh.ptsRange }, next, own.ballot === kept.ballot ? {} : { ballot: own.ballot },
      { assigned: Object.assign({}, fresh.assigned, a.changed || own.asked ? { changed: true } : {}, { listSeq: seq, whose: own.whose }) });
  }

  // The organiser changed the teams and undid it, and the judge opened the round in between: the ballot that went is for this
  // round again, so the page shows it as it went. A comment or reason the page still has stays. payload: what went.
  // The caller takes "Check it" away only when the page is then the ballot that went.
  // names: the server's names when it went ([aff, neg]), which say whose numbers they are.
  function restoreSentBallot(kept, payload, names) {
    const b = kept.ballot || {}, c = payload.comments || {}, a = kept.assigned || {};
    const sent = { pts: payload.points || {}, ranks: payload.ranks || {} };
    const own = Array.isArray(names) ? carryNumbers(F.formatOf(kept), sent, realNames({ aff: names[0], neg: names[1] }, a.codes), shownNames(kept)) : sent;
    return Object.assign({}, kept, { ballot: Object.assign({}, b, { winner: payload.winner, pts: Object.assign({}, own.pts), ranks: Object.assign({}, own.ranks),
      affFb: b.affFb || c.aff || '', negFb: b.negFb || c.neg || '', rfd: b.rfd || payload.rfd || '' }) });
  }

  // True when both sides of the round have a code the ballot can name (text, not blank).
  function assignedCodesOk(round) {
    const sides = (round && round.source && round.source.sides) || {};
    return ['aff', 'neg'].every((s) => sides[s] && typeof sides[s].code === 'string' && sides[s].code.trim() !== '');
  }

  // True when the kept round must take the server's fields again: a new panel version, or other codes at the same one
  // (a ballot refused as changed at the same version). An older kept round has no stored codes: its fields on screen.
  function assignedCodesChanged(kept, round) {
    const now = assignedRoundFields(round, '', '').assigned.codes, had = kept.assigned.codes;
    const was = had ? had : { aff: kept.aff && kept.aff.team, neg: kept.neg && kept.neg.team };
    return was.aff !== now.aff || was.neg !== now.neg;
  }
  const assignedRoundChanged = (kept, round) => kept.assigned.panelVersion !== round.panelVersion || assignedCodesChanged(kept, round);

  // The round as core/assigned.js outbox wants it.
  // codes: the codes the ballot names, so the outbox knows a refused version and codes (409 panel_changed) from new ones;
  // listSeq: the list call the round copy came from (a refusal before it no longer holds the ballot).
  const assignedOutboxRound = (a) => ({ panelId: a.panelId, panelVersion: a.panelVersion, schemaVersion: a.schemaVersion, kind: a.kind, codes: a.codes ? [a.codes.aff, a.codes.neg] : null, listSeq: a.listSeq, ...(a.names ? { names: [a.names.aff, a.names.neg] } : {}) });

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
      if (!CORE_POINTS.onStep(p, a.rules.points)) return { err: sp.label + ' has ' + p + ' points. Use steps of ' + step + '.' };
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
    // The round's codes as the server sent them: the server refuses a ballot for other teams (409 panel_changed).
    const codes = a.codes || { aff: round.aff && round.aff.team, neg: round.neg && round.neg.team }; // the server's, as sent
    return { payload: { aff_code: String(codes.aff || ''), neg_code: String(codes.neg || ''), winner: b.winner, low_point_win: lowPointWin, points, ranks: out, rfd, comments: { aff: String(b.affFb || ''), neg: String(b.negFb || '') } } };
  }

  const api = { nameFixed, assignedFormat, assignedRoomLabel, assignedRoundFields, refreshAssignedRound, takeAssignedPlace, restoreSentBallot, assignedCodesChanged, assignedRoundChanged, assignedCodesOk, assignedOutboxRound, assignedPayload };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else (root.PolicyLogicParts = root.PolicyLogicParts || {}).assigned = api;
})(typeof window !== 'undefined' ? window : globalThis);
