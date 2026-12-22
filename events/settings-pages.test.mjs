// Why: Settings must open on a short root (Theme and four rows, no risky action) with each page one tap in, and old links must keep working.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../core/policy.js'; // a head file: it sets globalThis.TabulaCore.policy, which the Settings screen reads
import { parseRoute, routeHash, SETTINGS_SUBPAGES } from './js/routes.js';
import { SETTINGS_PAGES, settingsRootHtml, backupValue, timerValue, aiValue, switchHtml, subHeadHtml } from './js/settings-pages.js';
import { settingsHtml, createSettingsScreen } from './js/settings-screen.js';
import { paletteRows } from './js/palette.js';
import { withSetting, TIMER_VIBRATE_KEY } from './js/settings.js';
import { eventsGate } from '../test-caps.mjs';

const CSS = readFileSync(new URL('./app.css', import.meta.url), 'utf8');
const AI = { allowed: true, connected: false, feedbackAllowed: true, comparisonAllowed: true };
const base = (page, more) => Object.assign({ page, settings: { theme: 'system', drawGapMin: 7 }, ai: AI, offline: null, kept: null, release: '1a2b3c4 2026-11-30' }, more);

// The controls a person can use in a page's HTML text (closed folds count their summary only; hidden ones do not count).
function controls(html) {
  const open = html.replace(/<details[^>]*>(<summary[\s\S]*?<\/summary>)[\s\S]*?<\/details>/g, '$1');
  const tags = open.match(/<(button|a|input|select|textarea|summary)\b[^>]*>/g) || [];
  return tags.filter((t) => !/\shidden\b|type="hidden"/.test(t) && !/^<a\b(?![^>]*href=)/.test(t)).length;
}

test('routes: #/settings is the root, #/settings/<page> opens a page, and an unknown page opens the root', () => {
  assert.deepEqual(parseRoute('#/settings'), { screen: 'settings', id: null });
  for (const id of SETTINGS_SUBPAGES) {
    assert.deepEqual(parseRoute('#/settings/' + id), { screen: 'settings', id });
    assert.equal(routeHash('settings', id), '#/settings/' + id);
  }
  assert.deepEqual(parseRoute('#/settings/later'), { screen: 'settings', id: null }, 'a page from a newer release lands on the root');
  assert.deepEqual(parseRoute('#/settings/timer/x'), { screen: 'rooms', id: null }, 'three parts is an unknown address');
  assert.deepEqual(parseRoute('#/settings/Bad!'), { screen: 'rooms', id: null });
  assert.equal(routeHash('settings'), '#/settings');
  assert.equal(routeHash('settings', 'nope'), '#/settings');
  assert.deepEqual(SETTINGS_PAGES.map((p) => p.id), [...SETTINGS_SUBPAGES], 'the route list and the page list agree');
});

test('root: Theme in 3 cells and 4 rows with a grey value; no section heading and no risky row', () => {
  const html = settingsHtml(base('root', { settings: withSetting({ drawGapMin: 7 }, 'theme', 'dark'), backupAt: null, now: Date.UTC(2026, 10, 30, 12) }));
  assert.equal((html.match(/name="set-theme"/g) || []).length, 3);
  assert.match(html, /<label class="seg-opt"><input type="radio" name="set-theme" value="dark" checked><span>Dark<\/span><\/label>/);
  assert.match(html, />Match this device</);
  assert.deepEqual([...html.matchAll(/<a class="set-link" href="(#\/settings\/[a-z]+)"/g)].map((m) => m[1]), ['#/settings/timer', '#/settings/rounds', '#/settings/ai', '#/settings/about']);
  assert.match(html, /id="set-v-rounds">No backup yet</);
  assert.match(html, /id="set-v-ai">Off</);
  assert.match(html, /id="set-v-about">1a2b3c4 2026-11-30</);
  assert.doesNotMatch(html, /<h2|<h3/, 'no section headings');
  assert.equal(controls(html), 7, '3 theme cells and 4 rows');
  // No danger tint and no risky action on the root.
  assert.doesNotMatch(html, /danger|caution|pill err|set-careful|id="set-clear"|id="set-wrap"|Careful/);
});

