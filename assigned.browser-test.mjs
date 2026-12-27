// Assigned rounds in the real built Debate app, with a fake server (page.route): the switch off, the link, "My rounds"
// at 390 px and 1280 px, opening a round, what an assigned round hides, and Submit to organiser. Fictional data only.
// CHANGED: the words on screen say "organizer" (they said "organiser"): the rest of both apps is in US spelling.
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
// CHANGED: the time is in the device's own clock style (was 24-hour, /^Received at \d\d:\d\d\.$/), as the "Saved" line beside it.
const RECEIVED = /^Received at \d{1,2}:\d\d\s[AP]M\.$/;
// A neutral placeholder: the real statement text never appears in public code.
const STATEMENT = { version: 'test-1', text: 'Placeholder statement.' };
// The server always sends each round's kind and the meet's kinds.
const ROUNDS = { schema_version: 2, statement: STATEMENT, meet_ends: Date.now() + 8 * 60 * 60 * 1000, kinds: ['debate'], rounds: [
  { schema_version: 2, kind: 'debate', panel_id: 'panel-0001', panel_version: 1, round: 'Round 3', start: Date.now() - 10 * 60 * 1000, event: { id: 'ld', name: 'Lincoln-Douglas' },
    rules: { points: { min: 25, max: 30, step: 0.5 } }, state: 'open', sides: { aff: { code: 'AB12' }, neg: { code: 'CD34' } }, room: 'B-114' },
  { schema_version: 1, kind: 'debate', panel_id: 'panel-0002', panel_version: 1, round: 'Round 4', start: Date.now() + 2 * 60 * 60 * 1000, event: { id: 'ld', name: 'Lincoln-Douglas' },
    rules: { points: { min: 25, max: 30, step: 0.5 } }, state: 'open', sides: { aff: { code: 'EF56' }, neg: { code: 'GH78' } }, room: 'C-201' },
] };

// A page with the fake server. calls: every request to /api/v1/meets/. ballot(body): the answer to a ballot.
// over: { device, accept, checkin, push } answers that replace the default ones, each () => { status, body }.
async function open(t, { viewport = { width: 1280, height: 800 }, ballot = () => ({ status: 200, body: { state: 'submitted', ballot_id: 'b-1' } }), over = {} } = {}) {
  const mobile = viewport.width < 820;
  const context = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile, serviceWorkers: 'block' });
  // CHANGED: these saved settings are of a device that used AI, so the one-time AI tools note counts as seen too, or its
  // dialog covers the page under test (was: no aiToolsNote).
  await context.addInitScript(() => { if (!localStorage.getItem('policyJudge.settings.v1')) localStorage.setItem('policyJudge.settings.v1', JSON.stringify({ setupDone: true, tourOffered: true, d2NoteShown: true, aiToolsNote: 'shown' })); });
  // A fake push subscription and notification tray (the test context blocks real service workers).
  await context.addInitScript(() => {
    window.__tray = [];
    // With 'fake.nosub' in storage the device has no subscription and no permission yet: subscribe() makes one, and
    // requestPermission() counts the asks (window.__asked) and says yes.
    window.__asked = 0; window.__perm = 'default'; window.__sub = null;
    try { Object.defineProperty(Notification, 'permission', { get: () => (localStorage.getItem('fake.nosub') ? window.__perm : 'granted') }); Notification.requestPermission = async () => { window.__asked++; window.__perm = 'granted'; return 'granted'; }; } catch {}
    const reg = { pushManager: {
      getSubscription: async () => (localStorage.getItem('fake.nosub') ? window.__sub : ({ toJSON: () => ({ endpoint: 'https://push.example/' + (localStorage.getItem('fake.push') || 'sub-1'), keys: { p256dh: 'BKey1', auth: 'auth1' } }) })),
      subscribe: async (o) => { window.__subOpts = { userVisibleOnly: o.userVisibleOnly, key: o.applicationServerKey.length }; window.__sub = { toJSON: () => ({ endpoint: 'https://push.example/new', keys: { p256dh: 'BKey2', auth: 'auth2' } }) }; return window.__sub; },
    }, getNotifications: async () => window.__tray };
    if (navigator.serviceWorker) navigator.serviceWorker.getRegistration = async () => reg;
  });
  const calls = [], errors = [];
  let accepted = false; // the fake server asks for the statement until the judge accepts it
  await context.route(/\/api\/v1\/meets(\/|$)/, async (route) => {
    const req = route.request(), url = new URL(req.url());
    calls.push({ method: req.method(), path: url.pathname, headers: req.headers(), body: req.postDataJSON?.() ?? null });
    const name = url.pathname.split('/').pop().replace('-', '');
    if (over[name]) { const o = over[name](); if (name === 'accept' && o.status < 300) accepted = true; return route.fulfill({ status: o.status, json: o.body }); }
    if (url.pathname.endsWith('/push/key')) return route.fulfill({ status: 404, json: {} }); // no server key unless a test gives one
    if (url.pathname === '/api/v1/meets') return route.fulfill({ json: { meets: [{ id: 'meet-0001' }] } });
    if (url.pathname.endsWith('/device')) return route.fulfill({ json: { device_token: DEVICE } });
    if (url.pathname.endsWith('/push') || url.pathname.endsWith('/check-in')) return route.fulfill({ status: 204, body: '' });
    if (url.pathname.endsWith('/accept')) { accepted = calls.at(-1).body.version === STATEMENT.version; return route.fulfill({ status: accepted ? 200 : 409, json: {} }); }
    if (url.pathname.endsWith('/my-rounds')) return accepted ? route.fulfill({ json: ROUNDS }) : route.fulfill({ status: 403, json: { error: 'statement_required', statement: STATEMENT } });
    const r = await ballot(calls.at(-1).body);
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
  await page.locator('#asg-card [data-asg="continue"]').click(); // the link page: nothing is sent before this tap
  await page.locator('#asg-card [data-asg-statement]', { hasText: 'Placeholder statement.' }).waitFor();
  await page.locator('#asg-card [data-asg="accept"]').click();
}
const visible = (page, sel) => page.locator(sel).evaluateAll((els) => els.filter((e) => e.offsetParent !== null || getComputedStyle(e).position === 'fixed').length);

// Why: a build with the switch off is the way back.
// With it off, a link must change nothing on the page and call nothing; only the token leaves the address.
test('switch off: no "My rounds", no Submit, no call to the meet server, and the link leaves the address', async (t) => {
  const { page, calls, errors } = await open(t);
  await page.goto(server.url + '?flags=assignedRounds:off' + LINK); // CHANGED: the switch is on now, so this page turns it off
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

// Why: the judge with no account opens a one-time link.
// It must be exchanged once for a device token that later calls send in a header, the link must leave the address, and
// My rounds works only after the judge accepts the statement the server sent (a neutral placeholder here).
test('switch on: the link is exchanged once, the statement is accepted, then My rounds lists the rounds', async (t) => {
  const { page, calls, errors } = await open(t);
  await page.goto(server.url + '?flags=assignedRounds:on' + LINK);
  await accept(page);
  await page.locator('#asg-card .asg-row').first().waitFor();
  // assert.equal(await page.evaluate(() => location.hash), '#/meet/meet-0001'); // CHANGED: after the exchange the meet address goes too (a reload must not open the sheet again)
  assert.equal(await page.evaluate(() => location.hash), '');
  // The registration follows the list (after a session check): wait for it, at most 5 seconds, before the checks below.
  for (let i = 0; i < 50 && !calls.some((c) => c.path === '/api/v1/meets/meet-0001/push'); i++) await page.waitForTimeout(100);
  // assert.equal(calls.filter((c) => c.path === '/api/v1/meets/meet-0001/push').length, 2, 'push is registered at the link exchange and again at accept'); // CHANGED: push goes only to a meet whose list showed a round of this app's kind
  assert.ok(calls.filter((c) => c.path === '/api/v1/meets/meet-0001/push').length >= 1, 'push is registered once the list shows a debate round');
  // assert.ok(calls.findIndex((c) => c.path === '/api/v1/meets/meet-0001/push') > calls.findIndex((c) => c.path.endsWith('/accept')), 'not before the list'); // CHANGED: with no kinds from the server (an older server) the meet is registered at the link exchange too
  assert.ok(calls.findIndex((c) => c.path === '/api/v1/meets/meet-0001/push') > calls.findIndex((c) => c.path.endsWith('/device')), 'after the link exchange');
  // assert.deepEqual(calls.filter((c) => !c.path.endsWith('/push') && c.path !== '/api/v1/meets').map((c) => c.method + ' ' + c.path), ['POST /api/v1/meets/meet-0001/device', 'GET /api/v1/meets/meet-0001/my-rounds', // CHANGED: the server's public push key (no session) may be read at start
  assert.deepEqual(calls.filter((c) => !c.path.endsWith('/push') && !c.path.endsWith('/push/key') && c.path !== '/api/v1/meets').map((c) => c.method + ' ' + c.path), ['POST /api/v1/meets/meet-0001/device', 'GET /api/v1/meets/meet-0001/my-rounds',
    'POST /api/v1/meets/meet-0001/accept', 'GET /api/v1/meets/meet-0001/my-rounds']);
  // assert.deepEqual(calls[0].body, { link_token: TOKEN }); // CHANGED: the push key may be read first
  assert.deepEqual(calls.find((c) => c.path.endsWith('/device')).body, { link_token: TOKEN });
  assert.deepEqual(calls.find((c) => c.path.endsWith('/accept')).body, { version: 'test-1' });
  assert.equal(calls.find((c) => c.path.endsWith('/my-rounds')).headers['x-tabula-device'], DEVICE);
  assert.deepEqual(await page.locator('#asg-card [data-asg-status]').evaluateAll((els) => els.map((e) => e.textContent)), ['Now', 'Upcoming']);
  assert.deepEqual(errors, []);
});

for (const width of [390, 1280]) {
  // Why: judges use phones in the hall and laptops at a desk.
  // The list must fit both with no sideways scroll, and each Open button must be on screen and big enough to tap.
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

// Why: an assigned round must have no AI, no transcription, no practice path (neither button, also when only panel_id is set), no record control and no Save to History, and it shows the codes reminder.
// Then Submit sends the ballot once and shows the receipt.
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
  await page.locator('#asg-line', { hasText: RECEIVED }).waitFor();
  const sent = calls.filter((c) => c.path.endsWith('/ballots'));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].body.rev, 1);
  assert.equal(sent[0].body.panel_id, 'panel-0001');
  assert.equal(sent[0].body.kind, 'debate', 'the ballot says which app sent it');
  assert.deepEqual(errors, []);
});

// Why: on 409 not_your_panel the app must show the moved words, and the ballot must stay on the screen and on the device.
test('409 not_your_panel: the moved words show and the ballot stays', async (t) => {
  const { page, errors } = await open(t, { ballot: () => ({ status: 409, body: { error: 'not_your_panel' } }) });
  await page.goto(server.url + '?flags=assignedRounds:on' + LINK);
  await accept(page);
  await Promise.all([page.waitForEvent('load'), page.locator('#asg-card [data-asg-open="panel-0001"]').click()]); // the page reloads into the round
  await page.waitForFunction(() => typeof R !== 'undefined' && R.assigned && document.getElementById('asg-submit'));
  await page.evaluate(() => { R.ballot = { ...R.ballot, winner: 'neg', pts: { Aff: 27, Neg: 28 }, rfd: 'Neg won the weighing.' }; save(); showTab('ballot'); });
  await page.locator('#asg-submit').click();
  await page.locator('#asg-line', { hasText: 'The organizer moved you. They have your ballot and will place it.' }).waitFor();
  assert.equal(await page.evaluate(() => R.ballot.rfd), 'Neg won the weighing.');
  const box = await page.evaluate(() => Object.values(JSON.parse(localStorage.getItem('tabula.assignedOutbox.v1'))));
  assert.equal(box.length, 1); assert.equal(box[0].status, 'moved'); assert.equal(box[0].payload.rfd, 'Neg won the weighing.');
  assert.deepEqual(errors, []);
});

// Why: a judge who comes by a meet link for the first time saw the Welcome behind the meet's dialog, and again after it.
// The meet comes first and the Welcome stays away for the visit; a judge who comes with no link still gets it.
test('first visit by a meet link: the meet first and no Welcome; with no link the Welcome shows', async (t) => {
  const first = async (address) => {
    const { page, errors } = await open(t, { viewport: { width: 390, height: 844 } });
    await page.addInitScript(() => { if (!sessionStorage.getItem('test.fresh')) { sessionStorage.setItem('test.fresh', '1'); localStorage.setItem('policyJudge.settings.v1', '{}'); } });
    await page.goto(server.url + address);
    return { page, errors };
  };
  const welcome = (page) => page.getByText('Welcome to Tabula', { exact: false });
  const byLink = await first('?flags=assignedRounds:on' + LINK);
  await byLink.page.locator('#asg-card [data-asg="continue"]').waitFor();
  await byLink.page.waitForTimeout(1200); // the Welcome waits for the account check
  assert.equal(await welcome(byLink.page).count(), 0, 'not behind the meet');
  await byLink.page.locator('#asg-card [data-asg="continue"]').click();
  // CHANGED: the statement is read alone: no line above it says that the judge is signed in. Nothing covers its buttons.
  await byLink.page.locator('#asg-title', { hasText: /^Statement$/ }).waitFor();
  assert.equal(await byLink.page.locator('#asg-card [data-asg-note]').count(), 0);
  assert.equal(await byLink.page.locator('.toast').count(), 0);
  if (process.env.SHOT) await byLink.page.screenshot({ path: process.env.SHOT + '-linked.png' });
  await byLink.page.locator('#asg-card').getByText('Not now', { exact: true }).click();
  await byLink.page.waitForTimeout(500);
  assert.equal(await welcome(byLink.page).count(), 0, 'not after the meet');
  await byLink.page.reload();
  await byLink.page.waitForTimeout(1200);
  assert.equal(await welcome(byLink.page).count(), 0, 'not after a reload in the same visit');
  const plain = await first('?flags=assignedRounds:on');
  await welcome(plain.page).first().waitFor();
  const off = await first('?flags=assignedRounds:off' + LINK); // CHANGED: this page turns the switch off (it was off): the link means nothing, and the start is the usual one
  await welcome(off.page).first().waitFor();
  assert.deepEqual([byLink.errors, plain.errors, off.errors], [[], [], []]);
});

// Why: with "My rounds" in the phone header the menu words ran into each other ("DecideHistory"). A phone may also show
// a wider font than this machine, so the words must fit with room to spare: with a wide font, and with wide letters.
test('phone header: every menu word has its own space beside "My rounds", also in a wider font', async (t) => {
  const { page, errors } = await open(t, { viewport: { width: 390, height: 844 } });
  await page.goto(server.url + '?flags=assignedRounds:on');
  await page.locator('#asg-pill').waitFor();
  const fonts = { 'the app font': '', 'a wide font': 'header * { font-family: "DejaVu Sans", Verdana, sans-serif !important; }', 'wide letters': 'header * { letter-spacing: 0.04em !important; }',
    'a wide font with wide letters': 'header * { font-family: "DejaVu Sans", Verdana, sans-serif !important; letter-spacing: 0.04em !important; }' };
  await page.evaluate(() => { const s = document.createElement('style'); s.id = 'test-font'; document.head.append(s); });
  for (const [font, css] of Object.entries(fonts)) for (const width of [320, 360, 390]) {
    const at = ' at ' + width + ' in ' + font;
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate((x) => { document.getElementById('test-font').textContent = x; }, css);
    const words = await page.locator('#nav button').evaluateAll((els) => els.map((e) => { const r = document.createRange(); r.selectNodeContents(e); const b = r.getBoundingClientRect(), box = e.getBoundingClientRect(); return { word: e.textContent.trim(), left: b.left, right: b.right, height: box.height, inside: b.left >= box.left && b.right <= box.right, over: e.scrollWidth > e.clientWidth }; }));
    assert.equal(words.length, 4);
    words.forEach((w, i) => {
      assert.equal(w.over, false, w.word + ' fits its button' + at); assert.ok(w.inside, w.word + ' stands inside its button' + at); assert.ok(w.height >= 44, w.word + ' is big enough to tap' + at);
      if (i) assert.ok(w.left - words[i - 1].right >= 4, words[i - 1].word + ' and ' + w.word + ' stand apart' + at);
    });
    const [brand, account] = await page.evaluate(() => ['.hrow .brand', '#family-account > summary'].map((q) => { const b = document.querySelector(q).getBoundingClientRect(); return { left: b.left, right: b.right }; }));
    assert.ok(brand.right <= words[0].left && words[3].right <= account.left && brand.left >= 0 && account.right <= width, 'the mark and the account button are clear of the words' + at);
    const pill = await page.locator('#asg-pill').boundingBox();
    assert.ok(pill.x >= 0 && pill.x + pill.width <= width && pill.height >= 44, 'My rounds is on the screen and big enough to tap' + at);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll' + at);
  }
  assert.deepEqual(errors, []);
});

// Why: the points buttons moved by 0.1 although the event's step is 0.5, so the organiser refused the ballot. The buttons,
// the arrow keys and the check must use the round's own rule, and a judge's own round must keep its 0.1. The label of
// the reason said "everyone sees it", but the organiser gets it.
test('points and labels: an assigned round uses its own step and says who gets the reason', async (t) => {
  const { page, errors } = await open(t, { viewport: { width: 390, height: 844 } });
  await page.goto(server.url + '?flags=assignedRounds:on' + LINK);
  await openAndFill(page);
  await page.evaluate(() => { showTab('ballot'); });
  const id = await page.evaluate(() => FMT().speakerIds[0]);
  const box = page.locator(`[data-bind="ballot.pts.${id}"]`), up = page.locator(`[data-step="1"][data-sp="${id}"]`), down = page.locator(`[data-step="-1"][data-sp="${id}"]`);
  await box.fill('28');
  await up.click(); assert.equal(await box.inputValue(), '28.5');
  await down.click(); await down.click(); assert.equal(await box.inputValue(), '27.5');
  await box.press('ArrowUp'); assert.equal(await box.inputValue(), '28');
  assert.match(await up.getAttribute('aria-label'), /points by 0\.5$/);
  assert.equal(await page.locator('#pts-head').textContent(), 'Points (25–30, steps of 0.5)');
  assert.deepEqual(await page.locator('#pts-min, #pts-max').evaluateAll((els) => els.map((e) => e.readOnly)), [true, true], 'the range is the organizer\'s');
  await box.fill('28.3'); await box.blur();
  await page.locator('#ballot-check', { hasText: /has 28\.3\. Use steps of 0\.5, from 25 to 30\./ }).waitFor();
  await up.click(); assert.equal(await box.inputValue(), '28.5');
  await page.locator('#ballot-check', { hasText: 'Use steps of' }).waitFor({ state: 'detached' });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '-points.png', fullPage: true });
  // Who gets the reason: on an assigned round "everyone sees it" is not true.
  const label = page.locator('label[for="b-rfd"]');
  // CHANGED: the organiser may give the reason to the students too, so the judge reads that before writing it.
  assert.equal(await label.textContent(), 'Reason for decision (the organizer gets it, and may give it to both teams\' coaches and students)');
  const readers = page.locator('#rfd-readers');
  assert.deepEqual([await readers.isVisible(), await readers.textContent(), await page.locator('#b-rfd').getAttribute('aria-describedby')], [true, 'Write for the students: they may read this.', 'rfd-readers']);
  assert.equal(await page.locator('#tab-ballot').getByText(/everyone sees/).count(), 0);
  // The judge's own round: the rule is not there, so everything is as before.
  await page.evaluate(() => { delete R.assigned; renderBallot(); });
  await box.fill('28'); await up.click(); assert.equal(await box.inputValue(), '28.1');
  assert.equal(await page.locator('#pts-head').textContent(), 'Points (25–30)');
  assert.equal(await label.textContent(), 'RFD · everyone sees it');
  assert.deepEqual([await readers.isVisible(), await readers.textContent(), await page.locator('#b-rfd').getAttribute('aria-describedby')], [false, '', null]);
  assert.deepEqual(errors, []);
});

// Why: a judge may hear two rounds and go back to the first.
// Opening another assigned round must keep the first one's ballot on the device, and opening it again must bring it
// back.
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

// Why: local copies must end 2 days after the meet, with the switch on or off, even for a round that was never submitted.
// And a backup must never hold an assigned round or its docs.
test('sweep at page start: an ended meet\'s open round and kept rounds go; backups leave assigned rounds out', async (t) => {
  const { page, calls, errors } = await open(t);
  await page.goto(server.url + '?flags=assignedRounds:off');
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

// Why: the server may refuse with a text of its own (for this device, this account, or this check-in).
// The app must show exactly that text (neutral placeholders here) and drop the link token on the device-only refusal.
test('server texts: device message, cannot_accept and check-in refusal are shown as sent', async (t) => {
  const device = await open(t, { over: { device: () => ({ status: 403, body: { error: 'device_gated', text: 'Placeholder device message.' } }) } });
  await device.page.goto(server.url + '?flags=assignedRounds:on' + LINK);
  await device.page.locator('#asg-card [data-asg="continue"]').click();
  await device.page.locator('#asg-card [data-asg-link-msg]', { hasText: 'Placeholder device message. To try again, open the link again (in your email, or the one you were given).' }).waitFor();
  assert.equal(await device.page.evaluate(() => asgLink), null, 'the token is dropped on the device-only refusal');
  const refuse = await open(t, { over: { accept: () => ({ status: 403, body: { error: 'cannot_accept', text: 'Placeholder refusal.' } }) } });
  await refuse.page.goto(server.url + '?flags=assignedRounds:on' + LINK);
  await refuse.page.locator('#asg-card [data-asg="continue"]').click();
  await refuse.page.locator('#asg-card [data-asg-statement]').waitFor();
  await refuse.page.locator('#asg-card [data-asg="accept"]').click();
  await refuse.page.locator('#asg-card [data-asg-msg]', { hasText: 'Placeholder refusal.' }).waitFor();
  const { page, errors } = await open(t, { over: { checkin: () => ({ status: 403, body: { error: 'not_available', text: 'Placeholder unavailable text.' } }) } });
  await page.goto(server.url + '?flags=assignedRounds:on' + LINK);
  await accept(page);
  await page.locator('#asg-card .asg-row').first().waitFor();
  await page.locator('#asg-card [data-asg="checkin"]').click();
  await page.locator('#asg-card [data-asg-msg]', { hasText: 'Placeholder unavailable text.' }).waitFor();
  assert.deepEqual(errors, []);
});

// Opens round panel-0001 through the link, and fills a ballot that passes the round's rules.
async function openAndFill(page, rfd = 'Kept on the device.') {
  await page.goto(server.url + '?flags=assignedRounds:on' + LINK);
  await accept(page);
  await Promise.all([page.waitForEvent('load'), page.locator('#asg-card [data-asg-open="panel-0001"]').click()]);
  await page.waitForFunction(() => typeof R !== 'undefined' && R.assigned && document.getElementById('asg-submit'));
  await page.evaluate((text) => { R.ballot = { ...R.ballot, winner: 'aff', pts: { Aff: 28.5, Neg: 28 }, rfd: text }; save(); showTab('ballot'); }, rfd);
}
const outbox = (page) => page.evaluate(() => Object.values(JSON.parse(localStorage.getItem('tabula.assignedOutbox.v1') || '{}')));
// A round of a meet reached through an account alone (no link, no device token here): only such a meet hides on a
// session change. Signs in as Account A, opens panel-0001 from My rounds and writes an RFD.
async function openAccountRound(page, rfd) {
  await page.goto(server.url + '?flags=assignedRounds:on');
  await page.waitForFunction(() => typeof R !== 'undefined' && asgReady);
  await page.evaluate(() => { localStorage.setItem('tabula.assignedMeet.v1', JSON.stringify({ meetId: 'meet-0001' })); localStorage.setItem('tabula.assignedAccepted.v1', JSON.stringify({ 'meet-0001': 'test-1' })); });
  await page.evaluate(() => asgAccountChanged({ displayName: 'Account A', account_mark: 'acct-mark-Account-Axxxxx', programs: [] }));
  await page.route(/\/my-rounds$/, (route) => route.fulfill({ json: ROUNDS }));
  await page.locator('#asg-pill').click();
  await Promise.all([page.waitForEvent('load'), page.locator('#asg-card [data-asg-open="panel-0001"]').click()]);
  await page.waitForFunction(() => typeof R !== 'undefined' && R.assigned && document.getElementById('asg-submit'));
  await page.evaluate((text) => { R.ballot = { ...R.ballot, winner: 'aff', rfd: text }; save(); }, rfd);
}

// Why: 403 not_available with scope "device" means the session is refused, not the row.
// The ballot stays queued and hidden (the round leaves the screen), is not sent again, and goes again after a session
// change.
test('not_available, scope device: the ballot is held and hidden, then goes again after a session change', async (t) => {
  let n = 0;
  const { page, calls, errors } = await open(t, { ballot: () => (++n === 1 ? { status: 403, body: { error: 'not_available', scope: 'device', text: 'Placeholder device text.' } } : { status: 200, body: { state: 'submitted' } }) });
  await openAndFill(page);
  await Promise.all([page.waitForEvent('load'), page.locator('#asg-submit').click()]); // hidden: the round leaves the screen
  await page.waitForFunction(() => typeof R !== 'undefined' && !R.assigned);
  assert.equal((await outbox(page))[0].status, 'held');
  assert.equal(await page.evaluate(() => JSON.stringify(R).includes('Kept on the device.')), false, 'a hidden draft is not on the screen');
  await page.evaluate(() => { asgAccountChanged(null); asgAccountChanged({ displayName: 'Fictional Judge', account_mark: 'acct-mark-Fictional-Judge', programs: [] }); });
  await page.waitForFunction(() => Object.values(JSON.parse(localStorage.getItem('tabula.assignedOutbox.v1'))).every((x) => x.status === 'sent'));
  assert.equal(calls.filter((c) => c.path.endsWith('/ballots')).length, 2);
  assert.deepEqual(errors, []);
});

// Why: one short fault at the send must not keep a ballot on the device. A server fault or a broken connection is tried again.
// A 403 for the device holds it, and it stayed held after the server gave the judge their rounds again: no press sent it.
test('one fault at the send: the ballot still goes, by link and by account; a refusal that stands holds it', async (t) => {
  const NO = { status: 403, body: { error: 'not_available', scope: 'device' } };
  for (const by of ['link', 'account']) for (const fault of ['503', 'no connection', '403 once', '403 for good', '403, and the list is good']) {
    const name = by + ', ' + fault; let n = 0, list = null, who = 200; const refused = fault.startsWith('403');
    const { page, calls, errors } = await open(t, { over: { myrounds: () => list || { status: 200, body: ROUNDS } }, ballot: () => {
      n++; if (fault === '403 for good') { list = NO; return NO; } if (fault.endsWith('good')) return NO;
      if (n === 1) { if (fault === '503') who = 503; return refused ? NO : { status: 503, body: {} }; }
      return { status: 200, body: { state: 'submitted' } }; } });
    await page.context().route('**/api/v1/me/profile', (r) => r.fulfill(who === 200 && by === 'account' ? { json: { displayName: 'Judge One', account_mark: 'acct-mark-Judge-Onexxxx', programs: [] } } : { status: who === 200 ? 401 : who, json: {} }));
    if (fault === 'no connection') await page.context().route('**/ballots', (r) => (++n === 1 ? r.abort() : r.fallback()));
    const fill = () => page.evaluate(() => { R.ballot = { ...R.ballot, winner: 'aff', pts: { Aff: 28.5, Neg: 28 }, rfd: 'Clear.' }; save(); showTab('ballot'); }), items = async () => (await outbox(page)).map((x) => x.status);
    if (by === 'link') { await page.goto(server.url + '?flags=assignedRounds:on' + LINK); await page.locator('#asg-card [data-asg="continue"]').click(); }
    else { await page.goto(server.url + '?flags=assignedRounds:on'); await page.waitForFunction(() => typeof R !== 'undefined' && asgReady); await page.evaluate(() => asgLiveCheck()); await page.evaluate(() => { store.set('tabula.assignedMeet.v1', { meetId: 'meet-0001' }); openAssignedSheet(); }); }
    await page.locator('#asg-card [data-asg="accept"]').click(); await openPanel(page, 'panel-0001'); await fill();
    if (refused) {
      await Promise.all([page.waitForEvent('load'), page.locator('#asg-submit').click()]); await page.waitForFunction(() => typeof R !== 'undefined' && asgReady && !R.assigned); // by account the page asks for the list by itself
      await page.locator('#asg-pill').click(); await page.waitForFunction(() => !asgClient.busy()); await page.waitForTimeout(fault.endsWith('good') ? 2500 : 400);
    } else {
      await page.locator('#asg-submit').click(); await page.waitForFunction(() => Object.values(JSON.parse(localStorage.getItem('tabula.assignedOutbox.v1'))).some((x) => x.status === 'waiting' && x.tries)); who = 200;
      await page.locator('#asg-submit').click(); await page.waitForTimeout(400);
    }
    const stands = fault.endsWith('good');
    assert.deepEqual([await items(), errors], [[stands ? 'held' : 'sent'], []], name);
    const count = (end) => calls.filter((c) => c.path.endsWith(end)).length, sends = count('/ballots');
    if (fault === '403, and the list is good') { // the ballot tried once more, and the other rounds stay open to the judge
      assert.equal(sends, 2, name); await page.evaluate(() => asgClient.checkAgain()); await page.waitForTimeout(600); assert.equal(count('/ballots'), 2, name + ': another list sends nothing');
      if (!(await page.locator('#asg-card').count())) await page.locator('#asg-pill').click();
      await openPanel(page, 'panel-0001'); await page.evaluate(() => showTab('ballot')); assert.equal(await page.evaluate(() => R.ballot.rfd), 'Clear.', name);
      await page.locator('#asg-submit').click(); await page.waitForTimeout(400); assert.deepEqual([count('/ballots'), await page.evaluate(() => Boolean(R.assigned)), await items()], [3, true, ['held']], name + ': a press sends it, and the round stays');
    }
    else assert.equal(sends, fault === '403 for good' || fault === 'no connection' ? 1 : 2, name);
  }
});

// Why: 403 not_available for the row stops the outbox for good.
// The draft is never readable again, so the app deletes it at once with its outbox item, and shows the server's text.
test('not_available, scope row: the ballot and the kept round are deleted at once; the server text shows', async (t) => {
  const { page, calls, errors } = await open(t, { ballot: () => ({ status: 403, body: { error: 'not_available', scope: 'row', text: 'Placeholder row text.' } }) });
  await openAndFill(page, 'Deleted for good.');
  await Promise.all([page.waitForEvent('load'), page.locator('#asg-submit').click()]);
  await page.waitForFunction(() => typeof R !== 'undefined' && !R.assigned);
  assert.deepEqual(await outbox(page), []);
  const kept = await page.evaluate(() => localStorage.getItem('tabula.assignedDrafts.v1') || '');
  assert.equal(kept.includes('Deleted for good.'), false, 'no copy of the draft is left');
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForTimeout(300);
  assert.equal(calls.filter((c) => c.path.endsWith('/ballots')).length, 1, 'stopped for good');
  assert.deepEqual(errors, []);
});

// Why: the link token is a one-time secret.
// Opening the link page alone must send nothing; the token must leave the address before any request; it must never be
// written to storage; and it must be dropped when the judge leaves.
test('link page: no request on open, token out of the address at once, never stored, dropped on leaving', async (t) => {
  const { page, calls, errors } = await open(t);
  await page.goto(server.url + '?flags=assignedRounds:on' + LINK);
  await page.locator('#asg-card [data-asg="continue"]').waitFor();
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => location.hash), '#/meet/meet-0001');
  // assert.equal(calls.filter((c) => !c.path.endsWith('/push')).length, 0, 'nothing is sent before Continue'); // CHANGED: the server's public push key (no session) may be read at start
  assert.equal(calls.filter((c) => !c.path.endsWith('/push') && !c.path.endsWith('/push/key')).length, 0, 'nothing is sent before Continue');
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
  assert.equal(stored.includes('L'.repeat(40)), false, 'the token is never in storage');
  await page.evaluate(() => { location.hash = '#/somewhere-else'; });
  await page.waitForFunction(() => asgLink === null);
  await page.evaluate(() => { location.hash = '#/meet/meet-0001'; });
  assert.equal(await page.locator('#asg-card [data-asg="continue"]').count(), 0, 'no Continue once the token is gone');
  assert.equal(calls.filter((c) => c.path.endsWith('/device')).length, 0);
  assert.deepEqual(errors, []);
});

// Why: an expired link offers "Ask for a new link", which sends only { token } to links/renew, and then no token stays in memory.
// The page gives the same words whatever the server decides.
test('link page: link_invalid, then Ask for a new link sends only the token, then drops it', async (t) => {
  const { page, calls, errors } = await open(t, { over: { device: () => ({ status: 403, body: { error: 'link_invalid' } }), renew: () => ({ status: 202, body: {} }) } });
  await page.goto(server.url + '?flags=assignedRounds:on' + LINK);
  await page.locator('#asg-card [data-asg="continue"]').click();
  await page.locator('#asg-card [data-asg="renew"]').click();
  await page.locator('#asg-card [data-asg-link-msg]', { hasText: 'Thank you. If a new link can be sent, it will come by email.' }).waitFor();
  const renew = calls.find((c) => c.path.endsWith('/links/renew'));
  assert.equal(renew.path, '/api/v1/meets/meet-0001/links/renew');
  assert.deepEqual(renew.body, { token: TOKEN });
  assert.equal(await page.evaluate(() => asgLink), null);
  assert.deepEqual(errors, []);
});

