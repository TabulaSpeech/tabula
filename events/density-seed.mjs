// Realistic saved data for the screen density check (density.browser-test.mjs): one busy day of rounds, the same
// shape the app saves. Pure: it returns the localStorage values and the screens to open; the test writes them.
import { createRoom } from './js/room.js';
import { dayOf } from './js/rooms.js';
import { makeDay, makeCard, cardForRound } from './js/cards.js';
import { ROOMS_KEY, DAYS_KEY, CARDS_KEY } from './js/store.js';
import { createChamber, newSession } from './congress/chamber.js';
import { startSpeech, endSpeech } from './congress/speech.js';
import { congressProfile } from './congress/profiles.js';
import { CONGRESS_KEY } from './congress/store.js';
import { createPracticeStore, PRACTICE_KEY } from './practice/practice-api.js';

const MIN = 60000;
const SPEAKERS = [
  ['A12', 'Example Speaker One', 'A Quiet Room'], ['B07', 'Example Speaker Two', 'Paper Boats'],
  ['C31', 'Example Speaker Three', 'The Long Table'], ['D04', 'Example Speaker Four', 'Night Shift'],
  ['E19', 'Example Speaker Five', 'Small Hours'], ['F22', 'Example Speaker Six', 'Field Notes'],
];
const entries = (n) => SPEAKERS.slice(0, n).map(([code, name, title]) => ({ code, name, title }));
const spoke = (e, sec, notes) => Object.assign({}, e, { status: 'done', notes, timing: Object.assign({}, e.timing, { usedMs: sec * 1000 }) });

