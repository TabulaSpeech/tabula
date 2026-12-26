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
  function assignedRoundFields(round, meetId, owner) {
    const src = round.source || {};
    const sides = src.sides && typeof src.sides === 'object' ? src.sides : {};
    const side = (s) => {
      const x = sides[s] && typeof sides[s] === 'object' ? sides[s] : {};
      const names = Array.isArray(x.speakers) ? x.speakers : [];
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

  // The judge may put the two partners of a team in the other order (the other one spoke first). The server keeps its own order
  // and reads the ballot by position, so the numbers of that side then travel with the names (assignedPayload).
  // A name fits a place when all its words are in the server's name there ("Ben" for "Ben Cole").
  const nameWords = (v) => String(v || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  // shown: the two names on the page; names: the server's two. -> { own, other }: which of the two fit only their own place, or only the other one.
  function namePlaces(shown, names) {
    const page = shown.map(nameWords), list = (Array.isArray(names) ? names : []).slice(0, 2).map(nameWords);
    const fits = (i, j) => page[i].length > 0 && Boolean(list[j]) && page[i].every((w) => list[j].includes(w));
    return { own: [0, 1].filter((i) => fits(i, i) && !fits(i, 1 - i)), other: [0, 1].filter((i) => fits(i, 1 - i) && !fits(i, i)) };
  }
  // The partners are in the other order: one of the names fits only the other place, and none fits only its own. In every
  // other case (new names, empty boxes, two names alike) the positions stand.
  const partnersSwapped = (shown, names) => { const p = namePlaces(shown, names); return p.other.length > 0 && !p.own.length; };
  const shownNames = (round, side) => [(round[side] || {}).d1, (round[side] || {}).d2];
  // The names of a side when the organiser sends them anew. When the judge made the order on the page, or numbers stand beside the
  // names, a student who is still on the list keeps their place on the page, and a new name takes the other place.
  // pick(i, now): the name for the place of the server's name i.
  function namesAnew(kept, side, now, pick) {
    const shown = shownNames(kept, side), was = kept.assigned.names && kept.assigned.names[side];
    const b = kept.ballot || {}, numbers = F.speakersOn(F.formatOf(kept), side).some((sp) => [b.pts, b.ranks].some((o) => String((o || {})[sp.id] ?? '') !== ''));
    const swapped = partnersSwapped(shown, was);
    const place = namePlaces(shown, now), stay = place.own.length > 0, moved = place.other.length > 0;
    if (place.other.length === 2 && (swapped || numbers)) return { d1: shown[0], d2: shown[1] };
    const other = (swapped || numbers) && (stay !== moved ? moved : swapped), out = { d1: shown[0], d2: shown[1] };
    ['d1', 'd2'].forEach((d, i) => { const at = other ? (d === 'd1' ? 'd2' : 'd1') : d; out[at] = pick(now[i], was ? was[i] : '', out[at]); });
    return out;
  }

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
    const fb = { ...(had.aff !== now.aff ? { affFb: '' } : {}), ...(had.neg !== now.neg ? { negFb: '' } : {}) };
    const names = (s) => (codesChanged ? {} : namesAnew(kept, s, fresh.assigned.names[s], (n) => n)); // other teams: no numbers stand beside the names
    return Object.assign({}, kept, {
      roundName: fresh.roundName, room: fresh.room, meet_id: fresh.meet_id, panel_id: fresh.panel_id,
      aff: Object.assign({}, kept.aff, fresh.aff, names('aff')), neg: Object.assign({}, kept.neg, fresh.neg, names('neg')), ptsRange: fresh.ptsRange,
      assigned: Object.assign({}, fresh.assigned, { changed: true }),
      ballot: codesChanged ? Object.assign({}, b, { winner: '', pts: {}, ranks: {} }, fb) : b,
    });
  }

  // The same teams on the same sides, and only the rest changed (the room, the time, another judge): the round takes it
  // from the list and keeps all the judge's work, with nothing to check. seq: that list's number. -> kept itself when
  // nothing changed. A speaker's name is taken when the organiser changed that name;
  // else it stays, as the judge may have put it right. The room is taken also when the teams changed: it is where the judge must be.
  function takeAssignedPlace(kept, round, seq) {
    const a = kept.assigned, src = round.source || {};
    const fresh = assignedRoundFields(round, a.meetId, a.owner), room = typeof src.room === 'string' ? fresh.room : kept.room; // '' : no room now
    const one = !assignedCodesChanged(kept, round), rest = one && (a.panelVersion !== round.panelVersion || a.label !== fresh.assigned.label);
    if (!rest) return room === kept.room ? kept : Object.assign({}, kept, { room, assigned: Object.assign({}, a, { roomSeq: seq }) });
    const side = (s) => {
      const names = fresh.assigned.names[s], named = !a.names || names.some((n, i) => n !== a.names[s][i]);
      return Object.assign({}, kept[s], named ? namesAnew(kept, s, names, (now, was, shown) => (now !== was && (now || shown === was) ? now : shown)) : {});
    };
    return Object.assign({}, kept, { room, roundName: fresh.roundName, ptsRange: fresh.ptsRange, aff: side('aff'), neg: side('neg'),
      assigned: Object.assign({}, fresh.assigned, a.changed ? { changed: true } : {}, { listSeq: seq }) });
  }

  // The organiser changed the teams and undid it, and the judge opened the round in between: the ballot that went is for this
  // round again, so the page shows it as it went. A comment or reason the page still has stays. payload: what went.
  // The caller takes "Check it" away only when the page is then the ballot that went.
  // names: the server's names when it went ([aff, neg]), which say whose numbers they are.
  function restoreSentBallot(kept, payload, names) {
    const b = kept.ballot || {}, c = payload.comments || {};
    const then = Array.isArray(names) ? { ...kept, assigned: { ...kept.assigned, names: { aff: names[0], neg: names[1] } } } : kept;
    const own = byServerPlace(then, F.formatOf(kept)); // the page has the judge's order
    return Object.assign({}, kept, { ballot: Object.assign({}, b, { winner: payload.winner, pts: own(payload.points || {}), ranks: own(payload.ranks || {}),
      affFb: b.affFb || c.aff || '', negFb: b.negFb || c.neg || '', rfd: b.rfd || payload.rfd || '' }) });
  }

  // Points or ranks by position id, between the page and the server: the two of a side change places when its partners are
  // swapped on the page. The same call goes both ways.
  function byServerPlace(round, fmt) {
    const to = {};
    for (const side of ['aff', 'neg']) {
      const on = F.speakersOn(fmt, side), at = (slot) => on.find((sp) => sp.slot === slot);
      if (on.length === 2 && at('d1') && at('d2') && partnersSwapped(shownNames(round, side), round.assigned.names && round.assigned.names[side])) { to[at('d1').id] = at('d2').id; to[at('d2').id] = at('d1').id; }
    }
    return (o) => Object.fromEntries(Object.entries(o).map(([id, v]) => [to[id] || id, v]));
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
    const sent = byServerPlace(round, fmt);
    return { payload: { aff_code: String(codes.aff || ''), neg_code: String(codes.neg || ''), winner: b.winner, low_point_win: lowPointWin, points: sent(points), ranks: sent(out), rfd, comments: { aff: String(b.affFb || ''), neg: String(b.negFb || '') } } };
  }

  const api = { assignedFormat, assignedRoomLabel, assignedRoundFields, refreshAssignedRound, takeAssignedPlace, restoreSentBallot, assignedCodesChanged, assignedRoundChanged, assignedCodesOk, assignedOutboxRound, assignedPayload };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else (root.PolicyLogicParts = root.PolicyLogicParts || {}).assigned = api;
})(typeof window !== 'undefined' ? window : globalThis);
