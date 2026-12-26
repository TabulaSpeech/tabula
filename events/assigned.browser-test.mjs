// Speech Events: assigned rounds in the real built app with a fake server (context.route): the switch off, the link,
// My rounds at 390 px and 1280 px, opening a round, and Submit to organiser offline then online. Fictional data only.
// The "on" build is the same build with ASSIGNED_ROUNDS_ON set to true in its copy of assigned-flags.js.
// CHANGED: the words on screen say "organizer" (they said "organiser"): the rest of both apps is in US spelling.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, mkdtempSync, readFileSync, writeFileSync, rmSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, extname } from 'node:path';
import { build } from '../build-events.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const ORIGIN = 'https://events.tabulaspeech.dev';
const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const TOKEN = 'L'.repeat(40), DEVICE = 'D'.repeat(40);
const LINK = '#/meet/meet-0001/link/' + TOKEN;
// A neutral placeholder: the real statement text never appears in public code.
const STATEMENT = { version: 'test-1', text: 'Placeholder statement.' };
// The server always sends each round's kind and the meet's kinds.
const ROUNDS = { schema_version: 2, statement: STATEMENT, meet_ends: Date.now() + 8 * 60 * 60 * 1000, kinds: ['speech'], rounds: [
  { kind: 'speech', panel_id: 'panel-0001', panel_version: 1, round: 'Round 2', start: Date.now() - 5 * 60 * 1000, room: 'D-12', event: { id: 'hi', name: 'Humorous Interpretation' },
    rules: { points: { min: 70, max: 100, step: 1 } }, state: 'open', speakers: [{ code: 'B07', order: 2 }, { code: 'A12', order: 1 }] },
  { kind: 'speech', panel_id: 'panel-0002', panel_version: 1, round: 'Round 3', start: Date.now() + 3 * 60 * 60 * 1000, room: 'D-14', event: { id: 'oo', name: 'Original Oratory' },
    rules: { points: { min: 70, max: 100, step: 1 } }, state: 'open', speakers: [{ code: 'C33', order: 1 }] },
] };

// CHANGED: the time is in the device's own clock style (was 24-hour, /^Received at \d\d:\d\d\.$/), as the "Saved" line beside it.
const RECEIVED = /^Received at \d{1,2}:\d\d\s[AP]M\.$/;
let temp = null, outOff = null, outOn = null;
function builds() {
  if (outOff) return;
  temp = mkdtempSync(join(tmpdir(), 'events-assigned-'));
  // CHANGED: the app as built has the switch on; the way back (scripts/rounds-off.mjs) builds it off.
  outOn = build(join(temp, 'on'));
  outOff = build(join(temp, 'off'), undefined, { ...process.env, ASSIGNED_ROUNDS: 'off' });
}
test.after(() => { if (temp) rmSync(temp, { recursive: true, force: true }); });

// over: { device, accept, checkin, ballots } answers that replace the default ones, each () => { status, body }.
// profile(): the answer to GET /api/v1/me/profile (signed out by default).
async function fixture(t, { on = true, width = 1280, over = {}, profile = () => ({ status: 401, body: {} }) } = {}) {
  builds();
  const out = on ? outOn : outOff;
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const mobile = width < 820;
  const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width, height: 844 }, isMobile: mobile, hasTouch: mobile });
  const calls = [], errors = [];
  let accepted = false; // the fake server asks for the statement until the judge accepts it
  context.on('page', (page) => page.on('pageerror', (e) => errors.push(e.message)));
  // A fake push subscription and notification tray (the test context blocks real service workers).
  await context.addInitScript(() => {
    window.__tray = [];
    // With 'fake.nosub' in storage the device has no subscription and no permission yet: subscribe() makes one, and
    // requestPermission() counts the asks (window.__asked) and says yes.
    window.__asked = 0; window.__perm = 'default'; window.__sub = null;
    try { Object.defineProperty(Notification, 'permission', { get: () => (localStorage.getItem('fake.nosub') ? window.__perm : 'granted') }); Notification.requestPermission = async () => { window.__asked++; window.__perm = 'granted'; return 'granted'; }; } catch {}
    const reg = { pushManager: {
      getSubscription: async () => (localStorage.getItem('fake.nosub') ? window.__sub : ({ toJSON: () => ({ endpoint: 'https://push.example/sub-1', keys: { p256dh: 'BKey1', auth: 'auth1' } }) })),
      subscribe: async (o) => { window.__subOpts = { userVisibleOnly: o.userVisibleOnly, key: o.applicationServerKey.length }; window.__sub = { toJSON: () => ({ endpoint: 'https://push.example/new', keys: { p256dh: 'BKey2', auth: 'auth2' } }) }; return window.__sub; },
    }, getNotifications: async () => window.__tray };
    if (navigator.serviceWorker) navigator.serviceWorker.getRegistration = async () => reg;
  });
  await context.route('**/*', async (route) => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== ORIGIN) return route.fulfill({ contentType: 'text/html', body: '<h1>Elsewhere</h1>' });
    if (url.pathname === '/api/v1/me/profile') { const p = profile(); return route.fulfill({ status: p.status, json: p.body }); }
    if (url.pathname === '/api/v1/meets' || url.pathname.startsWith('/api/v1/meets/')) {
      calls.push({ method: req.method(), path: url.pathname, headers: req.headers(), body: req.postDataJSON?.() ?? null });
      const name = url.pathname.split('/').pop().replace('-', '');
      if (over[name]) { const o = over[name](); if (name === 'accept' && o.status < 300) accepted = true; return route.fulfill({ status: o.status, json: o.body }); }
      if (url.pathname === '/api/v1/meets') return route.fulfill({ json: { meets: [{ id: 'meet-0001' }] } });
      if (url.pathname.endsWith('/push') || url.pathname.endsWith('/check-in') || url.pathname.endsWith('/renew')) return route.fulfill({ status: 204, body: '' });
      if (url.pathname.endsWith('/device')) return route.fulfill({ json: { device_token: DEVICE } });
      if (url.pathname.endsWith('/accept')) { accepted = calls.at(-1).body.version === STATEMENT.version; return route.fulfill({ status: accepted ? 200 : 409, json: {} }); }
      if (url.pathname.endsWith('/my-rounds')) return accepted ? route.fulfill({ json: ROUNDS }) : route.fulfill({ status: 403, json: { error: 'statement_required', statement: STATEMENT } });
      return route.fulfill({ json: { state: 'submitted', ballot_id: 'b-1' } });
    }
    const file = join(out, url.pathname === '/' ? 'index.html' : url.pathname);
    if (!existsSync(file)) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ contentType: MIME[extname(file)] || 'application/octet-stream', body: readFileSync(file) });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  return { page, context, calls, errors };
}
const ready = (page) => page.locator('html[data-ready="true"]').waitFor();
// The accept screen shows the server's statement as text; Accept posts its version, then My rounds loads.
async function accept(page) {
  await page.locator('[data-asg-continue]').click(); // the link page: nothing is sent before this tap
  await page.locator('[data-asg-statement]', { hasText: 'Placeholder statement.' }).waitFor();
  await page.locator('[data-asg-accept]').click();
}

// Why: a build with the switch off is the way back.
// With it off, a link must add nothing to the page and call nothing; the token only leaves the address.
test('switch off: a link adds no My rounds and calls nothing; the token leaves the address', async (t) => {
  const { page, calls, errors } = await fixture(t, { on: false });
  await page.goto(ORIGIN + '/' + LINK);
  await ready(page);
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => location.hash), '#/');
  assert.equal(await page.locator('#nav-meet, .asg-row, [data-vact="asg-submit"]').count(), 0);
  // A link opened while the page is already open leaves the address too.
  await page.evaluate((h) => { location.hash = h; }, LINK);
  await page.waitForFunction(() => location.hash === '#/');
  assert.deepEqual(calls, []);
  assert.deepEqual(errors, []);
});

for (const width of [390, 1280]) {
  // Why: judges use phones in the hall and laptops at a desk.
  // My rounds must fit both with no sideways scroll, with each Open button on screen and big enough to tap on a phone
  // (44 px); the link is exchanged once and leaves the address, and the judge accepts the server's statement (a neutral
  // placeholder) before the rounds show.
  test(`switch on at ${width} px: the link is exchanged once and My rounds fits the screen`, async (t) => {
    const { page, calls, errors } = await fixture(t, { width });
    await page.goto(ORIGIN + '/' + LINK);
    await ready(page);
    await accept(page);
    await page.locator('.asg-row [data-asg-open]').first().waitFor();
    assert.equal(await page.evaluate(() => location.hash), '#/meet/meet-0001');
    // assert.deepEqual(calls.filter((c) => !c.path.endsWith('/push') && c.path !== '/api/v1/meets').map((c) => c.method + ' ' + c.path), ['POST /api/v1/meets/meet-0001/device', 'GET /api/v1/meets/meet-0001/my-rounds', // CHANGED: the server's public push key (no session) may be read at start
    assert.deepEqual(calls.filter((c) => !c.path.endsWith('/push') && !c.path.endsWith('/push/key') && c.path !== '/api/v1/meets').map((c) => c.method + ' ' + c.path), ['POST /api/v1/meets/meet-0001/device', 'GET /api/v1/meets/meet-0001/my-rounds',
      'POST /api/v1/meets/meet-0001/accept', 'GET /api/v1/meets/meet-0001/my-rounds']);
    assert.deepEqual(calls.find((c) => c.path.endsWith('/accept')).body, { version: 'test-1' });
    assert.equal(calls.find((c) => c.path.endsWith('/my-rounds')).headers['x-tabula-device'], DEVICE);
    assert.deepEqual(await page.locator('[data-asg-status]').evaluateAll((els) => els.map((e) => e.textContent.trim())), ['Now', 'Upcoming']);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll');
    for (const b of await page.locator('[data-asg-open]').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON()))) {
      assert.ok(b.left >= 0 && b.right <= width, 'on screen'); assert.ok(b.height >= (width < 820 ? 44 : 32), 'tall enough to tap or click: ' + b.height);
    }
    assert.deepEqual(errors, []);
  });
}

// Why: the round's range reached the device, but the Rank screen had no rating field, so no judge could give one.
test('switch on: the Rank screen offers ratings in the round\'s range, and they go with the ballot', async (t) => {
  const { page, calls, errors } = await fixture(t);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(ORIGIN + '/' + LINK);
  await ready(page);
  await accept(page);
  await page.locator('[data-asg-open="panel-0001"]').click();
  await page.waitForFunction(() => /^#\/round\//.test(location.hash));
  const id = await page.evaluate(() => location.hash.split('/')[2]);
  await page.goto(ORIGIN + '/#/rank/' + id);
  const boxes = page.locator('.rate-num');
  await boxes.nth(1).waitFor();
  assert.equal(await boxes.count(), 2);
  await page.getByText('Points from 70 to 100 are optional. Give them to every speaker, or to none.').waitFor();
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    const tops = await page.locator('.bar-nav a.b:visible').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.top), r.top >= 0, r.right <= innerWidth]; }));
    assert.equal(new Set(tops.map((x) => x[0])).size, 1, 'the header links stand in one row at ' + width);
    assert.ok(tops.every((x) => x[1] && x[2]), 'every header link is on the screen at ' + width);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('#keep-order').click();
  await page.locator('#problems', { hasText: 'Every speaker has a rank.' }).waitFor();
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '-none.png', fullPage: true });
  await boxes.first().fill('95');
  await boxes.first().blur();
  await page.locator('#problems', { hasText: 'or clear every rating.' }).waitFor();
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '-one.png', fullPage: true });
  await boxes.nth(1).fill('88');
  await boxes.nth(1).blur();
  await page.locator('#problems', { hasText: 'Every speaker has a rank and a rating.' }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no sideways scroll at 390 px');
  await page.goto(ORIGIN + '/#/review/' + id);
  await page.locator('[data-vact="asg-submit"]').click();
  await page.locator('[data-asg-line]', { hasText: /^Received at/ }).waitFor();
  assert.deepEqual(calls.filter((c) => c.path.endsWith('/ballots')).at(-1).body.payload.ratings, { A12: 95, B07: 88 });
  assert.deepEqual(errors, []);
});

// Why: judges lose signal in school halls.
// A ballot submitted offline must stay on the device and be sent once when the device is back online, with the receipt
// time on screen. The round carries meet_id and panel_id, shows the codes reminder, and never enters the local History.
test('switch on: open a round in speaking order, submit offline, then it sends once online', async (t) => {
  const { page, context, calls, errors } = await fixture(t);
  await page.goto(ORIGIN + '/' + LINK);
  await ready(page);
  await accept(page);
  await page.locator('[data-asg-open="panel-0001"]').click();
  await page.waitForFunction(() => /^#\/round\//.test(location.hash));
  const id = await page.evaluate(() => location.hash.split('/')[2]);
  const room = await page.evaluate((rid) => JSON.parse(localStorage.getItem('tabulaEvents.rooms.v1')).find((r) => r.id === rid), id);
  assert.deepEqual(room.entries.map((e) => e.code), ['A12', 'B07'], 'the organizer\'s speaking order');
  assert.equal(room.assigned.panelId, 'panel-0001');
  assert.deepEqual([room.meet_id, room.panel_id], ['meet-0001', 'panel-0001']);
  // The judge ranks both speakers (as the Rank screen saves them), then opens Review.
  await page.evaluate((rid) => {
    const rooms = JSON.parse(localStorage.getItem('tabulaEvents.rooms.v1'));
    const r = rooms.find((x) => x.id === rid);
    r.entries.forEach((e, i) => { e.rank = String(i + 1); e.status = 'done'; e.notes = 'Fictional comment ' + (i + 1) + '.'; });
    r.state = 'review';
    localStorage.setItem('tabulaEvents.rooms.v1', JSON.stringify(rooms));
  }, id);
  await page.goto(ORIGIN + '/#/round/' + id + '/review');
  await page.reload();
  await ready(page);
  await page.locator('[data-vact="asg-submit"]').waitFor();
  assert.equal(await page.locator('[data-asg-codes]').textContent(), 'Use entry codes, not names.');
  await context.setOffline(true);
  await page.locator('[data-vact="asg-submit"]').click();
  await page.locator('[data-asg-line]', { hasText: 'Saved on this device. It sends when you are online.' }).waitFor();
  assert.equal(calls.filter((c) => c.path.endsWith('/ballots')).length, 0);
  await context.setOffline(false);
  await page.locator('[data-asg-line]', { hasText: RECEIVED }).waitFor();
  await page.waitForTimeout(300);
  const sent = calls.filter((c) => c.path.endsWith('/ballots'));
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].body.payload.ranks, { A12: 1, B07: 2 });
  assert.equal(sent[0].body.kind, 'speech', 'the ballot says which app sent it');
  assert.equal(sent[0].body.rev, 1);
  // The round never enters the local History.
  await page.goto(ORIGIN + '/#/history');
  await page.locator('#screen-title').waitFor();
  assert.equal(await page.locator('#screen').getByText('Humorous Interpretation').count() + await page.locator('#screen').getByText('A12').count(), 0);
  assert.deepEqual(errors, []);
});

// Why: the message "You are signed in to this meet" lay over "Not now" on a phone. It must stand on the page, and
// nothing may lie over the buttons under the statement.
test('after the link the statement stands alone and its buttons are free', async (t) => {
  const { page, errors } = await fixture(t, { width: 390 });
  await page.goto(ORIGIN + '/' + LINK);
  await ready(page);
  await page.locator('[data-asg-continue]').click();
  await page.locator('[data-asg-statement]').waitFor();
  // CHANGED: the statement is read alone: no line above it says that the judge is signed in.
  await page.locator('#screen-title', { hasText: /^Statement$/ }).waitFor();
  assert.deepEqual([await page.locator('[data-asg-note]').count(), await page.locator('.toast').count()], [0, 0]);
  for (const name of ['Not now', 'Accept']) await page.locator('#asg-body').getByText(name, { exact: true }).click({ trial: true });
  assert.deepEqual(errors, []);
});