// Why: on iPhone Safari outside the home-screen app, push needs that app.
// The page offers "Use here" and "Copy the link"; copying builds the link from memory on the tap only, with no exchange
// before it; pasted in the app's field, the link exchanges once, and the field never submits by itself and is empty
// after the read.
test('iPhone: Copy the link copies the full link on the tap only; the paste field exchanges it once', async (t) => {
  const iphone = await browser.newContext({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1', viewport: { width: 390, height: 800 }, serviceWorkers: 'block' });
  t.after(() => iphone.close());
  // CHANGED: aiToolsNote added, as at the top of this file (was: no aiToolsNote).
  await iphone.addInitScript(() => { localStorage.setItem('policyJudge.settings.v1', JSON.stringify({ setupDone: true, tourOffered: true, d2NoteShown: true, aiToolsNote: 'shown' })); window.__copied = []; navigator.clipboard.writeText = async (x) => { window.__copied.push(x); }; });
  const calls = [];
  await iphone.route('**/api/v1/meets/**', (route) => { calls.push(new URL(route.request().url()).pathname); return route.fulfill({ status: 403, json: { error: 'statement_required', statement: STATEMENT } }); });
  const page = await iphone.newPage();
  await page.goto(server.url + '?flags=assignedRounds:on' + LINK);
  await page.locator('#asg-card [data-asg="copy"]').waitFor();
  assert.equal(await page.locator('#asg-card [data-asg="continue"]').textContent(), 'Use here (no alerts)');
  assert.deepEqual(await page.evaluate(() => window.__copied), [], 'nothing copied before the tap');
  await page.locator('#asg-card [data-asg="copy"]').click();
  const copied = await page.evaluate(() => window.__copied[0]);
  assert.ok(copied.endsWith('#/meet/meet-0001/link/' + TOKEN));
  assert.deepEqual(calls, [], 'no exchange before or for the copy');
  // In the home-screen app: the paste field, with no meet yet on that device.
  const app = await open(t);
  await app.page.goto(server.url + '?flags=assignedRounds:on');
  await app.page.locator('#asg-pill').click();
  const field = app.page.locator('#asg-paste');
  assert.equal(await field.getAttribute('autocomplete'), 'off');
  await field.fill(copied);
  await app.page.waitForTimeout(300);
  assert.equal(app.calls.filter((c) => c.path.endsWith('/device')).length, 0, 'pasting alone sends nothing');
  await app.page.locator('#asg-card [data-asg="paste"]').click();
  assert.equal(await app.page.evaluate(() => asgLink !== null), true);
  await accept(app.page);
  assert.equal(app.calls.filter((c) => c.path.endsWith('/device')).length, 1, 'exchanged once');
  assert.deepEqual(app.calls.find((c) => c.path.endsWith('/device')).body, { link_token: TOKEN });
  assert.deepEqual(errors(app), []);
});
const errors = (x) => x.errors;
// Waits until fn() is true (calls the fake server saw), at most 5 s: push registration runs after the list loads.
async function until(fn, ms = 5000) { const end = Date.now() + ms; while (!fn() && Date.now() < end) await new Promise((r) => setTimeout(r, 25)); return fn(); }

// Why: on a session change the meet-free push call must go first, then each meet with only its own device token.
// After a sign-in, every meet GET /meets lists with the new session is registered; a profile edit is not a session
// change.
test('push: meet-free call first on a session change, then each meet; GET /meets after a sign-in', async (t) => {
  // CHANGED: GET /meets says it used a session (signed_in), as the server does for a signed-in judge.
  const { page, calls, errors } = await open(t, { over: { meets: () => ({ status: 200, body: { meets: [{ id: 'meet-0001' }, { id: 'meet-0002' }], signed_in: true } }) } });
  await page.goto(server.url + '?flags=assignedRounds:on' + LINK);
  await accept(page);
  await page.locator('#asg-card .asg-row').first().waitFor();
  const pushes = () => calls.filter((c) => c.path.endsWith('/push'));
  // CHANGED: the meet is registered once its list says it is this app's (the device subscribes then), so the check waits
  // for it; the assertion is the same.
  await until(() => pushes().length >= 1);
  const before = pushes().length;
  assert.ok(before >= 1, 'the link exchange registers its meet');
  // assert.deepEqual(pushes()[0].body, { push_token: JSON.stringify({ endpoint: 'https://push.example/sub-1' }) }); // CHANGED: the push token is the whole subscription object, not text
  assert.deepEqual(pushes()[0].body, { push_token: { endpoint: 'https://push.example/sub-1', keys: { p256dh: 'BKey1', auth: 'auth1' } } });
  await page.evaluate(() => asgOutbox.setMeetMine('meet-0002', true)); // an earlier list showed debate rounds there
  await page.evaluate(() => asgAccountChanged(null)); // first sight: no change
  await page.evaluate(() => asgAccountChanged({ displayName: 'Fictional Judge', account_mark: 'acct-mark-Fictional-Judge', paradigm: '', programs: [] }));
  await page.waitForFunction((n) => true, before);
  await page.waitForTimeout(400);
  const after = pushes().slice(before).map((c) => c.path);
  assert.equal(after[0], '/api/v1/meets/push', 'the meet-free call goes first');
  assert.ok(after.includes('/api/v1/meets/meet-0001/push'));
  assert.ok(after.includes('/api/v1/meets/meet-0002/push'), 'a meet GET /meets lists with the new session');
  assert.equal(pushes().find((c) => c.path === '/api/v1/meets/push').headers['x-tabula-device'], undefined, 'the meet-free call carries no device token');
  assert.equal(calls.find((c) => c.path === '/api/v1/meets').headers['x-tabula-device'], DEVICE, 'GET /meets carries the device tokens');
  const n = pushes().length;
  await page.evaluate(() => asgAccountChanged({ displayName: 'Fictional Judge', account_mark: 'acct-mark-Fictional-Judge', paradigm: 'A new paradigm.', programs: [] }));
  await page.waitForTimeout(300);
  assert.equal(pushes().length, n, 'a paradigm edit is not a session change');
  assert.deepEqual(errors, []);
});

// Why: on a shared phone, a session change must hide every cached round and draft and close every shown meet notification.
// Only a later call that returns content shows it again, and only what it returned.
test('session change: the open round is put away hidden, notifications close, and content comes back only from a later call', async (t) => {
  const { page, errors } = await open(t);
  // await openAndFill(page, 'Account A words.'); // CHANGED: an account-only meet (a link meet does not hide on a session change now)
  await openAccountRound(page, 'Account A words.');
  await page.evaluate(() => { window.__tray.push({ tag: 'meet-meet-0001', close() { this.closed = true; } }, { tag: 'other', close() { this.closed = true; } }); });
  await page.evaluate(() => asgAccountChanged({ displayName: 'Account A', account_mark: 'acct-mark-Account-Axxxxx', programs: [] }));
  await Promise.all([page.waitForEvent('load'), page.evaluate(() => asgAccountChanged({ displayName: 'Account B', account_mark: 'acct-mark-Account-Bxxxxx', programs: [] }))]);
  await page.waitForFunction(() => typeof R !== 'undefined' && !R.assigned);
  assert.equal(await page.evaluate(() => JSON.stringify(R).includes('Account A words.')), false, 'the draft is not on the screen');
  assert.equal(await page.evaluate(() => asgHide.isHidden('meet-0001', 'panel-0001')), true);
  // A later call that returns the round shows it again; one it did not return stays hidden.
  await page.locator('#asg-pill').click();
  await page.locator('#asg-card .asg-row').first().waitFor();
  assert.equal(await page.evaluate(() => asgHide.isHidden('meet-0001', 'panel-0001')), false);
  await page.evaluate(() => { asgHide.hideMeets(['meet-0001']); asgHide.show('meet-0001', ['panel-0002']); });
  assert.equal(await page.evaluate(() => asgHide.isHidden('meet-0001', 'panel-0001')), true);
  assert.deepEqual(errors, []);
});

// Why: shown meet notifications must close on a session change (a parent's notice must leave the tray).
test('session change: every shown meet notification closes; others stay', async (t) => {
  const { page, errors } = await open(t);
  await page.goto(server.url + '?flags=assignedRounds:on');
  await page.waitForFunction(() => typeof R !== 'undefined');
  await page.evaluate(() => { window.__tray.push({ tag: 'meet-meet-0001', close() { this.closed = true; } }, { tag: 'other', close() { this.closed = true; } }); });
  await page.evaluate(() => asgAccountChanged({ displayName: 'Parent', account_mark: 'acct-mark-Parentxxxxxxxx', programs: [] }));
  await page.evaluate(() => asgAccountChanged({ displayName: 'Child', account_mark: 'acct-mark-Childxxxxxxxxx', programs: [] }));
  await page.waitForFunction(() => window.__tray[0].closed === true);
  assert.equal(await page.evaluate(() => Boolean(window.__tray[1].closed)), false);
  assert.deepEqual(errors, []);
});

// Why: a rounds answer to a call sent before a session change must not bring the cached rounds back under the new session (on a shared phone, the next person would see them).
test('session change while My rounds loads: the late answer does not show the hidden rounds again', async (t) => {
  const { page, errors } = await open(t);
  // await page.goto(server.url + '?flags=assignedRounds:on' + LINK); // CHANGED: an account-only meet (a link meet does not hide now)
  // await accept(page);
  // await page.locator('#asg-card .asg-row').first().waitFor();
  await page.goto(server.url + '?flags=assignedRounds:on');
  await page.waitForFunction(() => typeof R !== 'undefined' && asgReady);
  await page.evaluate(() => { localStorage.setItem('tabula.assignedMeet.v1', JSON.stringify({ meetId: 'meet-0001' })); localStorage.setItem('tabula.assignedAccepted.v1', JSON.stringify({ 'meet-0001': 'test-1' })); });
  await page.evaluate(() => asgAccountChanged({ displayName: 'Account A', account_mark: 'acct-mark-Account-Axxxxx', programs: [] }));
  await page.route(/\/my-rounds$/, (route) => route.fulfill({ json: ROUNDS }));
  await page.locator('#asg-pill').click();
  await page.locator('#asg-card .asg-row').first().waitFor();
  let release;
  const gate = new Promise((r) => { release = r; });
  // The late call is answered with the rounds; any later call (a load queued under the new session, B) gets an empty
  // list, as the server gives an account with no rounds there, so only the late answer could show them.
  let lists = 0;
  await page.route(/\/my-rounds$/, async (route) => { if (++lists === 1) { await gate; await route.fulfill({ json: ROUNDS }); } else await route.fulfill({ json: { ...ROUNDS, rounds: [] } }); });
  await page.evaluate(() => { asgAccountChanged({ displayName: 'Account A', account_mark: 'acct-mark-Account-Axxxxx', programs: [] }); asgLoad(); });
  await page.evaluate(() => asgAccountChanged({ displayName: 'Account B', account_mark: 'acct-mark-Account-Bxxxxx', programs: [] })); // the session changes while the call is out
  release();
  await page.waitForFunction(() => !asgBusy);
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => asgHide.isHidden('meet-0001', 'panel-0001')), true, 'still hidden');
  assert.deepEqual(errors, []);
});

// Why: a session change seen in one open page must put the hidden round away in every other open page too, not only after a reload.
test('another open page hides the meet: this page puts its open round away at once', async (t) => {
  const { page, errors } = await open(t);
  await openAndFill(page, 'Seen in the first page.');
  const other = await page.context().newPage();
  await other.goto(server.url + '/sw.js'); // the same origin, without the app
  await Promise.all([page.waitForEvent('load'), other.evaluate(() => localStorage.setItem('tabula.assignedHidden.v1', JSON.stringify({ 'meet-0001': { shown: [] } })))]);
  await page.waitForFunction(() => typeof R !== 'undefined' && !R.assigned);
  assert.equal(await page.evaluate(() => JSON.stringify(R).includes('Seen in the first page.')), false);
  assert.deepEqual(errors, []);
});

// Why: a tapped meet notification opens the app at #/meet/<id>.
// My rounds for that meet must open, and the address must go back to the page's own, so a reload does not open it again.
// A meet the device does not hold opens nothing.
test('#/meet/<id> opens My rounds for a meet the device holds, then leaves the address', async (t) => {
  const { page, errors } = await open(t);
  await page.goto(server.url + '?flags=assignedRounds:on' + LINK);
  await accept(page);
  await page.locator('#asg-card .asg-row').first().waitFor();
  await page.locator('#asg-card .ask-x[data-asg="close"]').click();
  await page.waitForFunction(() => document.getElementById('asg-sheet').hidden);
  await page.evaluate(() => { location.hash = '#/meet/meet-9999'; });
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => document.getElementById('asg-sheet').hidden), true, 'an unknown meet opens nothing');
  assert.equal(await page.evaluate(() => location.hash), '', 'and the address goes back to the page\'s own');
  await page.evaluate(() => { location.hash = '#/meet/meet-0001'; });
  await page.waitForFunction(() => !document.getElementById('asg-sheet').hidden);
  assert.equal(await page.evaluate(() => location.hash), '');
  assert.deepEqual(errors, []);
});

// Why: a new link exchange gives the device a new token.
// A held ballot must go again with it, not wait for a session change that may never come (a judge with no account).
test('not_available, scope device: a new link exchange sends the held ballot again', async (t) => {
  let n = 0;
  const { page, calls, errors } = await open(t, { ballot: () => (++n === 1 ? { status: 403, body: { error: 'not_available', scope: 'device', text: 'Placeholder device text.' } } : { status: 200, body: { state: 'submitted' } }) });
  await openAndFill(page);
  await Promise.all([page.waitForEvent('load'), page.locator('#asg-submit').click()]);
  await page.waitForFunction(() => typeof R !== 'undefined' && !R.assigned);
  await page.evaluate((h) => { location.hash = h; }, LINK);
  await page.locator('#asg-card [data-asg="continue"]').click();
  await page.waitForFunction(() => Object.values(JSON.parse(localStorage.getItem('tabula.assignedOutbox.v1'))).every((x) => x.status === 'sent'));
  assert.equal(calls.filter((c) => c.path.endsWith('/ballots')).length, 2);
  assert.deepEqual(errors, []);
});

// Why: the worker fetches a notice only when the page saw a live session.
// A cached profile (offline) must not count, or a push could be fetched with a session that is gone. The record is the
// app's own (key worker:<scope>).
test('worker record: sessionOk only after a live profile answer; signedIn from the last known state', async (t) => {
  let answer = { status: 503, body: {} };
  const { page, errors } = await open(t);
  await page.route('**/api/v1/me/profile', (route) => route.fulfill({ status: answer.status, json: answer.body }));
  await page.addInitScript(() => localStorage.setItem('tabula.profile.v1', JSON.stringify({ displayName: 'Fictional Judge', account_mark: 'acct-mark-Fictional-Judge', paradigm: '', programs: [] })));
  const record = () => page.evaluate(() => new Promise((resolve) => {
    const open = indexedDB.open('tabula-assigned', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('kv');
    open.onsuccess = () => { const g = open.result.transaction('kv').objectStore('kv').get('worker:/'); g.onsuccess = () => resolve(g.result || null); };
  }));
  await page.goto(server.url + '?flags=assignedRounds:on');
  await page.waitForFunction(() => typeof R !== 'undefined' && typeof asgLiveCheck === 'function');
  await page.evaluate(() => asgLiveCheck());
  await page.waitForTimeout(200);
  assert.equal((await record()).sessionOk, false, 'no live answer: no live session');
  answer = { status: 200, body: { displayName: 'Fictional Judge', account_mark: 'acct-mark-Fictional-Judge', paradigm: '', programs: [] } };
  await page.evaluate(() => asgLiveCheck());
  await page.waitForFunction(() => asgSessionOk === true);
  await page.waitForTimeout(200);
  assert.deepEqual([(await record()).signedIn, (await record()).sessionOk], [true, true]);
  assert.deepEqual(errors, []);
});

// Why: a round hidden after the list came (here by a gated answer on this page) must not open from that list.
// Only a later call that returns it shows it again.
test('a hidden round does not open from a list loaded before it was hidden', async (t) => {
  const { page, errors } = await open(t);
  await page.goto(server.url + '?flags=assignedRounds:on' + LINK);
  await accept(page);
  await page.locator('#asg-card .asg-row').first().waitFor();
  await page.evaluate(() => { asgHide.hideMeets(['meet-0001']); return asgOpenRound('panel-0001'); });
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => Boolean(R.assigned)), false, 'the round did not open');
  assert.deepEqual(errors, []);
});

// Why: alerts need the person's yes. The app must never ask by itself.
// On the "Turn on alerts" tap it asks once, subscribes with the server's public key, and registers every meet with the
// new subscription.
test('Turn on alerts: no ask before the tap; one ask, a subscription with the server key, then every meet registers', async (t) => {
  const key = Buffer.from(Uint8Array.from({ length: 65 }, (_, i) => (i === 0 ? 4 : i))).toString('base64url');
  const { page, calls, errors } = await open(t, { over: { key: () => ({ status: 200, body: { key } }) } });
  await page.addInitScript(() => localStorage.setItem('fake.nosub', '1'));
  await page.goto(server.url + '?flags=assignedRounds:on' + LINK);
  await accept(page);
  await page.locator('#asg-card .asg-row').first().waitFor();
  assert.equal(await page.evaluate(() => window.__asked), 0, 'never asked by itself');
  assert.equal(calls.filter((c) => c.path.endsWith('/push')).length, 0, 'no subscription: nothing to register');
  await page.locator('#asg-card [data-asg="alerts"]').click();
  await page.waitForFunction(() => window.__sub !== null);
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => window.__asked), 1);
  assert.deepEqual(await page.evaluate(() => window.__subOpts), { userVisibleOnly: true, key: 65 });
  const push = calls.find((c) => c.path === '/api/v1/meets/meet-0001/push');
  assert.deepEqual(push.body, { push_token: { endpoint: 'https://push.example/new', keys: { p256dh: 'BKey2', auth: 'auth2' } } });
  assert.equal(await page.locator('#asg-card [data-asg="alerts"]').count(), 0, 'the button goes once alerts are on');
  assert.deepEqual(errors, []);
});

// Why: the server's stable account_mark decides a session change when the profile has one.
// A new mark hides the cached rounds even when the name and teams are the same.
test('account_mark: a new mark with the same name and teams is a session change', async (t) => {
  const { page, errors } = await open(t);
  await page.goto(server.url + '?flags=assignedRounds:on');
  await page.waitForFunction(() => typeof R !== 'undefined');
  await page.evaluate(() => { asgAccountChanged(L.parseProfile({ displayName: 'Same Name', programs: [], account_mark: 'a'.repeat(32) })); asgHide.show('meet-0001', ['x']); });
  // await page.evaluate(() => { localStorage.setItem('tabula.assignedDevice.v1', JSON.stringify({ 'meet-0001': 'D'.repeat(40) })); asgAccountChanged(L.parseProfile({ displayName: 'Same Name', programs: [], account_mark: 'b'.repeat(32) })); }); // CHANGED: an account's meet (no device token: a link meet does not hide now)
  await page.evaluate(() => { localStorage.setItem('tabula.assignedMeet.v1', JSON.stringify({ meetId: 'meet-0001' })); asgAccountChanged(L.parseProfile({ displayName: 'Same Name', programs: [], account_mark: 'b'.repeat(32) })); });
  assert.equal(await page.evaluate(() => asgHide.isHidden('meet-0001', 'panel-0001')), true);
  // assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('tabula.assignedSession.v1')).mark), 'in:a:' + 'b'.repeat(32)); // CHANGED: the device keeps a hash of the mark, never the mark
  // assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('tabula.assignedSession.v1')).mark), await page.evaluate(() => 'in:a:' + ASG.shortHash('b'.repeat(32)))); // CHANGED: marks carry a version
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('tabula.assignedSession.v1')).mark), await page.evaluate(() => ASG.MARK_ACCOUNT + ASG.shortHash('b'.repeat(32))));
  assert.equal(await page.evaluate(() => localStorage.getItem('tabula.assignedSession.v1').includes('b'.repeat(32))), false);
  assert.deepEqual(errors, []);
});

// Why: a session change seen by another open page must also stop a rounds answer that is still out in this page from showing the old session's rounds again.
test('another page changes the session while My rounds loads: the late answer shows nothing', async (t) => {
  const { page, errors } = await open(t);
  await page.goto(server.url + '?flags=assignedRounds:on' + LINK);
  await accept(page);
  await page.locator('#asg-card .asg-row').first().waitFor();
  let release;
  const gate = new Promise((r) => { release = r; });
  let out = false;
  await page.route(/\/my-rounds$/, async (route) => { out = true; await gate; await route.fulfill({ json: ROUNDS }); });
  await page.evaluate(() => { asgLoad(); }); // not awaited: the call stays out
  while (!out) await page.waitForTimeout(20);
  const other = await page.context().newPage();
  await other.goto(server.url + '/sw.js');
  await other.evaluate(() => { localStorage.setItem('tabula.assignedSession.v1', JSON.stringify({ mark: 'in:other' })); localStorage.setItem('tabula.assignedHidden.v1', JSON.stringify({ 'meet-0001': { shown: [] } })); });
  await page.waitForFunction(() => asgRounds === null);
  release();
  await page.waitForFunction(() => !asgBusy);
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => asgHide.isHidden('meet-0001', 'panel-0001')), true);
  assert.equal(await page.locator('#asg-card .asg-row').count(), 0);
  assert.deepEqual(errors, []);
});

// Why: the link token must go on every way out of the link page, also Esc, not only the Close button.
test('link page: Esc drops the token', async (t) => {
  const { page, calls, errors } = await open(t);
  await page.goto(server.url + '?flags=assignedRounds:on' + LINK);
  await page.locator('#asg-card [data-asg="continue"]').waitFor();
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => asgLink === null);
  assert.equal(await page.evaluate(() => location.hash), '');
  await page.evaluate(() => openAssignedSheet());
  assert.equal(await page.locator('#asg-card [data-asg="continue"]').count(), 0);
  assert.equal(calls.filter((c) => c.path.endsWith('/device')).length, 0);
  assert.deepEqual(errors, []);
});

// Why: 403 not_available on my-rounds or accept is a gated answer for the meet.
// Its cached content is hidden and the server's text shows (not "your link has ended").
test('gated my-rounds: the meet is hidden and the server text shows', async (t) => {
  let gated = false;
  const { page, errors } = await open(t, { over: { myrounds: () => (gated ? { status: 403, body: { error: 'not_available', text: 'Placeholder gate text.' } } : { status: 200, body: ROUNDS }) } });
  await page.goto(server.url + '?flags=assignedRounds:on' + LINK);
  await accept(page);
  await page.locator('#asg-card .asg-row').first().waitFor();
  gated = true;
  await page.locator('#asg-card [data-asg="reload"]').click();
  await page.locator('#asg-card', { hasText: 'Placeholder gate text.' }).waitFor();
  assert.equal(await page.evaluate(() => asgHide.isHidden('meet-0001', 'panel-0001')), true);
  assert.equal(await page.locator('#asg-card .asg-row').count(), 0);
  assert.deepEqual(errors, []);
});

// Why: a restore replaces every round key and doc.
// The open assigned round must be kept (with its docs), and a file's round with an assigned mark must come back as an
// ordinary round, never as a live assigned one.
test('restore: the open assigned round and its docs are kept; the file\'s round loses the assigned mark', async (t) => {
  const { page, errors } = await open(t);
  await openAndFill(page, 'Kept through a restore.');
  const out = await page.evaluate(() => {
    const id = R.id;
    const fileRound = { id: 'file-round', assigned: { meetId: 'meet-0001', panelId: 'panel-0009' }, meet_id: 'meet-0001', panel_id: 'panel-0009' };
    const parts = asgRestoreParts({ [STORE]: JSON.stringify(fileRound) }, [{ id: 'doc-file', roundId: 'file-round' }], [{ id: 'doc-open', roundId: id }, { id: 'doc-other', roundId: 'gone' }]);
    const r = JSON.parse(parts.storage[STORE]);
    return { kept: JSON.stringify(JSON.parse(localStorage.getItem('tabula.assignedDrafts.v1'))).includes('Kept through a restore.'), marks: [r.assigned, r.meet_id, r.panel_id], docs: parts.docs.map((d) => d.id) };
  });
  assert.deepEqual(out, { kept: true, marks: [undefined, undefined, undefined], docs: ['doc-file', 'doc-open'] });
  assert.deepEqual(errors, []);
});

// Why: a page back from the back-forward cache missed every storage event while frozen.
// It must check again and put away a round that was hidden meanwhile.
test('back from the back-forward cache: a round hidden meanwhile is put away', async (t) => {
  const { page, errors } = await open(t);
  await openAndFill(page, 'Hidden while frozen.');
  await page.evaluate(() => localStorage.setItem('tabula.assignedHidden.v1', JSON.stringify({ 'meet-0001': { shown: [] } })));
  await Promise.all([page.waitForEvent('load'), page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })))]);
  await page.waitForFunction(() => typeof R !== 'undefined' && !R.assigned);
  assert.equal(await page.evaluate(() => JSON.stringify(R).includes('Hidden while frozen.')), false);
  assert.deepEqual(errors, []);
});

// Why: account_mark is required: a signed-in profile without it is an unknown session, a change that hides.
// The same account (the same mark) hides nothing; another account with a mark is a change.
// CHANGED: was 'account_mark: the first mark of the same account hides nothing; another account does' (no
// name-and-teams mark now: the first mark after none is a change).
test('account_mark: the same mark hides nothing; no mark, or another mark, does', async (t) => {
  const { page, errors } = await open(t);
  await page.goto(server.url + '?flags=assignedRounds:on');
  await page.waitForFunction(() => typeof R !== 'undefined');
  // await page.evaluate(() => { localStorage.setItem('tabula.assignedDevice.v1', JSON.stringify({ 'meet-0001': 'D'.repeat(40) })); asgAccountChanged(L.parseProfile({ displayName: 'Same Name', programs: [], account_mark: 'a'.repeat(32) })); }); // CHANGED: an account's meet (no device token)
  await page.evaluate(() => { localStorage.setItem('tabula.assignedMeet.v1', JSON.stringify({ meetId: 'meet-0001' })); asgAccountChanged(L.parseProfile({ displayName: 'Same Name', programs: [], account_mark: 'a'.repeat(32) })); });
  await page.evaluate(() => asgAccountChanged(L.parseProfile({ displayName: 'Same Name', programs: [], account_mark: 'a'.repeat(32) })));
  assert.equal(await page.evaluate(() => asgHide.isHidden('meet-0001', 'panel-0001')), false, 'the same account');
  await page.evaluate(() => asgAccountChanged(L.parseProfile({ displayName: 'Same Name', programs: [] })));
  assert.equal(await page.evaluate(() => asgHide.isHidden('meet-0001', 'panel-0001')), true, 'no mark: an unknown session');
  await page.evaluate(() => asgAccountChanged(L.parseProfile({ displayName: 'Same Name', programs: [], account_mark: 'a'.repeat(32) })));
  await page.evaluate(() => asgHide.show('meet-0001', ['panel-0001']));
  await page.evaluate(() => asgAccountChanged(L.parseProfile({ displayName: 'Same Name', programs: [], account_mark: 'b'.repeat(32) })));
  assert.equal(await page.evaluate(() => asgHide.isHidden('meet-0001', 'panel-0001')), true, 'another account');
  assert.deepEqual(errors, []);
});

// Why: an assigned round is never saved to a file.
// Save round file must say so (not break), and opening a round file over it must keep it on the device with its docs,
// not drop it.
test('round files: Save says the assigned round stays; opening a file keeps the assigned round', async (t) => {
  const { page, errors } = await open(t);
  await openAndFill(page, 'Kept when a file opens.');
  await page.evaluate(() => saveRoundFile(false));
  await page.getByText('An assigned round stays on this device. It is not saved to a file.').first().waitFor();
  const file = { name: 'other.tab', mimeType: 'application/json', buffer: Buffer.from(await page.evaluate(() => JSON.stringify(L.buildRoundFile(freshRound(), [])))) };
  await page.locator('#round-open').setInputFiles(file);
  await page.locator('#ask-btns button', { hasText: 'Open round' }).waitFor();
  await page.getByText('The assigned round stays on this device, in My rounds.').waitFor(); // not the promise of a download
  await Promise.all([page.waitForEvent('load'), page.locator('#ask-btns button', { hasText: 'Open round' }).click()]);
  await page.waitForFunction(() => typeof R !== 'undefined' && !R.assigned);
  assert.equal(await page.evaluate(() => JSON.stringify(JSON.parse(localStorage.getItem('tabula.assignedDrafts.v1')) || {}).includes('Kept when a file opens.')), true);
  assert.deepEqual(errors, []);
});

// Why: with the switch off, a session change seen in one open page must still put away the assigned round in another open page (a shared device).
// Nothing is sent.
test('switch off: another open page hides the meet, and this page puts its round away', async (t) => {
  const { page, calls, errors } = await open(t);
  await openAndFill(page, 'Seen with the switch off.');
  await page.goto(server.url + '?flags=assignedRounds:off'); // the same round, now with the switch off
  await page.waitForFunction(() => typeof R !== 'undefined' && R.assigned);
  assert.equal(await page.locator('#new-round').textContent(), 'New round'); // this round is kept: nothing is cleared
  const before = calls.length;
  const other = await page.context().newPage();
  await other.goto(server.url + '/sw.js');
  await Promise.all([page.waitForEvent('load'), other.evaluate(() => localStorage.setItem('tabula.assignedHidden.v1', JSON.stringify({ 'meet-0001': { shown: [] } })))]);
  await page.waitForFunction(() => typeof R !== 'undefined' && !R.assigned);
  assert.equal(await page.evaluate(() => JSON.stringify(R).includes('Seen with the switch off.')), false);
  assert.equal(calls.length, before, 'nothing is sent with the switch off');
  assert.deepEqual(errors, []);
});

// Why: the device must never keep the server's account_mark on disk; the cached profile holds only its hash.
test('the cached profile keeps only a hash of account_mark', async (t) => {
  const { page, errors } = await open(t);
  await page.goto(server.url + '?flags=assignedRounds:on');
  await page.waitForFunction(() => typeof R !== 'undefined');
  await page.evaluate(() => applyProfile(L.parseProfile({ displayName: 'Fictional Judge', paradigm: '', programs: [], account_mark: 'q'.repeat(32) })));
  const cached = await page.evaluate(() => localStorage.getItem('tabula.profile.v1'));
  assert.equal(cached.includes('q'.repeat(32)), false);
  assert.match(cached, /"account_mark_hash":"[0-9a-f]{16}"/);
  assert.deepEqual(errors, []);
});

// Why: after a reload the cached profile (with only the mark's hash) must give the same session mark as the live profile, or every page start would count as a session change and hide every meet.
test('account_mark: a reload with the cached profile is not a session change', async (t) => {
  const { page, errors } = await open(t);
  await page.goto(server.url + '?flags=assignedRounds:on');
  await page.waitForFunction(() => typeof R !== 'undefined');
  await page.evaluate(() => { localStorage.setItem('tabula.assignedDevice.v1', JSON.stringify({ 'meet-0001': 'D'.repeat(40) })); applyProfile(L.parseProfile({ displayName: 'Fictional Judge', paradigm: '', programs: [], account_mark: 'r'.repeat(32) })); });
  await page.reload();
  await page.waitForFunction(() => typeof R !== 'undefined' && asgReady);
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => asgHide.isHidden('meet-0001', 'panel-0001')), false);
  // The cached profile itself, as js/account.js reads it at start, gives the same mark (whatever the load order).
  await page.evaluate(() => asgAccountChanged(L.cachedProfile(JSON.parse(localStorage.getItem('tabula.profile.v1')))));
  assert.equal(await page.evaluate(() => asgHide.isHidden('meet-0001', 'panel-0001')), false, 'the cached profile is the same session');
  assert.deepEqual(errors, []);
});

// Why: on a shared device two accounts may judge the same panel.
// After a session change, the second account's list shows that panel again, but the first account's kept round must not
// open for it: the second gets a fresh round. (An account-only meet: no link on this device. A meet reached by a link is
// the device's, whoever signs in.)
test('two accounts, one panel: the second account never opens the first account\'s round', async (t) => {
  const { page, errors } = await open(t);
  // await page.goto(server.url + '?flags=assignedRounds:on'); // CHANGED: an account-only meet (no link), set up below
  await page.goto(server.url + '?flags=assignedRounds:on');
  await page.waitForFunction(() => typeof R !== 'undefined' && asgReady);
  await page.evaluate(() => { localStorage.setItem('tabula.assignedMeet.v1', JSON.stringify({ meetId: 'meet-0001' })); localStorage.setItem('tabula.assignedAccepted.v1', JSON.stringify({ 'meet-0001': 'test-1' })); });
  await page.evaluate(() => asgAccountChanged({ displayName: 'Account A', account_mark: 'acct-mark-Account-Axxxxx', programs: [] }));
  // await openAndFill(page, 'Account A private words.'); // CHANGED: opened from My rounds, with no link
  await page.route(/\/my-rounds$/, (route) => route.fulfill({ json: ROUNDS }));
  await page.locator('#asg-pill').click();
  await Promise.all([page.waitForEvent('load'), page.locator('#asg-card [data-asg-open="panel-0001"]').click()]);
  await page.waitForFunction(() => typeof R !== 'undefined' && R.assigned && document.getElementById('asg-submit'));
  await page.evaluate(() => { R.ballot = { ...R.ballot, winner: 'aff', rfd: 'Account A private words.' }; save(); });
  assert.equal(await page.evaluate(() => R.assigned.owner.startsWith('in:')), true, 'owned by the account');
  await Promise.all([page.waitForEvent('load'), page.evaluate(() => asgAccountChanged({ displayName: 'Account B', account_mark: 'acct-mark-Account-Bxxxxx', programs: [] }))]);
  await page.waitForFunction(() => typeof R !== 'undefined' && asgReady && !R.assigned);
  await page.locator('#asg-pill').click();
  await page.locator('#asg-card [data-asg-open="panel-0001"]').waitFor();
  await Promise.all([page.waitForEvent('load'), page.locator('#asg-card [data-asg-open="panel-0001"]').click()]);
  await page.waitForFunction(() => typeof R !== 'undefined' && R.assigned);
  assert.equal(await page.evaluate(() => JSON.stringify(R).includes('Account A private words.')), false, 'a fresh round for B');
  assert.equal(await page.evaluate(() => JSON.stringify(JSON.parse(localStorage.getItem('tabula.assignedDrafts.v1'))).includes('Account A private words.')), true, 'A\'s round stays kept for A');
  assert.deepEqual(errors, []);
});

// Why: the link token must leave the address in <head>, before anything draws or any request goes out.
// The head script hands it over once and keeps nothing after.
test('link page: the head script takes the link before anything else and hands it over once', async (t) => {
  const { page, errors } = await open(t);
  await page.addInitScript(() => { window.__hashAtFirstScript = null; document.addEventListener('readystatechange', () => { if (window.__hashAtFirstScript === null) window.__hashAtFirstScript = location.hash; }, { once: true }); });
  await page.goto(server.url + '?flags=assignedRounds:on' + LINK);
  await page.locator('#asg-card [data-asg="continue"]').waitFor();
  assert.equal(await page.evaluate(() => window.__hashAtFirstScript), '#/meet/meet-0001', 'already out when the document became interactive');
  assert.equal(await page.evaluate(() => window.TabulaLinkBoot.take()), null, 'nothing kept after the hand-over');
  assert.deepEqual(errors, []);
});

// Why: a meet reached by a link belongs to the device token: a link judge who signs in or out keeps their round open.
// CHANGED: the round is no longer put away and opened again; a link meet does not hide on a session change, so it stays.
test('a link judge who signs in keeps their own round', async (t) => {
  const { page, errors } = await open(t);
  await openAndFill(page, 'My own words, before sign-in.');
  await page.evaluate(() => asgAccountChanged(null));
  // await Promise.all([page.waitForEvent('load'), page.evaluate(() => asgAccountChanged({ displayName: 'Fictional Judge', account_mark: 'acct-mark-Fictional-Judge', programs: [] }))]);
  // await page.waitForFunction(() => typeof R !== 'undefined' && asgReady && !R.assigned); // put away by the hide
  // await page.locator('#asg-pill').click();
  // await Promise.all([page.waitForEvent('load'), page.locator('#asg-card [data-asg-open="panel-0001"]').click()]);
  // await page.waitForFunction(() => typeof R !== 'undefined' && R.assigned);
  await page.evaluate(() => asgAccountChanged({ displayName: 'Fictional Judge', account_mark: 'acct-mark-Fictional-Judge', programs: [] }));
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => Boolean(R.assigned) && asgHide.isHidden('meet-0001', 'panel-0001') === false), true, 'still open, not hidden');
  assert.equal(await page.evaluate(() => JSON.stringify(R).includes('My own words, before sign-in.')), true, 'their own round came back');
  // assert.equal(await page.evaluate(() => R.assigned.owner), 'device:meet-0001'); // CHANGED: a link meet's owner is its link's own (meet and token)
  assert.equal(await page.evaluate(() => R.assigned.owner === asgClient.ownerFor('meet-0001') && R.assigned.owner.startsWith('device:meet-0001:')), true);
  assert.deepEqual(errors, []);
});