test('root: the AI row shows only when the gate allows a key, and says Connected or Off', () => {
  assert.doesNotMatch(settingsHtml(base('root', { ai: { allowed: false } })), /set-go-ai/);
  assert.doesNotMatch(settingsHtml(base('root', { ai: null })), /set-go-ai/);
  assert.match(settingsHtml(base('root', { ai: { allowed: true, connected: true } })), /id="set-v-ai">Connected</);
  assert.equal(aiValue({ connected: false }), 'Off');
  // An AI page asked for while the gate allows no setup draws the root instead.
  assert.match(settingsHtml(base('ai', { ai: { allowed: false } })), /<h1 id="screen-title" tabindex="-1">Settings<\/h1>/);
});

test('root values: the timer line and the backup age in neutral words', () => {
  assert.equal(timerValue({}, true), 'Vibrate off · Ranks due 10 min');
  assert.equal(timerValue(withSetting({ ranksDueMin: 15 }, TIMER_VIBRATE_KEY, true), true), 'Vibrate on · Ranks due 15 min');
  assert.equal(timerValue({ timerBig: true }, false), 'Big digits on · Ranks due 10 min', 'Big digits stands in where the browser cannot vibrate');
  const now = new Date(2026, 10, 30, 9, 0).getTime();
  assert.equal(backupValue(null, now), 'No backup yet');
  assert.equal(backupValue(0, now), 'No backup yet');
  assert.equal(backupValue(new Date(2026, 10, 30, 8, 0).getTime(), now), 'Backed up today');
  assert.equal(backupValue(new Date(2026, 10, 29, 23, 0).getTime(), now), 'Backed up yesterday');
  assert.equal(backupValue(new Date(2026, 10, 27, 12, 0).getTime(), now), 'Backed up 3 days ago');
  const all = [backupValue(null, now), backupValue(1, now)].join(' ');
  assert.doesNotMatch(all, /overdue|warning|risk|!/i, 'never a warning on the root');
});

test('each page: "< Settings", an H1, flat rows and 8 controls or fewer', () => {
  for (const p of SETTINGS_PAGES) {
    for (const v of [{}, { vibrate: true, offline: { ready: false, text: 'Not ready yet.' }, ai: Object.assign({}, AI, { connected: true, providerName: 'X' }) }]) {
      const html = settingsHtml(base(p.id, v));
      assert.match(html, /<a class="b quiet back" href="#\/settings" id="set-back"><svg[^>]*>.*<\/svg>Settings<\/a><h1 id="screen-title" tabindex="-1">/, p.id);
      assert.ok(html.includes('tabindex="-1">' + p.title.replace(/&/g, '&amp;') + '</h1>'), p.id + ' has its H1');
      assert.ok(controls(html) <= 8, `${p.id} has ${controls(html)} controls`);
    }
  }
  assert.equal(subHeadHtml('nope').includes('>Settings</h1>'), true);
});

test('Your rounds: Back up now is the one primary; Wrap up and Clear come last under "Careful" in body colour', () => {
  const html = settingsHtml(base('rounds', { offline: { ready: true, text: 'Ready.' } }));
  assert.equal((html.match(/class="b primary"/g) || []).length, 1);
  assert.match(html, /<button class="b primary" type="button" id="set-backup-now">Back up now<\/button>/);
  const careful = html.indexOf('id="set-careful-h"');
  assert.ok(careful > 0);
  for (const id of ['set-backup-now', 'set-restore-btn', 'set-auto', 'set-season-open', 'set-offline']) assert.ok(html.indexOf('id="' + id + '"') < careful, id + ' comes before Careful');
  assert.ok(html.indexOf('id="set-wrap"') > careful && html.indexOf('id="set-clear"') > html.indexOf('id="set-wrap"'));
  assert.match(html, /id="set-wrap" aria-haspopup="dialog" aria-labelledby="set-wrap-l" aria-describedby="set-wrap-help"><span class="set-label" id="set-wrap-l">Wrap up the season…<\/span>/);
  assert.match(html, /id="set-clear" aria-haspopup="dialog" aria-labelledby="set-clear-l" aria-describedby="set-clear-help"><span class="set-label" id="set-clear-l">Clear this device…<\/span>/);
  assert.doesNotMatch(html, /class="[^"]*danger/, 'the rows that open a danger confirm are body colour');
  assert.match(CSS, /\.set-act \{[^}]*color: var\(--text\);/);
  assert.match(html, /id="set-offline-check" hidden>Check again/, 'Check again only while it is not ready');
  assert.match(settingsHtml(base('rounds', { offline: { ready: false, text: 'x' } })), /id="set-offline-check">Check again/);
  assert.doesNotMatch(html, /id="set-backup-keys"/, '"Include my AI key" is in the backup sheet, not on the page');
});