// Why: the line about a meet that did not open stayed, and later hid a good list. It must go when the judge leaves.
test('a meet that does not open says why, and the line is gone after the judge leaves', async (t) => {
  const { page, errors } = await fixture(t);
  await page.goto(ORIGIN + '/' + LINK);
  await ready(page);
  await accept(page);
  await page.locator('.asg-row').first().waitFor();
  await page.evaluate(() => { location.hash = '#/meet/meet-9999'; });
  await page.locator('[data-asg-link-msg]').waitFor();
  await page.evaluate(() => { location.hash = '#/'; });
  await page.waitForFunction(() => !document.querySelector('#asg-body'));
  await page.evaluate(() => { location.hash = '#/meet/meet-0001'; });
  await page.locator('.asg-row').first().waitFor();
  assert.equal(await page.locator('[data-asg-link-msg]').count(), 0);
  assert.deepEqual(errors, []);
});

// Why: after Submit went through, the page still said "saved only on this device" and "Ranks not sent". Each state must
// read true on the whole page with no reload, and an own round's words must not show.
test('Review says where the ballot is: not sent, waiting, sent, changed, refused', async (t) => {
  let refuse = false;
  const { page, context, errors } = await fixture(t, { width: 390, over: { ballots: () => (refuse ? { status: 422, body: { error: 'invalid', text: 'Placeholder refusal.' } } : { status: 200, body: { state: 'submitted', ballot_id: 'b-1' } }) } });
  await openRanked(page);
  const says = async (label, save) => {
    await page.locator('#review-status', { hasText: new RegExp('^\\s*' + label + '\\s*$') }).waitFor();
    // CHANGED: the state stands once at the top, and one line under Submit says the rest (was a second pill and a paragraph).
    assert.deepEqual([await page.locator('#ranks-state').count(), await page.locator('#review-save').innerText()], [0, '']);
    assert.match(await page.locator('[data-asg-line]').innerText(), save, label);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll');
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '-state-' + label.replace(/ /g, '-') + '.png', fullPage: true });
  };
  await page.getByText('The organizer gets this reason. Write for the students: they may read this.').waitFor(); // CHANGED: the organiser may give it to the students
  assert.equal(await page.getByText('goes to every student in the room').count(), 0);
  await says('Not sent', /^$/);
  await context.setOffline(true);
  await page.locator('[data-vact="asg-submit"]').click();
  await says('Waiting to be sent', /^Saved on this device\. It sends when you are online\.$/);
  assert.equal(await page.evaluate(() => document.activeElement.dataset.key), 'asg-submit', 'the button keeps the focus');
  await context.setOffline(false);
  await says('Sent', RECEIVED);
  await page.locator('#review-comments').getByRole('button', { name: 'Reason for rank' }).click();
  await page.locator('[data-key="edit-reason"]').click();
  await page.locator('#edit-reason-box').fill('A fictional later reason.');
  await page.locator('[data-key="edit-reason"]').click();
  await page.keyboard.press('Escape');
  await says('Changes not sent', /^Changes not sent\.$/);
  refuse = true;
  await page.locator('[data-vact="asg-submit"]').click();
  await says('Refused', /^The organizer did not take this ballot\. Check it and send again\.$/);
  assert.deepEqual(errors, []);
});

// Why: the server may refuse with a text of its own (for this device, this account or this check-in).
// The app must show exactly that text (neutral placeholders here) and drop the link token on the device-only refusal.
test('server texts: device message, cannot_accept and check-in refusal are shown as sent', async (t) => {
  const device = await fixture(t, { over: { device: () => ({ status: 403, body: { error: 'device_gated', text: 'Placeholder device message.' } }) } });
  await device.page.goto(ORIGIN + '/' + LINK);
  await ready(device.page);
  await device.page.locator('[data-asg-continue]').click();
  await device.page.locator('[data-asg-link-msg]', { hasText: 'Placeholder device message. To try again, open the link again (in your email, or the one you were given).' }).waitFor();
  assert.equal(await device.page.locator('[data-asg-continue]').count(), 0, 'the token is gone: no Continue');
  const refuse = await fixture(t, { over: { accept: () => ({ status: 403, body: { error: 'cannot_accept', text: 'Placeholder refusal.' } }) } });
  await refuse.page.goto(ORIGIN + '/' + LINK);
  await ready(refuse.page);
  await refuse.page.locator('[data-asg-continue]').click();
  await refuse.page.locator('[data-asg-statement]').waitFor();
  await refuse.page.locator('[data-asg-accept]').click();
  await refuse.page.locator('[data-asg-msg]', { hasText: 'Placeholder refusal.' }).waitFor();
  const { page, errors } = await fixture(t, { over: { checkin: () => ({ status: 403, body: { error: 'not_available', text: 'Placeholder unavailable text.' } }) } });
  await page.goto(ORIGIN + '/' + LINK);
  await ready(page);
  await accept(page);
  await page.locator('[data-asg-checkin]').click();
  await page.locator('[data-asg-msg]', { hasText: 'Placeholder unavailable text.' }).waitFor();
  assert.deepEqual(errors, []);
});

// Opens round panel-0001 through the link, ranks it, and opens its Review screen. -> the room id.
async function openRanked(page) {
  await page.goto(ORIGIN + '/' + LINK);
  await ready(page);
  await accept(page);
  await page.locator('[data-asg-open="panel-0001"]').click();
  await page.waitForFunction(() => /^#\/round\//.test(location.hash));
  const id = await page.evaluate(() => location.hash.split('/')[2]);
  await page.evaluate((rid) => {
    const rooms = JSON.parse(localStorage.getItem('tabulaEvents.rooms.v1'));
    const r = rooms.find((x) => x.id === rid);
    r.entries.forEach((e, i) => { e.rank = String(i + 1); e.status = 'done'; e.notes = 'Fictional comment ' + (i + 1) + '.'; });
    r.state = 'review';
    localStorage.setItem('tabulaEvents.rooms.v1', JSON.stringify(rooms));
  }, id);
  await page.goto(ORIGIN + '/#/round/' + id + '/review');
  await page.reload();
  await ready(page);
  return id;
}
const outboxOf = (page) => page.evaluate(() => Object.values(JSON.parse(localStorage.getItem('tabulaEvents.assignedOutbox.v1') || '{}')));
const roomOf = (page, id) => page.evaluate((rid) => (JSON.parse(localStorage.getItem('tabulaEvents.rooms.v1')) || []).find((r) => r.id === rid) || null, id);

// Why: 403 not_available with scope "row" stops the outbox for good.
// The room and the ballot are deleted at once. With scope "device" the ballot is held and the room hidden (it cannot be
// opened), and nothing is sent again.
test('not_available: scope row deletes the room at once; scope device holds the ballot and hides the room', async (t) => {
  const row = await fixture(t, { over: { ballots: () => ({ status: 403, body: { error: 'not_available', scope: 'row', text: 'Placeholder row text.' } }) } });
  const rowId = await openRanked(row.page);
  await row.page.locator('[data-vact="asg-submit"]').click();
  await row.page.waitForFunction(() => Object.keys(JSON.parse(localStorage.getItem('tabulaEvents.assignedOutbox.v1') || '{}')).length === 0);
  await row.page.getByText('Placeholder row text.').first().waitFor();
  assert.equal(await roomOf(row.page, rowId), null, 'the draft is never readable again');
  const dev = await fixture(t, { over: { ballots: () => ({ status: 403, body: { error: 'not_available', scope: 'device', text: 'Placeholder device text.' } }) } });
  const devId = await openRanked(dev.page);
  await dev.page.locator('[data-vact="asg-submit"]').click();
  await dev.page.waitForFunction(() => Object.values(JSON.parse(localStorage.getItem('tabulaEvents.assignedOutbox.v1') || '{}')).some((x) => x.status === 'held'));
  assert.notEqual(await roomOf(dev.page, devId), null, 'the room stays on the device');
  await dev.page.goto(ORIGIN + '/#/');
  await dev.page.reload(); await ready(dev.page);
  await dev.page.evaluate((rid) => { location.hash = '#/round/' + rid + '/review'; }, devId);
  await dev.page.waitForFunction(() => location.hash === '#/', null, { timeout: 5000 }); // hidden: it cannot be opened
  await dev.page.evaluate(() => window.dispatchEvent(new Event('online')));
  await dev.page.waitForTimeout(300);
  assert.equal(dev.calls.filter((c) => c.path.endsWith('/ballots')).length, 1, 'not sent again before a session change');
  assert.deepEqual([row.errors, dev.errors], [[], []]);
});

// Why: a new link exchange gives the device a new token.
// A held ballot must go again with it, not wait for a session change that may never come (a judge with no account).
test('not_available, scope device: a new link exchange sends the held ballot again', async (t) => {
  let n = 0;
  const dev = await fixture(t, { over: { ballots: () => (++n === 1 ? { status: 403, body: { error: 'not_available', scope: 'device', text: 'Placeholder device text.' } } : { status: 200, body: { state: 'submitted', ballot_id: 'b-1' } }) } });
  await openRanked(dev.page);
  await dev.page.locator('[data-vact="asg-submit"]').click();
  await dev.page.waitForFunction(() => Object.values(JSON.parse(localStorage.getItem('tabulaEvents.assignedOutbox.v1') || '{}')).some((x) => x.status === 'held'));
  await dev.page.goto(ORIGIN + '/' + LINK);
  await dev.page.locator('[data-asg-continue]').click();
  await dev.page.waitForFunction(() => Object.values(JSON.parse(localStorage.getItem('tabulaEvents.assignedOutbox.v1') || '{}')).some((x) => x.status === 'sent'));
  assert.equal(dev.calls.filter((c) => c.path.endsWith('/ballots')).length, 2);
  assert.deepEqual(dev.errors, []);
});

// Why: a rounds answer to a call sent before a session change must not bring the hidden rounds back under the new session (on a shared phone, the next person would see them).
test('session change while My rounds loads: the late answer does not show the hidden rounds again', async (t) => {
  // CHANGED: an account-only meet (a link meet does not hide on a session change now); the session changes from
  // account A to account B. The old setup:
  //   let signedIn = false; (profile: 401 until signedIn) ... page.goto(ORIGIN + '/' + LINK); await ready(page); await accept(page);
  //   ... signedIn = true;
  let who = 'Account A';
  const { page, context, errors } = await fixture(t, { profile: () => ({ status: 200, body: { displayName: who, account_mark: ('acct-mark-' + who).replace(/[^A-Za-z0-9]/g, '-').padEnd(24, 'x'), programs: [] } }), over: { myrounds: () => ({ status: 200, body: ROUNDS }) } });
  await context.addInitScript(() => { if (!localStorage.getItem('tabulaEvents.assignedMeet.v1')) { localStorage.setItem('tabulaEvents.assignedMeet.v1', JSON.stringify({ meetId: 'meet-0001' })); localStorage.setItem('tabulaEvents.assignedAccepted.v1', JSON.stringify({ 'meet-0001': 'test-1' })); } });
  await page.goto(ORIGIN + '/#/meet'); await ready(page);
  await page.locator('.asg-row [data-asg-open]').first().waitFor();
  let release;
  const gate = new Promise((r) => { release = r; });
  await page.route(/\/my-rounds$/, async (route) => { await gate; await route.fulfill({ json: ROUNDS }); });
  // Check again runs a session check first (it sees A), then asks for My rounds: the session changes while that call is out.
  // await page.locator('[data-asg-reload]').click(); // CHANGED: waits for the My rounds call before the session changes
  await Promise.all([page.waitForRequest(/\/my-rounds$/), page.locator('[data-asg-reload]').click()]);
  who = 'Account B';
  await page.evaluate(() => window.dispatchEvent(new Event('online'))); // back online: the session check sees B
  await page.waitForFunction(() => 'meet-0001' in JSON.parse(localStorage.getItem('tabulaEvents.assignedHidden.v1') || '{}'));
  release();
  await page.waitForTimeout(400);
  const hidden = await page.evaluate(() => JSON.parse(localStorage.getItem('tabulaEvents.assignedHidden.v1'))['meet-0001']);
  assert.deepEqual(hidden, { shown: [] }, 'the late answer showed nothing again');
  assert.deepEqual(errors, []);
});

// Why: the link token is a one-time secret.
// Opening the link page alone sends nothing, the token leaves the address at once, is never stored, and is dropped when
// the judge leaves; after link_invalid, "Ask for a new link" sends only it.
test('link page: no request on open, never stored, dropped on leaving; Ask for a new link sends only the token', async (t) => {
  const { page, calls, errors } = await fixture(t, { over: { device: () => ({ status: 403, body: { error: 'link_invalid' } }) } });
  await page.goto(ORIGIN + '/' + LINK);
  await ready(page);
  await page.locator('[data-asg-continue]').waitFor();
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => location.hash), '#/meet/meet-0001');
  // assert.equal(calls.filter((c) => !c.path.endsWith('/push') && c.path !== '/api/v1/meets').length, 0, 'nothing is sent before Continue'); // CHANGED: the server's public push key (no session) may be read at start
  assert.equal(calls.filter((c) => !c.path.endsWith('/push') && !c.path.endsWith('/push/key') && c.path !== '/api/v1/meets').length, 0, 'nothing is sent before Continue');
  assert.equal((await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }))).includes(TOKEN), false);
  await page.locator('[data-asg-continue]').click();
  await page.locator('[data-asg-renew]').click();
  await page.locator('[data-asg-link-msg]', { hasText: 'Thank you. If a new link can be sent, it will come by email.' }).waitFor();
  const renew = calls.find((c) => c.path.endsWith('/links/renew'));
  assert.deepEqual([renew.path, renew.body], ['/api/v1/meets/meet-0001/links/renew', { token: TOKEN }]);
  // A second link page, left before Continue: the token is dropped.
  await page.goto(ORIGIN + '/' + LINK);
  await ready(page);
  await page.locator('[data-asg-continue]').waitFor();
  await page.evaluate(() => { location.hash = '#/history'; });
  await page.evaluate(() => { location.hash = '#/meet/meet-0001'; });
  await page.waitForTimeout(200);
  assert.equal(await page.locator('[data-asg-continue]').count(), 0, 'leaving the page dropped the token');
  assert.deepEqual(errors, []);
});

// Why: on a session change push must be registered again (the meet-free call first), and a link room, the device's, stays.
// The meet-free call first (with no device token), then each meet.
// CHANGED: the name said 'rooms hidden'; a link room now stays (only an account's room hides).
test('session change: a link room stays, push again with the meet-free call first', async (t) => {
  let signedIn = false;
  const { page, calls, errors } = await fixture(t, { profile: () => (signedIn ? { status: 200, body: { displayName: 'Fictional Judge', account_mark: 'acct-mark-Fictional-Judge', programs: [] } } : { status: 401, body: {} }) });
  const id = await openRanked(page);
  // Every registration of the first page has had its answer, so none lands after the count below.
  await page.waitForFunction(() => (JSON.parse(localStorage.getItem('tabulaEvents.assignedPush.v1') || '{"queue":[]}').queue || []).length === 0);
  await page.waitForTimeout(200);
  const before = calls.filter((c) => c.path.endsWith('/push')).length;
  signedIn = true;
  await page.goto(ORIGIN + '/#/');
  await page.reload();
  await ready(page);
  await page.waitForTimeout(500);
  const after = calls.filter((c) => c.path.endsWith('/push')).slice(before).map((c) => c.path);
  assert.equal(after[0], '/api/v1/meets/push', 'the meet-free call goes first');
  assert.ok(after.includes('/api/v1/meets/meet-0001/push'));
  assert.equal(calls.filter((c) => c.path === '/api/v1/meets/push').at(-1).headers['x-tabula-device'], undefined);
  // await page.evaluate((rid) => { location.hash = '#/round/' + rid + '/review'; }, id);
  // await page.waitForFunction(() => location.hash === '#/', null, { timeout: 5000 }); // hidden: it cannot be opened
  // assert.notEqual(await roomOf(page, id), null, 'kept on the device, hidden');
  // CHANGED: a link room is the device's: it is not hidden by a session change, and opens as before.
  await page.evaluate((rid) => { location.hash = '#/round/' + rid + '/review'; }, id);
  await page.waitForTimeout(400);
  assert.equal(await page.evaluate(() => location.hash.startsWith('#/round/')), true, 'the link room still opens');
  assert.notEqual(await roomOf(page, id), null, 'kept on the device');
  assert.deepEqual(errors, []);
});

