// WHY: the "AI tools" switch, its four ticks and Transcribe start off, so a first start shows no AI until the person turns it on.
// These run the real gate rules (logic/caps.js, logic/rules.js), the real boot file (assets/caps-boot.js) and the real
// preferences code (js/preferences.js) with stubs, against the real page tree (index.html).
// Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import * as preferences from './core/ai-preferences.js';

const require = createRequire(import.meta.url);
const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');
const { parseHtml, byId, ancestorsAndSelf } = require('./test-html.js');
const L = require('./logic.js');
const HTML = read('index.html');
const ROOT = parseHtml(HTML);
const FIX = Object.fromEntries(Object.entries(JSON.parse(read('fixtures/platform-v2.json')).fixtures).map(([k, v]) => [k, v.record]));
const NOW = Date.now();
const SETTINGS = L.STORE_KEYS.settings;
const ALL_OFF = [...L.APP_FEATURES, 'any', 'setup', 'invite', 'offer', 'transcript'];
const TOOLS = Object.keys(L.AI_TOOLS);
const ticks = (on) => Object.fromEntries(TOOLS.map((t) => [t, on.includes(t)]));

// Runs assets/caps-boot.js as the page's <head> does, over a stub localStorage. Returns the words it writes.
function boot(store, search = '', demo = null) {
  const attrs = {};
  const win = { TabulaDemo: demo, location: { search }, URLSearchParams, localStorage: { getItem: (k) => (k in store ? store[k] : null) }, sessionStorage: { getItem: () => null }, document: { documentElement: { setAttribute: (k, v) => { attrs[k] = v; } } } };
  win.window = win;
  vm.createContext(win);
  vm.runInContext(read('core/policy.js'), win);
  vm.runInContext(read('logic/caps.js'), win);
  vm.runInContext(read('assets/caps-boot.js'), win);
  return { off: (attrs['data-ai-off'] || '').split(' ').filter(Boolean), tools: (attrs['data-ai-tools-off'] || '').split(' ').filter(Boolean) };
}
// The words the page writes once the server answered (js/caps.js capsGateNow and writeAiOff), from the real rules.
// CHANGED: AI is off with no answer from the server, so every case with AI on now has a server record (was: no record).
// record: the server's answer; own: a judge whose own round the server allows, as a judge with no school was before.
const own = { ...FIX.solo, expiresAt: NOW + 86400000 };
function page(settings, record = own) {
  const gate = (off) => L.gateFor({ record: L.parseCaps(record), live: Boolean(record), programId: record ? record.subject.programId : null, now: NOW, off });
  const g = gate(!L.aiToolsOn(settings));
  return { off: L.offTokens(g, false, { offered: L.APP_FEATURES.some((f) => L.canUse(gate(false), f)) }), tools: L.toolOffTokens(g, settings) };
}
// What the CSS in index.html leaves visible for these words (data-ai, data-ai-setup and data-ai-tool).
function hidden(id, w) {
  return ancestorsAndSelf(byId(ROOT, id)).some((n) => (n.attrs['data-ai'] != null && w.off.includes(n.attrs['data-ai']))
    || ('data-ai-setup' in n.attrs && (w.off.includes('setup') || (n.attrs['data-ai-setup'] === 'invite' && w.off.includes('invite'))))
    || (n.attrs['data-ai-tool'] != null && w.tools.includes(n.attrs['data-ai-tool'])));
}
const AI_CONTROLS = ['rec-on', 'cv-rec-on', 'tr-toggle', 'draft-open', 'live-flow', 'writing-settings', 'audio-card', 'conn-card', 'ins-cta', 'insights', 'tab-eval', 'lens-card', 'impact-card', 'eval-go', 'lens-go', 'impact-go', 'map-go', 'map-status'];

