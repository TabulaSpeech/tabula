// Speech Events: assigned rounds in the real built app with a fake server (context.route): the switch off, the link,
// My rounds at 390 px and 1280 px, opening a round, and Submit to organiser offline then online. Fictional data only.
// The "on" build is the same build with ASSIGNED_ROUNDS_ON set to true in its copy of assigned-flags.js.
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
const ROUNDS = { schema_version: 2, statement: STATEMENT, meet_ends: Date.now() + 8 * 60 * 60 * 1000, rounds: [
  { panel_id: 'panel-0001', panel_version: 1, round: 'Round 2', start: Date.now() - 5 * 60 * 1000, room: 'D-12', event: { id: 'hi', name: 'Humorous Interpretation' },
    rules: { points: { min: 70, max: 100, step: 1 } }, state: 'open', speakers: [{ code: 'B07', order: 2 }, { code: 'A12', order: 1 }] },
  { panel_id: 'panel-0002', panel_version: 1, round: 'Round 3', start: Date.now() + 3 * 60 * 60 * 1000, room: 'D-14', event: { id: 'oo', name: 'Original Oratory' },
    rules: { points: { min: 70, max: 100, step: 1 } }, state: 'open', speakers: [{ code: 'C33', order: 1 }] },
] };

let temp = null, outOff = null, outOn = null;
function builds() {
  if (outOff) return;
  temp = mkdtempSync(join(tmpdir(), 'events-assigned-'));
  outOff = build(join(temp, 'off'));
  outOn = join(temp, 'on');
  cpSync(outOff, outOn, { recursive: true });
  const flags = join(outOn, 'js', 'assigned-flags.js');
  const src = readFileSync(flags, 'utf8');
  assert.match(src, /export const ASSIGNED_ROUNDS_ON = false;/);
  writeFileSync(flags, src.replace('export const ASSIGNED_ROUNDS_ON = false;', 'export const ASSIGNED_ROUNDS_ON = true;'));
}
test.after(() => { if (temp) rmSync(temp, { recursive: true, force: true }); });

// over: { device, accept, checkin, ballots } answers that replace the default ones, each () => { status, body }.
// me: the answer to GET /api/v1/me (signed out by default).
async function fixture(t, { on = true, width = 1280, over = {}, me = () => ({ status: 401, body: {} }) } = {}) {
  builds();
  const out = on ? outOn : outOff;
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const mobile = width < 820;
  const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width, height: 844 }, isMobile: mobile, hasTouch: mobile });
  const calls = [], errors = [];
  let accepted = false; // the fake server asks for the statement until the judge accepts it
  context.on('page', (page) => page.on('pageerror', (e) => errors.push(e.message)));
  await context.route('**/*', async (route) => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== ORIGIN) return route.fulfill({ contentType: 'text/html', body: '<h1>Elsewhere</h1>' });
    if (url.pathname === '/api/v1/me') { const m = me(); return route.fulfill({ status: m.status, json: m.body }); }
    if (url.pathname.startsWith('/api/v1/meets/')) {
      calls.push({ method: req.method(), path: url.pathname, headers: req.headers(), body: req.postDataJSON?.() ?? null });
      const name = url.pathname.split('/').pop().replace('-', '');
      if (over[name]) { const o = over[name](); if (name === 'accept' && o.status < 300) accepted = true; return route.fulfill({ status: o.status, json: o.body }); }
      if (url.pathname.endsWith('/push') || url.pathname.endsWith('/check-in')) return route.fulfill({ status: 204, body: '' });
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
  await page.locator('[data-asg-statement]', { hasText: 'Placeholder statement.' }).waitFor();
  await page.locator('[data-asg-accept]').click();
}