// Why: the worker fetches a notice only on a live session the page saw; a check with no answer says nothing new, so the record keeps the last answered one (12 hours at most).
// CHANGED: the name said "offline ... sets no live session"; owner decision: no answer keeps the last answered check.
test('worker record: offline keeps signedIn and the last answered live session', async (t) => {
  let answer = { status: 200, body: { displayName: 'Fictional Judge', account_mark: 'acct-mark-Fictional-Judge', programs: [] } };
  const { page, errors } = await fixture(t, { profile: () => answer });
  const record = () => page.evaluate(() => new Promise((resolve) => {
    const open = indexedDB.open('tabula-assigned', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('kv');
    open.onsuccess = () => { const g = open.result.transaction('kv').objectStore('kv').get('worker:/'); g.onsuccess = () => resolve(g.result || null); };
  }));
  await page.goto(ORIGIN + '/#/meet');
  await ready(page);
  await page.waitForFunction(() => localStorage.getItem('tabulaEvents.assignedSession.v1') !== null);
  await page.waitForTimeout(300);
  assert.deepEqual([(await record()).signedIn, (await record()).sessionOk], [true, true]);
  answer = { status: 503, body: {} };
  await page.evaluate(() => window.dispatchEvent(new Event('online'))); // the push queue checks the session: no answer
  await page.waitForTimeout(400);
  // assert.deepEqual([(await record()).signedIn, (await record()).sessionOk], [true, false]); // CHANGED: no answer keeps the last answered check
  assert.deepEqual([(await record()).signedIn, (await record()).sessionOk], [true, true]);
  assert.deepEqual(errors, []);
});

// Why: alerts need the person's yes. The app must never ask by itself.
// On the "Turn on alerts" tap it asks once, subscribes with the server's public key, and registers every meet with the
// new subscription.
test('Turn on alerts: no ask before the tap; one ask, a subscription with the server key, then every meet registers', async (t) => {
  const key = Buffer.from(Uint8Array.from({ length: 65 }, (_, i) => (i === 0 ? 4 : i))).toString('base64url');
  const { page, context, calls, errors } = await fixture(t, { over: { key: () => ({ status: 200, body: { key } }) } });
  await context.addInitScript(() => localStorage.setItem('fake.nosub', '1'));
  await page.goto(ORIGIN + '/' + LINK);
  await ready(page);
  await accept(page);
  await page.locator('.asg-row [data-asg-open]').first().waitFor();
  assert.equal(await page.evaluate(() => window.__asked), 0, 'never asked by itself');
  assert.equal(calls.filter((c) => c.path.endsWith('/push')).length, 0, 'no subscription: nothing to register');
  await page.locator('[data-asg-alerts]').click();
  await page.waitForFunction(() => window.__sub !== null);
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => window.__asked), 1);
  assert.deepEqual(await page.evaluate(() => window.__subOpts), { userVisibleOnly: true, key: 65 });
  const push = calls.find((c) => c.path === '/api/v1/meets/meet-0001/push');
  assert.deepEqual(push.body, { push_token: { endpoint: 'https://push.example/new', keys: { p256dh: 'BKey2', auth: 'auth2' } } });
  assert.equal(await page.locator('[data-asg-alerts]').count(), 0, 'the button goes once alerts are on');
  assert.deepEqual(errors, []);
});

// Why: a round that is hidden while it is on screen (a gated answer, or a session change seen while the room is open) must leave the screen at once, not stay readable until the judge navigates away.
test('a hidden room leaves the screen at once', async (t) => {
  const { page, errors } = await fixture(t, { over: { ballots: () => ({ status: 403, body: { error: 'not_available', scope: 'device', text: 'Placeholder device text.' } }) } });
  await openRanked(page);
  await page.locator('[data-vact="asg-submit"]').click();
  await page.waitForFunction(() => !/^#\/round\//.test(location.hash), null, { timeout: 5000 });
  assert.equal(await page.getByText('Fictional comment 1.').count(), 0, 'the comments are not on screen');
  assert.deepEqual(errors, []);
});

// Why: 403 not_available on my-rounds is a gated answer for the meet: its rooms are hidden and the server's text shows.
test('gated my-rounds: the meet is hidden and the server text shows', async (t) => {
  let gated = false;
  const { page, errors } = await fixture(t, { over: { myrounds: () => (gated ? { status: 403, body: { error: 'not_available', text: 'Placeholder gate text.' } } : { status: 200, body: ROUNDS }) } });
  await page.goto(ORIGIN + '/' + LINK);
  await ready(page);
  await accept(page);
  await page.locator('.asg-row [data-asg-open]').first().waitFor();
  gated = true;
  await page.locator('[data-asg-reload]').click();
  await page.locator('[data-asg-msg]', { hasText: 'Placeholder gate text.' }).waitFor();
  assert.ok('meet-0001' in await page.evaluate(() => JSON.parse(localStorage.getItem('tabulaEvents.assignedHidden.v1') || '{}')));
  assert.equal(await page.locator('.asg-row').count(), 0);
  assert.deepEqual(errors, []);
});

// Why: a round must not open from a list loaded before it was hidden.
test('a hidden round does not open from a list loaded before it was hidden', async (t) => {
  const { page, errors } = await fixture(t);
  await page.goto(ORIGIN + '/' + LINK);
  await ready(page);
  await accept(page);
  await page.locator('[data-asg-open="panel-0001"]').waitFor();
  await page.evaluate(() => localStorage.setItem('tabulaEvents.assignedHidden.v1', JSON.stringify({ 'meet-0001': { shown: [] } })));
  await page.locator('[data-asg-open="panel-0001"]').click();
  await page.waitForTimeout(300);
  assert.equal(/^#\/round\//.test(await page.evaluate(() => location.hash)), false);
  assert.equal(await page.evaluate(() => (JSON.parse(localStorage.getItem('tabulaEvents.rooms.v1')) || []).some((r) => r.assigned && r.assigned.panelId === 'panel-0001')), false, 'no room is made for it');
  assert.deepEqual(errors, []);
});

// Why: with the switch off nothing watches the session, so no assigned room may stay readable then.
test('switch off: an assigned room kept on the device cannot be opened', async (t) => {
  const on = await fixture(t);
  const id = await openRanked(on.page);
  const rooms = await on.page.evaluate(() => localStorage.getItem('tabulaEvents.rooms.v1'));
  const off = await fixture(t, { on: false });
  await off.context.addInitScript((r) => { if (!localStorage.getItem('tabulaEvents.rooms.v1')) localStorage.setItem('tabulaEvents.rooms.v1', r); }, rooms);
  await off.page.goto(ORIGIN + '/#/round/' + id + '/review');
  await ready(off.page);
  await off.page.waitForFunction(() => !/^#\/round\//.test(location.hash), null, { timeout: 5000 });
  assert.notEqual(await roomOf(off.page, id), null, 'kept on the device');
  assert.deepEqual(off.errors, []);
});

// Why: only a 401 means signed out (as Debate reads it).
// A 403 from the profile route must not count as a session change that hides every meet.
test('a 403 profile answer is not a session change', async (t) => {
  let answer = { status: 200, body: { displayName: 'Fictional Judge', account_mark: 'acct-mark-Fictional-Judge', programs: [] } };
  const { page, errors } = await fixture(t, { profile: () => answer });
  await page.goto(ORIGIN + '/' + LINK);
  await ready(page);
  await accept(page);
  await page.locator('.asg-row [data-asg-open]').first().waitFor();
  const before = await page.evaluate(() => localStorage.getItem('tabulaEvents.assignedSession.v1'));
  answer = { status: 403, body: {} };
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForTimeout(400);
  assert.equal(await page.evaluate(() => localStorage.getItem('tabulaEvents.assignedSession.v1')), before);
  assert.equal('meet-0001' in await page.evaluate(() => JSON.parse(localStorage.getItem('tabulaEvents.assignedHidden.v1') || '{}')), false);
  assert.deepEqual(errors, []);
});

// Why: a tapped notification opens #/meet/<meet id>.
// My rounds must list that meet's rounds when the device holds it, not the meet that was current before.
test('#/meet/<id> lists that meet when the device holds it', async (t) => {
  const { page, context, errors } = await fixture(t);
  await context.addInitScript(() => { if (!localStorage.getItem('tabulaEvents.assignedDevice.v1')) { localStorage.setItem('tabulaEvents.assignedDevice.v1', JSON.stringify({ 'meet-0001': 'D'.repeat(40), 'meet-0002': 'E'.repeat(40) })); localStorage.setItem('tabulaEvents.assignedMeet.v1', JSON.stringify({ meetId: 'meet-0001' })); } });
  await page.goto(ORIGIN + '/#/meet/meet-0002');
  await ready(page);
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('tabulaEvents.assignedMeet.v1')).meetId === 'meet-0002');
  await page.goto(ORIGIN + '/#/meet/meet-9999');
  await page.reload(); await ready(page);
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('tabulaEvents.assignedMeet.v1')).meetId), 'meet-0002', 'a meet the device does not hold changes nothing');
  assert.deepEqual(errors, []);
});

// Why: Clear this device is for a shared computer.
// It must warn about ballots not yet sent to the organiser, and leave nothing a later push could use: the worker's
// record holds no device token and push is turned off here.
test('Clear this device: warns about unsent ballots; the worker record is emptied and push turned off', async (t) => {
  const { page, context, errors } = await fixture(t, { over: { ballots: () => ({ status: 503, body: {} }) } });
  await context.addInitScript(() => { window.__unsubscribed = 0; });
  await openRanked(page);
  await page.locator('[data-vact="asg-submit"]').click();
  await page.waitForFunction(() => Object.values(JSON.parse(localStorage.getItem('tabulaEvents.assignedOutbox.v1') || '{}')).some((x) => x.status === 'waiting'));
  await page.evaluate(() => { const reg = navigator.serviceWorker.getRegistration; navigator.serviceWorker.getRegistration = async () => { const r = await reg(); const sub = await r.pushManager.getSubscription(); r.pushManager.getSubscription = async () => ({ ...sub, unsubscribe: async () => { window.__unsubscribed++; return true; } }); return r; }; });
  await page.evaluate(() => { location.hash = '#/settings/rounds'; });
  await page.locator('#set-clear').click();
  await page.getByText('1 ballot for the organizer has not been sent yet. It will be lost.').waitFor();
  await page.getByRole('button', { name: 'Clear this device', exact: true }).last().click();
  await page.waitForFunction(() => window.__unsubscribed === 1);
  const rec = await page.evaluate(() => new Promise((resolve) => { const o = indexedDB.open('tabula-assigned', 1); o.onupgradeneeded = () => o.result.createObjectStore('kv'); o.onsuccess = () => { const g = o.result.transaction('kv').objectStore('kv').get('worker:/'); g.onsuccess = () => resolve(g.result || null); }; }));
  assert.deepEqual([rec.pending, rec.devices], [true, {}]);
  assert.deepEqual(errors, []);
});