export function densitySeed(DATA, now) {
  let n = 0;
  const makeId = (prefix) => prefix + 'dens' + (++n);
  const hi = DATA.events.get('hi'), di = DATA.events.get('di'), oo = DATA.events.get('oo'), pcc = DATA.events.get('pcc');
  const district = DATA.profiles.get('nsda-district'), rateOnly = DATA.profiles.get('rate-only');
  const tournament = 'Example Invitational';
  // The test fixes the page clock at noon, so every "today" round below stays on today.
  const ago = (ms) => now - ms;

  // The prepared-event room: 6 speakers, 3 done with comments, the 4th up now.
  const room = createRoom({ event: hi, profile: district, entries: entries(6), tournament, round: 'Round 2', now: ago(40 * MIN), makeId });
  room.entries = room.entries.map((e, i) => (i < 3 ? spoke(e, 560 + i * 20, 'Clear opening. Strong character work in the middle section.') : e));
  room.current = room.entries[3].id;
  room.updatedAt = ago(5 * MIN);

  // A Rate-only room: every speaker done, two rated.
  const rate = createRoom({ event: oo, profile: rateOnly, entries: entries(5), tournament, round: 'Round 1', now: ago(3 * 60 * MIN), makeId });
  rate.entries = rate.entries.map((e, i) => Object.assign(spoke(e, 540 + i * 10, 'Good structure.'), i < 2 ? { rating: 8 - i } : {}));
  rate.updatedAt = ago(2 * 60 * MIN);

  // A round at Review: every speaker done and ranked.
  const review = createRoom({ event: di, profile: district, entries: entries(6), tournament, round: 'Round 1', now: ago(2 * 60 * MIN), makeId });
  review.entries = review.entries.map((e, i) => Object.assign(spoke(e, 580 + i * 5, 'Thoughtful cutting; work on pacing.'), { rank: String(i + 1) }));
  review.state = 'ranking';
  review.orderSet = true; // the judge kept the speaking order
  review.reasonForRank = 'The top two held the room from start to finish.';
  review.updatedAt = ago(60 * MIN);

  // Older rounds for History.
  const older = [1, 2].map((d) => {
    const r = createRoom({ event: hi, profile: district, entries: entries(6), tournament: 'Example Classic', round: 'Round ' + d, now: now - (7 + d) * 24 * 60 * MIN, makeId });
    r.entries = r.entries.map((e, i) => Object.assign(spoke(e, 570, 'Done.'), { rank: String(i + 1) }));
    r.state = 'done';
    r.ranksCopiedAt = r.updatedAt = r.createdAt + 60 * MIN;
    return r;
  });

  // A two-run room (Pro Con Challenge, events/defs/v2): 4 speakers, the 1st done with both runs, the 2nd up now. Dated last week, so My day shows the same rounds as before; History lists it.
  const twoRun = createRoom({ event: pcc, profile: district, entries: entries(4), tournament: 'Example Classic', round: 'Round 3', now: now - 7 * 24 * 60 * MIN, makeId });
  const runAt = twoRun.createdAt + 10 * MIN;
  twoRun.entries = twoRun.entries.map((e, i) => {
    if (i === 0) return Object.assign(spoke(e, 600, 'Both sides argued with care.'), { topic: 'Example topic one', runs: [{ side: 'pro', startedAt: runAt, ms: 300000 }, { side: 'con', startedAt: runAt + 300000, ms: 300000 }] });
    if (i === 1) return Object.assign({}, e, { topic: 'Example topic two' });
    return e;
  });
  twoRun.current = twoRun.entries[1].id;
  twoRun.updatedAt = twoRun.createdAt + 25 * MIN;

  // An Impromptu room (prep in the room on a shared limit): 4 speakers, the 1st done, the 2nd up now with prep stopped
  // at 1:30. Dated last week, so My day shows the same rounds as before; History lists it.
  const imp = DATA.events.get('imp');
  const prepRoom = createRoom({ event: imp, profile: district, entries: entries(4), tournament: 'Example Classic', round: 'Round 4', now: now - 7 * 24 * 60 * MIN, makeId });
  prepRoom.entries = prepRoom.entries.map((e, i) => {
    if (i === 0) return Object.assign(spoke(e, 300, 'Clear structure from a short prep.'), { timing: Object.assign({}, e.timing, { usedMs: 300000, prepMs: 60000 }) });
    if (i === 1) return Object.assign({}, e, { status: 'speaking', timing: Object.assign({}, e.timing, { prepMs: 90000 }) });
    return e;
  });
  prepRoom.current = prepRoom.entries[1].id;
  prepRoom.updatedAt = prepRoom.createdAt + 20 * MIN;

  // A Congress chamber (its own key, never rooms.v1): 12 legislators, session 1 with 3 speeches. Last week too.
  const cgAt = now - 7 * 24 * 60 * MIN;
  const chamberCodes = Array.from({ length: 12 }, (_, i) => ({ code: String(1001 + i), name: '' }));
  let chamber = createChamber({ entries: chamberCodes, docket: ['A Bill to Fund Rail', 'A Resolution on Parks'], house: 'house', profile: congressProfile('nsda-district'), tournament: 'Example Classic', roomLabel: '118', now: cgAt, makeId });
  let session;
  ({ chamber, session } = newSession(chamber, [], { now: cgAt, makeId }));
  for (let i = 0; i < 3; i++) session = endSpeech(startSpeech(session, chamber.legislators[i].id, { now: cgAt + i * 5 * MIN, makeId }), cgAt + i * 5 * MIN + 180000);

  const day = Object.assign(makeDay({ date: dayOf(now), now: ago(4 * 60 * MIN), makeId }), { tournament });
  const cards = [rate, review, room].map((r) => cardForRound(r, day, now, makeId));
  cards.push(makeCard({ day, event: hi, tournament, round: 'Round 3', flight: '', level: 'prelim', roomLabel: '214', now, makeId }));

  const rounds = [rate, review, room, ...older, twoRun, prepRoom];
  // Practice on your own: two pieces and 5 runs last week, no draft (the store over a plain memory store, nav null, so
  // no keep-data ask is written).
  const practiceMem = new Map();
  let practiceAt = ago(9 * 24 * 60 * MIN);
  const practice = createPracticeStore({ get: (k, f) => (practiceMem.has(k) ? structuredClone(practiceMem.get(k)) : f), set: (k, v) => { practiceMem.set(k, structuredClone(v)); return true; }, del: (k) => practiceMem.delete(k) }, { now: () => practiceAt, nav: null });
  const quiet = practice.addPiece({ label: 'A Quiet Room', event: 'hi', partnerCode: '', versionLabel: 'Starting cut' });
  practiceAt += 24 * 60 * MIN;
  const secondCut = practice.addVersion(quiet.id, { label: 'Second cut' });
  practice.setFinal(quiet.id, secondCut.id);
  const boats = practice.addPiece({ label: 'Paper Boats', event: 'duo', partnerCode: 'B07', versionLabel: 'First version' });
  for (let i = 0; i < 5; i++) {
    const p = practice.piece(i % 2 ? boats.id : quiet.id);
    const at = ago((7 - i % 3) * 24 * 60 * MIN + i * 60 * MIN);
    const dur = (560 + i * 13) * 1000;
    practice.saveRun({ event: p.event, pieceId: p.id, versionId: p.currentVersionId, startedAt: at, endedAt: at + dur, durationMs: dur, prepMs: null, firstLabel: '', marks: [{ atMs: 150000, label: '' }, { atMs: 330000, label: '' }], note: '', customLimit: null });
  }
  return {
    storage: { [ROOMS_KEY]: rounds, [DAYS_KEY]: [day], [CARDS_KEY]: cards, [CONGRESS_KEY]: { v: 1, chambers: [chamber], sessions: [session], prefs: {} }, [PRACTICE_KEY]: practiceMem.get(PRACTICE_KEY) },
    rounds: cards.length,
    // ready: an element only that screen draws, so a round that fails to open (the app falls back to My day) is
    // never measured under the wrong name. speakers: the speaker chips the screen shows (the room and Review budgets
    // grow with them).
    screens: [
      { name: 'myday', hash: '#/', ready: '#md-start' },
      { name: 'room', hash: '#/round/' + room.id + '/judge', ready: '#timer-card', speakers: room.entries.length },
      { name: 'rate', hash: '#/round/' + rate.id + '/rank', ready: '.rate-row' },
      { name: 'review', hash: '#/round/' + review.id + '/review', ready: '#review-status', speakers: review.entries.length },
      // Settings is a root page and four pages one tap in; the root row for About is drawn only on the root.
      { name: 'settings', hash: '#/settings', ready: '#set-go-about' },
      { name: 'settings-timer', hash: '#/settings/timer', ready: '#set-due' },
      { name: 'settings-rounds', hash: '#/settings/rounds', ready: '#set-backup-now' },
      { name: 'settings-ai', hash: '#/settings/ai', ready: '#set-edit-default' },
      { name: 'settings-about', hash: '#/settings/about', ready: '#set-release' },
      { name: 'setup', hash: '#/new', ready: '#setup-paste' },
      { name: 'setup-card', hash: '#/start/' + cards[3].id, ready: '#setup-paste' },
      { name: 'history', hash: '#/history', ready: '#hist-table' },
      { name: 'picker', hash: '#/pick', ready: '.pk-pick' },
      // The two-run and prep rooms have budgets (2026-11-30); the Congress log has none yet.
      { name: 'room-pcc', hash: '#/round/' + twoRun.id + '/judge', ready: '#runs', speakers: twoRun.entries.length },
      { name: 'room-imp', hash: '#/round/' + prepRoom.id + '/judge', ready: '#timer-card', speakers: prepRoom.entries.length },
      { name: 'congress', hash: '#/round/' + session.id + '/log', ready: '.cg-screen', speakers: chamber.legislators.length },
      { name: 'congress-setup', hash: '#/chamber/new', ready: '#cg-setup' },
      // Practice on your own (events/practice/).
      { name: 'practice', hash: '#/practice', ready: '#pr-start' },
      { name: 'practice-room', hash: '#/practice/hi', ready: '#pr-timer' },
      { name: 'practice-runs', hash: '#/practice/runs', ready: '#pr-runs' },
      { name: 'practice-pieces', hash: '#/practice/pieces', ready: '#pr-pieces' },
      { name: 'practice-piece', hash: '#/practice/pieces/' + quiet.id, ready: '#pr-versions' },
    ],
  };
}

