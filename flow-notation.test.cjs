const test = require('node:test');
const assert = require('node:assert/strict');
const N = require('./js/flow-notation.js');
const A = require('./logic/atomic-flow.js');
const L = require('./logic.js');
// Why: familiar shorthand must identify an argument without changing its title or inventing its meaning.
test('notation recognizes explicit prefixes and full headings from any entry source', () => {
  for (const [title, code] of [['N/L: Evidence misses plan', 'N/L'], ['NL evidence misses plan', 'N/L'], ['N/U already happening', 'N/U'], ['Non-unique: Existing cuts', 'N/U'], ['Uniqueness: Economy growing', 'U'], ['Inherency: Legal barrier', 'Inh'], ['Impact: Food prices', '!'], ['S recharge works', 'S'], ['A12: Food prices', 'A12'], ['Advantage 2: Water', 'A2'], ['CP: States', 'CP'], ['DA: Spending', 'DA'], ['T: Water', 'T'], ['K: Security', 'K']]) {
    for (const source of ['manual', 'document', 'transcript', 'legacyAI']) {
      const entry = {title, source}; const before = JSON.stringify(entry);
      assert.equal(N.describe(entry)?.code, code, title);
      assert.equal(JSON.stringify(entry), before);
    }
  }
});
// Why: ambiguous text and silence must never become a false debate claim.
test('ordinary prose and ambiguous I stay unclassified', () => {
  for (const title of ['I think this is wrong', 'Uniqueness evidence is weak', 'They dropped this', 'This turns the case', '/U answers', 'Impactful policy', 'States solve']) assert.equal(N.infer(title, 'Case'), '');
  assert.equal(N.infer('I: Barrier'), '');
  assert.equal(N.infer('I: Barrier', 'Case'), 'Inh');
  assert.equal(N.infer('I: Collapse', 'Spending DA'), '!');
  assert.equal(N.infer('I: Collapse', 'Case impact'), '');
});
// Why: clearing or correcting a label must remain authoritative through later title changes.
test('manual choice and explicit no-label beat inference', () => {
  assert.equal(N.describe({title:'U: Jobs', notation:'N/U'}).code, 'N/U');
  assert.equal(N.describe({title:'U: Jobs', notation:''}), null);
  assert.equal(N.describe({title:'U: Jobs', notation:'<script>'}), null);
});
// Why: extension must carry the chosen argument role without copying read confirmation.
test('extension preserves a manual label including an explicit clearing', () => {
  for (const notation of ['N/L', '']) {
    const round = {flows:[{name:"Case",cells:{}}]}; const f = A.migrate(round); const g = f.sheets[0].groups[0];
    const e = A.addItem(f,g,'1AC',{title:'No evidence'}); e.notation = notation; A.setStatus(e,'read');
    const extension = A.moveItem(f,e,g,'2AC',undefined,'extend',L.getFormat('policy-hs'));
    assert.equal(extension.notation, notation); assert.equal(extension.status,'unconfirmed');
  }
});