// Why: the switch is off until the owner turns it on. With it off, a link must add nothing to the page and call
// nothing; the token only leaves the address.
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
  // Why: judges use phones in the hall and laptops at a desk. My rounds must fit both with no sideways scroll, with each
  // Open button on screen and big enough to tap on a phone (44 px); the link is exchanged once and leaves the address, and
  // the judge accepts the server's statement (a neutral placeholder) before the rounds show.
  test(`switch on at ${width} px: the link is exchanged once and My rounds fits the screen`, async (t) => {
    const { page, calls, errors } = await fixture(t, { width });
    await page.goto(ORIGIN + '/' + LINK);
    await ready(page);
    await accept(page);
    await page.locator('.asg-row [data-asg-open]').first().waitFor();
    assert.equal(await page.evaluate(() => location.hash), '#/meet');
    assert.deepEqual(calls.filter((c) => !c.path.endsWith('/push')).map((c) => c.method + ' ' + c.path), ['POST /api/v1/meets/meet-0001/device', 'GET /api/v1/meets/meet-0001/my-rounds',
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

// Why: judges lose signal in school halls. A ballot submitted offline must stay on the device and be sent
// once when the device is back online, with the receipt time on screen. The round carries meet_id and panel_id, shows
// the codes reminder, and never enters the local History.
test('switch on: open a round in speaking order, submit offline, then it sends once online', async (t) => {
  const { page, context, calls, errors } = await fixture(t);
  await page.goto(ORIGIN + '/' + LINK);
  await ready(page);
  await accept(page);
  await page.locator('[data-asg-open="panel-0001"]').click();
  await page.waitForFunction(() => /^#\/round\//.test(location.hash));
  const id = await page.evaluate(() => location.hash.split('/')[2]);
  const room = await page.evaluate((rid) => JSON.parse(localStorage.getItem('tabulaEvents.rooms.v1')).find((r) => r.id === rid), id);
  assert.deepEqual(room.entries.map((e) => e.code), ['A12', 'B07'], 'the organiser\'s speaking order');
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
  await page.locator('[data-asg-line]', { hasText: /^Received at \d\d:\d\d\.$/ }).waitFor();
  await page.waitForTimeout(300);
  const sent = calls.filter((c) => c.path.endsWith('/ballots'));
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].body.payload.ranks, { A12: 1, B07: 2 });
  assert.equal(sent[0].body.rev, 1);
  // The round never enters the local History.
  await page.goto(ORIGIN + '/#/history');
  await page.locator('#screen-title').waitFor();
  assert.equal(await page.locator('#screen').getByText('Humorous Interpretation').count() + await page.locator('#screen').getByText('A12').count(), 0);
  assert.deepEqual(errors, []);
});

// Why: the server may refuse with a text of its own (for this device, this account, this ballot or this check-in). The
// app must show exactly that text (neutral placeholders here) and stop retrying a ballot the server will not take.
test('server texts: device message, cannot_accept, check-in refusal and not_available are shown as sent', async (t) => {
  const device = await fixture(t, { over: { device: () => ({ status: 403, body: { error: 'device_refused', text: 'Placeholder device message.' } }) } });
  await device.page.goto(ORIGIN + '/' + LINK);
  await device.page.getByText('Placeholder device message.').first().waitFor();
  const refuse = await fixture(t, { over: { accept: () => ({ status: 403, body: { error: 'cannot_accept', text: 'Placeholder refusal.' } }) } });
  await refuse.page.goto(ORIGIN + '/' + LINK);
  await ready(refuse.page);
  await refuse.page.locator('[data-asg-statement]').waitFor();
  await refuse.page.locator('[data-asg-accept]').click();
  await refuse.page.locator('[data-asg-msg]', { hasText: 'Placeholder refusal.' }).waitFor();
  const { page, calls, errors } = await fixture(t, { over: { checkin: () => ({ status: 403, body: { error: 'not_available', text: 'Placeholder unavailable text.' } }),
    ballots: () => ({ status: 403, body: { error: 'not_available', text: 'Placeholder ballot text.' } }) } });
  await page.goto(ORIGIN + '/' + LINK);
  await ready(page);
  await accept(page);
  await page.locator('[data-asg-checkin]').click();
  await page.locator('[data-asg-msg]', { hasText: 'Placeholder unavailable text.' }).waitFor();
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
  await page.locator('[data-vact="asg-submit"]').click();
  await page.locator('[data-asg-line]', { hasText: 'Placeholder ballot text.' }).waitFor();
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForTimeout(300);
  assert.equal(calls.filter((c) => c.path.endsWith('/ballots')).length, 1, 'no retry after not_available');
  assert.deepEqual(errors, []);
});

// Why: the server checks the signed-in account with each push registration, so the app must register push again, with
// the session, when the account changed (a sign-in or a sign-out), and not again while nothing changed.
test('push: registered again when the signed-in account changes, once per change', async (t) => {
  let signedIn = false;
  const { page, calls, errors } = await fixture(t, { me: () => (signedIn ? { status: 200, body: { id: 'acct-0001' } } : { status: 401, body: {} }) });
  await page.goto(ORIGIN + '/' + LINK);
  await ready(page);
  await accept(page);
  const pushes = () => calls.filter((c) => c.path.endsWith('/push'));
  await page.waitForFunction(() => true);
  assert.equal(pushes().length, 1, 'the new meet registers push once');
  assert.equal(pushes()[0].headers['x-tabula-device'], DEVICE);
  await page.reload(); await ready(page); await page.waitForTimeout(300);
  assert.equal(pushes().length, 1, 'no change, no call');
  signedIn = true;
  await page.reload(); await ready(page); await page.waitForTimeout(300);
  assert.equal(pushes().length, 2, 'sign-in registers again');
  signedIn = false;
  await page.reload(); await ready(page); await page.waitForTimeout(300);
  assert.equal(pushes().length, 3, 'sign-out registers again');
  assert.equal(await page.evaluate(() => localStorage.getItem('tabulaEvents.assignedPushAs.v1')), JSON.stringify({ as: 'out' }));
  assert.deepEqual(errors, []);
});