// Why: on a shared device two accounts may judge the same panel.
// After a session change the second account's list shows that panel again, but the first account's room must not open or
// show for it: the second gets its own room. (An account-only meet: no link on this device. A meet reached by a link is
// the device's, whoever signs in.)
test('two accounts, one panel: the second account never sees the first account\'s room', async (t) => {
  let who = 'Account A';
  const { page, context, errors } = await fixture(t, { profile: () => ({ status: 200, body: { displayName: who, account_mark: ('acct-mark-' + who).replace(/[^A-Za-z0-9]/g, '-').padEnd(24, 'x'), programs: [] } }), over: { myrounds: () => ({ status: 200, body: ROUNDS }) } });
  // const idA = await openRanked(page); // CHANGED: opened from My rounds with no link (an account-only meet)
  await context.addInitScript(() => { if (!localStorage.getItem('tabulaEvents.assignedMeet.v1')) { localStorage.setItem('tabulaEvents.assignedMeet.v1', JSON.stringify({ meetId: 'meet-0001' })); localStorage.setItem('tabulaEvents.assignedAccepted.v1', JSON.stringify({ 'meet-0001': 'test-1' })); } });
  await page.goto(ORIGIN + '/#/meet'); await ready(page);
  await page.locator('[data-asg-open="panel-0001"]').click();
  await page.waitForFunction(() => /^#\/round\//.test(location.hash));
  const idA = await page.evaluate(() => location.hash.split('/')[2]);
  await page.evaluate((rid) => {
    const rooms = JSON.parse(localStorage.getItem('tabulaEvents.rooms.v1'));
    const r = rooms.find((x) => x.id === rid);
    r.entries.forEach((e, i) => { e.rank = String(i + 1); e.status = 'done'; e.notes = 'Fictional comment ' + (i + 1) + '.'; });
    localStorage.setItem('tabulaEvents.rooms.v1', JSON.stringify(rooms));
  }, idA);
  assert.equal(await page.evaluate((rid) => JSON.parse(localStorage.getItem('tabulaEvents.rooms.v1')).find((x) => x.id === rid).assigned.owner.startsWith('in:'), idA), true, 'owned by the account');
  who = 'Account B';
  await page.evaluate(() => window.dispatchEvent(new Event('online'))); // the session check sees B
  await page.waitForFunction(() => !/^#\/round\//.test(location.hash), null, { timeout: 5000 });
  await page.evaluate(() => { location.hash = '#/meet'; });
  await page.locator('[data-asg-open="panel-0001"]').click();
  await page.waitForFunction(() => /^#\/round\//.test(location.hash));
  const idB = await page.evaluate(() => location.hash.split('/')[2]);
  assert.notEqual(idB, idA, 'B gets its own room');
  assert.equal(await page.getByText('Fictional comment 1.').count(), 0, 'A\'s comments are not on B\'s screen');
  // A's room, though its panel is shown again for B, cannot be opened by B.
  await page.evaluate((rid) => { location.hash = '#/round/' + rid + '/review'; }, idA);
  await page.waitForFunction(() => location.hash === '#/', null, { timeout: 5000 });
  assert.notEqual(await roomOf(page, idA), null, 'A\'s room stays on the device, for A');
  assert.deepEqual(errors, []);
});

// Why: when the organiser changed a round, opening it again from My rounds must take the new panel version.
test('opening a round again takes the panel version the list shows now', async (t) => {
  const { page, errors } = await fixture(t);
  const id = await openRanked(page);
  assert.equal((await roomOf(page, id)).assigned.panelVersion, 1);
  const next = { ...ROUNDS, rounds: ROUNDS.rounds.map((r) => (r.panel_id === 'panel-0001' ? { ...r, panel_version: 2 } : r)) };
  await page.route(/\/my-rounds$/, (route) => route.fulfill({ json: next }));
  await page.goto(ORIGIN + '/#/meet'); await ready(page);
  await page.locator('[data-asg-open="panel-0001"]').click();
  await page.waitForFunction(() => /^#\/round\//.test(location.hash));
  assert.equal((await roomOf(page, id)).assigned.panelVersion, 2);
  assert.deepEqual(errors, []);
});

// Why: reopening a room whose speaking order changed must keep the work only for codes still present, show the check line until the next submit, and send the new codes.
test('a changed speaking order: kept codes keep their work, a gone code goes, the check line shows', async (t) => {
  const { page, calls, errors } = await fixture(t);
  const id = await openRanked(page);
  const next = { ...ROUNDS, rounds: ROUNDS.rounds.map((r) => (r.panel_id === 'panel-0001' ? { ...r, panel_version: 2, speakers: [{ code: 'C40', order: 1 }, { code: 'B07', order: 2 }] } : r)) };
  await page.evaluate((rid) => { const k = 'tabulaEvents.rooms.v1', all = JSON.parse(localStorage.getItem(k)); all.find((x) => x.id === rid).lastDay = 1; localStorage.setItem(k, JSON.stringify(all)); }, id);
  await page.route(/\/my-rounds$/, (route) => route.fulfill({ json: next }));
  await page.goto(ORIGIN + '/#/meet'); await ready(page);
  await page.locator('[data-asg-open="panel-0001"]').click();
  await page.waitForFunction(() => /^#\/round\//.test(location.hash));
  const r = await roomOf(page, id);
  assert.deepEqual([r.openedAt >= r.createdAt, 'lastDay' in r], [true, false], 'opened again: its own last day counts from here');
  assert.deepEqual(r.entries.map((e) => [e.code, e.notes]), [['C40', ''], ['B07', 'Fictional comment 2.']]);
  assert.equal(r.assigned.changed, true);
  await page.evaluate((rid) => { location.hash = '#/round/' + rid + '/review'; }, id);
  await page.locator('[data-asg-line]', { hasText: 'The organizer changed this round. Check it before you send.' }).waitFor();
  // The judge ranks the new entry and sends: the new version, the server's codes in panel order; the check line ends.
  await page.evaluate((rid) => {
    const rooms = JSON.parse(localStorage.getItem('tabulaEvents.rooms.v1'));
    const r = rooms.find((x) => x.id === rid);
    r.entries.forEach((e, i) => { e.rank = String(i + 1); e.status = 'done'; });
    r.state = 'review';
    localStorage.setItem('tabulaEvents.rooms.v1', JSON.stringify(rooms));
  }, id);
  await page.reload(); await ready(page);
  await page.locator('[data-vact="asg-submit"]').click();
  await page.locator('[data-asg-line]', { hasText: RECEIVED }).waitFor();
  const sent = calls.filter((c) => c.path.endsWith('/ballots')).at(-1).body;
  assert.deepEqual([sent.panel_version, sent.payload.codes, sent.payload.ranks], [2, ['C40', 'B07'], { C40: 1, B07: 2 }]);
  assert.equal((await roomOf(page, id)).assigned.changed, false);
  assert.deepEqual(errors, []);
});

// Why: after 409 panel_changed at the same version the judge must be able to open the round again and send it, and a moved entry must not change the order of the codes sent.
test('panel_changed at the same version: open again, the next submit goes; a moved entry keeps the panel order', async (t) => {
  let n = 0;
  const { page, calls, errors } = await fixture(t, { over: { ballots: () => (++n === 1 ? { status: 409, body: { error: 'panel_changed' } } : { status: 200, body: { state: 'submitted', ballot_id: 'b-1' } }) } });
  const id = await openRanked(page);
  await page.evaluate((rid) => { // the judge moved B07 up (Move stays on an assigned room)
    const rooms = JSON.parse(localStorage.getItem('tabulaEvents.rooms.v1'));
    const r = rooms.find((x) => x.id === rid);
    r.entries.reverse(); r.entries.forEach((e, i) => { e.order = i + 1; }); r.state = 'review';
    localStorage.setItem('tabulaEvents.rooms.v1', JSON.stringify(rooms));
  }, id);
  await page.goto(ORIGIN + '/#/round/' + id + '/review'); await page.reload(); await ready(page);
  await page.locator('[data-vact="asg-submit"]').click();
  await page.locator('[data-asg-line]', { hasText: 'The organizer changed this round. Open it again from My rounds.' }).waitFor();
  assert.deepEqual(calls.filter((c) => c.path.endsWith('/ballots')).at(-1).body.payload.codes, ['A12', 'B07'], 'the panel order, not the room order');
  await page.goto(ORIGIN + '/#/meet'); await ready(page);
  await page.locator('[data-asg-open="panel-0001"]').click();
  await page.waitForFunction(() => /^#\/round\//.test(location.hash));
  assert.equal((await roomOf(page, id)).assigned.changed, true, 'opened again in full: the check line shows');
  await page.evaluate((rid) => { location.hash = '#/round/' + rid + '/review'; }, id);
  await page.locator('[data-vact="asg-submit"]').click();
  await page.locator('[data-asg-line]', { hasText: RECEIVED }).waitFor();
  const sent = calls.filter((c) => c.path.endsWith('/ballots'));
  assert.deepEqual([sent.length, sent.at(-1).body.rev, sent.at(-1).body.panel_version], [2, 2, 1]);
  assert.deepEqual(errors, []);
});

// Why: a ballot saved offline and refused as changed when the device is back online (same version, new codes) must go after Open again, with the new codes.
test('saved offline, refused as changed when back online: after Open again the new codes go as the next rev', async (t) => {
  let n = 0;
  const { page, context, calls, errors } = await fixture(t, { over: { ballots: () => (++n === 1 ? { status: 409, body: { error: 'panel_changed' } } : { status: 200, body: { state: 'submitted', ballot_id: 'b-1' } }) } });
  const id = await openRanked(page);
  await page.evaluate((rid) => { location.hash = '#/round/' + rid + '/review'; }, id);
  await page.locator('[data-vact="asg-submit"]').waitFor();
  await context.setOffline(true);
  await page.locator('[data-vact="asg-submit"]').click();
  await page.locator('[data-asg-line]', { hasText: 'Saved on this device. It sends when you are online.' }).waitFor();
  // The organiser changed the codes at the same version: the ballot goes when back online and is refused.
  const next = { ...ROUNDS, rounds: ROUNDS.rounds.map((r) => (r.panel_id === 'panel-0001' ? { ...r, speakers: [{ code: 'A12', order: 1 }, { code: 'C40', order: 2 }] } : r)) };
  await page.route(/\/my-rounds$/, (route) => route.fulfill({ json: next }));
  await context.setOffline(false);
  await page.locator('[data-asg-line]', { hasText: 'The organizer changed this round. Open it again from My rounds.' }).waitFor();
  await page.goto(ORIGIN + '/#/meet'); await ready(page);
  await page.locator('[data-asg-open="panel-0001"]').click();
  await page.waitForFunction(() => /^#\/round\//.test(location.hash));
  await page.evaluate((rid) => {
    const rooms = JSON.parse(localStorage.getItem('tabulaEvents.rooms.v1'));
    const r = rooms.find((x) => x.id === rid);
    r.entries.forEach((e, i) => { e.rank = String(i + 1); e.status = 'done'; }); r.state = 'review';
    localStorage.setItem('tabulaEvents.rooms.v1', JSON.stringify(rooms));
  }, id);
  await page.goto(ORIGIN + '/#/round/' + id + '/review'); await page.reload(); await ready(page);
  await page.locator('[data-vact="asg-submit"]').click();
  await page.locator('[data-asg-line]', { hasText: RECEIVED }).waitFor();
  const sent = calls.filter((c) => c.path.endsWith('/ballots'));
  assert.deepEqual([sent.length, sent.at(-1).body.rev, sent.at(-1).body.payload.codes], [2, 2, ['A12', 'C40']]);
  assert.deepEqual(errors, []);
});

// Why: after 409 panel_changed, a judge who deleted the room and opens the round again from a fresh list must be able to send (the new room releases the ballot).
test('refused as changed, room deleted, opened again: the new room sends as the next rev', async (t) => {
  let n = 0;
  const { page, calls, errors } = await fixture(t, { over: { ballots: () => (++n === 1 ? { status: 409, body: { error: 'panel_changed' } } : { status: 200, body: { state: 'submitted', ballot_id: 'b-1' } }) } });
  const id = await openRanked(page);
  await page.evaluate((rid) => { location.hash = '#/round/' + rid + '/review'; }, id);
  await page.locator('[data-vact="asg-submit"]').click();
  await page.locator('[data-asg-line]', { hasText: 'The organizer changed this round. Open it again from My rounds.' }).waitFor();
  await page.evaluate((rid) => { // the judge deleted the room
    localStorage.setItem('tabulaEvents.rooms.v1', JSON.stringify(JSON.parse(localStorage.getItem('tabulaEvents.rooms.v1')).filter((r) => r.id !== rid)));
  }, id);
  await page.goto(ORIGIN + '/#/meet'); await page.reload(); await ready(page);
  await page.locator('[data-asg-open="panel-0001"]').click();
  await page.waitForFunction(() => /^#\/round\//.test(location.hash));
  const id2 = await page.evaluate(() => location.hash.split('/')[2]);
  assert.notEqual(id2, id);
  await page.evaluate((rid) => {
    const rooms = JSON.parse(localStorage.getItem('tabulaEvents.rooms.v1'));
    const r = rooms.find((x) => x.id === rid);
    r.entries.forEach((e, i) => { e.rank = String(i + 1); e.status = 'done'; }); r.state = 'review';
    localStorage.setItem('tabulaEvents.rooms.v1', JSON.stringify(rooms));
  }, id2);
  await page.goto(ORIGIN + '/#/round/' + id2 + '/review'); await page.reload(); await ready(page);
  await page.locator('[data-asg-line]', { hasText: 'The organizer changed this round. Check it before you send.' }).waitFor();
  await page.locator('[data-vact="asg-submit"]').click();
  await page.locator('[data-asg-line]', { hasText: RECEIVED }).waitFor();
  const sent = calls.filter((c) => c.path.endsWith('/ballots'));
  assert.deepEqual([sent.length, sent.at(-1).body.rev], [2, 2]);
  assert.deepEqual(errors, []);
});

// Why: a room made from a newer list (another page) must not be rewritten from an older list on this page, or the judge's work on it is lost.
test('a room from a newer list is not rewritten by an open from an older list', async (t) => {
  const { page, errors } = await fixture(t);
  const id = await openRanked(page);
  await page.evaluate((rid) => { // another page made this room from a newer list
    const rooms = JSON.parse(localStorage.getItem('tabulaEvents.rooms.v1'));
    rooms.find((x) => x.id === rid).assigned.listSeq = 1000;
    localStorage.setItem('tabulaEvents.rooms.v1', JSON.stringify(rooms));
  }, id);
  const next = { ...ROUNDS, rounds: ROUNDS.rounds.map((r) => (r.panel_id === 'panel-0001' ? { ...r, panel_version: 2, speakers: [{ code: 'C40', order: 1 }] } : r)) };
  await page.route(/\/my-rounds$/, (route) => route.fulfill({ json: next }));
  await page.goto(ORIGIN + '/#/meet'); await ready(page);
  await page.locator('[data-asg-open="panel-0001"]:not([disabled])').click();
  await page.waitForFunction(() => /^#\/round\//.test(location.hash));
  const r = await roomOf(page, id);
  assert.deepEqual([r.assigned.panelVersion, r.entries.map((e) => e.code), r.assigned.listSeq], [1, ['A12', 'B07'], 1000]);
  assert.deepEqual(errors, []);
});

// Four speakers, opened on its Rank screen.
const CODES = ['A12', 'B07', 'C33', 'D41'];
async function openPoints(t, opts = {}) {
  const four = { ...ROUNDS, rounds: [{ ...ROUNDS.rounds[0], speakers: CODES.map((code, i) => ({ code, order: i + 1 })) }] };
  let yes = false;
  const f = await fixture(t, { ...opts, over: { accept: () => { yes = true; return { status: 200, body: {} }; },
    myrounds: () => (yes ? { status: 200, body: four } : { status: 403, body: { error: 'statement_required', statement: STATEMENT } }), ...(opts.over || {}) } });
  const { page } = f;
  await page.goto(ORIGIN + '/' + LINK);
  await ready(page);
  await accept(page);
  await page.locator('.asg-row').first().getByRole('button', { name: /^Open/ }).click();
  await page.waitForFunction(() => /^#\/round\/[^/]+/.test(location.hash));
  const roomHash = await page.evaluate(() => location.hash.split('/').slice(0, 3).join('/'));
  await page.evaluate((h) => { location.hash = h + '/rank'; }, roomHash);
  await page.locator('.rate-num').nth(3).waitFor();
  return { ...f, roomHash };
}
// Why: after the ballot was sent, My day still said "Judging" and "Mark submitted", so a judge could think it was not sent.
test('My day: the card of an assigned round says that the ballot waits to be sent, then that it is sent', async (t) => {
  let up = false;
  const { page, errors } = await openPoints(t, { over: { ballots: () => (up ? { status: 200, body: { state: 'submitted', ballot_id: 'b-1' } } : { status: 503, body: {} }) } });
  await page.locator('#keep-order').click();
  await page.locator('#go-review').click();
  await page.locator('[data-vact="asg-submit"]').click();
  await page.evaluate(() => { location.hash = '#/'; });
  const card = page.locator('.md-next-card');
  await card.getByText('Ballot waits to be sent').waitFor();
  assert.doesNotMatch(await card.innerText(), /Mark submitted|Continue|of 4 done|Judging/);
  await card.getByRole('link', { name: /Open the ballot/ }).focus();
  up = true;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await card.getByText('Ballot sent', { exact: true }).waitFor(); // with no reload
  assert.match(await page.evaluate(() => document.activeElement.textContent), /Open the ballot/, 'the focus stays');
  assert.equal(await card.locator('button[aria-haspopup="menu"]').count(), 1, 'the menu button still says that it is one');
  assert.doesNotMatch(await card.innerText(), /Mark submitted|Continue|of 4 done|Judging/);
  await card.getByRole('link', { name: /Open the ballot/ }).click();
  await page.locator('[data-asg-line]', { hasText: RECEIVED }).waitFor();
  assert.deepEqual(errors, []);
});

// Why: every second value typed on a phone was lost, and the ballot went without it. What the judge types for each
// speaker must be on the screen, on the device and in the ballot the organiser gets.
test('points typed on a phone for four speakers in a row are all in the ballot that is sent', async (t) => {
  const { page, calls, errors } = await openPoints(t, { width: 390 });
  const want = { A12: 95, B07: 92, C33: 90, D41: 88 };
  await page.locator('#keep-order').tap();
  for (const [i, v] of Object.values(want).entries()) { await page.locator('.rate-num').nth(i).tap(); await page.keyboard.type(String(v), { delay: 30 }); }
  assert.deepEqual(await page.locator('.rate-num').evaluateAll((els) => els.map((e) => Number(e.value))), Object.values(want));
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('tabulaEvents.rooms.v1')).find((r) => r.assigned).entries.map((e) => [e.code, Number(e.rating)]));
  assert.deepEqual(Object.fromEntries(stored), want);
  await page.locator('#go-review').tap();
  await page.locator('[data-vact="asg-submit"]').tap();
  await page.locator('[data-asg-line]', { hasText: RECEIVED }).waitFor();
  const sent = calls.filter((c) => c.method === 'POST' && c.path.endsWith('/ballots'));
  assert.equal(sent.length, 1);
  assert.ok(JSON.stringify(sent[0].body).includes(JSON.stringify(want)), JSON.stringify(sent[0].body));
  assert.deepEqual(errors, []);
});

// Why: a round taken off the judge's list told them to open it again from a list that does not hold it. The line must be
// true, give no reason, and nothing the judge wrote may be lost when the round comes back.
for (const [how, others] of [['the list still has another round', true], ['the list is empty', false]]) {
  test('a refused round that left the list and came back, ' + how + ': the line is true, and ranks and comments are there', async (t) => {
    let left = false, yes = false, n = 0;
    const list = () => ({ ...ROUNDS, rounds: left ? (others ? ROUNDS.rounds.slice(1) : []) : ROUNDS.rounds });
    const { page, calls, errors } = await fixture(t, { over: { accept: () => { yes = true; return { status: 200, body: {} }; },
      myrounds: () => (yes ? { status: 200, body: list() } : { status: 403, body: { error: 'statement_required', statement: STATEMENT } }),
      ballots: () => (++n === 1 ? { status: 409, body: { error: 'panel_changed' } } : { status: 200, body: { state: 'submitted', ballot_id: 'b-1' } }) } });
    const id = await openRanked(page);
    const mine = async () => (await roomOf(page, id)).entries.map((e) => [e.code, e.rank, e.comments ?? e.comment ?? null]);
    const before = JSON.stringify(await mine());
    await page.goto(ORIGIN + '/#/round/' + id + '/review'); await ready(page);
    await page.locator('[data-vact="asg-submit"]').click();
    await page.locator('[data-asg-line]', { hasText: 'Open it again from My rounds.' }).waitFor();
    left = true;
    await page.evaluate(() => { location.hash = '#/meet'; });
    if (others) await page.locator('[data-asg-row="panel-0002"]').waitFor(); else await page.getByText('The organizer has not assigned you a round yet.').waitFor();
    assert.equal(await page.locator('[data-asg-open="panel-0001"]').count(), 0);
    await page.evaluate((rid) => { location.hash = '#/round/' + rid + '/review'; }, id);
    if (others) {
      await page.locator('[data-asg-line]', { hasText: /^This round is not on your list now\. Ask the organizer\.$/ }).waitFor();
      await page.reload(); await ready(page);
      await page.locator('[data-asg-line]', { hasText: /^This round is not on your list now\./ }).waitFor(); // also after a reload
    } else assert.equal(await page.locator('[data-asg-line]').count(), 0, 'an empty list hides the round, as before');
    left = false;
    await page.evaluate(() => { location.hash = '#/meet'; });
    if (await page.locator('[data-asg-reload]').isEnabled()) await page.locator('[data-asg-reload]').click();
    await page.locator('[data-asg-open="panel-0001"]:not([disabled])').click();
    await page.waitForFunction(() => /^#\/round\//.test(location.hash));
    assert.equal(JSON.stringify(await mine()), before, 'ranks and comments as the judge left them');
    await page.evaluate((rid) => { location.hash = '#/round/' + rid + '/review'; }, id);
    await page.locator('[data-vact="asg-submit"]').click();
    await page.locator('[data-asg-line]', { hasText: RECEIVED }).waitFor();
    assert.equal(calls.filter((c) => c.path.endsWith('/ballots')).length, 2);
    assert.deepEqual(errors, []);
  });
}

// Why: the organiser did not refuse a ballot that the sign-in alone stopped; "Ballot refused" made the judge think it was lost.
test('My day: a ballot that needs the judge to sign in again is not sent yet, it is not refused', async (t) => {
  const { page, errors } = await openPoints(t, { over: { ballots: () => ({ status: 401, body: { error: 'unauthorized' } }) } });
  await page.locator('#keep-order').click();
  await page.locator('#go-review').click();
  await page.locator('[data-vact="asg-submit"]').click();
  await page.waitForFunction(() => Object.values(JSON.parse(localStorage.getItem('tabulaEvents.assignedOutbox.v1') || '{}')).some((x) => x.error === 'signin'));
  await page.evaluate(() => { location.hash = '#/'; });
  await page.locator('.md-next-card').getByText('Ballot not sent yet').waitFor();
  await page.locator('.md-next-card').getByRole('link', { name: /Open the ballot/ }).click();
  await page.locator('#review-status', { hasText: 'Not sent yet' }).waitFor();
  await page.locator('[data-asg-line]', { hasText: /^Not sent yet\. It is saved on this device\. Press the button again\./ }).waitFor();
  assert.doesNotMatch(await page.locator('main').innerText(), /did not take your ballot|Refused|You are not signed in/);
  assert.deepEqual(errors, []);
});

// Why: a judge reads "free to go" and the standby times on a phone, often with large text, and some with a screen reader.
// The lines are above the list, fit the screen in both themes, are text only, and are read when they change, not at each
// redraw.
for (const colorScheme of ['light', 'dark']) test('free to go and standby: above the list, 200% text on a phone, read once (' + colorScheme + ')', async (t) => {
  const at = (Math.floor(Date.now() / 86400000) + 3) * 86400000 + 19 * 3600000; // 19:00 UTC in 3 days: 4:00 on the day after in Tokyo
  let more = { free_to_go: true, standby: [{ name: 'Round 5 <b>x</b>', starts_at: at, time_zone: 'Asia/Tokyo', note: 'Wait in the judges\' room. ' + 'w'.repeat(90) }, { name: 'Round 6', starts_at: null, time_zone: null, note: 'Stay near.' }] };
  let taken = false, statement = STATEMENT;
  const { page, calls, errors } = await fixture(t, { width: 390, over: { accept: () => { taken = true; return { status: 200, body: {} }; },
    myrounds: () => (taken ? { status: 200, body: { ...ROUNDS, statement, ...more } } : { status: 403, body: { error: 'statement_required', statement } }) } });
  await page.emulateMedia({ colorScheme });
  await page.goto(ORIGIN + '/' + LINK);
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
  const grow = (by) => page.evaluate((k) => { const els = [...document.querySelectorAll('main, main *')], px = els.map((e) => parseFloat(getComputedStyle(e).fontSize)); els.forEach((e, i) => { e.style.fontSize = k ? px[i] * k + 'px' : ''; }); return parseFloat(getComputedStyle(document.querySelector('[data-asg-free]')).fontSize); }, by);
  assert.ok(await grow(2) >= 28);
  const over = await page.evaluate(() => { const edge = document.getElementById('asg-day').getBoundingClientRect().right; return [...[...document.querySelectorAll('#asg-day, #asg-day *')].flatMap((e) => [Math.ceil(e.getBoundingClientRect().right - edge), getComputedStyle(e).display === 'inline' ? 0 : e.scrollWidth - e.clientWidth]), edge - 390]; });
  assert.ok(Math.max(...over) <= 1, 'no text leaves the screen: ' + over);
  await grow(0);
  await page.evaluate(() => { window.__said = 0; window.__day = document.getElementById('asg-day'); new MutationObserver((l) => { window.__said += l.length; }).observe(document.getElementById('asg-day'), { childList: true, subtree: true, characterData: true }); });
  const lists = () => calls.filter((c) => c.path.endsWith('/my-rounds')).length;
  const again = async () => { const n = lists(); await page.locator('[data-asg-reload]').click(); while (lists() === n) await page.waitForTimeout(30); await page.locator('[data-asg-reload]:not([disabled])').waitFor(); };
  await again();
  assert.deepEqual(await page.evaluate(() => [window.__said, window.__day === document.getElementById('asg-day')]), [0, true], 'the same lines in the same element: nothing is read again');
  taken = false; statement = { version: 'test-2', text: 'New statement.' }; await page.locator('[data-asg-reload]').click();
  await page.locator('[data-asg-statement]', { hasText: 'New statement.' }).waitFor();
  assert.equal(await page.locator('#asg-day').textContent(), '', 'nothing beside a statement');
  await page.locator('[data-asg-accept]').click(); await page.locator('[data-asg-free]').waitFor();
  more = {}; await again();
  await page.waitForFunction(() => document.getElementById('asg-day').textContent === '');
  assert.deepEqual(errors, []);
});

// Why: judges set large text on small phones. The paste-link field was wider than the screen, so the whole page moved
// sideways.
for (const width of [360, 320]) test('My rounds at 200% text on a ' + width + ' px phone: no sideways scroll', async (t) => {
  const { page, errors } = await fixture(t, { width });
  await page.goto(ORIGIN + '/' + LINK);
  await accept(page);
  await page.locator('[data-asg-row]').first().waitFor();
  await page.evaluate((root) => { const els = [...document.querySelectorAll(root + ', ' + root + ' *')], px = els.map((e) => parseFloat(getComputedStyle(e).fontSize)); els.forEach((e, i) => { e.style.fontSize = px[i] * 2 + 'px'; }); }, 'main');
  const out = await page.evaluate((root) => { const box = document.querySelector(root); return { page: document.documentElement.scrollWidth, box: box.scrollWidth - box.clientWidth, right: Math.max(...[...document.querySelectorAll('#asg-body input, #asg-body button')].map((e) => Math.ceil(e.getBoundingClientRect().right))) }; }, 'main');
  assert.ok(out.page <= width && out.box <= 0 && out.right <= width, JSON.stringify(out));
  assert.deepEqual(errors, []);
});

// Why: a judge in the middle of a ballot taps a notice. The ballot must stay on screen, and the news must not be lost; once
// the ballot is on its way, the notice opens the list at once.
test('a tapped notice does not leave an unsent ballot: a line with a button opens My rounds', async (t) => {
  const { page, calls, errors } = await fixture(t, { width: 390 });
  await page.goto(ORIGIN + '/' + LINK);
  await ready(page);
  await accept(page);
  await page.locator('[data-asg-open="panel-0001"]').click();
  await page.waitForFunction(() => /^#\/round\//.test(location.hash));
  const id = await page.evaluate(() => location.hash.split('/')[2]);
  const hash = () => page.evaluate(() => location.hash), lists = () => calls.filter((c) => c.path.endsWith('/my-rounds')).length;
  const tap = () => page.evaluate(() => { location.hash = '#/meet/meet-0001'; });
  const line = page.locator('.toast', { hasText: 'There is news about your rounds.' });
  // Back to My rounds is the judge's own way, no notice; Forward goes to the round again.
  await page.evaluate(() => history.back());
  await page.locator('[data-asg-row]').first().waitFor();
  assert.deepEqual([await hash(), await line.count()], ['#/meet/meet-0001', 0]);
  await page.evaluate(() => history.forward());
  await page.waitForFunction(() => /^#\/round\//.test(location.hash));
  await page.goto(ORIGIN + '/#/rank/' + id);
  await page.locator('#keep-order').waitFor();
  const n = lists();
  await tap(); await line.waitFor();
  assert.deepEqual([await hash(), await page.locator('.rate-num').count(), lists()], ['#/rank/' + id, 2, n], 'the ballot stays');
  await page.locator('#keep-order').click(); // a toast with Undo
  assert.equal(await line.count(), 1, 'another message does not take it away');
  // It never covers the bar at the bottom.
  const overBar = () => page.evaluate(() => { window.scrollTo(0, document.body.scrollHeight); const f = [...document.querySelectorAll('.ballot-foot .b')].map((e) => e.getBoundingClientRect()).filter((r) => r.height); return { bar: f.length > 0, over: document.querySelector('.toast.stays').getBoundingClientRect().bottom - Math.min(...f.map((r) => r.top)) }; });
  { const x = await overBar(); assert.ok(x.bar && x.over <= 0, JSON.stringify(x)); }
  // Text twice as large on a small phone: the words and the button do not run into each other.
  await page.setViewportSize({ width: 320, height: 740 });
  const apart = await line.evaluate((el) => { for (const e of [el, ...el.querySelectorAll('*')]) e.style.fontSize = '28px'; const m = el.querySelector('.toast-msg'), a = el.querySelector('.toast-act').getBoundingClientRect(), r = m.getBoundingClientRect(); return { words: m.scrollWidth <= m.clientWidth && r.width >= 200, right: a.right <= 320, over: Math.min(r.right, a.right) - Math.max(r.left, a.left) > 0 && Math.min(r.bottom, a.bottom) - Math.max(r.top, a.top) > 0 }; });
  assert.deepEqual(apart, { words: true, right: true, over: false });
  await page.setViewportSize({ width: 390, height: 844 });
  // The judge's own link to My rounds is not stopped, and the line goes with it.
  await page.locator('#nav-meet').click();
  await page.locator('[data-asg-row]').first().waitFor();
  assert.equal(await line.count(), 0);
  await page.goto(ORIGIN + '/#/rank/' + id);
  await page.locator('.rate-num').first().waitFor();
  // Two notices for two meets the device holds: the button opens the last one.
  await tap(); await line.waitFor();
  await page.evaluate((d) => { const k = 'tabulaEvents.assignedDevice.v1'; localStorage.setItem(k, JSON.stringify({ ...JSON.parse(localStorage.getItem(k)), 'meet-0002': d })); location.hash = '#/meet/meet-0002'; }, 'E'.repeat(40));
  await page.waitForTimeout(150);
  await line.getByRole('button', { name: 'My rounds' }).click();
  await page.waitForFunction(() => location.hash === '#/meet/meet-0002');
  await page.goto(ORIGIN + '/#/rank/' + id);
  await page.locator('.rate-num').first().waitFor();
  await tap(); await line.waitFor();
  await line.getByRole('button', { name: 'My rounds' }).click();
  await page.locator('[data-asg-row]').first().waitFor();
  assert.deepEqual([await hash(), await line.count()], ['#/meet/meet-0001', 0]);
  // The list loads again by itself when the page shows again: the focus stays where it was.
  const calls0 = calls.filter((c) => c.path.endsWith('/my-rounds')).length;
  await page.evaluate((sel) => { document.querySelector(sel).focus(); const now = Date.now; Date.now = () => now() + 120000; document.dispatchEvent(new Event('visibilitychange')); }, '[data-asg-checkin]');
  for (let i = 0; i < 100 && calls.filter((c) => c.path.endsWith('/my-rounds')).length === calls0; i++) await page.waitForTimeout(30);
  assert.ok(calls.filter((c) => c.path.endsWith('/my-rounds')).length > calls0);
  await page.waitForFunction((sel) => document.activeElement === document.querySelector(sel), '[data-asg-checkin]');
  await page.goto(ORIGIN + '/#/review/' + id);
  await page.locator('[data-vact="asg-submit"]').click();
  await page.locator('[data-asg-line]', { hasText: /^Received at/ }).waitFor();
  await tap();
  await page.locator('[data-asg-row]').first().waitFor();
  assert.equal(await line.count(), 0, 'a sent ballot: the list opens');
  assert.deepEqual(errors, []);
});

// Why: on an iPhone the judge pastes the link in the home-screen app. Back from the round to My rounds is no notice.
test('a pasted link, then a round, then Back: My rounds shows, with no news line', async (t) => {
  const { page, errors } = await fixture(t, { width: 390 });
  await page.goto(ORIGIN + '/#/meet');
  await ready(page);
  await page.locator('#asg-paste').fill(ORIGIN + '/' + LINK);
  await page.locator('[data-asg-paste]').click();
  await accept(page);
  await page.locator('[data-asg-open="panel-0001"]').click();
  await page.waitForFunction(() => /^#\/round\//.test(location.hash));
  await page.evaluate(() => history.back());
  await page.locator('[data-asg-row]').first().waitFor();
  assert.equal(await page.locator('.toast', { hasText: 'There is news' }).count(), 0);
  assert.deepEqual(errors, []);
});

// Why: another judge's ballot waits on this device. Nobody may think that it went, and nothing may say whose it is.
test('a ballot of another judge that waits here: My rounds says so, in plain words, and names nothing', async (t) => {
  const { page, calls, errors } = await fixture(t, { width: 390 });
  await page.goto(ORIGIN + '/' + LINK);
  await accept(page);
  assert.equal(await page.locator('[data-asg-stray]').count(), 0);
  await page.evaluate(([k, d]) => { localStorage.setItem(k, JSON.stringify({ ...JSON.parse(localStorage.getItem(k) || '{}'), 'other-1': { id: 'other-1', meetId: 'meet-0001', panelId: 'panel-0009', panelVersion: 1, schemaVersion: 2, rev: 1, payload: {}, status: 'waiting', tries: 0, nextAt: 0, receipt: null, error: '', owner: 'device:meet-0001:rrow-z', kind: d, codes: ['Z99'] } })); }, ['tabulaEvents.assignedOutbox.v1', 'speech']);
  await page.evaluate(() => { const now = Date.now; Date.now = () => now() + 120000; document.dispatchEvent(new Event('visibilitychange')); });
  const line = page.locator('[data-asg-stray]');
  await line.waitFor();
  assert.equal(await line.innerText(), 'A ballot from another judge or link still waits on this device. It is not sent. Its judge can sign in or open a new link here, or tell the organizer.');
  assert.ok(!(await page.locator('#asg-body').innerText()).includes('Z99'));
  assert.equal(calls.filter((c) => c.path.endsWith('/ballots')).length, 0);
  assert.deepEqual(errors, []);
});

// Why: the students may read the reason. The judge must know that at every box for it, before writing: in the room, on Rank,
// on Rate (no ranks) and on Review. A judge's own round keeps every word it had.
test('each reason box of an assigned round says that the students may read it; an own round\'s does not', async (t) => {
  const { page, errors } = await fixture(t, { width: 390 });
  await openRanked(page);
  const id = await page.evaluate(() => location.hash.split('/')[2]);
  const change = (how) => page.evaluate(([rid, h]) => {
    const k = 'tabulaEvents.rooms.v1', rooms = JSON.parse(localStorage.getItem(k)), r = rooms.find((x) => x.id === rid);
    if (h.ranks) r.profile = { ...r.profile, ranks: h.ranks }; if (h.own) delete r.assigned;
    localStorage.setItem(k, JSON.stringify(rooms));
  }, [id, how]);
  const see = async (address, box, open) => {
    await page.goto('about:blank'); await page.goto(ORIGIN + '/#/' + address);
    for (const b of open || []) await page.locator(b).first().click();
    await page.locator(box).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), address + ': no sideways scroll');
    const by = await page.locator(box).getAttribute('aria-describedby');
    return by ? page.locator('#' + by).innerText() : '';
  };
  const boxes = async () => [await see('round/' + id, '#reason', ['[data-cact="reason-open"]']), await see('rank/' + id, '#rank-reason'),
    await see('round/' + id + '/review', '#edit-reason-box', ['[data-vact="open"][data-id="reason"]', '[data-key="edit-reason"]'])];
  const said = 'Write for the students: they may read this.';
  assert.deepEqual(await boxes(), [said, said, said]);
  await change({ ranks: 'off' });
  assert.equal(await see('rank/' + id, '#rank-reason'), said, 'Rate');
  await page.locator('h1', { hasText: /^Rate/ }).waitFor();
  const name = page.locator('label[for="rank-reason"]');
  assert.equal(await name.innerText(), 'Reason for the ratings');
  await change({ own: true });
  assert.equal(await see('rank/' + id, '#rank-reason'), '');
  assert.equal(await name.innerText(), 'Room notes', 'an own round');
  await change({ ranks: 'all' });
  assert.deepEqual(await boxes(), ['', '', '']);
  assert.equal(await page.getByText('they may read this').count(), 0);
  assert.deepEqual(errors, []);
});

// Why: a ballot waited, the old link had ended, and the judge opened the new one. The ballot was received, but the red line
// "Your link for this meet has ended" stayed on the screen.
test('a new link after the old one ended: the ballot goes, and the red line goes too', async (t) => {
  const fresh = 'N'.repeat(40); let ended = false, calls = [];
  const old = () => !String(calls.at(-1).headers['x-tabula-device'] || '').includes(fresh), dead = { status: 401, body: { error: 'device_invalid' } };
  const f = await fixture(t, { width: 390, over: { device: () => ({ status: 200, body: { device_token: ended ? fresh : DEVICE, row_mark: 'row-mark-0001' } }),
    ballots: () => (old() ? ended ? dead : { status: 503, body: {} } : { status: 200, body: { state: 'submitted', ballot_id: 'b-1' } }) } });
  const { page, errors } = f; calls = f.calls;
  await openRanked(page);
  await page.locator('[data-vact="asg-submit"]').click();
  await page.locator('#review-status', { hasText: 'Waiting to be sent' }).waitFor();
  ended = true;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  const red = page.locator('.toast', { hasText: 'Your link for this meet has ended' });
  await red.waitFor();
  await page.evaluate((h) => { location.hash = h; }, '#/meet/meet-0001/link/' + 'M'.repeat(40));
  await page.locator('[data-asg-continue]').click();
  await page.locator('[data-asg-row]').first().waitFor();
  await red.waitFor({ state: 'detached' });
  assert.deepEqual(calls.filter((c) => c.path.endsWith('/ballots')).at(-1).headers['x-tabula-device'], fresh);
  assert.deepEqual(errors, []);
});

// Why: a notice for another meet, tapped just after Continue, dropped the link, and its call was never made.
test('a new link: a notice for another meet waits for the pressed Continue, then opens', async (t) => {
  const { page, calls, errors } = await fixture(t, { width: 390 });
  await page.goto(ORIGIN + '/' + LINK); await ready(page);
  await page.evaluate((d) => localStorage.setItem('tabulaEvents.assignedDevice.v1', JSON.stringify({ 'meet-0002': { token: d, row: null } })), 'E'.repeat(40));
  await page.evaluate((end) => {
    const real = window.fetch; let held = false;
    window.__came = new Promise((came) => { const gate = new Promise((r) => { window.__free = r; });
      window.fetch = async (u, o) => { if (!held && String(u).split('?')[0].endsWith(end)) { held = true; came(); await gate; } return real(u, o); }; });
  }, '/profile');
  await page.locator('[data-asg-continue]').click(); await page.evaluate(() => window.__came);
  await page.evaluate(() => { location.hash = '#/meet/meet-0002'; });
  await page.waitForTimeout(100); await page.evaluate(() => window.__free());
  await page.waitForFunction(() => (JSON.parse(localStorage.getItem('tabulaEvents.assignedMeet.v1')) || {}).meetId === 'meet-0002');
  assert.equal(calls.filter((c) => c.path === '/api/v1/meets/meet-0001/device').length, 1);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('tabulaEvents.assignedDevice.v1'))['meet-0001'].token), DEVICE);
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
    const o = await fixture(t, { width: 390, over: { accept: () => { taken = calls.at(-1).body.version; return { status: 200, body: {} }; }, myrounds: () => (taken === version ? { status: 200, body: { ...ROUNDS, statement: ask().body.statement } } : ask()), ballots: () => (taken === version ? (stored++, { status: 200, body: { state: 'submitted', ballot_id: 'b-1' } }) : ask()) } });
    const { page, errors } = o; calls = o.calls;
    const id = await openRanked(page);
    const line = (text) => page.locator('[data-asg-line]', { hasText: text });
    await page.context().setOffline(how.startsWith('offline'));
    version = 'test-2';
    await page.locator('[data-vact="asg-submit"]').click();
    if (how.startsWith('offline')) { await line('It sends when you are online').waitFor(); await page.context().setOffline(false); }
    await line('accept the statement').waitFor();
    assert.equal(stored, 0);
    assert.equal(await page.getByText('did not take').count(), 0, how);
    const toast = page.locator('.toast', { hasText: 'accept the statement' });
    if (how.startsWith('offline')) { await page.reload(); await ready(page); }
    // A small phone and a long statement, opened with the app's own button: the message must not cover Accept.
    if (how === 'by the usual button') { await page.setViewportSize({ width: 390, height: 664 }); await page.locator('#nav-meet').click(); } else await toast.getByRole('button', { name: 'My rounds' }).click();
    await page.locator('[data-asg-statement]', { hasText: 'New statement.' }).waitFor();
    await page.locator('[data-asg-accept]').click();
    await page.locator('[data-asg-row]').first().waitFor();
    for (let i = 0; i < 100 && !stored; i++) await page.waitForTimeout(30);
    await toast.waitFor({ state: 'detached' });
    await page.waitForTimeout(200);
    assert.equal(stored, 1, how);
    assert.equal(new Set(calls.filter((c) => c.path.endsWith('/ballots')).map((c) => c.body.ballot_id || c.body.id)).size, 1, 'the same ballot');
    await page.goto(ORIGIN + '/#/round/' + id + '/review');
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
  const o = await fixture(t, { width: 390, over }); calls = o.calls; const { page, errors } = o;
  await openRanked(page);
  await page.setViewportSize({ width: 390, height: 664 });
  next = true;
  await page.locator('[data-vact="asg-submit"]').click();
  const toast = page.locator('.toast', { hasText: 'accept the statement' });
  await toast.waitFor();
  // The same judge's ballot of a second meet, held for the same reason.
  await page.evaluate(([dev, box, token]) => {
    const d = JSON.parse(localStorage.getItem(dev)); d['meet-0002'] = { token, row: null }; localStorage.setItem(dev, JSON.stringify(d));
    const all = JSON.parse(localStorage.getItem(box)), one = Object.values(all)[0];
    all['second-ballot-0002'] = { ...one, id: 'second-ballot-0002', meetId: 'meet-0002', owner: 'device:meet-0002:t' + TabulaCore.assigned.shortHash(token) }; localStorage.setItem(box, JSON.stringify(all));
  }, ['tabulaEvents.assignedDevice.v1', 'tabulaEvents.assignedOutbox.v1', 'E'.repeat(40)]);
  for (const n of [1, 2]) {
    await toast.getByRole('button', { name: 'My rounds' }).click();
    await page.locator('[data-asg-statement]', { hasText: 'New statement.' }).waitFor();
    assert.equal(await toast.count(), 0, 'nothing covers Accept');
    await page.locator('[data-asg-accept]').click();
    await page.locator('[data-asg-row]').first().waitFor();
    for (let i = 0; i < 100 && stored.length < n; i++) await page.waitForTimeout(30);
    assert.equal(stored.length, n);
    await page.locator('a.back').click();
    if (n === 1) await toast.waitFor(); // the other ballot still says that it waits
  }
  await page.waitForTimeout(300);
  assert.deepEqual([stored.sort(), await toast.count(), errors], [['meet-0001', 'meet-0002'], 0, []]);
});

// Why: an assigned round is sent with a button. The tips, "Review and copy", "Copy ranks" and "Mark submitted" told the
// judge to copy the ballot somewhere else, or to mark it as sent when it was not. The judge's own rounds keep them.
test('an assigned round has no step that asks to copy; an own round keeps them', async (t) => {
  const { page, roomHash, errors } = await openPoints(t, { width: 390 });
  await page.locator('#go-review', { hasText: /^Review$/ }).waitFor();
  await page.locator('#keep-order').click(); await page.locator('#go-review').click();
  await page.locator('[data-vact="asg-submit"]').waitFor();
  assert.doesNotMatch(await page.locator('#screen').innerText(), /Copy ranks|Mark submitted|before you copy/);
  await page.evaluate(() => { location.hash = '#/'; });
  const card = page.locator('.md-next-card'); await card.waitFor();
  assert.doesNotMatch(await card.innerText(), /Mark submitted|copy/i);
  // The first-room tips: two steps, the last one ends them.
  const again = async () => { await page.evaluate(() => localStorage.removeItem('tabulaEvents.help.v1')); await page.goto(ORIGIN + '/' + roomHash); await page.reload(); await ready(page); };
  await again();
  const walk = page.locator('#help-walk');
  await walk.getByText('Step 1 of 2').waitFor(); await walk.getByRole('button', { name: 'Next' }).click();
  await walk.getByText('Step 2 of 2').waitFor(); await walk.getByRole('button', { name: 'Got it' }).click();
  assert.deepEqual([await walk.count(), await page.locator('details[open]').count()], [0, 0], 'the starters that step 2 opened are closed');
  // The same room as the judge's own round: as before.
  await page.evaluate(() => { const k = 'tabulaEvents.rooms.v1', l = JSON.parse(localStorage.getItem(k)); for (const r of l) { delete r.assigned; delete r.meet_id; delete r.panel_id; } localStorage.setItem(k, JSON.stringify(l)); });
  await again();
  await walk.getByText('Step 1 of 3').waitFor();
  await page.goto(ORIGIN + '/' + roomHash + '/rank'); await page.locator('#go-review', { hasText: 'Review and copy' }).waitFor();
  await page.goto(ORIGIN + '/' + roomHash + '/review'); await page.getByRole('button', { name: 'Copy ranks' }).waitFor();
  await page.goto(ORIGIN + '/#/'); await card.getByText('Mark submitted').waitFor();
  assert.deepEqual(errors, []);
});

// Why: the red line of a Submit with something missing stayed on the Rank screen, over the Review button, and after the ballot
// was sent. And the buttons of My rounds
// touched each other on a phone.
test('the red line goes after a good send, and the buttons of My rounds stand apart', async (t) => {
  const { page, roomHash, errors } = await openPoints(t, { width: 390 });
  const red = page.locator('.toast.is-error');
  await page.locator('#keep-order').click(); const boxes = page.locator('.rate-num');
  await boxes.first().fill('95'); await boxes.first().blur(); // points for one speaker only: all or none
  await page.evaluate((h) => { location.hash = h + '/review'; }, roomHash); await page.locator('[data-vact="asg-submit"]').click(); await red.waitFor();
  await page.evaluate((h) => { location.hash = h + '/rank'; }, roomHash); await red.waitFor({ state: 'detached' }); await boxes.first().fill(''); await boxes.first().blur();
  await page.locator('#go-review').click(); await page.locator('[data-vact="asg-submit"]').click();
  await page.locator('[data-asg-line]', { hasText: RECEIVED }).waitFor(); assert.equal(await red.count(), 0);
  await page.evaluate(() => { location.hash = '#/meet'; }); await page.locator('.asg-row').first().waitFor();
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    // CHANGED: found and measured in one step: the list can be drawn again between two, and the old buttons then measure 0. Old line:
    // const close = await page.locator('#asg-body .asg-acts').evaluateAll((rows) => rows.flatMap((row) => { const b = [...row.children].map((x) => x.getBoundingClientRect()); return b.slice(1).map((x, i) => Math.max(x.left - b[i].right, x.top - b[i].bottom)); }));
    const close = await page.evaluate(() => [...document.querySelectorAll('#asg-body .asg-acts')].flatMap((row) => { const b = [...row.children].map((x) => x.getBoundingClientRect()); return b.slice(1).map((x, i) => Math.max(x.left - b[i].right, x.top - b[i].bottom)); }));
    assert.ok(close.length >= 2 && close.every((x) => x >= 8), width + ' px: ' + close);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  }
});

// Why: from one meet's list to another's, a screen reader heard "accept the statement" with no message on screen.
test('from one meet to another in My rounds: the statement message is not made and not read', async (t) => {
  const { page, errors } = await fixture(t, { over: { ballots: () => ({ status: 403, body: { error: 'statement_required', statement: { version: 'test-2', text: 'New statement.' } } }) } });
  await openRanked(page);
  await page.locator('[data-vact="asg-submit"]').click();
  const toast = page.locator('.toast', { hasText: 'accept the statement' }); await toast.waitFor();
  await page.evaluate((d) => { const k = 'tabulaEvents.assignedDevice.v1'; localStorage.setItem(k, JSON.stringify({ ...JSON.parse(localStorage.getItem(k)), 'meet-0002': { token: d, row: null } })); }, 'E'.repeat(40));
  await page.locator('#nav-meet').click(); await page.locator('#asg-body').waitFor(); await toast.waitFor({ state: 'detached' });
  await page.evaluate(() => { window.__made = 0; new MutationObserver((l) => { for (const m of l) window.__made += [...m.addedNodes].filter((n) => /accept the statement/.test(n.textContent)).length; }).observe(document.getElementById('toasts'), { childList: true }); location.hash = '#/meet/meet-0002'; });
  await page.waitForFunction(() => location.hash === '#/meet/meet-0002'); await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => window.__made), 0);
  await page.locator('a.back').click(); await toast.waitFor(); // it still waits
  assert.deepEqual(errors, []);
});

// Why: the ballot of an assigned round goes with one button. Submit stood in the middle of Review, copy buttons and a PDF
// step stood round it, and after a send the button said "Send the fix" though nothing had changed.
test('Review of an assigned round: one Submit at the bottom, then "Ballot sent" and the next round; nothing to copy', async (t) => {
  const { page, roomHash, errors } = await openPoints(t, { width: 390 });
  await page.evaluate(() => { const k = 'tabulaEvents.rooms.v1', l = JSON.parse(localStorage.getItem(k)); l[0].entries[0].comment = 'A clear voice.'; l[0].reasonForRank = 'The first told the clearest story.'; localStorage.setItem(k, JSON.stringify(l)); });
  await page.reload(); await ready(page);
  await page.locator('#keep-order').click(); await page.locator('#go-review').click();
  const foot = page.locator('#review-submit'), words = () => foot.locator('a, button').allInnerTexts();
  await foot.getByRole('button', { name: 'Submit to organizer' }).waitFor();
  assert.deepEqual(await page.locator('#screen h2').allInnerTexts(), ['Ranks', 'Comments']);
  await page.locator('#review-checks', { hasText: 'Still open: ' }).waitFor();
  assert.equal(await page.locator('#screen').getByText('Empty', { exact: true }).count(), 0, 'one line says what is open');
  assert.doesNotMatch(await page.locator('#screen').innerText(), /cop(y|ied)|PDF/i);
  const seen = await foot.evaluate((el) => { const b = el.querySelector('button').getBoundingClientRect(); return [b.bottom <= innerHeight, b.width > el.clientWidth * 0.85]; });
  assert.deepEqual(seen, [true, true], 'on the screen, and full width');
  await page.locator('#review-more').click();
  assert.deepEqual((await page.getByRole('menuitem').allInnerTexts()).map((x) => x.split('\n')[0]), ['Save as PDF', 'Show speaking order']);
  await page.keyboard.press('Escape');
  for (const row of await page.locator('.review-open').all()) { await row.click(); await page.locator('.review-sheet').waitFor(); assert.equal(await page.locator('.review-sheet').getByRole('button', { name: /copy/i }).count(), 0); await page.keyboard.press('Escape'); }
  await foot.getByRole('button', { name: 'Submit to organizer' }).click();
  await foot.getByText(RECEIVED).waitFor();
  assert.deepEqual(await words(), ['Next round', 'Change the ballot']);
  assert.equal(await page.locator('#review-checks').count(), 0, 'sent: nothing is open');
  await foot.getByText('Ballot sent', { exact: true }).waitFor();
  await foot.getByRole('link', { name: 'Change the ballot' }).click();
  await page.waitForFunction((h) => location.hash === h + '/rank', roomHash);
  await page.locator('#rank-reason').fill('Another reason.');
  await page.locator('#go-review').click();
  await foot.getByRole('button', { name: 'Send the fix' }).waitFor(); assert.deepEqual(await words(), ['Send the fix']);
  await foot.getByText('Changes not sent.').waitFor();
  assert.deepEqual(errors, []);
});

// Why: the judge asks "where do I go now". The room was small text in the list and stood on no other screen, and My day
// still said "Rank the room" when only the sending was left.
test('the room is big on the next round and stands on the speaker screen and My day, also after a move; My day says Rank, then Send', async (t) => {
  let body = null, yes = false;
  const { page, errors } = await fixture(t, { width: 320, over: { accept: () => { yes = true; return { status: 200, body: {} }; }, myrounds: () => (yes ? { status: 200, body: body || ROUNDS } : { status: 403, body: { error: 'statement_required', statement: STATEMENT } }) } });
  await page.goto(ORIGIN + '/' + LINK); await ready(page); await accept(page);
  const next = page.locator('.asg-next');
  await next.waitFor();
  assert.deepEqual([await next.count(), await next.locator('.asg-room').innerText(), await page.locator('.asg-row:not(.asg-next)').count(), await page.locator('#asg-paste').count()], [1, 'Room D-12', 1, 0]);
  await page.getByRole('button', { name: 'Another link' }).click();
  assert.equal(await page.evaluate(() => document.activeElement.id), 'asg-paste');
  await page.getByRole('button', { name: 'Check in' }).click();
  await page.locator('[data-asg-note]', { hasText: 'You are checked in.' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Check in' }).count(), 0);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'screen-title', 'the focus is not lost');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await next.getByRole('button', { name: 'Open' }).click();
  await page.locator('#screen-title', { hasText: 'Round 2 · Room D-12' }).waitFor();
  body = { ...ROUNDS, rounds: [{ ...ROUNDS.rounds[0], room: 'Library' }, ROUNDS.rounds[1]] }; // the same version
  await page.evaluate(() => { location.hash = '#/meet'; }); await next.locator('.asg-room', { hasText: 'Library' }).waitFor();
  await page.evaluate(() => { location.hash = '#/'; });
  const card = page.locator('.md-next-card'); await card.getByText('Room Library').waitFor();
  const done = (rank) => page.evaluate((x) => { const k = 'tabulaEvents.rooms.v1', l = JSON.parse(localStorage.getItem(k)); for (const e of l[0].entries) e.status = 'done'; localStorage.setItem(k, JSON.stringify(l)); if (x) location.hash = '#/round/' + l[0].id + '/rank'; }, rank);
  await done(false); await page.reload(); await ready(page);
  await card.getByRole('link', { name: /^Rank(?! the)/ }).click();
  await page.locator('#keep-order').click();
  await page.evaluate(() => { location.hash = '#/'; });
  await card.getByRole('link', { name: /^Send/ }).click();
  await page.locator('[data-vact="asg-submit"]').waitFor();
  assert.deepEqual(errors, []);
});

// Why: a round held in two parts has a long name. On a small phone it must not push the room or Open off the screen.
test('a round name of 34 letters fits at 320 px: the card, the thin row and the open round', async (t) => {
  const long = (r, i) => ({ ...r, round: 'Quarterfinal Round 2, flight ' + (i + 1) + ' (B)' });
  let yes = false;
  const { page, errors } = await fixture(t, { width: 320, over: { accept: () => { yes = true; return { status: 200, body: {} }; }, myrounds: () => (yes ? { status: 200, body: { ...ROUNDS, rounds: ROUNDS.rounds.map(long) } } : { status: 403, body: { error: 'statement_required', statement: STATEMENT } }) } });
  await page.goto(ORIGIN + '/' + LINK); await ready(page); await accept(page);
  await page.locator('.asg-next').waitFor();
  const fits = async (sel) => { for (const b of await page.locator(sel).evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return [r.width > 0, r.left >= 0, r.right <= innerWidth, el.scrollWidth <= el.clientWidth + 1]; }))) assert.deepEqual(b, [true, true, true, true], sel); };
  await fits('.asg-row'); await fits('.asg-row button');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '-long-list.png' });
  await page.locator('[data-asg-open="panel-0001"]').click();
  await page.locator('#screen-title', { hasText: 'flight 1 (B) · Room D-12' }).waitFor(); await fits('#screen-title');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '-long-open.png' });
  assert.deepEqual(errors, []);
});

