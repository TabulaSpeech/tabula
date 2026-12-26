// Why: a judge with sending off must see today's screens, and one ballot must go once.
// Speech Events: a team round opened with a code, in the real built app with a fake server (context.route). Fictional
// data only. Two builds: the shipped one (SPEECH_SEND_ON false) and the same build with the ship switch on in its copy
// of round-code-flags.js. With it on, the server is the switch: the profile's speechSend says on.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, extname } from 'node:path';
import { build } from '../build-events.mjs';
import { loadEventData } from './js/data.js';
import { sessionMarkOf } from '../core/assigned.js';
import { roundCodeSeed } from './density-seed.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const ORIGIN = 'https://events.tabulaspeech.dev';
const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const DATA = await loadEventData(async (p) => JSON.parse(readFileSync(new URL(p, import.meta.url))));
const CODE = 'KQXWMRTZ';
const teamA = { id: 'team-0001', name: 'Sample High', role: 'judge', practiceSend: false, speechSend: true };
// The server's profile shape: no top-level id; account_mark names the account.
const PROFILE_A = { displayName: 'Sample Judge', paradigm: '', account_mark: 'a'.repeat(32), programs: [teamA] };
const PROFILE_B = { displayName: 'Other Judge', paradigm: '', account_mark: 'b'.repeat(32), programs: [teamA] };
const NO_KEY = { displayName: 'Sample Judge', paradigm: '', account_mark: 'a'.repeat(32), programs: [{ id: 'team-0001', name: 'Sample High', role: 'judge', practiceSend: false }] };
const OPEN = { id: 'round-0001', at: Date.now() - 10 * 60 * 1000, event: 'oo', ballotCount: 3, studentCount: 4,
  entries: [{ entry: 1, names: ['Avery Sample'] }, { entry: 2, names: ['Blake Sample'] }, { entry: 4, names: [null] }] };

let temp = null, outOff = null, outOn = null;
function built(on) {
  if (!outOff) {
    temp = mkdtempSync(join(tmpdir(), 'events-round-code-'));
    outOff = build(join(temp, 'off'));
    outOn = join(temp, 'on');
    cpSync(outOff, outOn, { recursive: true });
    const flags = join(outOn, 'js', 'round-code-flags.js');
    const src = readFileSync(flags, 'utf8');
    assert.match(src, /export const SPEECH_SEND_ON = false;/);
    writeFileSync(flags, src.replace('export const SPEECH_SEND_ON = false;', 'export const SPEECH_SEND_ON = true;'));
  }
  return on ? outOn : outOff;
}
test.after(() => { if (temp) rmSync(temp, { recursive: true, force: true }); });

