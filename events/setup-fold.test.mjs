// Why: if the rare fields leak back above the fold or the summary lies, the judge reads the wrong rules and the setup screen crowds again.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadEventData } from './js/data.js';
import { setupHtml, eventFieldHtml, roundDetailsSummary, detailsOpenFor, isElimRound, levelSummary } from './js/setup-screen.js';
import { SHORTCUTS, CONGRESS_SHORTCUTS, RATE_SHORTCUTS, sheetKeymap, keymap } from './js/keys.js';
import { shortcutProblems } from '../core/keys.js';
import { DEFAULT_PROFILE } from './js/room.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const DATA = await loadEventData(async (p) => JSON.parse(read(p)));

// The form split at the fold: the HTML before <details id="setup-more">, inside it, and after it.
function parts(html) {
  const a = html.indexOf('<details class="setup-more fold" id="setup-more">');
  const b = html.indexOf('</details>', a) + '</details>'.length;
  assert.ok(a > 0 && b > a, 'the form has the Round details fold');
  return { before: html.slice(0, a), fold: html.slice(a, b), after: html.slice(b) };
}
// The controls a person can use in a piece of HTML, by id (or by tag for the back link), hidden ones left out.
function controls(html) {
  const out = [];
  for (const m of html.matchAll(/<(a|button|input|select|textarea|summary)\b([^>]*)>/g)) {
    const attrs = m[2];
    if (/\bhidden\b/.test(attrs) || /type="hidden"/.test(attrs)) continue;
    const id = /\bid="([^"]+)"/.exec(attrs);
    out.push(id ? '#' + id[1] : m[1] === 'a' ? 'a' + (/href="([^"]+)"/.exec(attrs) || [])[1] : m[1]);
  }
  return out;
}
// The Custom event fieldset starts hidden; its fields are not on first paint.
const withoutHidden = (html) => html.replace(/<fieldset class="setup-custom" id="setup-custom" hidden>[\s\S]*?<\/fieldset>/, '');

test('setup form: outside the fold only the back link, Event, Tournament, Round, the paste box and Start', () => {
  const { before, fold, after } = parts(setupHtml(DATA));
  const outside = controls(withoutHidden(before + after));
  assert.deepEqual(outside.sort(), ['#/', '#setup-event', '#setup-paste', '#setup-round', '#setup-start', '#setup-tournament'].map((x) => (x === '#/' ? 'a#/' : x)).sort());
  for (const id of ['setup-profile', 'setup-flight', 'setup-level', 'setup-panel', 'setup-panel-note']) {
    assert.match(fold, new RegExp('id="' + id + '"'), id + ' is inside the fold');
    assert.doesNotMatch(before + after, new RegExp('id="' + id + '"'), id + ' is not outside the fold');
  }
  // Rules and Flight come before the level fields.
  assert.ok(fold.indexOf('id="setup-profile"') < fold.indexOf('id="setup-flight"') && fold.indexOf('id="setup-flight"') < fold.indexOf('id="setup-level"'));
  // The fold is closed at first paint and named "Round details".
  assert.doesNotMatch(fold, /<details[^>]* open/);
  assert.match(fold, /<span class="fold-label">Round details<\/span><span class="fold-value muted" id="setup-more-value">NSDA district rules · Prelim · Only me<\/span>/);
});