// Control budgets per screen on first paint. A budget compares to the `screen` column: every control on the page
// (swipe-away controls included) minus the shared app header, which is the same on every screen and judged on its own.
// REPORT-ONLY until the cleanup lands: the test prints them beside the measured counts and never fails on them.
// The owner turns them into a gate later.
//   Room (prepared event, mid-round) 15, plus 1 for each speaker chip (the seed room has 6: 15 + 6 = 21);
//   Rate 12; Review 6, plus 2 for each speaker (the seed has 6: 6 + 2 x 6 = 18); Settings 8, and 8 on each
//   Settings page; Setup 8, from #/new and from a ballot card (#/start/<card>);
//   My day 10, plus 2 for each round after the first on the day (the seed has 4 rounds, one not started: 10 + 2 x 3
//   = 16); the two-run room 17 and the prep room 17, each plus 1 for each speaker chip (the seed rooms have 4).
//   History, the picker and the Congress log have no budget yet.
export const BUDGETS = Object.freeze({
  room: Object.freeze({ base: 15, perSpeaker: 1 }), rate: 12, review: Object.freeze({ base: 6, perSpeaker: 2 }), settings: 8, setup: 8,
  'settings-timer': 8, 'settings-rounds': 8, 'settings-ai': 8, 'settings-about': 8,
  'setup-card': 8,
  myday: Object.freeze({ base: 10, perExtraRound: 2 }),
  'room-pcc': Object.freeze({ base: 17, perSpeaker: 1 }), 'room-imp': Object.freeze({ base: 17, perSpeaker: 1 }),
  'congress-setup': 9, // Congress setup: the back link plus 8 form controls (the rules sit in one closed fold).
  practice: 6, 'practice-room': 6, 'practice-runs': 10, 'practice-pieces': 8, 'practice-piece': 8, // Practice on your own
});
// screen: a seed screen ({ name, speakers? }); rounds: the rounds on the day (My day).
export function budgetFor(screen, rounds) {
  const b = BUDGETS[screen.name];
  if (b == null) return null;
  if (typeof b === 'number') return b;
  if ('perExtraRound' in b) return b.base + b.perExtraRound * Math.max(0, rounds - 1);
  return b.base + b.perSpeaker * (screen.speakers || 0);
}

