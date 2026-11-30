// Realistic saved data for the screen density check (density.browser-test.mjs): one busy day of rounds, the same
// shape the app saves. Pure: it returns the localStorage values and the screens to open; the test writes them.
import { createRoom } from './js/room.js';
import { dayOf } from './js/rooms.js';
import { makeDay, makeCard, cardForRound } from './js/cards.js';
import { ROOMS_KEY, DAYS_KEY, CARDS_KEY } from './js/store.js';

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
  const hi = DATA.events.get('hi'), di = DATA.events.get('di'), oo = DATA.events.get('oo');
  const district = DATA.profiles.get('nsda-district'), rateOnly = DATA.profiles.get('rate-only');
  const tournament = 'Example Invitational';
  // Today's rounds stay on today even just after midnight, so My day counts the same at any hour.
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const ago = (ms) => Math.max(midnight + 1000, now - ms);

  // The prepared-event room: 6 speakers, 3 done with comments, the 4th up now.
  const room = createRoom({ event: hi, profile: district, entries: entries(6), tournament, round: 'Round 2', now: ago(40 * MIN), makeId });
  room.entries = room.entries.map((e, i) => (i < 3 ? spoke(e, 560 + i * 20, 'Clear opening. Strong character work in the middle section.') : e));
  room.current = room.entries[3].id;

  // A Rate-only room: every speaker done, two rated.
  const rate = createRoom({ event: oo, profile: rateOnly, entries: entries(5), tournament, round: 'Round 1', now: ago(3 * 60 * MIN), makeId });
  rate.entries = rate.entries.map((e, i) => Object.assign(spoke(e, 540 + i * 10, 'Good structure.'), i < 2 ? { rating: 8 - i } : {}));

  // A round at Review: every speaker done and ranked.
  const review = createRoom({ event: di, profile: district, entries: entries(6), tournament, round: 'Round 1', now: ago(2 * 60 * MIN), makeId });
  review.entries = review.entries.map((e, i) => Object.assign(spoke(e, 580 + i * 5, 'Thoughtful cutting; work on pacing.'), { rank: String(i + 1) }));
  review.state = 'ranking';
  review.reasonForRank = 'The top two held the room from start to finish.';

  // Older rounds for History.
  const older = [1, 2].map((d) => {
    const r = createRoom({ event: hi, profile: district, entries: entries(6), tournament: 'Example Classic', round: 'Round ' + d, now: now - (7 + d) * 24 * 60 * MIN, makeId });
    r.entries = r.entries.map((e, i) => Object.assign(spoke(e, 570, 'Done.'), { rank: String(i + 1) }));
    r.state = 'done';
    return r;
  });

  const day = Object.assign(makeDay({ date: dayOf(now), now: ago(4 * 60 * MIN), makeId }), { tournament });
  const cards = [rate, review, room].map((r) => cardForRound(r, day, now, makeId));
  cards.push(makeCard({ day, event: hi, tournament, round: 'Round 3', flight: '', level: 'prelim', roomLabel: '214', now, makeId }));

  const rounds = [rate, review, room, ...older];
  return {
    storage: { [ROOMS_KEY]: rounds, [DAYS_KEY]: [day], [CARDS_KEY]: cards },
    rounds: cards.length,
    screens: [
      { name: 'myday', hash: '#/', ready: '#screen h1, #screen h2' },
      { name: 'room', hash: '#/round/' + room.id + '/judge', ready: '#timer-card' },
      { name: 'rate', hash: '#/round/' + rate.id + '/rank', ready: '.rate-row' },
      { name: 'review', hash: '#/round/' + review.id + '/review', ready: '#screen h1, #screen h2' },
      { name: 'settings', hash: '#/settings', ready: '#screen h1, #screen h2' },
      { name: 'setup', hash: '#/new', ready: '#setup-paste' },
      { name: 'history', hash: '#/history', ready: '#screen h1, #screen h2' },
      { name: 'picker', hash: '#/pick', ready: '#screen h1, #screen h2' },
    ],
  };
}
