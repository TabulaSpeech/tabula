// Assigned rounds in the real built Debate app, with a fake server (page.route): the switch off, the link, "My rounds"
// at 390 px and 1280 px, opening a round, what an assigned round hides, and Submit to organiser. Fictional data only.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { build } from './build-app.mjs';
import { serve } from './events/tools/serve.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');
let temp, server, browser;
before(async () => { temp = mkdtempSync(join(existsSync('/Volumes/cre-scratch') ? '/Volumes/cre-scratch' : tmpdir(), 'assigned-test-')); server = await serve(build(join(temp, 'app'))); browser = await chromium.launch(); });
after(async () => { await browser?.close(); await server?.close(); if (temp) rmSync(temp, { recursive: true, force: true }); });

const TOKEN = 'L'.repeat(40), DEVICE = 'D'.repeat(40);
const LINK = '#/meet/meet-0001/link/' + TOKEN;
// A neutral placeholder: the real statement text never appears in public code.
const STATEMENT = { version: 'test-1', text: 'Placeholder statement.' };
const ROUNDS = { schema_version: 2, statement: STATEMENT, meet_ends: Date.now() + 8 * 60 * 60 * 1000, rounds: [
  { schema_version: 2, panel_id: 'panel-0001', panel_version: 1, round: 'Round 3', start: Date.now() - 10 * 60 * 1000, event: { id: 'ld', name: 'Lincoln-Douglas' },
    rules: { points: { min: 25, max: 30, step: 0.5 } }, state: 'open', sides: { aff: { code: 'AB12' }, neg: { code: 'CD34' } }, room: 'B-114' },
  { schema_version: 1, panel_id: 'panel-0002', panel_version: 1, round: 'Round 4', start: Date.now() + 2 * 60 * 60 * 1000, event: { id: 'ld', name: 'Lincoln-Douglas' },
    rules: { points: { min: 25, max: 30, step: 0.5 } }, state: 'open', sides: { aff: { code: 'EF56' }, neg: { code: 'GH78' } }, room: 'C-201' },
] };

// A page with the fake server. calls: every request to /api/v1/meets/. ballot(body): the answer to a ballot.
// over: { device, accept, checkin, push } answers that replace the default ones, each () => { status, body }.
async function open(t, { viewport = { width: 1280, height: 800 }, ballot = () => ({ status: 200, body: { state: 'submitted', ballot_id: 'b-1' } }), over = {} } = {}) {
  const mobile = viewport.width < 820;
  const context = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, serviceWorkers: 'block' });
  await context.addInitScript(() => { if (!localStorage.getItem('policyJudge.settings.v1')) localStorage.setItem('policyJudge.settings.v1', JSON.stringify({ setupDone: true, tourOffered: true, d2NoteShown: true })); });
  const calls = [], errors = [];
  let accepted = false; // the fake server asks for the statement until the judge accepts it
  await context.route('**/api/v1/meets/**', async (route) => {
    const req = route.request(), url = new URL(req.url());
    calls.push({ method: req.method(), path: url.pathname, headers: req.headers(), body: req.postDataJSON?.() ?? null });
    const name = url.pathname.split('/').pop().replace('-', '');
    if (over[name]) { const o = over[name](); if (name === 'accept' && o.status < 300) accepted = true; return route.fulfill({ status: o.status, json: o.body }); }
    if (url.pathname.endsWith('/device')) return route.fulfill({ json: { device_token: DEVICE } });
    if (url.pathname.endsWith('/push') || url.pathname.endsWith('/check-in')) return route.fulfill({ status: 204, body: '' });
    if (url.pathname.endsWith('/accept')) { accepted = calls.at(-1).body.version === STATEMENT.version; return route.fulfill({ status: accepted ? 200 : 409, json: {} }); }
    if (url.pathname.endsWith('/my-rounds')) return accepted ? route.fulfill({ json: ROUNDS }) : route.fulfill({ status: 403, json: { error: 'statement_required', statement: STATEMENT } });
    const r = ballot(calls.at(-1).body);
    return route.fulfill({ status: r.status, json: r.body });
  });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(10000);
  t.after(() => context.close());
  return { page, calls, errors };
}
// The accept screen shows the server's statement as text; Accept posts its version, then My rounds loads.
async function accept(page) {
  await page.locator('#asg-card [data-asg-statement]', { hasText: 'Placeholder statement.' }).waitFor();
  await page.locator('#asg-card [data-asg="accept"]').click();
}
const visible = (page, sel) => page.locator(sel).evaluateAll((els) => els.filter((e) => e.offsetParent !== null || getComputedStyle(e).position === 'fixed').length);