// answers: { profile(), open(body), ballot(body, n) } -> { status, body } or 'abort'. calls: every /api/ request.
async function fixture(t, { width = 1280, cookie = true, answers = {}, on = true } = {}) {
  const dir = built(on);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const mobile = width < 820;
  const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width, height: 844 }, isMobile: mobile, hasTouch: mobile });
  if (cookie) await context.addCookies([{ name: 'tabula_si', value: '1', url: ORIGIN }]);
  const calls = [], errors = [];
  const a = { profile: () => ({ status: 200, body: PROFILE_A }), open: () => ({ status: 200, body: OPEN }), ballot: () => ({ status: 200, body: { ok: true, sentCount: 3, studentCount: 4 } }), ...answers };
  context.on('page', (page) => page.on('pageerror', (e) => errors.push(e.message)));
  await context.route('**/*', async (route) => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== ORIGIN) return route.fulfill({ contentType: 'text/html', body: '<h1>Elsewhere</h1>' });
    if (url.pathname.startsWith('/api/')) {
      const call = { method: req.method(), path: url.pathname, search: url.search, headers: req.headers(), raw: req.postData() };
      calls.push(call);
      const name = url.pathname === '/api/v1/me/profile' ? 'profile' : url.pathname.endsWith('/open') ? 'open' : url.pathname.endsWith('/ballot') ? 'ballot' : null;
      const res = name ? a[name](call, calls.filter((c) => c.path === call.path).length) : { status: 404, body: {} };
      if (res === 'abort') return route.abort('connectionreset');
      return route.fulfill({ status: res.status, json: res.body });
    }
    const file = join(dir, url.pathname === '/' ? 'index.html' : url.pathname);
    if (!existsSync(file)) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ contentType: MIME[extname(file)] || 'application/octet-stream', body: readFileSync(file) });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  return { page, context, calls, errors, answers: a };
}
const ready = (page) => page.locator('html[data-ready="true"]').waitFor();
const rooms = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('tabulaEvents.rooms.v1') || '[]'));
const codes = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('tabulaEvents.roundCodes.v1') || '{}'));
async function openRound(page, code = 'kqxw-mrtz') {
  await page.goto(ORIGIN + '/#/');
  await ready(page);
  if (!(await page.locator('#rc-fold').evaluate((d) => d.open))) await page.locator('#rc-fold > summary').click();
  await page.locator('#rc-code').fill(code);
  await page.locator('#rc-open').click();
  await page.waitForFunction(() => /^#\/round\//.test(location.hash));
  return page.evaluate(() => location.hash.split('/')[2]);
}
// The judge marks entry 2 a no show and ranks the others (as the room and Rank screens save them), then opens Review.
async function judgeAndReview(page, id) {
  await page.evaluate((rid) => {
    const list = JSON.parse(localStorage.getItem('tabulaEvents.rooms.v1'));
    const r = list.find((x) => x.id === rid);
    for (const e of r.entries) {
      if (e.code === '2') { e.status = 'noShow'; continue; }
      e.status = 'done'; e.rank = e.code === '4' ? '1' : '2'; e.notes = 'Fictional comment ' + e.code + '.'; e.privateNote = 'SENTINEL-PRIVATE'; e.tags = ['SENTINEL-TAG'];
    }
    r.reasonForRank = 'SENTINEL-REASON';
    r.state = 'review';
    localStorage.setItem('tabulaEvents.rooms.v1', JSON.stringify(list));
  }, id);
  await page.goto(ORIGIN + '/#/round/' + id + '/review');
  await page.reload();
  await ready(page);
  await page.locator('[data-rc-line]').waitFor();
}
const EXPECTED = JSON.stringify({ programId: 'team-0001', code: CODE, results: [{ entry: 1, rank: 2, comment: 'Fictional comment 1.' }, { entry: 2, rank: null, comment: '' }, { entry: 4, rank: 1, comment: 'Fictional comment 4.' }], showName: false });
async function sendFromSheet(page) {
  await page.locator('[data-vact="rc-send"]').click();
  await page.locator('.rc-sheet').waitFor();
  await page.locator('[data-rc="send"]').click();
}
const ballots = (calls) => calls.filter((c) => c.path.endsWith('/ballot'));

// CHANGED: the page now asks the account server once whether AI is allowed (page-ai.js), with the round code on or off.
// Only that one request is left out here. It may go out at most once, and it carries no round data.
function newCalls(calls) {
  const caps = calls.filter((c) => c.method === 'GET' && c.path === '/api/v1/me/capabilities');
  assert.ok(caps.length <= 1, 'the AI question goes out at most once: ' + caps.length);
  for (const c of caps) { assert.equal(c.search, '?v=2&product=events'); assert.equal(c.raw, null); }
  // CHANGED: the same for its one question about assigned rounds (/meets). Old: only the question about AI was left out.
  const meets = calls.filter((c) => c.method === 'GET' && c.path === '/api/v1/meets');
  assert.ok(meets.length <= 1, 'the question about assigned rounds goes out at most once: ' + meets.length);
  for (const c of meets) { assert.equal(c.search, ''); assert.equal(c.raw, null); }
  return calls.filter((c) => !caps.includes(c) && !meets.includes(c));
}

// Why: until release the ship switch is off; a signed-in judge must see today's screens and the page must call nothing new.
test('ship switch off: a signed-in page with speechSend on makes no new request, shows no fold, and leaves the address alone', async (t) => {
  const off = await fixture(t, { on: false });
  await off.page.goto(ORIGIN + '/?program=team-0001#/');
  await ready(off.page);
  await off.page.waitForTimeout(400);
  assert.deepEqual(newCalls(off.calls), []); // CHANGED: was off.calls, see newCalls
  assert.equal(await off.page.locator('#rc-fold').count(), 0);
  assert.equal(await off.page.evaluate(() => location.search), '?program=team-0001', 'nothing takes the address while off');
  assert.deepEqual(off.errors, []);
});

// Why: with the ship switch on, the server decides; no cookie must call nothing, and a profile without the key is off.
test('switch on, server off: no cookie makes no request and no fold; a profile without the key makes one request and no fold', async (t) => {
  const none = await fixture(t, { cookie: false });
  await none.page.goto(ORIGIN + '/#/');
  await ready(none.page);
  await none.page.waitForTimeout(400);
  assert.deepEqual(newCalls(none.calls), []); // CHANGED: was none.calls, see newCalls
  assert.equal(await none.page.locator('#rc-fold').count(), 0);
  const noKey = await fixture(t, { answers: { profile: () => ({ status: 200, body: NO_KEY }) } });
  await noKey.page.goto(ORIGIN + '/#/');
  await ready(noKey.page);
  await noKey.page.waitForTimeout(400);
  // CHANGED 2026-12-21 because the ship switch (above) is now the off proof: a signed-in page makes 0 new requests while
  // it is off. With the ship switch on, the one profile read is how the page learns the server's switch. Old line (the
  // same assertion, then the off proof): assert.deepEqual(noKey.calls.map((c) => c.method + ' ' + c.path), ['GET /api/v1/me/profile']);
  assert.deepEqual(newCalls(noKey.calls).map((c) => c.method + ' ' + c.path), ['GET /api/v1/me/profile']); // CHANGED: was noKey.calls, see newCalls
  assert.equal(await noKey.page.locator('#rc-fold').count(), 0);
  assert.deepEqual([...none.errors, ...noKey.errors], []);
});

// Why: the judge can sign out in a window beside this one; the words "You are signed out" with AI still open would be wrong.
test('Open after the sign-in cookie went says so, sends nothing and closes AI: the page asks the account server again', async (t) => {
  const { page, context, calls, errors } = await fixture(t);
  await page.goto(ORIGIN + '/#/');
  await ready(page);
  await page.locator('#rc-fold > summary').click();
  await page.locator('#rc-code').fill('kqxw-mrtz');
  const asked = () => calls.filter((c) => c.path === '/api/v1/me/capabilities').length;
  assert.equal(asked(), 1);
  await context.clearCookies();
  await page.locator('#rc-open').click();
  await page.locator('#rc-msg', { hasText: 'You are signed out' }).waitFor();
  await page.waitForTimeout(300);
  assert.equal(asked(), 2);
  assert.equal(calls.filter((c) => c.path.endsWith('/open')).length, 0);
  assert.deepEqual(errors, []);
});

// Why: the body is what students receive; one extra key or a wrong rank reaches a student, and a second send must not happen.
test('switch on: the fold is closed; open, no show, rank and send: the body is exact and goes once', async (t) => {
  const { page, calls, errors } = await fixture(t);
  await page.goto(ORIGIN + '/#/');
  await ready(page);
  await page.locator('#rc-fold').waitFor();
  assert.equal(await page.locator('#rc-fold').evaluate((d) => d.open), false, 'closed by default');
  const id = await openRound(page);
  const open = calls.find((c) => c.path.endsWith('/open'));
  assert.equal(open.raw, JSON.stringify({ programId: 'team-0001', code: CODE }));
  assert.equal('x-tabula-account' in open.headers, false, 'the session cookie is the account; no empty header');
  assert.equal(open.headers['x-tabula'], '1');
  const room = (await rooms(page)).find((r) => r.id === id);
  assert.deepEqual(room.entries.map((e) => [e.code, e.name]), [['1', 'Avery Sample'], ['2', 'Blake Sample'], ['4', 'No longer on the team']]);
  assert.equal(room.round, 'Practice round');
  assert.equal(JSON.stringify(room.teamRound).includes(CODE), false, 'no code in the room');
  assert.deepEqual((await codes(page))[id], { code: CODE, uncertain: false });
  await judgeAndReview(page, id);
  assert.match(await page.locator('[data-rc-line]').textContent(), /^Send by /);
  await page.locator('[data-vact="rc-send"]').click();
  const sheet = page.locator('.rc-sheet');
  await sheet.waitFor();
  for (const line of ['About 3 of 4 students get this ballot.', 'Each student gets only their own rank and comment.', 'Only ranks and comments are sent. Your reason for rank and private notes stay here.',
    'Nothing is sent until you press Send. You can\'t take it back after you send.']) await sheet.getByText(line, { exact: true }).waitFor();
  assert.equal(await page.locator('#rc-show-name').isChecked(), false);
  await page.locator('[data-rc="send"]').click();
  await page.locator('[data-rc-line]', { hasText: 'Sent to 3 of 4 students.' }).waitFor();
  assert.equal(ballots(calls).length, 1);
  assert.equal(ballots(calls)[0].path, '/api/v1/practice/speech-rounds/round-0001/ballot');
  assert.equal(ballots(calls)[0].raw, EXPECTED);
  assert.equal('x-tabula-account' in ballots(calls)[0].headers, false);
  assert.equal(await page.locator('[data-vact="rc-send"]').count(), 0, 'no second Send');
  assert.equal((await codes(page))[id], undefined, 'the code goes after a 200');
  // A sent round is done, and its card is submitted, as "Mark submitted" makes it.
  const done = (await rooms(page)).find((r) => r.id === id);
  assert.equal(done.state, 'done');
  const card = (await page.evaluate(() => JSON.parse(localStorage.getItem('tabulaEvents.cards.v1') || '[]'))).find((c) => c.id === done.cardId);
  assert.ok(Number.isFinite(card.submittedAt), 'the card is submitted');
  await page.goto(ORIGIN + '/#/history');
  await page.locator('#hist-table').waitFor();
  assert.match(await page.locator('#hist-table').textContent(), /Practice round/, 'History lists the sent round');
  assert.deepEqual(errors, []);
});

// Why: with no count from the server, the judge must still see that the ballot went, and never a false number, also
// after a reload and in History.
test('no ballot count: the sheet and the sent line show no number, also after a reload', async (t) => {
  const { page, calls, errors } = await fixture(t, { answers: { open: () => ({ status: 200, body: { ...OPEN, ballotCount: null } }), ballot: () => ({ status: 200, body: { ok: true, sentCount: null, studentCount: 4 } }) } });
  await page.goto(ORIGIN + '/#/');
  await ready(page);
  const id = await openRound(page);
  await judgeAndReview(page, id);
  await page.locator('[data-vact="rc-send"]').click();
  await page.locator('.rc-sheet').getByText('A student gets only their own rank and comment.', { exact: true }).waitFor();
  assert.doesNotMatch(await page.locator('.rc-sheet').innerText(), /About|\d+ of \d+|null/);
  await page.locator('[data-rc="send"]').click();
  await page.locator('[data-rc-line]', { hasText: /^Ballot sent\.$/ }).waitFor();
  assert.equal(ballots(calls).length, 1);
  await page.reload();
  await page.locator('[data-rc-line]', { hasText: /^Ballot sent\.$/ }).waitFor();
  assert.equal(await page.locator('[data-vact="rc-send"]').count(), 0, 'no second Send');
  await page.goto(ORIGIN + '/#/history');
  await page.locator('#hist-table').waitFor();
  assert.match(await page.locator('#hist-table').textContent(), /Ballot sent/);
  assert.doesNotMatch(await page.locator('#hist-table').textContent(), /Already has a ballot/);
  assert.deepEqual(errors, []);
});

// Why: a dropped answer must never send a different or second ballot, and the judge must learn it may have gone.
test('no answer, then Send again: the same bytes and one 200; after a reload a 409 says it may have gone', async (t) => {
  const { page, calls, errors } = await fixture(t, { answers: { ballot: (c, n) => (n === 1 ? 'abort' : { status: 200, body: { ok: true, sentCount: 9, studentCount: 4 } }) } });
  const id = await openRound(page);
  await judgeAndReview(page, id);
  await sendFromSheet(page);
  await page.locator('[data-vact="rc-send"]', { hasText: 'Send again' }).waitFor();
  assert.equal((await codes(page))[id].uncertain, true);
  // An edit after the try is not sent; the line says so.
  await page.evaluate((rid) => { const l = JSON.parse(localStorage.getItem('tabulaEvents.rooms.v1')); l.find((x) => x.id === rid).entries[0].notes = 'Changed later.'; localStorage.setItem('tabulaEvents.rooms.v1', JSON.stringify(l)); }, id);
  await page.locator('[data-vact="rc-send"]').click();
  await page.locator('[data-rc-line]', { hasText: 'Sent to 4 of 4 students.' }).waitFor(); // never more than the count
  assert.equal(ballots(calls).length, 2);
  assert.equal(ballots(calls)[1].raw, ballots(calls)[0].raw, 'the same bytes');
  assert.equal(ballots(calls)[1].raw, EXPECTED);

  // A new code for a round with an unanswered try: the frozen body (old code) goes; Send again builds it with the new
  // code, after the judge confirms in the sheet.
  const three = await fixture(t, { answers: { ballot: (c, n) => (n === 1 ? 'abort' : { status: 200, body: { ok: true, sentCount: 3, studentCount: 4 } }) } });
  const id3 = await openRound(three.page);
  await judgeAndReview(three.page, id3);
  await sendFromSheet(three.page);
  await three.page.locator('[data-vact="rc-send"]', { hasText: 'Send again' }).waitFor();
  assert.equal(await openRound(three.page, 'HJKM-NPQR'), id3);
  assert.deepEqual((await codes(three.page))[id3], { code: 'HJKMNPQR', uncertain: true });
  await three.page.goto(ORIGIN + '/#/round/' + id3 + '/review');
  await three.page.locator('[data-vact="rc-send"]', { hasText: 'Send again' }).click();
  await three.page.locator('.rc-sheet').waitFor();
  await three.page.locator('[data-rc="send"]').click();
  await three.page.locator('[data-rc-line]', { hasText: 'Sent to 3 of 4 students.' }).waitFor();
  assert.equal(JSON.parse(ballots(three.calls)[1].raw).code, 'HJKMNPQR', 'the new code goes');
  assert.deepEqual(three.errors, []);

  const two = await fixture(t, { answers: { ballot: (c, n) => (n === 1 ? 'abort' : { status: 409, body: { error: 'already_judged' } }) } });
  const id2 = await openRound(two.page);
  await judgeAndReview(two.page, id2);
  await sendFromSheet(two.page);
  await two.page.locator('[data-vact="rc-send"]', { hasText: 'Send again' }).waitFor();
  await two.page.reload();
  await ready(two.page);
  await two.page.locator('[data-vact="rc-send"]', { hasText: 'Send again' }).click();
  await two.page.locator('.rc-sheet').waitFor(); // after a reload the judge confirms again
  await two.page.locator('[data-rc="send"]').click();
  await two.page.locator('[data-rc-line]', { hasText: 'This round already has a ballot. If you sent it a moment ago, it went through.' }).waitFor();
  assert.equal(await two.page.evaluate(() => document.activeElement?.dataset.key), 'rc-line', 'focus moves to the answer');
  assert.equal(ballots(two.calls)[1].raw, EXPECTED, 'rebuilt from the room after the reload');
  assert.deepEqual([...errors, ...two.errors], []);
});

// Why: the "Round opened." Undo deletes the whole round; no other message may carry that Undo.
test('Open again while the opened toast shows: the removed-entries toast has no Undo', async (t) => {
  const fewer = { ...OPEN, entries: OPEN.entries.filter((e) => e.entry !== 4) };
  const { page, errors } = await fixture(t, { answers: { open: (c, n) => ({ status: 200, body: n === 1 ? OPEN : fewer }) } });
  const id = await openRound(page);
  assert.equal(await openRound(page), id);
  const note = page.locator('#toasts .toast, #toasts > *', { hasText: 'Removed here because the coach took them out of the round: entry 4.' }).first();
  await note.waitFor();
  assert.equal(await note.getByRole('button', { name: /Undo/ }).count(), 0, 'no Undo on this message');
  assert.equal((await rooms(page)).some((r) => r.id === id), true);
  assert.deepEqual(errors, []);
});

// Why: a code typed by mistake must leave no round, card or code on the device.
test('Undo after Open removes the card, the room and the code', async (t) => {
  const { page, errors } = await fixture(t);
  const id = await openRound(page);
  await page.locator('#toasts').getByRole('button', { name: /Undo/ }).click();
  await page.waitForFunction(() => location.hash === '#/' || location.hash === '');
  assert.equal((await rooms(page)).some((r) => r.id === id), false);
  assert.equal((await codes(page))[id], undefined);
  const cards = await page.evaluate(() => JSON.parse(localStorage.getItem('tabulaEvents.cards.v1') || '[]'));
  assert.equal(cards.some((c) => c.roundId === id), false);
  assert.deepEqual(errors, []);
});

// Why: on a shared device another account must never see students' names or send for this judge.
test('session change: another account sees no names and cannot send; the same account sees the round again', async (t) => {
  let who = PROFILE_A;
  const { page, context, calls, errors } = await fixture(t, { answers: { profile: () => ({ status: 200, body: who }) } });
  const id = await openRound(page);
  await page.goto(ORIGIN + '/#/');
  await ready(page);
  await page.getByText('Practice round').first().waitFor();
  const flip = async () => {
    await context.clearCookies();
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await context.addCookies([{ name: 'tabula_si', value: '1', url: ORIGIN }]);
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  };
  who = PROFILE_B;
  await flip();
  await page.waitForFunction(() => !document.querySelector('#screen').textContent.includes('Practice round'));
  const parked = await page.evaluate(() => JSON.parse(localStorage.getItem('tabulaEvents.cards.v1') || '[]'));
  assert.equal(parked.some((c) => c.roundId === id), false, 'the card waits in the hidden room');
  assert.equal((await codes(page))[id], undefined, 'the code item goes');
  await page.goto(ORIGIN + '/#/round/' + id + '/review');
  await page.waitForFunction(() => location.hash === '#/');
  assert.equal(await page.locator('body').getByText('Avery Sample').count(), 0);
  assert.equal(await page.locator('[data-vact="rc-send"]').count(), 0);
  who = PROFILE_A;
  await flip();
  await page.getByText('Practice round').first().waitFor();
  assert.equal(ballots(calls).length, 0);
  assert.deepEqual(errors, []);
});

// Why: when the server turns sending off or the code ends, the judge's work must stay and the screen must say why.
test('switch off at Send (503) keeps the ballot and hides the fold; a code that ended (404) says so', async (t) => {
  const off = await fixture(t, { answers: { ballot: () => ({ status: 503, body: { error: 'speech_rounds_off' } }) } });
  const id = await openRound(off.page);
  await judgeAndReview(off.page, id);
  await sendFromSheet(off.page);
  await off.page.locator('[data-rc-line]', { hasText: 'Sending is off right now. The ballot stays on this device.' }).waitFor();
  await off.page.locator('#nav-myday').click();
  await off.page.locator('#md-start').waitFor();
  assert.equal(await off.page.locator('#rc-fold').count(), 0);
  const ended = await fixture(t, { answers: { ballot: () => ({ status: 404, body: { error: 'no_such_round' } }) } });
  const id2 = await openRound(ended.page);
  await judgeAndReview(ended.page, id2);
  await sendFromSheet(ended.page);
  await ended.page.locator('[data-rc-line]', { hasText: 'This code has ended. Ask the coach to type the ballot.' }).waitFor();
  assert.equal(await ended.page.locator('[data-vact="rc-send"]').count(), 0);
  assert.equal(await ended.page.locator('[data-vact="copy"]').count() > 0, true, 'copying keeps working');
  // The coach gives a new code: Open again reaches the same room, and Send is back.
  ended.answers.ballot = () => ({ status: 200, body: { ok: true, sentCount: 3, studentCount: 4 } });
  const again = await openRound(ended.page, 'HJKM-NPQR');
  assert.equal(again, id2, 'the same room');
  await ended.page.goto(ORIGIN + '/#/round/' + id2 + '/review');
  await ended.page.locator('[data-vact="rc-send"]').waitFor();
  assert.match(await ended.page.locator('[data-rc-line]').textContent(), /^Send by /);
  assert.equal((await rooms(ended.page)).filter((r) => r.teamRound).length, 1, 'no second room');
  assert.deepEqual([...off.errors, ...ended.errors], []);
});

// Why: if the server turns sending off while the judge opens a round, the judge must be told why the fold went away.
test('Open while sending turns off (503): a toast says so, the fold hides, focus goes to the title', async (t) => {
  const { page, errors } = await fixture(t, { answers: { open: () => ({ status: 503, body: { error: 'speech_rounds_off' } }) } });
  await page.goto(ORIGIN + '/#/');
  await ready(page);
  await page.locator('#rc-fold > summary').click();
  await page.locator('#rc-code').fill(CODE);
  await page.locator('#rc-open').click();
  await page.locator('#toasts', { hasText: 'Sending is off right now. The ballot stays on this device.' }).waitFor();
  await page.waitForFunction(() => !document.querySelector('#rc-fold'));
  assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.id), 'screen-title');
  assert.equal((await rooms(page)).some((r) => r.teamRound), false, 'no room');
  assert.deepEqual(errors, []);
});