// Why: the organiser changed a round after its ballot went, and the app still said "Ballot sent" and led on to the next round.
test('a round changed after the send: Review and My day say so, and it is first in My rounds with the new codes', async (t) => {
  let body = null, yes = false;
  const { page, errors } = await fixture(t, { width: 390, over: { accept: () => { yes = true; return { status: 200, body: {} }; }, myrounds: () => (yes ? { status: 200, body: body || ROUNDS } : { status: 403, body: { error: 'statement_required', statement: STATEMENT } }) } });
  await openRanked(page);
  const review = await page.evaluate(() => location.hash), foot = page.locator('#review-submit');
  await foot.getByRole('button', { name: 'Submit to organizer' }).click(); await foot.getByText('Ballot sent', { exact: true }).waitFor();
  body = { ...ROUNDS, rounds: [{ ...ROUNDS.rounds[0], panel_version: 2, speakers: [{ code: 'Z99', order: 1 }, { code: 'B07', order: 2 }] }, ROUNDS.rounds[1]] };
  await foot.getByRole('link', { name: 'Next round' }).click();
  const next = page.locator('.asg-next');
  await next.getByText('Z99, B07').waitFor(); assert.equal(await next.locator('[data-asg-status="submitted"]').count(), 0);
  await page.evaluate(() => { location.hash = '#/'; }); await page.locator('#screen').getByText('Round changed').first().waitFor();
  await page.evaluate((h) => { location.hash = h; }, review);
  await foot.getByText('The organizer changed this round after you sent. Open it again from My rounds.').waitFor();
  assert.deepEqual(await foot.locator('a, button').allInnerTexts(), ['My rounds']);
  await foot.getByRole('link', { name: 'My rounds' }).click();
  await next.getByRole('button', { name: 'Open' }).click();
  await page.waitForFunction(() => { const r = (JSON.parse(localStorage.getItem('tabulaEvents.rooms.v1')) || [])[0]; return r && r.entries.some((e) => e.code === 'Z99'); });
  assert.deepEqual(errors, []);
});