// A team round opened with a code (events/js/round-code.js), for its own report-only check in
// round-code.browser-test.mjs: 'review-team' (4 entries, 1 no show) and the same room as a plain room. owner: the
// session mark the page will read. Fictional data only.
export function roundCodeSeed(DATA, now, owner) {
  let n = 0;
  const makeId = (prefix) => prefix + 'rcs' + (++n);
  const oo = DATA.events.get('oo'), district = DATA.profiles.get('nsda-district');
  const make = () => {
    const r = createRoom({ event: oo, profile: district, entries: [1, 2, 3, 4].map((k) => ({ code: String(k), name: 'Example Student ' + k })), round: 'Practice round', now: now - 30 * MIN, makeId });
    r.entries = r.entries.map((e, i) => (i === 2 ? Object.assign({}, e, { status: 'noShow' }) : Object.assign(spoke(e, 480, 'Clear structure; slow the close.'), { rank: String(i < 2 ? i + 1 : 3) })));
    r.state = 'ranking';
    r.orderSet = true;
    return r;
  };
  const plain = make(), team = make();
  team.teamRound = { roundId: 'round-dens-0001', programId: 'team-dens-0001', event: 'oo', at: now - 30 * MIN, owner,
    map: Object.fromEntries(team.entries.map((e) => [e.id, Number(e.code)])), count: { n: 3, of: 3 } };
  return { rooms: [plain, team], plain, team,
    screens: [
      { name: 'review-plain', hash: '#/round/' + plain.id + '/review', ready: '#review-status' },
      { name: 'review-team', hash: '#/round/' + team.id + '/review', ready: '#review-status' },
    ] };
}