// Why: judges often lose signal; nothing may be lost or sent in the background.
test('offline: Open needs a connection; Send keeps the ballot on the device', async (t) => {
  const { page, context, calls, errors } = await fixture(t);
  await page.goto(ORIGIN + '/#/');
  await ready(page);
  await page.locator('#rc-fold > summary').click();
  await context.setOffline(true);
  await page.locator('#rc-code').fill(CODE);
  await page.locator('#rc-open').click();
  await page.locator('#rc-msg', { hasText: 'You are offline. Opening a round needs a connection.' }).waitFor();
  await context.setOffline(false);
  const id = await openRound(page);
  await judgeAndReview(page, id);
  await context.setOffline(true);
  await sendFromSheet(page);
  await page.locator('[data-rc-line]', { hasText: 'The ballot stays on this device. Send it when you are back online.' }).waitFor();
  assert.equal(ballots(calls).length, 0);
  assert.deepEqual(errors, []);
});

for (const width of [390, 1280]) {
  // Why: a team id must not stay in the address, and the fold must fit a phone with targets big enough to tap.
  test(`?program= leaves the address and picks the team; the fold fits at ${width} px`, async (t) => {
    const two = { ...PROFILE_A, programs: [teamA, { id: 'team-0002', name: 'Other Sample', role: 'coach', speechSend: true }] };
    const { page, errors } = await fixture(t, { width, answers: { profile: () => ({ status: 200, body: two }) } });
    await page.goto(ORIGIN + '/?program=team-0002#/');
    await ready(page);
    assert.equal(await page.evaluate(() => location.search), '');
    await page.locator('#rc-fold > summary').click();
    assert.equal(await page.locator('#rc-team').inputValue(), 'team-0002');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll');
    for (const sel of ['#rc-fold > summary', '#rc-code', '#rc-team', '#rc-open']) {
      const b = await page.locator(sel).boundingBox();
      assert.ok(b.x >= 0 && b.x + b.width <= width, sel + ' on screen');
      if (width < 820) assert.ok(b.height >= 44, sel + ' is 44 px tall: ' + b.height);
    }
    assert.deepEqual(errors, []);
  });
}

