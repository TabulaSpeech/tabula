// Assigned rounds, the Debate side (logic/assigned.js, js/assigned.js and the switches that hide the practice and AI
// paths on such a round). The shared rules have their own tests in core/assigned.test.mjs. Run with: node --test
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const L = require('./logic.js');

const read = (f) => fs.readFileSync(path.join(__dirname, f), 'utf8');
const LD = L.getFormat('ld');
const POLICY = L.getFormat('policy-hs');
const rules = (o = {}) => ({ points: { min: 25, max: 30, step: 0.5 }, lowPointWin: false, ties: false, ...o });
// CHANGED: the parsed round carries its kind, as every listed round does (the app no longer guesses it).
const parsed = (o = {}) => ({ panelId: 'panel-0001', panelVersion: 2, schemaVersion: 2, kind: 'debate', label: 'Round 3', start: null, end: null,
  event: { id: 'ld', name: 'Lincoln-Douglas' }, rules: { points: { min: 25, max: 30, step: 0.5 }, source: { points: { min: 25, max: 30, step: 0.5 }, low_point_win: 'yes' } }, recordingAllowed: false, state: 'open',
  source: { room: 'B-114', sides: { aff: { code: 'AB12', speakers: ['Avery Bell'] }, neg: { code: 'CD34', speakers: ['Casey Diaz'] } } }, ...o });
const round = (ballot, r = rules(), fmt = LD) => ({ ...L.formatFields(fmt), aff: { team: 'AB12', d1: '', d2: '' }, neg: { team: 'CD34', d1: '', d2: '' }, assigned: { meetId: 'meet-0001', panelId: 'panel-0001', panelVersion: 2, schemaVersion: 2, rules: r, recordingAllowed: false }, ballot });

// Why: assigned rounds are part of the app now. A link may turn them off for one page, and on again only on this computer.
// CHANGED: the switch is on (it was off until the owner turned it on). While the server is not ready, the page shows and
// calls nothing of it: core/assigned-client.js shown, and its tests.
test('flags: assignedRounds is on, and a link on the website can only turn it off', () => {
  assert.equal(L.FLAGS.assignedRounds, true);
  assert.equal(L.flagOn('assignedRounds', {}), true);
  assert.equal(L.flagOn('assignedRounds', { search: '?flags=assignedRounds:off', local: false }), false);
  const off = { ...L.FLAGS, assignedRounds: false };
  assert.equal(L.flagOn('assignedRounds', { flags: off, search: '?flags=assignedRounds:on', local: false }), false);
  assert.equal(L.flagOn('assignedRounds', { flags: off, search: '?flags=assignedRounds:on', local: true }), true);
});

// Why: opening a round must fill the judging screen with the round's codes, room and points range, and mark the round, so the AI, practice and record rules apply to it.
test('assignedRoundFields: codes, room and range from the round, and the round is marked assigned', () => {
  // const f = L.assignedRoundFields(parsed(), 'meet-0001'); // CHANGED: the round is opened under an owner (the session mark)
  const f = L.assignedRoundFields(parsed(), 'meet-0001', 'in:a:0123456789abcdef');
  assert.equal(f.aff.team, 'AB12'); assert.equal(f.neg.team, 'CD34');
  assert.equal(f.aff.d1, 'Avery Bell'); assert.equal(f.room, 'B-114'); assert.equal(f.roundName, 'Round 3');
  assert.deepEqual(f.ptsRange, { min: 25, max: 30 });
  // assert.deepEqual(f.assigned, { meetId: 'meet-0001', panelId: 'panel-0001', panelVersion: 2, schemaVersion: 2, label: 'Round 3', event: 'Lincoln-Douglas', rules: rules(), recordingAllowed: false }, // CHANGED: owner and kind
  // assert.deepEqual(f.assigned, { meetId: 'meet-0001', panelId: 'panel-0001', panelVersion: 2, schemaVersion: 2, owner: 'in:a:0123456789abcdef', kind: 'debate', label: 'Round 3', event: 'Lincoln-Douglas', rules: rules(), recordingAllowed: false }, // CHANGED: the round keeps the server's codes (what the ballot names)
  // CHANGED: names is new: the server's speaker names, to tell a name the organiser changed from one the judge typed
  assert.deepEqual(f.assigned, { meetId: 'meet-0001', panelId: 'panel-0001', panelVersion: 2, schemaVersion: 2, owner: 'in:a:0123456789abcdef', kind: 'debate', label: 'Round 3', event: 'Lincoln-Douglas', rules: rules(), recordingAllowed: false, names: { aff: ['Avery Bell', ''], neg: ['Casey Diaz', ''] }, codes: { aff: 'AB12', neg: 'CD34' } },
    'low-point win and ties are off unless the server says true');
  assert.equal(L.assignedOutboxRound(f.assigned).kind, 'debate', 'the ballot kind comes from the round');
  const on = L.assignedRoundFields(parsed({ rules: { points: { min: 25, max: 30, step: 0.5 }, source: { low_point_win: true, ties: true } } }), 'meet-0001');
  assert.deepEqual([on.assigned.rules.lowPointWin, on.assigned.rules.ties], [true, true]);
  assert.equal(L.assignedFormat(parsed()).id, 'ld');
  assert.equal(L.assignedFormat(parsed({ event: { id: 'worlds', name: '' } })), null, 'a format this copy lacks is never guessed');
});

// Why: the app checks the round's rules before it submits.
// A ballot outside the range or step, or a low-point win the event does not allow, must be stopped on the device with a
// plain reason, not sent.
test('assignedPayload: range, step and low-point win follow the round rules', () => {
  const ok = { winner: 'aff', pts: { Aff: 28.5, Neg: 28 }, rfd: 'Aff won the framework.', affFb: 'Good.', negFb: '' };
  // assert.deepEqual(L.assignedPayload(round(ok), LD).payload, { winner: 'aff', low_point_win: false, points: { Aff: 28.5, Neg: 28 }, ranks: {}, rfd: 'Aff won the framework.', comments: { aff: 'Good.', neg: '' } }); // CHANGED: the ballot names the codes it judged
  assert.deepEqual(L.assignedPayload(round(ok), LD).payload, { aff_code: 'AB12', neg_code: 'CD34', winner: 'aff', low_point_win: false, points: { Aff: 28.5, Neg: 28 }, ranks: {}, rfd: 'Aff won the framework.', comments: { aff: 'Good.', neg: '' } });
  assert.match(L.assignedPayload(round({ ...ok, pts: { Aff: 28.3, Neg: 28 } }), LD).err, /steps of 0.5/);
  assert.match(L.assignedPayload(round({ ...ok, pts: { Aff: 31, Neg: 28 } }), LD).err, /Use 25 to 30/);
  const low = { ...ok, pts: { Aff: 27, Neg: 28 } };
  assert.match(L.assignedPayload(round(low), LD).err, /does not allow a low-point win/);
  assert.equal(L.assignedPayload(round(low, rules({ lowPointWin: true })), LD).payload.low_point_win, true);
  assert.match(L.assignedPayload(round({ ...ok, rfd: ' ' }), LD).err, /reason for decision/);
});