// Why: a link for a meet the account reached first must move only that meet's kept and open rounds of that account to the device.
// A backup made before this file finished loading must still leave the open assigned round out; and a ballot the server
// answered for good cannot be sent again.
test('reown for one meet; a backup before the page part is ready; a final ballot\'s button is off', async (t) => {
  const { page, errors } = await open(t);
  await page.goto(server.url + '?flags=assignedRounds:on');
  await page.waitForFunction(() => typeof R !== 'undefined' && asgReady);
  const out = await page.evaluate(() => {
    const a = (meetId, p, owner) => ({ meetId, panelId: p, panelVersion: 1, schemaVersion: 2, rules: { points: { min: 25, max: 30, step: 0.5 } }, recordingAllowed: false, owner });
    const d = {};
    for (const x of [a('meet-0001', 'panel-0002', 'in:a1:x'), a('meet-0002', 'panel-0003', 'in:a1:x'), a('meet-0001', 'panel-0004', 'in:a1:y')]) d[asgDraftKey(x)] = { ...R, id: 'k-' + x.panelId, assigned: x };
    store.set(ASG_DRAFTS, d);
    R.assigned = a('meet-0001', 'panel-0001', 'in:a1:x'); save();
    const n = asgReown('in:a1:x', 'device:meet-0001', 'meet-0001');
    const owners = Object.values(store.get(ASG_DRAFTS, {})).map((r) => r.assigned.panelId + '=' + r.assigned.owner).sort();
    asgReady = false;
    const parts = asgBackupParts({ [STORE]: JSON.stringify(R), 'policyJudge.settings.v1': '{}' }, [{ id: 'd1', roundId: R.id }, { id: 'd2', roundId: 'k-panel-0003' }, { id: 'd3', roundId: 'own-round' }]);
    asgReady = true;
    return { n, owners, open: R.assigned.owner, keys: Object.keys(parts.storage), docs: parts.docs.map((x) => x.id) };
  });
  assert.equal(out.n, 2, 'one kept round and the open round');
  assert.deepEqual(out.owners, ['panel-0002=device:meet-0001', 'panel-0003=in:a1:x', 'panel-0004=in:a1:y']);
  assert.equal(out.open, 'device:meet-0001');
  assert.deepEqual([out.keys, out.docs], [['policyJudge.settings.v1'], ['d3']], 'no assigned round in the backup');
  await page.evaluate(() => {
    store.set(ASG_KEYS.device, { 'meet-0001': 'D'.repeat(40) }); // the link round's meet: the device holds its token
    const x = asgOutbox.items(); const id = 'cb-final';
    x[id] = { id, meetId: R.assigned.meetId, panelId: R.assigned.panelId, owner: asgClient.ownerFor(R.assigned.meetId), status: 'final', error: 'ballot_exists', rev: 1, payload: {}, receipt: null };
    store.set(ASG_KEYS.outbox, x); renderAssigned();
  });
  assert.equal(await page.locator('#asg-submit').isDisabled(), true);
  assert.deepEqual(errors, []);
});

// Why: a device not opened for weeks after a meet ended must still delete the open assigned round, also when the same sweep prunes the meet record that says the meet is over.
test('a long gap: the open round of a meet that ended long ago goes, and is not kept', async (t) => {
  const { page, calls, errors } = await open(t);
  await page.goto(server.url + '?flags=assignedRounds:off');
  await page.waitForFunction(() => typeof R !== 'undefined');
  await page.evaluate(() => {
    const a = { meetId: 'meet-0001', panelId: 'panel-0001', panelVersion: 1, schemaVersion: 2, rules: { points: { min: 25, max: 30, step: 0.5 } }, recordingAllowed: false, owner: 'device:meet-0001' };
    localStorage.setItem('tabula.assignedMeets.v1', JSON.stringify({ 'meet-0001': { ends: Date.now() - 40 * 24 * 60 * 60 * 1000 } }));
    localStorage.setItem('tabula.assignedDevice.v1', JSON.stringify({ 'meet-0001': 'D'.repeat(40) }));
    R.assigned = a; R.ballot.rfd = 'Assigned round words.'; save();
  });
  await page.reload();
  await page.waitForFunction(() => typeof R !== 'undefined' && !R.assigned);
  assert.equal(await page.evaluate(() => R.ballot.rfd), '');
  assert.equal(await page.evaluate(() => localStorage.getItem('tabula.assignedDrafts.v1') || '{}'), '{}', 'not kept as a hidden round');
  assert.equal(await page.evaluate(() => 'meet-0001' in JSON.parse(localStorage.getItem('tabula.assignedMeets.v1') || '{}')), false, 'the record went too');
  assert.deepEqual(calls, []);
  assert.deepEqual(errors, []);
});

// Why: a notice tapped while a link page is open drops the link and still opens the tapped meet (not a dead address).
test('a tapped notice while a link page is open opens that meet', async (t) => {
  const { page, errors } = await open(t);
  await page.addInitScript(() => localStorage.setItem('tabula.assignedDevice.v1', JSON.stringify({ 'meet-0002': 'D'.repeat(40) })));
  await page.goto(server.url + '?flags=assignedRounds:on' + LINK);
  await page.locator('#asg-card [data-asg="continue"]').waitFor();
  await page.evaluate(() => { location.hash = '#/meet/meet-0002'; });
  await page.waitForFunction(() => asgLink === null && !location.hash.includes('meet-0002'));
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('tabula.assignedMeet.v1')).meetId), 'meet-0002');
  assert.deepEqual(errors, []);
});

// Why: when the organiser changed the open round, it must take the new panel version, or its ballot is refused.
test('the open round, changed by the organizer, takes the new panel version', async (t) => {
  const { page, errors } = await open(t);
  await openAndFill(page, 'Kept words.');
  assert.equal(await page.evaluate(() => R.assigned.panelVersion), 1);
  const next = { ...ROUNDS, rounds: ROUNDS.rounds.map((r) => (r.panel_id === 'panel-0001' ? { ...r, panel_version: 2 } : r)) };
  await page.route(/\/my-rounds$/, (route) => route.fulfill({ json: next }));
  await page.locator('#asg-pill').click();
  const btn = page.locator('#asg-card [data-asg-open="panel-0001"]');
  await btn.waitFor();
  await page.waitForFunction(() => !asgClient.busy()); // CHANGED: Open waits while the newer list loads
  assert.equal(await btn.isDisabled(), false, 'Open, not "Open now"');
  // Old: await Promise.all([page.waitForEvent('load'), btn.click()]);
  // CHANGED: with the same teams the open round takes the new version from the list; Open only shows the ballot again.
  await btn.click();
  await page.waitForFunction(() => R.assigned.panelVersion === 2);
  assert.deepEqual(await page.evaluate(() => [R.assigned.panelVersion, R.ballot.rfd, Boolean(R.assigned.changed), JSON.parse(localStorage.getItem(STORE)).assigned.panelVersion]), [2, 'Kept words.', false, 2]);
  assert.deepEqual(errors, []);
});

// Why: reopening a round whose neg team changed must clear the winner, points and that side's comments, keep the RFD, show the check line until the next submit, and send the new codes.
test('a changed team: winner and points clear, the RFD stays, the check line shows until the submit', async (t) => {
  const { page, calls, errors } = await open(t);
  await openAndFill(page, 'Kept words.');
  await page.evaluate(() => { R.ballot = { ...R.ballot, affFb: 'For aff.', negFb: 'For the old neg.' }; save(); });
  // The team codes are the organiser's: read-only, and no Paste or Swap.
  assert.deepEqual(await page.evaluate(() => [document.querySelector('[data-bind="neg.team"]').readOnly, getComputedStyle(document.getElementById('paste-round')).display]), [true, 'none']);
  const next = { ...ROUNDS, rounds: ROUNDS.rounds.map((r) => (r.panel_id === 'panel-0001' ? { ...r, panel_version: 2, sides: { aff: { code: 'AB12' }, neg: { code: 'XY99' } } } : r)) };
  await page.route(/\/my-rounds$/, (route) => route.fulfill({ json: next }));
  await page.locator('#asg-pill').click();
  const btn = page.locator('#asg-card [data-asg-open="panel-0001"]');
  await btn.waitFor();
  await Promise.all([page.waitForEvent('load'), btn.click()]);
  await page.waitForFunction(() => typeof R !== 'undefined' && R.assigned && document.getElementById('asg-line'));
  assert.deepEqual(await page.evaluate(() => [R.neg.team, R.ballot.winner, R.ballot.pts, R.ballot.rfd]), ['XY99', '', {}, 'Kept words.']);
  assert.deepEqual(await page.evaluate(() => [R.ballot.affFb, R.ballot.negFb]), ['For aff.', ''], 'the changed side loses its comments');
  assert.equal(await page.locator('#asg-line').textContent(), 'The organizer changed this round. Check it before you send.');
  await page.evaluate(() => { R.ballot = { ...R.ballot, winner: 'neg', pts: { Aff: 27, Neg: 28 } }; save(); showTab('ballot'); });
  await page.locator('#asg-submit').click();
  await page.locator('#asg-line', { hasText: RECEIVED }).waitFor();
  const sent = calls.filter((c) => c.path.endsWith('/ballots'));
  assert.deepEqual([sent.at(-1).body.panel_version, sent.at(-1).body.payload.aff_code, sent.at(-1).body.payload.neg_code], [2, 'AB12', 'XY99']);
  assert.equal(await page.evaluate(() => R.assigned.changed), false);
  assert.deepEqual(errors, []);
});

// Why: after 409 panel_changed at the same version the judge must be able to open the round again (Open is on) and send it as the next rev; Swap does nothing on an assigned round.
test('panel_changed at the same version: Open again is on, and the next submit goes as the next rev', async (t) => {
  let n = 0;
  const { page, calls, errors } = await open(t, { ballot: () => (++n === 1 ? { status: 409, body: { error: 'panel_changed' } } : { status: 200, body: { state: 'submitted', ballot_id: 'b-1' } }) });
  await openAndFill(page, 'Kept words.');
  await page.evaluate(() => document.getElementById('paste-round-swap').click());
  assert.deepEqual(await page.evaluate(() => [R.aff.team, R.neg.team]), ['AB12', 'CD34'], 'Swap does nothing here');
  await page.locator('#asg-submit').click();
  await page.locator('#asg-line', { hasText: 'The organizer changed this round. Open it again from My rounds.' }).waitFor();
  await page.locator('#asg-pill').click();
  const btn = page.locator('#asg-card [data-asg-open="panel-0001"]');
  await btn.waitFor();
  // CHANGED: Open waits while the newer list loads, so the test waits for that load. It used to look at one moment.
  await page.waitForFunction(() => !asgClient.busy());
  assert.equal(await btn.isDisabled(), false, 'Open, not "Open now"');
  await Promise.all([page.waitForEvent('load'), btn.click()]);
  await page.waitForFunction(() => typeof R !== 'undefined' && R.assigned && document.getElementById('asg-submit'));
  await page.evaluate(() => { R.ballot = { ...R.ballot, winner: 'aff', pts: { Aff: 28.5, Neg: 28 } }; save(); showTab('ballot'); });
  await page.locator('#asg-submit').click();
  await page.locator('#asg-line', { hasText: RECEIVED }).waitFor();
  const sent = calls.filter((c) => c.path.endsWith('/ballots'));
  assert.deepEqual([sent.length, sent.at(-1).body.rev, sent.at(-1).body.panel_version], [2, 2, 1]);
  assert.deepEqual(errors, []);
});

// Why: a kept round from a newer list (another page) must not be rewritten from an older list on this page, or the judge's work on it is lost.
test('a kept round from a newer list is not rewritten by an open from an older list', async (t) => {
  const { page, errors } = await open(t);
  await openAndFill(page, 'Kept words.');
  await page.evaluate(() => { R.assigned = { ...R.assigned, listSeq: 1000 }; save(); }); // another page took it from a newer list
  const next = { ...ROUNDS, rounds: ROUNDS.rounds.map((r) => (r.panel_id === 'panel-0001' ? { ...r, panel_version: 2, sides: { aff: { code: 'AB12' }, neg: { code: 'XY99' } } } : r)) };
  await page.route(/\/my-rounds$/, (route) => route.fulfill({ json: next }));
  await page.locator('#asg-pill').click();
  const btn = page.locator('#asg-card [data-asg-open="panel-0001"]:not([disabled])');
  await btn.waitFor();
  await Promise.all([page.waitForEvent('load'), btn.click()]);
  await page.waitForFunction(() => typeof R !== 'undefined' && R.assigned && document.getElementById('asg-submit'));
  assert.deepEqual(await page.evaluate(() => [R.assigned.panelVersion, R.neg.team, R.ballot.winner, R.assigned.listSeq]), [1, 'CD34', 'aff', 1000]);
  assert.deepEqual(errors, []);
});

// Why: when the open assigned round cannot be kept (storage full), opening another round or starting a new one must change nothing, so its unsent ballot is never lost.
test('storage full: Open another round and New round leave the open assigned round as it is', async (t) => {
  const { page, errors } = await open(t);
  await openAndFill(page, 'Unsent words.');
  await page.evaluate(() => { // the kept-rounds write fails, as with storage full
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) { if (k === 'tabula.assignedDrafts.v1') throw new DOMException('full', 'QuotaExceededError'); return set.call(this, k, v); };
  });
  await page.locator('#asg-pill').click();
  const other = page.locator('#asg-card [data-asg-open="panel-0002"]:not([disabled])');
  await other.waitFor();
  await other.click();
  // await page.getByText('The assigned round could not be kept, so nothing was changed.').first().waitFor(); // CHANGED: the line says the clock is paused
  await page.getByText('The assigned round could not be kept, so nothing else was changed. Its clock is paused.').first().waitFor();
  assert.deepEqual(await page.evaluate(() => [R.assigned.panelId, R.ballot.rfd]), ['panel-0001', 'Unsent words.']);
  await page.evaluate(() => startNewRound());
  assert.deepEqual(await page.evaluate(() => [R.assigned && R.assigned.panelId, R.ballot.rfd]), ['panel-0001', 'Unsent words.']);
  assert.deepEqual(errors, []);
});

// Why: a lost round's note must stay while its docs could not be deleted (so they stay out of backups), and must go once a later sweep deletes them, also after its meet record is gone; a note of a meet still running stays.
test('lost-round note: a failed delete keeps it, the next sweep deletes the docs and the note', async (t) => {
  const { page, errors } = await open(t);
  await page.goto(server.url + '?flags=assignedRounds:on');
  await page.waitForFunction(() => typeof R !== 'undefined' && typeof asgSweep === 'function' && typeof docStore !== 'undefined');
  const out = await page.evaluate(async () => {
    // Each sweep's deletes are awaited (then the note write, which follows in the same task).
    const clear = docStore.clearRound, pending = [];
    docStore.clearRound = function (id) { const p = clear.call(this, id); pending.push(p); return p; };
    const sweep = async () => { pending.length = 0; asgSweep(); await Promise.all(pending); await new Promise((r) => setTimeout(r, 0)); };
    asgOutbox.setMeetEnd('meet-0001', Date.now() + 86400000); // a meet still running here
    await docStore.put({ id: 'doc-lost-1', roundId: 'round-lost-1', name: 'a.txt' });
    const live = { id: 'round-live-1', meetId: 'meet-0001' }, lost = { id: 'round-lost-1', meetId: 'meet-0099' }; // meet-0099 has no record here
    store.set('tabula.assignedLost.v1', [live, lost]);
    const del = docStore.del;
    docStore.del = () => Promise.reject(new Error('storage failed'));
    await sweep();
    const kept = store.get('tabula.assignedLost.v1', null);
    docStore.del = del;
    await sweep();
    return { kept, after: store.get('tabula.assignedLost.v1', null), docs: (await docStore.list('round-lost-1')).length };
  });
  assert.deepEqual(out.kept, [{ id: 'round-live-1', meetId: 'meet-0001' }, { id: 'round-lost-1', meetId: 'meet-0099' }]);
  assert.deepEqual(out.after, [{ id: 'round-live-1', meetId: 'meet-0001' }], 'only the note of the meet still running stays');
  assert.equal(out.docs, 0);
  assert.deepEqual(errors, []);
});

// Why: a round's docs must be noted as lost before their delete and stay noted until it worked, so a failed or cut-short delete never lets them into a backup.
test('a failed docs delete notes the round as lost', async (t) => {
  const { page, errors } = await open(t);
  await page.goto(server.url + '?flags=assignedRounds:on');
  await page.waitForFunction(() => typeof R !== 'undefined' && typeof asgClearDocs === 'function' && typeof docStore !== 'undefined');
  const out = await page.evaluate(async () => {
    store.set('tabula.assignedLost.v1', []);
    const del = docStore.del;
    await docStore.put({ id: 'doc-x-1', roundId: 'round-x-1', name: 'a.txt' });
    docStore.del = () => Promise.reject(new Error('storage failed'));
    await asgClearDocs('round-x-1', 'meet-0001');
    await asgClearDocs('round-x-1', 'meet-0001'); // noted once
    const failed = store.get('tabula.assignedLost.v1', null);
    await docStore.put({ id: 'doc-y-1', roundId: 'round-y-1', name: 'b.txt' });
    docStore.del = function (id) { return id === 'doc-y-1' ? new Promise(() => {}) : del.call(this, id); }; // this delete stays out (a reload would cut it short)
    asgClearDocs('round-y-1', 'meet-0001');
    const during = store.get('tabula.assignedLost.v1', null);
    await asgClearDocs('round-x-1', 'meet-0001'); // it works now: the note goes
    return { failed, during, after: store.get('tabula.assignedLost.v1', null) };
  });
  assert.deepEqual(out.failed, [{ id: 'round-x-1', meetId: 'meet-0001' }]);
  assert.deepEqual(out.during, [{ id: 'round-x-1', meetId: 'meet-0001' }, { id: 'round-y-1', meetId: 'meet-0001' }], 'noted before the delete ends');
  assert.deepEqual(out.after, [{ id: 'round-y-1', meetId: 'meet-0001' }]);
  assert.deepEqual(errors, []);
});

// Why: a round taken off the judge's list told them to open it again from a list that does not hold it. The line must be
// true, give no reason, and nothing the judge wrote may be lost when the round comes back.
for (const [how, others] of [['the list still has another round', true], ['the list is empty', false]]) {
  test('a refused round that left the list and came back, ' + how + ': the line is true, and the ballot is there', async (t) => {
    let left = false;
    const { page, errors } = await open(t, { ballot: () => ({ status: 409, body: { error: 'panel_changed' } }) });
    await openAndFill(page, 'Kept words.');
    await page.route(/\/my-rounds$/, (route) => route.fulfill({ json: { ...ROUNDS, rounds: ROUNDS.rounds.filter((r) => !left || (others && r.panel_id !== 'panel-0001')) } }));
    await page.locator('#asg-submit').click();
    await page.locator('#asg-line', { hasText: 'Open it again from My rounds.' }).waitFor();
    left = true;
    const put = others ? null : page.waitForEvent('load'); // an empty list puts the round away, as before
    await page.locator('#asg-pill').click();
    if (others) {
      await page.locator('#asg-line', { hasText: /^This round is not on your list now\. Ask the organizer\.$/ }).waitFor();
      assert.equal(await page.locator('#asg-card [data-asg-open="panel-0001"]').count(), 0);
      assert.equal(await page.evaluate(() => R.ballot.rfd), 'Kept words.');
      left = false;
      await page.locator('#asg-card [data-asg="reload"]').click();
    } else {
      await put;
      await page.waitForFunction(() => typeof R !== 'undefined' && !R.assigned && asgReady);
      left = false;
      await page.locator('#asg-pill').click();
    }
    const btn = page.locator('#asg-card [data-asg-open="panel-0001"]:not([disabled])');
    await btn.waitFor();
    await Promise.all([page.waitForEvent('load'), btn.click()]);
    await page.waitForFunction(() => typeof R !== 'undefined' && R.assigned);
    assert.deepEqual(await page.evaluate(() => [R.assigned.panelId, R.ballot.winner, String(R.ballot.pts.Aff), String(R.ballot.pts.Neg), R.ballot.rfd]), ['panel-0001', 'aff', '28.5', '28', 'Kept words.']);
    assert.deepEqual(errors, []);
  });
}

// Why: the same in this app: a ballot that a 401 stopped said "You are not signed in" to a judge who was, and nothing sent it.
test('a ballot stopped by a 401 says that it is not sent yet, and the next press sends it', async (t) => {
  let n = 0;
  const { page, calls, errors } = await open(t, { ballot: () => (++n === 1 ? { status: 401, body: { error: 'unauthorized' } } : { status: 200, body: { state: 'submitted', ballot_id: 'b-1' } }) });
  await openAndFill(page, 'Kept words.');
  await page.locator('#asg-submit').click();
  await page.locator('#asg-line', { hasText: /^Not sent yet\. It is saved on this device\. Press the button again\./ }).waitFor();
  await page.locator('#asg-submit').click();
  await page.locator('#asg-line', { hasText: RECEIVED }).waitFor();
  assert.equal(calls.filter((c) => c.path.endsWith('/ballots')).length, 2);
  assert.deepEqual(errors.filter((e) => !/401/.test(e)), []);
});

// Why: a judge reads "free to go" and the standby times on a phone, often with large text, and some with a screen reader.
// The lines are above the list, fit the screen in both themes, are text only, and are read when they change, not at each
// redraw.
for (const colorScheme of ['light', 'dark']) test('free to go and standby: above the list, 200% text on a phone, read once (' + colorScheme + ')', async (t) => {
  const at = (Math.floor(Date.now() / 86400000) + 3) * 86400000 + 19 * 3600000; // 19:00 UTC in 3 days: 4:00 on the day after in Tokyo
  let more = { free_to_go: true, standby: [{ name: 'Round 5 <b>x</b>', starts_at: at, time_zone: 'Asia/Tokyo', note: 'Wait in the judges\' room. ' + 'w'.repeat(90) }, { name: 'Round 6', starts_at: null, time_zone: null, note: 'Stay near.' }] };
  let taken = false, statement = STATEMENT;
  const { page, calls, errors } = await open(t, { viewport: { width: 390, height: 844 }, over: { accept: () => { taken = true; return { status: 200, body: {} }; },
    myrounds: () => (taken ? { status: 200, body: { ...ROUNDS, statement, ...more } } : { status: 403, body: { error: 'statement_required', statement } }) } });
  await page.emulateMedia({ colorScheme });
  await page.goto(server.url + '?flags=assignedRounds:on' + LINK);
  await accept(page);
  await page.locator('[data-asg-free]', { hasText: 'You are free to go. Thank you for judging.' }).waitFor();
  // CHANGED: a row with no set start shows its name and note (was: left out), and a time on another day has its weekday.
  const rows = await page.locator('[data-asg-standby]').allInnerTexts();
  const weekday = new Date(at).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'Asia/Tokyo' });
  assert.match(rows[0], new RegExp('Round 5 <b>x</b>\\s+' + weekday + ',? 4:00\\sAM'));
  assert.match(rows[1], /^Round 6\s+Stay near\.$/);
  assert.equal(await page.locator('#asg-day').getAttribute('role'), 'status');
  assert.ok(await page.evaluate(() => document.getElementById('asg-day').getBoundingClientRect().bottom <= document.querySelector('[data-asg-row]').getBoundingClientRect().top + 1), 'above the list');
  // Text twice as large, as a phone's text size setting makes it (the sizes are in px, so the root size changes nothing).
  const grow = (by) => page.evaluate((k) => { const els = [...document.querySelectorAll('#asg-card, #asg-card *')], px = els.map((e) => parseFloat(getComputedStyle(e).fontSize)); els.forEach((e, i) => { e.style.fontSize = k ? px[i] * k + 'px' : ''; }); return parseFloat(getComputedStyle(document.querySelector('[data-asg-free]')).fontSize); }, by);
  assert.ok(await grow(2) >= 28);
  const over = await page.evaluate(() => { const edge = document.getElementById('asg-day').getBoundingClientRect().right; return [...[...document.querySelectorAll('#asg-day, #asg-day *')].flatMap((e) => [Math.ceil(e.getBoundingClientRect().right - edge), getComputedStyle(e).display === 'inline' ? 0 : e.scrollWidth - e.clientWidth]), edge - 390]; });
  assert.ok(Math.max(...over) <= 1, 'no text leaves the screen: ' + over);
  await grow(0);
  await page.evaluate(() => { window.__said = 0; window.__day = document.getElementById('asg-day'); new MutationObserver((l) => { window.__said += l.length; }).observe(document.getElementById('asg-day'), { childList: true, subtree: true, characterData: true }); });
  const lists = () => calls.filter((c) => c.path.endsWith('/my-rounds')).length;
  const again = async () => { const n = lists(); await page.locator('#asg-card [data-asg="reload"]').click(); while (lists() === n) await page.waitForTimeout(30); await page.locator('#asg-card [data-asg="reload"]:not([disabled])').waitFor(); };
  await again();
  assert.deepEqual(await page.evaluate(() => [window.__said, window.__day === document.getElementById('asg-day')]), [0, true], 'the same lines in the same element: nothing is read again');
  taken = false; statement = { version: 'test-2', text: 'New statement.' }; await page.locator('#asg-card [data-asg="reload"]').click();
  await page.locator('[data-asg-statement]', { hasText: 'New statement.' }).waitFor();
  assert.equal(await page.locator('#asg-day').textContent(), '', 'nothing beside a statement');
  await page.locator('#asg-card [data-asg="accept"]').click(); await page.locator('[data-asg-free]').waitFor();
  more = {}; await again();
  await page.waitForFunction(() => document.getElementById('asg-day').textContent === '');
  assert.equal(await page.evaluate(() => { const x = document.querySelector('#asg-card .ask-x'); x.focus(); window.__x = x; return document.activeElement === x; }), true);
  more = { free_to_go: true }; await page.evaluate(() => { location.hash = '#/meet/meet-0001'; });
  await page.locator('[data-asg-free]').waitFor();
  assert.equal(await page.evaluate(() => document.activeElement === window.__x), true, 'a redraw leaves the focus on Close');
  await page.locator('#asg-card .ask-x').click();
  await page.waitForFunction(() => document.getElementById('asg-day').textContent === ''); // closed: nothing left to read
  assert.deepEqual(errors, []);
});

// Why: judges set large text on small phones. The paste-link field was wider than the screen, so the whole page moved
// sideways.
for (const width of [360, 320]) test('My rounds at 200% text on a ' + width + ' px phone: no sideways scroll', async (t) => {
  const { page, errors } = await open(t, { viewport: { width, height: 740 } });
  await page.goto(server.url + '?flags=assignedRounds:on' + LINK);
  await accept(page);
  await page.locator('[data-asg-row]').first().waitFor();
  await page.evaluate((root) => { const els = [...document.querySelectorAll(root + ', ' + root + ' *')], px = els.map((e) => parseFloat(getComputedStyle(e).fontSize)); els.forEach((e, i) => { e.style.fontSize = px[i] * 2 + 'px'; }); }, '#asg-card');
  const out = await page.evaluate((root) => { const box = document.querySelector(root); return { page: document.documentElement.scrollWidth, box: box.scrollWidth - box.clientWidth, right: Math.max(...[...document.querySelectorAll('#asg-body input, #asg-body button')].map((e) => Math.ceil(e.getBoundingClientRect().right))) }; }, '#asg-card');
  assert.ok(out.page <= width && out.box <= 0 && out.right <= width, JSON.stringify(out));
  assert.deepEqual(errors, []);
});

// Why: a judge in the middle of a ballot taps a notice. The ballot must stay on screen, and the news must not be lost; once
// the ballot is on its way, the notice opens the list at once.
test('a tapped notice does not cover an unsent ballot: a line with a button opens My rounds', async (t) => {
  const { page, calls, errors } = await open(t, { viewport: { width: 390, height: 844 } });
  await page.goto(server.url + '?flags=assignedRounds:on' + LINK);
  await accept(page);
  await Promise.all([page.waitForEvent('load'), page.locator('#asg-card [data-asg-open="panel-0001"]').click()]);
  await page.waitForFunction(() => typeof R !== 'undefined' && R.assigned && document.getElementById('asg-submit'));
  const tap = () => page.evaluate(() => { location.hash = '#/meet/meet-0001'; });
  const sheet = () => page.evaluate(() => { const s = document.getElementById('asg-sheet'); return Boolean(s && !s.hidden); });
  await tap();
  const line = page.locator('.toast', { hasText: 'There is news about your rounds.' });
  await line.waitFor();
  assert.deepEqual([await sheet(), await page.evaluate(() => location.hash)], [false, '']);
  await page.evaluate(() => { toast('Cleared.', { key: 'other', action: { label: 'Undo', name: 'Undo: clear', run: () => {} } }); });
  assert.equal(await line.count(), 1, 'another message does not take it away');
  // Text twice as large on a small phone: the words and the button do not run into each other.
  await page.setViewportSize({ width: 320, height: 740 });
  const apart = await line.evaluate((el) => { for (const e of [el, ...el.querySelectorAll('*')]) e.style.fontSize = '28px'; const m = el.querySelector('.toast-msg'), a = el.querySelector('.toast-act').getBoundingClientRect(), r = m.getBoundingClientRect(); return { words: m.scrollWidth <= m.clientWidth && r.width >= 200, right: a.right <= 320, over: Math.min(r.right, a.right) - Math.max(r.left, a.left) > 0 && Math.min(r.bottom, a.bottom) - Math.max(r.top, a.top) > 0 }; });
  assert.deepEqual(apart, { words: true, right: true, over: false });
  await page.setViewportSize({ width: 390, height: 844 });
  // A second notice, for another meet the device holds: the button opens that one.
  await page.evaluate((d) => { const k = 'tabula.assignedDevice.v1'; localStorage.setItem(k, JSON.stringify({ ...JSON.parse(localStorage.getItem(k)), 'meet-0002': d })); location.hash = '#/meet/meet-0002'; }, 'E'.repeat(40));
  await page.waitForTimeout(150);
  await line.getByRole('button', { name: 'My rounds' }).click();
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('tabula.assignedMeet.v1')).meetId === 'meet-0002');
  await page.locator('#asg-card .ask-x').click();
  await tap(); await line.waitFor();
  await line.getByRole('button', { name: 'My rounds' }).click();
  await page.locator('#asg-card .asg-row').first().waitFor();
  assert.equal(await line.count(), 0);
  // The list loads again by itself when the page shows again: the focus stays where it was.
  const calls0 = calls.filter((c) => c.path.endsWith('/my-rounds')).length;
  await page.evaluate((sel) => { document.querySelector(sel).focus(); const now = Date.now; Date.now = () => now() + 120000; document.dispatchEvent(new Event('visibilitychange')); }, '#asg-card [data-asg="checkin"]');
  for (let i = 0; i < 100 && calls.filter((c) => c.path.endsWith('/my-rounds')).length === calls0; i++) await page.waitForTimeout(30);
  assert.ok(calls.filter((c) => c.path.endsWith('/my-rounds')).length > calls0);
  await page.waitForFunction((sel) => document.activeElement === document.querySelector(sel), '#asg-card [data-asg="checkin"]');
  await page.locator('#asg-card .ask-x').click();
  await page.evaluate(() => { R.ballot = { ...R.ballot, winner: 'aff', pts: { Aff: 28.5, Neg: 28 }, rfd: 'Aff won.' }; save(); showTab('ballot'); });
  await page.locator('#asg-submit').click();
  await page.locator('#asg-line', { hasText: RECEIVED }).waitFor();
  await tap();
  await page.locator('#asg-card .asg-row').first().waitFor();
  assert.deepEqual([await sheet(), await line.count()], [true, 0], 'a sent ballot: the list opens');
  await page.locator('#asg-card .ask-x').click();
  await page.evaluate(() => { R.ballot = { ...R.ballot, rfd: 'Aff won. More.' }; save(); });
  await tap(); await line.waitFor();
  assert.equal(await sheet(), false, 'changed since');
  assert.deepEqual(errors, []);
});

// Why: another judge's ballot waits on this device. Nobody may think that it went, and nothing may say whose it is.
test('a ballot of another judge that waits here: My rounds says so, in plain words, and names nothing', async (t) => {
  const { page, calls, errors } = await open(t, { viewport: { width: 390, height: 844 } });
  await page.goto(server.url + '?flags=assignedRounds:on' + LINK);
  await accept(page);
  assert.equal(await page.locator('[data-asg-stray]').count(), 0);
  await page.evaluate(([k, d]) => { localStorage.setItem(k, JSON.stringify({ ...JSON.parse(localStorage.getItem(k) || '{}'), 'other-1': { id: 'other-1', meetId: 'meet-0001', panelId: 'panel-0009', panelVersion: 1, schemaVersion: 2, rev: 1, payload: {}, status: 'waiting', tries: 0, nextAt: 0, receipt: null, error: '', owner: 'device:meet-0001:rrow-z', kind: d, codes: ['Z99'] } })); }, ['tabula.assignedOutbox.v1', 'debate']);
  await page.evaluate(() => { const now = Date.now; Date.now = () => now() + 120000; document.dispatchEvent(new Event('visibilitychange')); });
  const line = page.locator('[data-asg-stray]');
  await line.waitFor();
  assert.equal(await line.innerText(), 'A ballot from another judge or link still waits on this device. It is not sent. Its judge can sign in or open a new link here, or tell the organizer.');
  assert.ok(!(await page.locator('#asg-card').innerText()).includes('Z99'));
  assert.equal(calls.filter((c) => c.path.endsWith('/ballots')).length, 0);
  assert.deepEqual(errors, []);
});

// The organiser made a new link for the same judge: the old device token is dead, and GET /meets leaves its meet out.
// The /device call gives a new token. hold: answers wait until release() (so a tap comes before them).
const NEW_DEVICE = 'N'.repeat(40);
function newLinkServer() {
  const s = { dead: false, calls: null, gate: null };
  const old = () => s.dead && !String(s.calls.at(-1).headers['x-tabula-device'] || '').includes(NEW_DEVICE);
  const gone = { status: 401, body: { error: 'device_invalid' } };
  s.over = {
    device: () => ({ status: 200, body: { device_token: s.dead ? NEW_DEVICE : DEVICE, row_mark: 'row-mark-0001' } }),
    meets: () => ({ status: 200, body: { meets: old() ? [] : [{ id: 'meet-0001' }], signed_in: false } }),
    push: () => (old() ? gone : { status: 204, body: undefined }),
  };
  s.rounds = () => (old() ? gone : { status: 200, body: ROUNDS });
  return s;
}