// Why: a judge who is free to go at one meet had no field for the link of the next one; in the home-screen app that is the only way in.
test('free to go with an empty list still offers "Another link", and nothing else', async (t) => {
  let yes = false;
  const { page, errors } = await fixture(t, { width: 390, over: { accept: () => { yes = true; return { status: 200, body: {} }; }, myrounds: () => (yes ? { status: 200, body: { ...ROUNDS, rounds: [], free_to_go: true } } : { status: 403, body: { error: 'statement_required', statement: STATEMENT } }) } });
  await page.goto(ORIGIN + '/' + LINK); await ready(page); await accept(page);
  await page.locator('.asg-free').waitFor();
  assert.deepEqual(await page.locator('#asg-body button').allInnerTexts(), ['Another link']);
  await page.locator('#asg-body').getByRole('button', { name: 'Another link' }).click();
  assert.equal(await page.evaluate(() => document.activeElement.id), 'asg-paste');
  assert.deepEqual(errors, []);
});

// Why: the message about a missing rank lay over the Submit button. And after the last ballot "Next round" led to no round.
test('what is missing never covers Submit; after the last ballot the button says My rounds', async (t) => {
  const { page, roomHash, errors } = await openPoints(t, { width: 320 });
  const ranks = (on) => page.evaluate((x) => { const k = 'tabulaEvents.rooms.v1', l = JSON.parse(localStorage.getItem(k)); l[0].entries.forEach((e, i) => { e.rank = x ? i + 1 : null; }); localStorage.setItem(k, JSON.stringify(l)); }, on);
  await page.evaluate((h) => { location.hash = h + '/review'; }, roomHash);
  await ranks(false); await page.reload(); await ready(page);
  const foot = page.locator('#review-submit');
  await foot.getByRole('button', { name: 'Submit to organizer' }).click();
  await page.locator('.toast').first().waitFor();
  assert.ok(await page.evaluate(() => { const b = document.querySelector('#review-submit button').getBoundingClientRect(); return [...document.querySelectorAll('.toast')].every((x) => x.getBoundingClientRect().bottom <= b.top); }));
  await ranks(true); await page.reload(); await ready(page);
  await page.evaluate(() => { location.hash = '#/meet'; }); await page.locator('.asg-row').first().waitFor(); // the list is in
  await page.evaluate((h) => { location.hash = h + '/review'; }, roomHash);
  await foot.getByRole('button', { name: 'Submit to organizer' }).click();
  await foot.getByRole('link', { name: 'My rounds' }).waitFor();
  assert.deepEqual(errors, []);
});