// WHY: a judge who never asked for AI must not meet it on their first round.
test('a first start shows no AI control, no Transcribe and no Connect AI invite', () => {
  const w = boot({});
  assert.deepEqual(w.off, ALL_OFF);
  assert.deepEqual(w.tools, TOOLS);
  for (const id of AI_CONTROLS) assert.equal(hidden(id, w), true, id + ' shows on a first start');
  // CHANGED: the switch hides too until the server allows this person some AI (was: it always showed).
  assert.equal(hidden('ai-tools-on', w), true);
  // Allowed by the server, and the person's switch still off: the switch shows, and nothing else does.
  const allowed = page({});
  assert.deepEqual(allowed.off, ALL_OFF.filter((x) => x !== 'offer'));
  assert.equal(hidden('ai-tools-on', allowed), false);
  for (const id of AI_CONTROLS) assert.equal(hidden(id, allowed), true, id + ' shows with the switch off');
  assert.equal(L.aiToolsOn(undefined), false);
  assert.equal(L.aiToolsOn({}), false);
  assert.equal(L.aiToolsOn({ aiTools: 'true' }), false, 'only an explicit true turns it on');
  assert.deepEqual(L.aiToolsSettings({}), { aiTools: false, aiTicks: { liveEval: false, lens: false, impact: false, map: false } });
  assert.deepEqual(L.aiToolsSettings({ aiTools: 1, aiTicks: { lens: 'yes', map: true } }).aiTicks, { liveEval: false, lens: false, impact: false, map: true });
});

// WHY: a judge who turns AI on must get it, and a school that says no must still win.
test('turning the switch on shows the controls the gate allows, with today\'s rules', () => {
  const w = page({ aiTools: true });
  assert.deepEqual(w.off, [], 'switch on, allowed by the server, no key: the tools with their invites');
  for (const id of ['rec-on', 'cv-rec-on', 'tr-toggle', 'draft-open', 'live-flow', 'writing-settings', 'audio-card', 'conn-card']) assert.equal(hidden(id, w), false, id + ' stays hidden with the switch on');
  // The four tools still wait for their ticks.
  for (const id of ['insights', 'tab-eval', 'lens-card', 'impact-card', 'map-go', 'map-status']) assert.equal(hidden(id, w), true, id + ' shows with no tick');
  // A hidden role stays hidden: the switch only ever removes, never adds.
  const coach = { ...FIX['coach-hidden'], expiresAt: NOW + 86400000 };
  const school = page({ aiTools: true, aiTicks: ticks(TOOLS) }, coach);
  assert.deepEqual(school.off, ALL_OFF);
  assert.deepEqual(school.tools, TOOLS);
});

// WHY: a visitor to the demo would see an empty app.
test('the staged demo shows its AI tools from the first paint', () => {
  const w = boot({}, '?demo=policy', {});
  assert.deepEqual(w.off, []);
  assert.deepEqual(w.tools, []);
});

// WHY: a judge who picked one tool would get others they did not ask for.
test('each tool tick shows only its own tool', () => {
  const where = { liveEval: ['insights', 'tab-eval'], lens: ['lens-card'], impact: ['impact-card'], map: ['map-go', 'map-status'] };
  for (const t of TOOLS) {
    const w = page({ aiTools: true, aiTicks: ticks([t]) });
    assert.deepEqual(w.tools, TOOLS.filter((x) => x !== t), t);
    for (const [u, ids] of Object.entries(where)) for (const id of ids) assert.equal(hidden(id, w), u !== t, id + ' with only ' + t + ' ticked');
    // A tick with the switch off shows nothing.
    assert.deepEqual(page({ aiTools: false, aiTicks: ticks([t]) }).tools, TOOLS);
  }
  // The Live Eval subnav button follows its tick too.
  const subnav = HTML.match(/<button[^>]*data-tab="eval"[^>]*>/)[0];
  assert.match(subnav, /data-ai-tool="liveEval"/);
  // Insights folds away (mode 'none') while Live Eval is not ticked, so the flow takes the width.
  assert.equal(L.insightsMode({ allowed: true, ticked: false, aiReady: true }), 'none');
  assert.equal(L.insightsMode({ allowed: true, ticked: true, aiReady: true }), 'open');
});

// WHY: a tick must never give a judge a tool their school took away.
test('a record with no liveEval or analysis never shows the four tools, even with every tick on', () => {
  const base = FIX['judge-self'];
  const features = { ...base.features };
  delete features.liveEval; delete features.analysis;
  const record = { ...base, features, expiresAt: NOW + 86400000 };
  const gate = L.gateFor({ record: L.parseCaps(record), live: true, programId: base.subject.programId, now: NOW });
  const settings = { aiTools: true, aiTicks: ticks(TOOLS) };
  for (const t of TOOLS) assert.equal(L.toolOn(gate, settings, t), false, t);
  assert.deepEqual(L.toolOffTokens(gate, settings), TOOLS);
  assert.equal(L.canUse(gate, 'aiFlow'), true, 'the rest of the record still applies');
  const w = page(settings, record);
  assert.deepEqual(w.tools, TOOLS);
  for (const id of ['insights', 'tab-eval', 'lens-card', 'impact-card', 'map-go', 'map-status']) assert.equal(hidden(id, w), true, id);
  assert.equal(hidden('draft-open', w), false, 'ballot drafting is still allowed by the record');
});