// Why: a kept round the organiser changed must take the new teams and rules, and points given to the old teams must not go with the new codes.
test('refreshAssignedRound: new codes clear the winner and the points, and the changed side\'s comments; the RFD stays', () => {
  const kept = { ...L.assignedRoundFields(parsed(), 'meet-0001', 'device:meet-0001:r1'), ballot: { winner: 'aff', pts: { Aff: 28, Neg: 27 }, ranks: { Aff: 1 }, rfd: 'Kept RFD.', affFb: 'Kept aff.', negFb: 'Kept neg.' } };
  const changed = parsed({ panelVersion: 3, label: 'Round 3B', rules: { points: { min: 20, max: 30, step: 1 }, source: { ties: true } },
    source: { room: 'C-9', sides: { aff: { code: 'AB12', speakers: ['Avery Bell'] }, neg: { code: 'XY99', speakers: ['Riley Fox'] } } } });
  const r = L.refreshAssignedRound(kept, changed, 'meet-0001');
  assert.deepEqual([r.neg.team, r.neg.d1, r.room, r.roundName, r.ptsRange], ['XY99', 'Riley Fox', 'C-9', 'Round 3B', { min: 20, max: 30 }]);
  assert.deepEqual([r.assigned.panelVersion, r.assigned.owner, r.assigned.rules.ties, r.assigned.changed], [3, 'device:meet-0001:r1', true, true]);
  assert.deepEqual([r.ballot.winner, r.ballot.pts, r.ballot.ranks], ['', {}, {}], 'nothing given to the old teams');
  // assert.deepEqual([r.ballot.rfd, r.ballot.affFb, r.ballot.negFb], ['Kept RFD.', 'Kept aff.', 'Kept neg.']); // CHANGED: the side whose team changed loses its comments
  assert.deepEqual([r.ballot.rfd, r.ballot.affFb, r.ballot.negFb], ['Kept RFD.', 'Kept aff.', ''], 'the neg team changed: its comments go');
  const same = L.refreshAssignedRound(kept, parsed({ panelVersion: 3, source: { room: 'C-9', sides: { aff: { code: 'AB12' }, neg: { code: 'CD34' } } } }), 'meet-0001');
  assert.deepEqual([same.ballot.winner, same.ballot.pts, same.room], ['aff', { Aff: 28, Neg: 27 }, 'C-9'], 'same codes: the ballot stays');
});

// Why: in policy the app submits the ranks too. Tied ranks must be refused unless the round allows ties.
test('assignedPayload: tied ranks only when the round allows ties', () => {
  const b = { winner: 'aff', pts: { '1A': 29, '2A': 28.5, '1N': 28, '2N': 27.5 }, ranks: { '1A': 1, '2A': 2, '1N': 2, '2N': 4 }, rfd: 'Aff.' };
  assert.match(L.assignedPayload(round(b, rules(), POLICY), POLICY).err, /does not allow ties/);
  assert.deepEqual(L.assignedPayload(round(b, rules({ ties: true }), POLICY), POLICY).payload.ranks, { '1A': 1, '2A': 2, '1N': 2, '2N': 4 });
});

// Why: an assigned round has no AI and no transcription.
// If the gate did not check the round, AI controls would show before the page code runs (the boot file) or after it
// (js/caps.js).
test('page code: an assigned round turns the AI gate off in the boot file and in js/caps.js', () => {
  // CHANGED: the boot file always starts with everything off, so it does not read the round (was: its off line checked
  // round.assigned). ai-gate-dom.test.mjs runs it.
  assert.doesNotMatch(read('assets/caps-boot.js'), /localStorage|sessionStorage|location/);
  // CHANGED: the round is one part of the gate's "off" (was: its own early return, a line match). This runs the real function
  // with a server record that allows all AI and the switch on, so only the assigned round can close it.
  const src = read('js/caps.js'), at = src.indexOf('function capsGateNow('), body = src.slice(at, src.indexOf('\n}\n', at) + 2);
  const record = L.parseCaps({ ...JSON.parse(read('fixtures/platform-v2.json')).fixtures.solo.record, expiresAt: Date.now() + 60000 });
  const gate = (R) => new Function('L', 'demoOn', 'capsFixture', 'capsRecord', 'capsOff', 'R', 'aiSettings', 'navigator', 'schoolAllowsAI', body + '\nreturn capsGateNow();')(L, false, null, record, false, R, () => ({ aiTools: true }), { onLine: true }, () => true); // CHANGED: + schoolAllowsAI, yes here (ai-off.browser-test.mjs runs the real one)
  assert.equal(gate({ programId: null }).mode, 'record', 'the same person and record, in a round of their own');
  assert.deepEqual(gate({ programId: null, assigned: { meetId: 'm' } }), { mode: 'none', features: {} });
});