// Why: the version of a round goes up at every change, also of the room, the time or another judge. A judge whose ballot is in
// must not be asked again for nothing, must see where to be now, and must be asked when the entries are others.
test('after the send: a new room, a taken-away room, a flight or another speaking order keeps "Ballot sent"; another entry does not; an undone change does', async (t) => {
  let body = null, yes = false, calls = 0;
  const { page, errors } = await fixture(t, { width: 390, over: { accept: () => { yes = true; return { status: 200, body: {} }; }, myrounds: () => { calls++; return yes ? { status: 200, body: body || ROUNDS } : { status: 403, body: { error: 'statement_required', statement: STATEMENT } }; } } });
  await openRanked(page);
  const review = await page.evaluate(() => location.hash), foot = page.locator('#review-submit'), sent = foot.getByText('Ballot sent', { exact: true });
  await foot.getByRole('button', { name: 'Submit to organizer' }).click(); await sent.waitFor();
  const show = async (version, more, open = false) => {
    body = { ...ROUNDS, rounds: [{ ...ROUNDS.rounds[0], panel_version: version, ...more }, ROUNDS.rounds[1]] };
    const n = calls; await page.evaluate(() => { location.hash = '#/meet'; }); while (calls === n) await page.waitForTimeout(20);
    await page.locator('.asg-row').first().waitFor(); await page.waitForTimeout(150);
    const next = await page.locator('.asg-next').getAttribute('data-asg-row');
    if (open) { await page.locator('[data-asg-open="panel-0001"]').click(); await page.locator('#screen-title', { hasText: 'Round 2' }).waitFor(); }
    const place = await page.evaluate(() => JSON.parse(localStorage.getItem('tabulaEvents.rooms.v1'))[0].assigned.room);
    await page.evaluate((h) => { location.hash = h; }, review); await foot.locator('a').first().waitFor();
    return [next, await sent.count(), place];
  };
  const order = (...codes) => ({ speakers: codes.map((code, i) => ({ code, order: i + 1 })) });
  assert.deepEqual(await show(2, { room: 'Library' }), ['panel-0002', 1, 'Library']);
  assert.deepEqual(await show(3, { room: '' }), ['panel-0002', 1, ''], 'the room was taken away');
  assert.deepEqual(await show(4, { round: 'Round 2, flight 2' }), ['panel-0002', 1, 'D-12']);
  assert.deepEqual(await show(5, order('B07', 'A12')), ['panel-0002', 1, 'D-12'], 'another speaking order');
  assert.deepEqual(await show(5, order('B07', 'A12'), true), ['panel-0002', 1, 'D-12'], 'also when the judge opens it');
  assert.deepEqual(await show(6, { ...order('Z99', 'B07'), room: 'Gym' }), ['panel-0001', 0, 'Gym'], 'another entry, and where it is now');
  await foot.getByText('The organizer changed this round after you sent.').waitFor();
  assert.deepEqual(await show(1, {}), ['panel-0002', 1, 'D-12'], 'undone: the first version is back');
  assert.deepEqual(errors, []);
});

// Why: the organiser changed an entry, the judge opened the round (the old entry goes with its rank and comment), and the
// change was undone. The first ballot counts, but the round asked for it again, and a new send would have dropped the comment.
test('a change that is undone after the judge opened it: opening the round shows the ballot that went', async (t) => {
  let body = null, yes = false, calls = 0;
  const { page, errors } = await fixture(t, { width: 390, over: { accept: () => { yes = true; return { status: 200, body: {} }; }, myrounds: () => { calls++; return yes ? { status: 200, body: body || ROUNDS } : { status: 403, body: { error: 'statement_required', statement: STATEMENT } }; } } });
  await openRanked(page);
  const review = await page.evaluate(() => location.hash), foot = page.locator('#review-submit');
  await page.evaluate(() => { const k = 'tabulaEvents.rooms.v1', l = JSON.parse(localStorage.getItem(k)); l[0].entries.find((e) => e.code === 'A12').comment = 'A clear voice.'; localStorage.setItem(k, JSON.stringify(l)); });
  await page.reload(); await ready(page);
  await foot.getByRole('button', { name: 'Submit to organizer' }).click(); await foot.getByText('Ballot sent', { exact: true }).waitFor();
  const state = () => page.evaluate(() => JSON.parse(localStorage.getItem('tabulaEvents.rooms.v1'))[0].entries.map((e) => [e.code, Number(e.rank) || 0, e.comment || '']));
  const was = await state();
  const reopen = async (code) => { const n = calls; await page.evaluate(() => { location.hash = '#/meet'; }); while (calls === n) await page.waitForTimeout(20); await page.locator('[data-asg-open="panel-0001"]:enabled').click(); await page.waitForFunction((c) => JSON.parse(localStorage.getItem('tabulaEvents.rooms.v1'))[0].entries.some((e) => e.code === c), code); };
  body = { ...ROUNDS, rounds: [{ ...ROUNDS.rounds[0], panel_version: 2, speakers: [{ code: 'Z99', order: 1 }, { code: 'B07', order: 2 }] }, ROUNDS.rounds[1]] };
  await reopen('Z99'); body = ROUNDS; await reopen('A12');
  assert.deepEqual(await state(), was);
  await page.evaluate((h) => { location.hash = h; }, review); await foot.getByText('Ballot sent', { exact: true }).waitFor();
  assert.deepEqual(errors, []);
});

// Why: with a phone keyboard open, the bar with Submit must never lie over the line a judge types in a long reason. Here the
// reason is written in a sheet over the page, so the bar cannot reach it; this test keeps it so.
test('a phone keyboard: a long reason is written clear of the bar with Submit', async (t) => {
  const { page, errors } = await fixture(t, { width: 390 });
  await openRanked(page);
  await page.locator('#review-comments [data-id="reason"]').tap();
  const box = page.locator('#edit-reason-box'); if (!(await box.count())) await page.locator('[data-key="edit-reason"]').tap();
  await box.fill(Array.from({ length: 60 }, (_, i) => 'Line ' + (i + 1)).join('\n')); await box.tap();
  for (const height of [544, 367]) {
    await page.setViewportSize({ width: height === 367 ? 375 : 390, height });
    for (const at of [Infinity, 200]) {
      await box.evaluate((el, n) => el.setSelectionRange(Math.min(n, el.value.length), Math.min(n, el.value.length)), at === Infinity ? 1e6 : at); await page.keyboard.type('More words.'); await page.waitForTimeout(150);
      const seen = await box.evaluate((el) => { const r = el.getBoundingClientRect(), hit = [r.top + 12, r.bottom - 12].map((y) => y > 0 && y < innerHeight && document.elementFromPoint(r.left + 40, y) === el); return { hit, top: r.top, bottom: r.bottom, h: innerHeight }; });
      assert.ok(seen.hit.every(Boolean), JSON.stringify(seen)); // the whole field shows, so every line in it does
    }
  }
  assert.deepEqual(errors, []);
});