// WHY: a missing, broken or old account answer must not turn AI on, whatever the judge's own switch says.
// CHANGED: the switch being on no longer opens AI by itself (was: "switch on gives today's solo app").
test('fail closed: a missing, bad, expired or saved record gives no AI, with the switch off or on', () => {
  const expired = { ...FIX.solo, expiresAt: NOW - 1000 };
  const cases = { missing: null, wrongShape: { v: 1 }, expired };
  for (const settings of [{}, { aiTools: true, aiTicks: ticks(TOOLS) }]) {
    for (const [name, record] of Object.entries(cases)) {
      const g = L.gateFor({ record: L.parseCaps(record), live: true, programId: null, now: NOW, off: !L.aiToolsOn(settings) });
      assert.deepEqual(g, { mode: 'none', features: {} }, name);
      assert.deepEqual(L.offTokens(g, false), ALL_OFF, name);
      assert.deepEqual(L.toolOffTokens(g, settings), TOOLS, name);
    }
    // A good record that is only saved on the device counts for nothing, at the first paint and after it.
    const saved = { [SETTINGS]: JSON.stringify(settings), 'tabula.caps.v2': JSON.stringify(own) };
    assert.deepEqual(boot(saved).off, ALL_OFF, 'the first paint');
    assert.equal(L.gateFor({ record: L.parseCaps(own), live: false, programId: null, now: NOW, off: !L.aiToolsOn(settings) }).mode, 'none');
  }
  const caps = read('js/caps.js');
  // CHANGED: capsGateNow(false) can leave the switch out, for "does the server offer this person any AI?" (was: off: capsOff ||
  // !L.aiToolsOn(aiSettings())). An assigned round is in the same line now (was: its own early return).
  assert.match(caps, /function capsGateNow\(own = true\)/);
  assert.match(caps, /off: capsOff \|\| Boolean\(R\.assigned\) \|\| \(own && !L\.aiToolsOn\(aiSettings\(\)\)\)/, 'the page passes the switch into the gate');
});

// WHY: a judge must not start recording debaters because of an old default.
test('Transcribe starts unticked: a saved tick is cleared once, and the notice shows again', () => {
  assert.deepEqual(L.recReset({ recOn: true, recConsentAt: 123 }), { recOn: false, recConsentAt: null, recReset: true });
  assert.deepEqual(L.recReset(undefined), { recOn: false, recConsentAt: null, recReset: true });
  assert.equal(L.recReset({ recReset: true, recOn: true }), null, 'it runs once: a later tick stays');
  const after = Object.assign({ recOn: true, recConsentAt: 123 }, L.recReset({ recOn: true }));
  assert.equal(after.recOn, false);
  assert.equal(L.needsRecNotice(after), true, 'the notice with its new words shows before the next recording');
  const rec = read('js/recording.js');
  assert.match(rec, /\$\('#rec-on'\)\.checked = S\.recOn === true;/);
  assert.match(read('js/clock.js'), /const reset = L\.recReset\(S\); if \(reset\) \{ Object\.assign\(S, reset\); saveSettings\(\); \}/);
});

// WHY: a judge must know where the audio goes, and not be nudged into recording.
test('the recording notice says the browser may send the audio to its maker, and "Don\'t record" is not the weaker choice', () => {
  const rec = read('js/recording.js');
  const at = rec.indexOf("title: 'Before Tabula records'");
  const notice = rec.slice(at, rec.indexOf('recNoticeOpen = false;', at));
  assert.match(notice, /your browser may send the audio to the company that makes the browser/);
  const buttons = notice.match(/buttons: \[(.*)\],/)[1];
  const kinds = [...buttons.matchAll(/kind: '(\w+)'/g)].map((m) => m[1]);
  assert.equal(new Set(kinds).size, 1, 'both choices look the same: ' + kinds);
  assert.ok(buttons.indexOf("Don't record") < buttons.indexOf("'Record'"), '"Don\'t record" comes first');
  assert.match(notice, /focus: 'no'/);
  assert.match(notice, /cancelValue: 'no'/);
});

