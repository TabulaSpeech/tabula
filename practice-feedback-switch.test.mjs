// The off switch in js/practice-feedback.js, run in a small fake page. Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const SRC = readFileSync(new URL('./js/practice-feedback.js', import.meta.url), 'utf8');
const HTML = readFileSync(new URL('./index.html', import.meta.url), 'utf8');

// Loads the page part with the switch as given. Counts every create, fetch, escape layer and listener.
function load(on) {
  const src = on ? SRC.replace('const SCHOOL_ACCOUNT_ON = false;', 'const SCHOOL_ACCOUNT_ON = true;') : SRC;
  const seen = { create: 0, fetch: 0, esc: 0, listeners: 0, sync: 0, reset: 0 };
  const panel = { hidden: true, innerHTML: '', contains: () => false, replaceChildren() {} };
  const pp = { sync() { seen.sync++; }, reset() { seen.reset++; }, getState: () => ({ stage: 'closed', programs: [], students: [] }), cancel() {} };
  const ctx = {
    console, store: { get: () => null, set() {} }, R: { id: 'round_123456' }, FMT: () => ({ id: 'ld' }), demoOn: false,
    escapeHtml: (s) => String(s), escLayer: () => { seen.esc++; },
    $: (sel) => (sel === '#practice-feedback-panel' ? panel : null),
    fetch: () => { seen.fetch++; return Promise.reject(new Error('no network in this test')); },
    document: { activeElement: null, visibilityState: 'visible', addEventListener: () => { seen.listeners++; } },
  };
  ctx.window = { TabulaPracticeFeedback: { FORMATS: {}, create: (o) => { seen.create++; o.changed(pp.getState()); return pp; } } };
  vm.createContext(ctx);
  vm.runInContext(src + '\n;globalThis.__api = { renderPracticeFeedback, resetPracticeFeedback, pp };', ctx);
  return { seen, panel, api: ctx.__api };
}

// WHY: A school feature must not show before its policy and storage exist.
test('the switch is off on main, and read in one place', () => {
  assert.match(SRC, /^const SCHOOL_ACCOUNT_ON = false;$/m);
  assert.equal((SRC.match(/SCHOOL_ACCOUNT_ON/g) || []).length, 2, 'one switch, read in one place');
  assert.match(HTML, /<section[^>]*id="practice-feedback-panel"[^>]*\bhidden\b/, 'the panel starts hidden in the page');
});

// WHY: A school feature must not show before its policy and storage exist.
test('off: nothing is created, called or registered, and the panel stays hidden', () => {
  const { seen, panel, api } = load(false);
  api.renderPracticeFeedback(); api.resetPracticeFeedback();
  assert.equal(api.pp, null);
  assert.deepEqual(seen, { create: 0, fetch: 0, esc: 0, listeners: 0, sync: 0, reset: 0 });
  assert.equal(panel.hidden, true);
  assert.equal(panel.innerHTML, '');
});

// WHY: if this breaks, the switch is not a real switch: turning it on later would not bring the feature back.
test('on: the feature is created, rendered and wired as before', () => {
  const { seen, panel, api } = load(true);
  assert.notEqual(api.pp, null);
  assert.equal(seen.create, 1);
  assert.equal(seen.esc, 1, 'Esc layer for the preview');
  assert.equal(seen.listeners, 1, 'visibilitychange listener');
  assert.equal(seen.sync, 1, 'rendered once at load');
  assert.equal(panel.hidden, false);
  assert.match(panel.innerHTML, /id="pp-open"/);
  api.resetPracticeFeedback();
  assert.equal(seen.reset, 1);
});