// Why: a judge got a new link while a round of the ended link was still open on the phone. The server left the meet out,
// the page put the round away and loaded itself again, and the new link was gone: "Your link for this meet has ended".
// Continue, pressed in that moment, made no call. Also when the old token was dropped before the new link was opened.
test('a new link after the old one ended: its screen stays, and Continue always makes its call', async (t) => {
  for (const how of ['wait', 'at once', 'dropped before']) {
    const s = newLinkServer(), { page: first, calls, errors } = await open(t, { viewport: { width: 390, height: 844 }, over: s.over });
    s.calls = calls;
    await first.goto(server.url + '?flags=assignedRounds:on' + LINK);
    await accept(first);
    await Promise.all([first.waitForEvent('load'), first.locator('#asg-card [data-asg-open="panel-0001"]').click()]);
    await first.waitForFunction(() => typeof R !== 'undefined' && R.assigned && document.getElementById('asg-submit'));
    await first.locator('#b-rfd').evaluate((el) => { el.value = 'Kept words.'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    if (how === 'dropped before') await first.evaluate(() => localStorage.setItem('tabula.assignedDevice.v1', '{}'));
    const context = first.context(); await first.close();
    s.dead = true; s.over.myrounds = s.rounds;
    const page = await context.newPage(); page.setDefaultTimeout(10000); page.on('pageerror', (e) => errors.push(e.message));
    let loads = 0; page.on('load', () => { loads++; });
    const n = calls.length, made = (end) => calls.slice(n).filter((c) => c.path.endsWith(end)).length;
    await page.goto(server.url + '?flags=assignedRounds:on#/meet/meet-0001/link/' + 'M'.repeat(40));
    const go = page.locator('#asg-card [data-asg="continue"]');
    if (how !== 'at once') { // the start calls all came back
      for (let i = 0; i < 100 && !made('/meets') && how === 'wait'; i++) await page.waitForTimeout(30);
      await page.waitForTimeout(600);
      if (how === 'wait') assert.equal(await page.evaluate(() => document.querySelector('header').checkVisibility({ visibilityProperty: true })), false, 'the hidden round does not show behind the link page');
    }
    assert.equal(await page.getByText('Your link for this meet has ended').count(), 0, how);
    await go.click();
    await page.locator('#asg-card [data-asg-open="panel-0001"]').waitFor();
    assert.deepEqual([made('/device'), loads], [1, 1], how + ': one exchange, and the page did not load again');
    // The same judge: the round is still open, with the words.
    await page.locator('#asg-card .ask-x').click();
    await page.waitForTimeout(200);
    assert.deepEqual([await page.evaluate(() => R.assigned && R.assigned.panelId), await page.locator('#b-rfd').inputValue(), await page.locator('header').first().isVisible()], ['panel-0001', 'Kept words.', true], how);
    assert.deepEqual(errors, []);
  }
});

// Why: the round that waits to be put away must still go when the judge leaves the link page without Continue.
test('a new link that is not used: closing its page puts the hidden round away', async (t) => {
  const s = newLinkServer(), { page, calls } = await open(t, { over: s.over });
  s.calls = calls;
  await page.goto(server.url + '?flags=assignedRounds:on' + LINK);
  await accept(page);
  await Promise.all([page.waitForEvent('load'), page.locator('#asg-card [data-asg-open="panel-0001"]').click()]);
  await page.waitForFunction(() => typeof R !== 'undefined' && R.assigned);
  s.dead = true; s.over.myrounds = s.rounds;
  await page.goto('about:blank');
  await page.goto(server.url + '?flags=assignedRounds:on#/meet/meet-0001/link/' + 'M'.repeat(40));
  await page.waitForFunction(() => asgHide.isHidden('meet-0001', 'panel-0001'));
  await Promise.all([page.waitForEvent('load'), page.locator('#asg-card .ask-x').click()]);
  await page.waitForFunction(() => typeof R !== 'undefined' && !R.assigned);
  assert.equal(await page.locator('header').first().isVisible(), true);
});

// A phone with an open round of an ended link, and the page of the new link on screen. hold(end): the next call to that
// path (or the profile) waits for the function it returns.
async function newLinkOver(t) {
  const s = newLinkServer(), { page, calls, errors } = await open(t, { viewport: { width: 390, height: 844 }, over: s.over });
  s.calls = calls;
  await page.goto(server.url + '?flags=assignedRounds:on' + LINK);
  await accept(page);
  await Promise.all([page.waitForEvent('load'), page.locator('#asg-card [data-asg-open="panel-0001"]').click()]);
  await page.waitForFunction(() => typeof R !== 'undefined' && R.assigned);
  await page.locator('#b-rfd').evaluate((el) => { el.value = 'Kept words.'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  s.dead = true; s.over.myrounds = s.rounds;
  await page.goto('about:blank');
  errors.length = 0; // the empty page has no storage: the test's own start script says so
  await page.goto(server.url + '?flags=assignedRounds:on#/meet/meet-0001/link/' + 'M'.repeat(40));
  const away = () => page.evaluate(() => document.body.classList.contains('asg-away'));
  await page.waitForFunction(() => document.body.classList.contains('asg-away'));
  await page.waitForTimeout(150);
  const hold = async (end) => {
    await page.evaluate((end) => {
    const real = window.fetch; let held = false;
    window.__came = new Promise((came) => { const gate = new Promise((r) => { window.__free = r; });
      window.fetch = async (u, o) => { if (!held && String(u).split('?')[0].endsWith(end)) { held = true; came(); await gate; } return real(u, o); }; });
  }, end);
    return { here: () => page.evaluate(() => window.__came), free: () => page.evaluate(() => window.__free()) };
  };
  const go = () => page.locator('#asg-card [data-asg="continue"]').click();
  return { page, calls, errors, s, away, hold, go };
}

// Why: the judge pressed Continue and closed the sheet while the call was out. The page behind stayed blank, with no button.
test('a new link: the page comes back when the sheet is closed during any call', async (t) => {
  for (const [path, answer] of [['/profile', null], ['/device', null], ['/my-rounds', null], ['/my-rounds', { status: 500, body: {} }], ['/my-rounds', { status: 403, body: { error: 'statement_required', statement: { version: 'test-2', text: 'New.' } } }]]) {
    const x = await newLinkOver(t), name = path + ' ' + (answer ? answer.status : 'as usual');
    if (answer) x.s.over.myrounds = () => answer;
    const h = await x.hold(path);
    await x.go(); await h.here();
    await x.page.locator('#asg-card .ask-x').click();
    await h.free();
    // CHANGED: because the page loads again here, and a look before it had a body threw an error instead of waiting on. Old line:
    // await x.page.waitForFunction(() => !document.body.classList.contains('asg-away') && document.querySelector('header').checkVisibility({ visibilityProperty: true }), null, { timeout: 8000 }).catch(() => assert.fail(name + ': the page stayed blank'));
    await x.page.waitForFunction(() => document.body && document.querySelector('header') && !document.body.classList.contains('asg-away') && document.querySelector('header').checkVisibility({ visibilityProperty: true }), null, { timeout: 8000 }).catch(() => assert.fail(name + ': the page stayed blank'));
    assert.deepEqual(x.errors, [], name);
    await x.page.context().close();
  }
});

// Why: a notice for another meet, tapped just after Continue, dropped the link: no call, and an empty sheet.
test('a new link: a notice for another meet waits for the pressed Continue, then opens', async (t) => {
  const x = await newLinkOver(t);
  await x.page.evaluate((d) => { const k = 'tabula.assignedDevice.v1'; localStorage.setItem(k, JSON.stringify({ ...JSON.parse(localStorage.getItem(k)), 'meet-0002': { token: d, row: null } })); }, 'E'.repeat(40));
  const h = await x.hold('/profile');
  await x.go(); await h.here();
  await x.page.evaluate(() => { location.hash = '#/meet/meet-0002'; });
  await x.page.waitForTimeout(100); await h.free();
  await x.page.waitForFunction(() => JSON.parse(localStorage.getItem('tabula.assignedMeet.v1')).meetId === 'meet-0002');
  assert.equal(await x.page.evaluate(() => JSON.parse(localStorage.getItem('tabula.assignedDevice.v1'))['meet-0001'].token), NEW_DEVICE);
  assert.equal(x.calls.filter((c) => c.path === '/api/v1/meets/meet-0001/device').length, 2, 'both links were exchanged');
  assert.deepEqual(x.errors, []);
});

// Why: a round that must leave the device (its meet ended long ago) was open when a new link came. A reload in that moment,
// or Continue for the same meet, lost what says so, and the round was kept for good.
test('a new link over a round that is gone for good: the round is deleted, also after a reload or Continue', async (t) => {
  for (const [meet, how] of [['meet-0002', 'reload'], ['meet-0001', 'continue'], ['meet-0001', 'close']]) {
    const { page, errors } = await open(t);
    await page.goto(server.url + '?flags=assignedRounds:on' + LINK);
    await accept(page);
    await Promise.all([page.waitForEvent('load'), page.locator('#asg-card [data-asg-open="panel-0001"]').click()]);
    await page.waitForFunction(() => typeof R !== 'undefined' && R.assigned);
    await page.locator('#b-rfd').evaluate((el) => { el.value = 'Old words.'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.waitForFunction(() => JSON.stringify({ ...localStorage }).includes('Old words.'));
    await page.context().addInitScript(() => { const now = Date.now; Date.now = () => now() + 40 * 86400000; });
    await page.goto('about:blank');
    errors.length = 0; // the empty page has no storage: the test's own start script says so
    let loads = 0; page.on('load', () => { loads++; });
    await page.goto(server.url + '?flags=assignedRounds:on#/meet/' + meet + '/link/' + 'M'.repeat(40));
    await page.locator('#asg-card [data-asg="continue"]').waitFor();
    await page.waitForTimeout(300);
    assert.deepEqual([await page.evaluate(() => document.body.classList.contains('asg-away')), loads], [true, 1], how);
    if (how === 'continue') { await accept(page); await page.locator('#asg-card [data-asg-open="panel-0001"]').waitFor(); assert.equal(loads, 1, 'the list stays'); }
    if (how === 'reload') await page.goto(server.url + '?flags=assignedRounds:on&again');
    else await Promise.all([page.waitForEvent('load'), page.locator('#asg-card .ask-x').click()]);
    await page.waitForFunction(() => typeof R !== 'undefined' && !R.assigned && document.readyState === 'complete');
    await page.waitForTimeout(300);
    assert.deepEqual([await page.evaluate(() => JSON.stringify({ ...localStorage }).includes('Old words.')), await page.locator('header').first().isVisible(), loads, errors], [false, true, 2, []], how);
    await page.context().close();
  }
});

// Why: a dialog of the hidden round was still open when the new link came. It held the page, so Continue could not be tapped.
test('a new link: an open dialog of the round closes, and Continue can be tapped', async (t) => {
  const { page, calls, errors } = await open(t);
  await page.goto(server.url + '?flags=assignedRounds:on' + LINK);
  await accept(page);
  await Promise.all([page.waitForEvent('load'), page.locator('#asg-card [data-asg-open="panel-0001"]').click()]);
  await page.waitForFunction(() => typeof R !== 'undefined' && R.assigned);
  await page.evaluate(() => { const d = document.createElement('dialog'); d.textContent = 'Old words.'; document.body.append(d); d.showModal(); asgHide.hideMeets(['meet-0001']); location.hash = '#/meet/meet-0001/link/' + 'M'.repeat(40); });
  await page.waitForFunction(() => asgClient.link());
  await page.evaluate(() => asgSweep());
  assert.equal(await page.locator('dialog[open]').count(), 0);
  await page.locator('#asg-card [data-asg="continue"]').click();
  await page.locator('#asg-card [data-asg-open="panel-0001"]').waitFor();
  assert.equal(calls.filter((c) => c.path.endsWith('/device')).length, 2);
  assert.deepEqual(errors, []);
});

// Why: the organiser changed the statement while the judge had a round open. The app said that the organiser did not take
// the ballot, and it never went. The judge gets the statement, and after Accept the ballot goes by itself, one time; also
// after a reload, and when the phone was offline at the send.
test('a ballot that needs a new statement: a line with My rounds, Accept, and it goes once', async (t) => {
  for (const how of ['at once', 'by the usual button', 'offline, then a reload']) {
    let version = STATEMENT.version, taken = '', stored = 0;
    const ask = () => ({ status: 403, body: { error: 'statement_required', statement: { version, text: version === 'test-2' ? 'New statement. ' + 'Placeholder words. '.repeat(how === 'by the usual button' ? 30 : 0) : 'Placeholder statement.' } } });
    let calls = [];
    const o = await open(t, { viewport: { width: 390, height: 844 }, ballot: () => (taken === version ? (stored++, { status: 200, body: { state: 'submitted', ballot_id: 'b-1' } }) : ask()), over: { accept: () => { taken = calls.at(-1).body.version; return { status: 200, body: {} }; }, myrounds: () => (taken === version ? { status: 200, body: { ...ROUNDS, statement: ask().body.statement } } : ask()), } });
    const { page, errors } = o; calls = o.calls;
    await page.goto(server.url + '?flags=assignedRounds:on' + LINK);
    await accept(page);
    await Promise.all([page.waitForEvent('load'), page.locator('#asg-card [data-asg-open="panel-0001"]').click()]);
    await page.waitForFunction(() => typeof R !== 'undefined' && R.assigned && document.getElementById('asg-submit'));
    await page.evaluate(() => { R.ballot = { ...R.ballot, winner: 'aff', pts: { Aff: 28.5, Neg: 28 }, rfd: 'Aff won the framework.' }; save(); showTab('ballot'); });
    const line = (text) => page.locator('#asg-line', { hasText: text });
    await page.context().setOffline(how.startsWith('offline'));
    version = 'test-2';
    await page.locator('#asg-submit').click();
    if (how.startsWith('offline')) { await line('It sends when you are online').waitFor(); await page.context().setOffline(false); }
    await line('accept the statement').waitFor();
    assert.equal(stored, 0);
    assert.equal(await page.getByText('did not take').count(), 0, how);
    const toast = page.locator('.toast', { hasText: 'accept the statement' });
    if (how.startsWith('offline')) { await page.reload(); await page.waitForFunction(() => typeof R !== 'undefined' && R.assigned); }
    // A small phone and a long statement, opened with the app's own button: the message must not cover Accept.
    if (how === 'by the usual button') { await page.setViewportSize({ width: 390, height: 664 }); await page.locator('#asg-pill').click(); } else await toast.getByRole('button', { name: 'My rounds' }).click();
    await page.locator('#asg-card [data-asg-statement]', { hasText: 'New statement.' }).waitFor();
    await page.locator('#asg-card [data-asg="accept"]').click();
    await page.locator('#asg-card [data-asg-row]').first().waitFor();
    for (let i = 0; i < 100 && !stored; i++) await page.waitForTimeout(30);
    await toast.waitFor({ state: 'detached' });
    await page.waitForTimeout(200);
    assert.equal(stored, 1, how);
    assert.equal(new Set(calls.filter((c) => c.path.endsWith('/ballots')).map((c) => c.body.ballot_id || c.body.id)).size, 1, 'the same ballot');
    await page.locator('#asg-card .ask-x').click(); await page.evaluate(() => showTab('ballot'));
    await line(RECEIVED).waitFor();
    assert.deepEqual(errors, []);
    await page.context().close();
  }
});

// Why: ballots of two meets waited for their statements. Only one message showed, and after Accept nothing said that the
// other ballot still waited. On a small phone the other meet's message covered Accept.
test('two ballots that need a new statement: Accept is free, and each one goes after its own Accept', async (t) => {
  const taken = new Set(), stored = []; let next = false, calls = [];
  const meetOf = () => calls.at(-1).path.split('/')[4], body = () => ({ version: next ? 'test-2' : 'test-1', text: next ? 'New statement. ' + 'Placeholder words. '.repeat(30) : 'Placeholder statement.' });
  const ok = () => taken.has(meetOf() + body().version), ask = () => ({ status: 403, body: { error: 'statement_required', statement: body() } });
  const ballots = () => (ok() ? (stored.push(meetOf()), { status: 200, body: { state: 'submitted', ballot_id: 'b-1' } }) : ask());
  const over = { accept: () => { taken.add(meetOf() + calls.at(-1).body.version); return { status: 200, body: {} }; }, myrounds: () => (ok() ? { status: 200, body: { ...ROUNDS, statement: body() } } : ask()),
    meets: () => ({ status: 200, body: { meets: [{ id: 'meet-0001' }, { id: 'meet-0002' }], signed_in: false } }), ballots };
  const o = await open(t, { viewport: { width: 390, height: 844 }, over }); calls = o.calls; const { page, errors } = o;
  await page.goto(server.url + '?flags=assignedRounds:on' + LINK);
  await accept(page);
  await Promise.all([page.waitForEvent('load'), page.locator('#asg-card [data-asg-open="panel-0001"]').click()]);
  await page.waitForFunction(() => typeof R !== 'undefined' && R.assigned && document.getElementById('asg-submit'));
  await page.evaluate(() => { R.ballot = { ...R.ballot, winner: 'aff', pts: { Aff: 28.5, Neg: 28 }, rfd: 'Aff won the framework.' }; save(); showTab('ballot'); });
  await page.setViewportSize({ width: 390, height: 664 });
  next = true;
  await page.locator('#asg-submit').click();
  const toast = page.locator('.toast', { hasText: 'accept the statement' });
  await toast.waitFor();
  // The same judge's ballot of a second meet, held for the same reason.
  await page.evaluate(([dev, box, token]) => {
    const d = JSON.parse(localStorage.getItem(dev)); d['meet-0002'] = { token, row: null }; localStorage.setItem(dev, JSON.stringify(d));
    const all = JSON.parse(localStorage.getItem(box)), one = Object.values(all)[0];
    all['second-ballot-0002'] = { ...one, id: 'second-ballot-0002', meetId: 'meet-0002', owner: 'device:meet-0002:t' + TabulaCore.assigned.shortHash(token) }; localStorage.setItem(box, JSON.stringify(all));
  }, ['tabula.assignedDevice.v1', 'tabula.assignedOutbox.v1', 'E'.repeat(40)]);
  for (const n of [1, 2]) {
    await toast.getByRole('button', { name: 'My rounds' }).click();
    await page.locator('#asg-card [data-asg-statement]', { hasText: 'New statement.' }).waitFor();
    assert.equal(await toast.count(), 0, 'nothing covers Accept');
    await page.locator('#asg-card [data-asg="accept"]').click();
    await page.locator('#asg-card [data-asg-row]').first().waitFor();
    for (let i = 0; i < 100 && stored.length < n; i++) await page.waitForTimeout(30);
    assert.equal(stored.length, n);
    await page.locator('#asg-card .ask-x').click();
    if (n === 1) await toast.waitFor(); // the other ballot still says that it waits
  }
  await page.waitForTimeout(300);
  assert.deepEqual([stored.sort(), await toast.count(), errors], [['meet-0001', 'meet-0002'], 0, []]);
});

// Why: a judge pressed Submit too early. The red "Pick the winner first." stayed after the ballot was complete and sent, and
// lay over "Received at": it read as a ballot that did not go.
test('the red line of a Submit with something missing goes when it is not true any more, and after a good send', async (t) => {
  const { page, errors } = await open(t, { viewport: { width: 390, height: 844 } });
  await openAndFill(page, '');
  await page.evaluate(() => { R.ballot.winner = ''; save(); showTab('ballot'); });
  const red = page.locator('.toast.is-error');
  await page.locator('#asg-submit').click(); await red.getByText('Pick the winner first.').waitFor();
  await page.waitForTimeout(1300); assert.equal(await red.count(), 1, 'it stays while it is true');
  await page.evaluate(() => { const w = document.querySelector('input[name="winner"][value="aff"]'); w.checked = true; w.dispatchEvent(new Event('change', { bubbles: true })); });
  await red.waitFor({ state: 'detached' });
  await page.locator('#asg-submit').click(); await red.getByText('Write a reason for decision first.').waitFor();
  await page.evaluate(() => { R.ballot.rfd = 'Aff won the framework.'; save(); }); // no event of the field: the send itself ends the line
  await page.locator('#asg-submit').click(); await page.locator('#asg-line', { hasText: RECEIVED }).waitFor();
  assert.deepEqual([await red.count(), errors], [0, []]);
});

// Why: the judge was taken off the only panel and then let go. The list came empty with "free to go"; the open round went,
// the page loaded again with My rounds closed, and the judge never read it. A ballot that still waits is named first.
test('free to go with an empty list while a round is open: the judge reads it after the page loaded again', async (t) => {
  // twice: the list is asked for again while the first call is out (a tapped notice).
  for (const [waits, twice] of [[false, false], [true, false], [false, true]]) {
    let body = null;
    const { page, errors } = await open(t, { viewport: { width: 390, height: 844 }, ballot: () => ({ status: 503, body: {} }) });
    await openAndFill(page);
    if (waits) { await page.locator('#asg-submit').click(); await page.locator('#asg-line', { hasText: 'Saved on this device.' }).waitFor(); }
    body = { ...ROUNDS, rounds: [], free_to_go: true };
    let asked = 0;
    await page.route(/\/my-rounds$/, async (route) => { if (!asked++ && twice) await new Promise((ok) => { setTimeout(ok, 600); }); await route.fulfill({ json: body }).catch(() => {}); });
    let loads = 0; page.on('load', () => { loads++; });
    await Promise.all([page.waitForEvent('load'), (async () => {
      await page.locator('#asg-pill').click();
      if (twice) { while (!asked) await page.waitForTimeout(20); await page.evaluate(() => { location.hash = '#/meet/meet-0001'; }); }
    })()]);
    const day = page.locator('#asg-card #asg-day');
    await day.getByText('You are free to go. Thank you for judging.').waitFor();
    const lines = (await day.locator('p').allInnerTexts());
    assert.deepEqual(lines, [...(waits ? ['A ballot still waits to be sent here. It is safe on this device.'] : []), '✓\nYou are free to go. Thank you for judging.']); // CHANGED: a check mark before it
    await page.waitForTimeout(500);
    assert.deepEqual([loads, await page.evaluate(() => Boolean(R.assigned))], [1, false], 'one load, not one after the other');
    assert.equal(await page.locator('.toast', { hasText: 'was put away' }).count(), 0, 'nothing else beside it');
    await page.locator('#asg-card .ask-x').click();
    await page.reload(); await page.waitForFunction(() => typeof R !== 'undefined' && asgReady); await page.waitForTimeout(300);
    assert.equal(await page.locator('#asg-card:visible').count(), 0, 'said once: a later load does not open the list');
    assert.deepEqual(errors, []); await page.context().close();
  }
});

// Why: the open round's button was off. A judge who wanted the ballot back pressed it and nothing happened.
test('My rounds: the button of the open round closes the list and shows the ballot, with no load', async (t) => {
  const { page, errors } = await open(t, { viewport: { width: 390, height: 844 } });
  await openAndFill(page);
  await page.evaluate(() => showTab('flow'));
  let loads = 0; page.on('load', () => { loads++; });
  await page.locator('#asg-pill').click();
  await page.locator('#asg-card [data-asg-open="panel-0001"]', { hasText: /^Open$/ }).click(); // CHANGED: every row says Open
  await page.locator('#asg-sheet').waitFor({ state: 'hidden' });
  await page.locator('#asg-submit').waitFor();
  assert.deepEqual([await page.evaluate(() => [R.tab, R.ballot.rfd, document.querySelectorAll('[inert]').length]), loads, errors], [['ballot', 'Kept on the device.', 0], 0, []]);
});

// ---------- two pages on one device ----------
const typeRfd = (page, text) => page.locator('#b-rfd').evaluate((el, x) => { el.value = x; el.dispatchEvent(new Event('input', { bubbles: true })); }, text);
const rfdOf = (page) => page.evaluate(() => (R.assigned ? R.assigned.panelId + ': ' : 'none: ') + ((R.ballot && R.ballot.rfd) || ''));
const roundReady = (page) => page.waitForFunction(() => typeof R !== 'undefined' && R.assigned && document.getElementById('asg-submit') && document.readyState === 'complete');
async function openPanel(page, id) { await Promise.all([page.waitForEvent('load'), page.locator('#asg-card [data-asg-open="' + id + '"]').click()]); await roundReady(page); }
const TWO = { status: 200, body: { ...ROUNDS, rounds: [ROUNDS.rounds[0], { ...ROUNDS.rounds[0], panel_id: 'panel-0002', round: 'Round 9' }] } };

// Why: a judge had the same round open in two pages. The older page saved its older words over the newer ones, and the
// newer words were gone for good.
test('two pages on one round: the older page takes the newer words, and saves nothing over them', async (t) => {
  const { page: one, errors } = await open(t);
  await one.goto(server.url + '?flags=assignedRounds:on' + LINK); await accept(one); await openPanel(one, 'panel-0001');
  await one.evaluate(() => showTab('ballot')); await typeRfd(one, 'Old words.');
  const two = await one.context().newPage(); two.on('pageerror', (e) => errors.push(e.message)); await two.goto(server.url + '?flags=assignedRounds:on'); await roundReady(two);
  await typeRfd(two, 'Newer words.');
  await one.waitForFunction(() => document.getElementById('b-rfd').value === 'Newer words.'); // on screen too
  await typeRfd(two, 'Newest words.'); await two.close();
  await one.waitForFunction(() => R.ballot.rfd === 'Newest words.');
  await one.evaluate(() => { R.ballot.winner = 'aff'; save(); }); await one.reload(); await roundReady(one);
  assert.equal(await rfdOf(one), 'panel-0001: Newest words.');
  // A phone may keep a page asleep: it gets no word of the other page's change, and looks when it shows again.
  await one.evaluate(() => { const all = L.STORE_KEYS.round, d = JSON.parse(localStorage.getItem(all)); d.ballot.rfd = 'Words from the other page.'; localStorage.setItem(all, JSON.stringify(d)); document.dispatchEvent(new Event('visibilitychange')); });
  await one.evaluate(() => save());
  assert.equal(await rfdOf(one), 'panel-0001: Words from the other page.');
  assert.deepEqual(errors, []);
});

// A page that sleeps: it gets no storage event (the listener of this test stops them first).
const deaf = (page) => page.addInitScript(() => addEventListener('storage', (e) => { if (window.__deaf) e.stopImmediatePropagation(); }, true));
const wake = (page, type = 'visibilitychange') => page.evaluate((x) => { window.__deaf = false; (x === 'pageshow' ? window : document).dispatchEvent(x === 'pageshow' ? new PageTransitionEvent(x, { persisted: true }) : new Event(x)); }, type);
async function twoPages(t, over = {}) {
  const { page: one, errors } = await open(t, { over: { myrounds: () => TWO, ...over } }); await deaf(one);
  await one.goto(server.url + '?flags=assignedRounds:on' + LINK); await one.locator('#asg-card [data-asg="continue"]').click(); await one.locator('#asg-card [data-asg="accept"]').click(); await one.locator('#asg-card [data-asg-open="panel-0001"]').waitFor();
  await openPanel(one, 'panel-0001'); await typeRfd(one, 'Old words.');
  const two = await one.context().newPage(); two.setDefaultTimeout(10000); two.on('pageerror', (e) => errors.push(e.message)); await two.goto(server.url + '?flags=assignedRounds:on'); await roundReady(two);
  return { one, two, errors };
}
async function openFromList(page, id) { await page.locator('#asg-pill').click(); await openPanel(page, id); }

// Why: a page slept with older words. Page 2 typed newer ones and opened another round. Then page 1 kept its older words
// over them, at the next round it opened.
test('a page that slept while the round was put with the kept ones takes the newer words', async (t) => {
  const { one, two, errors } = await twoPages(t);
  await one.evaluate(() => { window.__deaf = true; });
  await typeRfd(two, 'Newer words.'); await openFromList(two, 'panel-0002'); await two.close();
  await wake(one); assert.equal(await one.locator('#b-rfd').inputValue(), 'Newer words.');
  await openFromList(one, 'panel-0002'); await openFromList(one, 'panel-0001');
  assert.equal(await rfdOf(one), 'panel-0001: Newer words.');
  assert.deepEqual(errors, []);
});

// Why: prep ran out while a page slept. The page saved the clock at once when it showed again, and its older words with it.
test('prep runs out while the page sleeps: the clock is saved, not the older words', async (t) => {
  const { one, two, errors } = await twoPages(t);
  await one.evaluate(() => { window.__deaf = true; R.prepRun = { side: L.prepClocks(FMT())[0].id, endAt: Date.now() - 1000 }; });
  await typeRfd(two, 'Newer words.');
  await wake(one);
  await one.waitForFunction(() => !R.prepRun);
  assert.deepEqual([await rfdOf(one), await rfdOf(two)], ['panel-0001: Newer words.', 'panel-0001: Newer words.']);
  // The same with no sign that the page shows again: its next save looks first.
  await one.evaluate(() => { window.__deaf = true; }); await typeRfd(two, 'Newest words.');
  await one.evaluate(() => saveClocks());
  assert.deepEqual([await rfdOf(one), await rfdOf(two)], ['panel-0001: Newest words.', 'panel-0001: Newest words.']);
  assert.deepEqual(errors, []);
});

// Why: the organizer changed the names of a team while the ballot was open. The names beside the points stayed the old ones, so
// 29 beside Ben went to Ana, or to a student the judge had never heard, with no message.
for (const [event, ids] of [['pf', ['Pro1', 'Pro2', 'Con1', 'Con2']], ['policy-hs', ['1A', '2A', '1N', '2N']]]) for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) test(`new names from the organizer on an open ballot: ${event}, ${viewport.width} px`, async (t) => {
  let version = 1, aff = ['Ben Cole', 'Ana Diaz'];
  const list = () => { const x = JSON.parse(JSON.stringify(ROUNDS)); Object.assign(x.rounds[0], { panel_version: version, event: { id: event, name: 'Fictional' }, sides: { aff: { code: 'AB12', speakers: aff }, neg: { code: 'CD34', speakers: ['Cy Eck', 'Dee Fox'] } } }); return { status: 200, body: x }; };
  const { page, calls, errors } = await open(t, { viewport, over: { myrounds: list, accept: () => ({ status: 200, body: {} }) }, ballot: (b) => (b.panel_version === version ? { status: 200, body: { state: 'submitted', ballot_id: 'b-1' } } : { status: 409, body: { error: 'panel_changed' } }) });
  await page.goto(server.url + '?flags=assignedRounds:on' + LINK); await accept(page);
  await Promise.all([page.waitForEvent('load'), page.locator('#asg-card [data-asg-open="panel-0001"]').click()]); await page.waitForFunction(() => typeof R !== 'undefined' && R.assigned && document.getElementById('asg-submit'));
  const [a1, a2] = ids, box = (id) => page.locator(`[data-bind="ballot.pts.${id}"]`), ranked = event !== 'pf';
  const rows = () => page.evaluate((k) => k.map((id) => [document.querySelector(`#pts-body tr[data-speaker="${id}"] .sp-cell .muted`).textContent, document.querySelector(`[data-bind="ballot.pts.${id}"]`).value, (document.querySelector(`#rank-sel-${CSS.escape(id)}`) || {}).value || '']), [a1, a2]);
  const change = async (names) => { aff = names; version++; await page.evaluate(() => asgClient.load()); await page.waitForTimeout(150); };
  const rk = (a, b) => (ranked ? [String(a || ''), String(b || '')] : ['', '']), sent = () => calls.filter((c) => c.path.endsWith('/ballots'));
  // The organizer gives both names: they cannot be typed over. The rest of the setup can.
  await page.evaluate(() => showTab('setup')); assert.deepEqual(await page.evaluate(() => ['aff.team', 'aff.d1', 'aff.d2', 'neg.d2', 'room'].map((k) => document.querySelector(`[data-bind="${k}"]`).readOnly)), [true, true, true, true, false]);
  await page.evaluate(() => showTab('ballot'));
  // No points yet: the rows take the new order at once.
  await change(['Ana Diaz', 'Ben Cole']); assert.deepEqual(await rows(), [['Ana Diaz', '', ''], ['Ben Cole', '', '']]); assert.equal(await page.getByText('Check it before you send').count(), 0);
  await page.evaluate(() => showTab('setup')); await change(['Ben Cole', '']); assert.deepEqual(await page.evaluate(() => ['aff.d1', 'aff.d2'].map((k) => document.querySelector(`[data-bind="${k}"]`).readOnly)), [true, false], 'only the name that the organizer gives');
  await change(['Ben Cole', 'Ana Diaz']); await page.evaluate(() => showTab('ballot'));
  await page.evaluate(([w, k, r]) => { R.ballot = { ...R.ballot, winner: 'aff', pts: { [k[0]]: 29, [k[1]]: 28, [k[2]]: 27, [k[3]]: 26 }, ranks: r ? { [k[0]]: 1, [k[1]]: 2, [k[2]]: 3, [k[3]]: 4 } : {}, rfd: w }; save(); showTab('setup'); showTab('ballot'); }, ['Clear.', ids, ranked]);
  await page.locator('#b-rfd').focus(); await page.keyboard.press('End'); // the judge is writing
  await change(['Ana Diaz', 'Ben Cole']); await page.keyboard.type(' More.');
  assert.deepEqual(await rows(), [['Ana Diaz', '28', rk(2, 1)[0]], ['Ben Cole', '29', rk(2, 1)[1]]]); assert.equal(await page.locator('#b-rfd').inputValue(), 'Clear. More.');
  await page.getByText('The organizer changed this round. Check it before you send.').waitFor();
  // In a points box the names wait until the cursor leaves it: the number the judge types is for the name they see.
  await box(a1).fill('27'); await box(a1).focus(); await change(['Ben Cole', 'Ana Diaz']); assert.deepEqual((await rows()).map((r) => r[0]), ['Ana Diaz', 'Ben Cole']); await page.keyboard.press('Control+A'); await page.keyboard.type('27.5');
  await page.locator('#b-rfd').focus(); await page.waitForFunction((id) => document.querySelector(`#pts-body tr[data-speaker="${id}"] .sp-cell`).textContent.includes('Ben Cole'), a1);
  assert.deepEqual((await rows()).map((r) => r.slice(0, 2)), [['Ben Cole', '29'], ['Ana Diaz', '27.5']]);
  // Another student in Ben's place: the place is empty, and the ballot cannot go.
  await change(['New Kid', 'Ana Diaz']); assert.deepEqual((await rows()).map((r) => r.slice(0, 2)), [['New Kid', ''], ['Ana Diaz', '27.5']]);
  if (await page.locator('#asg-submit').isEnabled()) await page.locator('#asg-submit').click(); assert.equal(sent().length, 0);
  await page.evaluate(([id, r]) => { R.ballot.pts[id] = 28; if (r) R.ballot.ranks[id] = 1; save(); showTab('setup'); showTab('ballot'); }, [a1, ranked]);
  await page.locator('#asg-submit').click(); await page.locator('#asg-sent').waitFor(); assert.deepEqual([sent().at(-1).body.payload.points[a1], sent().at(-1).body.payload.points[a2]], [28, 27.5]);
  // The ballot went as it is on the page: new names change nothing by themselves, and nothing goes.
  const n = sent().length; await change(['Ana Diaz', 'New Kid']); assert.deepEqual([(await rows()).map((r) => r.slice(0, 2)), sent().length, await page.locator('#asg-sent').isVisible()], [[['New Kid', '28'], ['Ana Diaz', '27.5']], n, true]);
  await page.reload(); await page.waitForFunction(() => typeof R !== 'undefined' && asgReady); await page.evaluate(() => showTab('ballot')); await page.waitForTimeout(400); assert.deepEqual([(await rows())[0][0], sent().length], ['New Kid', n]);
  // The judge changes it: the names and their numbers come before it goes, and each student gets their own.
  await page.locator('#b-rfd').fill('Changed.'); await page.locator('#asg-submit').click(); await page.waitForFunction((id) => document.querySelector(`#pts-body tr[data-speaker="${id}"] .sp-cell`).textContent.includes('Ana Diaz'), a1);
  assert.deepEqual((await rows()).map((r) => r.slice(0, 2)), [['Ana Diaz', '27.5'], ['New Kid', '28']]); await page.waitForTimeout(300);
  await page.locator('#asg-submit').click(); await page.locator('#asg-sent').waitFor(); const last = sent().at(-1).body; assert.deepEqual([last.panel_version, last.payload.points[a1], last.payload.points[a2], last.payload.rfd, errors], [version, 27.5, 28, 'Changed.', []]);
});

// Why: while the cursor is in the points, new names wait. A send or a reload in that moment must not put the number under the new name.
test('new names wait while the cursor is in the points: a send from there takes them first, and a reload loses nothing', async (t) => {
  let version = 1, aff = ['Ben Cole', 'Ana Diaz'];
  let off = false; const list = () => { if (off) return { status: 503, body: {} }; const x = JSON.parse(JSON.stringify(ROUNDS)); Object.assign(x.rounds[0], { panel_version: version, event: { id: 'pf', name: 'Fictional' }, sides: { aff: { code: 'AB12', speakers: aff }, neg: { code: 'CD34', speakers: ['Cy Eck', 'Dee Fox'] } } }); return { status: 200, body: x }; };
  const { page, calls, errors } = await open(t, { over: { myrounds: list, accept: () => ({ status: 200, body: {} }) }, ballot: (b) => (b.panel_version === version ? { status: 200, body: { state: 'submitted', ballot_id: 'b-1' } } : { status: 409, body: { error: 'panel_changed' } }) });
  await page.goto(server.url + '?flags=assignedRounds:on' + LINK); await accept(page);
  await Promise.all([page.waitForEvent('load'), page.locator('#asg-card [data-asg-open="panel-0001"]').click()]); await page.waitForFunction(() => typeof R !== 'undefined' && R.assigned && document.getElementById('asg-submit'));
  await page.evaluate(() => { R.ballot = { ...R.ballot, winner: 'aff', pts: { Pro1: 29, Pro2: 28, Con1: 27, Con2: 26 }, rfd: 'Clear.' }; save(); showTab('ballot'); });
  const box = page.locator('[data-bind="ballot.pts.Pro1"]'), sent = () => calls.filter((c) => c.path.endsWith('/ballots')), at = () => page.evaluate(() => document.activeElement.dataset.bind);
  const rows = () => page.evaluate(() => ['Pro1', 'Pro2'].map((id) => [document.querySelector(`#pts-body tr[data-speaker="${id}"] .sp-cell .muted`).textContent, document.querySelector(`[data-bind="ballot.pts.${id}"]`).value]));
  const change = async (names) => { aff = names; version++; await page.evaluate(() => asgClient.load()); await page.waitForTimeout(150); };
  const wait = async (names) => { await box.focus(); await change(names); assert.equal(await at(), 'ballot.pts.Pro1'); };
  // CHANGED: after an edit of a sent ballot the button comes back within a second; nobody can press it before. Old line:
  // const press = () => page.evaluate(() => document.getElementById('asg-submit').click()); // a press that leaves the cursor in the box
  const press = async () => { await page.waitForFunction(() => !document.getElementById('asg-submit').hidden); await page.evaluate(() => document.getElementById('asg-submit').click()); }; // a press that leaves the cursor in the box
  // Sent from the box: the names and the numbers come first, nothing goes, and the next press sends each student's own.
  await wait(['Ana Diaz', 'Ben Cole']); await page.keyboard.press('Control+A'); await page.keyboard.type('29.5'); assert.deepEqual(await rows(), [['Ben Cole', '29.5'], ['Ana Diaz', '28']]);
  await page.keyboard.press('Enter'); await page.waitForTimeout(200); assert.equal(sent().length, 0, 'Enter in the box sends nothing');
  await press(); await page.waitForTimeout(200); assert.deepEqual([await rows(), sent().length], [[['Ana Diaz', '28'], ['Ben Cole', '29.5']], 0]);
  await page.getByText('The organizer changed this round. Check it before you send.').waitFor();
  await press(); await page.locator('#asg-sent').waitFor(); assert.deepEqual([sent().length, sent()[0].body.panel_version, sent()[0].body.payload.points.Pro1, sent()[0].body.payload.points.Pro2], [1, version, 28, 29.5]);
  // The page has not heard of the names yet: the ballot goes under the old version, is refused, and does not go again by itself.
  await box.focus(); await page.keyboard.press('Control+A'); await page.keyboard.type('27'); aff = ['New Kid', 'Ben Cole']; version++;
  await press(); await page.waitForTimeout(500); assert.deepEqual([sent().length, sent()[1].body.panel_version, sent()[1].body.payload.points.Pro1], [2, version - 1, 27]);
  await press(); await page.waitForTimeout(300); assert.deepEqual([await rows(), sent().length], [[['New Kid', ''], ['Ben Cole', '29.5']], 2], 'a student the judge has not rated has no number');
  await press(); await page.waitForTimeout(300); assert.equal(sent().length, 2);
  await box.fill('28.5'); await press(); await page.locator('#asg-sent').waitFor(); assert.deepEqual([sent().at(-1).body.payload.points.Pro1, sent().at(-1).body.payload.points.Pro2], [28.5, 29.5]);
  // A real mouse press on Submit takes the cursor out of the box, so the names come during the press. That press sends nothing, also when "Check it" shows already.
  await box.focus(); await page.keyboard.press('Control+A'); await page.keyboard.type('28'); await wait(['Ana Diaz', 'Ben Cole']); const m = sent().length; await page.locator('#asg-submit').click(); await page.waitForTimeout(300);
  assert.deepEqual([(await rows())[1], sent().length], [['Ben Cole', '29.5'], m]); await change(['Ben Cole', 'New Kid']); await page.getByText('Check it before you send').waitFor(); await page.locator('[data-bind="ballot.pts.Pro2"]').fill('27.5');
  await wait(['Ben Cole', 'Kim Hall']); await box.focus(); await change(['Ben Gray', 'New Kid']); await page.locator('#asg-submit').click(); await page.waitForTimeout(300); assert.deepEqual([await rows(), sent().length], [[['Ben Gray', ''], ['New Kid', '27.5']], m]);
  await change(['New Kid', 'Ben Cole']); await page.locator('[data-bind="ballot.pts.Pro2"]').fill('29.5');
  // A click with no pointer or key before it (a screen reader) after a reload: the same.
  await page.reload(); await page.waitForFunction(() => typeof R !== 'undefined' && asgReady && R.assigned && document.getElementById('asg-submit')); await page.evaluate(() => showTab('ballot'));
  await box.evaluate((el) => el.focus()); await wait(['Ben Cole', 'New Kid']); await page.locator('#asg-submit').evaluate((el) => el.click()); await page.waitForTimeout(300); assert.deepEqual([(await rows())[0], sent().length], [['Ben Cole', '29.5'], m]);
  await box.evaluate((el) => el.blur()); await change(['New Kid', 'Ben Cole']);
  // Names wait, the version stays, the page loads again and no list comes: the ballot does not go by the old names. Also when the cursor went on to Submit.
  for (const at of ['box', 'submit']) {
    await box.focus(); const v = version; await wait(['Ben Cole', 'New Kid']); version = v; if (at === 'submit') { await page.locator('#asg-submit').focus(); await page.waitForTimeout(50); assert.equal((await rows())[0][0], 'New Kid', 'they still wait'); }
    off = true; await page.reload(); await page.waitForFunction(() => typeof R !== 'undefined' && asgReady); await page.evaluate(() => showTab('ballot'));
    assert.deepEqual((await rows())[0], ['Ben Cole', '29.5'], at); off = false; await change(['New Kid', 'Ben Cole']);
  }
  // A reload while the names wait: the number typed last is kept, and stays with its student.
  await box.focus(); await page.keyboard.press('Control+A'); await page.keyboard.type('26'); await wait(['Ben Cole', 'New Kid']);
  await page.reload(); await page.waitForFunction(() => typeof R !== 'undefined' && asgReady); await page.evaluate(() => { showTab('ballot'); return asgClient.load(); }); await page.waitForFunction(() => R.aff.d1 === 'Ben Cole');
  assert.deepEqual([await rows(), errors], [[['Ben Cole', '29.5'], ['New Kid', '26']], []]);
});

// Why: the same flow entry was open for editing in two pages. Enter in the second page put its older text back.
test('a flow entry open in two pages: the older box does not go over the newer text', async (t) => {
  const { one, two, errors } = await twoPages(t);
  const title = (page) => page.evaluate(() => L.atomicFlow.live(L.atomicFlow.migrate(R)).map((x) => x.title));
  const edit = async (page) => { await page.locator('[data-entry] .item-text').first().press('F2'); await page.locator('.item-editor [name="title"]').waitFor(); };
  await two.evaluate(() => { const f = L.atomicFlow.migrate(R); L.atomicFlow.addItem(f, f.sheets[0].groups[0], FMT().flowSpeeches[0], { title: 'first' }); save(); showTab('flow'); });
  await one.waitForFunction(() => L.atomicFlow.live(L.atomicFlow.migrate(R)).length === 1); await one.evaluate(() => showTab('flow'));
  await edit(one); await edit(two);
  await one.locator('.item-editor [name="title"]').fill('first, much newer'); await one.locator('.item-editor [name="title"]').press('Enter');
  await two.locator('[data-entry] .item-text', { hasText: 'much newer' }).waitFor();
  if (await two.locator('.item-editor').count()) await two.locator('.item-editor [name="title"]').press('Enter');
  await two.evaluate(() => save()); await one.waitForTimeout(300);
  assert.deepEqual([await title(one), await title(two), errors], [['first, much newer'], ['first, much newer'], []]);
});

// Why: with no free storage, one key in page 1 went over the round page 2 had typed, and no message showed.
test('storage full: a page does not write over the round of the other page', async (t) => {
  const { one, two, errors } = await twoPages(t);
  await openFromList(two, 'panel-0002'); await typeRfd(two, 'Words of round 9.'); await two.close();
  await one.evaluate(() => { window.__real = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === ASG_DRAFTS) throw new DOMException('full', 'QuotaExceededError'); return window.__real.call(this, k, v); }; });
  await typeRfd(one, 'More words.');
  await one.locator('.toast', { hasText: 'new changes are not saved' }).waitFor();
  assert.equal(await one.evaluate(() => store.get(STORE, {}).ballot.rfd), 'Words of round 9.');
  await one.evaluate(() => { Storage.prototype.setItem = window.__real; }); await typeRfd(one, 'More words here.'); // storage is free again
  assert.deepEqual(await one.evaluate(() => [store.get(STORE, {}).ballot.rfd, Object.values(store.get(ASG_DRAFTS, {})).find((r) => r.assigned.panelId === 'panel-0002').ballot.rfd]), ['More words here.', 'Words of round 9.']);
  assert.deepEqual(errors, []);
});

// Why: with no free storage, a round file or a new round cleared the docs and loaded the other page's round, with no word.
test('storage full: a round file or a new round changes nothing while the round of the other page cannot be kept', async (t) => {
  const { one, two, errors } = await twoPages(t);
  await Promise.all([one.waitForEvent('load'), one.evaluate(() => startNewRound())]); await one.waitForFunction(() => typeof R !== 'undefined' && !R.assigned && document.readyState === 'complete');
  await one.evaluate(() => { window.__deaf = true; window.__same = true; const real = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === ASG_DRAFTS) throw new DOMException('full', 'QuotaExceededError'); return real.call(this, k, v); }; });
  await typeRfd(two, 'Words of the other page.'); await two.close();
  const file = await one.evaluate(() => JSON.stringify(L.buildRoundFile({ ...R, id: 'file-round' }, [])));
  const line = one.locator('.toast', { hasText: 'could not be kept' });
  await one.evaluate(() => { startNewRound(); }); await line.waitFor(); await line.locator('.toast-x').click(); await line.waitFor({ state: 'detached' });
  await one.locator('#round-open').setInputFiles({ name: 'round.tab', mimeType: 'application/json', buffer: Buffer.from(file) });
  const yes = one.locator('button', { hasText: 'Open round' }).last();
  await Promise.race([line.waitFor(), yes.waitFor().then(() => yes.click()).catch(() => {})]); await line.waitFor(); await one.waitForTimeout(300);
  assert.deepEqual([await one.evaluate(() => [window.__same, store.get(STORE, {}).ballot.rfd]), errors], [[true, 'Words of the other page.'], []]);
});

// Why: a round that must be deleted from the device came back as a kept one, from the other page's old copy.
test('a round of the other page that is gone for good is not kept', async (t) => {
  const { one, two, errors } = await twoPages(t);
  await Promise.all([one.waitForEvent('load'), one.evaluate(() => startNewRound())]); await one.waitForFunction(() => typeof R !== 'undefined' && !R.assigned && document.readyState === 'complete');
  await typeRfd(two, 'Words of the other page.'); await two.close();
  await one.waitForFunction(() => asgOther);
  const left = await one.evaluate(() => { const now = Date.now; Date.now = () => now() + 40 * 86400000; asgSweep(); asgLook(); save(); return JSON.stringify({ ...localStorage }).includes('Words of the other page.'); });
  assert.deepEqual([left, errors], [false, []]);
});

// Why: page 1 deleted the round, its meet and the meet's record. Page 2 then had no record that says "gone": it hid the
// round and kept it, and no later sweep deleted the words.
test('two pages sweep long after the meet, in both orders: no words of the round stay', async (t) => {
  for (const same of [true, false]) for (const order of [[0, 1], [1, 0]]) {
    let listed = [{ id: 'meet-0001' }];
    const { one, two, errors } = await twoPages(t, { meets: () => ({ status: 200, body: { meets: listed } }) }), how = [same, order].join();
    listed = []; // the server forgets the meet
    for (const p of [one, two]) await p.evaluate(() => { window.__sweep = asgSweep; asgSweep = () => {}; });
    if (!same) { await loadNew(one); await one.evaluate(() => { window.__sweep = asgSweep; asgSweep = () => {}; }); }
    const left = [];
    for (const i of order) { left.push(await [one, two][i].evaluate(() => { const now = Date.now; Date.now = () => now() + 40 * 86400000; window.__sweep(); return JSON.stringify({ ...localStorage }).includes('Old words.'); })); await one.waitForTimeout(600); }
    assert.equal(left[1], false, how);
    for (const p of [one, two]) assert.equal(await p.evaluate(() => JSON.stringify({ ...localStorage }).includes('Old words.')), false, how);
    assert.deepEqual(errors, [], how);
    await one.context().close();
  }
});

// Why: a round already kept with no meet record (an older version did this) stayed for ever, also 200 days later, with no
// network and when the server no longer lists the meet. Its last day must not move with each sweep.
test('a kept round and an open round with no meet record go on their own last day, with their docs', async (t) => {
  const forget = () => { const m = store.get('tabula.assignedMeets.v1', {}); store.set('tabula.assignedMeets.v1', {}); return m; };
  for (const dates of [true, false]) {
    const { one, two, errors } = await twoPages(t); await two.close(); await putDoc(one, 'doc-a'); await loadNew(one);
    const days = await one.evaluate(([has, f]) => {
      eval('(' + f + ')')(); const real = Date.now, out = [];
      const d = store.get(ASG_DRAFTS, {}); if (!has) for (const r of Object.values(d)) for (const k of ['openedAt', 'wordsAt', 'savedAt']) delete r[k]; store.set(ASG_DRAFTS, d);
      for (const day of [1, 20, 28, 32, 200]) { Date.now = () => real() + day * 86400000; asgSweep(); out.push(Object.keys(store.get(ASG_DRAFTS, {})).length); }
      Date.now = real; return out;
    }, [dates, String(forget)]);
    assert.deepEqual(days, [1, 1, 1, 0, 0], String(dates));
    await one.waitForFunction(() => !store.get(ASG_LOST, []).length); assert.deepEqual([await docIds(one), errors], [[], []]);
    await one.context().close();
  }
  const { one, two, errors } = await twoPages(t); await two.close();
  const open = await one.evaluate((f) => {
    const was = eval('(' + f + ')')(), real = Date.now; asgClient.visible = () => true; // still shown
    Date.now = () => real() + 86400000; asgSweep(); const first = store.get(STORE, {}).lastDay;
    Date.now = () => real() + 20 * 86400000; R.ballot.rfd = 'More words.'; save(); asgSweep(); const later = store.get(STORE, {}).lastDay;
    store.set('tabula.assignedMeets.v1', was); asgSweep(); const back = store.get(STORE, {}).lastDay;
    store.set('tabula.assignedMeets.v1', {}); Date.now = real; R.wordsAt = real(); asgSweep(); Date.now = () => real() + 51 * 86400000; asgSweep();
    return [Number.isFinite(first), later === first, back === undefined, JSON.stringify({ ...localStorage }).includes('More words.')];
  }, String(forget));
  assert.deepEqual([open, errors], [[true, true, true, false], []], 'set, not moved by new words, gone with the record, then deleted');
});

// Why: the sweep of a page with an assigned round saved that round to store its last day, over the ordinary round another
// page had open. After a reload the judge's words there were gone.
test('a sweep that sets a last day never writes over the round another page has open', async (t) => {
  const { one, two, errors } = await twoPages(t); await loadNew(one);
  await one.evaluate(() => { R.ballot.rfd = 'Ordinary words.'; save(); });
  const got = await two.evaluate(() => { asgClient.visible = () => true; store.set('tabula.assignedMeets.v1', {}); const at = R.wordsAt; asgSweep(); return [Number.isFinite(R.lastDay), R.wordsAt === at, store.get(STORE, {}).ballot.rfd]; });
  assert.deepEqual([got, errors], [[true, true, 'Ordinary words.'], []]);
});

// Why: a round opened again after a month still had its old dates. If its meet record was then damaged, the first sweep
// deleted a round the judge had open. And a round past its last day must not be kept again from another page's copy.
test('a round opened again counts from that day; one past its last day is not kept from another page', async (t) => {
  const { one, two, errors } = await twoPages(t); await two.close(); await loadNew(one);
  await one.evaluate(() => { const d = store.get(ASG_DRAFTS, {}); for (const r of Object.values(d)) r.openedAt = r.wordsAt = Date.now() - 40 * 86400000; store.set(ASG_DRAFTS, d); });
  await openFromList(one, 'panel-0001');
  const kept = await one.evaluate(() => { asgClient.visible = () => true; store.set('tabula.assignedMeets.v1', { 'meet-0001': 'bad' }); asgSweep(); return [R.assigned && R.ballot.rfd, R.lastDay > Date.now() + 29 * 86400000]; });
  assert.deepEqual(kept, ['Old words.', true]);
  // CHANGED: the record is damaged in this step too: a late answer of the server repairs it (seen), and then the round is rightly kept.
  const old = await one.evaluate(() => { store.set('tabula.assignedMeets.v1', { 'meet-0001': 'bad' }); const d = JSON.parse(JSON.stringify(R)); d.id = 'another-id'; d.openedAt = d.wordsAt = Date.now() - 40 * 86400000; delete d.lastDay; d.ballot.rfd = 'Past words.'; localStorage.setItem(STORE, JSON.stringify(d)); save(); return JSON.stringify({ ...localStorage }).includes('Past words.'); });
  assert.deepEqual([old, errors], [false, []]);
});

// Why: page 1 opened an old round again and put it with the kept ones. Page 2 slept with the old dates. When the meet
// record was damaged, page 2 took the round as past its last day and deleted its docs.
test('a page that slept with old dates does not delete a round that was opened again', async (t) => {
  const { one, two, errors } = await twoPages(t); await putDoc(one, 'doc-a'); await loadNew(one);
  await two.evaluate(() => { window.__see = asgSee; asgSee = () => {}; asgClient.visible = () => true; R.openedAt = R.wordsAt = Date.now() - 40 * 86400000; R.lastDay = Date.now() - 10 * 86400000; });
  await one.evaluate(() => { const d = store.get(ASG_DRAFTS, {}); for (const r of Object.values(d)) r.openedAt = r.wordsAt = Date.now() - 40 * 86400000; store.set(ASG_DRAFTS, d); });
  await openFromList(one, 'panel-0001'); await loadNew(one);
  await one.evaluate(() => { R.ballot.rfd = 'Ordinary words.'; save(); asgSweep = () => {}; });
  const got = await two.evaluate(() => { asgSee = window.__see; store.set('tabula.assignedMeets.v1', { 'meet-0001': 'bad' }); asgWake(); asgSweep(); return [R.assigned && R.ballot.rfd, R.lastDay > Date.now() + 29 * 86400000, store.get(STORE, {}).ballot.rfd, Object.values(store.get(ASG_DRAFTS, {})).map((r) => r.ballot.rfd)]; });
  assert.deepEqual([got, await docIds(two), errors], [['Old words.', true, 'Ordinary words.', ['Old words.']], ['doc-a'], []]);
});

// Why: the page with a round that was gone for good wrote an empty round over the ordinary round another page had open.
test('a round that goes on its last day leaves the round another page has open', async (t) => {
  const { one, two, errors } = await twoPages(t); await loadNew(one);
  await one.evaluate(() => { R.ballot.rfd = 'Ordinary words.'; save(); }); await one.close();
  await Promise.all([two.waitForEvent('load'), two.evaluate(() => { const now = Date.now; Date.now = () => now() + 40 * 86400000; store.set('tabula.assignedMeets.v1', {}); asgSweep(); })]);
  await two.waitForFunction(() => typeof R !== 'undefined' && document.readyState === 'complete');
  assert.deepEqual([await two.evaluate(() => [Boolean(R.assigned), R.ballot.rfd, JSON.stringify({ ...localStorage }).includes('Old words.')]), errors], [[false, 'Ordinary words.', false], []]);
});

// Why: a page with an assigned round wrote it over the ordinary round another page had open, at any save: when the page was
// shown again and the account answered, at a sign-out, and when its clock stopped because its round was gone. The other
// round has only that one place, so its words were lost once its page closed.
test('a page with an assigned round never writes over the ordinary round of another page, and loses no words of its own', async (t) => {
  for (const how of ['shown again', 'signed out', 'clock and gone', 'typing']) {
    const { one, two, errors } = await twoPages(t); await loadNew(one);
    assert.equal(await two.evaluate(() => asgTheirs()), false, 'an empty round is no loss');
    await one.evaluate(() => { R.ballot.rfd = 'Ordinary words.'; save(); }); await one.close();
    if (how === 'typing') { await typeRfd(two, 'More words.'); await two.waitForFunction(() => JSON.stringify(store.get(ASG_DRAFTS, {})).includes('More words.')); }
    const loads = how === 'signed out' || how === 'clock and gone';
    const done = loads ? two.waitForEvent('load') : null;
    await two.evaluate((x) => {
      if (x === 'shown again') applyProfile(acctProfile);
      if (x === 'signed out') { store.set(ASG_DRAFTS, {}); R.assigned = { ...R.assigned, owner: 'an-account' }; asgSweep(); applyProfile(null); }
      if (x === 'clock and gone') { R.run = { id: '1AC', endAt: Date.now() + 480000, beeped: false, rec: false }; const now = Date.now; Date.now = () => now() + 40 * 86400000; asgSweep(); }
    }, how);
    await done;
    await two.waitForFunction(() => typeof R !== 'undefined' && document.readyState === 'complete');
    assert.equal(await two.evaluate(() => store.get(STORE, {}).ballot.rfd), 'Ordinary words.', how);
    if (!loads) { assert.equal(await two.evaluate(() => Boolean(R.assigned) && lastSave.err === ''), true, how); await two.reload(); await two.waitForFunction(() => typeof R !== 'undefined' && document.readyState === 'complete'); }
    if (how !== 'clock and gone') await two.locator('.toast', { hasText: 'The open round was put away' }).waitFor();
    const kept = await two.evaluate(() => [R.ballot.rfd, Object.values(store.get(ASG_DRAFTS, {})).map((r) => r.ballot.rfd)]);
    assert.deepEqual([kept, errors], [['Ordinary words.', how === 'clock and gone' ? [] : [how === 'typing' ? 'More words.' : 'Old words.']], []], how);
    await two.context().close();
  }
});

// Why: opening an assigned round from the list must not write over the ordinary round of another page either, nor lose the
// round it opens; and the judge's own ordinary round still goes when the judge says so.
test('an assigned round opened while another page has an ordinary round: both keep their words', async (t) => {
  const { one, two, errors } = await twoPages(t); await loadNew(one); await loadNew(two);
  await one.evaluate(() => { R.ballot.rfd = 'Ordinary words.'; save(); }); await one.close();
  await two.locator('#asg-pill').click(); await Promise.all([two.waitForEvent('load'), two.locator('#asg-card [data-asg-open="panel-0001"]').click()]);
  await two.waitForFunction(() => typeof R !== 'undefined' && document.readyState === 'complete');
  assert.deepEqual(await two.evaluate(() => [R.ballot.rfd, Object.values(store.get(ASG_DRAFTS, {})).map((r) => r.ballot.rfd)]), ['Ordinary words.', ['Old words.']]);
  // Now it is this page's own round, with words in it: the question comes, over the open list, and a tap reaches it.
  const ask = () => two.locator('#ask button', { hasText: 'Open the round' });
  await two.locator('#asg-pill').click(); await two.locator('#asg-card [data-asg-open="panel-0001"]').click();
  await two.locator('#ask button', { hasText: 'Not now' }).click(); assert.equal(await two.evaluate(() => R.ballot.rfd), 'Ordinary words.');
  await two.locator('#asg-card [data-asg-open="panel-0001"]').click(); await ask().waitFor();
  await Promise.all([two.waitForEvent('load'), ask().click()]); await roundReady(two);
  assert.deepEqual([await rfdOf(two), errors], ['panel-0001: Old words.', []]);
});

// Why: two pages showed the same empty ordinary round. The judge wrote in one and opened an assigned round in the other,
// which looked empty: the words went with no question.
test('an assigned round opened from a page that does not show the newest words of the ordinary round: the judge is asked', async (t) => {
  const { one, two, errors } = await twoPages(t); await loadNew(one); await two.reload(); await two.waitForFunction(() => typeof R !== 'undefined' && !R.assigned && document.readyState === 'complete');
  await one.evaluate(() => { R.ballot.rfd = 'Ordinary words.'; save(); });
  await two.locator('#asg-pill').click(); await two.locator('#asg-card [data-asg-open="panel-0001"]').click();
  await two.locator('#ask button', { hasText: 'Not now' }).click();
  assert.deepEqual([await two.evaluate(() => store.get(STORE, {}).ballot.rfd), errors], ['Ordinary words.', []]);
});

// Why: at a sign-out the page put the round away, and a later save of the same page took back the line that says so. And
// the line must not say "still saved here" about a round that went for good.
test('a round put away at a sign-out: the judge reads it; a round that is gone for good: no such line', async (t) => {
  for (const gone of [false, true]) {
    const { one, two, errors } = await twoPages(t); await two.close();
    await Promise.all([one.waitForEvent('load'), one.evaluate((x) => {
      if (x) { tabStore.set(ASG_PUT, 1); const now = Date.now; Date.now = () => now() + 40 * 86400000; } else R.assigned = { ...R.assigned, owner: 'an-account' };
      asgSweep(); applyProfile(null);
    }, gone)]);
    await one.waitForFunction(() => typeof R !== 'undefined' && !R.assigned && document.readyState === 'complete');
    const line = one.locator('.toast', { hasText: 'The open round was put away' });
    if (gone) { await one.waitForTimeout(400); assert.equal(await line.count(), 0); } else await line.waitFor();
    assert.deepEqual(errors, []); await one.context().close();
  }
});

// Why: while an ordinary round is open in one page, two others with the same assigned round save it with the kept ones.
// One did not hear of the other's words there, and wrote its older copy over them.
test('two pages save the same assigned round with the kept ones: the words of both stay', async (t) => {
  const { one, two, errors } = await twoPages(t); const three = await one.context().newPage(); await three.goto(server.url + '?flags=assignedRounds:on'); await roundReady(three);
  await loadNew(one); await one.evaluate(() => { R.ballot.rfd = 'Ordinary words.'; save(); });
  await typeRfd(two, 'Newer words.'); await three.waitForFunction(() => R.ballot.rfd === 'Newer words.');
  await three.evaluate(() => { R.ballot.winner = 'aff'; save(); });
  const kept = await three.evaluate(() => Object.values(store.get(ASG_DRAFTS, {})).map((r) => [r.ballot.rfd, r.ballot.winner]));
  assert.deepEqual([kept, errors], [[['Newer words.', 'aff']], []]);
});

// Why: an ordinary round with only a half typed flow entry, or only notes for the ballot, looked empty: a page with an
// assigned round wrote over it with no question. An editor that is open with nothing in it is no work.
test('a half typed flow entry, ballot notes, a ballot draft or a start time count as work; a fresh round does not', async (t) => {
  const { page, errors } = await open(t); await page.goto(server.url + '?flags=assignedRounds:on'); await page.waitForFunction(() => typeof R !== 'undefined' && document.readyState === 'complete');
  assert.equal(await page.evaluate(() => { for (const x of ['setup', 'flow', 'analysis', 'ballot', 'flow']) { try { showTab(x); } catch {} } save(); return asgHasWork(R); }), false, 'every place visited');
  await page.locator('button', { hasText: 'Just start flowing' }).click();
  await page.locator('[data-item-action="new"]:visible').first().click();
  assert.equal(await page.evaluate(() => { save(); return asgHasWork(R); }), false, 'an empty editor');
  await page.keyboard.type('Half typed claim');
  assert.equal(await page.evaluate(() => { save(); return asgHasWork(store.get(STORE, null)); }), true, 'half typed');
  const each = await page.evaluate(() => [{ ballotInput: 'Notes.' }, { ballotReview: { rfd: 'Draft.' } }, { start: '9:30' }, { flight: 'B' }, { mobileFlow: { drafts: { new: { title: 'Half typed.' } } } }].map((x) => asgHasWork({ ...freshRound(), ...x })));
  assert.deepEqual([each, errors], [[true, true, true, true, true], []]);
});

// Why: a meet address opened the list over a question. When they closed in the other order the page stayed blocked.
test('a question and then the list from a meet address: after both close the page works', async (t) => {
  const { one, two, errors } = await twoPages(t); await two.close(); await loadNew(one);
  await one.evaluate(() => { document.getElementById('new-round').click(); }); await one.locator('#ask button', { hasText: 'Cancel' }).waitFor();
  await one.evaluate(() => { location.hash = '#/meet/meet-0001'; }); await one.locator('#asg-card [data-asg-open="panel-0001"]').waitFor();
  await one.locator('#asg-card .ask-x').click(); await one.locator('#ask button', { hasText: 'Cancel' }).click();
  assert.equal(await one.evaluate(() => document.querySelectorAll('[inert]').length), 0);
  // The same, and Open is pressed while the first question waits under the list: the list closes, and that question shows.
  await one.evaluate(() => { R.ballot.rfd = 'Ordinary words.'; save(); document.getElementById('new-round').click(); }); await one.locator('#ask button', { hasText: 'Cancel' }).waitFor();
  await one.evaluate(() => openAssignedSheet()); await one.locator('#asg-card [data-asg-open="panel-0001"]').click();
  await one.locator('#asg-sheet').waitFor({ state: 'hidden' }); await one.locator('#ask button', { hasText: 'Cancel' }).click();
  assert.deepEqual([await one.evaluate(() => [document.querySelectorAll('[inert]').length, R.ballot.rfd]), errors], [[0, 'Ordinary words.'], []]);
});

const putDoc = (page, id) => page.evaluate((x) => docStore.put({ id: x, roundId: R.id, name: x + '.txt', side: 'aff', kind: 'text', data: 'Words.', addedAt: 1 }), id);
// Why: "New round (clear all)" was not true with an assigned round open. That round stays in My rounds.
test('the button for a new round says "clear all" only with an ordinary round open', async (t) => {
  const { one, two, errors } = await twoPages(t); await two.close();
  const words = () => one.locator('#new-round').textContent();
  assert.deepEqual([await one.evaluate(() => Boolean(R.assigned)), await words()], [true, 'New round']);
  await loadNew(one);
  assert.deepEqual([await words(), errors], ['New round (clear all)', []]);
});

const docIds = (page) => page.evaluate(async () => (await docStore.tx('readonly', (st) => st.getAll())).map((d) => d.id).sort());
const loadNew = async (page) => { await Promise.all([page.waitForEvent('load'), page.evaluate(() => startNewRound())]); await page.waitForFunction(() => typeof R !== 'undefined' && !R.assigned && document.readyState === 'complete'); await page.waitForTimeout(400); };

// Why: a kept round came back with its words but without its speech docs: the next page load deleted them. A page that
// loads must not delete the docs of a round open in another page either. The docs of an old round of the judge's own go, as before.
test('the docs of an assigned round stay while it is kept or open in another page', async (t) => {
  const { one, two, errors } = await twoPages(t);
  await putDoc(one, 'doc-a'); await one.evaluate(() => docStore.put({ id: 'doc-old', roundId: 'an-old-round', name: 'old.txt', addedAt: 1 }));
  await loadNew(two); assert.deepEqual(await docIds(two), ['doc-a'], 'open in page 1');
  await typeRfd(one, 'More words.'); await two.reload(); await roundReady(two); await two.waitForTimeout(400);
  assert.deepEqual(await docIds(two), ['doc-a']); await two.close();
  await loadNew(one); await one.reload(); await one.waitForTimeout(500);
  assert.deepEqual(await docIds(one), ['doc-a'], 'kept');
  await openFromList(one, 'panel-0001'); await one.waitForFunction(() => DOCS.length === 1);
  assert.deepEqual([await one.evaluate(() => DOCS.map((d) => d.id)), errors], [['doc-a'], []]);
});

// Why: a round of the other page that must be gone from the device left its docs, and they went into a backup file.
test('the docs of a round of the other page that is gone for good go, and never into a backup', async (t) => {
  for (const how of ['sweep', 'save']) {
    const { one, two, errors } = await twoPages(t);
    await loadNew(one); await loadNew(two); await openFromList(two, 'panel-0001'); // no kept copy now
    await typeRfd(two, 'Words of the other page.'); await putDoc(two, 'doc-a'); await two.close();
    await one.waitForFunction(() => asgOther);
    const docs = await one.evaluate(async (x) => {
      const all = await docStore.tx('readonly', (st) => st.getAll());
      store.set('tabula.assignedMeets.v1', { 'meet-0001': { ...(store.get('tabula.assignedMeets.v1', {})['meet-0001']), gone: ['panel-0001'] } });
      if (x === 'sweep') asgSweep(); else save();
      const noted = (store.get('tabula.assignedLost.v1', null) || []).length; // at once: no backup takes them from here on
      return [noted, asgBackupParts({ ...localStorage }, all).docs.map((d) => d.id)];
    }, how);
    await one.waitForFunction(async () => !(await docStore.tx('readonly', (st) => st.getAll())).length);
    assert.deepEqual([docs, errors], [[1, []], []], how);
    await one.context().close();
  }
});

// Why: a meet was over and then went on. A page that slept through both had new words, and this page wrote over them.
// With no meet record the meet did not go on: the round stays gone, also with new words.
test('a round that was gone and is live again: new words of the other page are kept', async (t) => {
 for (const again of [true, false]) {
  const { one, two, errors } = await twoPages(t);
  await loadNew(one); await typeRfd(two, 'Before.'); await one.waitForFunction(() => asgOther);
  await two.evaluate(() => { asgSweep = () => {}; }); // it sleeps
  await one.evaluate((live) => { const now = Date.now, was = { ...localStorage }; Date.now = () => now() + 40 * 86400000; asgSweep(); Date.now = now; if (live) for (const k of ['tabula.assignedMeets.v1', 'tabula.assignedDevice.v1']) localStorage.setItem(k, was[k]); }, again);
  await two.evaluate(() => { const now = Date.now; Date.now = () => now() + 41 * 86400000; R.ballot.rfd = 'New words.'; save(); }); await two.close();
  await one.waitForFunction(() => asgOther && asgOther.ballot.rfd === 'New words.');
  const kept = await one.evaluate(() => { save(); return Object.values(store.get(ASG_DRAFTS, {})).map((r) => r.ballot.rfd); });
  assert.deepEqual([kept, errors], [again ? ['New words.'] : [], []]);
  await one.context().close();
 }
});

// Why: a round went for good, and a page that slept wrote its old copy again. The other page kept that copy: a round that
// must leave the device came back. It is so for a round that was open, also with its meet known again, and for a kept one.
test('a round that is gone for good does not come back from the old copy of a page that slept', async (t) => {
  for (const [how, live] of [['open', true], ['kept', false]]) {
    const { one, two, errors } = await twoPages(t);
    await loadNew(one); // it puts the round with the kept ones
    if (how === 'open') { await typeRfd(two, 'Before.'); await one.waitForFunction(() => asgOther); }
    await two.evaluate(() => { asgSweep = () => {}; }); // it sleeps
    const gone = await one.evaluate((again) => { const now = Date.now, was = { ...localStorage }; Date.now = () => now() + 40 * 86400000; asgSweep(); Date.now = now; if (again) for (const k of ['tabula.assignedMeets.v1', 'tabula.assignedDevice.v1']) localStorage.setItem(k, was[k]); return Object.keys(store.get(ASG_DRAFTS, {})).length; }, live);
    assert.equal(gone, 0, how);
    await two.evaluate(() => save()); await two.close(); // no new words
    await one.waitForFunction(() => asgOther);
    const kept = await one.evaluate(() => { save(); return Object.values(store.get(ASG_DRAFTS, {})).map((r) => r.ballot.rfd); });
    assert.deepEqual([kept, errors], [[], []], how);
    await one.context().close();
  }
});

// Why: when the page cannot tell which rounds are kept (damaged storage, a script that did not load), a doc that goes is lost for good.
test('the docs of older rounds stay while the page cannot tell which rounds are kept', async (t) => {
  const { page } = await open(t);
  await page.goto(server.url + '?flags=assignedRounds:off'); await page.waitForFunction(() => typeof R !== 'undefined' && document.readyState === 'complete');
  await page.evaluate(() => docStore.put({ id: 'doc-a', roundId: 'some-round', name: 'a.txt', side: 'aff', kind: 'text', data: 'Words.', addedAt: 1 }));
  const asked = await page.evaluate(() => { const out = [asgDocRounds() instanceof Set]; asgReady = false; out.push(asgDocRounds()); asgReady = true; resetting = true; out.push(asgDocRounds()); resetting = false; localStorage.setItem('tabula.assignedDrafts.v1', '{damaged'); out.push(asgDocRounds()); return out; });
  assert.deepEqual(asked, [true, null, null, null]);
  await page.route((u) => u.pathname.endsWith('/js/assigned.js'), (route) => route.abort());
  await page.reload(); await page.waitForTimeout(500);
  assert.deepEqual(await docIds(page), ['doc-a']);
});

// Why: page 2 used prep time while page 1 slept. Page 1 took the words but put its old clock back.
test('a page that slept takes the clock of the other page too', async (t) => {
  const { one, two, errors } = await twoPages(t);
  await one.evaluate(() => { window.__deaf = true; });
  const id = await two.evaluate(() => { const c = L.prepClocks(FMT())[0].id; R.prepLeft[c] = 30; saveClocks(); return c; });
  await wake(one); await one.evaluate(() => save());
  assert.deepEqual([await one.evaluate((c) => [R.prepLeft[c], store.get(STORE, {}).prepLeft[c]], id)], [[30, 30]]);
  // The same when page 2 went on to another round meanwhile: the round is with the kept ones then.
  await one.evaluate(() => { window.__deaf = true; });
  await two.evaluate((c) => { R.prepLeft[c] = 20; saveClocks(); }, id); await openFromList(two, 'panel-0002');
  await wake(one);
  assert.deepEqual([await one.evaluate((c) => R.prepLeft[c], id), errors], [20, []]);
});

// Why: the session changed while the page was closed. The round was put away at the next start, and nothing said why.
test('a round put away at the start of the page: the judge reads that too', async (t) => {
  const { one, two, errors } = await twoPages(t); await two.close();
  await one.evaluate(() => { const d = store.get(STORE, null); d.assigned.owner = 'd:someone-else'; store.set(STORE, d); });
  await one.reload();
  await one.locator('.toast', { hasText: 'The open round was put away' }).waitFor();
  assert.deepEqual(errors, []);
});

// Why: a judge restored a backup in a page with an ordinary round. The assigned round of the other page was gone.
test('a restore keeps the round another page has open', async (t) => {
  const { one, two, errors } = await twoPages(t);
  await Promise.all([one.waitForEvent('load'), one.evaluate(() => startNewRound())]); await one.waitForFunction(() => typeof R !== 'undefined' && !R.assigned && document.readyState === 'complete');
  await typeRfd(two, 'Newer words.'); await two.close();
  const kept = await one.evaluate(() => { resetting = restoring = true; asgRestoreParts({}, [], []); return Object.values(store.get(ASG_DRAFTS, {})).map((r) => r.ballot.rfd); });
  assert.deepEqual([kept, errors], [['Newer words.'], []]);
});

// Why: with no free storage the round could not be kept, and the page said that it is still saved.
test('a round put away that could not be kept: the page does not say that it is saved', async (t) => {
  const { one, two, errors } = await twoPages(t); await two.close();
  const said = await one.evaluate(() => { const real = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === ASG_DRAFTS) throw new DOMException('full', 'QuotaExceededError'); return real.call(this, k, v); }; R.assigned = { ...R.assigned, owner: 'd:someone-else' }; asgSweep(); return tabStore.get(ASG_PUT, null); });
  assert.deepEqual([said, errors], [null, []]);
});

