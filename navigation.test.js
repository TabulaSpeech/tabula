const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('./logic.js');

// Why: account work must offer an exact return without sending staging users into a production account.
test('account navigation keeps the app route and environment', () => {
  const here = 'https://debate.tabulaspeech.dev/?program=school123#round';
  const links = L.accountLinks(here);
  assert.equal(new URL(links.profile).origin, 'https://my.tabulaspeech.dev');
  assert.equal(new URL(links.profile).searchParams.get('back'), here);
  assert.equal(new URL(links.signin).searchParams.get('return'), here);
  assert.equal(links.events, 'https://events.tabulaspeech.dev/');
  assert.equal(new URL(L.accountLinks('https://evil.example/').home).search, '');
  assert.equal(new URL(L.accountLinks('https://user:pw@debate.tabulaspeech.com/').home).search, '');
});
// Why: a Home launch must use the chosen school only for a new round, without changing a saved round or trusting an unknown school.
test('Home school and personal launches apply at a new-round boundary', () => {
  const vm = require('node:vm');
  const fs = require('node:fs');
  const source = fs.readFileSync(require.resolve('./js/judging.js'), 'utf8').split('function renderJudging()')[0];
  const profile = { programs: [{ id: 'school_123', name: 'School' }, { id: 'school_456', name: 'Other' }] };
  function page(program, saved) {
    const values = new Map([['tabula.judgingFor.v1', 'school_456']]);
    const ctx = { L, URL, location: { href: 'https://debate.tabulaspeech.dev/?program=' + program }, history: { replaceState(_s, _t, url) { ctx.location.href = url; } }, storedRound: saved ? { id: 'saved' } : null, R: { id: saved ? 'saved' : 'fresh', programId: 'school_456' }, store: { get(k, fallback) { return values.has(k) ? values.get(k) : fallback; }, set(k, value) { values.set(k, value); } } };
    vm.createContext(ctx); vm.runInContext(source, ctx);
    return ctx;
  }
  const existing = page('school_123', true);
  existing.syncJudging(profile);
  assert.equal(existing.R.programId, 'school_456');
  const next = { id: 'next', programId: null };
  assert.equal(existing.applyLaunchJudging(next, profile), true);
  assert.equal(next.programId, 'school_123');
  assert.equal(new URL(existing.location.href).searchParams.has('program'), false);
  const personal = page('none', true);
  personal.syncJudging(profile);
  assert.equal(personal.R.programId, 'school_456');
  const own = { id: 'own', programId: 'school_456' };
  assert.equal(personal.applyLaunchJudging(own, profile), true);
  assert.equal(own.programId, null);
  const fresh = page('school_123', false);
  fresh.syncJudging(profile);
  assert.equal(fresh.R.programId, 'school_123');
  const invalid = page('school_removed', false);
  assert.equal(invalid.applyLaunchJudging(invalid.R, profile), false);
  assert.equal(invalid.R.programId, 'school_456');
});
// Why: the Home link note must speak only when the judge can choose and the round does not already use the link's choice, in plain words.
test('the Home link note text shows only when there is a choice to make', () => {
  const profile = { programs: [{ id: 'school_123', name: 'School' }] };
  const text = (program, round, who = profile) => L.launchJudgingNote(program, who, round);
  assert.equal(text(null, { programId: null }), '', 'no Home link, no note');
  assert.equal(text('school_123', { programId: null }, null), '');
  assert.equal(text('school_123', { programId: null }, { programs: [] }), '');
  assert.equal(text('school_123', { programId: 'school_123' }), '');
  assert.equal(text('none', { programId: null }), '');
  assert.equal(text('school_123', { programId: null }), 'You chose School on Home. To use it for this round, select it in "Judging for". A new round uses it too.');
  // CHANGED: programKnown says that "Just me" was chosen (was: { programId: null, run: {} }, which now means "not known yet").
  assert.equal(text('school_123', { programId: null, run: {} }), 'You chose School on Home. To use it for this round, select it in "Judging for". A new round uses it too.', 'not known yet: the choice is still open');
  assert.equal(text('school_123', { programId: null, programKnown: true, run: {} }), 'You chose School on Home. A new round uses it. This round does not change.');
  assert.equal(text('none', { programId: 'school_123', timeLeft: { x: 1 } }), 'You chose Just me on Home. A new round uses it. This round does not change.');
  assert.equal(text('none', { programId: 'school_123' }), 'You chose Just me on Home. To use it for this round, select it in "Judging for". A new round uses it too.');
  assert.equal(text('school_gone', { programId: null }), 'The school you chose on Home is not on this account.');
  const html = require('node:fs').readFileSync(require.resolve('./index.html'), 'utf8');
  assert.equal(html.match(/data-judging-row[\s\S]*?<\/div>/g).filter((row) => row.includes('data-judging-launch')).length, 2, 'the note sits under both "Judging for" pickers');
});
// Why: applyLaunchJudging and the note must read a Home link the same way; one rule in L keeps them from drifting.
test('launchJudging: "none" is "Just me", a school on the account is used, any other school is not', () => {
  const profile = { programs: [{ id: 'school_123', name: 'School' }] };
  assert.deepEqual(L.launchJudging('none', profile), { wanted: null, valid: true });
  assert.deepEqual(L.launchJudging('none', null), { wanted: null, valid: true });
  assert.deepEqual(L.launchJudging('school_123', profile), { wanted: 'school_123', valid: true });
  assert.deepEqual(L.launchJudging('school_gone', profile), { wanted: null, valid: false });
  assert.deepEqual(L.launchJudging('school_123', null), { wanted: null, valid: false }, 'signed out');
});
