// Decide and ballot (Slice 4): field groups and states, the draft panel and review, ranks and points, saved
// ballots, the decision text, printing, and the Decide summaries.
// One part of logic.js (pure logic, no DOM). logic.js joins the parts into one API; index.html loads the parts first.
(function (root) {
  'use strict';
  // Shared rank moves, points and review (core/ranks.js, core/points.js, core/review.js, ES modules): the page runs them before this file; Node
  // requires them.
  const CORE_RANKS = typeof module !== 'undefined' && module.exports ? require('../core/ranks.js') : root.TabulaCore.ranks;
  const CORE_POINTS = typeof module !== 'undefined' && module.exports ? require('../core/points.js') : root.TabulaCore.points;
  const CORE_REVIEW = typeof module !== 'undefined' && module.exports ? require('../core/review.js') : root.TabulaCore.review;
  const part = (name) => (typeof module !== 'undefined' && module.exports ? require('./' + name + '.js') : root.PolicyLogicParts[name]);
  const F = part('format');
  const atomic = part('atomic-flow');
  const { formatClock, BALLOT_HEADER, LOG_SLOTS, ballotRow, num, ballotFields, speechesSoFar, ptsRange, isLowPointWin, PARADIGM_LABELS } = part('round');
  const { flowCellText, handMap } = part('flow');
  const { speechSide } = part('files');

  // ---------- Slice 4: Decide and ballot (docs/design/SPEC.md §3.4) ----------

  // 4.2 Field groups. Fields are the BALLOT_FIELDS paths. The picker in the draft panel has five groups; the ballot
  // has one AI switch per section (ballotSections: winner, speakers, RFD, team comments).
  // (CHANGED 2026-12-08: one switch per section, not one per speaker row. Old line: "the tags on the ballot have one per
  // speaker row (points and rank together).")
  // fmt: the round's format (policy-hs when not given). A format with no speaker ranks has points fields only.
  const ptsFields = (fmt) => { const f = fmt || F.POLICY; return f.speakerIds.flatMap((s) => (f.ballot.speakerRanks ? ['pts.' + s, 'ranks.' + s] : ['pts.' + s])); };
  const draftGroups = (fmt) => {
    const f = fmt || F.POLICY;
    return [
      { id: 'winner', label: 'Winner', fields: ['winner'] },
      { id: 'pts', label: f.ballot.speakerRanks ? 'Points and ranks' : 'Points', fields: ptsFields(f) },
      { id: 'rfd', label: 'Reason for decision', fields: ['rfd'] },
      { id: 'affFb', label: f.sides.aff.label + ' comments', fields: ['affFb'] },
      { id: 'negFb', label: f.sides.neg.label + ' comments', fields: ['negFb'] },
    ];
  };
  // Deprecated aliases (policy, old callers and tests): page code calls ptsFields(FMT()) and draftGroups(FMT()).
  const PTS_FIELDS = ptsFields(F.POLICY);
  const DRAFT_GROUPS = draftGroups(F.POLICY);
  // The ballot sections, top to bottom, each with one AI switch: { id, label, fields }. The label names the section in
  // the switch's name and its toast ("Protect the points and ranks from AI"). Built from the draft groups, so the two
  // lists always hold the same fields.
  function ballotSections(fmt) {
    const f = fmt || F.POLICY;
    const g = (id) => draftGroups(f).find((x) => x.id === id).fields;
    return [
      { id: 'winner', label: FIELD_LABELS.winner, fields: g('winner') },
      { id: 'speakers', label: f.ballot.speakerRanks ? 'the points and ranks' : 'the points', fields: g('pts') },
      { id: 'rfd', label: FIELD_LABELS.rfd, fields: g('rfd') },
      { id: 'comments', label: 'the team comments', fields: g('affFb').concat(g('negFb')) },
    ];
  }
  // The comment fields name the side by its label ('the Aff comments', 'the Pro comments').
  const FIELD_LABELS = { winner: 'the winner', rfd: 'the reason for decision' };
  function fieldLabel(f, fmt) {
    const fm = fmt || F.POLICY;
    if (FIELD_LABELS[f]) return FIELD_LABELS[f];
    if (f === 'affFb' || f === 'negFb') return 'the ' + fm.sides[f === 'affFb' ? 'aff' : 'neg'].label + ' comments';
    // The two section keys on the ballot that are not also a field: their label comes from ballotSections.
    if (f === 'speakers' || f === 'comments') return ballotSections(fm).find((x) => x.id === f).label;
    const [a, s] = String(f).split('.');
    const sp = F.speakerOf(fm, s);
    const name = sp ? sp.label : s;
    if (a === 'row') return name + (fm.ballot.speakerRanks ? ' points and rank' : ' points');
    return name + (a === 'pts' ? ' points' : ' rank');
  }
  // The field states, the review cards, the word diff and the insert are shared code (core/review.js); the
  // ballot is the record. Debate adds its groups, its draft fields and the points range.
  const { fieldValue, isEmptyValue, fieldState, protection, markFields, wordDiff } = CORE_REVIEW;
  // A deep copy of the ballot for Undo; later edits never reach the copy.
  const ballotSnapshot = CORE_REVIEW.snapshot;

  // 4.3 Is there anything to draft from? At least one speech, flow note or doc.
  function roundHasContent(round, docs) {
    const r = round || {};
    if ((docs || []).length) return true;
    if (Object.values(r.transcripts || {}).some((t) => String(t || '').trim())) return true;
    if (atomic.supported(r.itemFlow)) return atomic.present(r);
    if ((r.flows || []).some((f) => Object.values(f.cells || {}).some((c) => String(c || '').trim()))) return true;
    return (r.aiFlows || []).some((sh) => Object.keys(sh.parts || {}).length > 0);
  }
  // Insights and Live Eval have something to read (CHANGED 2026-11-20, owner: "how can you drive updates when the round
  // hasn't been started or set up?"). The round is started, and a speech clock has run, or there is flow text, a
  // transcript, a mapped doc or an AI flow part. Before that, no Update button shows and no Live Eval runs.
  function insightsReady(round, docs) {
    const r = round || {};
    if (!r.started) return false;
    return Boolean(r.run) || speechesSoFar(r).length > 0 || roundHasContent(r, docs);
  }
  // Which state the draft panel shows (4.3 table). busy wins, then the reasons Draft cannot run.
  function draftPanelState(o) {
    const x = o || {};
    if (x.busy) return 'loading';
    if (!x.aiReady) return 'noAI';
    if (x.offline) return 'offline';
    if (!x.hasContent) return 'empty';
    if (!x.picked) return 'nothing';
    if (x.error) return 'error';
    if (x.stopped) return 'stopped';
    return 'ready';
  }
  // Feedback from the Live Eval, as prompt lines for the comments (4.3, 4.13).
  function feedbackLines(feedback) {
    return (feedback || []).filter((f) => f && f.speaker && !/^not yet/i.test(f.points || ''))
      .map((f) => f.speaker + ': ' + (f.so_far || '') + ' Did well: ' + (f.strength || '') + ' To work on: ' + (f.fix || ''));
  }
  // AI points outside the range: these are never inserted (4.4).
  function outOfRangePoints(draft, range, fmt) {
    const r = ptsRange(range);
    const pts = (draft && draft.points) || {};
    return (fmt || F.POLICY).speakerIds.filter((s) => typeof pts[s] === 'number' && (pts[s] < r.min || pts[s] > r.max)).map((s) => ({ speaker: s, value: Math.round(pts[s] * 10) / 10 }));
  }
  // The value the AI draft has for one field, in ballot form (points to one decimal, ranks as text).
  function draftValue(draft, f) {
    const d = draft || {};
    const [a, k] = String(f).split('.');
    if (a === 'pts') { const n = (d.points || {})[k]; return typeof n === 'number' && isFinite(n) ? Math.round(n * 10) / 10 : undefined; }
    if (a === 'ranks') { const n = (d.ranks || {})[k]; return n != null ? String(n) : undefined; }
    return { winner: d.winner, rfd: d.rfd, affFb: d.aff_comments, negFb: d.neg_comments }[a];
  }
  // 4.4 The review: one card per picked group. A "yours" card starts on "Keep mine"; others start on "Insert this".
  // Each card remembers the ballot values it was made against (base), so an edit during the review shows.
  // The long-text groups (one field each, named like the group): a "yours" card on one of them gets a word diff.
  const isTextGroup = (g) => ['rfd', 'affFb', 'negFb'].includes(g.id);
  function reviewCard(ballot, draft, group, range, fmt) {
    const card = CORE_REVIEW.reviewCard(ballot, group, { draftValue: (f) => draftValue(draft, f), isText: isTextGroup });
    if (group.id === 'pts') card.outOfRange = outOfRangePoints(draft, range, fmt);
    return card;
  }
  // opts.format: the round's format (policy-hs when not given).
  function reviewFromDraft(ballot, draft, opts) {
    const o = opts || {};
    const groups = draftGroups(o.format);
    const picks = o.picks || groups.map((g) => g.id);
    const range = ptsRange(o.range);
    const cards = groups.filter((g) => picks.includes(g.id)).map((g) => reviewCard(ballot, draft, g, range, o.format));
    return { at: o.at || 0, through: (o.through || []).slice(), range, picks: picks.slice(), draft, cards };
  }
  // A field the judge changed while the review waits: the card says "Changed since the draft", gets a fresh diff
  // against the new text, and goes back to "Keep mine" (the judge's newer text wins until they choose).
  const staleReviewCards = (review, ballot, previousBallot) => CORE_REVIEW.staleCards(review, ballot, isTextGroup, previousBallot);
  // The fields an insert writes (all = "Accept all": every card that is not on "Keep mine").
  const reviewInsertFields = CORE_REVIEW.insertFields;
  // 4.4 Insert from the review: the chosen cards' AI text goes into the ballot and becomes "yours". AI points outside
  // the range are skipped. all = "Accept all" (never flips "Keep mine"). Returns { ballot, fields, count } (count = cards).
  // "Review never overwrites Yours" is checked here too, not only by staleReviewCards: a field whose text changed
  // since the card was made, or that became "yours" after a card that was not, is skipped. Only a card that was
  // already "yours" and that the judge set to "Use AI text" may replace the judge's text.
  function applyReview(ballot, review, all) {
    const b = ballotSnapshot(ballot);
    b.pts ??= {}; b.ranks ??= {}; // keeps the ballot shape when no card writes
    const res = CORE_REVIEW.applyReview(b, review, all, (c) => new Set((c.outOfRange || []).map((x) => 'pts.' + x.speaker)));
    return { ballot: res.record, fields: res.fields, count: res.count };
  }
  // 4.6 Auto refill: empty fields are written at once (as AI text); an AI field with a value the draft would change
  // goes to review; a "yours" field is never touched. Returns { write: [fields], review: [group ids] }.
  function autoRefillPlan(ballot, draft, range, fmt) {
    const bad = new Set(outOfRangePoints(draft, range, fmt).map((x) => 'pts.' + x.speaker));
    const write = ballotFields(fmt).filter((f) => fieldState(ballot, f) === 'empty' && !bad.has(f) && !isEmptyValue(draftValue(draft, f)));
    const review = draftGroups(fmt).filter((g) => g.fields.some((f) => fieldState(ballot, f) === 'ai' && !isEmptyValue(draftValue(draft, f)) && String(draftValue(draft, f)) !== String(fieldValue(ballot, f)))).map((g) => g.id);
    return { write, review };
  }
  // Did a speech end after this draft? (the review then offers [Redo all]).
  function speechEndedSince(review, round) {
    if (!review) return false;
    const now = speechesSoFar(round);
    return now.some((id) => !(review.through || []).includes(id));
  }

  const ranksSet = (ballot, fmt) => (fmt || F.POLICY).speakerIds.filter((s) => !isEmptyValue(((ballot || {}).ranks || {})[s])).length;

  // 4.8 Picking a rank another speaker has moves it: that speaker loses it. Returns the new ranks and the message.
  // The move itself is shared code (core/ranks.js); debate adds its speakers and the message.
  function moveRank(ranks, speaker, rank, fmt) {
    const { ranks: out, moved } = CORE_RANKS.moveRank(ranks, speaker, rank, (fmt || F.POLICY).speakerIds);
    return { ranks: out, moved, message: moved ? 'Rank ' + moved.rank + ' moved from ' + moved.from + ' to ' + moved.to + '.' : '' };
  }
  // 4.8 The − and + buttons: steps of 0.1 inside the range. An empty box starts near the top of the range.
  // The stepper is shared code (core/points.js); debate passes its own range (25–30 when none is set).
  // A range with a step is the rule of an assigned round, already made safe: it is used as it is.
  const stepPoints = (value, dir, range) => CORE_POINTS.stepPoints(value, dir, range && range.step > 0 ? range : ptsRange(range));

  // 4.12 A saved ballot: the spreadsheet row, plus one object at the end with what the row has no column for
  // (the range, the comments and the format). Old saved ballots have no object: they show with no range check, and
  // an entry with no format is a policy ballot.
  function savedBallotEntry(round, savedAt, range) {
    const b = round.ballot || {};
    return ballotRow(round, savedAt).concat([Object.assign({ ptsRange: ptsRange(range), affFb: b.affFb || '', negFb: b.negFb || '' }, F.formatFields(F.formatOf(round)))]);
  }
  const savedBallotRow = (entry) => (entry || []).slice(0, BALLOT_HEADER.length);
  function savedBallotView(entry) {
    const e = entry || [];
    const meta = e.length > BALLOT_HEADER.length && e[BALLOT_HEADER.length] && typeof e[BALLOT_HEADER.length] === 'object' ? e[BALLOT_HEADER.length] : null;
    const col = (name) => e[BALLOT_HEADER.indexOf(name)] ?? '';
    // A coin-flip round's entry also keeps who spoke first (formatFields), so it opens again in its own order.
    const fields = meta && meta.format ? Object.assign({ format: meta.format, formatVersion: meta.formatVersion }, meta.firstSide ? { firstSide: meta.firstSide } : {}) : {};
    const fmt = F.formatOf(fields);
    // The four column groups, named as in the header ('1A' ... '2N'), in LOG_SLOTS order.
    const groups = ['1A', '2A', '1N', '2N'];
    const pts = {}, ranks = {};
    LOG_SLOTS.forEach(([side, slot], i) => {
      const sp = fmt.speakers.find((x) => x.side === side && x.slot === slot);
      if (sp) { pts[sp.id] = col(groups[i] + ' pts'); ranks[sp.id] = col(groups[i] + ' rank'); }
    });
    return {
      savedAt: col('Saved at'),
      round: Object.assign({ tournament: col('Tournament'), roundName: col('Round'), judge: col('Judge'), topic: col('Topic'),
        aff: { team: col('Aff team'), d1: col('1A'), d2: col('2A') }, neg: { team: col('Neg team'), d1: col('1N'), d2: col('2N') },
        ballot: { winner: String(col('Winner')).toLowerCase(), pts, ranks, rfd: col('RFD'), affFb: meta ? meta.affFb : '', negFb: meta ? meta.negFb : '' } }, fields),
      ptsRange: meta ? ptsRange(meta.ptsRange) : null,
    };
  }

  // The name of a round's format for a coach: 'Lincoln-Douglas' (F.labelOf, docs/design/FORMAT-PICK.md §2), or 'id vN'
  // for a format this copy does not have (a ballot saved by a newer Tabula), so it is never passed off as the policy fallback.
  function formatLabel(round) {
    const r = round || {};
    if (F.formatKnown(r)) return F.labelOf(F.formatOf(r));
    return String(r.format) + (r.formatVersion == null ? '' : ' v' + r.formatVersion);
  }
  // The History export (Download CSV, Copy for Google Sheets) and the History table: { header, rows, formats,
  // unknownFormats }, one row per saved ballot, in log order (unknownFormats: a row is in a format this copy lacks).
  // The saved entries keep their old layout (above); this only shapes what a coach sees.
  // The speaker columns are named by each ballot's own format ('1A pts' in policy, 'Aff pts' in LD), and a Format
  // column names the format. A mixed history stays one flat table, because one table is what a spreadsheet can sort
  // and filter: it has the columns of every format in it, side by side under each side's team, and a row fills only its
  // own format's columns. A policy-only history gives the old columns in the old places, with Format added at the end,
  // so a coach's existing sheet still lines up.
  // The columns that are the same in every format, read straight from the saved row.
  const ROUND_COLS = ['Saved at', 'Tournament', 'Round', 'Judge', 'Topic', 'Aff team', 'Neg team', 'Winner', 'Winning team', 'RFD'];
  function historyTable(log) {
    const entries = (log || []).map((e) => e || []);
    const views = entries.map(savedBallotView);
    const fmtOf = views.map((v) => F.formatOf(v.round));
    // A ballot saved by a newer Tabula, in a format this copy does not have. formatOf falls back to policy, so the row
    // reads its points from the saved policy columns, but its Format cell names what it really is (formatLabel).
    const unknown = views.map((v) => !F.formatKnown(v.round));
    const order = (f) => F.FORMAT_FILES.indexOf(f.id + '.v' + f.version);
    const formats = [...new Map(fmtOf.map((f) => [f.key, f])).values()].sort((a, b) => order(a) - order(b));
    // A speaker's columns: the name, the points, and the rank when the format has ranks. Same name, same column.
    const speakerCols = (f, sp) => [sp.label, sp.label + ' pts'].concat(f.ballot.speakerRanks ? [sp.label + ' rank'] : []);
    const sideCols = (side) => [...new Set(formats.flatMap((f) => F.speakersOn(f, side).flatMap((sp) => speakerCols(f, sp))))];
    const header = ['Saved at', 'Tournament', 'Round', 'Judge', 'Topic', 'Aff team', ...sideCols('aff'), 'Neg team', ...sideCols('neg'),
      'Winner', 'Winning team', 'RFD', 'Format'];
    const rows = entries.map((e, i) => {
      const v = views[i], f = fmtOf[i], b = v.round.ballot;
      const cells = {};
      for (const name of ROUND_COLS) cells[name] = e[BALLOT_HEADER.indexOf(name)];
      for (const sp of f.speakers) {
        const [n, p, r] = speakerCols(f, sp);
        cells[n] = F.speakerName(v.round, sp); cells[p] = b.pts[sp.id];
        if (r) cells[r] = b.ranks[sp.id];
      }
      cells.Format = formatLabel(v.round);
      return header.map((name) => cells[name] ?? '');
    });
    return { header, rows, formats, unknownFormats: unknown.some(Boolean) };
  }
  // The History table's columns (indexes into historyTable's header): who and when, the winner, every points column,
  // and the format when the history mixes formats or holds a format this copy does not know.
  function historyColumns(table) {
    const names = ['Saved at', 'Round', 'Aff team', 'Neg team', 'Winner', ...table.header.filter((h) => h.endsWith(' pts'))]
      .concat(table.formats.length > 1 || table.unknownFormats ? ['Format'] : []);
    return names.map((n) => table.header.indexOf(n));
  }

  // 4.11 The four blocks a judge pastes into the tournament's ballot site.
  function decisionText(round) {
    const b = round.ballot || {};
    const fmt = F.formatOf(round);
    const lines = [];
    if (b.winner === 'aff' || b.winner === 'neg') {
      const team = b.winner === 'aff' ? (round.aff || {}).team : (round.neg || {}).team;
      lines.push(fmt.sides[b.winner].label + (team ? ' (' + team + ')' : '') + ' wins.');
    }
    for (const sp of fmt.speakers) {
      const s = sp.id;
      const p = (b.pts || {})[s], r = (b.ranks || {})[s];
      if (isEmptyValue(p) && isEmptyValue(r)) continue;
      const nm = F.speakerName(round, sp);
      lines.push(sp.label + (nm ? ' ' + nm : '') + ': ' + (isEmptyValue(p) ? 'no points' : p + ' points') + (isEmptyValue(r) ? '' : ', rank ' + r));
    }
    return lines.join('\n');
  }
  // Words in a text, for tournament word minimums. "Don't" and "cross-ex" count as one word each.
  const wordCount = (text) => (String(text || '').match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) || []).length;
  // opts.tips (the page's copyTips flag): each text block also has its word count (tournaments can set word minimums),
  // and on a low-point win the decision gets a note, because the tournament ballot asks the judge to tick a box for it.
  function tournamentBlocks(round, opts) {
    const b = (round && round.ballot) || {};
    const sides = F.formatOf(round || {}).sides;
    const blocks = [
      { id: 'decision', label: 'Decision', text: decisionText(round || {}) },
      { id: 'rfd', label: 'Reason for decision', text: String(b.rfd || '').trim() },
      { id: 'affFb', label: sides.aff.label + ' comments', text: String(b.affFb || '').trim() },
      { id: 'negFb', label: sides.neg.label + ' comments', text: String(b.negFb || '').trim() },
    ];
    if (!(opts && opts.tips)) return blocks;
    const lowPoint = isLowPointWin(b, F.formatOf(round || {}));
    return blocks.map((x) => (x.id === 'decision'
      ? (lowPoint ? { ...x, note: 'Low-point win: on the tournament ballot, tick the low-point win box.' } : x)
      : { ...x, words: wordCount(x.text) }));
  }

  // 4.10 What the print sheet holds. Long text prints in full (the sheet is built from data, not the boxes on screen).
  // opts: { flow, transcripts, aiNotes, range (null = no range), liveEval, analysis, savedNotes (L.savedNotes, printed with aiNotes) }.
  // What the AI tools wrote in this round, as plain titled text: [{ title, text }]. opts: { hidden(feature) (true: that
  // tool does not show now, so its work goes here), format }. The names are plain, and every saved answer is kept.
  function savedNotes(round, opts) {
    const r = round || {}, o = opts || {}, hidden = o.hidden || (() => false), fmt = o.format || F.formatOf(r);
    const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
    const list = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
    const words = (v) => String(v == null ? '' : v).trim();
    const lines = (...xs) => xs.flat().map(words).filter(Boolean).join('\n');
    const side = (s) => (fmt.sides[s] ? fmt.sides[s].label : words(s));
    const out = [];
    const add = (title, text) => { if (words(text)) out.push({ title, text: words(text) }); };
    if (hidden('aiFlow')) for (const sh of list(r.aiFlows)) {
      add('Flow, ' + (words(sh.name) || 'sheet'), lines(fmt.flowColumns.map((c, i) => {
        const cell = words(flowCellText(sh, i, r.flowLevel || 'standard', fmt));
        return cell ? c.label + ':\n' + cell + '\n' : '';
      })));
    }
    const levels = Object.entries(obj(r.byLevel)).map(([k, v]) => [k, obj(v)]);
    for (const [, lv] of levels) {
      const ev = hidden('liveEval') && lv.liveEval ? obj(lv.liveEval.data) : null;
      if (ev) {
        const lean = obj(ev.leaning);
        add('The round so far', lines(ev.summary, lean.side ? 'Leaning: ' + side(lean.side) + (lean.why ? '. ' + lean.why : '') : '',
          list(ev.key_issues).map((k) => words(k.issue) + (k.ahead ? ' (' + side(k.ahead) + ')' : '') + (k.note ? ': ' + k.note : '')),
          Array.isArray(ev.watch_for) ? ev.watch_for.map((w) => 'Listen for: ' + words(w)) : '',
          ev.aff_needs ? side('aff') + ' needs to: ' + ev.aff_needs : '', ev.neg_needs ? side('neg') + ' needs to: ' + ev.neg_needs : '',
          list(ev.feedback).map((f) => words(f.speaker) + (f.points ? ' (' + f.points + ')' : '') + ': ' + [f.so_far, f.strength, f.fix].map(words).filter(Boolean).join(' '))));
      }
      const imp = hidden('analysis') && lv.impacts ? obj(lv.impacts.data) : null;
      if (imp) add('Impacts', lines(imp.net ? 'Net: ' + side(imp.net) : '',
        list(imp.impacts).map((x) => words(x.impact) + (x.side ? ' (' + side(x.side) + ')' : '') + ': ' + [x.magnitude, x.probability, x.timeframe, x.note].map(words).filter(Boolean).join(', ')),
        imp.weighing_done, imp.comparison));
      if (hidden('ballotDraft')) add('Decision notes', lv.output);
    }
    const an = obj(r.analysis);
    if (hidden('analysis')) {
      for (const [key, v] of Object.entries(obj(an.lens))) {
        const d = obj(obj(v).data), name = PARADIGM_LABELS[key.split(/[:|]/)[0]] || 'My paradigm';
        add('Decision as: ' + name, lines(d.winner ? side(d.winner) + (d.confidence ? ' (' + d.confidence + ' confidence)' : '') : '', d.rfd, Array.isArray(d.deciding_factors) ? d.deciding_factors : '', d.lens_effect));
      }
      const map = obj(obj(an.map).data), nodes = list(map.nodes), mine = new Set(list(handMap(map).nodes).map((n) => String(n.id)));
      if (nodes.some((n) => !mine.has(String(n.id)))) {
        const label = new Map(nodes.map((n) => [String(n.id), words(n.label)]));
        add('Round map', lines(nodes.map((n) => [n.speech, words(n.label)].filter(Boolean).join(': ') + (n.status && n.status !== 'open' ? ' (' + n.status + ')' : '')),
          list(map.edges).map((x) => label.get(String(x.from)) + ' ' + words(x.kind || 'answers') + ' ' + label.get(String(x.to)))));
      }
    }
    if (hidden('ballotDraft')) for (const c of list(obj(r.ballotReview).cards)) add('Draft, ' + (words(c.label) || words(c.id)), typeof obj(c.after)[c.id] === 'string' ? c.after[c.id] : Object.entries(obj(c.after)).map(([k, v]) => k.replace(/^(pts|ranks)\./, (m, w) => (w === 'pts' ? 'Points ' : 'Rank ')) + ': ' + words(v)).join('\n'));
    return out;
  }
  function printModel(round, opts) {
    const o = opts || {};
    const r = round || {};
    const b = r.ballot || {};
    const fmt = F.formatOf(r);
    const range = o.range === null ? null : o.range && o.range.step > 0 ? o.range : ptsRange(o.range); // with a step: an assigned round's rule
    const title = ['Ballot', r.roundName].filter(Boolean).join(' · ');
    const sections = [];
    // A format this copy does not have prints as policy (the fallback), so the sheet says so instead of passing it off.
    const unknownFmt = F.formatKnown(r) ? '' : formatLabel(r) + ': not in this copy of Tabula. Points show in policy speaker places, as saved.';
    sections.push({ kind: 'facts', items: [['Tournament', r.tournament || ''], ['Round', r.roundName || ''], ['Judge', r.judge || ''], ['Resolution', r.topic || ''], ['Format', unknownFmt]].filter(([, v]) => v) });
    const team = b.winner === 'aff' ? (r.aff || {}).team : b.winner === 'neg' ? (r.neg || {}).team : '';
    sections.push({ kind: 'winner', title: 'Decision', text: b.winner === 'aff' || b.winner === 'neg' ? fmt.sides[b.winner].label + (team ? ' (' + team + ')' : '') + ' wins' : 'No winner picked' });
    const pointsTitle = (range ? 'Points (' + range.min + '–' + range.max + ')' : 'Points') + (fmt.ballot.speakerRanks ? ' and ranks' : '');
    sections.push({ kind: 'speakers', title: pointsTitle, ranks: fmt.ballot.speakerRanks,
      rows: fmt.speakers.map((sp) => ({ speaker: sp.label, side: sp.side, name: F.speakerName(r, sp), pts: (b.pts || {})[sp.id] ?? '', rank: (b.ranks || {})[sp.id] ?? '' })) });
    sections.push({ kind: 'text', title: 'Reason for decision', text: String(b.rfd || '') });
    sections.push({ kind: 'text', title: fmt.sides.aff.label + ' comments' + ((r.aff || {}).team ? ' (' + r.aff.team + ')' : ''), side: 'aff', text: String(b.affFb || '') });
    sections.push({ kind: 'text', title: fmt.sides.neg.label + ' comments' + ((r.neg || {}).team ? ' (' + r.neg.team + ')' : ''), side: 'neg', text: String(b.negFb || '') });
    if (o.flow) {
      const sheets = atomic.supported(r.itemFlow) ? atomic.projectedSheets(r, { level: r.flowLevel || 'standard' }) : r.flows;
      for (const f of sheets || []) {
        const cols = fmt.flowColumns.map((c, i) => ({ label: c.label, side: c.side, text: String((f.cells || {})[i] || '') }));
        if (cols.some((c) => c.text.trim())) sections.push({ kind: 'flow', title: 'Flow: ' + f.name, cols });
      }
    }
    if (o.transcripts) {
      for (const s of fmt.speeches) {
        const t = String((r.transcripts || {})[s.id] || '').trim();
        if (t) sections.push({ kind: 'text', title: 'Transcript: ' + s.label, side: s.side, text: t });
      }
    }
    if (o.aiNotes) {
      for (const n of o.savedNotes || []) sections.push({ kind: 'text', title: 'Saved notes: ' + n.title, text: n.text });
      const ev = o.liveEval;
      if (ev && ev.summary) sections.push({ kind: 'text', title: 'AI notes: Live Eval', text: ev.summary + (ev.leaning && ev.leaning.why ? '\n\n' + ev.leaning.why : '') });
      for (const [name, text] of o.analysis || []) if (text) sections.push({ kind: 'text', title: 'AI notes: ' + name, text });
    }
    return { title, orientation: o.flow ? 'landscape' : (o.orientation === 'landscape' ? 'landscape' : 'portrait'), sections };
  }
  // The print model as the shared print sheet (core/sheets.js): the winner line, the speakers table and the flow
  // table become its generic sections. The HTML is the same as before the move to core/ (core/sheets.test.mjs checks it).
  function printSheet(model) {
    const sections = model.sections.map((s) => {
      if (s.kind === 'winner') return { kind: 'lead', title: s.title, text: s.text };
      if (s.kind === 'speakers') {
        const head = ['Speaker', 'Name', 'Points'].concat(s.ranks ? ['Rank'] : []).map((text) => ({ text }));
        const rows = s.rows.map((r) => [{ text: r.speaker, cls: r.side }, { text: r.name }, { text: r.pts }].concat(s.ranks ? [{ text: r.rank }] : []));
        return { kind: 'table', title: s.title, head, rows };
      }
      if (s.kind === 'flow') return { kind: 'table', title: s.title, cls: 'ps-flow', head: s.cols.map((c) => ({ text: c.label, cls: c.side })), rows: [s.cols.map((c) => ({ text: c.text, cls: c.side }))] };
      if (s.kind === 'facts') return s;
      return { kind: 'text', title: s.title, cls: s.side, text: s.text };
    });
    return { title: model.title, landscape: model.orientation === 'landscape', sections };
  }

  // 4.14 Prep used on each side, from the round's prep fields. Keyed by side ('aff', 'neg'): each format so far has
  // one prep clock per side, a team's clock (policy) or the one debater's clock (LD).
  function prepUsed(round) {
    const r = round || {};
    const total = Math.max(0, Math.round(Number(r.prepSeconds) || 0));
    const out = {};
    for (const c of F.prepClocks(F.formatOf(r))) {
      const left = Number((r.prepLeft || {})[c.id]);
      const used = Number.isFinite(left) ? Math.max(0, Math.min(total, Math.round(total - left))) : 0;
      out[c.side] = { used, total, text: c.label + ' used ' + formatClock(used) + ' of ' + formatClock(total) };
    }
    out.any = out.aff.used > 0 || out.neg.used > 0;
    return out;
  }
  // 4.14 Key moments from the Round Map: only dropped and conceded arguments, in speech order.
  function keyMoments(map, fmt) {
    const f = fmt || F.POLICY;
    const nodes = ((map && map.nodes) || []).filter((n) => n && (n.status === 'dropped' || n.status === 'conceded'));
    const at = (s) => { const i = f.flowSpeeches.indexOf(s); return i < 0 ? 99 : i; };
    return nodes.slice().sort((a, b) => at(a.speech) - at(b.speech))
      .map((n) => ({ speech: n.speech, label: n.label, status: n.status, side: speechSide(n.speech, f), text: n.speech + ': ' + n.label + ' (' + n.status + ')' }));
  }
  // 4.13 The paired summary bar under the key issues. fmt names the sides (policy-hs when not given).
  function issueTally(issues, fmt) {
    const sides = (fmt || F.POLICY).sides;
    const t = { aff: 0, even: 0, neg: 0 };
    for (const k of issues || []) if (k && t[k.ahead] != null) t[k.ahead]++;
    t.text = sides.aff.label + ' ahead on ' + t.aff + ' · Even ' + t.even + ' · ' + sides.neg.label + ' ahead on ' + t.neg;
    return t;
  }
  // "1AR", "1AR and 2NR", "1AC, 1NC and 2AC".
  function andList(items) {
    const x = (items || []).filter(Boolean);
    return x.length < 2 ? (x[0] || '') : x.slice(0, -1).join(', ') + ' and ' + x[x.length - 1];
  }
  // 4.13 "Out of date: 1AR and 2NR happened since." or '' when nothing is newer.
  function outOfDateText(through, round) {
    const newer = speechesSoFar(round).filter((id) => !(through || []).includes(id));
    return newer.length ? 'Out of date: ' + andList(newer) + ' happened since.' : '';
  }
  // 4.13 / 4.14 The verb pair: Run when nothing is saved, Update when something is.
  const runVerb = (hasSaved) => (hasSaved ? 'Update' : 'Run');
  // 4.9 (Q15) Which reading level applies: this round's choice, else the device default.
  function readingFor(roundReading, deviceReading) {
    const ok = (v) => v === 'expert' || v === 'plain';
    return ok(roundReading) ? roundReading : ok(deviceReading) ? deviceReading : 'expert';
  }
  // 4.0 A saved Decide tab from before Slice 4: 'draft' opens the Ballot.
  const decideTab = (tab) => (tab === 'draft' ? 'ballot' : tab);

  const api = { PTS_FIELDS, DRAFT_GROUPS, ptsFields, draftGroups, ballotSections, fieldLabel, fieldValue, fieldState, protection, markFields, ballotSnapshot,
    roundHasContent, insightsReady, draftPanelState, feedbackLines, outOfRangePoints, draftValue, wordDiff, reviewFromDraft,
    staleReviewCards, reviewInsertFields, applyReview, autoRefillPlan, speechEndedSince, ranksSet, moveRank,
    stepPoints, savedBallotEntry, savedBallotRow, savedBallotView, historyTable, historyColumns, decisionText, tournamentBlocks, printModel, printSheet,
    savedNotes, prepUsed, keyMoments, issueTally, andList, outOfDateText, runVerb, readingFor, decideTab };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else (root.PolicyLogicParts = root.PolicyLogicParts || {}).decide = api;
})(typeof window !== 'undefined' ? window : globalThis);