// Why: the link of a round open in page 1 ended, and the judge went on in page 2 with the new link. Then they opened the
// round in page 1 from My rounds: an older copy, or an empty round, took the place of the newer words.
test('a round that is open in another page opens here with its newest words', async (t) => {
  const s = newLinkServer(), { page: one, calls, errors } = await open(t, { over: s.over }); s.calls = calls;
  await one.goto(server.url + '?flags=assignedRounds:on' + LINK); await accept(one); await openPanel(one, 'panel-0001'); await typeRfd(one, 'Old words.');
  s.dead = true; s.over.myrounds = s.rounds;
  const two = await one.context().newPage(); two.setDefaultTimeout(10000);
  await two.goto(server.url + '?flags=assignedRounds:on#/meet/meet-0001/link/' + 'M'.repeat(40));
  await two.locator('#asg-card [data-asg="continue"]').click(); await two.locator('#asg-card [data-asg-open="panel-0001"]').waitFor(); await two.locator('#asg-card .ask-x').click();
  await typeRfd(two, 'Newer words.');
  await one.waitForFunction(() => typeof R !== 'undefined' && !R.assigned && document.readyState === 'complete');
  await one.locator('#asg-pill').click(); await openPanel(one, 'panel-0001');
  assert.equal(await rfdOf(one), 'panel-0001: Newer words.');
  await two.close(); await one.reload(); await roundReady(one);
  assert.equal(await rfdOf(one), 'panel-0001: Newer words.');
  assert.deepEqual(errors, []);
});

