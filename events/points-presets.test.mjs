// Why: a points range that does not match the tournament makes the judge enter invalid points.
// Tests for the "Ranks and points" presets (docs/events/LEAGUES.md, "Ready profiles for ranks with points"): each one
// loads from the published list, keeps ranks on, has the right range and step, checks its edge values, and the review
// text for a bad range no longer names a setting that does not exist. Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadEventData } from './js/data.js';
import { layerOf, stagesOf } from './js/profile-layer.js';
import { ratingScale, ratingValue, ratingError, rankRatingConflicts, customRangeError, checkBoard, startRanks } from './js/rank.js';
import { shapeChoices, setupHtml } from './js/setup-screen.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const readJson = (p) => JSON.parse(read(p));
const DATA = await loadEventData(async (p) => readJson(p));
const PUB = readJson('published.json');

const PRESETS = [
  { id: 'ranks-points-6-10', name: 'Ranks and points 6–10', min: 6, max: 10 },
  { id: 'ranks-points-1-25', name: 'Ranks and points 1–25', min: 1, max: 25 },
  { id: 'ranks-points-1-30', name: 'Ranks and points 1–30', min: 1, max: 30 },
  { id: 'ranks-points-20-30', name: 'Ranks and points 20–30', min: 20, max: 30 },
];

const ctxFor = (profile) => ({ profile, ids: ['a', 'b', 'c'], labels: { a: 'A', b: 'B', c: 'C' } });

// Why: a preset that is missing, unpublished or has the wrong range lets the judge pick rules that do not match the ballot.
test('each ranks-and-points preset is published, loads, and keeps ranks on with the right range and step', () => {
  for (const want of PRESETS) {
    assert.ok(PUB.profiles.includes('v2/' + want.id + '.v1.json'), want.id + ' is on the published list');
    const p = DATA.profiles.get(want.id);
    assert.ok(p, want.id + ' loads');
    assert.equal(p.name, want.name);
    assert.equal(layerOf(p).ranks, 'all', want.id + ': every entry is ranked');
    assert.deepEqual(stagesOf(p), ['judge', 'rank', 'review'], want.id + ': the Rank stage is there');
    assert.deepEqual(ratingScale(p), { kind: 'points', min: want.min, max: want.max, step: 1, fellBack: false }, want.id);
    assert.equal(p.rankRatingRule, false, want.id + ': points need not follow ranks');
    assert.equal(p.ratingNoTies, false, want.id);
    assert.equal(customRangeError(p), '', want.id + ': the range is valid');
  }
  // The 70–100 profile stays as it was.
  assert.deepEqual(ratingScale(DATA.profiles.get('nsda-invitational')), { kind: 'points', min: 70, max: 100, step: 1, fellBack: false });
});

// Why: if an edge value is refused or one step outside is taken, the judge copies points the tab room rejects.
test('each preset takes its edge values and refuses one step outside or a part point', () => {
  for (const want of PRESETS) {
    const s = ratingScale(DATA.profiles.get(want.id));
    for (const v of [want.min, want.max, String(want.min), String(want.max)]) {
      assert.equal(ratingValue(v, s), Number(v), want.id + ' takes ' + v);
      assert.equal(ratingError(v, s), '', want.id + ' takes ' + v);
    }
    const range = 'Use a number from ' + want.min + ' to ' + want.max + '.';
    assert.equal(ratingError(want.min - 1, s), range, want.id + ' refuses min - 1');
    assert.equal(ratingError(want.max + 1, s), range, want.id + ' refuses max + 1');
    assert.ok(Number.isNaN(ratingValue(want.min + 0.5, s)), want.id + ' refuses a half point');
    assert.equal(ratingError(want.min + 0.5, s), 'Use steps of 1 from ' + want.min + '.');
    assert.equal(ratingError('abc', s), 'Type a number from ' + want.min + ' to ' + want.max + '.');
  }
});

// Why: points need not follow ranks on these presets; a false conflict would block a correct ballot.
test('a full board on a preset passes the review, and points against ranks are not flagged', () => {
  for (const want of PRESETS) {
    const p = DATA.profiles.get(want.id);
    const ctx = ctxFor(p);
    const ranks = startRanks(ctx);
    // Rank 1 gets the lowest points: allowed, because the presets do not tie points to ranks.
    const ratings = { a: want.min, b: want.max, c: want.max };
    assert.deepEqual(checkBoard({ ranks, ratings }, ctx), [], want.id);
    assert.deepEqual(rankRatingConflicts(ranks, ratings, ctx), [], want.id);
    const out = checkBoard({ ranks, ratings: { a: want.max + 1, b: want.min, c: '' } }, ctx);
    assert.ok(out.includes('A: Use a number from ' + want.min + ' to ' + want.max + '.'), want.id + ': ' + out.join(' | '));
    assert.ok(out.includes('Give C a rating.'), want.id);
  }
});

// Why: a preset that is not in the Rules list cannot be picked, so the judge stays on the wrong range.
test('the presets show in the setup Rules list under the other ballot shapes', () => {
  const shapes = shapeChoices(DATA).map((p) => p.id);
  for (const want of PRESETS) assert.ok(shapes.includes(want.id), want.id + ' is a picker choice');
  const html = setupHtml(DATA, {});
  const other = html.slice(html.indexOf('<optgroup label="Other ballot shapes">'));
  for (const want of PRESETS) assert.ok(other.includes('>' + want.name + '</option>'), want.name);
});

// Why: a range error on a profile with no points would show the judge a problem that is not there.
test('customRangeError speaks only when the profile has a points range', () => {
  assert.equal(customRangeError(null), '');
  assert.equal(customRangeError({}), '');
  assert.equal(customRangeError({ rating: 'none' }), '');
  assert.equal(customRangeError({ rating: { words: ['Superior', 'Excellent'] } }), '');
  assert.equal(customRangeError(DATA.profiles.get('nsda-district')), '');
  assert.equal(customRangeError({ rating: { step: 1 } }), '', 'no min or max: no range to speak about');
  assert.equal(customRangeError({ rating: { min: '20', max: '30', step: 1 } }), '', 'a range written as text is still valid');
  assert.equal(customRangeError({ rating: { min: 30, max: 20, step: 1 } }), 'The lowest score must be less than the highest.');
  assert.equal(customRangeError({ rating: { min: 0, max: 101, step: 1 } }), 'Use a number from 0 to 100.');
});

// Why: a message that sends the judge to a setting that does not exist leaves them stuck mid-round.
test('the review text for a bad range is true: it names no room setting and says where rules are picked', () => {
  const bad = Object.assign({}, DATA.profiles.get('ranks-points-20-30'), { rating: { min: 30, max: 20, step: 1 } });
  const ctx = ctxFor(bad);
  const out = checkBoard({ ranks: startRanks(ctx), ratings: { a: 90, b: 80, c: 75 } }, ctx);
  const msg = out.find((m) => /points range is not valid/.test(m));
  assert.ok(msg, out.join(' | '));
  assert.doesNotMatch(msg, /room settings/i, 'no screen sets a range in room settings');
  assert.match(msg, /The lowest score must be less than the highest\./);
  assert.match(msg, /70–100 is used instead\. This room keeps its rules\./);
  assert.match(msg, /pick rules with its range under Round details\./);
  assert.match(read('js/setup-screen.js'), /Round details/, 'the fold the message names is on the setup screen');
  assert.match(read('js/setup-screen.js'), /<span>Rules<\/span><select id="setup-profile">/, 'the Rules picker is in setup');
});
