// Why: a wrong time fix moves a speaker past grace and changes the rank rules.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { adjustModel, adjustBodyHtml, adjustSheetHtml, primaryLabel, nudgeDue } from './js/adjust-time.js';
import { timerHtml, cardNudge, goFor, roomGo } from './js/timer-card-html.js';
import { timerFace, adjustTiming, setUsedTiming, usedAt, stoppedTiming } from './js/timer.js';
import { adjustPrep, prepUsedAt } from './js/prep.js';
import { rowMenuItems, chipHtml } from './js/room-screen.js';

const T = 1_800_000_000_000;
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const fresh = () => ({ run: null, runs: [], usedMs: 0, overLimit: false, overGrace: false });
const entry = (timing, status) => ({ id: 'e1', code: 'A12', name: '', status: status || 'waiting', timing });

// ---------- the sheet model ----------

test('sheet: ±10 s, the typed field with Set, Reset time, the title and the footer primary', () => {
  const m = adjustModel({ title: 'Adjust time for A12', used: () => 272, limit: 600, primary: { label: () => 'Stop', run() {} } });
  assert.equal(m.title, 'Adjust time for A12');
  assert.equal(m.digits, '4:32');
  assert.equal(m.target, 'speech', 'no prep: the speech');
  assert.equal(m.setLabel, 'Type the speech time');
  const body = adjustBodyHtml(m);
  assert.ok(body.indexOf('data-adjust="minus"') < body.indexOf('data-adjust="digits"') && body.indexOf('data-adjust="digits"') < body.indexOf('data-adjust="plus"'), '−10 s left, the digits, +10 s right');
  assert.match(body, />−10 s</);
  assert.match(body, />\+10 s</);
  assert.match(body, /<label class="adjust-set-label" for="adjust-set-input">Type the speech time<\/label>/);
  assert.match(body, /data-adjust="set">Set</);
  assert.match(body, /<button class="b quiet adjust-reset"[^>]*>[\s\S]*Reset time<\/button>/);
  assert.doesNotMatch(body, /adjust-foot|sheet-prev|sheet-next|Previous|Next/, 'the body has no footer and no Previous / Next');
  assert.doesNotMatch(body, /type="radio"/, 'no Prep / Speech choice without prep');
  const sheet = adjustSheetHtml(m);
  assert.match(sheet, /<div class="adjust-foot"><button class="b primary adjust-primary" type="button" data-adjust="primary">Stop<\/button><\/div>$/);
  assert.doesNotMatch(adjustSheetHtml(adjustModel({ used: () => 0, limit: 600 })), /adjust-foot/, 'no primary: no footer');
  assert.equal(adjustModel({ used: () => 0, setLabel: 'Type the time used' }).setLabel, 'Type the time used', 'the host can pass its own label');
  // Controls: −10 s, +10 s, the field, Set, Reset time, the primary (the sheet adds its close button: 7).
  assert.equal((sheet.match(/<button|<input/g) || []).length, 6);
});

test('sheet: +10 means 10 s more time used, −10 s less, and Set sets the time used (the same rule as timer.js)', () => {
  const t = setUsedTiming(fresh(), 120, T, 600, 30);
  assert.equal(usedAt(adjustTiming(t, 10, T, 600, 30), T, 600), 130, '+10 = 10 s more used');
  assert.equal(usedAt(adjustTiming(t, -10, T, 600, 30), T, 600), 110, '−10 = 10 s less');
  assert.equal(usedAt(setUsedTiming(t, 270, T, 600, 30), T, 600), 270, 'Set: the time used is now 4:30');
  // The view wires the sheet to these rules, in seconds, with the sign above.
  const src = read('./js/timer-view.js');
  assert.match(src, /onAdjust: \(d, target\) => \{ const x = cur\(\); if \(x\) correct\(x, d, target\); \}/);
  assert.match(src, /timing: toPrep \? adjustPrep\(x\.timing, delta, env\(\)\.now\(\), limit\(\)\) : adjustTiming\(x\.timing, delta, env\(\)\.now\(\), lim\(x\), grace\(\)\)/);
  assert.match(src, /timing: setUsedTiming\(x\.timing, sec, env\(\)\.now\(\), lim\(x\), grace\(\)\)/);
  assert.match(read('./js/adjust-time.js'), /o\.onAdjust\(k === 'plus' \? 10 : -10, target\)/);
});