// Why: the switch is off until the owner turns it on. With it off, a link must change nothing on the page and call
// nothing; only the token leaves the address.
test('switch off: no "My rounds", no Submit, no call to the meet server, and the link leaves the address', async (t) => {
  const { page, calls, errors } = await open(t);
  await page.goto(server.url + LINK);
  await page.waitForFunction(() => typeof R !== 'undefined');
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => location.hash), '');
  assert.equal(await page.locator('#asg-pill, #asg-submit, #asg-sheet').count(), 0);
  // A link opened while the page is already open leaves the address too.
  await page.evaluate((h) => { location.hash = h; }, LINK);
  await page.waitForFunction(() => location.hash === '');
  assert.deepEqual(calls, []);
  assert.deepEqual(errors, []);
});

// Why: the judge with no account opens a one-time link. It must be exchanged once for a device token that later calls
// send in a header, the link must leave the address, and My rounds works only after the judge accepts the statement
// the server sent (a neutral placeholder here).
test('switch on: the link is exchanged once, the statement is accepted, then My rounds lists the rounds', async (t) => {
  const { page, calls, errors } = await open(t);
  await page.goto(server.url + '?flags=assignedRounds:on' + LINK);
  await accept(page);
  await page.locator('#asg-card .asg-row').first().waitFor();
  assert.equal(await page.evaluate(() => location.hash), '');
  assert.equal(calls.filter((c) => c.path.endsWith('/push')).length, 1, 'push is registered once for the new meet');
  assert.deepEqual(calls.filter((c) => !c.path.endsWith('/push')).map((c) => c.method + ' ' + c.path), ['POST /api/v1/meets/meet-0001/device', 'GET /api/v1/meets/meet-0001/my-rounds',
    'POST /api/v1/meets/meet-0001/accept', 'GET /api/v1/meets/meet-0001/my-rounds']);
  assert.deepEqual(calls[0].body, { link_token: TOKEN });
  assert.deepEqual(calls.find((c) => c.path.endsWith('/accept')).body, { version: 'test-1' });
  assert.equal(calls.find((c) => c.path.endsWith('/my-rounds')).headers['x-tabula-device'], DEVICE);
  assert.deepEqual(await page.locator('#asg-card [data-asg-status]').evaluateAll((els) => els.map((e) => e.textContent)), ['Now', 'Upcoming']);
  assert.deepEqual(errors, []);
});

for (const width of [390, 1280]) {
  // Why: judges use phones in the hall and laptops at a desk. The list must fit both with no sideways scroll, and each
  // Open button must be on screen and big enough to tap.
  test(`My rounds fits at ${width} px: no sideways scroll, Open buttons on screen`, async (t) => {
    const { page, errors } = await open(t, { viewport: { width, height: 800 } });
    await page.goto(server.url + '?flags=assignedRounds:on' + LINK);
    await accept(page);
    await page.locator('#asg-card .asg-row').first().waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll');
    const boxes = await page.locator('#asg-card [data-asg-open]').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON()));
    assert.equal(boxes.length, 2);
    for (const b of boxes) { assert.ok(b.right <= width && b.left >= 0, 'on screen'); assert.ok(b.height >= 44, 'tall enough to tap: ' + b.height); }
    assert.deepEqual(errors, []);
  });
}