// Why: the two pages share one place for the open round. When page 1 opened or started another round, page 2's round lost
// its only copy as soon as page 2 closed.
test('another round opened or started in one page keeps the round of the other page', async (t) => {
  for (const how of ['open', 'new round']) {
    const { page: one, errors } = await open(t, { over: { myrounds: () => TWO } });
    await one.goto(server.url + '?flags=assignedRounds:on' + LINK); await one.locator('#asg-card [data-asg="continue"]').click(); await one.locator('#asg-card [data-asg="accept"]').click(); await one.locator('#asg-card [data-asg-open="panel-0001"]').waitFor();
    const two = await one.context().newPage(); two.setDefaultTimeout(10000); await two.goto(server.url + '?flags=assignedRounds:on'); await two.locator('#asg-pill').click(); await openPanel(two, 'panel-0002');
    await typeRfd(two, 'Words of round 9.');
    if (how === 'open') await openPanel(one, 'panel-0001'); else await Promise.all([one.waitForEvent('load'), one.evaluate(() => startNewRound())]);
    await two.close();
    await one.waitForFunction(() => typeof R !== 'undefined' && document.getElementById('asg-pill') && document.readyState === 'complete');
    await one.locator('#asg-pill').click(); await openPanel(one, 'panel-0002');
    assert.equal(await rfdOf(one), 'panel-0002: Words of round 9.', how);
    assert.deepEqual(errors, []);
    await one.context().close();
  }
});

// Why: another judge's link in page 2 ended the round that was open in page 1. The page loaded itself again with a new
// round, and nothing said why.
test('a round put away by another page: the judge reads that it is put away, once', async (t) => {
  let n = 0;
  const { page: one, errors } = await open(t, { over: { device: () => ({ status: 200, body: { device_token: n++ ? NEW_DEVICE : DEVICE, row_mark: 'row-mark-000' + n } }) } });
  await one.goto(server.url + '?flags=assignedRounds:on' + LINK); await accept(one); await openPanel(one, 'panel-0001'); await typeRfd(one, 'Old words.');
  const two = await one.context().newPage(); two.setDefaultTimeout(10000);
  await two.goto(server.url + '?flags=assignedRounds:on#/meet/meet-0001/link/' + 'M'.repeat(40));
  await two.locator('#asg-card [data-asg="continue"]').click();
  await one.waitForFunction(() => typeof R !== 'undefined' && !R.assigned && document.readyState === 'complete');
  const line = one.locator('.toast', { hasText: 'The open round was put away' });
  await line.waitFor(); await one.reload(); await one.waitForFunction(() => typeof R !== 'undefined' && document.readyState === 'complete'); await one.waitForTimeout(200);
  assert.deepEqual([await line.count(), errors], [0, []]);
});

// Why: a page that was still loading heard that another page had saved the same round. The code that takes it over was not
// all there yet: an error. Taken too late, it is no better: this page's old clock was saved as the newest, and a paused
// clock ran again in both pages.
test('another page saves the round while this page loads: this page takes it before its own clocks start', async (t) => {
  for (const how of ['time left', 'pause']) {
    const { page: one, errors } = await open(t);
    await one.goto(server.url + '?flags=assignedRounds:off'); await one.waitForFunction(() => typeof R !== 'undefined' && document.readyState === 'complete');
    await one.evaluate((x) => { if (x === 'pause') R.run = { id: '1AC', endAt: Date.now() + 480000, beeped: false, rec: false }; saveClocks(); }, how);
    const two = await one.context().newPage(); two.on('pageerror', (e) => errors.push(e.message));
    let free; const gate = new Promise((r) => { free = r; });
    await two.route((u) => u.pathname.endsWith('/js/judging.js'), async (route) => { await gate; await route.fallback(); }, { times: 1 });
    await two.goto(server.url, { waitUntil: 'commit' });
    await two.waitForFunction(() => typeof takeClock === 'function' && typeof R !== 'undefined');
    await two.evaluate(() => { window.__heard = new Promise((r) => addEventListener('storage', () => setTimeout(r, 0))); });
    await one.evaluate(() => { R.run = null; R.timeLeft = { '1AC': 77 }; saveClocks(); });
    await two.evaluate(() => window.__heard); free();
    await two.waitForFunction(() => document.readyState === 'complete'); await two.waitForTimeout(200);
    const clock = (p) => p.evaluate(() => [R.run, R.timeLeft['1AC'], store.get(STORE, {}).run, store.get(STORE, {}).timeLeft['1AC']]);
    assert.deepEqual([await clock(one), await clock(two), errors], [[null, 77, null, 77], [null, 77, null, 77], []], how);
    await one.context().close();
  }
});

// Why: opening an assigned round loads the page. A tap in its first moment gave an error, and the tap was lost.
test('a tap before the page is ready waits, and then works', async (t) => {
  const { page, errors } = await open(t);
  await page.goto(server.url + '?flags=assignedRounds:on');
  await page.waitForFunction(() => document.readyState === 'complete');
  for (const file of ['js/clock.js', 'js/assigned.js']) {
    let free; const gate = new Promise((r) => { free = r; });
    await page.route((u) => u.pathname.endsWith('/' + file), async (route) => { await gate; await route.fallback(); }, { times: 1 });
    await page.goto(server.url + '?flags=assignedRounds:on&again=' + file, { waitUntil: 'commit' });
    await page.locator('#nav [data-tab="decide"]').waitFor();
    await page.evaluate(() => document.querySelector('#nav [data-tab="decide"]').click());
    free();
    await page.waitForFunction(() => document.readyState === 'complete' && document.body.dataset.place === 'decide');
    assert.deepEqual(errors, [], file);
  }
});

// Why: the message of a ballot that waits for a statement stayed over the page of a new link opened in the same page.
test('a new link opened in the page: the statement message does not cover its page', async (t) => {
  const { page, errors } = await open(t, { ballot: () => ({ status: 403, body: { error: 'statement_required', statement: { version: 'test-2', text: 'New statement.' } } }) });
  await page.goto(server.url + '?flags=assignedRounds:on' + LINK); await accept(page); await openPanel(page, 'panel-0001');
  await page.evaluate(() => { R.ballot = { ...R.ballot, winner: 'aff', pts: { Aff: 28.5, Neg: 28 }, rfd: 'Aff won the framework.' }; save(); showTab('ballot'); });
  await page.locator('#asg-submit').click();
  const toast = page.locator('.toast', { hasText: 'accept the statement' }); await toast.waitFor();
  await page.evaluate(() => { location.hash = '#/meet/meet-0001/link/' + 'M'.repeat(40); });
  await page.locator('#asg-card [data-asg="continue"]').waitFor();
  assert.equal(await toast.count(), 0);
  await page.locator('#asg-card .ask-x').click(); await toast.waitFor(); // it still waits
  assert.deepEqual(errors, []);
});

// Why: the first dark button under the ballot was Print, Submit was small and second, and the bar covered the reason. After
// a send the button said "Send the fix" though nothing had changed, and the way to the next round was not there.
test('the bar under an assigned ballot: one Submit and one line, then "Ballot sent" and the next round; Print and Copy in the menu', async (t) => {
  const { page, errors } = await open(t, { viewport: { width: 390, height: 844 } });
  await openAndFill(page);
  await page.evaluate(() => { R.ballot.winner = ''; save(); showTab('ballot'); });
  const bar = page.locator('.ballot-bar'), buttons = () => bar.locator('button:visible').allInnerTexts(), line = page.locator('#asg-line');
  assert.deepEqual(await buttons(), ['Submit to organizer']);
  assert.equal(await line.innerText(), 'Still needed: winner.');
  const reason = await page.locator('#b-rfd').inputValue();
  await page.locator('#b-rfd').fill(''); await line.getByText('Still needed: winner, reason.').waitFor();
  await page.locator('#b-rfd').fill(reason);
  const wide = await bar.evaluate((b) => [b.querySelector('#asg-submit').getBoundingClientRect().width / b.clientWidth, b.getBoundingClientRect().height]);
  assert.ok(wide[0] > 0.9 && wide[1] < 110, String(wide));
  await page.locator('#asg-more').click();
  assert.deepEqual(await page.getByRole('menuitem').allInnerTexts(), ['Print / PDF', 'Copy']);
  await page.keyboard.press('Escape');
  await page.evaluate(() => { R.ballot.pts = { Aff: 27, Neg: 28 }; save(); showTab('ballot'); });
  await page.locator('.win-card.neg').click();
  await page.waitForFunction(() => document.getElementById('asg-line').textContent === '');
  await page.locator('#asg-submit').click(); await line.getByText(RECEIVED).waitFor();
  assert.deepEqual(await buttons(), ['Next round', 'Change the ballot']);
  await page.locator('#asg-sent', { hasText: 'Ballot sent' }).waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.id), 'asg-go-next', 'the focus goes on');
  await page.locator('#asg-change').click();
  // CHANGED: the focus goes to the title, because an arrow key on the picked winner picks the other side. Old line:
  // assert.deepEqual(await page.evaluate(() => [document.activeElement.name, document.activeElement.checked, document.activeElement.value]), ['winner', true, 'neg'], 'the winner that was picked, so a key never flips it');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'ballot-title');
  assert.deepEqual(await buttons(), ['Next round', 'Change the ballot'], 'nothing changed yet');
  await page.locator('#b-rfd').fill('Another reason.');
  await line.getByText('Changes not sent.').waitFor();
  assert.deepEqual(await buttons(), ['Send the fix']);
  await page.locator('#b-rfd').fill('Kept on the device.'); // as it was sent
  await line.getByText(RECEIVED).waitFor();
  await page.locator('#asg-go-next').click();
  await page.locator('#asg-card .asg-next', { hasText: 'Round 4' }).waitFor();
  // An own round keeps its bar.
  await page.locator('#asg-card .ask-x').click();
  await page.evaluate(() => { R = { ...R, assigned: undefined }; renderAssigned(); renderBallotCheck(true); });
  assert.deepEqual([await page.locator('#print-btn').isVisible(), await page.locator('#copy-btn').isVisible(), await page.locator('#b-save').isVisible(), await page.locator('#asg-more, #asg-line, #asg-sent, .asg-place').count()], [true, true, true, 0]);
  assert.deepEqual(errors, []);
});

// Why: "Change the ballot" put the focus on the winner. One arrow key to scroll picked the other side, no message said so,
// and "Send the fix" sent the wrong winner.
test('after "Change the ballot" the arrow keys, Space and the wheel change no winner and no points, and the fix has them', async (t) => {
  let sent = null;
  const { page, errors } = await open(t, { ballot: (body) => { sent = body; return { status: 200, body: { state: 'submitted', ballot_id: 'b-1' } }; } });
  await openAndFill(page);
  await page.evaluate(() => { R.ballot.winner = 'aff'; R.ballot.pts = { Aff: 28.5, Neg: 28.5 }; save(); showTab('ballot'); });
  await page.locator('#asg-submit').click(); await page.locator('#asg-line').getByText(RECEIVED).waitFor();
  const first = JSON.stringify(sent);
  await page.locator('#asg-change').click();
  const same = async (why) => assert.deepEqual(await page.evaluate(() => [R.ballot.winner, R.ballot.pts, document.querySelector('input[name="winner"]:checked').value]), ['aff', { Aff: 28.5, Neg: 28.5 }, 'aff'], why);
  for (const key of ['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft', 'Space', 'n', 'a', 'Home', 'End', 'PageDown']) { await page.keyboard.press(key); await same(key); } // after each: a second arrow key goes back
  await page.mouse.move(640, 400); await page.mouse.wheel(0, 300); await page.waitForTimeout(200); await same('the wheel');
  await page.locator('#b-rfd').fill('More words.'); await page.locator('#asg-submit').click();
  await page.waitForFunction(() => Object.values(asgOutbox.items())[0].receipt?.rev === 2);
  assert.equal(JSON.stringify(sent).includes('More words.'), true);
  const all = JSON.parse(first), rest = ({ reason, rfd, ...x }) => x; // all but the reason is as in the first ballot
  assert.deepEqual(rest(sent.payload), rest(all.payload)); assert.match(JSON.stringify(all.payload), /"winner":/);
  assert.deepEqual(errors, []);
});

// Why: the room was small grey text in the list and stood nowhere on the flow or the ballot. A judge in a hurry needs it
// first, and the right one when the organiser moved the round.
test('My rounds: the next round is a card with its room; the room is on the flow and the ballot, also after a move', async (t) => {
  let body = ROUNDS;
  const { page, errors } = await open(t, { viewport: { width: 320, height: 700 }, over: { myrounds: () => ({ status: 200, body }) } });
  await page.goto(server.url + '?flags=assignedRounds:on' + LINK); await accept(page);
  const card = page.locator('#asg-card');
  await card.locator('.asg-next').waitFor();
  assert.deepEqual([await card.locator('.asg-next').count(), await card.locator('.asg-next .asg-room').innerText(), await card.locator('.asg-row:not(.asg-next)').count()], [1, 'Room B-114', 1]);
  assert.ok(await card.locator('.asg-next').evaluate((el) => parseFloat(getComputedStyle(el.querySelector('.asg-room')).fontSize) >= 28 && el.querySelector('button').getBoundingClientRect().width > el.clientWidth * 0.8));
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.equal(await page.locator('#asg-paste').count(), 0);
  await card.getByRole('button', { name: 'Another link' }).click();
  assert.equal(await page.evaluate(() => document.activeElement.id), 'asg-paste');
  await card.getByRole('button', { name: 'Check in' }).click();
  await card.locator('[data-asg-note]', { hasText: 'You are checked in.' }).waitFor();
  assert.equal(await card.getByRole('button', { name: 'Check in' }).count(), 0, 'done: the button goes');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'asg-title', 'the focus stays in the dialog');
  await Promise.all([page.waitForEvent('load'), card.locator('[data-asg-open="panel-0001"]').click()]);
  await page.locator('#asg-place-flow', { hasText: 'Round 3 · Room B-114 · AB12 vs CD34' }).waitFor();
  body = { ...ROUNDS, rounds: [{ ...ROUNDS.rounds[0], room: 'Library' }, ROUNDS.rounds[1]] }; // the same version
  await page.locator('#asg-pill').click(); await card.locator('.asg-room', { hasText: 'Library' }).waitFor(); await card.locator('.ask-x').click();
  await page.locator('#asg-place-flow', { hasText: 'Room Library' }).waitFor();
  await page.evaluate(() => showTab('ballot')); await page.locator('#asg-place-ballot', { hasText: 'Room Library' }).waitFor();
  await page.reload(); await page.waitForFunction(() => typeof R !== 'undefined' && R.assigned);
  assert.equal(await page.evaluate(() => R.room), 'Library');
  assert.deepEqual(errors, []);
});

// Why: a round held in two parts has a long name. On a small phone it must not push the room or Open off the screen.
test('a round name of 34 letters fits at 320 px: the card, the thin row and the open round', async (t) => {
  const long = (r, i) => ({ ...r, round: 'Quarterfinal Round 2, flight ' + (i + 1) + ' (B)' });
  const { page, errors } = await open(t, { viewport: { width: 320, height: 700 }, over: { myrounds: () => ({ status: 200, body: { ...ROUNDS, rounds: ROUNDS.rounds.map(long) } }) } });
  await page.goto(server.url + '?flags=assignedRounds:on' + LINK); await accept(page);
  await page.locator('.asg-next').waitFor();
  const fits = async (sel) => { for (const b of await page.locator(sel).evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return [r.width > 0, r.left >= 0, r.right <= innerWidth, el.scrollWidth <= el.clientWidth + 1]; }))) assert.deepEqual(b, [true, true, true, true], sel); };
  await fits('.asg-row'); await fits('.asg-row button');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '-long-list.png' });
  await Promise.all([page.waitForEvent('load'), page.locator('[data-asg-open="panel-0001"]').click()]);
  await page.locator('#asg-place-flow', { hasText: 'flight 1 (B) · Room B-114' }).waitFor(); await fits('#asg-place-flow');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '-long-open.png' });
  assert.deepEqual(errors, []);
});

// Why: the organiser changed a round after its ballot went, and the app still said "Ballot sent" and led on to the next round.
test('a round changed after the send: not "Ballot sent", first in My rounds, and it opens with the new teams', async (t) => {
  let body = ROUNDS;
  const { page, calls, errors } = await open(t, { over: { myrounds: () => ({ status: 200, body }) } });
  await openAndFill(page, 'Kept words.'); await page.evaluate(() => showTab('ballot'));
  await page.locator('#asg-submit').click(); await page.locator('#asg-line', { hasText: RECEIVED }).waitFor();
  body = { ...ROUNDS, rounds: [{ ...ROUNDS.rounds[0], panel_version: 2, sides: { aff: { code: 'ZZ99' }, neg: { code: 'CD34' } } }, ROUNDS.rounds[1]] };
  await page.locator('#asg-go-next').click();
  const next = page.locator('#asg-card .asg-next');
  await next.getByText('ZZ99 vs CD34').waitFor(); assert.equal(await next.locator('[data-asg-status="submitted"]').count(), 0);
  await page.locator('#asg-card .ask-x').click();
  await page.locator('#asg-line', { hasText: 'The organizer changed this round after you sent. Open it again from My rounds.' }).waitFor();
  assert.deepEqual(await page.locator('.ballot-bar button:visible').allInnerTexts(), ['My rounds']);
  assert.equal(await page.locator('#asg-sent').isVisible(), false);
  await page.locator('#asg-go-next').click();
  await Promise.all([page.waitForEvent('load'), next.locator('[data-asg-open="panel-0001"]').click()]);
  await page.waitForFunction(() => typeof R !== 'undefined' && R.assigned && R.aff.team === 'ZZ99');
  assert.equal(await page.evaluate(() => R.ballot.rfd), 'Kept words.');
  await page.evaluate(() => { R.ballot = { ...R.ballot, winner: 'aff', pts: { Aff: 28, Neg: 27 } }; save(); showTab('ballot'); });
  await page.locator('#asg-submit', { hasText: 'Send the fix' }).click(); await page.locator('#asg-sent').waitFor();
  assert.equal(calls.filter((c) => c.path.endsWith('/ballots')).at(-1).body.panel_version, 2);
  assert.deepEqual(errors, []);
});

// Why: a page with an older list wrote the old room over the new one, and the judge would go to the wrong room.
test('two pages: the one with the older list never puts the old room back', async (t) => {
  let body = ROUNDS;
  const { page, errors } = await open(t, { over: { myrounds: () => ({ status: 200, body }) } });
  await openAndFill(page, 'Kept words.');
  await page.locator('#asg-pill').click(); await page.locator('#asg-card .asg-row').first().waitFor(); await page.locator('#asg-card .ask-x').click(); // this page's list: B-114
  body = { ...ROUNDS, rounds: [{ ...ROUNDS.rounds[0], room: 'Library' }, ROUNDS.rounds[1]] };
  const b = await page.context().newPage(); await b.goto(page.url());
  await b.waitForFunction(() => typeof R !== 'undefined' && R.assigned);
  await b.locator('#asg-pill').click(); await b.locator('#asg-card .asg-room', { hasText: 'Library' }).waitFor(); await b.locator('#asg-card .ask-x').click();
  await b.waitForFunction(() => R.room === 'Library');
  await b.evaluate(() => { R.ballot = { ...R.ballot, winner: 'aff', pts: { Aff: 28, Neg: 27 } }; save(); showTab('ballot'); });
  await b.locator('#asg-submit').click(); await b.locator('#asg-line', { hasText: RECEIVED }).waitFor();
  await page.waitForTimeout(800); // the other page hears of the send
  await b.reload(); await b.waitForFunction(() => typeof R !== 'undefined' && R.assigned);
  assert.deepEqual([await b.evaluate(() => R.room), await b.evaluate(() => JSON.parse(localStorage.getItem(STORE)).room)], ['Library', 'Library']);
  assert.deepEqual(errors, []);
});

// Why: a judge who is free to go at one meet had no field for the link of the next one; in the home-screen app that is the only way in.
test('free to go with an empty list still offers "Another link", and nothing else', async (t) => {
  const { page, errors } = await open(t, { viewport: { width: 390, height: 844 }, over: { myrounds: () => ({ status: 200, body: { ...ROUNDS, rounds: [], free_to_go: true } }) } });
  await page.goto(server.url + '?flags=assignedRounds:on' + LINK); await accept(page);
  await page.locator('.asg-free').waitFor();
  assert.deepEqual(await page.locator('#asg-body button').allInnerTexts(), ['Another link']);
  await page.locator('#asg-body').getByRole('button', { name: 'Another link' }).click();
  assert.equal(await page.evaluate(() => document.activeElement.id), 'asg-paste');
  assert.deepEqual(errors, []);
});

// Why: the version of a round goes up at every change, also of the room, the time or another judge. A judge whose ballot is in
// must not be asked again for nothing, must see the new room, and must be asked when the teams are others.
test('after the send: a new room, flight or judge keeps "Ballot sent"; turned sides and another team do not; an undone change does', async (t) => {
  let body = ROUNDS;
  const { page, calls, errors } = await open(t, { over: { myrounds: () => ({ status: 200, body }) } });
  await openAndFill(page, 'Kept words.'); await page.evaluate(() => showTab('ballot'));
  await page.locator('#asg-submit').click(); await page.locator('#asg-sent').waitFor();
  const first = ROUNDS.rounds[0], sides = (aff, neg) => ({ aff: { code: aff }, neg: { code: neg } });
  const show = async (version, more) => {
    body = { ...ROUNDS, rounds: [{ ...first, panel_version: version, ...more }, ROUNDS.rounds[1]] };
    const n = calls.filter((c) => c.path.endsWith('/my-rounds')).length;
    await page.locator('#asg-pill').click(); await page.waitForFunction(() => asgClient.rounds() && !asgClient.busy());
    assert.ok(calls.filter((c) => c.path.endsWith('/my-rounds')).length > n);
    const next = await page.locator('#asg-card .asg-next').getAttribute('data-asg-row');
    await page.locator('#asg-card .ask-x').click();
    return [next, await page.locator('#asg-sent').isVisible(), await page.locator('#asg-place-ballot').count() ? await page.locator('#asg-place-ballot').innerText() : ''];
  };
  assert.deepEqual(await show(2, { room: 'Library' }), ['panel-0002', true, 'Room Library'], 'the room');
  assert.deepEqual(await show(3, { round: 'Round 3, flight 2', start: first.start + 60000 }), ['panel-0002', true, 'Room B-114'], 'the flight');
  assert.equal(await page.locator('#ballot-title').textContent(), 'Ballot · Round 3, flight 2');
  assert.deepEqual(await show(4, { judges: 2 }), ['panel-0002', true, 'Room B-114'], 'a second judge');
  assert.deepEqual(await show(5, { sides: sides('CD34', 'AB12') }), ['panel-0001', false, 'Room B-114'], 'the sides are turned');
  await page.locator('#asg-line', { hasText: 'The organizer changed this round after you sent.' }).waitFor();
  assert.deepEqual(await show(6, { sides: sides('AB12', 'ZZ99'), room: 'Gym' }), ['panel-0001', false, 'Room Gym'], 'another team, and where it is now');
  assert.deepEqual(await show(1, {}), ['panel-0002', true, 'Room B-114'], 'undone: the first version is back');
  assert.deepEqual([calls.filter((c) => c.path.endsWith('/ballots')).length, await page.evaluate(() => [R.ballot.rfd, R.ballot.winner !== '', Boolean(R.assigned.changed)]), errors], [1, ['Kept words.', true, false], []]);
});

// Why: only the room changed before the send, and the judge had to open the round again and check it. And a judge walked to
// a room the organiser had taken away.
test('before the send: a new room is taken with no question and the ballot goes; a room taken away goes from the screen', async (t) => {
  let version = 1, room = 'B-114';
  const { page, calls, errors } = await open(t, { over: { myrounds: () => ({ status: 200, body: { ...ROUNDS, rounds: [{ ...ROUNDS.rounds[0], panel_version: version, room }, ROUNDS.rounds[1]] } }) },
    ballot: () => (calls.filter((c) => c.path.endsWith('/ballots')).at(-1).body.panel_version === version ? { status: 200, body: { state: 'submitted', ballot_id: 'b-1' } } : { status: 409, body: { error: 'panel_changed' } }) });
  await openAndFill(page, 'Kept words.'); await page.evaluate(() => showTab('ballot'));
  // An Undo, an open box or a file that loads holds the round object: a new room must not make another one.
  await page.evaluate(() => { window.__r = R; R.aff.d1 = 'Typed name'; save(); });
  version = 2; room = 'Library'; // the page does not know it yet
  await page.locator('#asg-submit').click(); await page.locator('#asg-sent').waitFor();
  assert.deepEqual(calls.filter((c) => c.path.endsWith('/ballots')).map((c) => [c.body.rev, c.body.panel_version, c.body.payload.rfd]), [[1, 1, 'Kept words.'], [2, 2, 'Kept words.']]);
  await page.locator('#asg-place-ballot', { hasText: 'Room Library' }).waitFor();
  assert.deepEqual(await page.evaluate(() => [R === window.__r, R.aff.d1]), [true, 'Typed name']);
  version = 3; room = '';
  await page.locator('#asg-pill').click(); await page.waitForFunction(() => asgClient.rounds() && !asgClient.busy() && R.room === ''); await page.locator('#asg-card .ask-x').click();
  assert.deepEqual([await page.locator('#asg-place-ballot').count(), await page.locator('#asg-sent').isVisible()], [0, true]);
  await page.evaluate(() => showTab('flow'));
  assert.equal(await page.locator('#asg-place-flow').innerText(), 'Round 3 · AB12 vs CD34');
  await page.reload(); await page.waitForFunction(() => typeof R !== 'undefined' && R.assigned);
  assert.equal(await page.evaluate(() => R.room), '');
  assert.deepEqual(errors, []);
});

// Why: the list could not be read after a refusal, the judge opened the round again, and then its ballot went by itself: the
// page still asked to check it and to send a fix.
test('a ballot that went again by itself after the judge opened the round says "Ballot sent"', async (t) => {
  let version = 1;
  const { page, calls, errors } = await open(t, { over: { myrounds: () => ({ status: 200, body: { ...ROUNDS, rounds: [{ ...ROUNDS.rounds[0], panel_version: version }, ROUNDS.rounds[1]] } }) },
    ballot: () => (calls.filter((c) => c.path.endsWith('/ballots')).at(-1).body.panel_version === version ? { status: 200, body: { state: 'submitted', ballot_id: 'b-1' } } : { status: 409, body: { error: 'panel_changed' } }) });
  await openAndFill(page, 'Kept words.'); await page.evaluate(() => showTab('ballot'));
  await page.evaluate(() => { R.assigned = { ...R.assigned, changed: true }; save(); });
  version = 2; await page.locator('#asg-submit').click();
  await page.locator('#asg-sent').waitFor();
  await page.evaluate(() => { R.assigned = { ...R.assigned, changed: true }; save(); renderAssigned(); }); // opened again from the old list while the refusal stood
  assert.equal(await page.locator('#asg-sent').isVisible(), true); assert.equal(await page.locator('#asg-submit').isVisible(), false);
  assert.deepEqual(errors, []);
});

// Why: the organiser changed a team, the judge opened the round (that clears the winner and the points), and the change was
// undone. The first ballot counts, but the page was empty and asked for it again; a new send could have dropped a comment.
test('a change that is undone after the judge opened it: opening the round shows the ballot that went', async (t) => {
  let body = ROUNDS;
  const { page, calls, errors } = await open(t, { over: { myrounds: () => ({ status: 200, body }) } });
  await openAndFill(page, 'Kept words.'); await page.evaluate(() => { R.ballot = { ...R.ballot, affFb: 'For aff.', negFb: 'For neg.' }; save(); showTab('ballot'); });
  const was = await page.evaluate(() => JSON.stringify(L.assignedPayload(R, FMT()).payload));
  await page.locator('#asg-submit').click(); await page.locator('#asg-sent').waitFor();
  const reopen = async () => { await page.locator('#asg-pill').click(); await page.waitForFunction(() => asgClient.rounds() && !asgClient.busy()); await Promise.all([page.waitForEvent('load'), page.locator('[data-asg-open="panel-0001"]').click()]); await page.waitForFunction(() => typeof R !== 'undefined' && R.assigned && document.getElementById('asg-line')); };
  body = { ...ROUNDS, rounds: [{ ...ROUNDS.rounds[0], panel_version: 2, sides: { aff: { code: 'AB12' }, neg: { code: 'ZZ99' } } }, ROUNDS.rounds[1]] };
  await reopen(); assert.deepEqual(await page.evaluate(() => [R.neg.team, R.ballot.winner, R.ballot.negFb]), ['ZZ99', '', '']);
  body = ROUNDS;
  await reopen(); await page.evaluate(() => showTab('ballot')); await page.locator('#asg-sent').waitFor();
  assert.equal(await page.evaluate(() => JSON.stringify(L.assignedPayload(R, FMT()).payload)), was);
  // Words written for the other team stay (they are the judge's), and then the page says to check it.
  body = { ...ROUNDS, rounds: [{ ...ROUNDS.rounds[0], panel_version: 2, sides: { aff: { code: 'AB12' }, neg: { code: 'ZZ99' } } }, ROUNDS.rounds[1]] };
  await reopen(); await page.evaluate(() => { R.ballot = { ...R.ballot, rfd: 'About ZZ99.' }; save(); });
  body = ROUNDS; await reopen(); await page.evaluate(() => showTab('ballot'));
  await page.locator('#asg-line', { hasText: 'Check it before you send.' }).waitFor();
  assert.deepEqual(await page.evaluate(() => [R.ballot.rfd, R.ballot.negFb]), ['About ZZ99.', 'For neg.']);
  assert.deepEqual([calls.filter((c) => c.path.endsWith('/ballots')).length, errors], [1, []]);
});