test('setup form: the order is Event, Tournament, Round, paste box, fold, help line, then Start with its status line', () => {
  const html = setupHtml(DATA);
  const at = (s) => { const i = html.indexOf(s); assert.ok(i >= 0, s + ' is in the form'); return i; };
  const order = ['id="setup-event"', 'id="setup-custom"', 'id="setup-tournament"', 'id="setup-round"', 'id="setup-paste"', 'id="setup-preview"', 'id="setup-more"', 'setup-round-help', 'id="setup-err"', 'id="setup-start"'];
  for (let i = 1; i < order.length; i++) assert.ok(at(order[i - 1]) < at(order[i]), order[i - 1] + ' comes before ' + order[i]);
  // The help line sits directly under the fold, and the status line is in the Start bar.
  assert.match(html, /<\/details>\s*<p class="field-help setup-round-help">Check your ballot/);
  // CHANGED: the button said "Start room"; the rest of the app says "round".
  assert.match(html, /<h1 id="screen-title" tabindex="-1">New round<\/h1>/);
  assert.match(html, /<div class="setup-btns"><p class="form-err" id="setup-err" role="status"><\/p>[\s\S]*?id="setup-start"[^>]*>Start round<\/button><\/div>/);
  // Every id the screen and older tests use is still there, once.
  for (const id of ['setup-form', 'setup-event', 'setup-custom', 'custom-name', 'custom-limit', 'custom-grace', 'setup-profile', 'setup-round', 'setup-flight', 'setup-tournament', 'setup-more', 'setup-more-value', 'setup-level', 'setup-panel', 'setup-panel-note', 'setup-paste', 'setup-preview', 'setup-err', 'setup-start']) {
    assert.equal(html.split('id="' + id + '"').length - 1, 1, id + ' appears once');
  }
});

test('roundDetailsSummary: rules, level and judges, and the flight only when one is set', () => {
  assert.equal(roundDetailsSummary('NSDA district rules', 'prelim', '1', ''), 'NSDA district rules · Prelim · Only me');
  assert.equal(roundDetailsSummary('NSDA district rules', 'elim', '3', ''), 'NSDA district rules · Elim · Panel of 3');
  assert.equal(roundDetailsSummary('NSDA district rules', 'prelim', '1', 'B'), 'NSDA district rules · Prelim · Only me · Flight B');
  assert.equal(roundDetailsSummary('NSDA district rules', 'prelim', '1', '   '), 'NSDA district rules · Prelim · Only me', 'blank flight adds nothing');
  // It builds on levelSummary.
  assert.ok(roundDetailsSummary('X', 'elim', 5, '').endsWith(levelSummary('elim', 5)));
});

test('detailsOpenFor: an elim level, an elim round name, or rules that are not the default', () => {
  assert.equal(detailsOpenFor({ level: 'elim' }), true);
  for (const round of ['Semifinal', 'Quarterfinals', 'Final', 'Finals', 'Octafinal', 'Double octafinals', 'semi-final']) {
    assert.equal(detailsOpenFor({ level: 'prelim', round, profileId: DEFAULT_PROFILE }), true, round);
    assert.equal(isElimRound(round), true, round);
  }
  assert.equal(detailsOpenFor({ level: 'prelim', round: 'Round 3', profileId: DEFAULT_PROFILE }), false);
  assert.equal(detailsOpenFor({ level: 'prelim', round: 'Round 3' }), false, 'no profile reads as the default');
  assert.equal(detailsOpenFor({ level: 'prelim', round: 'Round 3', profileId: 'rate-only' }), true);
  assert.equal(detailsOpenFor(), false);
  assert.equal(isElimRound('Finalists meeting? no: Round 2'), false, 'a word that only starts with "final" is not a round');
  // The elim words are a copy of parse.js ROUND_ELIM (that file is not this screen's to change); keep the two the same.
  const parseSrc = /const ROUND_ELIM = (\/.*\/i);/.exec(read('./js/parse.js'));
  const ourSrc = /const ELIM_ROUND = (\/.*\/i);/.exec(read('./js/setup-screen.js'));
  assert.ok(parseSrc && ourSrc, 'both regexes are found');
  assert.equal(ourSrc[1], parseSrc[1], 'the setup screen reads elim rounds with the same words as the parser');
});

