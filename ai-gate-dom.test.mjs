// The AI gate on the page, per fixture record (platform phase 1B, per the server's plan).
// It builds the page tree from index.html, takes the words the gate writes to <html data-ai-off>, and works out what
// the CSS in index.html leaves visible (the "CSS hides each gate word" check in ai-gate.test.mjs keeps the two equal).
// Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
const { parseHtml, walk, byId, ancestorsAndSelf } = require('./test-html.js');
const L = require('./logic.js');
const HTML = read('index.html');
const ROOT = parseHtml(HTML);
// The server API's contract file (made by the real resolver): fixtures.<name> = { note, record }.
const FIX = Object.fromEntries(Object.entries(JSON.parse(read('fixtures/platform-v2.json')).fixtures).map(([k, v]) => [k, v.record]));
const NOW = 1795300000000;
const P = FIX['judge-self'].subject.programId;

// CHANGED: a record opens the gate only when the server gave it now, so each case here says live: true.
// The gate for a fixture: the round judges for the fixture's school, as ?caps=<fixture> does on the page.
const gateOf = (name, over) => {
  const record = L.parseCaps(FIX[name]);
  return L.gateFor(Object.assign({ record, live: true, programId: record.subject.programId, now: NOW }, over));
};
// What the CSS hides: a node with data-ai whose word is off, or data-ai-setup when setup (or, for invites, invite) is off.
function hiddenBy(node, off) {
  return ancestorsAndSelf(node).some((n) => (n.attrs['data-ai'] != null && off.includes(n.attrs['data-ai']))
    || ('data-ai-setup' in n.attrs && (off.includes('setup') || (n.attrs['data-ai-setup'] === 'invite' && off.includes('invite')))));
}
const visible = (id, off) => !hiddenBy(byId(ROOT, id), off);
const gatedNodes = () => [...walk(ROOT)].filter((n) => 'data-ai' in n.attrs || 'data-ai-setup' in n.attrs);
const AI_IDS = ['tab-eval', 'insights', 'eval-go', 'lens-go', 'impact-go', 'map-go', 'draft-open', 'draft-panel', 'rec-on', 'tr-toggle', 'tr-drawer', 'audio-card', 'live-flow', 'writing-settings', 'cv-rec-on'];

for (const name of ['coach-hidden', 'student-judge-off', 'student-clerk-no-pool', 'managed-expired']) {
  // Why: for a hidden role nothing about AI may show and nothing may call out (R1, R4); one leftover control is a taunt
  // to a student, and one call spends the school's money on a tool it turned off.
  test(`${name}: no [data-ai] or [data-ai-setup] node is visible, and can() is false for every feature`, () => {
    const g = gateOf(name), off = L.offTokens(g, false);
    for (const n of gatedNodes()) assert.ok(hiddenBy(n, off), (n.attrs.id || n.tag) + ' is visible');
    for (const f of L.APP_FEATURES) assert.equal(L.canUse(g, f), false, f);
    assert.equal(L.showSetupFor(g, false), false);
    assert.equal(L.insightsMode({ allowed: L.canUse(g, 'liveEval'), setup: L.showSetupFor(g, false), aiReady: false }), 'none');
  });
}

// Why: a judge who pays with their own key and has none yet must see the Connect AI card, or they can never turn AI on.
test('judge-self with no key: #conn-card is visible, and so is the AI', () => {
  const off = L.offTokens(gateOf('judge-self'), false);
  assert.ok(visible('conn-card', off));
  assert.ok(visible('ins-cta', off), 'the Insights invite');
  for (const id of AI_IDS) assert.ok(visible(id, off), id);
});

// Why: when the school pays, the AI controls must show and the key card must not; a key card there asks the judge to pay twice.
test('judge-pool: the AI controls are visible and #conn-card is not', () => {
  const g = gateOf('judge-pool'), off = L.offTokens(g, false);
  for (const id of AI_IDS) assert.ok(visible(id, off), id);
  for (const id of ['conn-card', 'sub-box', 'ins-cta']) assert.ok(!visible(id, off), id);
  // CHANGED: 'backup-keys' left this list: its row shows only when a key is stored (js/settings.js), so a stored key can go in a backup.
  // Known gap until the hosted AI caller exists (PLAN.md §10): school-paid AI has no engine on the device yet, so with
  // no own key Insights has nothing to run and folds to 'none' instead of a Connect AI edge.
  assert.equal(L.insightsMode({ allowed: true, setup: L.showSetupFor(g, false), aiReady: false }), 'none');
});

// Why: a managed account has no picker, so its own round must follow its school's record: AI the school allows
// (here, own AI for a managed coach) must show with its key card; hiding it would take tools the school gave.
test('managed-allowed: the allowed AI and its key card show in the account\'s own round', () => {
  const off = L.offTokens(L.gateFor({ record: L.parseCaps(FIX['managed-allowed']), live: true, programId: null, now: NOW }), false);
  for (const id of AI_IDS) assert.ok(visible(id, off), id);
  assert.ok(visible('conn-card', off));
});