// Runs js/preferences.js with stubs. shown: the tools toolOn says show; can: the features the gate allows.
function prefScopes(shownTools, canFeatures) {
  const mount = { innerHTML: '', querySelector: () => null, addEventListener() {}, removeEventListener() {} };
  let seen = null;
  const core = { 'ai-preferences': { ...preferences, preferencesHtml: (o) => { seen = o.scopes.map((s) => s.id); return 'x'; }, bindPreferences: () => () => {} } };
  const make = new Function('TabulaCore', '$', 'can', 'toolOn', 'S', 'R', 'save', 'saveSettings', read('js/preferences.js') + '\nreturn renderAIPreferences;');
  make(core, () => mount, (f) => canFeatures.includes(f), (t) => shownTools.includes(t), {}, {}, () => true, () => true)();
  return seen || [];
}

// WHY: settings for a hidden tool confuse a judge.
test('each tool\'s own preferences hide with their tool', () => {
  const all = ['aiFlow', 'liveEval', 'analysis', 'ballotDraft'];
  assert.deepEqual(prefScopes([], all), ['defaults', 'aiFlow', 'ballotDraft'], 'no tick: no Live Eval or Analysis preferences');
  assert.deepEqual(prefScopes(['liveEval'], all), ['defaults', 'aiFlow', 'liveEval', 'ballotDraft']);
  for (const t of ['lens', 'impact', 'map']) assert.deepEqual(prefScopes([t], all), ['defaults', 'aiFlow', 'analysis', 'ballotDraft'], t);
  assert.deepEqual(prefScopes(TOOLS, []), [], 'the gate removes everything: no preferences at all');
});

// WHY: a judge's bought rounds must not be used without their yes.
test('"Always use AI automatically" stays opt-in only', () => {
  for (const v of [undefined, null, '', 'ask', 'AUTO', true, 1]) assert.equal(L.roundMode(v), 'ask', String(v));
  assert.equal(L.roundMode('auto'), 'auto');
  // Only the person's own click sets it: the toast action and the Settings radio.
  const sets = [];
  for (const f of ['js/consent.js', 'js/settings.js', 'js/clock.js', 'js/help.js', 'js/account.js', 'js/limits.js', 'js/ai.js', 'logic/demo.js']) {
    for (const m of read(f).matchAll(/aiRoundMode\s*=\s*([^;]+);/g)) sets.push(f + ': ' + m[1].trim());
  }
  assert.deepEqual(sets.sort(), ["js/consent.js: 'auto'", 'js/settings.js: L.roundMode(S.aiRoundMode)', 'js/settings.js: L.roundMode(e.target.value)'].sort());
  const consent = read('js/consent.js');
  assert.match(consent, /action: \{ label: 'Always use AI automatically', run: setAutomatic \}/, 'only the toast button runs setAutomatic');
  assert.equal([...consent.matchAll(/setAutomatic\b/g)].length, 2, 'setAutomatic is defined once and only the toast calls it');
  assert.doesNotMatch(HTML, /value="auto"[^>]*checked/, 'the Settings radio does not start on automatic');
});

// WHY: a judge whose AI tools hide needs one word why; a new judge does not.
test('the one-time AI tools note is due only on a device that used AI before', () => {
  // CHANGED: the old words did not say that each tool also needs a tick, or that Transcribe is unticked.
  // Old value: 'AI tools are now off until you turn them on. Settings > AI tools.'
  assert.equal(L.AI_TOOLS_NOTE, 'AI tools are now off. To use them, turn on AI tools in Settings, then tick each tool you want. Transcribe is unticked too.');
  // A new device: nothing saved, so never.
  assert.equal(L.aiUsedBefore({}), false);
  assert.equal(L.aiUsedBefore({ helper: {}, recOn: undefined, round: { analysis: { lens: {}, map: { data: { nodes: [{ id: 'u1', user: true }] } } }, byLevel: {} } }), false, 'a hand map is not AI');
  assert.deepEqual(L.aiToolsNoteStep({}, false), { aiToolsNote: 'none' });
  // A device that used AI: a saved key, a connected helper, a ticked Transcribe, or a saved AI answer.
  for (const used of [{ hasKey: true }, { helper: { 'claude-cli': true } }, { recOn: true }, { round: { analysis: { lens: { 'tech|expert': { data: {} } } } } },
    { round: { byLevel: { expert: { liveEval: { data: {} } } } } }, { round: { byLevel: { plain: { impacts: { data: {} } } } } }]) {
    assert.equal(L.aiUsedBefore(used), true, JSON.stringify(used));
  }
  assert.deepEqual(L.aiToolsNoteStep({}, true), { aiToolsNote: 'due' });
  // Decided once: never again after that.
  for (const v of ['due', 'none', 'shown']) assert.equal(L.aiToolsNoteStep({ aiToolsNote: v }, true), null, v);
  // The page decides before the Transcribe reset clears the saved tick.
  const clock = read('js/clock.js');
  assert.ok(clock.indexOf('L.aiToolsNoteStep(') > -1 && clock.indexOf('L.aiToolsNoteStep(') < clock.indexOf('L.recReset(S)'));
});

