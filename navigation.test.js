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