// Why: the ballot that goes again after an undone change can still be on its way when the judge opens the round. The page
// stayed empty for good, also after the organiser had the ballot.
test('a change that is undone while the ballot is still on its way: opening the round shows that ballot', async (t) => {
  let body = ROUNDS, answer = { status: 409, body: { error: 'panel_changed' } };
  const { page, errors } = await open(t, { over: { myrounds: () => ({ status: 200, body }) }, ballot: () => answer });
  await openAndFill(page, 'Kept words.'); await page.evaluate(() => { R.ballot = { ...R.ballot, negFb: 'For neg.' }; save(); showTab('ballot'); });
  const was = await page.evaluate(() => JSON.stringify(L.assignedPayload(R, FMT()).payload));
  body = { ...ROUNDS, rounds: [{ ...ROUNDS.rounds[0], panel_version: 2, sides: { aff: { code: 'AB12' }, neg: { code: 'ZZ99' } } }, ROUNDS.rounds[1]] };
  await page.locator('#asg-submit').click(); await page.waitForFunction(() => asgClient.refusedChanged(asgMeet(), 'panel-0001') && !asgClient.busy());
  const reopen = async () => { await page.locator('#asg-pill').click(); await page.waitForFunction(() => asgClient.rounds() && !asgClient.busy()); await Promise.all([page.waitForEvent('load'), page.locator('[data-asg-open="panel-0001"]').click()]); await page.waitForFunction(() => typeof R !== 'undefined' && R.assigned && document.getElementById('asg-line')); };
  await reopen(); assert.equal(await page.evaluate(() => R.ballot.winner), '');
  body = ROUNDS; answer = { status: 503, body: {} };
  await reopen();
  assert.deepEqual(await page.evaluate(() => [JSON.stringify(L.assignedPayload(R, FMT()).payload), Boolean(R.assigned.changed), asgClient.itemOf(asgMeet(), 'panel-0001').status]), [was, false, 'waiting']);
  assert.deepEqual(errors, []);
});

// Why: "Pick the winner first." lay over Submit and over "Still needed", so the judge could not read what was missing.
test('a message never covers Submit or the line below it, at any width, at the top and the end of the ballot', async (t) => {
  for (const [width, height] of [[320, 640], [390, 844], [1280, 800]]) {
    const { page, errors } = await open(t, { viewport: { width, height } });
    await openAndFill(page, '');
    await page.evaluate(() => { R.ballot.winner = ''; save(); showTab('ballot'); });
    await page.locator('#asg-submit').click(); await page.locator('.toast.is-error', { hasText: 'Pick the winner first.' }).waitFor();
    for (const end of [false, true]) {
      await page.evaluate((e) => scrollTo(0, e ? document.documentElement.scrollHeight : 0), end); await page.waitForTimeout(100);
      const [toast, bar] = await page.evaluate(() => ['.toast', '.ballot-bar'].map((q) => { const r = document.querySelector(q).getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; }));
      assert.ok(toast.bottom <= bar.top || toast.top >= bar.bottom, `${width} ${end}: ${JSON.stringify([toast, bar])}`);
      assert.ok(toast.top >= 0 && toast.bottom <= height);
    }
    await page.evaluate(() => showTab('flow')); await page.waitForFunction(() => document.documentElement.style.getPropertyValue('--asg-bar-h') === '0px'); // back to its usual place
    assert.deepEqual(errors, []);
  }
});