// WHY: a judge whose key lived in one tab and who pressed "Record" lost their AI tools with no word about it.
test('the note also counts "Record", the live-updates note, saved AI flows and AI-drawn map cards', () => {
  const map = (nodes) => ({ round: { analysis: { lens: {}, map: { data: { nodes } } } } });
  for (const used of [{ plan: true }, { round: { byLevel: { expert: { ballotDraft: { data: {} } } } } }, { recConsentAt: 123 }, { d2NoteShown: true }, { round: { aiFlows: [{ name: 'Case', parts: { '1AC': {} } }] } },
    map([{ id: 'a1' }]), map([{ id: 'a1', edited: true }, { id: 'u1', user: true }])]) {
    assert.equal(L.aiUsedBefore(used), true, JSON.stringify(used));
  }
  for (const fresh of [{ recConsentAt: null }, { d2NoteShown: false }, { round: { aiFlows: [] } }, { round: { aiFlows: [{ name: 'Case', parts: {} }] } }, map([]), map([{ id: 'u1', user: true }])]) {
    assert.equal(L.aiUsedBefore(fresh), false, JSON.stringify(fresh));
  }
});

// WHY: a judge who answered an AI card loses that link, and why their card is there, if the AI card hides with the tick.
test('a link the judge drew to an AI card keeps showing, without the AI\'s status for that card', () => {
  const data = { nodes: [{ id: 'a1', label: 'AI card', status: 'dropped' }, { id: 'a2', label: 'other AI card', status: 'dropped' }, { id: 'u1', label: 'mine', status: 'dropped', user: true }],
    edges: [{ from: 'u1', to: 'a1', kind: 'answers', user: true }, { from: 'a2', to: 'u1', kind: 'answers' }] };
  const hand = L.handMap(data);
  assert.deepEqual(hand.nodes.map((n) => [n.id, n.status]), [['a1', 'open'], ['u1', 'dropped']]);
  assert.deepEqual(hand.edges, [data.edges[0]]);
  assert.equal(data.nodes[0].status, 'dropped', 'the saved map is not changed');
});

// WHY: a judge's own map must work with no AI, and show no AI cards.
test('with the Round Map tick off, the hand map stays and only what the AI drew hides', () => {
  const data = { nodes: [{ id: 'a1', label: 'AI card' }, { id: 'a2', label: 'edited', edited: true }, { id: 'u1', label: 'mine', user: true }],
    edges: [{ from: 'a1', to: 'u1', kind: 'answers' }, { from: 'u1', to: 'a2', kind: 'answers', user: true }, { from: 'a2', to: 'u1', kind: 'extends' }] };
  const hand = L.handMap(data);
  assert.deepEqual(hand.nodes.map((n) => n.id), ['a2', 'u1']);
  assert.deepEqual(hand.edges, [{ from: 'u1', to: 'a2', kind: 'answers', user: true }]);
  assert.equal(data.nodes.length, 3, 'the saved map is not changed');
  // The panel, + Argument and the views carry no tool word; only Run and the AI status line do.
  const w = boot({});
  for (const id of ['map-card', 'map-add', 'map-copy', 'map-out', 'glance-card']) assert.equal(hidden(id, w), false, id + ' hides with the switch off');
  for (const id of ['map-go', 'map-status']) assert.equal(hidden(id, w), true, id + ' shows with the switch off');
  const on = page({ aiTools: true, aiTicks: ticks(['map']) });
  for (const id of ['map-go', 'map-status']) assert.equal(hidden(id, on), false, id);
});