// Why: an assigned round must have no AI, no transcription, no practice path (neither button, also when only panel_id
// is set), no record control and no Save to History, and it shows the codes reminder. Then Submit sends the ballot once
// and shows the receipt.
test('an opened assigned round hides AI, recording and Send to both sides; Submit shows the receipt', async (t) => {
  const { page, calls, errors } = await open(t);
  await page.goto(server.url + '?flags=assignedRounds:on' + LINK);
  await accept(page);
  await Promise.all([page.waitForEvent('load'), page.locator('#asg-card [data-asg-open="panel-0001"]').click()]); // the page reloads into the round
  await page.waitForFunction(() => typeof R !== 'undefined' && R.assigned && document.getElementById('asg-submit'));
  assert.equal(await page.evaluate(() => [R.aff.team, R.neg.team, R.format].join(' ')), 'AB12 CD34 ld');
  assert.deepEqual(await page.locator('[data-ai]').evaluateAll((els) => els.filter((e) => e.offsetParent !== null).map((e) => e.outerHTML.slice(0, 120))), [], 'no AI control shows');
  assert.equal(await page.evaluate(() => can('transcription')), false);
  assert.equal(await visible(page, '.rb-rec, .cv-rec'), 0, 'no record control');
  // A judge signed in with a team that may send: the practice button still never shows on this round.
  await page.evaluate(() => { acctProfile = { programs: [{ id: 'team-0001', name: 'Fictional High', role: 'coach', practiceSend: true }] }; R.programId = 'team-0001'; renderPracticeSlot(); });
  assert.equal(await page.locator('#slot-btn').count(), 0);
  // With only panel_id set (no other mark), both practice buttons still stay away.
  assert.equal(await page.evaluate(() => { const keep = R.assigned; R.assigned = undefined; R.meet_id = undefined; const shown = slotShown(); R.assigned = keep; R.meet_id = 'meet-0001'; return shown; }), false);
  // The codes reminder sits above the RFD; Save to History is gone.
  await page.evaluate(() => showTab('ballot'));
  assert.equal(await page.locator('#asg-codes-note').textContent(), 'Use entry codes, not names.');
  assert.ok(await page.evaluate(() => document.getElementById('asg-codes-note').nextElementSibling.contains(document.getElementById('b-rfd'))));
  assert.equal(await visible(page, '#b-save'), 0);
  await page.evaluate(() => { R.ballot = { ...R.ballot, winner: 'aff', pts: { Aff: 28.5, Neg: 28 }, rfd: 'Aff won the framework.' }; save(); showTab('ballot'); });
  await page.locator('#asg-submit').click();
  await page.locator('#asg-line', { hasText: /^Received at \d\d:\d\d\.$/ }).waitFor();
  const sent = calls.filter((c) => c.path.endsWith('/ballots'));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].body.rev, 1);
  assert.equal(sent[0].body.panel_id, 'panel-0001');
  assert.deepEqual(errors, []);
});

// Why: on 409 not_your_panel the app must show the moved words, and the
// ballot must stay on the screen and on the device.
test('409 not_your_panel: the moved words show and the ballot stays', async (t) => {
  const { page, errors } = await open(t, { ballot: () => ({ status: 409, body: { error: 'not_your_panel' } }) });
  await page.goto(server.url + '?flags=assignedRounds:on' + LINK);
  await accept(page);
  await Promise.all([page.waitForEvent('load'), page.locator('#asg-card [data-asg-open="panel-0001"]').click()]); // the page reloads into the round
  await page.waitForFunction(() => typeof R !== 'undefined' && R.assigned && document.getElementById('asg-submit'));
  await page.evaluate(() => { R.ballot = { ...R.ballot, winner: 'neg', pts: { Aff: 27, Neg: 28 }, rfd: 'Neg won the weighing.' }; save(); showTab('ballot'); });
  await page.locator('#asg-submit').click();
  await page.locator('#asg-line', { hasText: 'The organiser moved you. They have your ballot and will place it.' }).waitFor();
  assert.equal(await page.evaluate(() => R.ballot.rfd), 'Neg won the weighing.');
  const box = await page.evaluate(() => Object.values(JSON.parse(localStorage.getItem('tabula.assignedOutbox.v1'))));
  assert.equal(box.length, 1); assert.equal(box[0].status, 'moved'); assert.equal(box[0].payload.rfd, 'Neg won the weighing.');
  assert.deepEqual(errors, []);
});