test('event chip: a known event shows "short · name" and a Change button; Custom says so; an event not enabled keeps the select', () => {
  const hi = eventFieldHtml(DATA, 'hi');
  assert.match(hi, /<span class="setup-chip" id="setup-event-now">HI · Humorous Interpretation<\/span><button class="b quiet small" type="button" id="setup-event-change" aria-label="Change event" aria-describedby="setup-event-now">Change<\/button>/);
  assert.match(hi, /<span id="setup-event-label">Event<\/span>/, 'the row keeps its visible Event label');
  assert.match(hi, /<select id="setup-event" aria-labelledby="setup-event-label" hidden>/, 'the select waits hidden, labelled by the row');
  assert.match(hi, /<option value="hi" selected>/, 'the hidden select already holds the event');
  assert.doesNotMatch(hi, /green|brand/i);
  const custom = eventFieldHtml(DATA, 'custom');
  assert.match(custom, /<span class="setup-chip" id="setup-event-now">Custom event<\/span>/);
  assert.match(custom, /<option value="custom" selected>Custom event<\/option>/);
  for (const id of ['not-an-event', '', undefined]) {
    const html = eventFieldHtml(DATA, id);
    assert.doesNotMatch(html, /setup-event-chip|setup-event-change/, String(id) + ': no chip');
    assert.match(html, /<label class="field wide"><span>Event<\/span><select id="setup-event"><option value="">Pick the event<\/option>/, String(id) + ': the select shows');
  }
  // The whole form takes the event the same way, and the Event row is one control either way.
  assert.equal(controls(withoutHidden(setupHtml(DATA, { eventId: 'hi' }))).filter((c) => /setup-event/.test(c)).join(), '#setup-event-change');
  assert.equal(controls(withoutHidden(setupHtml(DATA))).filter((c) => /setup-event/.test(c)).join(), '#setup-event');
});

test('Ctrl/⌘+Enter: one setup shortcut, no clash, listed under Setup as "Start the room"', () => {
  const s = SHORTCUTS.find((x) => x.id === 'setupStart');
  assert.deepEqual({ ...s }, { id: 'setupStart', keys: { mac: 'Meta+Enter', other: 'Meta+Enter' }, typing: true, scope: 'setup', action: 'setupStart', label: 'Start the room', group: 'Setup' });
  assert.deepEqual(shortcutProblems(SHORTCUTS), []);
  assert.deepEqual(shortcutProblems(SHORTCUTS.concat(CONGRESS_SHORTCUTS)), []);
  assert.deepEqual(shortcutProblems(SHORTCUTS.concat(RATE_SHORTCUTS)), []);
  // It runs from the paste box (typing) on the setup screen, with Ctrl as well as ⌘, and nowhere else.
  const ctx = (scopes) => ({ scopes: ['global', ...scopes], focus: 'text', modal: false, narrow: false });
  assert.equal(keymap.keyAction({ key: 'Enter', ctrl: true }, ctx(['setup'])), 'setupStart');
  assert.equal(keymap.keyAction({ key: 'Enter', meta: true }, ctx(['setup'])), 'setupStart');
  assert.equal(keymap.keyAction({ key: 'Enter', ctrl: true }, ctx(['room'])), null);
  assert.notEqual(keymap.keyAction({ key: 'Enter' }, ctx(['setup'])), 'setupStart', 'a bare Enter still types a new line');
  const setup = sheetKeymap.shortcutRows(false, true).find((g) => g.group === 'Setup');
  assert.ok(setup, 'the shortcuts sheet has a Setup group');
  assert.deepEqual(setup.rows.map((r) => [r.label, r.keys]), [['Start the room', 'Ctrl+Enter']]);
});

test('setup.css: sticky Start on phones only, grey chrome, bold (not a tint) for a set value', () => {
  const css = read('./js/setup.css');
  assert.match(read('./index.html'), /<link rel="stylesheet" href="js\/history.css">\n<link rel="stylesheet" href="js\/setup.css">/);
  const phone = /@media \(max-width: 820px\) \{([\s\S]*?)\n\}/.exec(css);
  assert.ok(phone, 'a phone block');
  assert.match(phone[1], /#setup-form \.setup-btns \{[^}]*position: sticky; bottom: 0;[^}]*padding-bottom: max\(var\(--s2\), env\(safe-area-inset-bottom\)\);[^}]*background: var\(--panel\)/);
  assert.doesNotMatch(css.replace(phone[0], ''), /position: sticky/, 'no sticky rule outside the phone block');
  assert.match(css, /\.fold-value\.is-set \{ font-weight: var\(--fw-3\); color: var\(--text\); \}/);
  assert.doesNotMatch(css.replace(/\/\*[\s\S]*?\*\//g, ''), /--brand|--accent|--success|--ok\b|green/i, 'no brand colour or status tint in setup chrome');
});