// Why: in Debate a round opened empty when a signed-in judge wrote in one page and opened their own link in a second one:
// both pages wrote at the same moment. Here only one page writes at a time. The second one waits, calls and changes nothing,
// and after the first is closed the room opens with its words. Another judge's link on the same device never shows them.
test('own link in a second page: it waits for the first page, then the room has its words; another judge\'s link never shows them', async (t) => {
  const mark = 'acct-mark-Fictional-Judge', acc = { displayName: 'Fictional Judge', account_mark: mark, programs: [] };
  for (const own of [true, false]) {
    const { page: a, context, calls, errors } = await fixture(t, { profile: () => ({ status: 200, body: acc }), over: { myrounds: () => ({ status: 200, body: ROUNDS }), accept: () => ({ status: 200, body: {} }),
      device: () => ({ status: 200, body: own ? { device_token: DEVICE, same_account: true, account_mark: mark } : { device_token: 'T'.repeat(40), row_mark: 'row-of-two-0001', same_account: false } }) } });
    const list = async (p) => { const yes = p.locator('[data-asg-accept]'), row = p.locator('[data-asg-open="panel-0001"]:enabled'); await yes.or(row).first().waitFor(); if (await yes.count()) await yes.click(); await row.waitFor(); };
    const stored = (p) => p.evaluate(() => JSON.stringify({ ...localStorage }));
    await a.goto(ORIGIN + '/'); await ready(a); await a.evaluate(() => { localStorage.setItem('tabulaEvents.assignedMeet.v1', JSON.stringify({ meetId: 'meet-0001' })); location.hash = '#/meet'; });
    await list(a); await a.locator('[data-asg-open="panel-0001"]').click(); await a.waitForFunction(() => /^#\/round\//.test(location.hash));
    await a.evaluate(() => { const k = 'tabulaEvents.rooms.v1', l = JSON.parse(localStorage.getItem(k)); l[0].entries[0].notes = 'Words of one.'; localStorage.setItem(k, JSON.stringify(l)); });
    const b = await context.newPage(); b.setDefaultTimeout(10000);
    const before = await stored(a), n = calls.length;
    await b.goto(ORIGIN + '/' + LINK); await b.waitForFunction(() => document.documentElement.dataset.writer && document.documentElement.dataset.writer !== 'held'); await b.waitForTimeout(600);
    assert.equal(await b.locator('[data-asg-continue], [data-asg-open], textarea').count(), 0, 'the second page waits');
    assert.deepEqual([await stored(a), calls.length], [before, n], 'and changes and calls nothing');
    await a.close(); await b.locator('#events-writer-retry').click(); await ready(b);
    if (!(await b.locator('[data-asg-continue]').count())) await b.evaluate((h) => { location.hash = h; }, LINK);
    await b.locator('[data-asg-continue]').click(); await list(b);
    await b.locator('[data-asg-open="panel-0001"]').click(); await b.waitForFunction(() => /^#\/round\//.test(location.hash));
    const rooms = await b.evaluate(() => JSON.parse(localStorage.getItem('tabulaEvents.rooms.v1')).map((r) => [r.assigned.owner.split(':')[0], JSON.stringify(r).includes('Words of one.')]).sort());
    assert.deepEqual(rooms, own ? [['device', true]] : [['device', false], ['in', true]]);
    const shown = await b.evaluate(() => [...document.querySelectorAll('textarea')].map((x) => x.value).join() + document.body.innerText);
    if (!own) assert.ok(!shown.includes('Words of one.'));
    assert.deepEqual(errors, []);
  }
});

// Why: the organizer discarded a ballot that was sent, with the same entries, and Review still said "Ballot sent". It must ask
// for a new one with the ranks kept, on every screen, and send it as a new ballot.
test('a discarded ballot: Review asks for a new one, the ranks stay, and it goes as a new ballot', async (t) => {
  let named = null, yes = false;
  const list = () => ({ ...ROUNDS, rounds: [{ ...ROUNDS.rounds[0], panel_version: named ? 2 : 1, ...(named ? { discarded_ballots: [named] } : {}) }, ROUNDS.rounds[1]] });
  const { page, calls, errors } = await fixture(t, { width: 390, over: { accept: () => { yes = true; return { status: 200, body: {} }; }, myrounds: () => (yes ? { status: 200, body: list() } : { status: 403, body: { error: 'statement_required', statement: STATEMENT } }),
    ballots: () => (calls.at(-1).body.client_ballot_id === named ? { status: 409, body: { error: 'ballot_discarded', state: 'discarded', rev: 1 } } : { status: 200, body: { state: 'submitted', ballot_id: 'b-1' } }) } });
  await openRanked(page);
  const review = await page.evaluate(() => location.hash), foot = page.locator('#review-submit'), sends = () => calls.filter((c) => c.path.endsWith('/ballots')).map((c) => c.body);
  await foot.getByRole('button', { name: 'Submit to organizer' }).click(); await foot.getByText('Ballot sent', { exact: true }).waitFor();
  named = sends()[0].client_ballot_id;
  await foot.getByRole('link', { name: 'Next round' }).click();
  await page.locator('.asg-next[data-asg-row="panel-0001"], .asg-next', { has: page.locator('[data-asg-open="panel-0001"]') }).waitFor();
  await page.locator('[data-asg-open="panel-0001"]').click(); await page.waitForFunction(() => /^#\/round\//.test(location.hash));
  await page.evaluate((h) => { location.hash = h; }, review);
  await foot.getByText('The organizer changed this round. Check it before you send.').waitFor();
  assert.deepEqual([await foot.getByText('Ballot sent', { exact: true }).count(), sends().length], [0, 1], 'nothing goes by itself');
  await foot.getByRole('button', { name: 'Submit to organizer' }).click(); await foot.getByText('Ballot sent', { exact: true }).waitFor();
  assert.equal(sends().length, 2); assert.notEqual(sends()[1].client_ballot_id, named);
  assert.deepEqual([sends()[1].rev, sends()[1].payload.ranks], [1, sends()[0].payload.ranks], 'the ranks stayed');
  assert.deepEqual(errors, []);
});

// Why: a discarded ballot's round was locked before a new one went, and the room was deleted with its ranks and comments.
test('a discarded ballot, and the round is locked before the new one went: the room stays, and nothing is asked for', async (t) => {
  let named = null, state = 'open', yes = false;
  const list = () => ({ ...ROUNDS, rounds: [{ ...ROUNDS.rounds[0], state, ...(named ? { discarded_ballots: named } : {}) }, ROUNDS.rounds[1]] });
  const { page, calls, errors } = await fixture(t, { width: 390, over: { accept: () => { yes = true; return { status: 200, body: {} }; }, myrounds: () => (yes ? { status: 200, body: list() } : { status: 403, body: { error: 'statement_required', statement: STATEMENT } }), ballots: () => ({ status: 200, body: { state: 'submitted', ballot_id: 'b-1' } }) } });
  await openRanked(page);
  const review = await page.evaluate(() => location.hash), foot = page.locator('#review-submit'), sends = () => calls.filter((c) => c.path.endsWith('/ballots'));
  await foot.getByRole('button', { name: 'Submit to organizer' }).click(); await foot.getByText('Ballot sent', { exact: true }).waitFor();
  const again = async () => { await page.evaluate(() => { location.hash = '#/meet'; }); await page.reload(); await page.waitForTimeout(1200); await page.evaluate((h) => { location.hash = h; }, review); await foot.waitFor(); };
  named = [sends()[0].body.client_ballot_id]; await again(); await foot.getByText('The organizer changed this round. Check it before you send.').waitFor();
  named = []; state = 'locked'; await again();
  assert.deepEqual([await page.evaluate(() => location.hash), await foot.getByText('Check it before you send').count(), await foot.getByText('Ballot sent', { exact: true }).count(), sends().length], [review, 0, 0, 1]);
  assert.deepEqual(errors, []);
});

// Why: a judge pressed Submit in a locked round, the server refused, and the next list deleted the room with its ranks. The
// organizer never got them. The room stays until 2 days after the meet, and then it goes at the next start.
test('a ballot refused in a locked round: the room stays after the next lists, and goes at a start after the last day', async (t) => {
  for (const error of ['ballot_final', 'ballot_exists']) {
    let state = 'open', yes = false; const list = () => ({ ...ROUNDS, rounds: [{ ...ROUNDS.rounds[0], state }, ROUNDS.rounds[1]] });
    const { page, calls, errors } = await fixture(t, { width: 390, over: { accept: () => { yes = true; return { status: 200, body: {} }; }, myrounds: () => (yes ? { status: 200, body: list() } : { status: 403, body: { error: 'statement_required', statement: STATEMENT } }), ballots: () => ({ status: 409, body: { error } }) } });
    await openRanked(page);
    const review = await page.evaluate(() => location.hash), foot = page.locator('#review-submit');
    const again = async () => { await page.evaluate(() => { location.hash = '#/meet'; }); await page.reload(); await page.waitForTimeout(1200); await page.evaluate((h) => { location.hash = h; }, review); await foot.waitFor(); };
    const ranks = () => page.evaluate(() => JSON.stringify(Object.entries(localStorage).filter(([k]) => /rooms/i.test(k)).flatMap(([, v]) => JSON.parse(v)).filter((r) => r.assigned && r.assigned.panelId === 'panel-0001').map((r) => r.ranks || r.ballot || r.entries)));
    state = 'locked'; await again(); const had = await ranks(); assert.ok(had.length > 10, had);
    await foot.getByRole('button', { name: 'Submit to organizer' }).click(); await page.waitForFunction(() => Object.entries(localStorage).some(([k, v]) => /outbox/i.test(k) && v.includes('"status":"final"')));
    await again(); await again();
    assert.deepEqual([await page.evaluate(() => location.hash), await ranks(), calls.filter((c) => c.path.endsWith('/ballots')).length], [review, had, 1], error);
    await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (/meets/i.test(k)) { const m = JSON.parse(localStorage.getItem(k)); for (const x of Object.values(m)) if (x && typeof x === 'object' && 'ends' in x) x.ends = Date.now() - 2 * 24 * 60 * 60 * 1000 - 1000; localStorage.setItem(k, JSON.stringify(m)); } });
    await page.evaluate(() => { location.hash = '#/'; }); await page.reload(); await page.waitForTimeout(800);
    assert.equal(await ranks(), '[]', 'the last day'); assert.deepEqual(errors, []);
  }
});

// Why: a judge sent the ranks, wrote a comment without "Send the fix", and opened My rounds after the organizer locked the
// round. The room and the comment were gone, with no message.
test('words written after the send stay when the round is locked: "Changes not sent.", no button to send, and the words can be read', async (t) => {
  let state = 'open', yes = false; const list = () => ({ ...ROUNDS, rounds: [{ ...ROUNDS.rounds[0], state }, ROUNDS.rounds[1]] });
  const { page, calls, errors } = await fixture(t, { width: 390, over: { accept: () => { yes = true; return { status: 200, body: {} }; }, myrounds: () => (yes ? { status: 200, body: list() } : { status: 403, body: { error: 'statement_required', statement: STATEMENT } }), ballots: () => ({ status: 200, body: { state: 'submitted', ballot_id: 'b-1' } }) } });
  await openRanked(page);
  const review = await page.evaluate(() => location.hash), foot = page.locator('#review-submit');
  await foot.getByRole('button', { name: 'Submit to organizer' }).click(); await foot.getByText('Ballot sent', { exact: true }).waitFor();
  const key = await page.evaluate(() => Object.keys(localStorage).find((k) => /rooms/i.test(k) && localStorage.getItem(k).includes('panel-0001')));
  // The sent round, with another comment; and another judge's room for the same round.
  const words = (text) => page.evaluate(([k, w]) => { const all = JSON.parse(localStorage.getItem(k)), r = all.find((x) => x.assigned && x.assigned.panelId === 'panel-0001' && x.id !== 'other-judge-room'); r.reasonForRank = w; r.updatedAt = Date.now(); if (!all.some((x) => x.id === 'other-judge-room')) all.push({ ...JSON.parse(JSON.stringify(r)), id: 'other-judge-room', reasonForRank: 'Words of another judge.', assigned: { ...r.assigned, owner: 'someone-else' } }); localStorage.setItem(k, JSON.stringify(all)); }, [key, text]);
  const reasons = () => page.evaluate((k) => JSON.parse(localStorage.getItem(k)).filter((r) => r.assigned && r.assigned.panelId === 'panel-0001').map((r) => r.reasonForRank).sort(), key);
  const first = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).find((x) => x.assigned && x.assigned.panelId === 'panel-0001').reasonForRank || '', key);
  await words('The long reason.'); state = 'locked';
  const again = async () => { await page.evaluate(() => { location.hash = '#/meet'; }); await page.reload(); await page.waitForTimeout(1200); };
  await again(); await page.locator('[data-asg-open="panel-0001"]').click(); await page.waitForFunction(() => /^#\/round\//.test(location.hash));
  await page.evaluate((h) => { location.hash = h; }, review); await foot.getByText('Changes not sent.', { exact: true }).waitFor();
  assert.deepEqual([await foot.locator('button, a').count(), await foot.getByText('Ballot sent', { exact: true }).count()], [0, 0]);
  assert.match(await page.locator('body').innerText(), /The long reason\./);
  await again(); assert.deepEqual(await reasons(), ['The long reason.', 'Words of another judge.']);
  assert.equal(calls.filter((c) => c.path.endsWith('/ballots')).length, 1);
  // As it was sent again: nothing is unsent, so the room goes, as before. The other judge's stays.
  await words(first); await again(); assert.deepEqual(await reasons(), ['Words of another judge.']);
  assert.deepEqual(errors, []);
});

// Why: a locked round came back as open, and "Open" said that the round is not on this device.
test('a locked round is opened again: the judge opens it, the draft is kept, and the fix replaces the first ballot', async (t) => {
  let state = 'open', yes = false, stored = null, n = 0; const list = () => ({ ...ROUNDS, rounds: [{ ...ROUNDS.rounds[0], state }, ROUNDS.rounds[1]] });
  const { page, calls, errors } = await fixture(t, { width: 390, over: { accept: () => { yes = true; return { status: 200, body: {} }; }, myrounds: () => (yes ? { status: 200, body: list() } : { status: 403, body: { error: 'statement_required', statement: STATEMENT } }),
    ballots: () => { const b = calls.filter((c) => c.path.endsWith('/ballots')).at(-1).body; n++; if (stored && stored.client_ballot_id !== b.client_ballot_id) return { status: 409, body: { error: 'ballot_exists' } }; stored = b; return { status: 200, body: { state: 'submitted', ballot_id: 'b-1' } }; } } });
  const foot = page.locator('#review-submit'), again = async () => { await page.evaluate(() => { location.hash = '#/meet'; }); await page.reload(); await page.waitForTimeout(1200); };
  const rooms = () => page.evaluate(() => Object.keys(localStorage).filter((k) => /rooms/i.test(k)).flatMap((k) => JSON.parse(localStorage.getItem(k))).filter((r) => r.assigned && r.assigned.panelId === 'panel-0001').map((r) => r.reasonForRank || ''));
  await openRanked(page); await foot.getByRole('button', { name: 'Submit to organizer' }).click(); await foot.getByText('Ballot sent', { exact: true }).waitFor();
  const first = stored; state = 'locked'; await again(); assert.deepEqual(await rooms(), [], 'locked, nothing unsent: the round goes');
  state = 'open'; await again(); await page.locator('[data-asg-open="panel-0001"]').click(); await page.waitForFunction(() => /^#\/round\//.test(location.hash));
  const id = (await page.evaluate(() => location.hash)).split('/')[2], go = (stage) => page.evaluate((h) => { location.hash = h; }, '#/round/' + id + '/' + stage);
  // The server gives no ballot back: the round is empty, not "Ballot sent", and nothing went.
  await go('review'); await foot.waitFor({ state: 'attached' }); assert.deepEqual([await foot.getByText('Ballot sent', { exact: true }).count(), n], [0, 1]);
  await go('rank'); await page.locator('.board-row').first().waitFor(); await page.locator('#rank-reason').fill('Changed.'); await page.reload(); await page.locator('.board-row').first().waitFor();
  assert.deepEqual(await rooms(), ['Changed.'], 'the draft is kept');
  await page.getByRole('button', { name: 'Keep this order' }).click(); await go('review'); await foot.getByRole('button', { name: 'Submit to organizer' }).click(); await foot.getByText('Ballot sent', { exact: true }).waitFor();
  assert.deepEqual([stored.client_ballot_id === first.client_ballot_id, stored.rev, stored.payload.reason], [true, first.rev + 1, 'Changed.']);
  state = 'locked'; await again(); assert.deepEqual([await rooms(), n, errors], [[], 2, []]);
});