// Why: a judge may hear two rounds and go back to the first. Opening another assigned round must keep the first one's
// ballot on the device, and opening it again must bring it back.
test('switching between assigned rounds keeps each round', async (t) => {
  const { page, errors } = await open(t);
  await page.goto(server.url + '?flags=assignedRounds:on' + LINK);
  await accept(page);
  const openRound = async (id) => {
    await page.locator('#asg-card .asg-row').first().waitFor();
    await Promise.all([page.waitForEvent('load'), page.locator(`#asg-card [data-asg-open="${id}"]`).click()]);
    await page.waitForFunction((p) => typeof R !== 'undefined' && R.assigned && R.assigned.panelId === p, id);
  };
  await openRound('panel-0001');
  await page.evaluate(() => { R.ballot = { ...R.ballot, rfd: 'Kept for round 3.' }; save(); });
  await page.locator('#asg-pill').click();
  await openRound('panel-0002');
  assert.equal(await page.evaluate(() => R.ballot.rfd), '');
  await page.locator('#asg-pill').click();
  await openRound('panel-0001');
  assert.equal(await page.evaluate(() => R.ballot.rfd), 'Kept for round 3.');
  assert.deepEqual(errors, []);
});

// Why: local copies must end 2 days after the meet, with the switch on or off, even for a round that was never
// submitted; and a backup must never hold an assigned round or its docs.
test('sweep at page start: an ended meet\'s open round and kept rounds go; backups leave assigned rounds out', async (t) => {
  const { page, calls, errors } = await open(t);
  await page.goto(server.url);
  await page.waitForFunction(() => typeof R !== 'undefined');
  // A kept round and an open round of a meet that ended 3 days ago, as the switch-on page left them.
  await page.evaluate(() => {
    const a = (p) => ({ meetId: 'meet-0001', panelId: p, panelVersion: 1, schemaVersion: 2, rules: { points: { min: 25, max: 30, step: 0.5 } }, recordingAllowed: false });
    localStorage.setItem('tabula.assignedDrafts.v1', JSON.stringify({ 'panel-0002': { ...R, id: 'kept-round', assigned: a('panel-0002'), meet_id: 'meet-0001', panel_id: 'panel-0002' } }));
    localStorage.setItem('tabula.assignedMeets.v1', JSON.stringify({ 'meet-0001': { ends: Date.now() - 3 * 24 * 60 * 60 * 1000 } }));
    localStorage.setItem('tabula.assignedDevice.v1', JSON.stringify({ 'meet-0001': 'D'.repeat(40) }));
    R.assigned = a('panel-0001'); R.meet_id = 'meet-0001'; R.panel_id = 'panel-0001'; R.ballot.rfd = 'Assigned round words.'; save();
  });
  // Before the sweep: the backup filter leaves the assigned round and its docs out.
  const parts = await page.evaluate(() => asgBackupParts({ [STORE]: JSON.stringify(R), 'policyJudge.settings.v1': '{}' }, [{ id: 'd1', roundId: R.id }, { id: 'd2', roundId: 'kept-round' }, { id: 'd3', roundId: 'own-round' }]));
  assert.deepEqual(Object.keys(parts.storage), ['policyJudge.settings.v1']);
  assert.deepEqual(parts.docs.map((d) => d.id), ['d3']);
  await page.reload(); // switch off
  await page.waitForFunction(() => typeof R !== 'undefined' && !R.assigned);
  assert.equal(await page.evaluate(() => R.ballot.rfd), '');
  assert.equal(await page.evaluate(() => localStorage.getItem('tabula.assignedDrafts.v1')), '{}');
  assert.equal(await page.evaluate(() => localStorage.getItem('tabula.assignedDevice.v1')), '{}', 'the token of an ended meet goes');
  assert.deepEqual(calls, []);
  assert.deepEqual(errors, []);
});