// Why: a box that closed above the bar moved the bar with no scroll, and the message lay over Submit again; in a tall window
// the message jumped to the middle; and with a phone keyboard over the page it stood far above the keyboard.
test('a message stays clear of Submit when the ballot gets shorter, in a tall window, and with a keyboard over the page', async (t) => {
  const boxes = (page) => page.evaluate(() => ['.toast', '.ballot-bar'].map((q) => { const r = document.querySelector(q).getBoundingClientRect(); return [r.top, r.bottom]; }));
  for (const [width, height] of [[820, 1180], [820, 1100], [1280, 1600]]) {
    const { page, errors } = await open(t, { viewport: { width, height } });
    await openAndFill(page, '');
    await page.evaluate(() => { R.ballot.winner = ''; save(); showTab('ballot'); });
    await page.locator('#asg-submit').click(); await page.locator('.toast.is-error').waitFor();
    const more = page.getByText('Deciding? Questions to ask yourself');
    await more.click(); await page.evaluate(() => scrollTo(0, 60)); await page.waitForTimeout(100); await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(100);
    await more.click(); await page.waitForTimeout(150);
    const [toast, bar] = await boxes(page);
    assert.ok(toast[1] <= bar[0] || toast[0] >= bar[1], `${width}x${height}: ${JSON.stringify([toast, bar])}`);
    if (height === 1600) assert.ok(toast[0] >= bar[1], 'below the bar, where there is room');
    assert.deepEqual(errors, []);
  }
  const { page } = await open(t, { viewport: { width: 390, height: 844 } });
  await openAndFill(page, ''); await page.evaluate(() => { R.ballot.winner = ''; save(); showTab('ballot'); });
  await page.locator('#asg-submit').click(); await page.locator('.toast.is-error').waitFor();
  await page.evaluate(() => { Object.defineProperty(visualViewport, 'height', { value: 508, configurable: true }); visualViewport.dispatchEvent(new Event('resize')); });
  await page.waitForFunction(() => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--mobile-keyboard')) > 0 || parseFloat(getComputedStyle(document.body).getPropertyValue('--mobile-keyboard')) > 0);
  const [[top, bottom]] = await boxes(page);
  assert.ok(bottom <= 508 && bottom >= 480, `just above the keyboard: ${top} to ${bottom}`);
});

// Why: with a phone keyboard open, the bar with Submit lay over the line a judge was typing in a long reason. Two kinds of
// phone: the window gets lower (the page is laid out again), or only the part of it that shows does (visualViewport).
test('a phone keyboard: the line being typed in a long reason is never behind the bar or a message, and Submit works after it', async (t) => {
  for (const [width, height] of [[390, 844], [375, 667]]) for (const red of [false, true]) {
    const { page, calls, errors } = await open(t, { viewport: { width, height } });
    await openAndFill(page, Array.from({ length: 60 }, (_, i) => 'Line ' + (i + 1) + ' of the reason.').join('\n'));
    await page.evaluate((r) => { if (r) R.ballot.winner = ''; save(); showTab('ballot'); }, red);
    if (red) { await page.locator('#asg-submit').click(); await page.locator('.toast.is-error').waitFor(); }
    const bar = () => page.evaluate(() => getComputedStyle(document.querySelector('.ballot-bar')).position);
    assert.equal(await bar(), 'sticky');
    const box = page.locator('#b-rfd'); await box.tap(); assert.equal(await bar(), 'sticky', 'no keyboard, no change');
    await page.setViewportSize({ width, height: height - 300 }); await page.waitForFunction(() => document.body.classList.contains('asg-typing'));
    assert.equal(await bar(), 'static');
    for (const at of ['end', 'middle']) {
      await box.evaluate((el, a) => { const n = a === 'end' ? el.value.length : el.value.indexOf('Line 30'); el.setSelectionRange(n, n); }, at);
      await page.keyboard.type(at === 'end' ? ' More words at the end of it.' : 'New words. '); await page.keyboard.press('Enter'); await page.keyboard.type('x'); await page.waitForTimeout(150);
      const seen = await box.evaluate((el) => {
        // the caret line, from a copy of the field with a mark at the caret
        const c = getComputedStyle(el), m = document.createElement('div'); for (const k of ['font', 'letterSpacing', 'padding', 'border', 'boxSizing', 'lineHeight']) m.style[k] = c[k];
        Object.assign(m.style, { position: 'absolute', visibility: 'hidden', whiteSpace: 'pre-wrap', overflowWrap: 'break-word', width: el.clientWidth + 2 * parseFloat(c.borderLeftWidth) + 'px', top: 0 });
        m.textContent = el.value.slice(0, el.selectionStart); const s = document.createElement('span'); s.textContent = '|'; m.append(s); document.body.append(m);
        const top = el.getBoundingClientRect().top + s.getBoundingClientRect().top - m.getBoundingClientRect().top - el.scrollTop, bottom = top + s.getBoundingClientRect().height; m.remove();
        const r = (q) => { const x = document.querySelector(q); if (!x) return null; const b = x.getBoundingClientRect(); return [b.top, b.bottom]; };
        return { top, bottom, header: r('header')[1], bar: r('.ballot-bar'), toast: r('.toast'), field: r('#b-rfd'), h: innerHeight };
      });
      const clear = (x) => !x || seen.bottom <= x[0] + 1 || seen.top >= x[1] - 1;
      assert.ok(seen.top >= seen.header - 1 && seen.bottom <= seen.h + 1 && seen.top >= seen.field[0] && seen.bottom <= seen.field[1] && clear(seen.bar) && clear(seen.toast), `${width} ${red} ${at}: ${JSON.stringify(seen)}`);
    }
    await page.setViewportSize({ width, height }); await page.waitForFunction(() => !document.body.classList.contains('asg-typing')); assert.equal(await bar(), 'sticky');
    if (!red) {
      // The tap on Submit that ends the typing must press it, also when only a part of the bar shows.
      await box.tap(); await page.setViewportSize({ width, height: height - 300 }); await page.waitForFunction(() => document.body.classList.contains('asg-typing'));
      const y = await page.evaluate(() => { const b = document.getElementById('asg-submit').getBoundingClientRect(); scrollBy(0, b.top - innerHeight + 20); const n = document.getElementById('asg-submit').getBoundingClientRect(); return n.top + 10; });
      await page.touchscreen.tap(width / 2, y); await page.locator('#asg-sent').waitFor();
      assert.equal(calls.filter((c) => c.path.endsWith('/ballots')).length, 1);
    }
    assert.deepEqual(errors, []);
  }
  const { page } = await open(t, { viewport: { width: 390, height: 844 } });
  await openAndFill(page, 'Words.'); await page.evaluate(() => showTab('ballot')); await page.locator('#b-rfd').tap();
  await page.evaluate(() => { Object.defineProperty(visualViewport, 'height', { value: 508, configurable: true }); visualViewport.dispatchEvent(new Event('resize')); });
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.ballot-bar')).position === 'static');
});

// ---------- a signed-in judge with an own link in a second page ----------
// Two pages of one browser: a signed in, b with links. who(): the account the server sees; link: the answer to a link.
const JUDGE = (name) => ({ displayName: name, account_mark: 'acct-mark-' + name.replace(' ', '-') + 'xxxx', programs: [] });
async function linkPages(t, { bFirst = true, link } = {}) {
  let who = JUDGE('Judge One');
  const own = () => ({ status: 200, body: { device_token: DEVICE, same_account: true, account_mark: JUDGE('Judge One').account_mark } });
  const env = { link: link || own };
  const o = await open(t, { over: { device: () => env.link(), myrounds: () => ({ status: 200, body: ROUNDS }) } }), b = o.page, a = await b.context().newPage();
  a.setDefaultTimeout(10000); a.on('pageerror', (e) => o.errors.push(e.message));
  await b.context().route('**/api/v1/me/profile', (r) => (who ? r.fulfill({ json: who }) : r.fulfill({ status: 401, json: {} })));
  const go = async (p) => { await p.goto(server.url + '?flags=assignedRounds:on'); await p.waitForFunction(() => typeof R !== 'undefined' && asgReady); await p.evaluate(() => asgLiveCheck()); };
  const yes = async (p) => { const acc = p.locator('#asg-card [data-asg="accept"]'), row = p.locator('[data-asg-open="panel-0001"]'); await acc.or(row).first().waitFor(); if (await acc.count()) await acc.click(); await row.waitFor(); await p.waitForFunction(() => asgClient.rounds() && !asgClient.busy()); };
  const press = async (p) => { await Promise.all([p.waitForEvent('load'), p.locator('[data-asg-open="panel-0001"]').click()]); await p.waitForFunction(() => typeof R !== 'undefined' && asgReady && R.assigned); };
  const openLink = async (p = b) => { await p.evaluate((h) => { location.hash = h; }, LINK); await p.locator('#asg-card [data-asg="continue"]').click(); await a.waitForTimeout(700); await p.waitForFunction(() => typeof R !== 'undefined' && asgReady);
    if (!(await p.locator('#asg-card').count())) await p.evaluate(() => openAssignedSheet()); // another judge's round was open here: the page put it away and loaded again
    await yes(p); };
  if (bFirst) await go(b);
  await go(a); await a.evaluate(() => { store.set('tabula.assignedMeet.v1', { meetId: 'meet-0001' }); openAssignedSheet(); }); await yes(a); await press(a);
  await a.evaluate(() => { R.ballot = { ...R.ballot, winner: 'aff', pts: { Aff: 28.5, Neg: 28 }, rfd: 'Words of one.' }; save(); renderAssigned(); });
  if (!bFirst) await go(b);
  const kept = () => b.evaluate(() => Object.values(store.get(ASG_DRAFTS, {})).map((d) => [String(d.assigned.owner).split(':')[0], d.ballot.rfd]).sort());
  const all = () => b.evaluate(() => JSON.stringify({ ...localStorage }));
  return { ...o, a, b, env, go, yes, press, openLink, kept, all, be: (x) => { who = x; } };
}
const sentWords = (calls) => calls.filter((c) => c.path.endsWith('/ballots')).map((c) => [c.body.payload.rfd, c.headers['x-tabula-device'] || 'account']);

// Why: page b was open first; the judge wrote in page a, signed in, then opened their own link in page b: the round opened empty.
// The account's copy must stay on the device too.
test('own link in a second page: the round opens with the words, in both orders, and the account keeps its copy', async (t) => {
  for (const bFirst of [true, false]) {
    const p = await linkPages(t, { bFirst });
    await p.openLink(); if (bFirst) await p.press(p.b); else await p.b.locator('[data-asg-open="panel-0001"]').click(); // the other order: page b has the round already
    assert.deepEqual(await p.b.evaluate(() => [R.assigned.owner.split(':')[0], R.ballot.rfd, R.ballot.winner]), ['device', 'Words of one.', 'aff'], String(bFirst));
    assert.deepEqual(await p.kept(), [['in', 'Words of one.']]);
    // More words under the link; the older copy of the account never comes back over them.
    await p.b.evaluate(() => { R.ballot.rfd = 'Newer words.'; save(); asgKeepRound(); }); await p.b.reload(); await p.b.waitForFunction(() => typeof R !== 'undefined' && asgReady && R.assigned);
    await p.b.evaluate(() => { asgWake(); save(); });
    assert.deepEqual(await p.b.evaluate(() => [R.assigned.owner.split(':')[0], R.ballot.rfd]), ['device', 'Newer words.']);
    assert.deepEqual([(await p.kept()).find((x) => x[0] === 'in'), p.errors], [['in', 'Words of one.'], []]);
  }
});

// Why: a page that slept can write newer words under the account after the move. They must come, and the round must stay the link's.
test('own link in a second page: newer words written under the account after the move come, and the round stays the link\'s', async (t) => {
  const p = await linkPages(t); await p.openLink(); await p.press(p.b);
  await p.b.evaluate(() => { const d = store.get(ASG_DRAFTS, {}), k = Object.keys(d).find((x) => x.includes('|in:')); d[k] = { ...d[k], wordsAt: Date.now() + 1000, ballot: { ...d[k].ballot, rfd: 'Typed later in page a.' } }; store.set(ASG_DRAFTS, d); asgWake(); save(); });
  assert.deepEqual(await p.b.evaluate(() => [R.assigned.owner.split(':')[0], R.ballot.rfd]), ['device', 'Typed later in page a.']);
  assert.deepEqual(p.errors, []);
});

// Why: a ballot sent signed in must not be asked for or sent again after the move to the link.
test('own link in a second page: a ballot sent before the move is still sent, once', async (t) => {
  const p = await linkPages(t);
  await p.a.evaluate(() => showTab('ballot')); await p.a.locator('#asg-submit').click(); await p.a.locator('#asg-sent').waitFor();
  await p.openLink();
  assert.equal(await p.b.locator('.asg-next').getAttribute('data-asg-row'), 'panel-0002');
  await p.press(p.b); await p.b.evaluate(() => showTab('ballot')); await p.b.locator('#asg-sent').waitFor();
  assert.deepEqual([sentWords(p.calls).length, p.errors], [1, []]);
});

// Why: two judges share one laptop. Judge one is signed in; judge two opens their own link. Nothing of judge one may show or
// go with judge two's link: not on Open, not after a sign-out, and not when judge one's own link was used before.
test('a shared device: another judge\'s link never shows or sends words of the signed-in judge, also after a sign-out', async (t) => {
  const two = { status: 200, body: { device_token: 'T'.repeat(40), row_mark: 'row-of-two-0001', same_account: false } };
  for (const ownFirst of [false, true]) for (const out of [false, true]) {
    const p = await linkPages(t);
    if (ownFirst) { p.env.link = () => ({ status: 200, body: { device_token: DEVICE, row_mark: 'row-of-one-0001', same_account: true, account_mark: JUDGE('Judge One').account_mark } }); await p.openLink(); await p.press(p.b); }
    p.env.link = () => two; await p.openLink();
    if (out) { p.be(null); await p.b.evaluate(() => asgAccountChanged(null)); await p.b.waitForTimeout(500); await p.go(p.b); await p.b.evaluate(() => openAssignedSheet()); await p.yes(p.b); }
    assert.equal(await p.b.evaluate(() => asgClient.movedFrom('meet-0001')), null);
    await p.press(p.b);
    assert.deepEqual(await p.b.evaluate(() => [R.assigned.owner.split(':')[0], R.ballot.rfd || '', R.ballot.winner || '']), ['device', '', ''], `${ownFirst} ${out}`);
    assert.ok(!(await p.b.evaluate(() => document.body.innerText + [...document.querySelectorAll('textarea, input')].map((x) => x.value).join())).includes('Words of one.'));
    await p.b.evaluate(() => { R.ballot = { ...R.ballot, winner: 'neg', pts: { Aff: 27, Neg: 28 }, rfd: 'Words of two.' }; save(); showTab('ballot'); }); await p.b.locator('#asg-submit').click(); await p.b.locator('#asg-sent').waitFor();
    assert.deepEqual(sentWords(p.calls), [['Words of two.', 'T'.repeat(40)]]);
    assert.ok((await p.all()).includes('Words of one.'), 'they stay on the device for judge one');
    assert.deepEqual(p.errors, []);
  }
});

// Why: the note must come only from a server that says the link is this account's own. Offline, an older server, another
// account's mark, or a link stored by an older version of this page: as before, and nothing of the account shows.
test('own link: with no word of the server that it is the account\'s own, nothing of the account opens under it', async (t) => {
  const bodies = [{ device_token: DEVICE }, { device_token: DEVICE, same_account: true, account_mark: JUDGE('Judge Two').account_mark }, { device_token: DEVICE, same_account: 'yes' }];
  for (const body of bodies) {
    const p = await linkPages(t, { link: () => ({ status: 200, body }) }); await p.openLink();
    assert.equal(await p.b.evaluate(() => asgClient.movedFrom('meet-0001')), null);
    await p.press(p.b); assert.deepEqual(await p.b.evaluate(() => [R.assigned.owner.split(':')[0], R.ballot.rfd || '']), ['device', '']);
    assert.deepEqual([await p.kept(), p.errors], [[['in', 'Words of one.']], []]);
  }
  const p = await linkPages(t); // an older version stored the token alone, or damaged data
  for (const v of ['D'.repeat(40), { token: 'D'.repeat(40), row: null }, { token: 'D'.repeat(40), from: 5 }, { token: 'D'.repeat(40), from: 'device:x' }, { from: 'in:a1:x' }]) {
    assert.equal(await p.b.evaluate((x) => { store.set(ASG_KEYS.device, { 'meet-0001': x }); return asgClient.movedFrom('meet-0001'); }, v), null);
  }
});

// Why: after the phone was turned with the keyboard open, the bar lay over the typed line again; and at the end of the last
// comment a message was lifted by the part of the bar that showed, right over the line.
test('a phone keyboard: also after a turn, and in the last comment with a message on screen, the typed line stays clear', async (t) => {
  const { page, errors } = await open(t, { viewport: { width: 390, height: 844 } });
  const long = Array.from({ length: 40 }, (_, i) => 'Line ' + (i + 1)).join('\n');
  await openAndFill(page, long); await page.evaluate((x) => { R.ballot = { ...R.ballot, winner: '', negFb: x }; save(); showTab('ballot'); }, long);
  await page.locator('#asg-submit').click(); await page.locator('.toast.is-error').waitFor();
  const typeAtEnd = async (sel) => { await page.locator(sel).evaluate((el) => el.setSelectionRange(1e6, 1e6)); await page.keyboard.type(' more'); await page.waitForTimeout(150); };
  // The last line of a field scrolled to its end stands at the bottom of the field.
  const seen = (sel) => page.locator(sel).evaluate((el) => { const f = el.getBoundingClientRect(), c = getComputedStyle(el), low = f.bottom - parseFloat(c.paddingBottom) - 1, line = [low - parseFloat(c.lineHeight), low];
    const over = ['.toast', '.ballot-bar', 'header'].filter((q) => { const x = document.querySelector(q), b = x && x.getBoundingClientRect(); return b && b.bottom > line[0] + 2 && b.top < line[1] - 2; }); return { line, over, h: innerHeight, inside: line[1] <= innerHeight && line[0] >= 0 }; });
  const neg = '[data-bind="ballot.negFb"]';
  await page.locator(neg).tap();
  for (const h of [544, 440]) { await page.setViewportSize({ width: 390, height: h }); await page.waitForFunction(() => document.body.classList.contains('asg-typing')); await typeAtEnd(neg); const s = await seen(neg); assert.ok(s.inside && !s.over.length, JSON.stringify(s)); }
  await page.locator('.toast button').last().click(); await page.locator('#b-rfd').tap(); await page.waitForTimeout(400);
  await page.setViewportSize({ width: 740, height: 260 }); await page.waitForTimeout(700); await page.evaluate(() => window.dispatchEvent(new Event('resize'))); await page.waitForTimeout(400);
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.ballot-bar')).position), 'static', 'turned: the keyboard is still open');
  await typeAtEnd('#b-rfd'); const s = await seen('#b-rfd'); assert.ok(s.inside && !s.over.length, JSON.stringify(s));
  await page.setViewportSize({ width: 740, height: 390 }); await page.waitForFunction(() => getComputedStyle(document.querySelector('.ballot-bar')).position === 'sticky'); // it closed, the field still has the focus
  assert.deepEqual(errors, []);
});

// Why: both copies of one round stay on the device (the link's and the account's), with one round id. A page that found the
// account's older copy missed newer words of another page and wrote over them; and after the link had ended, the account's
// round took the link's copy with its owner, and went.
test('two copies of one round: newer words of another page are taken, and after the link ends the account\'s round opens and stays', async (t) => {
  const p = await linkPages(t); await p.openLink(); await p.press(p.b);
  const c = await p.b.context().newPage(); await c.goto(server.url + '?flags=assignedRounds:on'); await c.waitForFunction(() => typeof R !== 'undefined' && asgReady && R.assigned);
  await p.b.evaluate(() => { const own = { ...R, id: 'ordinary-1', assigned: undefined, ballot: { ...R.ballot, rfd: 'An ordinary round.' } }; localStorage.setItem(STORE, JSON.stringify(own)); }); // a third page has an ordinary round open
  await p.b.evaluate(() => { R.ballot.rfd = 'B words'; save(); });
  await c.evaluate(() => { R.ballot.winner = 'neg'; save(); });
  assert.deepEqual((await p.kept()).map((x) => x.join(': ')), ['device: B words', 'in: Words of one.']);
  await c.close(); await p.a.close();
  await p.b.evaluate(() => { localStorage.removeItem(STORE); const d = store.get(ASG_KEYS.device, {}); delete d['meet-0001']; store.set(ASG_KEYS.device, d); }); // the link ended
  await p.go(p.b); await p.b.evaluate(() => { store.set('tabula.assignedMeet.v1', { meetId: 'meet-0001' }); openAssignedSheet(); }); await p.yes(p.b); await p.press(p.b);
  await p.b.evaluate(() => { asgWake(); save(); asgSweep(); }); await p.b.waitForTimeout(300);
  assert.deepEqual(await p.b.evaluate(() => [R.assigned && R.assigned.owner.split(':')[0], R.ballot.rfd]), ['in', 'Words of one.']);
  assert.ok((await p.all()).includes('B words')); assert.deepEqual(p.errors, []);
});

// Why: a move to a link wrote the account's older copy over the link's newer one, and a round of an earlier link was lost.
test('a move to a link never writes over the link\'s own copy', async (t) => {
  const { page, errors } = await open(t); await page.goto(server.url + '?flags=assignedRounds:on'); await page.waitForFunction(() => typeof R !== 'undefined' && asgReady);
  const run = (theirs, ours) => page.evaluate(([x, y]) => {
    const at = (owner, o) => ({ ...R, id: o.id, wordsAt: o.at, ballot: { ...R.ballot, rfd: o.rfd }, assigned: { meetId: 'meet-0001', panelId: 'panel-0001', owner } }), d = {};
    for (const r of [at('in:a1:x', x), at('device:meet-0001:r1', y)]) d[asgDraftKey(r.assigned)] = r;
    store.set(ASG_DRAFTS, d); asgReown('in:a1:x', 'device:meet-0001:r1', 'meet-0001');
    return Object.values(store.get(ASG_DRAFTS, {})).map((r) => r.assigned.owner.split(':')[0] + ': ' + r.ballot.rfd).sort();
  }, [theirs, ours]);
  assert.deepEqual(await run({ id: 'r', at: 1, rfd: 'Old' }, { id: 'r', at: 2, rfd: 'New' }), ['device: New', 'in: Old']);
  assert.deepEqual(await run({ id: 'r', at: 2, rfd: 'New' }, { id: 'r', at: 1, rfd: 'Old' }), ['device: New']);
  assert.deepEqual(await run({ id: 'r', at: 2, rfd: 'Mine' }, { id: 'q', at: 1, rfd: 'Another round' }), ['device: Another round', 'device: Mine'], 'the newest has the place, the other one is set aside');
  assert.equal(await page.evaluate(() => store.get(ASG_DRAFTS, {})[asgDraftKey({ meetId: 'meet-0001', panelId: 'panel-0001', owner: 'device:meet-0001:r1' })].ballot.rfd), 'Mine');
  assert.deepEqual(errors, []);
});

// Why: a judge used a link, later wrote and sent the round signed in, and then got a new link: the round opened with the old
// words of the first link and "Send the fix", and a press would have put them over the good ballot.
test('an old round of an earlier link never comes back over the words written signed in since', async (t) => {
  for (const old of ['', 'Old link words.']) {
    const row = { row_mark: 'row-of-one-0001', same_account: true, account_mark: JUDGE('Judge One').account_mark };
    const p = await linkPages(t, { link: () => ({ status: 200, body: { device_token: 'F'.repeat(40), ...row } }) });
    // what an earlier link of the same judge left on the device: another round object for the same place, with older words
    await p.a.evaluate((w) => { const d = store.get(ASG_DRAFTS, {}) || {}, o = { ...R, id: 'earlier-link', wordsAt: 5, ballot: { ...R.ballot, winner: '', rfd: w }, assigned: { ...R.assigned, owner: 'device:meet-0001:rrow-of-one-0001' } }; d[asgDraftKey(o.assigned)] = o; store.set(ASG_DRAFTS, d); showTab('ballot'); }, old);
    await p.a.locator('#asg-submit').click(); await p.a.locator('#asg-sent').waitFor();
    await p.a.evaluate(() => asgKeepRound());
    await p.openLink(); await p.press(p.b);
    assert.deepEqual(await p.b.evaluate(() => [R.assigned.owner, R.ballot.rfd]), ['device:meet-0001:rrow-of-one-0001', 'Words of one.']);
    await p.b.evaluate(() => showTab('ballot')); await p.b.locator('#asg-sent').waitFor();
    assert.equal(await p.b.evaluate(() => Object.values(store.get(ASG_DRAFTS, {})).some((d) => d.id === 'earlier-link')), true, 'set aside, not deleted');
    assert.deepEqual([sentWords(p.calls).length, p.errors], [1, []]);
  }
});

// Why: a page that slept through a move could write the account's copy of the open link round, and after a sign-out the round
// turned into the account's and went from the screen.
test('the open round of a link never turns into another owner\'s round; that copy is kept apart', async (t) => {
  const p = await linkPages(t); await p.openLink(); await p.press(p.b); await p.a.close();
  p.be(null); await p.b.evaluate(() => asgAccountChanged(null));
  await p.b.evaluate(() => { const o = { ...R, wordsAt: Date.now() + 1000, ballot: { ...R.ballot, rfd: 'From the page that slept.' }, assigned: { ...R.assigned, owner: 'in:a1:other' } }; localStorage.setItem(STORE, JSON.stringify(o)); asgWake(); save(); asgSweep(); });
  assert.deepEqual(await p.b.evaluate(() => [R.assigned && R.assigned.owner.split(':')[0], R.ballot.rfd]), ['device', 'Words of one.']);
  assert.ok((await p.all()).includes('From the page that slept.')); assert.deepEqual(p.errors, []);
});

// Why: with two different rounds for one place (a page that slept has one, another page the other), keeping one dropped the
// other, and its words were nowhere on the device.
test('keeping a round never drops another round of the same place, whichever has the newer words', async (t) => {
  const { page, errors } = await open(t); await page.goto(server.url + '?flags=assignedRounds:on'); await page.waitForFunction(() => typeof R !== 'undefined' && asgReady);
  const run = (list) => page.evaluate((l) => {
    store.set(ASG_DRAFTS, {}); const at = { meetId: 'meet-0001', panelId: 'panel-0001', owner: 'device:meet-0001:r1' };
    for (const [id, wordsAt, rfd] of l) asgPutDraft({ ...R, id, wordsAt, ballot: { ...R.ballot, rfd }, assigned: at });
    const d = store.get(ASG_DRAFTS, {}); return [d[asgDraftKey(at)].ballot.rfd, Object.values(d).map((r) => r.ballot.rfd).sort()];
  }, list);
  assert.deepEqual(await run([['a', 1, 'One'], ['b', 2, 'Two']]), ['Two', ['One', 'Two']]);
  assert.deepEqual(await run([['b', 2, 'Two'], ['a', 1, 'One']]), ['Two', ['One', 'Two']]);
  assert.deepEqual(await run([['a', 3, 'One, newer'], ['b', 4, 'Two'], ['a', 1, 'One, older']]), ['Two', ['One, newer', 'Two']], 'an older copy never goes over a newer one set aside');
  assert.deepEqual(await run([['a', 1, 'One'], ['a', 2, 'One, newer']]), ['One, newer', ['One, newer']]);
  assert.deepEqual(errors, []);
});

// Why: the organizer discarded a ballot that was sent. With the same teams the page still said "Ballot sent"; with other
// teams the new ballot was refused each time. The page must ask for a new one, keep the work, and send it as a new ballot.
test('a discarded ballot: the page asks for a new one, keeps the work with the same teams, and sends a new ballot', async (t) => {
  for (const width of [1280, 390]) for (const code of ['AB12', 'ZZ99']) {
    let version = 1, team = 'AB12', named = null;
    const list = () => { const x = JSON.parse(JSON.stringify(ROUNDS)), r = x.rounds[0]; r.panel_version = version; r.sides.aff.code = team; if (named) r.discarded_ballots = [named]; return { status: 200, body: x }; };
    const ballot = (b) => (b.client_ballot_id === named ? { status: 409, body: { error: 'ballot_discarded', state: 'discarded', rev: 1 } } : b.panel_version !== version ? { status: 409, body: { error: 'panel_changed' } } : { status: 200, body: { state: 'submitted', ballot_id: 'b-1' } });
    const { page, calls, errors } = await open(t, { viewport: { width, height: 844 }, ballot, over: { myrounds: list, accept: () => ({ status: 200, body: {} }) } });
    await openAndFill(page); await page.locator('#asg-submit').click(); await page.locator('#asg-sent').waitFor();
    named = (await outbox(page))[0].id; version = 2; team = code;
    await page.evaluate(() => openAssignedSheet()); await page.locator('.asg-next[data-asg-row="panel-0001"]').waitFor();
    const bar = () => page.evaluate(() => document.querySelector('.ballot-bar').innerText);
    if (code === 'ZZ99') assert.ok((await bar()).includes('The organizer changed this round after you sent. Open it again from My rounds.'));
    await Promise.race([page.waitForEvent('load').catch(() => {}), page.locator('[data-asg-open="panel-0001"]').click().then(() => page.waitForTimeout(1500))]);
    await page.waitForFunction(() => typeof R !== 'undefined' && asgReady && R.assigned); await page.evaluate(() => showTab('ballot'));
    assert.ok((await bar()).includes('The organizer changed this round. Check it before you send.'), await bar());
    assert.equal(await page.locator('#asg-submit').innerText(), 'Submit to organizer'); assert.equal(await page.locator('#asg-sent').isVisible(), false);
    assert.deepEqual(await page.evaluate(() => [R.ballot.winner, R.ballot.rfd, R.aff.team]), [code === 'AB12' ? 'aff' : '', 'Kept on the device.', code]);
    const sends = () => calls.filter((c) => c.path.endsWith('/ballots')).map((c) => c.body);
    assert.equal(sends().length, 1, 'nothing goes by itself');
    if (code === 'ZZ99') await page.evaluate(() => { R.ballot = { ...R.ballot, winner: 'neg', pts: { Aff: 27, Neg: 28 } }; save(); renderAssigned(); });
    await page.locator('#asg-submit').click(); await page.locator('#asg-sent').waitFor();
    assert.equal(sends().length, 2); assert.notEqual(sends()[1].client_ballot_id, named); assert.equal(sends()[1].rev, 1);
    await page.reload(); await page.waitForFunction(() => typeof R !== 'undefined' && asgReady); await page.evaluate(() => { showTab('ballot'); return asgClient.load(); });
    assert.equal(await page.locator('#asg-sent').isVisible(), true, 'the list still names the old one'); assert.deepEqual(errors, []);
  }
});

// Why: when another page wrote words of the round, this page drew the flow again and replaced the box the judge was typing in:
// the box lost the focus, and the next keys and Enter went nowhere.
test('words from another page do not take the flow box from the judge who is typing', async (t) => {
  const { one, two, errors } = await twoPages(t);
  await two.evaluate(() => { const f = L.atomicFlow.migrate(R); L.atomicFlow.addItem(f, f.sheets[0].groups[0], FMT().flowSpeeches[0], { title: 'first' }); save(); showTab('flow'); });
  await one.evaluate(() => showTab('flow')); await one.locator('[data-entry] .item-text', { hasText: 'first' }).waitFor(); await one.waitForFunction(() => !asgShowTimer);
  await one.locator('[data-entry] .item-text').first().press('F2'); const box = await one.locator('.item-editor [name="title"]').elementHandle();
  await one.keyboard.type(', half');
  await two.evaluate(() => { R.ballot.rfd = 'Words of the other page.'; save(); });
  await one.waitForFunction(() => R.ballot.rfd === 'Words of the other page.' && !asgShowTimer);
  assert.equal(await box.evaluate((el) => el.isConnected && document.activeElement === el), true, 'the same box, with the focus');
  await one.keyboard.type(' and the rest'); await one.keyboard.press('Enter');
  assert.deepEqual(await one.evaluate(() => [L.atomicFlow.live(L.atomicFlow.migrate(R)).map((x) => x.title), document.querySelector('[data-bind="ballot.rfd"]').value]), [['first, half and the rest'], 'Words of the other page.']);
  assert.deepEqual(errors, []);
});

// Why: phone keyboards, and keyboards for many languages, build a word in steps. Words from another page came in the middle of
// one, and the box kept the half word and the whole word.
test('words from another page do not cut a word that the keyboard is still building in the flow box', async (t) => {
  const { one, two, errors } = await twoPages(t);
  await two.evaluate(() => { const f = L.atomicFlow.migrate(R); L.atomicFlow.addItem(f, f.sheets[0].groups[0], FMT().flowSpeeches[0], { title: 'first' }); save(); showTab('flow'); });
  await one.evaluate(() => showTab('flow')); await one.locator('[data-entry] .item-text', { hasText: 'first' }).waitFor(); await one.waitForFunction(() => !asgShowTimer);
  const keys = await one.context().newCDPSession(one);
  await one.locator('[data-entry] .item-text').first().press('F2');
  await keys.send('Input.imeSetComposition', { text: 'ni', selectionStart: 2, selectionEnd: 2 });
  await two.evaluate(() => { R.ballot.rfd = 'Words of the other page.'; save(); });
  await one.waitForFunction(() => R.ballot.rfd === 'Words of the other page.' && !asgShowTimer);
  await keys.send('Input.imeSetComposition', { text: 'niha', selectionStart: 4, selectionEnd: 4 }); await keys.send('Input.insertText', { text: 'NIHAO' });
  await one.waitForTimeout(50); await one.keyboard.type(' too'); await one.keyboard.press('Enter');
  assert.deepEqual([await one.evaluate(() => L.atomicFlow.live(L.atomicFlow.migrate(R)).map((x) => x.title)), errors], [['firstNIHAO too'], []]);
});

// Why: the arrow keys stopped after words came from another page: the card that had the focus was drawn again without it.
test('words from another page leave the focus on the flow card', async (t) => {
  const { one, two, errors } = await twoPages(t);
  await two.evaluate(() => { const f = L.atomicFlow.migrate(R); for (const title of ['first', 'second']) L.atomicFlow.addItem(f, f.sheets[0].groups[0], FMT().flowSpeeches[0], { title }); save(); showTab('flow'); });
  await one.evaluate(() => showTab('flow')); await one.locator('[data-entry] .item-text', { hasText: 'second' }).waitFor(); await one.waitForFunction(() => !asgShowTimer);
  await one.locator('[data-entry] .item-text', { hasText: 'first' }).focus();
  await two.evaluate(() => { R.ballot.rfd = 'Words of the other page.'; save(); });
  await one.waitForFunction(() => R.ballot.rfd === 'Words of the other page.' && !asgShowTimer);
  await one.keyboard.press('ArrowDown');
  assert.deepEqual([await one.evaluate(() => [document.activeElement.className, document.activeElement.closest('[data-entry]')?.textContent.includes('second')]), errors], [['item-text', true], []]);
});

// Why: the focus was on "+ Entry" of one speech. Words came from another page, the focus went to the first "+ Entry" of the
// sheet, and the next entry was saved under the wrong speech.
test('words from another page leave the focus on the + Entry of the same speech', async (t) => {
  const { one, two, errors } = await twoPages(t);
  await two.evaluate(() => { const f = L.atomicFlow.migrate(R); L.atomicFlow.addItem(f, f.sheets[0].groups[0], FMT().flowSpeeches[0], { title: 'first' }); save(); showTab('flow'); });
  await one.evaluate(() => showTab('flow')); await one.locator('[data-entry] .item-text', { hasText: 'first' }).waitFor(); await one.waitForFunction(() => !asgShowTimer);
  const add = one.locator('.item-flow-grid [data-item-action="new"]').nth(1); const speech = await add.getAttribute('data-speech'); await add.focus();
  await two.evaluate(() => { R.ballot.rfd = 'Words of the other page.'; save(); });
  await one.waitForFunction(() => R.ballot.rfd === 'Words of the other page.' && !asgShowTimer);
  assert.equal(await one.evaluate(() => document.activeElement.dataset.speech), speech);
  await one.keyboard.press('F2'); await one.keyboard.type('mine'); await one.keyboard.press('Enter');
  assert.deepEqual([await one.evaluate(() => L.atomicFlow.live(L.atomicFlow.migrate(R)).find((x) => x.title === 'mine')?.speech), errors], [speech, []]);
});

// Why: the other page changed the flow in the middle of a word here. The box closed, the flow waited for the end of that word for
// good, and new entries did not show.
test('a flow that changed on another page in the middle of a word: later changes still show', async (t) => {
  const { one, two, errors } = await twoPages(t);
  const add = (page, title) => page.evaluate((title) => { const f = L.atomicFlow.migrate(R); L.atomicFlow.addItem(f, f.sheets[0].groups[0], FMT().flowSpeeches[0], { title }); save(); }, title);
  await add(two, 'first'); await two.evaluate(() => showTab('flow'));
  await one.evaluate(() => showTab('flow')); await one.locator('[data-entry] .item-text', { hasText: 'first' }).waitFor(); await one.waitForFunction(() => !asgShowTimer);
  await one.locator('[data-entry] .item-text').first().press('F2');
  await (await one.context().newCDPSession(one)).send('Input.imeSetComposition', { text: 'ni', selectionStart: 2, selectionEnd: 2 });
  await add(two, 'second'); await one.locator('[data-entry] .item-text', { hasText: 'second' }).waitFor();
  await add(one, 'third'); await one.evaluate(() => FlowItems.redraw());
  assert.equal(await one.locator('[data-entry] .item-text', { hasText: 'third' }).count(), 1); assert.deepEqual(errors, []);
});

// Why: the focus was on the remove button of one linked reference. Words came from another page, the focus went to the first
// linked reference of the sheet, and the next key removed that one.
test('words from another page leave the focus on the same linked reference', async (t) => {
  const { one, two, errors } = await twoPages(t);
  await two.evaluate(() => { const f = L.atomicFlow.migrate(R), [from, to] = f.sheets; for (const title of ['alpha', 'beta']) L.atomicFlow.crossApply(f, L.atomicFlow.addItem(f, from.groups[0], FMT().flowSpeeches[0], { title }), to.groups[0]); R.flowIdx = 1; save(); showTab('flow'); });
  await one.evaluate(() => { R.flowIdx = 1; showTab('flow'); }); await one.locator('[data-reference]', { hasText: 'beta' }).waitFor(); await one.waitForFunction(() => !asgShowTimer);
  const left = () => one.locator('[data-reference]').evaluateAll((all) => all.map((x) => (x.textContent.includes('alpha') ? 'alpha' : 'beta')));
  assert.deepEqual(await left(), ['alpha', 'beta']);
  const at = () => one.evaluate(() => [document.activeElement.dataset.itemAction, document.activeElement.closest('[data-reference]')?.textContent.includes('beta')]);
  for (const action of ['open-reference', 'remove-reference']) {
    await one.locator('[data-reference]', { hasText: 'beta' }).locator(`[data-item-action="${action}"]`).focus();
    await two.evaluate((words) => { R.ballot.rfd = words; save(); }, 'Words before ' + action);
    await one.waitForFunction((words) => R.ballot.rfd === words && !asgShowTimer, 'Words before ' + action);
    assert.deepEqual(await at(), [action, true]);
  }
  await one.keyboard.press('Space');
  assert.deepEqual([await left(), errors], [['alpha'], []]);
});

// Why: a discarded ballot's round was locked while the judge wrote the new one, and the words were deleted. The organizer had none.
test('a discarded ballot, and the round is locked before the new one went: the words stay, and nothing is asked for', async (t) => {
  let named = null, state = null; const list = () => { const x = JSON.parse(JSON.stringify(ROUNDS)); if (state) x.rounds[0].state = state; if (named) x.rounds[0].discarded_ballots = named; return { status: 200, body: x }; };
  const { page, calls, errors } = await open(t, { ballot: () => ({ status: 200, body: { state: 'submitted', ballot_id: 'b-1' } }), over: { myrounds: list, accept: () => ({ status: 200, body: {} }) } });
  await openAndFill(page); await page.locator('#asg-submit').click(); await page.locator('#asg-sent').waitFor();
  named = [(await outbox(page))[0].id]; await page.evaluate(() => asgClient.load());
  await page.waitForFunction(() => document.querySelector('.ballot-bar').innerText.includes('The organizer changed this round. Check it before you send.'));
  await typeRfd(page, 'New words.'); named = []; state = 'locked'; await page.evaluate(() => asgClient.load()); await page.waitForTimeout(400);
  const see = () => page.evaluate(() => [R.assigned && R.assigned.panelId, R.ballot.rfd, document.querySelector('.ballot-bar').innerText.includes('Check it before you send'), document.querySelector('#asg-sent')?.checkVisibility() || false]);
  assert.deepEqual(await see(), ['panel-0001', 'New words.', false, false]);
  await page.reload(); await page.waitForFunction(() => typeof R !== 'undefined' && asgReady); await page.evaluate(() => { showTab('ballot'); return asgClient.load(); });
  assert.deepEqual(await see(), ['panel-0001', 'New words.', false, false]);
  assert.equal(calls.filter((c) => c.path.endsWith('/ballots')).length, 1); assert.deepEqual(errors, []);
});

// Why: a judge pressed Submit in a locked round, the server refused, and the next list deleted the words the organizer never got.
// They stay until 2 days after the meet, and then they go at the next start.
test('a ballot refused in a locked round: the words stay after the next lists, and go at a start after the last day', async (t) => {
  for (const error of ['ballot_final', 'ballot_exists']) {
    let state = 'open'; const list = () => { const x = JSON.parse(JSON.stringify(ROUNDS)); x.rounds[0].state = state; return { status: 200, body: x }; };
    const { page, calls, errors } = await open(t, { ballot: () => ({ status: 409, body: { error } }), over: { myrounds: list, accept: () => ({ status: 200, body: {} }) } });
    await openAndFill(page); await typeRfd(page, 'Words nobody got.'); state = 'locked'; await page.evaluate(() => asgClient.load());
    await page.locator('#asg-submit').click(); await page.waitForFunction(() => Object.values(asgOutbox.items()).some((x) => x.status === 'final'));
    const see = () => page.evaluate(() => [R.assigned ? R.assigned.panelId : null, R.ballot.rfd, Object.keys(asgOutbox.items()).length]);
    await page.evaluate(async () => { await asgClient.load(); await asgClient.load(); }); await page.waitForTimeout(400);
    assert.deepEqual(await see(), ['panel-0001', 'Words nobody got.', 0], error);
    await page.reload(); await page.waitForFunction(() => typeof R !== 'undefined' && asgReady); assert.deepEqual(await see(), ['panel-0001', 'Words nobody got.', 0], error);
    assert.equal(calls.filter((c) => c.path.endsWith('/ballots')).length, 1);
    await page.evaluate(() => { const k = 'tabula.assignedMeets.v1', m = JSON.parse(localStorage.getItem(k)); m['meet-0001'].ends = Date.now() - 2 * 24 * 60 * 60 * 1000 - 1000; localStorage.setItem(k, JSON.stringify(m)); });
    await page.goto(server.url + '?flags=assignedRounds:off'); await page.waitForFunction(() => typeof R !== 'undefined' && !R.assigned);
    assert.equal(await page.evaluate(() => Object.values(localStorage).join('').includes('Words nobody got.')), false, 'the last day'); assert.deepEqual(errors, []);
  }
});

// Why: a judge sent a short ballot, wrote more without "Send the fix", and pressed My rounds after the organizer locked the
// round. The round and the later words were gone, with no message.
test('words written after the send stay when the round is locked: "Changes not sent.", no button to send, and the words can be read', async (t) => {
  let state = 'open'; const list = () => { const x = JSON.parse(JSON.stringify(ROUNDS)); x.rounds[0].state = state; return { status: 200, body: x }; };
  const { page, calls, errors } = await open(t, { over: { myrounds: list, accept: () => ({ status: 200, body: {} }) } });
  await openAndFill(page, 'Short.'); await page.locator('#asg-submit').click(); await page.locator('#asg-sent').waitFor();
  // Another judge of this device has words for the same round.
  await page.evaluate(() => { const d = store.get(ASG_DRAFTS, null) || {}, other = JSON.parse(JSON.stringify(R)); other.id = 'other-judge-round'; other.assigned.owner = 'someone-else'; other.ballot.rfd = 'Words of another judge.'; d[asgDraftKey(other.assigned)] = other; store.set(ASG_DRAFTS, d); });
  await typeRfd(page, 'Short. And the long reason.'); state = 'locked';
  const bar = page.locator('.ballot-bar'), see = async () => { await page.locator('#asg-line', { hasText: 'Changes not sent.' }).waitFor(); return [await page.evaluate(() => [R.assigned && R.assigned.panelId, document.getElementById('b-rfd').value]), await bar.locator('button:visible').allInnerTexts(), await page.locator('#asg-sent').isVisible(), await page.locator('#asg-more').isVisible()]; };
  const want = [['panel-0001', 'Short. And the long reason.'], [], false, true];
  await page.locator('#asg-pill').click(); await page.locator('#asg-card [data-asg-status="confirmed"], #asg-card', { hasText: 'Confirmed' }).first().waitFor(); await page.waitForTimeout(300);
  await page.locator('#asg-card .ask-x').click(); assert.deepEqual(await see(), want);
  await page.reload(); await page.waitForFunction(() => typeof R !== 'undefined' && asgReady); await page.evaluate(() => { showTab('ballot'); return asgClient.load(); }); assert.deepEqual(await see(), want);
  // Another round and back.
  await openFromList(page, 'panel-0002'); await openFromList(page, 'panel-0001'); await page.evaluate(() => showTab('ballot')); assert.deepEqual(await see(), want);
  assert.equal(calls.filter((c) => c.path.endsWith('/ballots')).length, 1);
  // The page is again as it was sent: nothing is unsent, so the round goes at the next list, as before. The other judge's stays.
  await typeRfd(page, 'Short.'); await Promise.all([page.waitForEvent('load'), page.evaluate(() => { asgClient.load(); })]);
  await page.waitForFunction(() => typeof R !== 'undefined' && asgReady);
  assert.deepEqual(await page.evaluate(() => [Boolean(R.assigned && R.assigned.panelId === 'panel-0001'), Object.values(store.get(ASG_DRAFTS, null) || {}).filter((r) => r.assigned.panelId === 'panel-0001').map((r) => [r.id, r.ballot.rfd])]), [false, [['other-judge-round', 'Words of another judge.']]]);
  assert.deepEqual(errors, []);
});

// Why: a locked round came back as open. The page showed an ordinary empty round, so the judge could not change
// the ballot, and what they wrote belonged to no round.
test('a locked round is opened again: the judge opens it, the draft is kept, and the fix replaces the first ballot', async (t) => {
  let state = 'open', stored = null; const list = () => { const x = JSON.parse(JSON.stringify(ROUNDS)); x.rounds[0].state = state; return { status: 200, body: x }; };
  const ballot = (b) => { if (stored && stored.client_ballot_id !== b.client_ballot_id) return { status: 409, body: { error: 'ballot_exists' } }; if (state === 'locked') return { status: 409, body: { error: 'ballot_final' } }; if (!stored || b.rev > stored.rev) stored = b; return { status: 200, body: { state: 'submitted', ballot_id: 'b-1' } }; };
  const { page, calls, errors } = await open(t, { ballot, over: { myrounds: list, accept: () => ({ status: 200, body: {} }) } });
  const ballots = () => calls.filter((c) => c.path.endsWith('/ballots')).length, ready = () => page.waitForFunction(() => typeof R !== 'undefined' && asgReady);
  const goes = async () => { state = 'locked'; await Promise.all([page.waitForEvent('load'), page.evaluate(() => { asgClient.load(); })]); await ready(); assert.equal(await page.evaluate(() => Boolean(R.assigned)), false, 'locked, nothing unsent: the round goes'); };
  await openAndFill(page, 'First.'); await page.locator('#asg-submit').click(); await page.locator('#asg-sent').waitFor(); await goes();
  state = 'open'; await openFromList(page, 'panel-0001'); await page.evaluate(() => showTab('ballot'));
  // The server gives no ballot back, so the page is empty. An empty ballot cannot go.
  assert.deepEqual([await rfdOf(page), await page.locator('#asg-sent').isVisible()], ['panel-0001: ', false]);
  if (await page.locator('#asg-submit').isEnabled()) await page.locator('#asg-submit').click();
  assert.deepEqual([ballots(), stored.payload.rfd], [1, 'First.']);
  await typeRfd(page, 'Changed.'); await page.reload(); await ready(); assert.equal(await rfdOf(page), 'panel-0001: Changed.', 'the draft is kept');
  await page.evaluate(() => { R.ballot = { ...R.ballot, winner: 'neg', pts: { Aff: 27, Neg: 28 } }; save(); showTab('ballot'); });
  await page.locator('#asg-submit').click(); await page.locator('#asg-sent').waitFor(); assert.deepEqual([stored.payload.rfd, stored.payload.winner, stored.rev], ['Changed.', 'neg', 2]);
  await typeRfd(page, 'Changed again.'); await page.locator('#asg-submit', { hasText: 'Send the fix' }).click(); await page.locator('#asg-sent').waitFor(); assert.deepEqual([stored.payload.rfd, stored.rev], ['Changed again.', 3]);
  await goes(); assert.deepEqual([ballots(), errors], [3, []]);
});

// Why: the line over the bar went away under a held mouse button, the bar got lower, and the press on Submit landed beside it: nothing went, and nothing said so.
for (const names of [undefined, ['Ana Diaz', 'Ben Cole']]) test('a mouse press on Submit straight after the last number is not lost' + (names ? ', also when new names wait' : ''), async (t) => {
  let version = 1, aff = ['Ben Cole', 'Ana Diaz'];
  const list = () => { const x = JSON.parse(JSON.stringify(ROUNDS)); Object.assign(x.rounds[0], { panel_version: version, event: { id: 'pf', name: 'Fictional' }, sides: { aff: { code: 'AB12', speakers: aff }, neg: { code: 'CD34', speakers: ['Cy Eck', 'Dee Fox'] } } }); return { status: 200, body: x }; };
  const { page, calls, errors } = await open(t, { viewport: { width: 1280, height: 800 }, over: { myrounds: list, accept: () => ({ status: 200, body: {} }) } });
  await page.goto(server.url + '?flags=assignedRounds:on' + LINK); await accept(page); await openPanel(page, 'panel-0001');
  await page.evaluate(() => { R.ballot = { ...R.ballot, winner: 'aff', pts: { Pro2: 28, Con1: 27, Con2: 26 }, rfd: 'Clear.' }; save(); showTab('ballot'); });
  const box = page.locator('[data-bind="ballot.pts.Pro1"]'), submit = page.locator('#asg-submit'), sent = () => calls.filter((c) => c.path.endsWith('/ballots'));
  await page.locator('#asg-line', { hasText: 'Still needed' }).waitFor(); await box.focus(); if (names) { aff = names; version = 2; await page.evaluate(() => asgClient.load()); }
  await page.keyboard.type('29'); const at = await submit.boundingBox(); await page.mouse.move(at.x + at.width / 2, at.y + 4); await page.mouse.down(); await page.waitForTimeout(100);
  assert.deepEqual((await submit.boundingBox()).y, at.y, 'the button stays under the mouse'); await page.mouse.up(); await page.waitForTimeout(400);
  if (names) { assert.equal(sent().length, 0, 'the judge sees the names first'); await page.getByText('Check it before you send').waitFor(); await submit.click(); await page.locator('#asg-sent').waitFor(); }
  assert.deepEqual([sent().length, sent()[0].body.payload.points.Pro1, sent()[0].body.payload.points.Pro2, errors], [1, ...(names ? [28, 29] : [29, 28]), []]);
});

// Why: at the end of the page the line "Also check" came as the points box was left, and pushed Submit away from under the mouse.
test('a mouse press on Submit holds when a line comes over the bar, and a press moved off the button sends nothing', async (t) => {
  const list = () => { const x = JSON.parse(JSON.stringify(ROUNDS)); Object.assign(x.rounds[0], { event: { id: 'policy-hs', name: 'Fictional' }, rules: { points: { min: 0, max: 100, step: 0.1 }, lowPointWin: true } }); return { status: 200, body: x }; };
  let hold = false; const { page, calls, errors } = await open(t, { viewport: { width: 1280, height: 800 }, over: { myrounds: list, accept: () => ({ status: 200, body: {} }) },
    ballot: async () => { for (let i = 0; hold && i < 200; i++) await new Promise((r) => setTimeout(r, 20)); return { status: 200, body: { state: 'submitted', ballot_id: 'b-1' } }; } });
  await page.goto(server.url + '?flags=assignedRounds:on' + LINK); await accept(page); await openPanel(page, 'panel-0001');
  await page.evaluate(() => { R.ballot = { ...R.ballot, winner: 'aff', pts: { '1A': 29, '2A': 28, '1N': 2, '2N': 1 }, ranks: { '1A': 1, '2A': 2, '1N': 3, '2N': 4 }, rfd: 'Clear.' }; save(); showTab('ballot'); });
  const box = page.locator('[data-bind="ballot.pts.1A"]'), submit = page.locator('#asg-submit'), sent = () => calls.filter((c) => c.path.endsWith('/ballots')).length, check = page.getByText('1A ranks above 2A but has fewer points');
  const start = async (v) => { await box.focus(); await page.keyboard.press('Control+A'); await page.keyboard.type(v); await page.evaluate(() => scrollTo(0, 1e6)); await page.waitForTimeout(100); const at = await submit.boundingBox(); await page.mouse.move(at.x + at.width / 2, at.y + 4); await page.mouse.down(); await page.waitForTimeout(100); return at; };
  await start('28.5'); await page.mouse.move(200, 200); await page.mouse.up(); await page.waitForTimeout(200); assert.equal(sent(), 0, 'moved off the button');
  // CHANGED: the box of the line is drawn at most once a second. Drawn now, it cannot come again before the press begins; on a
  // slow machine the second was over by then.
  await page.evaluate(() => renderBallotCheck(true));
  const at = await start('20'); await page.waitForTimeout(1200); assert.deepEqual([await check.isVisible(), (await submit.boundingBox()).y], [false, at.y], 'the line waits while the button is held');
  await page.evaluate(() => { document.getElementById('ballot-check').style.paddingTop = '60px'; }); assert.notEqual((await submit.boundingBox()).y, at.y, 'something else moved the page'); await page.mouse.up(); await page.locator('#asg-sent').waitFor(); assert.equal(sent(), 1); await check.waitFor();
  // Pressed again and held while the answer comes: the ballot is in, so letting go sends nothing.
  hold = true; await page.locator('#asg-change').click(); await box.fill('21'); await submit.click(); await page.waitForTimeout(100); const y = await submit.boundingBox(); await page.mouse.move(y.x + y.width / 2, y.y + 20); await page.mouse.down();
  hold = false; await page.locator('#asg-sent').waitFor(); await page.mouse.up(); await page.waitForTimeout(400); assert.deepEqual([sent(), await page.locator('#asg-sent').isVisible(), errors], [2, true, []]);
});

// Why: each repair of the names found a next order of steps that sent a number for the wrong student. This walks at random, with a
// fixed seed. What the server gets has for each student the number and the rank that stood beside that name when the press began.
// NAME_WALK=seed,steps runs another or a longer walk.
for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) test(`a random walk: names, points and sends never give a number to another student, ${viewport.width} px`, async (t) => {
  const [seed, steps] = (process.env.NAME_WALK || '5,170').split(',').map(Number); let n = seed + viewport.width; // mulberry32
  const rnd = () => { n = (n + 0x6D2B79F5) | 0; let x = Math.imul(n ^ (n >>> 15), 1 | n); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; }, one = (list) => list[Math.floor(rnd() * list.length)];
  const TEAM = [['Ben Cole', 'BEN  COLE', 'Benjamin Cole', 'Ben J. Cole'], ['Ana Diaz', 'Ana Díaz', 'Ana M. Diaz'], ['Ben Gray'], ['Eli Gray', 'Eli T. Gray'], ['Dana Cole'], ['Bea Cole']], key = (v) => v.normalize('NFD').replace(/[^\p{L} ]/gu, '').toLowerCase().split(/ +/).join(' ').trim();
  const who = (name) => TEAM.findIndex((names) => names.some((x) => key(x) === key(name))), ids = ['1A', '2A'], given = { 1: ['Ben Cole', 'Ana Diaz'] }; let version = 1, aff = given[1], got = 0;
  const served = []; let since = 0; const list = () => { served.push(aff); const x = JSON.parse(JSON.stringify(ROUNDS)); Object.assign(x.rounds[0], { panel_version: version, event: { id: 'policy-hs', name: 'Fictional' }, rules: { points: { min: 0, max: 100, step: 0.1 }, lowPointWin: true }, sides: { aff: { code: 'AB12', speakers: aff.map((x, i) => x || ['', 'TBA', 'Speaker ' + (i + 1), 'AB12'][version % 4]) }, neg: { code: 'CD34', speakers: ['Cy Eck', 'Dee Fox'] } } }); return { status: 200, body: x }; };
  const { page, calls, errors } = await open(t, { viewport, over: { myrounds: list, accept: () => ({ status: 200, body: {} }) }, ballot: (b) => (b.panel_version === version ? { status: 200, body: { state: 'submitted', ballot_id: 'b-1' } } : { status: 409, body: { error: 'panel_changed' } }) });
  // What stood on the page when each press on Submit began (kept over a reload).
  await page.addInitScript(() => { let seen = null;
    const rows = () => [...document.querySelectorAll('#pts-body tr')].map((tr) => ({ id: tr.dataset.speaker, name: tr.querySelector('.sp-cell .muted')?.textContent || '', pts: tr.querySelector('input[type="number"]').value, rank: tr.querySelector('select').value }));
    window.__rows = rows; for (const type of ['pointerdown', 'keydown']) window.addEventListener(type, (e) => { seen = rows(); window.__on = Boolean(e.target.closest?.('#asg-submit')); }, true); // did the press begin on Submit?
    window.addEventListener('click', (e) => { if (e.target.closest?.('#asg-submit')) sessionStorage.setItem('presses', JSON.stringify([...JSON.parse(sessionStorage.getItem('presses') || '[]'), seen])); }, true); });
  const ready = () => page.waitForFunction(() => typeof R !== 'undefined' && asgReady && R.assigned && document.getElementById('asg-submit'));
  await page.goto(server.url + '?flags=assignedRounds:on' + LINK); await accept(page); await openPanel(page, 'panel-0001'); await ready();
  await page.evaluate(() => { R.ballot = { ...R.ballot, winner: 'aff', pts: { '1N': 1, '2N': 2 }, ranks: { '1N': 3, '2N': 4 }, rfd: 'Clear.' }; save(); showTab('setup'); showTab('ballot'); });
  const rows = () => page.evaluate(() => __rows().slice(0, 2)), last = new Map(), loose = new Set(), trail = []; let value = 100, off = false, checked = 0;
  const next = () => { value += 1; return String((value % 900) / 10 + 5).slice(0, 4); }, note = (name, v) => { const s = name ? who(name) : -1; if (s < 0) loose.add(Number(v)); else last.set(s, Number(v)); };
  const change = (names) => { aff = names; given[++version] = names; }, other = (i) => who(aff[1 - i] || '');
  const hear = () => page.evaluate(() => asgClient.load()), box = (i) => page.locator(`[data-bind="ballot.pts.${ids[i]}"]`);
  const type = async (i) => { await box(i).focus(); const v = next(), r = (await rows())[i]; await page.keyboard.press('Control+A'); await page.keyboard.type(v); note(r.name, v); };
  const pressed = () => page.evaluate(() => JSON.parse(sessionStorage.getItem('presses') || '[]').length);
  const act = {
    type: () => type(one([0, 1])),
    fill: async () => { for (const i of [0, 1]) if (!(await rows())[i].pts) await type(i); const r = await rows(); if (r.some((x) => !x.rank)) for (const i of [0, 1]) await page.locator('#rank-sel-' + ids[i]).evaluate((el, v) => { el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); }, String(i + 1)); },
    ranks: async () => { const i = one([0, 1]); await page.locator('#rank-sel-' + ids[i]).evaluate((el, v) => { el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); }, one(['1', '2'])); },
    leave: async () => { await page.locator('#b-rfd').focus(); await page.waitForTimeout(20); },
    words: async () => { await page.locator('#b-rfd').focus(); await page.keyboard.type('x'); },
    name: async () => { const i = one([0, 1]), r = await rows(), free = TEAM.filter((_, s) => s !== who(r[1 - i].name)), name = one(one(free)); // the judge types a name where the organizer gives none
      if (await page.evaluate(([d, v]) => { const el = document.querySelector(`#tab-setup [data-bind="aff.${d}"]`); if (el.readOnly) return false; el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); showTab('setup'); showTab('ballot'); return true; }, ['d' + (i + 1), name])) { const x = (await rows())[i]; if (x.pts) note(name, x.pts); } },
    swap: () => change([aff[1], aff[0]]),
    replace: () => { const i = one([0, 1]), free = TEAM.filter((_, s) => s !== other(i) && s !== who(aff[i] || '')), names = [...aff]; names[i] = one(one(free)); change(names); },
    correct: () => { const i = one([0, 1]); if (!aff[i]) return; const names = [...aff]; names[i] = one(TEAM[who(aff[i])]); change(names); },
    remove: () => { const i = one([0, 1, 2]); change(aff.map((x, j) => (i === 2 || i === j ? '' : x))); },
    give: () => { const names = [...aff]; for (const i of [0, 1]) if (!names[i]) names[i] = one(TEAM.find((_, s) => s !== who(names[1 - i] || '') && rnd() < 0.6) || TEAM[who(names[1 - i] || '') === 2 ? 3 : 2]); change(names); },
    quiet: async () => { if (off || (await page.evaluate(() => ['waiting', 'sending'].includes(asgClient.itemOf(R.assigned.meetId, R.assigned.panelId)?.status)))) return; act[one(['swap', 'replace', 'correct', 'remove', 'give'])](); const names = aff; delete given[version]; version = Math.max(...Object.keys(given).map(Number)); given[version] = names; await hear(); }, // only a name: the version stays
    hear, late: () => page.evaluate(() => { asgClient.load(); }),
    net: async () => { off = !off; await page.context().setOffline(off); },
    reload: async () => { if (off) return; await page.reload(); await ready(); await page.evaluate(() => showTab('ballot')); },
    send: async () => { const b = page.locator('#asg-submit'); if (!(await b.isVisible()) || !(await b.isEnabled())) return; const had = await pressed(), how = one(viewport.width < 820 ? ['tap', 'tap', 'mouse', 'Enter'] : ['mouse', 'mouse', 'Enter']);
      if (how === 'Enter') { await b.focus(); await page.keyboard.press('Enter'); } else { await b.evaluate((el) => el.scrollIntoView({ block: 'center' })); const at = await b.boundingBox(); if (!at) return; const x = at.x + at.width / 2, y = at.y + (rnd() < 0.7 ? 5 : at.height - 5); if (how === 'tap') await page.touchscreen.tap(x, y); else await page.mouse.click(x, y, { delay: 100 }); }
      if (await page.evaluate(() => window.__on) && await b.isVisible()) assert.equal(await pressed(), had + 1, 'a press on Submit was lost: ' + how + ', ' + trail.slice(-9).join(' > ')); }, // not when the page moved before the press began, or the ballot went in at that very moment and the button is gone
  };
  act.go = async () => { if (off) await act.net(); await hear(); await act.fill(); if (rnd() < 0.5) await act.leave(); await act.send(); }; // a whole ballot
  const bag = ['go', 'go', 'go', 'type', 'type', 'type', 'fill', 'fill', 'fill', 'ranks', 'leave', 'words', 'name', 'swap', 'swap', 'quiet', 'quiet', 'quiet', 'replace', 'replace', 'correct', 'remove', 'give', 'give', 'hear', 'hear', 'hear', 'hear', 'late', 'net', 'reload', 'send', 'send', 'send', 'send', 'send', 'send'];
  const num = (v) => (v === '' ? null : Number(v));
  for (let i = 0; i < steps; i++) {
    const name = one(bag), was = await rows(); trail.push(name); await act[name](); await page.waitForTimeout(name === 'send' || name === 'net' ? 60 : 15); const now = await rows();
    const where = `seed ${seed}, step ${i}: ${trail.slice(-12).join(' > ')} | given ${JSON.stringify(aff)} | was ${JSON.stringify(was)} | now ${JSON.stringify(now)}`;
    // On the page: a number beside a student is the one last typed for that student, and one who was on the team in every list since then keeps it.
    for (const r of now) if (r.name && r.pts && !loose.has(num(r.pts))) assert.equal(num(r.pts), last.get(who(r.name)), 'a number beside another student. ' + where);
    if (!['type', 'fill', 'name'].includes(name)) for (const a of was) for (const b of now) if (a.name && a.pts && key(a.name) === key(b.name) && served.slice(since).every((names) => names.some((x) => who(x) === who(a.name)))) assert.equal(b.pts, a.pts, 'a number was lost. ' + where);
    if (served.length && now.every((r, j) => key(r.name) === key(served.at(-1)[j]))) since = served.length - 1; // the page shows the newest list
    // At the server: each student's number and rank are the ones beside that name at a press.
    const sent = calls.filter((c) => c.path.endsWith('/ballots')), presses = await page.evaluate(() => JSON.parse(sessionStorage.getItem('presses') || '[]'));
    for (const c of sent.slice(checked)) {
      const { points, ranks } = c.body.payload, names = given[c.body.panel_version]; if (c.body.panel_version === version) got++;
      const fits = (press) => ids.every((id, j) => { const row = names[j] ? press.find((r) => key(r.name) === key(names[j])) : press[j]; return row && num(row.pts) === points[id] && num(row.rank) === ranks[id]; });
      assert.ok(presses.some(fits), `sent ${JSON.stringify([points, ranks])} for ${JSON.stringify(names)}, last press ${JSON.stringify(presses.at(-1)?.slice(0, 2))}. ${where}`);
    }
    checked = sent.length;
  }
  assert.deepEqual(errors, []); assert.ok(got >= steps / 60, got + ' ballots taken, ' + checked + ' sent');
});