test('sheet: Reset time keeps its Undo toast, and Set keeps the error toast of a time that does not read', () => {
  const src = read('./js/timer-view.js');
  assert.match(src, /env\(\)\.ui\.toast\('Time reset for ' \+ cur\.code \+ '\.', \{ action: \{ label: 'Undo', name: 'Undo: reset time for ' \+ cur\.code/);
  assert.match(src, /onError: \(msg\) => env\(\)\.ui\.toast\(msg, \{ kind: 'error', key: 'settime' \}\)/);
  assert.match(read('./js/adjust-time.js'), /const SET_ERROR = 'Type the time as minutes and seconds, for example 4:30\.';/);
  assert.match(read('./js/adjust-time.js'), /const sec = parseClock\(/, 'the same parser as Set time');
});

test('sheet: in a prep event the Prep / Speech choice aims ±10 s and Reset; Set always sets the speech', () => {
  const used = (target) => (target === 'prep' ? 90 : 0);
  const prep = adjustModel({ used, limit: 420, phase: 'prep' });
  assert.equal(prep.target, 'prep', 'before the speech it aims at prep');
  assert.equal(prep.digits, '1:30');
  assert.equal(prep.sub, 'Prep used');
  const html = adjustBodyHtml(prep);
  assert.equal((html.match(/type="radio" name="adjust-target"/g) || []).length, 2, 'two real radios');
  assert.match(html, /value="prep" checked/);
  assert.match(html, /aria-label="Add 10 seconds to the prep time"/);
  assert.match(html, /Type the speech time/, 'Set names the speech, never prep');
  const speech = adjustModel({ used, limit: 420, phase: 'prep', target: 'speech' });
  assert.equal(speech.target, 'speech');
  assert.match(adjustBodyHtml(speech), /value="speech" checked/);
  assert.equal(adjustModel({ used, phase: 'speech' }).target, 'speech', 'after the speech starts it aims at the speech');
  // The rule behind the Prep target: prep.js adjustPrep, +10 = 10 s more prep used.
  const t = Object.assign(fresh(), { prepMs: 60_000 });
  assert.equal(prepUsedAt(adjustPrep(t, 10, T, 420), T, 420), 70);
  // The view uses the choice, not a guess from the phase.
  const src = read('./js/timer-view.js');
  assert.match(src, /const toPrep = shared\(\) && target === 'prep';/);
  assert.doesNotMatch(src, /prepPhase\(e\.timing\) !== 'speech';\n\s*change/);
  // The sheet has at most 9 controls in a prep event (close, 2 radios, −10 s, +10 s, field, Set, Reset, primary).
  const all = adjustSheetHtml(adjustModel({ used, phase: 'prep', primary: { label: () => 'Speech started' } }));
  assert.equal((all.match(/<button|<input/g) || []).length + 1, 9);
});

// ---------- the nudge ----------

test('nudge: a stop within 5 s of the start, or a time past the limit; off with nudge: false', () => {
  assert.equal(nudgeDue({ startedAt: T, stoppedAt: T + 4000, used: 4, limit: 600 }), true, 'within 5 s');
  assert.equal(nudgeDue({ startedAt: T, stoppedAt: T + 5000, used: 5, limit: 600 }), true, 'at 5 s');
  assert.equal(nudgeDue({ startedAt: T, stoppedAt: T + 5001, used: 5, limit: 600 }), false, 'past 5 s');
  assert.equal(nudgeDue({ startedAt: T, stoppedAt: T + 600_000, used: 600, limit: 600 }), false, 'at the limit');
  assert.equal(nudgeDue({ used: 601, limit: 600 }), true, 'past the limit');
  assert.equal(nudgeDue({ startedAt: T, stoppedAt: T + 2000, used: 2, limit: 600, nudge: false }), false, 'off: short stop');
  assert.equal(nudgeDue({ used: 700, limit: 600, nudge: false }), false, 'off: past the limit');
  assert.equal(nudgeDue({}), false);
  assert.equal(nudgeDue({ startedAt: null, stoppedAt: null, used: 0, limit: 600 }), false, 'no run yet: no nudge');
  assert.equal(cardNudge(entry(fresh()), timerFace(entry(fresh()), 600, 30, T), 600, true), false, 'a speaker who has not started');
  // On the card: the quiet line opens the sheet.
  const run = { endAt: T + 600_000, startLeft: 600 }; // started at T
  const short = stoppedTiming(fresh(), run, 597, 600, 30, T + 3000);
  const e = entry(short, 'done');
  const face = timerFace(e, 600, 30, T + 4000);
  assert.equal(cardNudge(e, face, 600, true), true);
  assert.equal(cardNudge(e, face, 600, false), false, 'the nudge option turns it off');
  const fixed = entry(setUsedTiming(short, 270, T + 5000, 600, 30), 'done');
  assert.equal(cardNudge(fixed, timerFace(fixed, 600, 30, T + 6000), 600, true), false, 'a fix (Set 4:30) ends the nudge');
  assert.match(timerHtml(e, face, 600, 30, null, { nudge: true }), /<button class="b quiet small adjust-nudge" type="button" data-tact="adjust">Clock off\? Adjust<\/button>/);
  assert.doesNotMatch(timerHtml(e, face, 600, 30, null, { nudge: false }), /Clock off/);
  assert.match(read('./js/timer-view.js'), /nudge: cardNudge\(e, face, lim\(e, now\), o\.nudge\)/);
});

// ---------- the one primary ----------

const seq = (states) => states.map((s) => { const g = primaryLabel(s); return g ? g.label : null; });

test('primary: the label sequences for HI, PCC, IMP and all done, each with its own action and key', () => {
  assert.deepEqual(seq([{}, { running: true, used: 30 }, { used: 300, next: true }]), ['Start', 'Stop', 'Next speaker'], 'HI');
  const runs = ['Pro', 'Con'];
  assert.deepEqual(seq([{ runs, runIndex: -1 }, { runs, runIndex: 0, running: true, used: 30 }, { runs, runIndex: 1, running: true, used: 330 }, { runs, runIndex: 2, used: 600, next: true }]),
    ['Start Pro', 'Pro done · start Con', 'Stop', 'Next speaker'], 'PCC');
  assert.deepEqual(seq([{ phase: 'ready' }, { phase: 'prep', running: true }, { phase: 'speech', running: true, used: 10 }, { phase: 'speech', used: 200, next: true }]),
    ['Start prep', 'Speech started', 'Stop', 'Next speaker'], 'IMP');
  assert.equal(primaryLabel({ phase: 'prepStopped' }).label, 'Speech started', 'prep stopped: the speech is next');
  assert.equal(primaryLabel({ used: 300, next: false }), null, 'all done: nothing solid');
  assert.equal(primaryLabel({ runs, runIndex: 2, used: 600, next: false }), null);
  // Keys: only the button that starts, stops or resumes has startstop.
  const key = (s) => { const g = primaryLabel(s); return [g.attr, g.value, g.key]; };
  assert.deepEqual(key({}), ['tact', 'startstop', 'startstop']);
  assert.deepEqual(key({ running: true }), ['tact', 'startstop', 'startstop']);
  assert.deepEqual(key({ used: 300, next: true }), ['act', 'next', 'next']);
  assert.deepEqual(key({ runs, runIndex: 0, running: true }), ['ract', 'next', 'run-next']);
  assert.deepEqual(key({ phase: 'ready' }), ['tact', 'prep', 'startstop']);
  assert.deepEqual(key({ phase: 'prep' }), ['tact', 'speech', 'startstop']);
});

test('primary: one answer for the card, the bar and the footer (roomGo); a speaker still up with time says Resume', () => {
  assert.equal(primaryLabel({ used: 270, up: true, next: true }).label, 'Resume', 'a Set on a speaker who never started');
  const waitFace = { running: false, used: 0, phase: undefined };
  assert.equal(roomGo(primaryLabel({}), waitFace, 'next').label, 'Next speaker', 'a cross-entered speaker while others wait');
  assert.equal(roomGo(primaryLabel({}), waitFace, 'rank'), null, 'all done: nothing solid');
  assert.equal(roomGo(primaryLabel({ phase: 'ready' }), { running: false, used: 0, phase: 'ready' }, 'next').label, 'Next speaker', 'a prep event too');
  assert.equal(roomGo(primaryLabel({}), waitFace, 'timer').label, 'Start', 'the speaker up keeps Start');
  assert.match(read('./js/timer-view.js'), /return roomGo\(primaryLabel\(/, 'the footer uses the same answer');
});

test('primary on the card: one startstop key, Resume quiet after a stop, a quiet Stop while Pro runs, no solid when all done', () => {
  const done = entry(setUsedTiming(fresh(), 300, T, 600, 30), 'done');
  const dFace = timerFace(done, 600, 30, T);
  const next = timerHtml(done, dFace, 600, 30, null, { primary: 'next', go: goFor(dFace, 'next') });
  assert.match(next, /class="b primary timer-go" type="button" data-act="next" data-key="next">/);
  assert.match(next, /<button class="b quiet" type="button" data-tact="startstop" data-key="startstop">Resume<\/button>/);
  assert.equal((next.match(/data-key="startstop"/g) || []).length, 1);
  assert.doesNotMatch(next, /next-top|Next speaker:/, 'no second Next line');
  const all = timerHtml(done, dFace, 600, 30, null, { primary: 'rank', go: goFor(dFace, 'rank') });
  assert.doesNotMatch(all, /class="b primary/, 'all done: no solid button on the card');
  assert.match(all, /data-key="startstop">Resume</);
  const run = { endAt: T + 570_000, startLeft: 600 };
  const pro = entry(Object.assign(fresh(), { run }), 'speaking');
  const pFace = timerFace(pro, 600, 30, T);
  const pcc = timerHtml(pro, pFace, 600, 30, null, { primary: 'other', go: primaryLabel({ running: true, used: 30, runs: ['Pro', 'Con'], runIndex: 0 }), phaseText: 'Pro speech' });
  assert.match(pcc, /data-ract="next" data-key="run-next">[\s\S]*?Pro done · start Con</);
  assert.match(pcc, /data-tact="startstop" data-key="startstop">Stop</);
  assert.equal((pcc.match(/data-key="startstop"/g) || []).length, 1, 'only Stop has the Space key');
  assert.match(pcc, /<p class="timer-phase" id="timer-phase">Pro speech<\/p>\s*<p class="timer-word"/, 'the phase as text above the digits');
  // The card holds no fix: one quiet Adjust under the primary, with its icon and word.
  for (const html of [next, all, pcc]) {
    assert.doesNotMatch(html, /data-tact="(?:minus|plus|set|reset)"|tool-group|Set time/);
    assert.match(html, /<div class="timer-more"><button class="b quiet timer-adjust" type="button" data-tact="adjust" id="timer-adjust"><svg[^>]*><use href="#i-sliders-horizontal"\/><\/svg>Adjust<\/button><\/div>/);
  }
});

test('Space: it only starts, stops or resumes; the focus after a start or a stop goes to the startstop button', () => {
  const src = read('./js/timer-view.js');
  assert.match(src, /run\(action\) \{ if \(action !== 'startStop'\) return false;[^\n]*mainAction\(r\.current\)/, 'the key runs the main action only');
  assert.match(src, /const b = fromBar \? \(\$\('#timer-mini \[data-tact="startstop"\]'\) \|\| \$\('#timer-box \[data-key="startstop"\]'\)\) : \$\('#timer-box \[data-key="startstop"\]'\);/, 'the focus goes to a startstop button, never Next speaker (the browser test presses Space)');
  assert.doesNotMatch(src, /next-top/);
  // mainAction never moves the room on: it starts prep or starts / stops the clock.
  const main = /function mainAction\(id\) \{[\s\S]*?\n {2}\}/.exec(src)[0];
  assert.doesNotMatch(main, /next|pick/i);
  // The speaker view keeps Start / Stop only.
  assert.match(src, /function speakerMain\(\) \{[\s\S]*?mainAction\(r\.current\)/);
});

test('words: no "late" in any string of the Adjust parts', () => {
  const html = [
    adjustSheetHtml(adjustModel({ title: 'Adjust time for A12', used: () => 10, phase: 'prep', primary: { label: () => 'Stop' } })),
    timerHtml(entry(fresh()), timerFace(entry(fresh()), 600, 30, T), 600, 30, null, { nudge: true }),
  ].join('');
  assert.doesNotMatch(html, /\blate\b/i);
  for (const f of ['./js/adjust-time.js', './js/adjust-time.css']) assert.doesNotMatch(read(f), /\blate\b/i, f);
  for (const s of [{}, { running: true }, { used: 3, next: true }, { phase: 'ready' }, { phase: 'prep' }, { runs: ['Pro', 'Con'], runIndex: 0 }]) assert.doesNotMatch(primaryLabel(s).label, /late/i);
});

// ---------- the roster row menu and the speaker chips ----------

test('row menu: each item, its disabled state, Remove last as danger, no "…"', () => {
  const room = { current: 'b', entries: [{ id: 'a', code: 'A1', status: 'done' }, { id: 'b', code: 'B2', status: 'waiting' }, { id: 'c', code: 'C3', status: 'noShow' }] };
  const top = rowMenuItems(room, room.entries[0], 1);
  assert.deepEqual(top.map((i) => i.label), ['Move up', 'Move down', 'Move to end', 'Mark no show', 'Remove']);
  assert.equal(top[0].disabled, true, 'the top row cannot move up');
  assert.equal(top[1].disabled, false);
  const mid = rowMenuItems(room, room.entries[1], 2);
  assert.deepEqual(mid.map((i) => i.id), ['up', 'down', 'end', 'noshow', 'cross', 'remove']);
  const last = rowMenuItems(room, room.entries[2], 3);
  assert.equal(last[1].disabled, true, 'the last row cannot move down');
  assert.equal(last[2].disabled, true);
  assert.equal(last[3].label, 'Undo no show');
  for (const list of [top, mid, last]) {
    assert.equal(list[list.length - 1].label, 'Remove');
    assert.equal(list[list.length - 1].danger, true);
    assert.ok(list.every((i) => !/…|\.\.\./.test(i.label)));
  }
  assert.equal(rowMenuItems(room, Object.assign({}, room.entries[1], { status: 'crossEntered' }), 2)[4].label, 'Back in the room');
});

test('chips: the current chip says its word, the others a glyph; the full state is in aria-label', () => {
  const room = { current: 'b', entries: [{ id: 'a', code: 'A1', status: 'done' }, { id: 'b', code: 'B2', status: 'speaking' }, { id: 'c', code: 'C3', status: 'waiting' }] };
  assert.match(chipHtml(room, room.entries[1]), /aria-label="B2, Speaking" aria-current="true"><span class="code">B2<\/span> <span class="strip-status">Speaking<\/span>/);
  assert.match(chipHtml(room, room.entries[0]), /aria-label="A1, Done"><span class="code">A1<\/span> <span class="strip-glyph is-done"><svg[^>]*><use href="#i-circle-check"\/>/);
  assert.match(chipHtml(room, room.entries[2]), /aria-label="C3, Waiting"><span class="code">C3<\/span> <span class="strip-glyph"><svg[^>]*><use href="#i-circle"\/>/);
  assert.match(chipHtml(Object.assign({}, room, { current: 'a' }), room.entries[1]), /<use href="#i-circle-play"\/>/);
});