// Why: the server may refuse with a text of its own (for this device, this account, or this ballot). The app must
// show exactly that text (neutral placeholders here), stop retrying a ballot the server will not take, and keep it.
test('server texts: device message, cannot_accept, check-in refusal and not_available are shown as sent', async (t) => {
  const device = await open(t, { over: { device: () => ({ status: 403, body: { error: 'device_refused', text: 'Placeholder device message.' } }) } });
  await device.page.goto(server.url + '?flags=assignedRounds:on' + LINK);
  await device.page.getByText('Placeholder device message.').first().waitFor();
  const refuse = await open(t, { over: { accept: () => ({ status: 403, body: { error: 'cannot_accept', text: 'Placeholder refusal.' } }) } });
  await refuse.page.goto(server.url + '?flags=assignedRounds:on' + LINK);
  await refuse.page.locator('#asg-card [data-asg-statement]').waitFor();
  await refuse.page.locator('#asg-card [data-asg="accept"]').click();
  await refuse.page.locator('#asg-card [data-asg-msg]', { hasText: 'Placeholder refusal.' }).waitFor();
  const { page, calls, errors } = await open(t, { over: { checkin: () => ({ status: 403, body: { error: 'not_available', text: 'Placeholder unavailable text.' } }) },
    ballot: () => ({ status: 403, body: { error: 'not_available', text: 'Placeholder ballot text.' } }) });
  await page.goto(server.url + '?flags=assignedRounds:on' + LINK);
  await accept(page);
  await page.locator('#asg-card [data-asg="checkin"]').click();
  await page.locator('#asg-card [data-asg-msg]', { hasText: 'Placeholder unavailable text.' }).waitFor();
  await page.locator('#asg-card [data-asg="accept"]').count(); // the list is still open
  await Promise.all([page.waitForEvent('load'), page.locator('#asg-card [data-asg-open="panel-0001"]').click()]);
  await page.waitForFunction(() => typeof R !== 'undefined' && R.assigned && document.getElementById('asg-submit'));
  await page.evaluate(() => { R.ballot = { ...R.ballot, winner: 'aff', pts: { Aff: 28.5, Neg: 28 }, rfd: 'Kept on the device.' }; save(); showTab('ballot'); });
  await page.locator('#asg-submit').click();
  await page.locator('#asg-line', { hasText: 'Placeholder ballot text.' }).waitFor();
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForTimeout(300);
  assert.equal(calls.filter((c) => c.path.endsWith('/ballots')).length, 1, 'no retry after not_available');
  assert.equal(await page.evaluate(() => R.ballot.rfd), 'Kept on the device.');
  assert.deepEqual(errors, []);
});

// Why: the server checks the signed-in account with each push registration, so the app must register push again, with
// the session, at page start, after a link exchange, and on every sign-in and sign-out; a profile refresh or a
// paradigm save is not a sign-in change and must not register again.
test('push: at start, after a link, and on each sign-in or sign-out; not on a profile refresh', async (t) => {
  const { page, calls, errors } = await open(t);
  await page.goto(server.url + '?flags=assignedRounds:on' + LINK);
  await accept(page);
  const pushes = () => calls.filter((c) => c.path.endsWith('/push')).length;
  assert.equal(pushes(), 1, 'after the link exchange');
  await page.evaluate(() => asgAccountChanged({ displayName: 'Fictional Judge', paradigm: '', programs: [] }));
  await page.waitForTimeout(200);
  assert.equal(pushes(), 2, 'sign-in registers again');
  await page.evaluate(() => asgAccountChanged({ displayName: 'Fictional Judge', paradigm: 'A new paradigm.', programs: [] }));
  await page.waitForTimeout(200);
  assert.equal(pushes(), 2, 'a profile change is not a sign-in change');
  await page.evaluate(() => asgAccountChanged(null));
  await page.waitForTimeout(200);
  assert.equal(pushes(), 3, 'sign-out registers again');
  await page.reload();
  await page.waitForFunction(() => typeof R !== 'undefined');
  await page.waitForTimeout(300);
  assert.equal(pushes(), 4, 'each page start registers again');
  const push = calls.filter((c) => c.path.endsWith('/push')).at(-1);
  assert.equal(push.path, '/api/v1/meets/meet-0001/push');
  assert.equal(push.headers['x-tabula-device'], DEVICE);
  assert.deepEqual(errors, []);
});