// Why: a managed record that allows only some tools must show those and remove the rest.
test('a managed record with some tools: only those show, and no key card', () => {
  const record = L.parseCaps({ ...FIX['managed-allowed'], features: { aiFlow: { payer: 'program' }, transcription: { payer: 'program' } }, aiSetup: false });
  const off = L.offTokens(L.gateFor({ record, live: true, programId: null, now: NOW }), false);
  for (const id of ['rec-on', 'tr-toggle', 'live-flow']) assert.ok(visible(id, off), id);
  for (const id of ['tab-eval', 'insights', 'lens-go', 'draft-open', 'conn-card', 'ins-cta']) assert.ok(!visible(id, off), id);
});

// Why: the gate fails closed. A device with no answer from the server must show no AI, whoever the person is.
// CHANGED: a judge with no record is off too (was: only a coach, admin or student; a judge kept their own AI).
test('no answer from the server: all AI is hidden, in a school round and in an own round', () => {
  for (const programId of [P, null]) {
    const off = L.offTokens(L.gateFor({ record: null, live: true, programId, now: NOW }), false);
    for (const n of gatedNodes()) assert.ok(hiddenBy(n, off), (n.attrs.id || n.tag) + ' is visible');
  }
});

// Why: R2 and R5. With all AI off the page must close the gaps: the flow takes the full width at 1366x768, Decide keeps
// more than one tab (or none), and no card is left empty.
test('coach-hidden at 1366x768: full-width grid, no lone tab, no empty card', () => {
  const off = L.offTokens(gateOf('coach-hidden'), false);
  // 1366 px is in the 820-1439 px band, where #workspace sets its own columns.
  const band = HTML.slice(HTML.indexOf('@media (min-width: 820px) and (max-width: 1439.98px)'));
  assert.match(band.slice(0, band.indexOf('\n  }')), /#workspace\.ins-none \{ grid-template-columns: minmax\(0, 1fr\); \}/);
  // Insights mode 'none' also comes from "allowed but no invite may show", so the pane hides by the mode, not only by data-ai.
  assert.ok(HTML.includes('.workspace.ins-none .pane-right { display: none !important; }'));
  const tabs = byId(ROOT, 'subnav').children.filter((b) => !hiddenBy(b, off));
  assert.ok(tabs.length !== 1, 'Decide has ' + tabs.length + ' tab');
  for (const n of walk(ROOT)) {
    if (!(n.attrs.class || '').split(/\s+/).includes('card') || hiddenBy(n, off)) continue;
    const kids = n.children.filter((c) => !/^h[1-6]$/.test(c.tag) && !hiddenBy(c, off));
    assert.ok(kids.length > 0, (n.attrs.id || 'a card') + ' is left with only its heading');
  }
});

// Why: assets/caps-boot.js draws the gate before the first paint. It cannot know the server's answer yet, so whatever is
// saved on the device or written in the address, the page must start with no AI on it.
// CHANGED: the first paint is always "all off" (was: drawn from the saved record, settings and keys; '' for a solo judge
// with the switch on, 'invite' with a key).
test('caps-boot.js always starts with all AI off, whatever is saved or in the address', () => {
  const run = (store, search = '', demo = null) => {
    const attrs = {};
    const get = (k) => (k in store ? store[k] : null);
    const win = { TabulaDemo: demo, location: { search, hostname: 'localhost' }, URLSearchParams, localStorage: { getItem: get }, sessionStorage: { getItem: get }, document: { documentElement: { setAttribute: (k, v) => { attrs[k] = v; } } } };
    win.window = win;
    vm.createContext(win);
    // The page's <head> order: the shared gate (core/policy.js), then logic/caps.js, then caps-boot.js.
    vm.runInContext(read('core/policy.js'), win);
    vm.runInContext(read('logic/caps.js'), win);
    vm.runInContext(read('assets/caps-boot.js'), win);
    return attrs['data-ai-off'];
  };
  const ALL_OFF = [...L.APP_FEATURES, 'any', 'setup', 'invite', 'offer', 'transcript'].join(' ');
  const fresh = { ...FIX['judge-self'], expiresAt: Date.now() + 86400000 };
  const stores = {
    'a first start': {},
    'a saved record that allows all AI, with the switch on and a key': {
      'policyJudge.settings.v1': JSON.stringify({ aiTools: true, aiTicks: { liveEval: true, lens: true, impact: true, map: true } }),
      'tabula.caps.v2': JSON.stringify(fresh), 'policyJudge.round.v1': JSON.stringify({ programId: P }), 'policyJudge.keys.v1': JSON.stringify({ openai: 'sk-x' }) },
    'a broken saved record': { 'policyJudge.settings.v1': JSON.stringify({ aiTools: true }), 'tabula.caps.v2': '{broken' },
  };
  for (const [name, store] of Object.entries(stores)) for (const search of ['', '?ai=on', '?ai=off', '?caps=solo']) assert.equal(run(store, search), ALL_OFF, name + ' ' + search);
  assert.equal(run({}, '?demo=policy', { param: 'policy' }), undefined, 'the local demo page draws its own sample tools');
});