test('the shared switch: role="switch" on a labelled row, one style in app.css', () => {
  const html = switchHtml('x-1', true, 'A & B', 'Help');
  assert.match(html, /<label class="set-line switch-row" for="x-1"><span class="set-label">A &amp; B<\/span><input type="checkbox" class="switch" role="switch" id="x-1" checked aria-describedby="x-1-help"><\/label><p class="field-help" id="x-1-help">Help<\/p>/);
  assert.match(CSS, /\.switch \{ appearance: none;/);
  assert.match(CSS, /\.switch:focus-visible \{ outline: 2px solid var\(--ring\)/);
  assert.doesNotMatch(readFileSync(new URL('./js/timer-cue-view.js', import.meta.url), 'utf8'), /cue-switch|role="switch"/, 'timer-cue-view.js uses the shared switch');
});

test('palette: Settings and its pages are rows that open their addresses', () => {
  const rows = paletteRows({ choices: [], rooms: [] });
  const by = (id) => rows.find((r) => r.id === id);
  assert.equal(by('go-settings').hash, '#/settings');
  assert.equal(by('go-settings-timer').hash, '#/settings/timer');
  assert.equal(by('go-settings-rounds').hash, '#/settings/rounds');
  assert.equal(by('go-settings-about').hash, '#/settings/about');
  assert.ok(by('go-settings-rounds').alias.includes('backup'));
});

// A Settings screen with stand-ins for the page parts (as in lifetime.test.mjs), recording what has focus.
function rig(aiAllowed = true) {
  let html = '', focused = null;
  const node = (sel) => ({ focus() { focused = sel; }, textContent: '', innerHTML: '', hidden: false, checked: false, addEventListener() {}, querySelector: () => null });
  const store = { journal: { useSessionStorage() {}, state: () => ({}), recoveryCopy: () => null }, writer: { isHeld: () => true }, get: () => null };
  const policy = globalThis.TabulaCore.policy;
  const env = {
    el: { get innerHTML() { return html; }, set innerHTML(v) { html = v; }, addEventListener() {}, removeEventListener() {}, querySelector: (s) => (html.includes('id="' + s.slice(1) + '"') ? node(s) : null), appendChild() {} },
    ui: { toast() {} }, now: () => Date.UTC(2026, 10, 30), store,
    settings: () => ({ theme: 'system', drawGapMin: 7 }), saveSettings() {},
    // CHANGED: "AI allowed" is a server record now (was: gateFor({ record: null, off: false }), which no longer allows AI).
    ai: { gate: aiAllowed ? eventsGate() : policy.gateFor({ record: null, now: 0, off: true }), own: { hasKey: () => false, providerName: () => '' } },
    reload() {},
  };
  const screen = createSettingsScreen(env);
  return { screen, get html() { return html; }, get focused() { return focused; } };
}

test('the screen: a page from the address, the root for anything else, and focus back on the row the judge opened', () => {
  const r = rig();
  r.screen.show('timer');
  assert.match(r.html, /tabindex="-1">Timer and signals<\/h1>/);
  assert.equal(r.focused, '#screen-title');
  r.screen.hide();
  r.screen.show(null);
  assert.match(r.html, /tabindex="-1">Settings<\/h1>/);
  assert.equal(r.focused, '#set-go-timer', 'back on the root, focus goes to the Timer and signals row');
  r.screen.hide();
  r.screen.show('bogus');
  assert.match(r.html, /tabindex="-1">Settings<\/h1>/);
  r.screen.hide();
});

test('the screen: after another screen, the root focuses its title, not the row from an earlier visit', async () => {
  const r = rig();
  r.screen.show('rounds');
  r.screen.hide();
  await Promise.resolve(); // another screen shows in between (the route ends before Settings opens again)
  r.screen.show(null);
  assert.equal(r.focused, '#screen-title');
  r.screen.hide();
});

test('About and help: the release line has a small Copy, and aboutHtml itself is unchanged', () => {
  const html = settingsHtml(base('about'));
  assert.match(html, /Release: <span id="set-release">1a2b3c4 2026-11-30<\/span> <button class="b small quiet" type="button" id="set-copy-release">Copy<\/button><\/p>/);
});