// Report-only (as density.browser-test.mjs): the controls on My day in three states, and Review of a team round beside
// the same room as a plain room.
const countControls = (page) => page.evaluate(() => [...document.querySelectorAll('#screen a[href], #screen button, #screen input, #screen select, #screen textarea, #screen summary')]
  .filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !el.closest('details:not([open]) > :not(summary)'); }).length);
// Why: a new control must not crowd the main judging path (report-only counts).
test('density (report-only): My day gains one closed summary; Review of a team round is no busier than a plain room', async (t) => {
  const counts = {};
  for (const [state, opts] of [['no cookie', { cookie: false }], ['no key', { answers: { profile: () => ({ status: 200, body: NO_KEY }) } }], ['on', {}]]) {
    const { page } = await fixture(t, opts);
    await page.goto(ORIGIN + '/#/');
    await ready(page);
    await page.waitForTimeout(400);
    counts[state] = await countControls(page);
  }
  const { page } = await fixture(t);
  const seed = roundCodeSeed(DATA, Date.now(), sessionMarkOf(PROFILE_A));
  await page.goto(ORIGIN + '/#/');
  await ready(page);
  await page.evaluate((list) => localStorage.setItem('tabulaEvents.rooms.v1', JSON.stringify(list)), seed.rooms);
  for (const s of seed.screens) {
    await page.goto(ORIGIN + '/' + s.hash);
    await page.reload();
    await ready(page);
    await page.locator(s.ready).waitFor();
    await page.waitForTimeout(300);
    counts[s.name] = await countControls(page);
  }
  t.diagnostic(JSON.stringify(counts));
  assert.equal(counts['no cookie'], counts['no key']);
  assert.equal(counts.on, counts['no cookie'] + 1);
  assert.ok(counts['review-team'] <= counts['review-plain'], JSON.stringify(counts));
});