// Why: the app submits this round only to the organiser.
// Both practice buttons ("Send to students" in the bar and "Send to both sides" in its sheet) come from slotShown, so it
// must be false as soon as meet_id or panel_id is set.
test('page code: slotShown is false when meet_id or panel_id is set', () => {
  assert.match(read('js/judging.js'), /function slotShown\(\) \{\n(?: {2}\/\/.*\n)+ {2}if \(R\.meet_id \|\| R\.panel_id \|\| R\.assigned\) return false;/);
  const f = L.assignedRoundFields(parsed(), 'meet-0001');
  assert.equal(f.meet_id, 'meet-0001'); assert.equal(f.panel_id, 'panel-0001');
});

// Why: coach feedback is a practice path to a team. On an assigned round its panel must stay hidden.
test('page code: coach feedback checks for an assigned round', () => {
  assert.match(read('js/practice-feedback.js'), /const off=demoOn\|\|Boolean\(R\.assigned\);/);
});

// Why: an assigned round's ballot must never enter the local History.
// It leaves the device on lock + receipt or 2 days after the meet. Save to History is hidden, and its handler refuses
// too (the palette can still press it).
test('page code: Save to History refuses an assigned round', () => {
  assert.match(read('js/decide.js'), /\$\('#b-save'\)\.addEventListener\('click', async \(\) => \{\n {2}if \(R\.assigned\) return;/);
  assert.match(read('js/assigned.js'), /if \(save\) save\.hidden = Boolean\(R\.assigned\);/);
});

// Why: with the switch off, the page must not change and must call nothing new.
// The outbox exists only to delete old copies (no flush, no listener); the one-time link only leaves the address, so the
// token is not left on screen.
test('page code: with the switch off, js/assigned.js sends nothing and adds no listener', () => {
  const js = read('js/assigned.js');
  assert.match(js, /if \(asgOn\) \{\n {2}document\.addEventListener\('click'/);
  // assert.match(js, /if \(asgOn\) \{[\s\S]*window\.addEventListener\('online', \(\) => \{ asgOutbox\.online\(\); asgPushQ\.flush\(\); \}\);\n {2}asgOutbox\.flush\(\);\n {2}asgPushStart\(\);[^\n]*\n\}/); // CHANGED: the client (core/assigned-client.js) holds the listeners and the start, behind env.on
  const client = read('core/assigned-client.js');
  // assert.match(js, /if \(asgOn\) \{[\s\S]*\n {2}asgClient\.start\(\);[^\n]*\n\}/); // CHANGED: the sweep runs first, then the start, still only with the switch on
  // assert.match(js, /\nasgSweep\(\);[^\n]*\nif \(asgOn\) asgClient\.start\(\);/); // CHANGED: the sweep is guarded (a failure never stops the page)
  assert.match(js, /\ntry \{ asgSweep\(\); \} catch \{\}\nif \(asgOn\) asgClient\.start\(\);/);
  // assert.match(client, /if \(env\.on && w\.addEventListener\) \{[\s\S]*w\.addEventListener\('online', \(\) => \{ outbox\.online\(\); pushQ\.flush\(\); \}\);/); // CHANGED: back online also checks the session first
  // CHANGED: while the server has no assigned rounds (shown), back online only asks for them again.
  // CHANGED: back online the page asks at once, not at most once a minute. Old line:
  // assert.match(client, /if \(env\.on && w\.addEventListener\) \{[\s\S]*w\.addEventListener\('online', \(\) => \{ if \(!shown\(\)\) \{ wake\(\); return; \} liveCheck\(\); outbox\.online\(\); pushQ\.flush\(\); \}\);/);
  assert.match(client, /if \(env\.on && w\.addEventListener\) \{[\s\S]*w\.addEventListener\('online', \(\) => \{ if \(!shown\(\)\) \{ wake\(\{\}\); return; \} liveCheck\(\); outbox\.online\(\); pushQ\.flush\(\); \}\);/);
  assert.match(client, /\n {2}if \(env\.on\) outbox\.flush\(\);\n/);
  assert.match(client, /async function start\(\) \{\n {4}if \(!env\.on\) \{ worker\(\); return; \}/);
  // assert.match(js, /asgCloseNotices\(null\);\n {2}if \(!asgOn\) return;\n {2}asgOutbox\.release\(\);/, 'a session change sends nothing with the switch off'); // CHANGED: the session change is the client's sessionSeen
  // CHANGED: shown is false with the switch off, and also while the server has no assigned rounds.
  // CHANGED: shown goes through active (the switch, and a page that may still write). Old line:
  // assert.match(client, /const shown = \(\) => Boolean\(env\.on\) && /);
  assert.match(client, /const shown = \(\) => active\(\) && /);
  assert.match(client, /const active = \(\) => Boolean\(env\.on\) && live\(\);/);
  assert.match(client, /closeNotices\(null\);\n {4}if \(!shown\(\)\) return true;\n {4}outbox\.release\(\);/, 'a session change sends nothing with the switch off');
  assert.match(js, /createAssignedClient\(\{\n {2}store, keys: ASG_KEYS, on: asgOn,/);
  // assert.match(js, /function asgWorker\(\) \{\n {2}if \(!asgOn\) return Promise\.resolve\(false\);/, 'no worker record with the switch off'); // CHANGED: with the switch off an old record is emptied (only where push was used)
  // assert.match(js, /if \(!asgOn\) return store\.get\(ASG_PUSH, null\) == null \? Promise\.resolve\(false\) : ASG\.writeWorkerState\(\{\}, /, 'with the switch off: no record, or an emptied one'); // CHANGED: the worker record is the client's
  // assert.match(client, /if \(!env\.on\) return store\.get\(K\.push, null\) == null \? Promise\.resolve\(false\) : writeWorkerState\(\{\}, env\.workerScope\);/, 'with the switch off: no record, or an emptied one'); // CHANGED: the emptied record is also pending, so the worker fetches nothing
  // assert.match(client, /if \(!env\.on\) return store\.get\(K\.push, null\) == null \? Promise\.resolve\(false\) : clearWorker\(env\.workerScope\);/, 'with the switch off: no record, or an emptied one'); // CHANGED: and push is turned off here (offPush)
  // assert.match(client, /if \(!env\.on\) return store\.get\(K\.push, null\) == null \? Promise\.resolve\(false\) : offPush\(\);/, 'with the switch off: no record, or an emptied one'); // CHANGED: once done, the queue key goes
  // assert.match(client, /if \(!env\.on\) return store\.get\(K\.push, null\) == null \? Promise\.resolve\(false\) : offPush\(\)\.then\(\(\) => \{ store\.del\(K\.push\); return true; \}\);/, 'with the switch off: no record, or an emptied one'); // CHANGED: one shared helper, pushOffOnce
  assert.match(client, /if \(!env\.on\) return pushOffOnce\(store, K\.push, env\.workerScope, w\.navigator\);/, 'with the switch off: no record, or an emptied one');
  assert.match(client, /export function pushOffOnce\(store, pushKey, scope, nav = globalThis\.navigator\) \{\n {2}if \(store\.get\(pushKey, null\) == null\) return Promise\.resolve\(false\);\n {2}return turnOffPush\(scope, nav\)\.then\(\(\) => \{ store\.del\(pushKey\); return true; \}\);/);
  // assert.match(client, /async function offPush\(\) \{\n {4}await clearWorker\(env\.workerScope\);/); // CHANGED: one shared routine (turnOffPush), also for Speech Events
  // assert.match(client, /const offPush = \(\) => turnOffPush\(env\.workerScope, w\.navigator\);/); // CHANGED: pushOffOnce (above) calls turnOffPush
  assert.match(client, /export async function turnOffPush\(scope, nav = globalThis\.navigator\) \{\n {2}await clearWorker\(scope\);/);
  // assert.equal((js.match(/asgOutbox\.flush\(/g) || []).length, 1, 'the only flush is inside the switch'); // CHANGED: the flush is the client's
  assert.equal((js.match(/\.flush\(/g) || []).length, 0, 'the page itself never flushes');
  // assert.equal((client.match(/outbox\.flush\(/g) || []).length, 1, 'the only flush is behind env.on'); // CHANGED: a second flush after a live check, also behind env.on
  // CHANGED: a new link sends a ballot that waited for it, so there is one more. Old line:
  // assert.equal((client.match(/outbox\.flush\(/g) || []).length, 2, 'two flushes, each behind env.on');
  assert.equal((client.match(/outbox\.flush\(/g) || []).length, 3, 'three flushes, each behind env.on');
  assert.equal((client.match(/if \(env\.on[^\n]*\) outbox\.flush\(\);/g) || []).length, 2, 'each one is behind env.on');
  assert.match(js, /history\.replaceState\(null, '', location\.pathname \+ location\.search \+ \(asgOn && link \? ASG\.meetHash\(link\.meetId\) : ''\)\);\n {2}if \(!asgOn \|\| !link\) \{ asgBadLink\(\); return; \}/); // CHANGED: a link that is not right says so (only with the switch on)
  assert.match(js, /function asgBadLink\(\) \{ if \(asgOn\) toast\(/);
  // assert.match(js, /function renderAssigned\(\) \{\n(?: {2}.*\n){6} {2}if \(!asgOn\) return;/); // CHANGED: the code-field locks also hold with the switch off
  // assert.match(js, /function renderAssigned\(\) \{\n(?: {2}.*\n){11} {2}if \(!asgOn\) return;/); // CHANGED: three more lines, which only set the words of the New round button (the next check)
  // CHANGED: the names of a side cannot be typed over when the organiser gives both (two lines more). Old line:
  // assert.match(js, /function renderAssigned\(\) \{\n(?: {2}.*\n){14} {2}if \(!asgOn\) return;/);
  assert.match(js, /function renderAssigned\(\) \{\n(?: {2}.*\n){16} {2}if \(!asgOn\) return;/);
  assert.match(js, /\n {2}const fresh = document\.getElementById\('new-round'\), words = R\.assigned \? 'New round' : 'New round \(clear all\)';\n {2}if \(fresh && fresh\.textContent !== words\) fresh\.textContent = words;\n {2}if \(!asgOn\) return;/);
  assert.doesNotMatch(js, /console\./, 'nothing here writes to the console, so a token never reaches a log');
});

// Why: a saved round file can go to another judge.
// If it carried the assigned mark, that judge's app would submit the ballot to the first judge's panel. Opening a file
// drops it, as it drops another judge's school.
test('page code: opening a round file drops the assigned mark; a link opened on a running page leaves the address', () => {
  // CHANGED: an opened file keeps the school it names (was: programId: null). The assigned round still never comes back.
  assert.match(read('js/core.js'), /\.\.\.L\.openedSchool\(opened\.round\), assigned: undefined, meet_id: undefined, panel_id: undefined, aiConsent: null \}\);/);
  // assert.match(read('js/assigned.js'), /window\.addEventListener\('hashchange', asgTakeLink\);/); // CHANGED: the first link is taken in <head> (assets/link-boot.js)
  assert.match(read('js/assigned.js'), /window\.addEventListener\('hashchange', \(\) => asgTakeLink\(\)\);/);
  assert.match(read('index.html'), /<head>[\s\S]*<script src="assets\/link-boot\.js"><\/script>[\s\S]*<\/head>/);
});

// Why: an assigned round must never leave the device in a round file or a backup, and a dropped ballot must clear its round at once.
// These lines are the wiring; assigned.browser-test.mjs runs the sweep and the backup filter.
test('page code: round files refuse an assigned round, backups filter it, a dropped ballot sweeps', () => {
  assert.match(read('js/core.js'), /async function saveRoundFile\(strict\) \{\n {2}if \(R\.assigned\) \{ toast\(ASG_STAYS\); return; \}/);
  assert.match(read('js/decide.js'), /const kept = asgBackupParts\(all, await readAllDocs\(\)\);[^\n]*\n {4}backup = L\.buildBackup\(kept\.storage, kept\.docs, \{ includeKeys \}\);/);
  assert.match(read('js/assigned.js'), /dropped: \(\) => asgSweep\(\),/);
  // assert.match(read('js/assigned.js'), /\nasgSweep\(\); \/\/ with the switch on or off/); // CHANGED: guarded, so a failure never stops the page
  assert.match(read('js/assigned.js'), /\/\/ With the switch on or off: copies the device must no longer keep go at every page start[^\n]*\n[^\n]*\ntry \{ asgSweep\(\); \} catch \{\}/);
});

// Why: push must be registered again on every sign-in and sign-out.
// ApplyProfile is the one place that changes the signed-in state, so the hook must be there.
test('page code: the sign-in state change calls the push registration', () => {
  assert.match(read('js/account.js'), /function applyProfile\(next\) \{[\s\S]*?acctProfile = next;\n.*\n {2}if \(typeof asgAccountChanged === 'function'\) asgAccountChanged\(next\);/);
});

// Why: the link must leave the address before any request goes out: link-boot.js runs right after the demo sandbox.
// The sandbox stays the first script (it must swap storage before any code reads it); it sends nothing and reads no link.
test('link-boot.js runs right after the demo sandbox in both apps, before any font or other script', () => {
  assert.match(read('index.html'), /<head>\n<meta charset="utf-8">\n<script src="assets\/demo-boot\.js"><\/script>\n<script src="assets\/link-boot\.js"><\/script>\n/);
  assert.match(read('events/index.html'), /<head>\n<meta charset="utf-8">\n<script src="\.\.\/assets\/demo-boot\.js"><\/script>\n<script src="\.\.\/assets\/link-boot\.js"><\/script>\n/);
});

// Why: Check again is the judge's own tap, so in both apps it must go through the client's checkAgain (a session check first).
test('Check again: both apps call the client checkAgain', () => {
  assert.match(read('js/assigned.js'), /else if \(a === 'reload'\) asgClient\.checkAgain\(\);/);
  assert.match(read('events/js/assigned-screen.js'), /if \(d\.asgReload !== undefined\) \{ part\.checkAgain\(\); return; \}/);
});

// Why: the server compares a ballot's codes exactly, so the ballot must name the codes the server sent, never the fields on screen.
test('assignedPayload: the codes are the server\'s as stored, also when the screen fields changed', () => {
  const f = L.assignedRoundFields(parsed({ source: { room: 'B-114', sides: { aff: { code: 'ab12' }, neg: { code: 'CD34' } } } }), 'meet-0001', 'device:meet-0001:r1');
  const r = { ...L.formatFields(LD), ...f, aff: { ...f.aff, team: 'XX' }, ballot: { winner: 'aff', pts: { Aff: 28.5, Neg: 28 }, rfd: 'Clear.', affFb: '', negFb: '' } };
  const p = L.assignedPayload(r, LD).payload;
  assert.deepEqual([p.aff_code, p.neg_code], ['ab12', 'CD34']);
});

// Why: a ballot refused as changed at the same panel version must let the round take the organiser's codes again on reopen; an unchanged round must not reset.
test('assignedRoundChanged: a new version or other codes at the same version; not when nothing changed', () => {
  const kept = L.assignedRoundFields(parsed(), 'meet-0001', 'x');
  assert.equal(L.assignedRoundChanged(kept, parsed()), false);
  assert.equal(L.assignedRoundChanged(kept, parsed({ panelVersion: 3 })), true);
  assert.equal(L.assignedRoundChanged(kept, parsed({ source: { room: 'B-114', sides: { aff: { code: 'AB12' }, neg: { code: 'ZZ01' } } } })), true);
  assert.equal(L.assignedRoundChanged({ ...kept, aff: { ...kept.aff, team: 'XX' } }, parsed()), false, 'an edit on screen is not a change of the round');
});

// Why: on an assigned round the teams are the organiser's, so the team codes are read-only and Paste and Swap do nothing, also with the switch off.
test('page code: an assigned round locks the team codes and the paste panel', () => {
  const js = read('js/assigned.js'), pairing = read('js/pairing.js');
  assert.match(js, /for \(const el of document\.querySelectorAll\('\[data-bind="aff\.team"\], \[data-bind="neg\.team"\]'\)\) el\.readOnly = Boolean\(R\.assigned\);/);
  assert.match(js, /if \(paste\) paste\.style\.display = R\.assigned \? 'none' : '';/);
  assert.match(pairing, /pasteFill\.addEventListener\('click', \(\) => \{\n {2}if \(R\.assigned\) return;/);
  assert.match(pairing, /\$\('#paste-round-swap'\)\.addEventListener\('click', async \(\) => \{\n {2}if \(R\.assigned\) return;/);
});

// Why: "Check it before you send." must not cover the server's last word, and must end only when a ballot was queued; My rounds opens with a session check.
test('page code: the check line and the first My rounds load', () => {
  const js = read('js/assigned.js');
  // assert.match(js, /line\.textContent = R\.assigned\.changed && !ASG\.sentForGood\(item\) \? ASG\.TEXT\.roundChanged : ASG\.itemLine\(item\);/); // CHANGED: the line never covers the server's own text (core changedLineShows)
  // assert.match(js, /line\.textContent = R\.assigned\.changed && ASG\.changedLineShows\(item\) \? ASG\.TEXT\.roundChanged : ASG\.itemLine\(item\);/); // CHANGED: the line reads the round copy's list number
  // assert.match(js, /line\.textContent = R\.assigned\.changed && ASG\.changedLineShows\(item, R\.assigned\.listSeq\) \? ASG\.TEXT\.roundChanged : ASG\.itemLine\(item, R\.assigned\.listSeq\);/); // CHANGED: the one line under Submit also says what is missing and that changes are not sent; the organiser's change still comes first
  assert.match(js, /const said = ASG\.itemLine\(item, R\.assigned\.listSeq\);\n {2}const text = reopen \? ASG\.TEXT\.changedAfter : check && ASG\.changedLineShows\(item, R\.assigned\.listSeq\) \? ASG\.TEXT\.roundChanged/);
  assert.match(js, /if \(R\.assigned\.changed && ASG\.queued\(item\)\) \{/);
  assert.match(js, /if \(!asgClient\.link\(\)\) asgClient\.loadChecked\(\);/);
  assert.match(read('events/js/assigned-screen.js'), /if \(part\.meet\(\) && !part\.link\(\)\) part\.loadChecked\(\);/);
});

// Why: a ballot refused as changed at the same panel version is stuck unless reopening takes other codes too, so both apps reopen on the full change test.
test('page code: both apps reopen a round on a new version or other codes', () => {
  // assert.match(read('js/assigned.js'), /if \(R\.assigned && L\.assignedRoundChanged\(R, r\)\) R = L\.refreshAssignedRound\(R, r, asgMeet\(\)\);/); // CHANGED: a ballot refused as changed reopens in full too
  // assert.match(read('js/assigned.js'), /if \(R\.assigned && \(refused \|\| L\.assignedRoundChanged\(R, r\)\)\) R = L\.refreshAssignedRound\(R, r, asgMeet\(\)\);\n {2}if \(refused\) asgClient\.reopened\(asgMeet\(\), r\.panelId\);/); // CHANGED: every open that takes the server's fields marks the ballot opened again
  // assert.match(read('js/assigned.js'), /const took = !\(back && back\.assigned\) \|\| refused \|\| L\.assignedRoundChanged\(R, r\);\n {2}if \(back && back\.assigned && took\) R = L\.refreshAssignedRound\(R, r, asgMeet\(\)\);\n {2}if \(took\) asgClient\.reopened\(asgMeet\(\), r\.panelId\);/); // CHANGED: every open is told to the outbox (it counts only from a list newer than a refusal)
  // assert.match(read('js/assigned.js'), /if \(back && back\.assigned && \(refused \|\| L\.assignedRoundChanged\(R, r\)\)\) R = L\.refreshAssignedRound\(R, r, asgMeet\(\)\);\n {2}asgClient\.reopened\(asgMeet\(\), r\.panelId\);/); // CHANGED: the copy keeps its list number, and a copy from a newer list is never rewritten
  // Old: the same with "|| L.assignedRoundChanged(R, r)) R = L.refreshAssignedRound(...)" and nothing else. CHANGED: when only the room, the time or the panel changed, the round takes that and there is nothing to check; between the two lines a ballot that went comes back on the page when a change was undone
  // CHANGED: a ballot that went as it is on the page keeps its names. Old line:
  // assert.match(read('js/assigned.js'), /if \(back && back\.assigned && !newer\) R = asgClient\.refusedChanged\(asgMeet\(\), r\.panelId\) \|\| L\.assignedCodesChanged\(R, r\) \? L\.refreshAssignedRound\(R, r, asgMeet\(\)\) : L\.takeAssignedPlace\(R, r, listSeq\);\n[\s\S]{0,680}\n {2}if \(R\.assigned && !newer\) R\.assigned = \{ \.\.\.R\.assigned, listSeq \};/);
  assert.match(read('js/assigned.js'), /if \(back && back\.assigned && !newer\) R = asgClient\.refusedChanged\(asgMeet\(\), r\.panelId\) \|\| L\.assignedCodesChanged\(R, r\) \? L\.refreshAssignedRound\(R, r, asgMeet\(\)\) : L\.takeAssignedPlace\(R, r, listSeq, asgSentAsShown\(R\)\);\n[\s\S]{0,680}\n {2}if \(R\.assigned && !newer\) R\.assigned = \{ \.\.\.R\.assigned, listSeq \};/);
  // assert.match(read('events/js/assigned.js'), /if \(assignedRoomChanged\(have, round\)\) env\.saveRoom\(refreshAssignedRoom\(have, round\)\);/); // CHANGED: a ballot refused as changed reopens in full too
  // assert.match(read('events/js/assigned.js'), /if \(refused \|\| assignedRoomChanged\(have, round\)\) env\.saveRoom\(refreshAssignedRoom\(have, round\)\);\n {6}if \(refused\) client\.reopened\(meetId, panelId\);/); // CHANGED: every open that takes the server's fields marks the ballot opened again
  // assert.match(read('events/js/assigned.js'), /if \(took\) \{ env\.saveRoom\(refreshAssignedRoom\(have, round\)\); client\.reopened\(meetId, panelId\); \}/); // CHANGED: every open is told to the outbox
  // assert.match(read('events/js/assigned.js'), /if \(refused \|\| assignedRoomChanged\(have, round\)\) env\.saveRoom\(refreshAssignedRoom\(have, round\)\);\n {6}client\.reopened\(meetId, panelId\);/); // CHANGED: the room keeps its list number, and a room from a newer list is never rewritten
  assert.match(read('events/js/assigned.js'), /if \(Number\.isFinite\(have\.assigned\.listSeq\) && !\(listSeq >= have\.assigned\.listSeq\)\) return have\.id;/);
  // Old: "if (refused || assignedRoomChanged(have, round)) env.saveRoom(refreshAssignedRoom(have, round, listSeq));". CHANGED: with the same entries and only another room, or the ballot in, there is no "Check it before you send."
  assert.match(read('events/js/assigned.js'), /if \(refused \|\| assignedRoomChanged\(have, round\)\) \{[\s\S]{0,200}const next = refreshAssignedRoom\(have, round, listSeq\)/);
  // assert.match(read('events/js/assigned.js'), /env\.saveRoom\(room\);\n {4}client\.reopened\(meetId, panelId\);/); // CHANGED: a new room keeps its list number instead (no reopen call)
  assert.match(read('events/js/assigned.js'), /assignedRoomOpts\(round, env\.data, meetId, env\.now\(\), by, listSeq\)/);
});

// Why: a side code that is blank or not text could never match the panel, so such a round must not open (the row says to ask the organiser).
test('assignedCodesOk: both sides need a text code', () => {
  assert.equal(L.assignedCodesOk(parsed()), true);
  assert.equal(L.assignedCodesOk(parsed({ source: { sides: { aff: { code: 'AB12' }, neg: { code: '  ' } } } })), false);
  assert.equal(L.assignedCodesOk(parsed({ source: { sides: { aff: { code: 12 }, neg: { code: 'CD34' } } } })), false);
  const js = read('js/assigned.js');
  assert.match(js, /if \(!r \|\| !fmt \|\| !L\.assignedCodesOk\(r\)\) return;/);
  assert.match(js, /: !L\.assignedCodesOk\(r\) \? `<span class="muted">\$\{escapeHtml\(ASG\.TEXT\.codesUnusable\)\}<\/span>`/);
});

// Why: the session or the list may change while "Open this round?" is up (another page), so the round must still be listed, with an owner, after the answer.
test('page code: Open checks the round and its owner again after the question', () => {
  // assert.match(read('js/assigned.js'), /if \(!res \|\| !res\.value\) return;\n(?: {4}\/\/.*\n)* {4}r = asgClient\.listed\(panelId\);\n {4}if \(!r \|\| !asgClient\.ownerFor\(asgMeet\(\)\)\) return;/); // CHANGED: every check again (the format and the codes too)
  // assert.match(read('js/assigned.js'), /if \(!res \|\| !res\.value\) return;\n(?: {4}\/\/.*\n)* {4}r = asgClient\.listed\(panelId\);\n {4}fmt = r && L\.assignedFormat\(r\);\n {4}if \(!r \|\| !fmt \|\| !L\.assignedCodesOk\(r\) \|\| !asgClient\.ownerFor\(asgMeet\(\)\)\) return;/); // CHANGED: and no load out (Open waits for the newer list)
  // assert.match(read('js/assigned.js'), /if \(!res \|\| !res\.value\) return;\n(?: {4}\/\/.*\n)* {4}r = asgClient\.listed\(panelId\);\n {4}fmt = r && L\.assignedFormat\(r\);\n {4}if \(!r \|\| !fmt \|\| !L\.assignedCodesOk\(r\) \|\| !asgClient\.ownerFor\(asgMeet\(\)\) \|\| asgClient\.busy\(\)\) return;/); // CHANGED: a load out shows the loading line (it no longer returns without a word)
  // assert.match(read('js/assigned.js'), /if \(!res \|\| !res\.value\) return;\n(?: {4}\/\/.*\n)* {4}r = asgClient\.listed\(panelId\);\n {4}fmt = r && L\.assignedFormat\(r\);\n {4}if \(!r \|\| !fmt \|\| !L\.assignedCodesOk\(r\) \|\| !asgClient\.ownerFor\(asgMeet\(\)\)\) return;\n {4}if \(asgClient\.busy\(\)\) \{ toast\(ASG\.TEXT\.loading\); return; \}/); // CHANGED: ask() gives true or false here, never an object, so a yes was read as a no and the round never opened
  assert.match(read('js/assigned.js'), /if \(!res\) return;\n(?: {4}\/\/.*\n)* {4}r = asgClient\.listed\(panelId\);\n {4}fmt = r && L\.assignedFormat\(r\);\n {4}if \(!r \|\| !fmt \|\| !L\.assignedCodesOk\(r\) \|\| !asgClient\.ownerFor\(asgMeet\(\)\)\) return;\n {4}if \(asgClient\.busy\(\)\) \{ toast\(ASG\.TEXT\.loading\); return; \}/);
});

// Why: the outbox tells a refused version and codes from new ones only if each app passes the codes its ballot names.
test('both apps pass the codes the ballot names to the outbox', () => {
  const f = L.assignedRoundFields(parsed(), 'meet-0001', 'x');
  assert.deepEqual(L.assignedOutboxRound(f.assigned).codes, ['AB12', 'CD34']);
  assert.equal(L.assignedOutboxRound({ ...f.assigned, listSeq: 7 }).listSeq, 7, 'and the list number of the round copy');
  // assert.match(read('events/js/assigned.js'), /kind: a\.kind, codes: out\.payload\.codes \}, out\.payload\);/); // CHANGED: the room's list number goes with the codes
  assert.match(read('events/js/assigned.js'), /kind: a\.kind, codes: out\.payload\.codes, listSeq: a\.listSeq \}, out\.payload\);/);
});

// Why: an Open tap while a load is out would open from the older list; both apps turn Open off until the newer list is in.
test('page code: Open is off while a load is out', () => {
  // assert.match(read('js/assigned.js'), /\$\{open \|\| asgClient\.busy\(\) \? ' disabled' : ''\}/); // CHANGED: the open round's button loads nothing, it goes back to the ballot, so it is never off
  assert.match(read('js/assigned.js'), /\$\{!open && asgClient\.busy\(\) \? ' disabled' : ''\}/);
  assert.match(read('events/js/assigned-screen.js'), /data-asg-open="\$\{esc\(r\.panelId\)\}"\$\{busy \? ' disabled' : ''\}/);
  // assert.match(read('events/js/assigned-screen.js'), /Boolean\(env\.data\.events\.get\(r\.event\.id\)\), part\.busy\(\)\)/); // CHANGED: the row also says whether it is the big card
  assert.match(read('events/js/assigned-screen.js'), /Boolean\(env\.data\.events\.get\(r\.event\.id\)\), part\.busy\(\), big\)/);
});

// Why: starting a new round must never throw away an assigned round that could not be kept (storage full): its unsent ballot would be lost.
test('page code: a new round changes nothing when the assigned round cannot be kept', () => {
  // CHANGED: also when the round another page has open cannot be kept (it was lost before).
  // assert.match(read('js/core.js'), /function startNewRound\(fmt\) \{\n(?: {2}\/\/.*\n)* {2}const kept = asgKeepRound\(\);\n {2}if \(R\.assigned && !kept\) \{ toast\('The assigned round could not be kept, so nothing was changed\.'\); return; \}\n {2}resetting = true; stopAll\(\);/); // CHANGED: the clocks stop before the keep (the kept round keeps its time)
  // assert.match(read('js/core.js'), /function startNewRound\(fmt\) \{\n(?: {2}\/\/.*\n)* {2}stopAll\(\);.*\n {2}const kept = asgKeepRound\(\);\n {2}if \(R\.assigned && !kept\) \{ toast\('The assigned round could not be kept, so nothing was changed\.'\); return; \}\n {2}resetting = true;/); // CHANGED: the line says the clock is paused (the clocks stop before the keep)
  assert.match(read('js/core.js'), /function startNewRound\(fmt\) \{\n(?: {2}\/\/.*\n)* {2}stopAll\(\);.*\n {2}const kept = asgKeepRound\(\);\n {2}if \(\(R\.assigned && !kept\) \|\| !asgKeepOther\(\)\) \{ toast\('The assigned round could not be kept, so nothing else was changed\. Its clock is paused\.'\); return; \}\n {2}resetting = true;/);
  assert.match(read('js/core.js'), /\n {2}stopAll\(\);\n {2}if \(keepAssigned && !\(typeof asgKeepRound === 'function' && asgKeepRound\(\)\)\) \{\n {4}for \(const d of opened\.docs\) await docStore\.del\(d\.id\)/, 'a round file stops the clocks before the keep too, and takes its new docs out again when the keep fails');
});

// Why: a restore must stop, with the old data kept, when the open assigned round cannot be kept; a tapped notice must load its meet also while My rounds is open.
test('page code: restore stops when the assigned round cannot be kept; an open sheet loads a switched meet', () => {
  const js = read('js/assigned.js');
  assert.match(js, /if \(R\.assigned && !asgKeepRound\(\)\) throw new Error\('The assigned round could not be kept, so nothing was changed\.'\);/);
  assert.match(read('js/decide.js'), /let parts;\n {2}try \{\n(?: {4}\/\/.*\n)* {4}parts = typeof asgRestoreParts === 'function'/);
  // assert.match(js, /if \(!wrap\.hidden\) \{ if \(!asgClient\.link\(\) && !asgClient\.rounds\(\) && !asgClient\.busy\(\)\) asgClient\.loadChecked\(\); return; \}/); // CHANGED: always a load (one already out runs once more after it)
  assert.match(js, /if \(!wrap\.hidden\) \{ if \(!asgClient\.link\(\)\) asgClient\.loadChecked\(\); return; \}/);
  // assert.match(js, /\(hidden \? Promise\.resolve\(\) : docStore\.clearRound\(oldId\)\)/); // CHANGED: the docs stay only when the note was written
  // assert.match(js, /\(hidden && noted \? Promise\.resolve\(\) : docStore\.clearRound\(oldId\)\)/); // CHANGED: a failed delete notes the round as lost (asgClearDocs)
  assert.match(js, /\(hidden && noted \? Promise\.resolve\(\) : asgClearDocs\(oldId, oldMeet\)\)/);
});

// Why: opening a kept round must not delete its kept copy until the round on screen is saved, or a failed save would lose it.
test('page code: the kept copy goes only after the round on screen is saved', () => {
  // CHANGED: a save can put the round with the kept ones (another page has an ordinary round open), so the copy goes only when the open round is really this one.
  assert.match(read('js/assigned.js'), /if \(save\(\) && \(store\.get\(STORE, null\) \|\| \{\}\)\.id === R\.id\) \{ delete drafts\[key\]; store\.set\(ASG_DRAFTS, drafts\); \}/);
});

// Why: the docs of a hidden assigned round that could not be kept (storage full) must never go into a backup.
test('page code: the docs of a hidden round that could not be kept stay out of backups', () => {
  const js = read('js/assigned.js');
  // assert.match(js, /if \(hidden && !kept\) \{ const lost = store\.get\(ASG_LOST, null\); store\.set\(ASG_LOST,/); // CHANGED: the note keeps the meet, and a failed note deletes the docs at once
  assert.match(js, /if \(hidden && !kept\) \{ const lost = store\.get\(ASG_LOST, null\); noted = store\.set\(ASG_LOST, \[\.\.\.\(Array\.isArray\(lost\) \? lost : \[\]\), \{ id: oldId, meetId: oldMeet \}\]\) !== false; \}/);
  // assert.match(js, /\(hidden && noted \? Promise\.resolve\(\) : docStore\.clearRound\(oldId\)\)/, 'a note that cannot be written: the docs go at once'); // CHANGED: a failed delete notes the round as lost (asgClearDocs)
  assert.match(js, /\(hidden && noted \? Promise\.resolve\(\) : asgClearDocs\(oldId, oldMeet\)\)/, 'a note that cannot be written: the docs go at once');
  // assert.match(js, /const ended = lostNow\.filter\(\(x\) => x && over\.has\(x\.meetId\)\);\n {4}for \(const x of ended\) docStore\.clearRound\(x\.id\);/, 'the docs and the note go with the meet'); // CHANGED: the note goes only once its docs' delete resolved
  assert.match(js, /ended\.map\(\(x\) => docStore\.clearRound\(x\.id\)\.then\(\(ok\) => \(ok \? x\.id : null\), \(\) => null\)\)/, 'the docs go with the meet');
  // CHANGED: knows, not hasMeet: a record with no date never says that the meet is over, so the docs would stay for ever.
  assert.match(js, /lostNow\.filter\(\(x\) => x && x\.id && \(over\.has\(x\.meetId\) \|\| !asgOutbox\.knows\(x\.meetId\)\)\)/, 'a note whose meet record is gone is tried again');
  assert.match(js, /store\.set\(ASG_LOST, cur\.filter\(\(x\) => !\(x && done\.has\(x\.id\)\)\)\)/, 'a note goes only after its docs did');
  // assert.match(js, /const lost = store\.get\(ASG_LOST, null\);\n {2}if \(Array\.isArray\(lost\)\) lost\.forEach\(\(id\) => ids\.add\(id\)\);/); // CHANGED: entries are { id, meetId }
  assert.match(js, /const lost = store\.get\(ASG_LOST, null\);\n {2}if \(Array\.isArray\(lost\)\) lost\.forEach\(\(x\) => \{ if \(x && x\.id\) ids\.add\(x\.id\); \}\);/);
  assert.match(js, /localStorage\.getItem\('tabula\.assignedLost\.v1'\)/);
});

// Why: a room named "Room 103" showed as "Room Room 103". The word is added only to a name that lacks it.
test('assignedRoomLabel: "Room" is not said twice', () => {
  for (const [name, want] of [['103', 'Room 103'], ['B-114', 'Room B-114'], ['Room 103', 'Room 103'], ['ROOM 7', 'ROOM 7'], ['room9', 'room9'], ['Roomy Hall', 'Room Roomy Hall'], ['', ''], [undefined, '']]) {
    assert.equal(L.assignedRoomLabel(name), want, String(name));
  }
});

// Why: a score off the step must read as a plain problem in the ballot check, and a judge's own round has no step.
test('ballotStillNeeded: a score off the step of an assigned round is named; without a step nothing is new', () => {
  const ballot = { winner: 'aff', pts: { Aff: '28.3', Neg: '28' }, rfd: 'Aff won the framework.' };
  const at = (range) => L.ballotStillNeeded(ballot, { range, format: LD }).other;
  assert.deepEqual(at({ min: 25, max: 30, step: 0.5 }), ['Aff has 28.3. Use steps of 0.5, from 25 to 30.']);
  assert.deepEqual(at({ min: 25, max: 30 }), []);
  assert.deepEqual(at({ min: 28.5, max: 30, step: 0.5 }), ['Aff has 28.3, outside 28.5–30.', 'Neg has 28, outside 28.5–30.']);
});

// Why: points go by position (1A, 2A). When the organiser swaps two speakers, old names on screen give the points to the wrong student; but a name the judge typed must not go for a new room.
test('takeAssignedPlace: a name the organiser changed is taken, a name the judge typed stays', () => {
  const at = (panelVersion, speakers) => ({ ...parsed({ source: { room: 'Library', sides: { aff: { code: 'AB12', speakers }, neg: { code: 'CD34' } } } }), panelVersion });
  const kept = { ...L.assignedRoundFields(at(1, ['Ann', 'Bo']), 'meet-0001', 'me'), ballot: {} };
  const names = (r) => [r.aff.d1, r.aff.d2, r.neg.d1];
  assert.deepEqual(names(L.takeAssignedPlace(kept, at(2, ['Bo', 'Ann']), 2)), ['Bo', 'Ann', ''], 'swapped');
  const typed = { ...kept, aff: { ...kept.aff, d1: 'Anna' }, neg: { ...kept.neg, d1: 'Cy' } };
  // CHANGED: when the organiser gives both names of a side, they stand as the organiser has them. Old line:
  // assert.deepEqual(names(L.takeAssignedPlace(typed, at(2, ['Ann', 'Bo']), 2)), ['Anna', 'Bo', 'Cy'], 'only the room or the version changed');
  assert.deepEqual(names(L.takeAssignedPlace(typed, at(2, ['Ann', 'Bo']), 2)), ['Ann', 'Bo', 'Cy'], 'only the room or the version changed');
  const one = { ...typed, assigned: { ...typed.assigned, names: { aff: ['Ann', ''], neg: ['', ''] } } };
  assert.deepEqual(names(L.takeAssignedPlace(one, at(2, ['Ann', '']), 2)), ['Ann', 'Bo', 'Cy'], 'one name given: the other box stays the judge\'s');
  assert.deepEqual(names(L.takeAssignedPlace(typed, at(2, ['', '']), 2)), ['Anna', '', 'Cy'], 'names taken away: a typed one stays');
});

// Why: points and ranks go by place, and the organiser may change the names of a team after the judge has given them. A number
// stood beside another student, or went to one the judge had never rated, with no message.
test('new names from the organizer: every number stays with its student, and a new student starts empty', () => {
  const listed = (id, names, v = 1) => parsed({ panelVersion: v, event: { id, name: '' }, source: { room: '', sides: { aff: { code: 'AB12', speakers: names }, neg: { code: 'CD34', speakers: ['Cy Eck', 'Dee Fox'] } } } });
  for (const [id, [a1, a2, n1, n2], ranked] of [['pf', ['Pro1', 'Pro2', 'Con1', 'Con2'], false], ['policy-hs', ['1A', '2A', '1N', '2N'], true]]) {
    const fmt = L.getFormat(id), ballot = { winner: 'aff', pts: { [a1]: 29, [a2]: 28, [n1]: 27.5, [n2]: 27 }, ranks: ranked ? { [a1]: 1, [a2]: 2, [n1]: 3, [n2]: 4 } : {}, rfd: 'Clear.' };
    const start = (names, b = ballot) => ({ ...L.formatFields(fmt), ...L.assignedRoundFields(listed(id, names), 'meet-0001', 'me'), ballot: b });
    const both = ['Ben Cole', 'Ana Díaz'], base = start(both), take = (r, names, hold) => L.takeAssignedPlace(r, listed(id, names, 2), 5, hold), refresh = (r, names) => L.refreshAssignedRound(r, listed(id, names, 2), 'meet-0001');
    // [names before, names now, points at the two places]
    for (const [was, now, want] of [[both, ['Ana Díaz', 'Ben Cole'], [28, 29]], [both, ['ana  diaz', 'BEN COLE'], [28, 29]], [both, both, [29, 28]], [both, ['Ana Díaz', 'Eli Gray'], [28, undefined]], [both, ['Eli Gray', 'Ben Cole'], [undefined, 29]],
      [both, ['Eli Gray', 'Ana Díaz'], [undefined, 28]], [both, ['Benjamin Cole', 'Ana Díaz'], [29, 28]], [both, ['Cole, Ben', 'Díaz, Ana'], [29, 28]], [['Ben', 'Ana'], both, [29, 28]], [both, ['Benjamin Cole', 'Eli Gray'], [undefined, undefined]], [both, ['Ben Gray', 'Ana Díaz'], [undefined, 28]], [both, ['Ben J. Cole', 'Ana Díaz'], [29, 28]], [both, ['Cole', 'Ana Díaz'], [29, 28]], [both, ['Dana Cole', 'Ana Díaz'], [undefined, 28]], [both, ['Bea Cole', 'Ana Díaz'], [undefined, 28]], [both, ['Ben Cole', 'Alex Diaz'], [29, undefined]], [['Ngo Van An', 'Ana Díaz'], ['Ngo Thi An', 'Ana Díaz'], [undefined, 28]], [['Ben J. Cole', 'Ana Díaz'], ['Benjamin James Cole', 'Ana Díaz'], [29, 28]], [both, ['Ben Cole', 'Ana'], [29, 28]], [both, ['Ben Cole', 'Ana Maria Diaz'], [29, 28]], [both, ['Ana Maria Díaz', 'Benjamin Cole'], [undefined, undefined]], [both, ['Eli Gray', 'Fay Hall'], [undefined, undefined]],
      [both, ['Ana Díaz', ''], [28, undefined]], [both, ['', ''], [29, 28]], [['', ''], both, [29, 28]], [['Ben Cole', ''], both, [29, 28]], [['', 'Ana Díaz'], ['Ana Díaz', 'Ben Cole'], [28, undefined]],
      [['Ben Cole', 'Ana Cole'], ['Ana Cole', 'Ben Cole'], [28, 29]], [['Ben Cole', 'Ana Cole'], ['Eli Cole', 'Ana Cole'], [undefined, 28]], [['Ben Cole', 'Ben Cole'], ['Ben Cole', 'Eli Gray'], [29, undefined]]]) {
      for (const go of [take, refresh]) {
        const r = go(start(was), now), why = was + ' -> ' + now; assert.deepEqual([r.ballot.pts[a1], r.ballot.pts[a2], r.ballot.pts[n1], r.ballot.pts[n2], r.ballot.winner, r.ballot.rfd], [...want, 27.5, 27, 'aff', 'Clear.'], why);
        if (ranked) assert.deepEqual([r.ballot.ranks[a1], r.ballot.ranks[a2], r.ballot.ranks[n1]], [...want.map((p) => ({ 29: 1, 28: 2 })[p]), 3], why);
        if (now[0] && now[1]) assert.deepEqual([r.aff.d1, r.aff.d2], now);
        const out = L.assignedPayload(r, fmt); if (want.includes(undefined)) assert.match(out.err, /^Give .* speaker points\.$/, why); else assert.deepEqual([out.payload.points[a1], out.payload.points[a2]], want);
        if (go === take) assert.equal(Boolean(r.assigned.changed), was.some((n, i) => n !== now[i]), 'other names beside numbers ask for a check: ' + why);
      }
    }
    assert.deepEqual([base.ballot.pts[a1], base.aff.d1], [29, 'Ben Cole'], 'the kept round is not written into');
    // The organiser takes names away and gives them again: the number still finds its student.
    for (const [steps, want] of [[[['', ''], ['Ana Díaz', 'Ben Cole']], [28, 29]], [[['', 'Ana Díaz'], ['Eli Gray', 'Ana Díaz']], [undefined, 28]], [[['', 'Ana Díaz'], ['', ''], ['Ana Díaz', '']], [28, undefined]]]) for (const go of [take, refresh]) {
      let r = base, v = 1; for (const names of steps) r = go === take ? L.takeAssignedPlace(r, listed(id, names, ++v), v) : L.refreshAssignedRound(r, listed(id, names, ++v), 'meet-0001');
      assert.deepEqual([r.ballot.pts[a1], r.ballot.pts[a2]], want, JSON.stringify(steps)); assert.equal(r.assigned.changed, true);
    }
    // The judge had typed one name only, and then the organiser gives both.
    for (const [typed, want] of [[['Ben', ''], [29, 28]], [['Ana', ''], [undefined, 29]], [['', 'Ben'], [28, undefined]], [['', 'Ana'], [29, 28]]]) {
      const r = take({ ...start(['', '']), aff: { team: 'AB12', d1: typed[0], d2: typed[1] } }, both);
      assert.deepEqual([r.ballot.pts[a1], r.ballot.pts[a2], r.assigned.changed], [...want, true], 'typed: ' + typed);
    }
    // The judge typed both in the other order, and the organiser gives one of them: the partners change places with their numbers.
    const typed = take({ ...start(['', '']), aff: { team: 'AB12', d1: 'Ana Díaz', d2: 'Ben Cole' } }, ['Ben Cole', '']);
    assert.deepEqual([typed.aff.d1, typed.aff.d2, typed.ballot.pts[a1], typed.ballot.pts[a2], typed.assigned.changed], ['Ben Cole', 'Ana Díaz', 28, 29, true]);
    const gone = take({ ...start(['Eli Gray', '']), aff: { team: 'AB12', d1: 'Eli Gray', d2: 'Ben Cole' } }, ['Ben Cole', '']);
    assert.deepEqual([gone.aff.d1, gone.aff.d2, gone.ballot.pts[a1], gone.ballot.pts[a2]], ['Ben Cole', '', 28, undefined], 'a name the organiser took out does not come back');
    // One name given: its box is fixed, so the partners cannot change places on the page; the other one stays the judge's.
    const one = take({ ...start(['Ben Cole', '']), aff: { team: 'AB12', d1: 'Ben Cole', d2: 'Ana' } }, ['Ben Cole', '']); assert.deepEqual([one.aff.d1, one.aff.d2, one.ballot.pts[a2]], ['Ben Cole', 'Ana', 28]);
    // A round that an older version kept with the names in the other order: the same list puts them right, and the numbers go along.
    const older = { ...base, aff: { ...base.aff, d1: 'Ana Díaz', d2: 'Ben Cole' } }, right = L.takeAssignedPlace(older, listed(id, both), 5);
    assert.deepEqual([right.aff.d1, right.aff.d2, right.ballot.pts[a1], right.ballot.pts[a2], right.assigned.changed], [...both, 28, 29, true]); assert.equal(L.takeAssignedPlace(base, listed(id, both), 5), base, 'nothing to put right');
    // The organiser changes a name and nothing else, so the version stays: the page takes it all the same, once.
    for (const [was, now, want] of [[both, ['Ana Díaz', 'Ben Cole'], [28, 29]], [['Ben Cole', ''], ['Ben Cole', 'Eli Gray'], [29, 28]], [both, ['Ben Cole', 'Eli Gray'], [29, undefined]], [both, ['Ben Cole', ''], [29, 28]]]) {
      const r = L.takeAssignedPlace(start(was), listed(id, now), 5), why = 'same version ' + was + ' -> ' + now; assert.deepEqual([r.ballot.pts[a1], r.ballot.pts[a2], r.assigned.names.aff, r.assigned.changed], [...want, now, true], why);
      assert.equal(L.takeAssignedPlace(r, listed(id, now), 5), r, 'once: ' + why); }
    // Where the server has no name it may say so in words. That is no student: no number goes away, and the judge can type the name.
    for (const none of ['TBA', 'tba ', 'Speaker 1', 'Speaker 2', 'ab12']) { const r = L.takeAssignedPlace(base, listed(id, [none, none], 2), 5); assert.deepEqual([r.ballot.pts[a1], r.ballot.pts[a2], r.assigned.names.aff, L.nameFixed(r, 'aff', 0)], [29, 28, ['', ''], false], none);
      const back = L.takeAssignedPlace(r, listed(id, ['Ana Díaz', 'Ben Cole'], 3), 6); assert.deepEqual([back.ballot.pts[a1], back.ballot.pts[a2]], [28, 29], none); }
    // An older version kept those words as names: the numbers stay when the real names come, and the words leave the boxes.
    for (const stored of [true, false]) for (const via of [false, true]) { const old = start(['', '']); old.aff = { ...old.aff, d1: 'TBA', d2: 'Speaker 2' }; if (stored) old.assigned = { ...old.assigned, names: { ...old.assigned.names, aff: ['TBA', 'Speaker 2'] }, whose: { aff: ['TBA', 'Speaker 2'], neg: ['Cy Eck', 'Dee Fox'] } }; else { old.assigned = { ...old.assigned }; delete old.assigned.names; }
      let r = old; if (via) { r = L.takeAssignedPlace(r, listed(id, ['TBA', 'TBA'], 1), 5); assert.deepEqual([r.aff.d1, r.aff.d2], stored ? ['', ''] : ['TBA', 'Speaker 2']); } r = L.takeAssignedPlace(r, listed(id, both, 2), 6); assert.deepEqual([r.ballot.pts[a1], r.ballot.pts[a2], r.aff.d1], [29, 28, 'Ben Cole'], stored + ' ' + via); }
    // With no number yet there is nothing to check. On hold the names wait, and the room does not.
    assert.equal(take(start(both, {}), ['Ana Díaz', 'Ben Cole']).assigned.changed, undefined);
    assert.equal(take(base, ['Ana Díaz', 'Ben Cole'], true), base); assert.equal(take(base, both, true).assigned.panelVersion, 2);
    // A ballot that comes back on the page has its numbers beside the students it was about.
    const went = L.assignedPayload(base, fmt).payload, later = take(start(both, {}), ['Ana Díaz', 'Ben Cole']);
    assert.deepEqual(L.restoreSentBallot(later, went, L.assignedOutboxRound(base.assigned).names).ballot.pts, { [a1]: 28, [a2]: 29, [n1]: 27.5, [n2]: 27 });
    assert.deepEqual([L.nameFixed(base, 'aff', 1), L.nameFixed(start(['Ben Cole', '']), 'aff', 0), L.nameFixed(start(['Ben Cole', '']), 'aff', 1), L.nameFixed({ ...L.formatFields(fmt), aff: {} }, 'aff', 0)], [true, true, false, false]);
  }
  const ld = { ...L.formatFields(LD), ...L.assignedRoundFields(parsed(), 'meet-0001', 'me'), ballot: { winner: 'aff', pts: { Aff: 29, Neg: 28 }, rfd: 'Clear.' } };
  const next = parsed({ panelVersion: 3, source: { room: 'B-114', sides: { aff: { code: 'AB12', speakers: ['Eli Gray'] }, neg: { code: 'CD34', speakers: ['Casey Diaz'] } } } });
  const r = L.takeAssignedPlace(ld, next, 5); assert.deepEqual([r.ballot, r.aff.d1, r.assigned.changed], [ld.ballot, 'Eli Gray', undefined], 'one debater on a side: as before');
  assert.deepEqual([L.nameFixed(ld, 'aff', 0), L.takeAssignedPlace(ld, next, 5, true).aff.d1], [false, 'Eli Gray']);
});
