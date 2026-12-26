// Tests for core/assigned.js: the link, the round list, the status, and the ballot outbox (resend, offline, rev order,
// the 409 answers). Fakes stand in for fetch, storage, the clock and timers. Run with: node --test
// CHANGED: the words on screen say "organizer" (they said "organiser"): the rest of both apps is in US spelling.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as A from './assigned.js';

const MEET = 'meet-0001';
const ROUND = { panelId: 'panel-0001', panelVersion: 3, schemaVersion: A.SCHEMA_VERSION };
const BALLOT = { winner: 'one', rfd: 'Clear weighing.' };

// A fake server and device. reply(body, n): the answer for the n-th call, as { status, body } or 'offline'.
function rig(reply = () => ({ status: 200, body: { state: 'submitted', ballot_id: 'b-1' } })) {
  const saved = new Map();
  const calls = [];
  let t = 1_000_000, online = true, timers = [], idn = 0;
  const store = { get: (k, d) => (saved.has(k) ? JSON.parse(saved.get(k)) : d), set: (k, v) => { saved.set(k, JSON.stringify(v)); return true; } };
  const fetch = async (url, init) => {
    const body = JSON.parse(init.body || 'null');
    calls.push({ url, init, body });
    const r = reply(body, calls.length);
    if (r === 'offline') throw new TypeError('Failed to fetch');
    return { status: r.status, json: async () => r.body };
  };
  const outbox = A.createOutbox({ store, key: 'k.outbox', meetsKey: 'k.meets', fetch, now: () => t, deviceToken: () => 'tok', online: () => online, random: () => 0.5,
    setTimer: (fn, ms) => { timers.push({ fn, at: t + ms }); return timers.length; }, clearTimer: (id) => { if (timers[id - 1]) timers[id - 1].fn = null; },
    newId: () => 'cb-' + String(++idn).padStart(4, '0') });
  return {
    outbox, calls, saved,
    set online(v) { online = v; },
    // Move the clock and run the timers that are due.
    async tick(ms) { t += ms; for (const x of timers.filter((y) => y.fn && y.at <= t)) { const fn = x.fn; x.fn = null; await fn(); } await settle(); },
  };
}
const settle = () => new Promise((r) => setTimeout(r, 0));

// Why: a judge taps Submit twice, or the app retries after a lost answer.
// If a resend got a new client_ballot_id, the app would send two ballots for one judge.
test('outbox: a resend of the same ballot uses the same client_ballot_id and the same rev', async () => {
  const r = rig();
  r.outbox.submit(MEET, ROUND, BALLOT); await settle();
  r.outbox.submit(MEET, ROUND, { ...BALLOT }); await settle();
  r.outbox.submit(MEET, ROUND, { ...BALLOT }); await settle(); // Submit again with no change: the same ballot goes again
  assert.equal(r.calls.length, 3);
  assert.deepEqual(r.calls.map((c) => c.body.client_ballot_id), ['cb-0001', 'cb-0001', 'cb-0001']);
  assert.deepEqual(r.calls.map((c) => c.body.rev), [1, 1, 1]);
  assert.equal(r.calls[0].url, '/api/v1/meets/meet-0001/ballots');
  assert.deepEqual(Object.keys(r.calls[0].body).sort(), ['client_ballot_id', 'panel_id', 'panel_version', 'payload', 'rev', 'schema_version']);
});

// Why: judges lose signal in school halls.
// A ballot submitted offline must be sent once, when the device is back online, never zero times and never twice.
test('outbox: a ballot submitted offline sends once when the device is online again', async () => {
  const r = rig();
  r.online = false;
  r.outbox.submit(MEET, ROUND, BALLOT); await settle();
  assert.equal(r.calls.length, 0);
  assert.equal(r.outbox.items()['cb-0001'].status, 'waiting');
  r.online = true;
  await r.outbox.online(); await r.outbox.online(); await settle();
  assert.equal(r.calls.length, 1);
  assert.equal(r.outbox.items()['cb-0001'].status, 'sent');
  await r.tick(10 * 60 * 1000);
  assert.equal(r.calls.length, 1, 'a sent ballot is not sent again by a timer');
});

// Why: the network can fail while the device says it is online.
// The outbox must try again later with a wait that grows, and stop when the server answers.
test('outbox: a failed send tries again with a growing wait, then stops after the receipt', async () => {
  const r = rig((b, n) => (n < 3 ? 'offline' : { status: 200, body: { state: 'submitted' } }));
  r.outbox.submit(MEET, ROUND, BALLOT); await settle();
  assert.equal(r.calls.length, 1);
  await r.tick(A.retryDelay(1, () => 0.5) - 1); assert.equal(r.calls.length, 1, 'not before the wait');
  await r.tick(1); assert.equal(r.calls.length, 2);
  await r.tick(A.retryDelay(2, () => 0.5)); assert.equal(r.calls.length, 3);
  assert.equal(r.outbox.items()['cb-0001'].status, 'sent');
  assert.ok(A.retryDelay(2, () => 0.5) > A.retryDelay(1, () => 0.5));
  assert.equal(A.retryDelay(50, () => 0.5), A.RETRY_MS.max);
});

// Why: a fix after sending must replace the first ballot.
// If an old rev went out after a new one, the last ballot sent would keep the ballot the judge corrected.
test('outbox: a fix sends rev 2, and rev 1 is never sent after rev 2', async () => {
  const calls = [];
  const r = rig((b) => { calls.push(b.rev); return { status: 200, body: { state: 'submitted' } }; });
  r.outbox.submit(MEET, ROUND, BALLOT); await settle();
  assert.equal(r.outbox.items()['cb-0001'].status, 'sent');
  r.outbox.submit(MEET, ROUND, { ...BALLOT, rfd: 'Fixed.' }); await settle();
  assert.deepEqual(calls, [1, 2]);
  // A fix while rev 1 is still on its way: rev 2 goes after it, and nothing older goes after rev 2.
  const order = [];
  let hold = null;
  const s = A.createOutbox({ store: { m: {}, get(k, d) { return k in this.m ? JSON.parse(this.m[k]) : d; }, set(k, v) { this.m[k] = JSON.stringify(v); } }, key: 'k',
    fetch: async (url, init) => { const b = JSON.parse(init.body); order.push(b.rev); if (b.rev === 1) await new Promise((res) => { hold = res; }); return { status: 200, json: async () => ({}) }; },
    now: () => 0, deviceToken: () => '', online: () => true, random: () => 0.5, setTimer: () => 0, clearTimer: () => {}, newId: () => 'cb-9999' });
  s.submit(MEET, ROUND, BALLOT); await settle();
  s.submit(MEET, ROUND, { ...BALLOT, rfd: 'Fixed while sending.' }); await settle();
  hold(); await settle(); await settle(); await settle();
  assert.deepEqual(order, [1, 2]);
  const item = s.items()['cb-9999'];
  assert.equal(item.rev, 2); assert.equal(item.status, 'sent'); assert.equal(item.receipt.rev, 2);
});

// Why: on 409 not_your_panel the app must keep the draft and stop retrying.
// If it dropped the draft, the judge could not show it again; if it retried, it would spin for ever.
test('outbox: 409 not_your_panel keeps the ballot and stops retrying, with the moved words', async () => {
  const r = rig(() => ({ status: 409, body: { error: 'not_your_panel' } }));
  r.outbox.submit(MEET, ROUND, BALLOT); await settle();
  const item = r.outbox.items()['cb-0001'];
  assert.equal(item.status, 'moved');
  assert.deepEqual(item.payload, BALLOT, 'the ballot stays on the device');
  assert.equal(A.itemLine(item), 'The organizer moved you. They have your ballot and will place it.');
  await r.tick(60 * 60 * 1000);
  assert.equal(r.calls.length, 1);
});

// Why: on 409 ballot_final the app must keep the draft, show the message, and must not retry.
test('outbox: 409 ballot_final keeps the ballot and stops retrying, with the final words', async () => {
  const r = rig(() => ({ status: 409, body: { error: 'ballot_final' } }));
  r.outbox.submit(MEET, ROUND, BALLOT); await settle();
  const item = r.outbox.items()['cb-0001'];
  assert.equal(item.status, 'final');
  assert.deepEqual(item.payload, BALLOT);
  assert.equal(A.itemLine(item), 'The organizer has this ballot. Ask them to change it.');
  await r.tick(60 * 60 * 1000);
  assert.equal(r.calls.length, 1);
});

// Why: after a server restore the app may need to send a ballot again.
// A sent ballot must stay on the device until its round is locked, and only then go.
test('outbox: a sent ballot stays until its round is locked; the receipt reads "Received at HH:MM."', async () => {
  const r = rig();
  r.outbox.submit(MEET, ROUND, BALLOT); await settle();
  assert.equal(r.outbox.prune(MEET, ['panel-other']), 0);
  const item = r.outbox.items()['cb-0001'];
  // CHANGED: /^Received at \d\d:\d\d\.$/ and 'Received at 10:42.' were 24-hour. The line stands beside "Saved in this browser", so both use the device's clock style.
  const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  assert.equal(A.itemLine(item), 'Received at ' + clock(item.receipt.at) + '.');
  const at = new Date(2026, 11, 19, 10, 42).getTime();
  assert.equal(A.receiptText(at), 'Received at ' + clock(at) + '.');
  assert.equal(r.outbox.prune(MEET, ['panel-0001']), 1);
  assert.deepEqual(r.outbox.items(), {});
});

// Why: a page closed in the middle of a send leaves the ballot marked "sending".
// Without a fix on the next start it would never send again.
test('outbox: a ballot left "sending" by a closed page is waiting again on the next start', async () => {
  const r = rig();
  r.saved.set('k.outbox', JSON.stringify({ 'cb-0001': { id: 'cb-0001', meetId: MEET, ...ROUND, rev: 1, payload: BALLOT, status: 'sending', tries: 0, nextAt: 0, receipt: null, error: '' } }));
  const again = A.createOutbox({ store: { get: (k, d) => (r.saved.has(k) ? JSON.parse(r.saved.get(k)) : d), set: (k, v) => r.saved.set(k, JSON.stringify(v)) }, key: 'k.outbox',
    fetch: async () => ({ status: 200, json: async () => ({}) }), now: () => 0, deviceToken: () => '', online: () => false, random: () => 0.5, setTimer: () => 0, clearTimer: () => {}, newId: () => 'x' });
  await again.flush();
  assert.equal(again.items()['cb-0001'].status, 'waiting');
});

// Why: the server may be one release ahead or behind.
// The app must read schema N and N-1, and must not guess at any other version (a guess could show the wrong sides or
// rules).
test('parseRounds: schema N and N-1 are read; other versions are left out', () => {
  const round = (v, id) => ({ schema_version: v, panel_id: id, panel_version: 1, round: 'Round 1', start: '2026-12-19T09:00:00Z', rules: { points: { min: 25, max: 30, step: 0.5 } } });
  const out = A.parseRounds({ rounds: [round(A.SCHEMA_VERSION, 'p-new1'), round(A.SCHEMA_VERSION - 1, 'p-old1'), round(A.SCHEMA_VERSION + 1, 'p-next'), round(A.SCHEMA_VERSION - 2, 'p-gone')] });
  assert.equal(out.ok, true);
  assert.deepEqual(out.rounds.map((x) => x.panelId).sort(), ['p-new1', 'p-old1']);
  assert.equal(A.parseRounds({ schema_version: A.SCHEMA_VERSION + 1, rounds: [] }).reason, 'schema');
  assert.equal(A.parseRounds({ schema_version: A.SCHEMA_VERSION - 1, rounds: [] }).ok, true);
  assert.equal(A.parseRounds(null).ok, false);
});

// Why: the ballot rules come from the server.
// Recording (one setting for the meet) must stay off unless the server allows it, a bad points range must fall back to
// the app's own, and the app's other rules must reach it as sent.
test('parseRounds: a safe points range, recording off unless the meet says true, other rules kept for the app', () => {
  const [r] = A.parseRounds({ schema_version: A.SCHEMA_VERSION, rounds: [{ panel_id: 'p-0001', panel_version: 1, rules: { points: { min: 20, max: 30, step: 0.1 }, low_point_win: 'yes' } }] }).rounds;
  assert.equal(r.recordingAllowed, false);
  assert.deepEqual(r.rules.points, { min: 20, max: 30, step: 0.1 });
  assert.equal(r.rules.source.low_point_win, 'yes', 'kept as sent; the app decides what it means');
  assert.deepEqual(A.pointsRule({ min: 30, max: 20 }, { min: 25, max: 30, step: 0.5 }), { min: 25, max: 30, step: 0.5 });
  const perRound = A.parseRounds({ schema_version: A.SCHEMA_VERSION, rounds: [{ panel_id: 'p-0001', panel_version: 1, recording_allowed: true }] });
  assert.equal(perRound.recordingAllowed, false, 'a round cannot turn recording on; only the meet can');
  const meet = A.parseRounds({ schema_version: A.SCHEMA_VERSION, recording_allowed: true, rounds: [{ panel_id: 'p-0001', panel_version: 1 }] });
  assert.equal(meet.recordingAllowed, true); assert.equal(meet.rounds[0].recordingAllowed, true);
});

// Why: the status pill tells a judge what to do next.
// A wrong pill means a ballot that is never sent, or a judge who thinks a ballot is in when it is not.
test('roundStatus: Upcoming, Now, Ballot due, Submitted, Confirmed', () => {
  const start = Date.UTC(2026, 11, 19, 9), end = start + 90 * 60 * 1000;
  const round = { start, end, state: 'open' };
  assert.equal(A.roundStatus(round, null, start - 1), 'upcoming');
  assert.equal(A.roundStatus(round, null, start), 'now');
  assert.equal(A.roundStatus(round, null, end), 'due');
  assert.equal(A.roundStatus(round, { status: 'waiting', rev: 1 }, start), 'due');
  assert.equal(A.roundStatus(round, { status: 'sent', rev: 2, receipt: { rev: 1 } }, start), 'now', 'a receipt for an older rev is not "Submitted"');
  assert.equal(A.roundStatus(round, { status: 'sent', rev: 1, receipt: { rev: 1 } }, start), 'submitted');
  assert.equal(A.roundStatus({ ...round, state: 'locked' }, null, start), 'confirmed');
  const sent = { status: 'sent', rev: 1, receipt: { rev: 1 }, panelVersion: 1, kind: 'debate', codes: ['AB12', 'CD34'] };
  const now = (aff, neg, more = {}) => ({ ...round, panelVersion: 2, kind: 'debate', source: { room: 'Library', sides: { neg: { code: neg }, aff: { code: aff } } }, ...more });
  assert.equal(A.roundStatus(now('AB12', 'CD34'), sent, start), 'submitted', 'only the room, the time or the panel changed');
  assert.equal(A.nextRound([now('AB12', 'CD34')], () => sent, start).next, null);
  for (const r of [now('CD34', 'AB12'), now('ZZ99', 'CD34'), now('AB12', 'CD34', { kind: 'speech' })]) { assert.equal(A.roundStatus(r, sent, start), 'now', 'sides turned, another team, another kind'); assert.equal(A.nextRound([r], () => sent, start).next, r); }
  assert.equal(A.roundStatus(now('AB12', 'CD34', { panelVersion: 1 }), { ...sent, panelVersion: 3 }, start), 'submitted', 'the change was undone: the older version is back');
  const list = (...codes) => ({ ...round, panelVersion: 2, kind: 'speech', source: { speakers: codes.map((code, i) => ({ code, order: i + 1 })) } }), speech = { ...sent, kind: 'speech', codes: ['A12', 'B07'] };
  assert.deepEqual([list('B07', 'A12'), list('A12', 'C33'), list('A12'), list('A12', 'B07', 'C33')].map((r) => A.roundStatus(r, speech, start)), ['submitted', 'now', 'now', 'now'], 'another order alone changes nothing');
  for (const item of [{ status: 'final' }, { status: 'moved' }, { status: 'refused', error: 'wrong_kind' }]) assert.equal(A.nextRound([round], () => item, start).next, null, 'the server closed it: ' + item.status);
  assert.deepEqual([undefined, true].map((freed) => A.nextRound([round], () => ({ status: 'held', freed }), start).next), [null, round], 'a held ballot that waits for a press is the next card again');
  assert.equal(A.nextRound([round], () => null, start, () => false).next, null, 'a round this copy cannot open is never the big card');
  assert.equal(A.STATUS_LABEL.due, 'Ballot due');
});

// Why: the link token is a one-time secret.
// The app must find it only in the fragment (never sent to a server), and the exchange must not send a referrer.
test('link: read from the fragment only; requests send no referrer and carry the device token in a header', () => {
  const token = 'a'.repeat(32);
  assert.deepEqual(A.linkFromHash('#/meet/meet-0001/link/' + token), { meetId: 'meet-0001', token });
  assert.equal(A.linkFromHash('#/meet/meet-0001/link/short'), null);
  assert.equal(A.hashHasLink('#/meet/x/link/short'), true);
  const d = A.deviceRequest('meet-0001', token);
  assert.equal(d.url, '/api/v1/meets/meet-0001/device');
  assert.equal(d.init.referrerPolicy, 'no-referrer');
  assert.deepEqual(JSON.parse(d.init.body), { link_token: token });
  const g = A.roundsRequest('meet-0001', 'device-token-0001');
  assert.equal(g.init.headers[A.DEVICE_HEADER], 'device-token-0001');
  assert.equal(A.deviceTokenFrom(200, { device_token: 'b'.repeat(40) }), 'b'.repeat(40));
  assert.equal(A.deviceTokenFrom(409, { device_token: 'b'.repeat(40) }), null);
});

// Why: a judge with no signal must not have a page that spins.
// While offline the outbox sets no timer at all; the app's online event sends the ballot.
test('outbox: no timer while offline, so an offline page does not spin', async () => {
  let timers = 0, online = false;
  const store = { m: {}, get(k, d) { return k in this.m ? JSON.parse(this.m[k]) : d; }, set(k, v) { this.m[k] = JSON.stringify(v); } };
  const o = A.createOutbox({ store, key: 'k', fetch: async () => ({ status: 200, json: async () => ({}) }), now: () => 0, deviceToken: () => '', online: () => online, random: () => 0.5,
    setTimer: () => { timers++; return timers; }, clearTimer: () => {}, newId: () => 'cb-0001' });
  o.submit(MEET, ROUND, BALLOT); await settle(); await o.flush(); await settle();
  assert.equal(timers, 0);
  online = true; await o.online();
  assert.equal(o.items()['cb-0001'].status, 'sent');
});

// Why: two pages of the app on one device share the outbox.
// Without one lock, a second page could send rev 2 while the first still sends rev 1, and the older ballot could be the
// last one sent.
test('outbox: two pages with one lock send rev 1 then rev 2, never rev 1 after rev 2', async () => {
  const store = { m: {}, get(k, d) { return k in this.m ? JSON.parse(this.m[k]) : d; }, set(k, v) { this.m[k] = JSON.stringify(v); } };
  let tail = Promise.resolve();
  const lock = (fn) => { const run = tail.then(fn); tail = run.catch(() => {}); return run; };
  const order = [];
  let hold = null;
  const make = (who) => A.createOutbox({ store, key: 'k', lock, now: () => 0, deviceToken: () => '', online: () => true, random: () => 0.5, setTimer: () => 0, clearTimer: () => {}, newId: () => 'cb-0001',
    fetch: async (url, init) => { const b = JSON.parse(init.body); order.push(who + b.rev); if (b.rev === 1) await new Promise((res) => { hold = res; }); return { status: 200, json: async () => ({}) }; } });
  const a = make('A'), b = make('B');
  a.submit(MEET, ROUND, BALLOT); await settle();
  b.submit(MEET, ROUND, { ...BALLOT, rfd: 'Fixed in the second page.' }); await settle(); await settle();
  assert.deepEqual(order, ['A1'], 'the second page waits for the lock');
  hold(); for (let i = 0; i < 6; i++) await settle();
  assert.equal(order.indexOf('A1'), 0);
  assert.ok(order.includes('A2') || order.includes('B2'));
  assert.ok(order.slice(order.findIndex((x) => x.endsWith('2'))).every((x) => x.endsWith('2')), 'no rev 1 after rev 2: ' + order);
  assert.equal(store.get('k', {})['cb-0001'].status, 'sent');
});

// Why: the round list may be one schema behind, but this copy writes ballots in its own schema only.
// Sending N-1 with an N payload would make the server read the ballot wrong.
test('outbox: a ballot is always written in SCHEMA_VERSION, even for a round read in N-1', async () => {
  const r = rig();
  r.outbox.submit(MEET, { ...ROUND, schemaVersion: A.SCHEMA_VERSION - 1 }, BALLOT); await settle();
  assert.equal(r.calls[0].body.schema_version, A.SCHEMA_VERSION);
});

const PLACEHOLDER = { version: 'test-1', text: 'Placeholder statement.' };
// Why: the judge must accept the meet's statement once before "My rounds" works.
// The server's statement_required answer, and a statement this device has not accepted yet, must both show the accept
// screen, never the rounds.
test('roundsOutcome: accept first (statement_required, or a version not accepted here), then the rounds', () => {
  // const rounds = { schema_version: A.SCHEMA_VERSION, statement: PLACEHOLDER, meet_ends: '2026-12-20T22:00:00Z', rounds: [{ panel_id: 'p-0001', panel_version: 1 }] }; // CHANGED: every round carries its kind
  const rounds = { schema_version: A.SCHEMA_VERSION, statement: PLACEHOLDER, meet_ends: '2026-12-20T22:00:00Z', rounds: [{ panel_id: 'p-0001', panel_version: 1, kind: 'debate' }] };
  assert.deepEqual(A.roundsOutcome(403, { error: 'statement_required', statement: PLACEHOLDER }), { state: 'accept', statement: PLACEHOLDER });
  assert.deepEqual(A.roundsOutcome(200, rounds), { state: 'accept', statement: PLACEHOLDER });
  assert.deepEqual(A.roundsOutcome(200, rounds, { accepted: 'test-0' }), { state: 'accept', statement: PLACEHOLDER }, 'a new version asks again');
  const ok = A.roundsOutcome(200, rounds, { accepted: 'test-1' });
  assert.equal(ok.state, 'rounds'); assert.equal(ok.rounds.length, 1); assert.equal(ok.meetEnds, Date.parse('2026-12-20T22:00:00Z'));
  assert.equal(A.roundsOutcome(403, { error: 'not_allowed' }).reason, 'signin');
  assert.equal(A.roundsOutcome(0, null).reason, 'offline');
  assert.deepEqual(JSON.parse(A.acceptRequest('meet-0001', 'test-1', 'tok-0001').init.body), { version: 'test-1' });
  assert.equal(A.acceptRequest('meet-0001', 'test-1').url, '/api/v1/meets/meet-0001/accept');
});

// Why: the device keeps a sent ballot only while it may be needed again.
// It must go once its round is locked and its receipt is in, never before the receipt, and in any case 2 days after the
// meet, telling the app so it can delete its own copies too.
test('outbox: a ballot goes on lock + receipt, or 2 days after the meet; the app hears of each one', async () => {
  const dropped = [];
  let now = 0;
  const store = { m: {}, get(k, d) { return k in this.m ? JSON.parse(this.m[k]) : d; }, set(k, v) { this.m[k] = JSON.stringify(v); } };
  let ids = 0, online = false;
  const o = A.createOutbox({ store, key: 'k', fetch: async () => ({ status: 200, json: async () => ({}) }), now: () => now, deviceToken: () => '', online: () => online, random: () => 0.5,
    // setTimer: () => 0, clearTimer: () => {}, newId: () => 'cb-000' + (++ids), dropped: (x) => dropped.push(x.panelId) }); // CHANGED: dropped hears the batch once
    setTimer: () => 0, clearTimer: () => {}, newId: () => 'cb-000' + (++ids), dropped: (xs) => dropped.push(...xs.map((x) => x.panelId)) });
  o.submit(MEET, ROUND, BALLOT); await settle();
  assert.equal(o.prune(MEET, ['panel-0001']), 0, 'no receipt yet: it stays, so it can still be sent');
  online = true; await o.online();
  assert.equal(o.prune(MEET, ['panel-0001']), 1);
  assert.deepEqual(dropped, ['panel-0001']);
  o.submit(MEET, { ...ROUND, panelId: 'panel-0002' }, BALLOT); await settle();
  o.setMeetEnd(MEET, 1000);
  now = 1000 + A.KEEP_AFTER_MEET_MS - 1; assert.equal(o.expire(), 0);
  now = 1000 + A.KEEP_AFTER_MEET_MS; assert.equal(o.expire(), 1);
  assert.deepEqual(dropped, ['panel-0001', 'panel-0002']);
  assert.deepEqual(o.items(), {});
});

// Why: a judge sent a short ballot, wrote more, and did not press "Send the fix". The round was locked, and at the next
// list the round and the later words were deleted with no message. Another judge's words on the same device went too.
test('outbox: a locked round with words that the organiser does not have stays, closed, until its last day', async () => {
  let now = 0, ids = 0, answer = { status: 200, body: {} };
  const store = { m: {}, get(k, d) { return k in this.m ? JSON.parse(this.m[k]) : d; }, set(k, v) { this.m[k] = JSON.stringify(v); } };
  const copy = (id, owner, words, at = 1) => ({ id, owner, at, words, differs: (x) => x.payload.w !== words });
  let copies = [];
  const sent = [], dropped = [], o = A.createOutbox({ store, key: 'k', meetsKey: 'k.meets', fetch: async (url, init) => { sent.push(JSON.parse(init.body)); return { status: answer.status, json: async () => answer.body }; }, now: () => now, deviceToken: () => '', online: () => true,
    random: () => 0.5, setTimer: () => 0, clearTimer: () => {}, newId: () => 'cb-000' + (++ids), copies: (m, p) => (m === MEET && p === 'panel-0001' ? copies : []), dropped: (xs) => dropped.push(...xs.map((x) => x.id)) });
  const all = async () => { for (let i = 0; i < 4; i++) await settle(); }, press = async (w, by = 'ana') => { const x = o.submit(MEET, ROUND, { w }, by); await all(); return x; }, item = (by = 'ana') => o.find(MEET, 'panel-0001', by);
  const lock = () => o.prune(MEET, ['panel-0001'], []), gone = (id) => o.isGone(MEET, 'panel-0001', id);
  o.setMeetEnd(MEET, 1000);
  // Changed after the send: it stays, and nothing sends it.
  await press('short'); copies = [copy('r1', 'ana', 'short and more')];
  assert.equal(lock(), 0);
  assert.deepEqual([item().closed, A.sentForGood(item()), gone('r1'), dropped], [true, true, false, []]);
  await press('short and more'); await o.online(); await all();
  assert.deepEqual([sent.length, item().rev, item().payload], [1, 1, { w: 'short' }], 'a press sends nothing');
  // The round is open again: the fix can go. A round gone from the list stays closed.
  o.prune(MEET, [], []); assert.equal(item().closed, true);
  o.prune(MEET, [], ['panel-0001']); assert.equal(A.sentForGood(item()), false);
  await press('short and more'); assert.equal(sent.length, 2);
  // The newest copy of the owner counts: it is as it was sent, so the round goes, as before.
  copies = [copy('r0', 'ana', 'older', 1), copy('r1', 'ana', 'short and more', 2)];
  assert.equal(lock(), 1); assert.deepEqual([gone('r1'), gone('r0'), gone(), dropped], [true, true, true, ['cb-0001']]);
  // Another judge of the same device: words never sent, and words after a send. Only the first judge's copy goes.
  copies = [copy('b1', 'ben', 'mine')]; store.m['k.meets'] = '{}';
  await press('a'); copies.push(copy('a1', 'ana', 'a')); lock();
  assert.deepEqual([gone('a1'), gone('b1'), item()], [true, false, null]);
  await press('mine', 'ben'); copies = [copy('b1', 'ben', 'mine and more')]; lock();
  assert.deepEqual([item('ben').closed, gone('b1')], [true, false]);
  // A fix that the server refused is not with the organiser, also when the page shows that very fix.
  copies = [copy('c1', 'cy', 'fix')]; store.m['k.meets'] = '{}'; await press('first', 'cy'); answer = { status: 409, body: { error: 'ballot_final' } }; await press('fix', 'cy');
  assert.deepEqual([item('cy').status, item('cy').receipt.rev, item('cy').rev], ['final', 1, 2]); lock();
  assert.deepEqual([item('cy').closed, gone('c1')], [true, false]);
  // The round is open again: a list from before the refusal frees nothing, a later one lets the judge press again.
  const early = item('cy').refusedSeq - 1; o.prune(MEET, [], ['panel-0001'], early); assert.equal(A.sentForGood(item('cy')), true);
  o.prune(MEET, [], ['panel-0001'], o.nextSeq(MEET), ['panel-0001']); assert.equal(A.sentForGood(item('cy')), true, 'confirmed is not open again');
  const before = sent.length; o.prune(MEET, [], ['panel-0001'], o.nextSeq(MEET)); await o.online(); await all();
  assert.deepEqual([A.sentForGood(item('cy')), A.itemLine(item('cy')), sent.length], [false, A.TEXT.refused, before], 'nothing goes without a press');
  lock(); assert.equal(item('cy').closed, true, 'locked again before a press'); o.prune(MEET, [], ['panel-0001'], o.nextSeq(MEET)); assert.equal(A.sentForGood(item('cy')), false);
  answer = { status: 200, body: {} }; await press('fix', 'cy'); assert.deepEqual([sent.length, item('cy').status, item('cy').receipt.rev, item('cy').error], [before + 1, 'sent', 2, '']);
  // A copy that was only opened has no words to keep.
  copies = [copy('c3', 'cy', '', 0)]; assert.equal(lock(), 1); assert.equal(gone('c3'), true);
  // The organiser takes one judge off the round (403 for that row): the other judge's words on the device stay.
  copies = [copy('a2', 'ana', 'a'), copy('b2', 'ben', 'mine')]; answer = { status: 403, body: { error: 'not_available', scope: 'row' } }; await press('a');
  assert.deepEqual([item(), gone('a2'), gone('b2')], [null, true, false]);
  await press('mine', 'ben'); assert.deepEqual([gone('b2')], [true], 'then the other judge too');
  copies = [copy('b1', 'ben', 'mine'), copy('c1', 'cy', 'fix')]; answer = { status: 200, body: {} };
  // Its last day: every copy goes.
  o.setMeetEnd(MEET, 1000); now = 1000 + A.KEEP_AFTER_MEET_MS; o.expire();
  assert.deepEqual([o.items(), gone('b1'), gone('c1')], [{}, true, true]);
});

// Why: the normal flow is load the list, open a round, submit, and never open My rounds again.
// A ballot submitted after the last load must still end 2 days after the meet, and every copy of a round (also one never
// submitted) must be known as gone, so the app can delete it and refuse to save it again.
test('outbox: the meet record ends late ballots too, and isGone covers dropped rounds and ended meets', async () => {
  let now = 0;
  const store = { m: {}, get(k, d) { return k in this.m ? JSON.parse(this.m[k]) : d; }, set(k, v) { this.m[k] = JSON.stringify(v); } };
  const o = A.createOutbox({ store, key: 'k', meetsKey: 'k.meets', fetch: async () => ({ status: 200, json: async () => ({}) }), now: () => now, deviceToken: () => '', online: () => false,
    random: () => 0.5, setTimer: () => 0, clearTimer: () => {}, newId: () => 'cb-0001' });
  o.setMeetEnd(MEET, 1000); // the list loaded once, with no ballot yet
  o.submit(MEET, ROUND, BALLOT); await settle();
  assert.equal(o.items()['cb-0001'].deleteAt, 1000 + A.KEEP_AFTER_MEET_MS);
  assert.equal(o.isGone(MEET, 'panel-never-sent'), false);
  now = 1000 + A.KEEP_AFTER_MEET_MS;
  assert.equal(o.expire(), 1);
  assert.equal(o.isGone(MEET, 'panel-never-sent'), true, 'a round opened but never submitted goes too');
  assert.deepEqual(o.meetsOver(), [MEET]);
  const p = A.createOutbox({ store: { m: {}, get(k, d) { return k in this.m ? JSON.parse(this.m[k]) : d; }, set(k, v) { this.m[k] = JSON.stringify(v); } }, key: 'k', meetsKey: 'k.meets',
    fetch: async () => ({ status: 200, json: async () => ({}) }), now: () => 0, deviceToken: () => '', online: () => true, random: () => 0.5, setTimer: () => 0, clearTimer: () => {}, newId: () => 'cb-0002' });
  p.submit(MEET, ROUND, BALLOT); await settle(); await settle();
  p.prune(MEET, ['panel-0001']);
  assert.equal(p.isGone(MEET, 'panel-0001'), true, 'lock + receipt: the round is gone');
  assert.equal(p.isGone(MEET, 'panel-other'), false);
});

// Why: the judge must accept exactly what the server sent.
// An answer without a statement must show no rounds, and a statement too long to keep must be refused, never cut.
test('roundsOutcome: no statement, or one too long, is an error, never the rounds', () => {
  const rounds = [{ panel_id: 'p-0001', panel_version: 1 }];
  assert.deepEqual(A.roundsOutcome(200, { schema_version: A.SCHEMA_VERSION, rounds }), { state: 'error', reason: 'bad' });
  assert.deepEqual(A.roundsOutcome(200, { schema_version: A.SCHEMA_VERSION, rounds, statement: { version: 'test-1', text: 'x'.repeat(20001) } }), { state: 'error', reason: 'bad' });
  assert.deepEqual(A.statementFrom({ version: 'v'.repeat(200), text: 'Placeholder statement.' }), { version: 'v'.repeat(200), text: 'Placeholder statement.' });
});


// Why: the server may refuse a link for this device, or refuse an accept for this account, with a text of its own.
// The app must show that text (placeholders here), and a 200 with no rounds and no statement must show no rounds.
test('server texts: device message, cannot_accept, and an empty round list', () => {
  // assert.deepEqual(A.deviceOutcome(200, { device_token: 'b'.repeat(40) }), { token: 'b'.repeat(40) }); // CHANGED: it also says whether the link is the account's own
  // assert.deepEqual(A.deviceOutcome(200, { device_token: 'b'.repeat(40) }), { token: 'b'.repeat(40), sameAccount: false }); // CHANGED: with the judge row's mark (none here)
  // assert.deepEqual(A.deviceOutcome(200, { device_token: 'b'.repeat(40) }), { token: 'b'.repeat(40), sameAccount: false, rowMark: null }); // CHANGED: with the echoed account mark (none)
  assert.deepEqual(A.deviceOutcome(200, { device_token: 'b'.repeat(40) }), { token: 'b'.repeat(40), sameAccount: false, accountMark: null, rowMark: null });
  // assert.deepEqual(A.deviceOutcome(200, { device_token: 'b'.repeat(40), same_account: true }), { token: 'b'.repeat(40), sameAccount: true }); // CHANGED: with the judge row's mark (none here)
  // assert.deepEqual(A.deviceOutcome(200, { device_token: 'b'.repeat(40), same_account: true }), { token: 'b'.repeat(40), sameAccount: true, rowMark: null }); // CHANGED: with the echoed account mark
  assert.deepEqual(A.deviceOutcome(200, { device_token: 'b'.repeat(40), same_account: true, account_mark: 'm'.repeat(32) }), { token: 'b'.repeat(40), sameAccount: true, accountMark: 'm'.repeat(32), rowMark: null });
  assert.equal(A.deviceOutcome(200, { device_token: 'b'.repeat(40), account_mark: 'bad mark' }).accountMark, null, 'a malformed mark is none');
  assert.equal(A.deviceOutcome(200, { device_token: 'b'.repeat(40), same_account: 'yes' }).sameAccount, false, 'only true counts');
  assert.equal(A.deviceOutcome(200, { device_token: 'b'.repeat(40), row_mark: 'row-mark-0001' }).rowMark, 'row-mark-0001');
  assert.equal(A.deviceOutcome(200, { device_token: 'b'.repeat(40), row_mark: 'bad mark!' }).rowMark, null, 'a malformed mark is none');
  assert.deepEqual(A.deviceOutcome(403, { error: 'device_refused', text: 'Placeholder device message.' }), { text: 'Placeholder device message.' });
  assert.deepEqual(A.deviceOutcome(404, { error: 'link_invalid' }), { invalid: true, offline: false, renewable: true });
  assert.deepEqual(A.deviceOutcome(0, null), { invalid: true, offline: true, renewable: false });
  assert.deepEqual(A.acceptOutcome(403, { error: 'cannot_accept', text: 'Placeholder refusal.' }), { text: 'Placeholder refusal.' });
  assert.equal(A.acceptOutcome(204, null), 'ok');
  assert.equal(A.acceptOutcome(409, {}), 'changed');
  assert.equal(A.acceptOutcome(401, {}), 'signin');
  // assert.deepEqual(A.roundsOutcome(200, { schema_version: A.SCHEMA_VERSION, rounds: [] }), { state: 'rounds', rounds: [], recordingAllowed: false, meetEnds: null }); // CHANGED: an empty list keeps the meet's kinds and end
  assert.deepEqual(A.roundsOutcome(200, { schema_version: A.SCHEMA_VERSION, rounds: [] }), { state: 'rounds', rounds: [], kinds: null, recordingAllowed: false, meetEnds: null });
  assert.deepEqual(A.roundsOutcome(200, { schema_version: A.SCHEMA_VERSION, rounds: [], kinds: ['speech'], meet_ends: 5000 }), { state: 'rounds', rounds: [], kinds: ['speech'], recordingAllowed: false, meetEnds: 5000 }, 'an empty list still says the kinds and the end');
  assert.deepEqual([A.deviceOutcome(503, null).offline, A.deviceOutcome(429, null).offline, A.deviceOutcome(404, null).offline], [true, true, false], 'a server error is not "this link does not work"');
  assert.equal(A.serverText({ text: 'x'.repeat(2001) }), '', 'a text too long is not shown');
});

// Why: every meets call carries the session, also one with a device token (the token decides the row, the session the server's gate).
// CHANGED: the name said 'device-token calls send no cookie'; a device-token call sends the session again (owner decision).
test('requests: every meets call carries the session, also with a device token; push and check-in routes', () => {
  const reqs = [A.deviceRequest('meet-0001', 'L'.repeat(32)), A.roundsRequest('meet-0001', 'tok'), A.acceptRequest('meet-0001', 'test-1', 'tok'),
    A.ballotRequest({ meetId: 'meet-0001', id: 'cb-0001', rev: 1, panelId: 'p-0001', panelVersion: 1, schemaVersion: 2, payload: {} }, 'tok'),
    A.pushRequest('meet-0001', 'tok'), A.checkInRequest('meet-0001', 'tok')];
  // for (const r of reqs) assert.equal(r.init.credentials, 'same-origin', r.url); // CHANGED: with a device token, no cookie
  // assert.deepEqual(reqs.map((r) => r.init.credentials), ['same-origin', 'omit', 'omit', 'omit', 'omit', 'omit']); // CHANGED: the session with every call
  assert.deepEqual(reqs.map((r) => r.init.credentials), ['same-origin', 'same-origin', 'same-origin', 'same-origin', 'same-origin', 'same-origin']);
  assert.deepEqual([A.roundsRequest('meet-0001', '').init.credentials, A.meetsRequest(['tok-tok-tok-tok-tok-tok']).init.credentials], ['same-origin', 'same-origin'], 'no token: the session; GET /meets: the session too');
  assert.deepEqual([reqs[4].url, reqs[4].init.method], ['/api/v1/meets/meet-0001/push', 'POST']);
  assert.deepEqual([reqs[5].url, reqs[5].init.method], ['/api/v1/meets/meet-0001/check-in', 'POST']);
  assert.equal(reqs[4].init.headers[A.DEVICE_HEADER], 'tok');
});


// Why: only the server's own refusal texts may show.
// A device message needs a 403 that is not link_invalid, and a check-in refusal needs 403 not_available; any other
// answer shows the app's own plain words.
test('outcomes: device message and check-in text only for their own answers', () => {
  assert.deepEqual(A.deviceOutcome(404, { text: 'Placeholder device message.' }), { invalid: true, offline: false, renewable: false });
  assert.deepEqual(A.deviceOutcome(403, { error: 'link_invalid', text: 'Placeholder device message.' }), { invalid: true, offline: false, renewable: true });
  assert.deepEqual(A.deviceOutcome(403, { error: 'device_gated', text: 'Placeholder device message.' }), { text: 'Placeholder device message.' });
  // assert.deepEqual(A.checkInOutcome(403, { error: 'not_available', text: 'Placeholder unavailable text.' }), { text: 'Placeholder unavailable text.' }); // CHANGED: a gated answer, as for accept
  assert.deepEqual(A.checkInOutcome(403, { error: 'not_available', text: 'Placeholder unavailable text.' }), { gated: true, text: 'Placeholder unavailable text.' });
  assert.deepEqual(A.checkInOutcome(403, { error: 'not_available' }), { gated: true, text: '' }, 'gated also with no text');
  assert.equal(A.checkInOutcome(500, { text: 'Placeholder server text.' }), 'failed');
  assert.equal(A.checkInOutcome(204, null), 'ok');
  // Why: "Try again" is wrong before the first day. The server's own text says when; without it the old line stays.
  assert.deepEqual(A.checkInOutcome(409, { error: 'check_in_too_early', text: 'You can check in on Friday.' }), { text: 'You can check in on Friday.' });
  assert.equal(A.checkInOutcome(409, { error: 'check_in_too_early' }), 'failed');
  // The server names its words message.
  assert.deepEqual(A.checkInOutcome(409, { error: 'check_in_too_early', message: ' You can check in on Friday. ' }), { text: 'You can check in on Friday.' });
  assert.equal(A.checkInOutcome(409, { error: 'check_in_too_early', message: 'x'.repeat(300) }).text.length, 200);
  for (const message of ['', '  ', 7, null, { a: 1 }]) assert.equal(A.checkInOutcome(409, { error: 'check_in_too_early', message }), 'failed');
  assert.equal(A.checkInOutcome(409, { error: 'other', message: 'Placeholder server text.' }), 'failed');
  assert.equal(A.checkInOutcome(409, { error: 'other', text: 'Placeholder server text.' }), 'failed');
  assert.equal(A.checkInOutcome(401, {}), 'signin');
  assert.equal(A.checkInOutcome(0, null), 'offline');
});

// Why: on 403 not_available for the judge row the outbox stops for good.
// The draft is never readable again, so the ballot is deleted at once (the app deletes its copies through dropped) and
// the server's text is shown.
test('outbox: not_available with scope row deletes the ballot at once and shows the server text', async () => {
  const dropped = [], stopped = [];
  const store = { m: {}, get(k, d) { return k in this.m ? JSON.parse(this.m[k]) : d; }, set(k, v) { this.m[k] = JSON.stringify(v); } };
  const calls = [];
  const o = A.createOutbox({ store, key: 'k', meetsKey: 'k.meets', fetch: async (u, i) => { calls.push(JSON.parse(i.body)); return { status: 403, json: async () => ({ error: 'not_available', scope: 'row', text: 'Placeholder row text.' }) }; },
    now: () => 0, deviceToken: () => '', online: () => true, random: () => 0.5, setTimer: () => 0, clearTimer: () => {}, newId: () => 'cb-0001',
    // dropped: (x) => dropped.push(x.panelId), stopped: (x) => stopped.push(x.errorText) }); // CHANGED: dropped hears the batch once
    dropped: (xs) => dropped.push(...xs.map((x) => x.panelId)), stopped: (x) => stopped.push(x.errorText) });
  o.submit(MEET, ROUND, BALLOT); await settle(); await settle();
  assert.deepEqual(o.items(), {});
  assert.deepEqual(dropped, ['panel-0001']);
  assert.deepEqual(stopped, ['Placeholder row text.']);
  assert.equal(o.isGone(MEET, 'panel-0001'), true, 'the app deletes the draft and any recording');
  await o.online();
  assert.equal(calls.length, 1, 'stopped for good');
});

// Why: on 403 not_available with scope device the session is refused, not the row.
// The ballot stays queued and hidden, is not sent again before a session change, and goes again after it.
test('outbox: not_available with scope device holds the ballot and sends it again after a session change', async () => {
  let n = 0;
  const r = rig(() => (++n === 1 ? { status: 403, body: { error: 'not_available', scope: 'device', text: 'Placeholder device text.' } } : { status: 200, body: { state: 'submitted' } }));
  r.outbox.submit(MEET, ROUND, BALLOT); await settle();
  const item = r.outbox.items()['cb-0001'];
  assert.equal(item.status, 'held'); assert.deepEqual(item.payload, BALLOT);
  assert.equal(A.itemLine(item), 'Placeholder device text.');
  r.outbox.submit(MEET, ROUND, { ...BALLOT }); await r.outbox.online(); await settle();
  assert.equal(r.calls.length, 1, 'not again before a session change');
  assert.equal(r.outbox.release(), 1); await settle(); await settle();
  assert.equal(r.calls.length, 2);
  assert.equal(r.outbox.items()['cb-0001'].status, 'sent');
});

// Why: the link page must hold the token in memory only and send it only after the judge taps Continue.
// It drops it on any answer, except link_invalid, when it keeps it for one "Ask for a new link" call that sends only {
// token }.
test('createLinkPage: nothing sent before Continue; token dropped on any answer; one renew call after link_invalid', async () => {
  const token = 'L'.repeat(40), sent = [];
  const fetcher = (answers) => async (url, init) => { sent.push({ url, body: JSON.parse(init.body) }); const a = answers.shift(); return { status: a.status, json: async () => a.body }; };
  const ok = A.createLinkPage({ meetId: MEET, token, fetch: fetcher([{ status: 200, body: { device_token: 'D'.repeat(40) } }]) });
  assert.equal(sent.length, 0, 'opening the page sends nothing');
  assert.equal(ok.copyText('https://app.example/x?y=1#old'), 'https://app.example/x?y=1#/meet/meet-0001/link/' + token);
  // assert.deepEqual(await ok.exchange(), { token: 'D'.repeat(40) }); // CHANGED: with sameAccount
  // assert.deepEqual(await ok.exchange(), { token: 'D'.repeat(40), sameAccount: false }); // CHANGED: with the judge row's mark (none here)
  // assert.deepEqual(await ok.exchange(), { token: 'D'.repeat(40), sameAccount: false, rowMark: null }); // CHANGED: with accountMark
  assert.deepEqual(await ok.exchange(), { token: 'D'.repeat(40), sameAccount: false, accountMark: null, rowMark: null });
  assert.equal(ok.has(), false);
  const gated = A.createLinkPage({ meetId: MEET, token, fetch: fetcher([{ status: 403, body: { error: 'device_gated', text: 'Placeholder device message.' } }]) });
  assert.deepEqual(await gated.exchange(), { text: 'Placeholder device message.' });
  assert.equal(gated.has(), false, 'dropped on the device-only refusal too');
  const dead = A.createLinkPage({ meetId: MEET, token, fetch: fetcher([{ status: 403, body: { error: 'link_invalid' } }, { status: 202, body: {} }]) });
  assert.equal((await dead.exchange()).renewable, true);
  assert.equal(dead.canRenew(), true);
  assert.equal(await dead.renew(), 'sent');
  assert.equal(dead.has(), false);
  assert.deepEqual(sent.at(-1), { url: '/api/v1/meets/meet-0001/links/renew', body: { token } });
  const left = A.createLinkPage({ meetId: MEET, token, fetch: fetcher([]) });
  left.drop();
  assert.equal(await left.exchange(), null);
  assert.deepEqual(A.pastedLink('see https://app.example/#/meet/meet-0001/link/' + token), { meetId: MEET, token });
  assert.equal(A.pastedLink('no link here'), null);
});

// A fake push subscription (core/assigned.js pushTokenFrom) for a short name, or null for none.
const sub = (name) => (name ? { endpoint: 'https://push.example/' + name, keys: { p256dh: 'BKey' + name, auth: 'auth' + name } } : null);
// A fake push setup: a store, the calls made, and the current push token, session mark and device tokens.
function pushRig(answer = () => 204) {
  const store = { m: {}, get(k, d) { return k in this.m ? JSON.parse(this.m[k]) : d; }, set(k, v) { this.m[k] = JSON.stringify(v); } };
  const env = { push: 'P1', mark: 'out', devices: { 'meet-0001': 'D1'.padEnd(20, 'x'), 'meet-0002': 'D2'.padEnd(20, 'x') }, refreshes: 0 };
  const calls = [];
  const q = A.createPushQueue({ store, key: 'k.push', refresh: async () => { env.refreshes++; }, pushToken: () => sub(env.push), deviceToken: (m) => env.devices[m] || '',
    sessionMark: () => env.mark, setTimer: () => 0, clearTimer: () => {},
    fetch: async (url, init) => { calls.push({ url, body: JSON.parse(init.body), device: init.headers[A.DEVICE_HEADER] || '', credentials: init.credentials }); return { status: answer(url, calls.length) }; } });
  return { q, env, calls, store };
}

// Why: on every sign-in and sign-out the meet-free call goes first, then one call per meet.
// Each per-meet call carries only that meet's device token and the meet-free call none, and the session is refreshed
// before sending.
test('push queue: meet-free call first on a session change, then each meet with only its own device token', async () => {
  const { q, env, calls } = pushRig();
  q.changedSession(['meet-0001', 'meet-0002']); await settle(); await settle();
  assert.deepEqual(calls.map((c) => c.url), ['/api/v1/meets/push', '/api/v1/meets/meet-0001/push', '/api/v1/meets/meet-0002/push']);
  assert.equal(calls[0].device, '', 'the meet-free call carries no device token');
  assert.equal(calls[1].device, env.devices['meet-0001']); assert.equal(calls[2].device, env.devices['meet-0002']);
  // assert.deepEqual(calls[1].body, { push_token: 'P1' }); // CHANGED: the push token is the whole subscription object
  assert.deepEqual(calls[1].body, { push_token: sub('P1') });
  assert.ok(env.refreshes >= 1);
  assert.equal(q.pending(), false);
});

// Why: registrations must survive an offline phone or a killed app and go with the session and tokens of send time, not of queue time.
// A newer meet-free call replaces older items.
test('push queue: durable, retried until 2xx, sent with current tokens; a newer meet-free call replaces older items', async () => {
  let up = false;
  const { q, env, calls, store } = pushRig((url) => (up ? 204 : 0));
  q.changedSession(['meet-0001']); await settle();
  assert.equal(q.pending(), true);
  q.changedSession(['meet-0002']); await settle(); // a newer sign-in change before the first one went
  assert.deepEqual(q.state().queue.map((e) => e.kind + ':' + (e.meetId || '')), ['free:', 'meet:meet-0002']);
  // The app is closed; a new start reads the same store.
  env.devices['meet-0002'] = 'D3'.padEnd(20, 'y'); env.push = 'P1';
  up = true;
  const again = A.createPushQueue({ store, key: 'k.push', refresh: async () => {}, pushToken: () => sub(env.push), deviceToken: (m) => env.devices[m] || '', sessionMark: () => env.mark,
    setTimer: () => 0, clearTimer: () => {}, fetch: async (url, init) => { calls.push({ url, device: init.headers[A.DEVICE_HEADER] || '' }); return { status: 204 }; } });
  await again.flush();
  assert.equal(calls.at(-1).device, env.devices['meet-0002'], 'the device token at send time');
  assert.equal(again.pending(), false);
});

// Why: after a push token change the old token must be retired first (it alone keeps a value, until its 2xx), no newer meet-free call may replace it, and then every meet is registered with the new token.
test('push queue: a token change retires the old token first, keeps it first, then registers every meet', async () => {
  let up = false;
  const { q, env, calls } = pushRig(() => (up ? 204 : 0));
  q.meets(['meet-0001']); up = true; await settle(); await settle();
  up = false;
  q.meets(['meet-0002']); await settle(); // a registration already waits (offline) when the token changes
  env.push = 'P2';
  q.checkToken(['meet-0001', 'meet-0002']); await settle();
  assert.equal(q.state().queue[0].kind, 'retire', 'the retire item goes first, before items that already waited');
  q.changedSession([]); await settle();
  assert.deepEqual(q.state().queue.map((e) => e.kind), ['retire', 'free']);
  // assert.equal(q.state().queue[0].token, 'P1'); // CHANGED: the device keeps only the endpoint
  assert.equal(q.state().queue[0].token, 'https://push.example/P1');
  up = true; await q.flush();
  const retire = calls.find((c) => c.body && c.body.retire);
  // assert.deepEqual(retire.body, { push_token: 'P1', retire: true }); // CHANGED: retire sends only the old endpoint
  assert.deepEqual(retire.body, { push_token: { endpoint: 'https://push.example/P1' }, retire: true });
  assert.equal(retire.credentials, 'omit', 'the retire call sends no session');
  assert.equal(q.pending(), false);
  // assert.equal(q.state().last, 'P2'); // CHANGED: the device keeps only the endpoint
  assert.equal(q.state().last, 'https://push.example/P2');
});

// Why: a meet listed by GET /meets that is not registered with this session and push token must be registered.
// One already registered with them must not be sent again.
test('push queue: unregistered() lists only meets not registered with this session and push token', async () => {
  const { q, env } = pushRig();
  q.meets(['meet-0001']); await settle(); await settle();
  assert.deepEqual(q.unregistered(['meet-0001', 'meet-0002']), ['meet-0002']);
  env.mark = 'in:other';
  assert.deepEqual(q.unregistered(['meet-0001']), ['meet-0001'], 'a new session registers again');
  // assert.equal(A.meetsRequest(['D'.repeat(20), 'E'.repeat(20)]).init.headers[A.DEVICE_HEADER], 'D'.repeat(20) + ', ' + 'E'.repeat(20)); // CHANGED: the server takes a plain comma list
  assert.equal(A.meetsRequest(['D'.repeat(20), 'E'.repeat(20)]).init.headers[A.DEVICE_HEADER], 'D'.repeat(20) + ',' + 'E'.repeat(20));
  const many = Array.from({ length: 25 }, (_, i) => 'T' + String(i).padStart(2, '0') + 'x'.repeat(17));
  assert.deepEqual(A.meetsRequest([many[3], ...many]).init.headers[A.DEVICE_HEADER].split(','), [many[3], ...many.filter((t) => t !== many[3])].slice(0, 20), 'at most 20, the first one first, no repeats');
  assert.deepEqual(A.meetIdsFrom(200, { meets: [{ id: 'meet-0001' }, { id: 'bad id' }] }), ['meet-0001']);
});

// Why: a session change while a call is out must not let that call's answer remove the newer, unsent item, and a meet counts as registered only with the session its call went with.
test('push queue: an answer removes the item that was sent, not a newer equal one; registered keeps the send-time session', async () => {
  const store = { m: {}, get(k, d) { return k in this.m ? JSON.parse(this.m[k]) : d; }, set(k, v) { this.m[k] = JSON.stringify(v); } };
  const env = { mark: 'A' }, calls = [], waits = [];
  const q = A.createPushQueue({ store, key: 'k.push', refresh: async () => {}, pushToken: () => sub('PT'), deviceToken: () => 'D'.repeat(20), sessionMark: () => env.mark,
    setTimer: () => 0, clearTimer: () => {},
    fetch: (url) => { calls.push({ url, mark: env.mark }); return new Promise((r) => waits.push(() => r({ status: 204 }))); } });
  q.changedSession(['meet-0001']); await settle();
  assert.equal(calls.length, 1, 'the meet-free call is out');
  env.mark = 'B'; q.changedSession(['meet-0001']); // sign-out while it is out
  waits.shift()(); await settle(); await settle();
  assert.deepEqual(q.state().queue.map((e) => e.kind), ['free', 'meet'], 'the newer meet-free call still waits');
  while (waits.length) { waits.shift()(); await settle(); await settle(); }
  assert.deepEqual(calls.map((c) => c.url + ':' + c.mark), ['/api/v1/meets/push:A', '/api/v1/meets/push:B', '/api/v1/meets/meet-0001/push:B']);
  assert.equal(q.pending(), false);
  // assert.equal(q.state().registered['meet-0001'], 'B|PT'); // CHANGED: the mark holds the endpoint
  assert.equal(q.state().registered['meet-0001'], 'B|https://push.example/PT');
  // A per-meet call sent under one session and answered under the next counts for the session it went with.
  q.meets(['meet-0002']); await settle();
  env.mark = 'C';
  waits.shift()(); await settle(); await settle();
  // assert.equal(q.state().registered['meet-0002'], 'B|PT'); // CHANGED: the mark holds the endpoint
  assert.equal(q.state().registered['meet-0002'], 'B|https://push.example/PT');
  assert.deepEqual(q.unregistered(['meet-0002']), ['meet-0002'], 'so the new session registers it again');
});

// Why: a final 4xx (here 410 for the retire call, 403 for one meet, and 401 for a call with no usable session) must not stop the queue for ever.
// The item goes and the items after it are sent; 408, 429, 5xx and no answer keep it.
test('push queue: a final 4xx drops the item (401 too); the items after it still go; 5xx keeps it', async () => {
  let answers = { retire: 410, 'meet-0001': 204 };
  const { q, env, calls } = pushRig((url, n) => {
    const c = calls[n - 1];
    if (c.body && c.body.retire) return answers.retire;
    return url.includes('meet-0001') ? answers['meet-0001'] : 204;
  });
  q.meets(['meet-0001']); await settle(); await settle();
  answers['meet-0001'] = 403;
  env.push = 'P2';
  q.checkToken(['meet-0001', 'meet-0002']); await settle(); await settle(); await settle();
  assert.ok(calls.some((c) => c.body && c.body.retire), 'the retire call went and got 410');
  assert.equal(q.pending(), false, 'nothing is stuck');
  assert.ok(calls.some((c) => c.url === '/api/v1/meets/meet-0002/push'), 'the meet after the refused one went');
  // assert.notEqual(q.state().registered['meet-0001'], 'out|P2', 'a refused meet is not registered with the new token'); // CHANGED: the mark holds the endpoint
  assert.notEqual(q.state().registered['meet-0001'], 'out|https://push.example/P2', 'a refused meet is not registered with the new token');
  // for (const code of [401, 408, 429, 503, 0]) { // CHANGED: 401 is final now (a call with no usable session never works later)
  answers = { retire: 204, 'meet-0001': 401 };
  q.meets(['meet-0001']); await settle(); await settle();
  assert.equal(q.pending(), false, '401 drops the item');
  for (const code of [408, 429, 503, 0]) {
    answers = { retire: 204, 'meet-0001': code };
    q.meets(['meet-0001']); await settle(); await settle();
    assert.equal(q.pending(), true, code + ' keeps the item');
    answers['meet-0001'] = 204; await q.flush();
    assert.equal(q.pending(), false);
  }
});

// Why: when the push subscription is gone, the old token must still be retired, so the server stops sending to it.
test('push queue: a gone push subscription still retires the old token', async () => {
  const { q, env, calls } = pushRig();
  q.meets(['meet-0001']); await settle(); await settle();
  env.push = '';
  q.checkToken(['meet-0001']); await settle(); await settle();
  // assert.deepEqual(calls.at(-1).body, { push_token: 'P1', retire: true }); // CHANGED: retire sends only the old endpoint
  assert.deepEqual(calls.at(-1).body, { push_token: { endpoint: 'https://push.example/P1' }, retire: true });
  assert.equal(q.pending(), false);
  assert.equal(q.state().last, '');
});

// Why: a 403 not_available with no scope must not delete a ballot by mistake.
// It is held like scope device; and a held ballot that the judge fixes is not sent before a session change.
test('outbox: not_available with no scope holds the ballot; a held ballot is not sent after a fix', async () => {
  let n = 0;
  const r = rig(() => (++n === 1 ? { status: 403, body: { error: 'not_available' } } : { status: 200, body: { state: 'submitted' } }));
  r.outbox.submit(MEET, ROUND, BALLOT); await settle();
  assert.equal(r.outbox.items()['cb-0001'].status, 'held');
  r.outbox.submit(MEET, ROUND, { ...BALLOT, fixed: true }); await r.outbox.online(); await settle();
  assert.equal(r.calls.length, 1, 'a fixed held ballot is not sent');
  assert.equal(r.outbox.items()['cb-0001'].rev, 2, 'the fix is kept as the next rev');
  r.outbox.release(); await settle(); await settle();
  assert.equal(r.calls.length, 2);
  assert.equal(r.calls[1].body.rev, 2);
});

// Why: on a session change or a gated answer the app hides cached rounds.
// Only what a later call returns comes back (on a shared phone, another account's cached rounds stay hidden).
test('createHideState: hide a meet, show back only the panels a later call returned', () => {
  const store = { m: {}, get(k, d) { return k in this.m ? JSON.parse(this.m[k]) : d; }, set(k, v) { this.m[k] = JSON.stringify(v); } };
  const h = A.createHideState({ store, key: 'k.hide' });
  assert.equal(h.isHidden(MEET, 'panel-0001'), false);
  h.hideMeets([MEET]);
  assert.equal(h.isHidden(MEET, 'panel-0001'), true);
  h.show(MEET, ['panel-0001']);
  assert.equal(h.isHidden(MEET, 'panel-0001'), false);
  assert.equal(h.isHidden(MEET, 'panel-0002'), true, 'a round the call did not return stays hidden');
});

// Why: on a session change every shown meet notification must go (a parent's notice must leave the tray when a gated child signs in).
// On a gated answer for one meet, that meet's.
test('closeMeetNotifications: all meet notifications, or one meet\'s; other notifications stay', async () => {
  const make = () => { const tray = [{ tag: 'meet-meet-0001' }, { tag: 'meet-meet-0002' }, { tag: 'other' }]; tray.forEach((x) => { x.close = () => { x.closed = true; }; }); return tray; };
  let tray = make();
  assert.equal(await A.closeMeetNotifications({ getNotifications: async () => tray }), 2);
  assert.deepEqual(tray.map((x) => Boolean(x.closed)), [true, true, false]);
  tray = make();
  assert.equal(await A.closeMeetNotifications({ getNotifications: async () => tray }, ['meet-0002']), 1);
  assert.deepEqual(tray.map((x) => Boolean(x.closed)), [false, true, false]);
  // The neutral line for a push with no valid meet id (tag 'meet') closes on a session change, not on one meet's gate.
  tray = [{ tag: 'meet' }]; tray.forEach((x) => { x.close = () => { x.closed = true; }; });
  assert.equal(await A.closeMeetNotifications({ getNotifications: async () => tray }, ['meet-0002']), 0);
  assert.equal(await A.closeMeetNotifications({ getNotifications: async () => tray }), 1);
});

// Why: the worker decides from this record; it must hold only the four fields, with the device tokens as given.
test('writeWorkerState: writes the worker record with the four fields only', async () => {
  let put = null;
  const idb = { open: () => { const req = {}; setTimeout(() => { req.result = { createObjectStore() {}, transaction: () => { const tx = { objectStore: () => ({ put: (v, k) => { put = { k, v }; setTimeout(() => tx.oncomplete()); } }) }; return tx; } }; req.onsuccess(); }); return req; } };
  // assert.equal(await A.writeWorkerState({ pending: 1, signedIn: true, sessionOk: false, devices: { 'meet-0001': 'D' }, extra: 'x' }, idb), true); // CHANGED: the record is keyed by the app's scope
  assert.equal(await A.writeWorkerState({ pending: 1, signedIn: true, sessionOk: false, devices: { 'meet-0001': 'D' }, extra: 'x' }, '/events/', idb), true);
  // assert.deepEqual(put, { k: 'worker', v: { pending: true, signedIn: true, sessionOk: false, devices: { 'meet-0001': 'D' } } }); // CHANGED: key 'worker:<scope>'
  // assert.deepEqual(put, { k: 'worker:/events/', v: { pending: true, signedIn: true, sessionOk: false, devices: { 'meet-0001': 'D' } } }); // CHANGED: the record has a version
  // assert.deepEqual(put, { k: 'worker:/events/', v: { v: 1, pending: true, signedIn: true, sessionOk: false, devices: { 'meet-0001': 'D' } } }); // CHANGED: the record says when the session was last seen live
  assert.deepEqual(put, { k: 'worker:/events/', v: { v: 1, pending: true, signedIn: true, sessionOk: false, checkedAt: 0, devices: { 'meet-0001': 'D' } } });
  // assert.equal(await A.writeWorkerState({}, null), false); // CHANGED: the scope comes second
  assert.equal(await A.writeWorkerState({}, '/', null), false);
  assert.equal(await A.writeWorkerState({}, '', idb), false, 'no scope, no record');
});

// Why: the server needs the whole subscription (endpoint and both keys) to encrypt a push.
// A part or a bad value must not be sent, and the device must keep only the endpoint, never the keys.
test('pushTokenFrom: the whole subscription object or null; the device keeps only the endpoint', () => {
  const s = { toJSON: () => ({ endpoint: 'https://push.example/abc', expirationTime: null, keys: { p256dh: 'BPk_-1', auth: 'au_-1' } }) };
  assert.deepEqual(A.pushTokenFrom(s), { endpoint: 'https://push.example/abc', keys: { p256dh: 'BPk_-1', auth: 'au_-1' } });
  for (const bad of [null, {}, { endpoint: 'http://push.example/x', keys: { p256dh: 'a', auth: 'b' } }, { endpoint: 'https://push.example/x' }, { endpoint: 'https://push.example/x', keys: { p256dh: 'a b', auth: 'b' } }]) assert.equal(A.pushTokenFrom(bad), null);
  assert.equal(A.pushEndpoint(A.pushTokenFrom(s)), 'https://push.example/abc');
  assert.equal(A.pushEndpoint(null), '');
});

// Why: a push subscription needs the server's public key.
// A wrong key would make a subscription no push can reach. The key call sends no session.
test('pushKeyFrom and pushKeyRequest: only a 65-byte uncompressed P-256 key; no session on the key call', () => {
  const bytes = new Uint8Array(65); bytes[0] = 4; bytes.fill(7, 1);
  const key = Buffer.from(bytes).toString('base64url');
  assert.deepEqual([...A.pushKeyFrom(200, { key })], [...bytes]);
  assert.equal(A.pushKeyFrom(200, { key: Buffer.from(bytes.slice(1)).toString('base64url') }), null, 'not 65 bytes');
  const notPoint = new Uint8Array(65); notPoint[0] = 3;
  assert.equal(A.pushKeyFrom(200, { key: Buffer.from(notPoint).toString('base64url') }), null, 'not uncompressed');
  assert.equal(A.pushKeyFrom(500, { key }), null);
  assert.deepEqual([A.pushKeyRequest().url, A.pushKeyRequest().init.credentials], ['/api/v1/meets/push/key', 'omit']);
});

// Why: the app must never ask for notification permission by itself (only on the person's tap), must reuse a subscription the device has, and must subscribe with the server's key and userVisibleOnly.
test('subscribePush: reuses a subscription; asks only when given ask; subscribes with the server key', async () => {
  const bytes = new Uint8Array(65); bytes[0] = 4;
  const key = Buffer.from(bytes).toString('base64url');
  const made = [];
  const rig = (existing, perm) => ({
    reg: { pushManager: { getSubscription: async () => existing, subscribe: async (opts) => { made.push(opts); return { endpoint: 'https://push.example/new', keys: { p256dh: 'p', auth: 'a' } }; } } },
    fetch: async () => ({ status: 200, json: async () => ({ key }) }), permission: () => perm,
  });
  assert.equal((await A.subscribePush(rig({ endpoint: 'https://push.example/old', keys: { p256dh: 'p', auth: 'a' } }, 'default'))).endpoint, 'https://push.example/old');
  let asked = 0;
  assert.equal(await A.subscribePush({ ...rig(null, 'default'), ask: null }), null, 'never asks without a tap');
  assert.equal(await A.subscribePush({ ...rig(null, 'default'), ask: async () => { asked++; return 'denied'; } }), null);
  assert.equal(asked, 1);
  assert.equal(made.length, 0);
  const t = await A.subscribePush({ ...rig(null, 'default'), ask: async () => 'granted' });
  assert.equal(t.endpoint, 'https://push.example/new');
  assert.equal(made[0].userVisibleOnly, true);
  assert.deepEqual([...made[0].applicationServerKey], [...bytes]);
  assert.equal(await A.subscribePush({ reg: {}, fetch: async () => ({}), permission: () => 'granted' }), null, 'no push here');
});

// Why: the session mark decides when cached content is hidden.
// Only the server's account_mark names an account (a name-and-teams hash could be shared by two accounts), so without it
// the session is unknown.
// CHANGED: the name said 'else the fallback hash'.
test('sessionMarkOf: account_mark when valid, else an unknown session; out when signed out', () => {
  const fb = () => 'h1';
  // assert.equal(A.sessionMarkOf({ account_mark: 'm'.repeat(32), displayName: 'X' }, fb), 'in:a:' + 'm'.repeat(32)); // CHANGED: the device keeps a hash of the mark
  // assert.equal(A.sessionMarkOf({ account_mark: 'm'.repeat(32), displayName: 'X' }, fb), 'in:a:' + A.shortHash('m'.repeat(32))); // CHANGED: marks carry a version (in:a1:, in:f1:)
  assert.equal(A.sessionMarkOf({ account_mark: 'm'.repeat(32), displayName: 'X' }, fb), A.MARK_ACCOUNT + A.shortHash('m'.repeat(32)));
  assert.notEqual(A.shortHash('m'.repeat(32)), A.shortHash('n'.repeat(32)));
  assert.equal(A.sessionMarkOf({ account_mark: 'm'.repeat(32) }, fb).includes('m'.repeat(32)), false, 'the mark itself is not kept');
  // assert.equal(A.sessionMarkOf({ account_mark: 'bad mark', displayName: 'X' }, fb), 'in:h1'); // CHANGED: marks carry a version (in:a1:, in:f1:)
  // assert.equal(A.sessionMarkOf({ account_mark: 'bad mark', displayName: 'X' }, fb), A.MARK_FALLBACK + 'h1'); // CHANGED: no account_mark is an unknown session (no name-and-teams mark)
  assert.equal(A.sessionMarkOf({ account_mark: 'bad mark', displayName: 'X' }, fb), A.MARK_UNKNOWN);
  // assert.equal(A.sessionMarkOf({ displayName: 'X' }, fb), 'in:h1'); // CHANGED: marks carry a version (in:a1:, in:f1:)
  // assert.equal(A.sessionMarkOf({ displayName: 'X' }, fb), A.MARK_FALLBACK + 'h1'); // CHANGED: no account_mark is an unknown session
  assert.equal(A.sessionMarkOf({ displayName: 'X' }, fb), A.MARK_UNKNOWN);
  assert.equal(A.sessionMarkOf(null, fb), 'out');
});

// Why: a session change hides every meet's cached content.
// The same account is no change; another account, an unknown session or a sign-out is.
// CHANGED: the name said 'the first account_mark of the same account is no change' (there is no other mark now).
test('sessionChanged: the same account is no change; another account, unknown or out is', () => {
  const fb = (p) => 'h-' + p.displayName;
  const same = { displayName: 'A', account_mark: 'm'.repeat(32) };
  // assert.equal(A.sessionChanged('in:h-A', same, fb), false); // CHANGED: marks carry a version (in:a1:, in:f1:)
  // assert.equal(A.sessionChanged(A.MARK_FALLBACK + 'h-A', same, fb), false); // CHANGED: any other stored mark is a change
  assert.equal(A.sessionChanged(A.MARK_UNKNOWN, same, fb), true);
  // assert.equal(A.sessionChanged('in:h-B', same, fb), true); // CHANGED: marks carry a version (in:a1:, in:f1:)
  // assert.equal(A.sessionChanged(A.MARK_FALLBACK + 'h-B', same, fb), true); // CHANGED: no name-and-teams mark
  assert.equal(A.sessionChanged(A.MARK_ACCOUNT + A.shortHash('m'.repeat(32)), { displayName: 'A' }, fb), true, 'the same name without the mark: unknown, a change');
  // assert.equal(A.sessionChanged('in:a:' + A.shortHash('n'.repeat(32)), same, fb), true); // CHANGED: marks carry a version (in:a1:, in:f1:)
  assert.equal(A.sessionChanged(A.MARK_ACCOUNT + A.shortHash('n'.repeat(32)), same, fb), true);
  // assert.equal(A.sessionChanged('in:a:' + A.shortHash('m'.repeat(32)), same, fb), false); // CHANGED: marks carry a version (in:a1:, in:f1:)
  assert.equal(A.sessionChanged(A.MARK_ACCOUNT + A.shortHash('m'.repeat(32)), same, fb), false);
  // assert.equal(A.sessionChanged('in:h-A', null, fb), true); // CHANGED: marks carry a version (in:a1:, in:f1:)
  // assert.equal(A.sessionChanged(A.MARK_FALLBACK + 'h-A', null, fb), true); // CHANGED: no name-and-teams mark
  assert.equal(A.sessionChanged(A.MARK_ACCOUNT + A.shortHash('m'.repeat(32)), null, fb), true);
  assert.equal(A.sessionChanged(undefined, same, fb), false);
});

// Why: on the gated routes the server answers 403 not_available.
// On my-rounds and accept that is a gated answer for the meet (hide it), not a sign-in problem.
test('roundsOutcome and acceptOutcome: 403 not_available is gated, with the server text', () => {
  assert.deepEqual(A.roundsOutcome(403, { error: 'not_available', text: 'Placeholder gate text.' }), { state: 'gated', text: 'Placeholder gate text.' });
  assert.deepEqual(A.roundsOutcome(401, {}), { state: 'error', reason: 'signin' });
  assert.deepEqual(A.acceptOutcome(403, { error: 'not_available', text: 'Placeholder gate text.' }), { gated: true, text: 'Placeholder gate text.' });
});

// Why: an intent made while an equal item is out must still go after it, with its own send-time tokens (a link exchange right after a start would else lose the call that carries the new device token).
test('push queue: a new intent while an equal item is out is sent after it', async () => {
  const store = { m: {}, get(k, d) { return k in this.m ? JSON.parse(this.m[k]) : d; }, set(k, v) { this.m[k] = JSON.stringify(v); } };
  const env = { device: '' }, calls = [], waits = [];
  const q = A.createPushQueue({ store, key: 'k.push', refresh: async () => {}, pushToken: () => sub('PT'), deviceToken: () => env.device, sessionMark: () => 'out',
    setTimer: () => 0, clearTimer: () => {},
    fetch: (url, init) => { calls.push(init.headers[A.DEVICE_HEADER] || ''); return new Promise((r) => waits.push(() => r({ status: 204 }))); } });
  q.meets(['meet-0001']); await settle();
  env.device = 'D'.repeat(20); q.meets(['meet-0001']); // the link exchange, while the first call is out
  while (waits.length || q.pending()) { if (waits.length) waits.shift()(); await settle(); await settle(); }
  assert.deepEqual(calls, ['', 'D'.repeat(20)]);
});

// Why: a retire the server refuses for good must not be sent again at every start.
test('push queue: a refused retire is not queued again at the next start', async () => {
  let retireAnswer = 410;
  const { q, env, calls } = pushRig((url, n) => (calls[n - 1].body.retire ? retireAnswer : 204));
  q.meets(['meet-0001']); await settle(); await settle();
  env.push = '';
  q.checkToken(['meet-0001']); await settle(); await settle();
  q.checkToken(['meet-0001']); await settle(); await settle();
  assert.equal(calls.filter((c) => c.body.retire).length, 1);
});

// Why: two open pages share one queue; with the lock, one page sends at a time, so the meet-free call stays first.
test('push queue: flush runs inside the lock, and not on a stale page', async () => {
  let locked = 0, active = true;
  const store = { m: {}, get(k, d) { return k in this.m ? JSON.parse(this.m[k]) : d; }, set(k, v) { this.m[k] = JSON.stringify(v); } };
  const calls = [];
  const q = A.createPushQueue({ store, key: 'k.push', refresh: async () => {}, pushToken: () => sub('PT'), deviceToken: () => '', sessionMark: () => 'out',
    setTimer: () => 0, clearTimer: () => {}, lock: async (fn) => { locked++; return fn(); }, active: () => active,
    fetch: async (url) => { calls.push(url); return { status: 204 }; } });
  q.changedSession([]); await settle(); await settle();
  assert.deepEqual([locked, calls.length], [1, 1]);
  active = false;
  q.changedSession([]); await settle(); await settle();
  assert.equal(calls.length, 1, 'a stale page sends nothing');
});

// Why: the two apps send two payload shapes under one schema version.
// Each ballot must carry its kind, and a 422 wrong_kind answer must keep the draft, show its own line and not be
// retried.
test('outbox: every ballot carries the kind; 422 wrong_kind keeps the draft and is not retried', async () => {
  const store = { m: new Map(), get(k, d) { return this.m.has(k) ? JSON.parse(this.m.get(k)) : d; }, set(k, v) { this.m.set(k, JSON.stringify(v)); return true; } };
  const calls = [];
  const o = A.createOutbox({ store, key: 'k', kind: 'speech', fetch: async (u, i) => { calls.push(JSON.parse(i.body)); return { status: 422, json: async () => ({ error: 'wrong_kind' }) }; },
    now: () => 1, deviceToken: () => '', online: () => true, random: () => 0.5, setTimer: () => 0, clearTimer: () => {}, newId: () => 'cb-1' });
  o.submit(MEET, ROUND, BALLOT); await settle(); await settle();
  assert.equal(calls[0].kind, 'speech');
  const item = o.items()['cb-1'];
  assert.deepEqual([item.status, item.error], ['refused', 'wrong_kind']);
  assert.deepEqual(item.payload, BALLOT, 'the draft stays');
  assert.equal(A.itemLine(item), A.TEXT.wrongKind);
  await o.online(); await settle();
  assert.equal(calls.length, 1, 'not retried');
  assert.deepEqual(A.KINDS, ['debate', 'speech']);
});

// Why: rounds that came in a schema this copy cannot read are not a gated answer.
// Hiding would put an open round away in the middle of judging because the app is old. The judge is told to update
// instead.
test('roundsOutcome: rounds this copy cannot read are a schema error, not an empty list', () => {
  const body = { schema_version: 2, statement: { version: 'v', text: 't' }, rounds: [{ schema_version: 99, panel_id: 'panel-0001', panel_version: 1, event: { id: 'x' }, rules: {}, state: 'open' }] };
  assert.deepEqual(A.roundsOutcome(200, body, { accepted: 'v' }), { state: 'error', reason: 'schema' });
  assert.equal(A.roundsOutcome(200, { ...body, rounds: [] }, { accepted: 'v' }).state, 'rounds', 'a list the server sent empty is still an empty list');
});

// Why: the device must never keep the server's account_mark on disk, only its hash.
// A profile cached that way must still give the same session mark as the live one.
test('cacheableProfile: the mark becomes its hash, and the session mark stays the same', () => {
  const fb = () => 'h';
  const live = { displayName: 'X', account_mark: 'm'.repeat(32) };
  const cached = A.cacheableProfile(live);
  assert.equal(JSON.stringify(cached).includes('m'.repeat(32)), false);
  assert.equal(A.sessionMarkOf(cached, fb), A.sessionMarkOf(live, fb));
  assert.deepEqual(A.cacheableProfile({ displayName: 'Y' }), { displayName: 'Y' });
  // assert.equal(A.sessionMarkOf({ account_mark_hash: 'not a hash' }, fb), 'in:h'); // CHANGED: marks carry a version (in:a1:, in:f1:)
  // assert.equal(A.sessionMarkOf({ account_mark_hash: 'not a hash' }, fb), A.MARK_FALLBACK + 'h'); // CHANGED: no valid mark is an unknown session
  assert.equal(A.sessionMarkOf({ account_mark_hash: 'not a hash' }, fb), A.MARK_UNKNOWN);
});

// Why: a subscription made with an old server key can never be reached after the server changes its key.
// The device must replace it, and keep the one it has when the key cannot be read.
test('subscribePush: a subscription with another server key is replaced; offline it stays', async () => {
  const key = new Uint8Array(65); key[0] = 4; key[1] = 9;
  const old = new Uint8Array(65); old[0] = 4; old[1] = 1;
  let unsubscribed = 0, made = 0;
  const reg = (k) => ({ pushManager: { getSubscription: async () => ({ endpoint: 'https://push.example/old', keys: { p256dh: 'p', auth: 'a' }, options: { applicationServerKey: k.buffer }, unsubscribe: async () => { unsubscribed++; return true; } }),
    subscribe: async () => { made++; return { endpoint: 'https://push.example/new', keys: { p256dh: 'p', auth: 'a' } }; } } });
  const fetchKey = async () => ({ status: 200, json: async () => ({ key: Buffer.from(key).toString('base64url') }) });
  assert.equal((await A.subscribePush({ reg: reg(old), fetch: fetchKey, permission: () => 'granted' })).endpoint, 'https://push.example/new');
  assert.deepEqual([unsubscribed, made], [1, 1]);
  assert.equal((await A.subscribePush({ reg: reg(key), fetch: fetchKey, permission: () => 'granted' })).endpoint, 'https://push.example/old', 'the same key: kept');
  assert.equal((await A.subscribePush({ reg: reg(old), fetch: async () => { throw new Error('offline'); }, permission: () => 'granted' })).endpoint, 'https://push.example/old', 'no key: kept');
  assert.deepEqual([unsubscribed, made], [1, 1]);
});

// Why: rounds carry their kind; each app keeps only its own, and a list of only the other app's rounds is not empty in the gated sense.
test('roundsOutcome: kind filter after the gated and schema rules', () => {
  const r = (id, kind) => ({ schema_version: 2, panel_id: id, panel_version: 1, event: { id: 'x' }, rules: {}, state: 'open', ...(kind ? { kind } : {}) });
  const body = (rounds) => ({ schema_version: 2, statement: { version: 'v', text: 't' }, rounds });
  const out = A.roundsOutcome(200, body([r('panel-0001', 'speech'), r('panel-0002', 'debate'), r('panel-0003')]), { accepted: 'v', kind: 'debate' });
  // assert.deepEqual([out.rounds.map((x) => x.panelId), out.others], [['panel-0002', 'panel-0003'], 1]); // CHANGED: a round with no kind is not this app's by a guess
  assert.deepEqual([out.rounds.map((x) => x.panelId), out.others], [['panel-0002'], 1]);
  assert.equal(A.roundsOutcome(200, body([r('panel-0003')]), { accepted: 'v', kind: 'debate' }).reason, 'schema', 'only rounds of no kind: update, not "none yet"');
  assert.equal(out.rounds[0].kind, 'debate');
  const only = A.roundsOutcome(200, body([r('panel-0001', 'speech')]), { accepted: 'v', kind: 'debate' });
  assert.deepEqual([only.state, only.rounds, only.others], ['rounds', [], 1]);
  assert.equal(A.parseRounds(body([r('panel-0001', 'chess')])).rounds[0].kind, null, 'an unknown kind is no kind');
});

// Why: when the feature is off here or the device was cleared, the worker must not fetch at all.
// The record is pending and holds no token.
test('clearWorker: a pending record with no device token', async () => {
  let put = null;
  const idb = { open: () => { const req = {}; setTimeout(() => { req.result = { close() {}, createObjectStore() {}, transaction: () => { const tx = { objectStore: () => ({ put: (v, k) => { put = { k, v }; setTimeout(() => tx.oncomplete()); } }) }; return tx; } }; req.onsuccess(); }); return req; } };
  assert.equal(await A.clearWorker('/', idb), true);
  // assert.deepEqual(put.v, { v: 1, pending: true, signedIn: false, sessionOk: false, devices: {} }); // CHANGED: the record says when the session was last seen live
  assert.deepEqual(put.v, { v: 1, pending: true, signedIn: false, sessionOk: false, checkedAt: 0, devices: {} });
});

// Why: when the server never says when a meet ends, nothing on the device may stay for ever.
// 30 days after the meet's last list, its ballots go; 30 days after that its record goes too.
test('outbox: with no meet end, a ballot goes 30 days after the last list, and the record later', async () => {
  let now = 1_000_000;
  const store = { m: new Map(), get(k, d) { return this.m.has(k) ? JSON.parse(this.m.get(k)) : d; }, set(k, v) { this.m.set(k, JSON.stringify(v)); return true; } };
  const o = A.createOutbox({ store, key: 'k', meetsKey: 'k.meets', fetch: async () => ({ status: 200, json: async () => ({}) }), now: () => now,
    deviceToken: () => '', online: () => true, random: () => 0.5, setTimer: () => 0, clearTimer: () => {}, newId: () => 'cb-1' });
  o.setMeetSeen(MEET);
  o.submit(MEET, ROUND, BALLOT); await settle(); await settle();
  now += A.NO_END_KEEP_MS - 1; assert.equal(o.expire(), 0);
  now += 1; assert.equal(o.expire(), 1);
  assert.deepEqual(o.meetsOver(), [MEET]);
  // now += A.NO_END_KEEP_MS; o.expire(); // CHANGED: the record prune is its own step, after the app's keys forgot the meet
  now += A.NO_END_KEEP_MS; o.expire(); assert.equal(MEET in store.get('k.meets', {}), true, 'expire alone keeps the record');
  assert.equal(o.pruneMeets(), 1);
  assert.equal(MEET in store.get('k.meets', {}), false, 'the record goes 30 days later');
});

// Why: when this app's own rounds came in a schema it cannot read (the other app's could be read), the judge must be told to update, not that nothing is assigned yet.
test('roundsOutcome: own rounds unreadable while another kind is readable is a schema error', () => {
  const body = { schema_version: 2, statement: { version: 'v', text: 't' }, rounds: [
    { schema_version: 99, panel_id: 'panel-0001', panel_version: 1, event: { id: 'x' }, rules: {}, state: 'open', kind: 'debate' },
    { schema_version: 2, panel_id: 'panel-0002', panel_version: 1, event: { id: 'x' }, rules: {}, state: 'open', kind: 'speech' }] };
  assert.deepEqual(A.roundsOutcome(200, body, { accepted: 'v', kind: 'debate' }), { state: 'error', reason: 'schema' });
  assert.equal(A.roundsOutcome(200, body, { accepted: 'v', kind: 'speech' }).rounds.length, 1);
});

// Why: a meet record made only by its kinds must still expire: it starts its keep time when it is first written.
test('outbox: a meet record from setMeetMine has a keep time', () => {
  const store = { m: new Map(), get(k, d) { return this.m.has(k) ? JSON.parse(this.m.get(k)) : d; }, set(k, v) { this.m.set(k, JSON.stringify(v)); return true; } };
  const o = A.createOutbox({ store, key: 'k', meetsKey: 'k.meets', fetch: async () => ({ status: 200 }), now: () => 7000, deviceToken: () => '', online: () => false, setTimer: () => 0, clearTimer: () => {}, newId: () => 'x' });
  o.setMeetMine(MEET, true);
  assert.equal(store.get('k.meets', {})[MEET].seen, 7000);
});

// Why: a renew call that met a server error or too many calls was not sent.
// The judge must hear that, not that a new link will come.
test('createLinkPage: renew after a server error says the server was not reached', async () => {
  for (const code of [500, 503, 429, 408]) {
    const page = A.createLinkPage({ meetId: MEET, token: 'L'.repeat(40), fetch: (() => { const a = [{ status: 403, body: { error: 'link_invalid' } }, { status: code, body: {} }]; return async () => { const x = a.shift(); return { status: x.status, json: async () => x.body }; }; })() });
    await page.exchange();
    assert.equal(await page.renew(), 'offline', String(code));
  }
});

// Why: the server's last word on a ballot (moved, final, or the other app's kind) must stop every further send of it.
test('sentForGood: moved, final and wrong_kind; not waiting, sent or other refusals', () => {
  assert.deepEqual(['moved', 'final'].map((status) => A.sentForGood({ status })), [true, true]);
  assert.equal(A.sentForGood({ status: 'refused', error: 'wrong_kind' }), true);
  assert.deepEqual([{ status: 'refused', error: 'signin' }, { status: 'waiting' }, { status: 'sent' }, null].map(A.sentForGood), [false, false, false, false]);
});

// Why: the app sweeps its copies once per batch of dropped ballots, not once per ballot.
test('outbox: dropped hears a batch once', async () => {
  const calls = [];
  const store = { m: new Map(), get(k, d) { return this.m.has(k) ? JSON.parse(this.m.get(k)) : d; }, set(k, v) { this.m.set(k, JSON.stringify(v)); return true; } };
  let ids = 0, now = 1000;
  const o = A.createOutbox({ store, key: 'k', meetsKey: 'k.meets', fetch: async () => ({ status: 500 }), now: () => now, deviceToken: () => '', online: () => false, setTimer: () => 0, clearTimer: () => {}, newId: () => 'cb-' + (++ids), dropped: (xs) => calls.push(xs.length) });
  o.setMeetEnd(MEET, 1000);
  o.submit(MEET, ROUND, BALLOT); o.submit(MEET, { ...ROUND, panelId: 'panel-0002' }, BALLOT);
  now = 1000 + A.KEEP_AFTER_MEET_MS; o.expire();
  assert.deepEqual(calls, [2]);
});

// Why: one header of many long device tokens must stay within common server limits.
test('meetsRequest: the device header stays within its size limit', () => {
  const tokens = Array.from({ length: 20 }, (_, i) => String(i).padStart(2, '0') + 'x'.repeat(498));
  const h = A.meetsRequest(tokens).init.headers[A.DEVICE_HEADER];
  assert.ok(h.length <= A.MEETS_HEADER_MAX);
  assert.equal(h.split(',')[0], tokens[0], 'the first (current meet\'s) token goes first');
});

// Why: the outcomes name a dead device token, so the client can drop it.
test('outcomes: 401 device_invalid names a dead device token', () => {
  assert.deepEqual(A.roundsOutcome(401, { error: 'device_invalid' }), { state: 'error', reason: 'device' });
  assert.equal(A.acceptOutcome(401, { error: 'device_invalid' }), 'device');
  assert.equal(A.checkInOutcome(401, { error: 'device_invalid' }), 'device');
  assert.equal(A.checkInOutcome(401, {}), 'signin');
});

// Why: Debate reaches core only through window.TabulaCore.assigned: every named export must be there too.
test('TabulaCore.assigned holds every named export of core/assigned.js', async () => {
  const names = Object.keys(A).filter((k) => k !== 'default').sort();
  const reg = Object.keys(globalThis.TabulaCore.assigned).sort();
  assert.deepEqual(names.filter((n) => !reg.includes(n)), [], 'exported but not in the registry');
  assert.deepEqual(reg.filter((n) => !names.includes(n)), [], 'in the registry but not exported');
});

// Why: a page that may no longer write must not add to the shared push queue (the page that writes now owns it).
test('push queue: a stale page queues nothing', async () => {
  const store = { m: {}, get(k, d) { return k in this.m ? JSON.parse(this.m[k]) : d; }, set(k, v) { this.m[k] = JSON.stringify(v); } };
  let alive = false;
  const q = A.createPushQueue({ store, key: 'k.push', refresh: async () => {}, pushToken: () => null, deviceToken: () => '', sessionMark: () => 'out',
    setTimer: () => 0, clearTimer: () => {}, fetch: async () => ({ status: 204 }), active: () => alive });
  q.changedSession(['meet-0001']);
  assert.equal(store.get('k.push', null), null);
  alive = true;
  q.changedSession(['meet-0001']);
  assert.ok(store.get('k.push', null).queue.length > 0, 'a live page queues');
});

// Why: a ballot of a link must never go without its device token (it would go with the session cookie), even when the send gate lets it through.
test('outbox: a device ballot with no device token waits and is not sent', async () => {
  const saved = new Map(), calls = [];
  const store = { get: (k, d) => (saved.has(k) ? JSON.parse(saved.get(k)) : d), set: (k, v) => { saved.set(k, JSON.stringify(v)); return true; } };
  const outbox = A.createOutbox({ store, key: 'k.outbox', fetch: async (url, init) => { calls.push(url); return { status: 200, json: async () => ({}) }; }, now: () => 1, deviceToken: () => '', online: () => true, random: () => 0.5,
    setTimer: () => 0, clearTimer: () => {}, newId: () => 'cb-0001', canSend: () => true });
  outbox.submit(MEET, ROUND, BALLOT, 'device:' + MEET + ':tabc'); await settle(); await settle();
  assert.deepEqual([calls.length, Object.values(outbox.items())[0].status], [0, 'waiting']);
  outbox.submit(MEET, ROUND, BALLOT, 'in:a1:0123456789abcdef'); await settle(); await settle(); // an account's goes with the session
  assert.equal(calls.length, 1);
});

// Why: the apps end "Check it before you send." only when a submit left a ballot that will go.
test('queued: waiting, sending or held; not refused, final, moved or none', () => {
  assert.deepEqual(['waiting', 'sending', 'held', 'refused', 'final', 'moved', 'sent'].map((status) => A.queued({ status })), [true, true, true, false, false, false, false]);
  assert.equal(A.queued(null), false);
});

// Why: after 409 panel_changed, the refused version and codes must not go again unless the round copy came from a list whose call went out after the refusal (the organiser may have put the same codes back); other codes go at once.
// CHANGED: the release is the round copy's list number (listSeq, from the meet's count) against the refusal's number,
// not a mark on the item made by a reopen call with a time. Old assertions: reopened(MEET, panel, undefined, time).
test('outbox: after panel_changed the refused codes go only from a newer list; other codes go at once', async () => {
  let n = 0;
  const r = rig(() => (++n === 1 ? { status: 409, body: { error: 'panel_changed' } } : { status: 200, body: { state: 'submitted' } }));
  const listed = r.outbox.nextSeq(MEET); // the list the round copy came from, before the refusal
  const round = { ...ROUND, codes: ['A12'], listSeq: listed };
  r.outbox.submit(MEET, round, BALLOT); await settle(); await settle();
  const refusedSeq = Object.values(r.outbox.items())[0].refusedSeq;
  assert.ok(refusedSeq > listed);
  r.outbox.submit(MEET, round, { ...BALLOT, rfd: 'Edited.' }); await settle(); await settle();
  assert.equal(r.calls.length, 1, 'nothing from the older list');
  const newer = r.outbox.nextSeq(MEET);
  r.outbox.submit(MEET, { ...round, listSeq: newer }, BALLOT); await settle(); await settle();
  const it = Object.values(r.outbox.items())[0];
  assert.deepEqual([r.calls.length, r.calls[1].body.rev, it.status, 'refusedSeq' in it], [2, 2, 'sent', false]);
});

// Why: a held ballot whose round the organiser changed must go with the new panel version after the release, not the old one (a wrongful 409).
test('outbox: a held ballot takes the new panel version on submit', async () => {
  const r = rig(() => ({ status: 403, body: { error: 'not_available', scope: 'device' } }));
  r.outbox.submit(MEET, ROUND, BALLOT); await settle(); await settle();
  assert.equal(Object.values(r.outbox.items())[0].status, 'held');
  r.outbox.submit(MEET, { ...ROUND, panelVersion: ROUND.panelVersion + 1 }, BALLOT);
  const it = Object.values(r.outbox.items())[0];
  assert.deepEqual([it.status, it.panelVersion, it.rev], ['held', ROUND.panelVersion + 1, 2]);
});

// Why: a round opened again while its rev is still out (offline or retrying) took the organiser's new codes: the 409 that comes after must not hold them, while the refused codes stay held.
// CHANGED: the outbox compares with the refused version and codes; it no longer keeps a mark made while the rev was
// out. Old assertion: after reopened() while waiting and a late 409, the same ballot went as rev 2.
test('outbox: a late 409 refuses only the version and codes it was for; the new codes go', async () => {
  let n = 0;
  const r = rig(() => (++n === 1 ? 'offline' : n === 2 ? { status: 409, body: { error: 'panel_changed' } } : { status: 200, body: { state: 'submitted' } }));
  r.outbox.submit(MEET, { ...ROUND, codes: ['A12'] }, BALLOT); await settle(); await settle();
  await r.tick(60_000); await settle();
  assert.deepEqual([Object.values(r.outbox.items())[0].status, r.calls.length], ['refused', 2]);
  r.outbox.submit(MEET, { ...ROUND, codes: ['A12'] }, BALLOT); await settle(); await settle();
  assert.equal(r.calls.length, 2, 'the refused codes are held');
  r.outbox.submit(MEET, { ...ROUND, codes: ['C40'] }, { ...BALLOT, codes: ['C40'] }); await settle(); await settle();
  assert.deepEqual([r.calls.length, r.calls[2].body.rev, Object.values(r.outbox.items())[0].status], [3, 2, 'sent']);
});

// Why: an edit of the rest made while a rev is out must not send the refused codes after that rev's 409.
test('outbox: a fix with the same codes made while the rev was out is refused with it', async () => {
  const saved = new Map(), calls = [];
  let release;
  const store = { get: (k, d) => (saved.has(k) ? JSON.parse(saved.get(k)) : d), set: (k, v) => { saved.set(k, JSON.stringify(v)); return true; } };
  const outbox = A.createOutbox({ store, key: 'k.outbox', now: () => 5, deviceToken: () => 'tok', online: () => true, random: () => 0.5,
    setTimer: () => 0, clearTimer: () => {}, newId: () => 'cb-0001',
    fetch: (url, init) => { calls.push(JSON.parse(init.body)); return calls.length === 1 ? new Promise((res) => { release = () => res({ status: 409, json: async () => ({ error: 'panel_changed' }) }); }) : Promise.resolve({ status: 200, json: async () => ({}) }); } });
  const round = { ...ROUND, codes: ['A12'] };
  outbox.submit(MEET, round, BALLOT); await settle();
  outbox.submit(MEET, round, { ...BALLOT, rfd: 'Edited while out.' }); await settle(); // rev 2, the same codes
  release(); await settle(); await settle(); await settle();
  const it = Object.values(outbox.items())[0];
  assert.deepEqual([calls.length, it.status, it.error, it.rev], [1, 'refused', 'panel_changed', 2]);
  outbox.submit(MEET, { ...round, codes: ['C40'] }, { ...BALLOT, codes: ['C40'] }); await settle(); await settle();
  assert.deepEqual([calls.length, calls[1].rev], [2, 3], 'new codes go as the next rev');
});

// Why: "Check it before you send." must never cover the server's own text (a held ballot's gated text, a sign-in line, a refusal not yet opened again, a final answer).
test('changedLineShows: only with no ballot, one that goes or went, or a refusal opened again', () => {
  const at = (o) => A.changedLineShows(o);
  assert.deepEqual([at(null), at({ status: 'waiting' }), at({ status: 'sending' }), at({ status: 'sent' })], [true, true, true, true]);
  assert.deepEqual([at({ status: 'held', error: 'not_available' }), at({ status: 'refused', error: 'signin' }), at({ status: 'refused', error: 'panel_changed' }), at({ status: 'final' }), at({ status: 'moved' })], [false, false, false, false, false]);
  // assert.equal(at({ status: 'refused', error: 'panel_changed', reopened: true }), true); // CHANGED: a round copy from a list called after the refusal (listSeq)
  assert.equal(A.changedLineShows({ status: 'refused', error: 'panel_changed', refusedSeq: 5 }, 6), true);
  assert.equal(A.changedLineShows({ status: 'refused', error: 'panel_changed', refusedSeq: 5 }, 4), false, 'a list called before the refusal');
});

// Why: the meet's count orders list calls and refusals on the device with no clock (a clock set back cannot defeat it), and the line tells the judge to check, not to open again, only for a round copy from a newer list.
// CHANGED: the count replaced the open time on the item. Old test: "the list time of an open only moves forward".
test('outbox: the meet count only goes up and is shared; itemLine for a copy from a newer list', async () => {
  const r = rig(() => ({ status: 409, body: { error: 'panel_changed' } }));
  const a = r.outbox.nextSeq(MEET), b = r.outbox.nextSeq(MEET);
  assert.ok(b > a);
  const again = A.createOutbox({ store: { get: (k, d) => (r.saved.has(k) ? JSON.parse(r.saved.get(k)) : d), set: (k, v) => r.saved.set(k, JSON.stringify(v)) }, key: 'k.outbox', meetsKey: 'k.meets', fetch: async () => ({ status: 204, json: async () => ({}) }), now: () => 1, deviceToken: () => '', online: () => false, random: () => 0.5, setTimer: () => 0, clearTimer: () => {}, newId: () => 'x' });
  assert.equal(again.nextSeq(MEET), b + 1, 'another page of the device continues the same count');
  r.outbox.submit(MEET, { ...ROUND, codes: ['A12'], listSeq: b }, BALLOT); await settle(); await settle();
  const it = Object.values(r.outbox.items())[0];
  assert.deepEqual([A.itemLine(it, b), A.itemLine(it, it.refusedSeq + 1)], [A.TEXT.panelChanged, A.TEXT.roundChanged]);
});

// Why: two pages may take one number at once, so a list with the refusal's own number must not release it; a refusal from before the count existed counts as number 0.
test('outbox: an equal number does not release; a refusal with no number counts as 0', async () => {
  const r = rig(() => ({ status: 409, body: { error: 'panel_changed' } }));
  r.outbox.submit(MEET, { ...ROUND, codes: ['A12'], listSeq: null }, BALLOT); await settle(); await settle();
  const it = Object.values(r.outbox.items())[0];
  r.outbox.submit(MEET, { ...ROUND, codes: ['A12'], listSeq: it.refusedSeq }, BALLOT); await settle(); await settle();
  assert.equal(r.calls.length, 1, 'the same number does not release');
  assert.equal(A.itemLine({ status: 'refused', error: 'panel_changed', refusedVersion: 3, refusedCodes: ['A12'] }, 1), A.TEXT.roundChanged, 'no number: refused at 0');
  assert.equal(A.itemLine({ status: 'refused', error: 'panel_changed', refusedVersion: 3, refusedCodes: ['A12'] }, null), A.TEXT.panelChanged);
});

// Why: with storage full the meet record cannot be written, and the count must still go up on this page, or a refused ballot could never be released.
test('outbox: the count still goes up on this page when its write fails', () => {
  const saved = new Map();
  const store = { get: (k, d) => (saved.has(k) ? JSON.parse(saved.get(k)) : d), set: (k, v) => { if (k === 'k.meets') return false; saved.set(k, JSON.stringify(v)); return true; } };
  const outbox = A.createOutbox({ store, key: 'k.outbox', meetsKey: 'k.meets', fetch: async () => ({ status: 200, json: async () => ({}) }), now: () => 1, deviceToken: () => '', online: () => false, random: () => 0.5, setTimer: () => 0, clearTimer: () => {}, newId: () => 'x' });
  assert.deepEqual([outbox.nextSeq(MEET), outbox.nextSeq(MEET), outbox.nextSeq(MEET)], [1, 2, 3]);
});

// Why: after a reload with failed meet-record writes, the count must not start below a refusal stored in the outbox, or that ballot would wait for many list loads.
test('outbox: the count never starts below a stored refusal of the meet', async () => {
  const r = rig(() => ({ status: 409, body: { error: 'panel_changed' } }));
  r.outbox.submit(MEET, { ...ROUND, codes: ['A12'], listSeq: null }, BALLOT); await settle(); await settle();
  const refusedSeq = Object.values(r.outbox.items())[0].refusedSeq;
  r.saved.delete('k.meets'); // the meet record was lost (failed writes), the outbox kept
  const again = A.createOutbox({ store: { get: (k, d) => (r.saved.has(k) ? JSON.parse(r.saved.get(k)) : d), set: (k, v) => { r.saved.set(k, JSON.stringify(v)); return true; } }, key: 'k.outbox', meetsKey: 'k.meets', fetch: async () => ({ status: 200, json: async () => ({}) }), now: () => 1, deviceToken: () => '', online: () => false, random: () => 0.5, setTimer: () => 0, clearTimer: () => {}, newId: () => 'x' });
  assert.equal(again.nextSeq(MEET), refusedSeq + 1);
});

// Why: the retire item must keep the old push token until the server took it; 400 and 422 (the same call always fails) and 404 and 410 (the endpoint is gone) end it, any other refusal backs off and tries again.
test('push queue: a retire item goes on 400, 404, 410 or 422 and stays on other refusals', async () => {
  for (const [status, stays] of [[400, false], [401, true], [403, true], [404, false], [408, true], [410, false], [422, false], [429, true], [500, true]]) {
    const { q, env, store } = pushRig(() => status);
    env.push = 'P2';
    q.checkToken([], { signedIn: false }); // the token changed: retire the old one
    store.m['k.push'] = JSON.stringify({ queue: [{ id: 1, kind: 'retire', token: 'https://push.example/P1' }], last: 'https://push.example/P1', registered: {}, n: 1 });
    await q.flush(); await settle();
    assert.equal(q.state().queue.some((x) => x.kind === 'retire'), stays, status + (stays ? ': kept' : ': dropped'));
  }
});

// Why: a retire item that keeps getting refused must never stop the meet-free and per-meet calls behind it, nor be sent twice in one run, nor keep the worker record "pending".
test('push queue: a refused retire item stays without stopping the other calls', async () => {
  const store = { m: {}, get(k, d) { return k in this.m ? JSON.parse(this.m[k]) : d; }, set(k, v) { this.m[k] = JSON.stringify(v); } };
  const calls = [], pend = [];
  const q = A.createPushQueue({ store, key: 'k.push', refresh: async () => {}, pushToken: () => sub('P2'), deviceToken: () => 'D1'.padEnd(20, 'x'), sessionMark: () => 'out',
    setTimer: () => 0, clearTimer: () => {}, changed: (p) => pend.push(p),
    fetch: async (url, init) => { const b = JSON.parse(init.body); calls.push(b.retire ? 'retire' : url); return { status: b.retire ? 403 : 204 }; } });
  store.m['k.push'] = JSON.stringify({ queue: [{ id: 1, kind: 'retire', token: 'https://push.example/P1' }], last: '', registered: {}, n: 1 });
  q.changedSession(['meet-0001']); await settle(); await settle();
  assert.deepEqual(calls, ['retire', '/api/v1/meets/push', '/api/v1/meets/meet-0001/push'], 'the retire once, then the others');
  assert.deepEqual(q.state().queue.map((x) => x.kind), ['retire'], 'the retire item stays');
  assert.equal(q.pending(), false, 'a waiting retire is not a waiting registration');
  assert.equal(pend.at(-1), false);
});

// Why: with no answer or a server error to a retire, the run stops (the next try comes later), as for any other call.
test('push queue: no answer to a retire stops the run', async () => {
  const store = { m: {}, get(k, d) { return k in this.m ? JSON.parse(this.m[k]) : d; }, set(k, v) { this.m[k] = JSON.stringify(v); } };
  for (const status of [0, 503]) {
    const calls = [];
    const q = A.createPushQueue({ store, key: 'k.push', refresh: async () => {}, pushToken: () => sub('P2'), deviceToken: () => '', sessionMark: () => 'out',
      setTimer: () => 0, clearTimer: () => {}, fetch: async (url, init) => { const b = JSON.parse(init.body); calls.push(b.retire ? 'retire' : url); return { status: b.retire ? status : 204 }; } });
    store.m['k.push'] = JSON.stringify({ queue: [{ id: 1, kind: 'retire', token: 'https://push.example/P1' }, { id: 2, kind: 'free' }], last: '', registered: {}, n: 2 });
    await q.flush(); await settle();
    assert.deepEqual(calls, ['retire'], String(status));
  }
});

// Why: a refused retire must keep its backoff when another retire goes in the same run, and only an answer (not "offline") starts its 30 days; with no push token, no session check runs for it.
test('push queue: retire backoff, the 30-day start and no session check without a token', async () => {
  const store = { m: {}, get(k, d) { return k in this.m ? JSON.parse(this.m[k]) : d; }, set(k, v) { this.m[k] = JSON.stringify(v); } };
  const delays = []; let refreshes = 0;
  const answer = { 'https://push.example/P1': 403, 'https://push.example/P0': 204 };
  const q = A.createPushQueue({ store, key: 'k.push', refresh: async () => { refreshes++; }, pushToken: () => null, deviceToken: () => '', sessionMark: () => 'out',
    setTimer: (fn, ms) => { delays.push(ms); return delays.length; }, clearTimer: () => {},
    fetch: async (url, init) => ({ status: answer[JSON.parse(init.body).push_token.endpoint] }) });
  store.m['k.push'] = JSON.stringify({ queue: [{ id: 1, kind: 'retire', token: 'https://push.example/P1' }, { id: 2, kind: 'retire', token: 'https://push.example/P0' }], last: '', registered: {}, n: 2 });
  await q.flush(); await settle();
  assert.deepEqual(q.state().queue.map((x) => x.token), ['https://push.example/P1']);
  assert.equal(delays.length, 1, 'a timer for the refused retire');
  assert.equal(refreshes, 0, 'no session check: no push token here');
  answer['https://push.example/P1'] = 0;
  store.m['k.push'] = JSON.stringify({ queue: [{ id: 3, kind: 'retire', token: 'https://push.example/P1' }], last: '', registered: {}, n: 3 });
  await q.flush(); await settle();
  assert.equal(q.state().queue[0].refusedAt, undefined, 'no answer: the 30 days do not start');
});

// Why: a retire refused for 30 days must end (the old endpoint is long dead by then), counted from its first refusal, which the item keeps.
test('push queue: a retire refused for 30 days goes', async () => {
  let t = 1_000_000;
  const store = { m: {}, get(k, d) { return k in this.m ? JSON.parse(this.m[k]) : d; }, set(k, v) { this.m[k] = JSON.stringify(v); } };
  const q = A.createPushQueue({ store, key: 'k.push', refresh: async () => {}, pushToken: () => null, deviceToken: () => '', sessionMark: () => 'out',
    setTimer: () => 0, clearTimer: () => {}, now: () => t, fetch: async () => ({ status: 403 }) });
  store.m['k.push'] = JSON.stringify({ queue: [{ id: 1, kind: 'retire', token: 'https://push.example/P1' }], last: '', registered: {}, n: 1 });
  await q.flush(); await settle();
  assert.equal(q.state().queue[0].refusedAt, 1_000_000);
  t += 29 * 24 * 3600 * 1000; await q.flush(); await settle();
  assert.equal(q.state().queue.length, 1, 'kept within 30 days');
  t += 2 * 24 * 3600 * 1000; await q.flush(); await settle();
  assert.deepEqual(q.state().queue, [], 'gone after 30 days');
});

// Why: with no push token here, a refused retire must still be tried again (it carries its own token), not wait behind a meet-free call that cannot go.
test('push queue: with no push token, a refused retire is still sent again', async () => {
  const store = { m: {}, get(k, d) { return k in this.m ? JSON.parse(this.m[k]) : d; }, set(k, v) { this.m[k] = JSON.stringify(v); } };
  let n = 0;
  const q = A.createPushQueue({ store, key: 'k.push', refresh: async () => {}, pushToken: () => null, deviceToken: () => '', sessionMark: () => 'out',
    setTimer: () => 0, clearTimer: () => {}, fetch: async () => { n++; return { status: 403 }; } });
  store.m['k.push'] = JSON.stringify({ queue: [{ id: 1, kind: 'retire', token: 'https://push.example/P1' }, { id: 2, kind: 'free' }], last: '', registered: {}, n: 2 });
  await q.flush(); await settle(); await q.flush(); await settle();
  assert.equal(n, 2);
});

// Why: a refused retire keeps its own backoff, so another call's success does not make it retry at once.
test('push queue: a refused retire keeps backing off after another call goes', async () => {
  const store = { m: {}, get(k, d) { return k in this.m ? JSON.parse(this.m[k]) : d; }, set(k, v) { this.m[k] = JSON.stringify(v); } };
  const delays = [];
  const q = A.createPushQueue({ store, key: 'k.push', refresh: async () => {}, pushToken: () => sub('P2'), deviceToken: () => 'D1'.padEnd(20, 'x'), sessionMark: () => 'out',
    setTimer: (fn, ms) => { delays.push(ms); return delays.length; }, clearTimer: () => {},
    fetch: async (url, init) => ({ status: JSON.parse(init.body).retire ? 403 : 204 }) });
  store.m['k.push'] = JSON.stringify({ queue: [{ id: 1, kind: 'retire', token: 'https://push.example/P1' }], last: '', registered: {}, n: 1 });
  q.changedSession([]); await settle(); await settle();
  await q.flush(); await settle();
  assert.ok(delays.length >= 2 && delays.at(-1) > delays[0], 'the delay grows: ' + delays.join(','));
});

// Why: each old endpoint needs its own retire; a refused older one must not stop a newer change from being retired, and the number kept is bounded.
test('push queue: one retire item per old endpoint, at most four', () => {
  const { q, store } = pushRig();
  store.m['k.push'] = JSON.stringify({ queue: [], last: '', registered: {}, n: 0 });
  for (const n of [1, 2, 2, 3, 4, 5]) q.add({ kind: 'retire', token: 'https://push.example/P' + n });
  assert.deepEqual(q.state().queue.map((x) => x.token), ['https://push.example/P5', 'https://push.example/P4', 'https://push.example/P3', 'https://push.example/P2']);
});

// Why: a per-meet call that may no longer go must be dropped even while per-meet calls are held, or it waits for nothing and keeps the record "pending".
test('push queue: while held, a per-meet call that may not go is still dropped', async () => {
  const store = { m: {}, get(k, d) { return k in this.m ? JSON.parse(this.m[k]) : d; }, set(k, v) { this.m[k] = JSON.stringify(v); } };
  const q = A.createPushQueue({ store, key: 'k.push', refresh: async () => {}, pushToken: () => sub('P1'), deviceToken: () => 'D1'.padEnd(20, 'x'), sessionMark: () => 'out',
    setTimer: () => 0, clearTimer: () => {}, holdMeets: () => true, canSend: () => false, fetch: async () => ({ status: 204 }) });
  q.meets(['meet-0001']); await settle(); await settle();
  assert.deepEqual(q.state().queue, []);
});

// Why: while a push token is not yet key-checked, per-meet calls wait; the meet-free and retire calls still go.
test('push queue: holdMeets keeps per-meet calls waiting, not the meet-free call', async () => {
  let hold = true;
  const store = { m: {}, get(k, d) { return k in this.m ? JSON.parse(this.m[k]) : d; }, set(k, v) { this.m[k] = JSON.stringify(v); } };
  const calls = [];
  const q = A.createPushQueue({ store, key: 'k.push', refresh: async () => {}, pushToken: () => sub('P1'), deviceToken: () => 'D1'.padEnd(20, 'x'), sessionMark: () => 'out',
    setTimer: () => 0, clearTimer: () => {}, holdMeets: () => hold, fetch: async (url) => { calls.push(url); return { status: 204 }; } });
  q.changedSession(['meet-0001']); await settle(); await settle();
  assert.deepEqual(calls, ['/api/v1/meets/push']);
  hold = false; await q.flush(); await settle();
  assert.deepEqual(calls, ['/api/v1/meets/push', '/api/v1/meets/meet-0001/push']);
});

// ---------- the other app ----------
const PASS = 'P'.repeat(43);

// Why: this link leaves the app with a one-time key in it. A link to any other site, another meet, or with the key in a
// query string would hand that key to somebody else, so only the exact form opens.
test('handoffLink: only https, the other app of the same site, the root page, and this meet', () => {
  const at = (hostname, kind = 'speech') => ({ kind, meetId: 'meet-0001', hostname });
  const good = (site) => 'https://' + site + '/#/meet/meet-0001/link/' + PASS;
  assert.equal(A.handoffLink(good('events.tabulaspeech.com'), at('debate.tabulaspeech.com')), good('events.tabulaspeech.com'));
  assert.equal(A.handoffLink(good('debate.tabulaspeech.com'), at('events.tabulaspeech.com', 'debate')), good('debate.tabulaspeech.com'));
  assert.equal(A.handoffLink(good('events.tabulaspeech.dev'), at('debate.tabulaspeech.dev')), good('events.tabulaspeech.dev'));
  assert.equal(A.handoffLink(good('debate.tabulaspeech.dev'), at('events.tabulaspeech.dev', 'debate')), good('debate.tabulaspeech.dev'));
  assert.equal(A.handoffLink(good('localhost:8443'), at('localhost')), good('localhost:8443'), 'a copy on this computer: the same computer, any port');
  const live = at('debate.tabulaspeech.com');
  for (const bad of [
    good('events.tabulaspeech.dev'), good('debate.tabulaspeech.com'), good('events.tabulaspeech.com.example'), good('events.tabulaspeech.com:8443'), good('localhost'),
    good('events.tabulaspeech.com').replace('https:', 'http:'), 'javascript:alert(1)//' + good('events.tabulaspeech.com'),
    'https://events.tabulaspeech.com@example.com/#/meet/meet-0001/link/' + PASS, 'https://a:b@events.tabulaspeech.com/#/meet/meet-0001/link/' + PASS,
    'https://events.tabulaspeech.com/?link=' + PASS + '#/meet/meet-0001/link/' + PASS, 'https://events.tabulaspeech.com/other#/meet/meet-0001/link/' + PASS,
    'https://events.tabulaspeech.com/#/meet/meet-0002/link/' + PASS, 'https://events.tabulaspeech.com/#/meet/meet-0001', 'https://events.tabulaspeech.com/#/round/x',
    '#/meet/meet-0001/link/' + PASS, '', null, undefined, 7, { href: good('events.tabulaspeech.com') },
  ]) assert.equal(A.handoffLink(bad, live), '', String(bad));
  assert.equal(A.handoffLink(good('events.tabulaspeech.com'), at('unknown.example')), '', 'a page on an unknown site opens nothing');
});

// Why: a judge with an account goes to the other app with no key; the address must be fixed text for a known site only.
test('otherAppMeet: the meet in the other app of the same site, or nothing', () => {
  assert.equal(A.otherAppMeet({ kind: 'speech', meetId: 'meet-0001', hostname: 'debate.tabulaspeech.com' }), 'https://events.tabulaspeech.com/#/meet/meet-0001');
  assert.equal(A.otherAppMeet({ kind: 'debate', meetId: 'meet-0001', hostname: 'events.tabulaspeech.dev' }), 'https://debate.tabulaspeech.dev/#/meet/meet-0001');
  assert.equal(A.otherAppMeet({ kind: 'debate', meetId: 'meet-0001', hostname: 'unknown.example' }), '');
  assert.equal(A.otherAppMeet({ kind: 'debate', meetId: 'a/b', hostname: 'events.tabulaspeech.dev' }), '');
});

// Why: a judge with a round in the other app read "no round yet" and stopped. The block must say where the round is, and
// must not show in a meet that has only this app's kind.
test('otherApp: what the block says for each mix of rounds', () => {
  const o = (x) => A.otherApp({ own: 'debate', kinds: ['debate', 'speech'], ...x });
  assert.deepEqual([o({ mine: 1, others: 1 }).line, o({ mine: 1, others: 1 }).first], ['You also have a round in Speech Events.', false]);
  assert.deepEqual([o({ others: 1 }).line, o({ others: 1 }).first, o({ others: 1 }).button], ['You have a round in Speech Events.', true, 'Open Speech Events']);
  assert.equal(o({ mine: 1, others: 2 }).line, 'You also have 2 rounds in Speech Events.');
  assert.deepEqual([o({}).line, o({}).first], ['The speech rounds of this meet show in Speech Events.', false], 'no round yet: that line stays, and this one follows');
  assert.equal(o({ kinds: null, others: 1 }).kind, 'speech', 'a server that does not say the kinds');
  assert.deepEqual([o({ done: 1 }).line, o({ done: 1 }).first], ['The speech rounds of this meet show in Speech Events.', true], 'only finished rounds there: "no round yet" would be untrue');
  assert.equal(o({ kinds: ['debate'] }), null); assert.equal(o({ kinds: null }), null);
  assert.equal(A.otherApp({ own: 'speech', kinds: ['debate'], others: 1 }).button, 'Open Tabula Debate');
  assert.equal(o({ others: 1 }).waiting, ''); assert.match(o({ others: 1, waiting: true }).waiting, /^A ballot still waits to be sent here\./);
});

// Why: a judge in a hurry must read what to do next. Each refusal has its own words, and none shows a code of the server.
test('handoffOutcome: each answer has its own plain words', () => {
  const say = (status, error, more) => A.handoffOutcome(status, { error, ...more }, 'Speech Events');
  const texts = [say(400, 'bad_kind'), say(401, 'link_invalid'), say(401, 'other'), say(403, 'account_cannot_judge'), say(403, 'origin_refused'), say(404, 'not_found'),
    say(409, 'meet_closed'), say(409, 'no_other_app'), say(429), say(503, 'unavailable'), say(0)].map((x) => x.text);
  assert.equal(new Set(texts).size, texts.length);
  for (const t of texts) { assert.match(t, /^[A-Z].*\.$/); assert.doesNotMatch(t, /_|\d{3}/); }
  assert.equal(say(403, 'account_cannot_judge', { message: 'Placeholder refusal.' }).text, 'Placeholder refusal.');
  assert.deepEqual(say(401, 'device_invalid'), { device: true });
  assert.deepEqual(say(403, 'not_available', { text: 'Placeholder gate.' }), { gated: true, text: 'Placeholder gate.' });
  assert.deepEqual(A.handoffOutcome(201, { link: 'x' }, 'Speech Events'), { link: 'x' });
  assert.deepEqual(A.handoffOutcome(201, null, 'Speech Events'), { link: null });
});

// Why: the list said "You also have a round in Tabula Debate" for a round that was locked and needed nothing more.
test('roundsOutcome: a locked round of the other kind does not count as one that still needs the judge', () => {
  const round = (kind, id, state) => ({ kind, panel_id: id, panel_version: 1, round: 'Round 1', event: { id: kind === 'speech' ? 'hi' : 'ld', name: 'Event' }, rules: {}, state, speakers: [{ code: 'A12', order: 1 }], sides: { aff: { code: 'AB12' }, neg: { code: 'CD34' } } });
  const out = (rounds) => A.roundsOutcome(200, { schema_version: A.SCHEMA_VERSION, statement: { version: 'v', text: 'Placeholder statement.' }, kinds: ['speech', 'debate'], rounds }, { accepted: 'v', kind: 'speech', fallback: { min: 1, max: 100, step: 1 } });
  const both = out([round('debate', 'panel-0001', 'locked'), round('debate', 'panel-0002', 'open')]);
  assert.deepEqual([both.others, both.othersOpen], [2, 1]);
  assert.equal(out([round('debate', 'panel-0001', 'confirmed')]).othersOpen, 0);
  const one = out([round('debate', 'panel-0001', 'locked')]);
  assert.deepEqual([one.others, one.othersOpen], [1, 0], 'others still says that this is no gated answer');
});

// Why: some clock styles end in "p.m."; a second full stop would look like a fault.
test('receiptText: one full stop, also after a time that ends in one', (t) => {
  t.mock.method(Date.prototype, 'toLocaleTimeString', () => '7:23 p.m.');
  assert.equal(A.receiptText(Date.now()), 'Received at 7:23 p.m.');
});

// Why: "Open it again from My rounds" was wrong for a round that My rounds does not hold; the line must be true, also for
// a copy that was opened again after the refusal.
test('itemLine: a refused round that the last list left out says so, and "Check it before you send" does not show', () => {
  const it = { status: 'refused', error: 'panel_changed', refusedSeq: 1, unlisted: true };
  assert.equal(A.itemLine(it, null), 'This round is not on your list now. Ask the organizer.');
  assert.equal(A.itemLine(it, 5), 'This round is not on your list now. Ask the organizer.');
  assert.equal(A.changedLineShows(it, 5), false);
  assert.equal(A.changedLineShows({ ...it, unlisted: false }, 5), true);
});

// Why: beside the button a judge who was signed in read "You are not signed in"; the line must say that the ballot is
// safe and what to do. A ballot the organiser has must not read as not sent.
test('itemLine: a ballot the sign-in stopped is saved here and not sent yet, unless the organizer has this very ballot', () => {
  const it = { status: 'refused', error: 'signin', rev: 2 };
  const words = 'Not sent yet. It is saved on this device. Press the button again. If that does not work, sign in again or ask the organizer for a new link.';
  assert.equal(A.itemLine(it), words);
  assert.equal(A.itemLine({ ...it, receipt: { at: 1000, rev: 1 } }), words);
  assert.equal(A.itemLine({ ...it, receipt: { at: 1000, rev: 2 } }), A.receiptText(1000));
});

// Why: the server must know whose ballot it gets, to refuse it when the session is another account's. A link's ballot
// belongs to the device: its owner is a hash of its token, and stays here.
test('ballotRequest: the owner goes with an account\'s ballot, never with a device\'s', () => {
  const it = { meetId: 'meet-0001', id: 'cb-0001', rev: 1, panelId: 'p-0001', panelVersion: 1, schemaVersion: 2, payload: {} };
  const owner = (o) => JSON.parse(A.ballotRequest({ ...it, owner: o }, '').init.body).owner;
  assert.equal(owner('in:a1:mark-of-ana'), 'in:a1:mark-of-ana');
  for (const o of ['device:abc', 'in:u1', undefined, null]) assert.equal(owner(o), undefined);
});

// Why: the server makes the same owner from the account mark it holds. If the two sides differ by one digit, every
// ballot of an account is refused. These values are in the server's tests too.
test('the owner mark: fixed values, the same on the server', () => {
  assert.equal(A.MARK_ACCOUNT + A.shortHash('acct-mark-example-0001'), 'in:a1:44ce3829dcb7bc05');
  assert.equal(A.MARK_ACCOUNT + A.shortHash('Zz-_09azAZ'), 'in:a1:60d6ecc68f02162a');
  assert.equal(A.sessionMarkOf({ account_mark: 'acct-mark-example-0001' }), 'in:a1:44ce3829dcb7bc05');
  assert.equal(A.sessionMarkOf({ account_mark: 'Zz-_09azAZ' }), A.MARK_UNKNOWN, 'under 16 characters: not a mark the app takes');
});

// An outbox with stored ballots, one per [panel, fields]. answer(panel id) -> a status, or 0 for no answer. sent: the
// panels in the order they went. timers: { ms, fn } as they were set.
function storedRig(list, answer = () => 200) {
  const s = { now: 1_000_000, sent: [], timers: [], after: null };
  const saved = new Map([['k.outbox', JSON.stringify(Object.fromEntries(list.map(([panelId, more]) => ['cb-' + panelId, { id: 'cb-' + panelId, meetId: MEET, ...ROUND, panelId, rev: 1, payload: BALLOT, status: 'waiting', tries: 0, nextAt: 0, receipt: null, error: '', ...more }])))]]);
  s.saved = saved;
  s.outbox = A.createOutbox({ store: { get: (k, d) => (saved.has(k) ? JSON.parse(saved.get(k)) : d), set: (k, v) => saved.set(k, JSON.stringify(v)) }, key: 'k.outbox', now: () => s.now, deviceToken: () => 'tok', online: () => true,
    random: () => 0.5, setTimer: (fn, ms) => { s.timers.push({ ms, fn }); return s.timers.length; }, clearTimer: () => {}, newId: () => 'x',
    fetch: async (url, init) => { const id = JSON.parse(init.body).panel_id; s.sent.push(id); if (s.during) await s.during(id); const st = answer(id); if (!st) throw new Error('timeout'); return { status: st, json: async () => ({}) }; } });
  s.of = (panelId) => s.outbox.items()['cb-' + panelId];
  return s;
}
const HANGING = ['h-1', 'h-2', 'h-3', 'h-4', 'h-5'];

// Why: the order is by the longest wait, not by the fewest failures. By failures, a good ballot that failed often while
// the server was away came after every ballot that hangs, again and again.
test('outbox: the ballot due longest goes first, also with more failed tries than the others', async () => {
  const s = storedRig([...HANGING.map((id) => [id, { tries: 1, nextAt: 900_000 }]), ['good', { tries: 9, nextAt: 800_000 }]], (id) => (id === 'good' ? 200 : 0));
  await s.outbox.flush();
  assert.equal(s.sent[0], 'good');
});

// Why: a ballot that hangs is often the one on its way when the judge reloads. It must not go first after each reload.
test('outbox: a ballot left "sending" goes after the others that are due', async () => {
  const s = storedRig([['left', { status: 'sending', tries: 3 }], ['good', { nextAt: 900_000 }]], (id) => (id === 'good' ? 200 : 0));
  await s.outbox.flush();
  assert.deepEqual(s.sent, ['good', 'left']);
});

// Why: damaged storage. A time that is no number set a timer of 0 ms again and again; a time far away (a clock set back)
// kept the ballot for that long.
test('outbox: a next time or a count of tries that is no usable number: the ballot is due, with a normal wait after', async () => {
  for (const bad of [{ nextAt: null }, { nextAt: 'soon' }, { nextAt: {} }, { nextAt: undefined }, { nextAt: 1e15 }, { tries: null }, { tries: 'x' }, { tries: -5 }, { tries: 1.5 }]) {
    const s = storedRig([['p-1', bad]], () => 503);
    await s.outbox.flush();
    assert.deepEqual([s.sent.length, s.of('p-1').tries, s.of('p-1').nextAt], [1, 1, s.now + A.retryDelay(1, () => 0.5)], JSON.stringify(bad));
    assert.ok(s.timers.every((x) => x.ms >= 1000), JSON.stringify(s.timers.map((x) => x.ms)));
  }
  const s = storedRig([['p-1', { tries: 5, nextAt: 1_300_000 }]]);
  await s.outbox.flush();
  assert.deepEqual([s.sent.length, s.of('p-1').nextAt], [0, 1_300_000], 'a good time stays');
});

// Why: the network comes back while a send is out. The ballots that wait for their next try must go now, not minutes later,
// whether that send gets an answer or not.
test('outbox: online() during a flush sends the others now too', async () => {
  for (const status of [200, 0]) {
    const s = storedRig([['p-1', {}], ['p-2', { tries: 7, nextAt: 1_250_000 }], ['p-3', { tries: 7, nextAt: 1_290_000 }]], (id) => (id === 'p-1' ? status : 200));
    s.during = async (id) => { if (id === 'p-1' && s.sent.length === 1) s.outbox.online(); };
    await s.outbox.flush();
    const turns = async () => { for (let i = 0; i < 100; i++) await new Promise((r) => setImmediate(r)); };
    await turns();
    const next = s.timers.at(-1); if (next && next.ms === 0) { next.fn(); await turns(); } // the rest of a flush that ended goes at once
    assert.deepEqual([s.of('p-2').status, s.of('p-3').status], ['sent', 'sent'], 'status ' + status);
    assert.ok(s.sent.length <= 4, s.sent.join());
  }
});

// Why: the two new fields are optional and come from the server. Only a true "free to go" may show (a judge leaves on
// it), and a row the app cannot read must not break the list. A row with no set start still tells the judge to wait.
test('dayFrom: only true is free to go; standby rows with a bad shape are left out; the caps hold', () => {
  for (const body of [null, undefined, {}, { free_to_go: 'true' }, { free_to_go: 1 }, { free_to_go: null, standby: 'x' }, { standby: { length: 1 } }, { standby: [] }]) assert.deepEqual(A.dayFrom(body), { freeToGo: false, standby: [] }, JSON.stringify(body));
  assert.equal(A.dayFrom({ free_to_go: true }).freeToGo, true);
  const at = Date.parse('2026-12-19T19:00:00Z'), good = { name: 'Round 3', starts_at: at, time_zone: 'America/Chicago', note: 'Wait in Room 12.' };
  const bad = [null, 7, 'x', [], {}, { ...good, name: '' }, { ...good, name: '  ' }, { ...good, name: 3 }];
  const out = A.dayFrom({ standby: [...bad, good, { ...good, note: null }, { ...good, note: 5 }, { name: 'Round 4', starts_at: '2026-12-19T13:00:00-06:00', time_zone: 'UTC' }] }).standby;
  assert.deepEqual(out, [{ name: 'Round 3', at, zone: 'America/Chicago', note: 'Wait in Room 12.' }, { name: 'Round 3', at, zone: 'America/Chicago', note: '' }, { name: 'Round 3', at, zone: 'America/Chicago', note: '' }, { name: 'Round 4', at, zone: 'UTC', note: '' }]);
  // No set start, seconds, no offset, no date: the row stays, with no time.
  for (const starts_at of [null, undefined, at / 1000, 0, -at, 1e300, '2026-12-19T19:00:00', '2026-12-19', 'soon', '', {}, true]) assert.deepEqual(A.dayFrom({ standby: [{ ...good, starts_at }] }).standby.map((x) => [x.name, x.at]), [['Round 3', null]], String(starts_at));
  const many = A.dayFrom({ standby: Array.from({ length: 50 }, () => ({ ...good, name: 'n'.repeat(500), note: 'o'.repeat(500) })) }).standby;
  assert.deepEqual([many.length, many[0].name.length, many[0].note.length], [20, 200, 200]);
});

// Why: the judge may be in another zone than the meet (or the device's clock is). The time and the day must be the
// meet's, and the zone must be named when it is not the device's, or the judge comes at the wrong time.
test('zoneTime: the meet\'s time and day; the zone\'s name only when the device shows another time', () => {
  const at = Date.parse('2026-12-19T19:00:00Z'), here = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', H = 3600000;
  const say = (o, z = here) => new Date(at).toLocaleString([], { hour: 'numeric', minute: '2-digit', timeZone: z, ...o });
  assert.equal(A.zoneTime(at, here, at), say({}));
  assert.equal(A.zoneTime(at, here, at - 24 * H), say({ weekday: 'short' }), 'tomorrow');
  assert.equal(A.zoneTime(at, here, at - 6 * 24 * H), say({ weekday: 'short' }), '6 days');
  const date = { weekday: 'short', month: 'short', day: 'numeric' };
  assert.equal(A.zoneTime(at, here, at - 7 * 24 * H), say(date), '7 days: the weekday is today\'s');
  assert.equal(A.zoneTime(at, here, at + 24 * H), say(date), 'yesterday');
  // 19:00 UTC is 4:00 on the next day in Tokyo: at 14:00 UTC it is "tomorrow" there, at 16:00 UTC it is today.
  assert.match(A.zoneTime(at, 'Asia/Tokyo', at - 5 * H), /Sun.*4:00/);
  assert.doesNotMatch(A.zoneTime(at, 'Asia/Tokyo', at - 3 * H), /Sun|Sat/);
  const far = say({}, 'Asia/Tokyo') === say({}) ? 'America/Chicago' : 'Asia/Tokyo';
  assert.equal(A.zoneTime(at, far, at), say({ timeZoneName: 'short' }, far));
  for (const z of ['Mars/Base', '', null, undefined, 5]) assert.equal(A.zoneTime(at, z, at), '', String(z));
  assert.equal(A.zoneTime(null, 'UTC', at), '');
});

// Why: the names and notes are typed by people. They are text, never HTML. A row with no time shows its name and note.
test('dayHtml: every text is escaped; nothing to say is an empty string', () => {
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => '&#' + c.charCodeAt(0) + ';');
  assert.equal(A.dayHtml(A.NO_DAY, esc, 0), '');
  const html = A.dayHtml({ freeToGo: true, standby: [{ name: '<img src=x>', at: null, zone: '', note: '<b>a</b>' }] }, esc, 0);
  assert.ok(html.includes('You are free to go. Thank you for judging.'));
  assert.ok(html.includes('asg-meta">&#60;b&#62;a'), 'no time and no separator');
  assert.ok(!/<img|<b>/.test(html), html);
});

// Why: a screen reader reads a live region again each time its content is set. The list is drawn many times with nothing
// new, and it goes and comes back within one step when it is empty.
test('createDayLines: writes only when the lines change, and one step counts once', async () => {
  let writes = [], html = 'a', el = null;
  const make = () => ({ set innerHTML(v) { writes.push(v); } });
  const draw = A.createDayLines(() => el, () => html), step = () => new Promise((r) => setImmediate(r));
  draw(); await step(); assert.deepEqual(writes, [], 'no element yet');
  el = make(); draw(); await step(); draw(); await step(); assert.deepEqual(writes, ['a']);
  html = ''; draw(); html = 'a'; draw(); await step(); assert.deepEqual(writes, ['a']);
  html = 'b'; draw(); await step(); assert.deepEqual(writes, ['a', 'b']);
  el = make(); draw(); await step(); assert.deepEqual(writes, ['a', 'b', 'b'], 'a new element is filled');
});

// Why: "send now" is for one pass. Asked for a plain flush during a forced one, the outbox must not send a ballot that just
// failed again before its wait.
test('outbox: a plain flush during a forced one does not send a failed ballot again', async () => {
  const s = storedRig([['p-1', { tries: 2, nextAt: 1_250_000 }]], () => 503);
  s.during = async () => { if (s.sent.length < 3) s.outbox.flush(); };
  await s.outbox.online();
  for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r));
  assert.deepEqual(s.sent, ['p-1']);
});

// Why: a tapped notice leaves the screen only when the ballot needs nothing more from the judge.
test('ballotDone: sent or on its way as it stands, or for good; anything else is still open', () => {
  const payload = { a: 1 }, out = { payload: { a: 1 } }, it = (status, more = {}) => ({ status, payload, panelVersion: 2, ...more }), done = (x, o) => A.ballotDone(x, o);
  for (const x of [it('sent'), it('waiting'), it('sending')]) { assert.equal(done(x, out), true, x.status); assert.equal(done(x, { payload: { a: 2 } }), false, 'changed since'); assert.equal(done(x, { err: 'x' }), false); }
  // Old: ballotDone(x, out, 3) is false ('the organiser changed the round'). CHANGED: the version also goes up when only the room or the time changes; the codes in the payload say whether it is the same ballot
  assert.equal(A.ballotDone(it('sent', { payload: { codes: ['A12', 'B07'], ranks: { A12: 1, B07: 2 } } }), { payload: { ranks: { B07: 2, A12: 1 }, codes: ['B07', 'A12'] } }), true, 'another order of the codes alone');
  assert.equal(A.ballotDone(it('sent', { payload: { codes: ['A12'] } }), { payload: { codes: ['C33'] } }), false, 'other codes');
  for (const x of [it('moved'), it('final'), it('refused', { error: 'wrong_kind' })]) assert.equal(done(x, { err: 'x' }), true, x.status);
  for (const x of [null, undefined, it('held'), it('refused', { error: 'signin' }), it('refused', { error: 'panel_changed' })]) assert.equal(done(x, out), false);
});

// Why: the network came back during a send, and the next ballot gets no answer. The ones behind it are still "send now".
test('outbox: a forced second pass that gets no answer leaves the others due now', async () => {
  const s = storedRig([['p-1', {}], ['p-2', { tries: 7, nextAt: 1_250_000 }], ['p-3', { tries: 7, nextAt: 1_290_000 }]], (id) => (id === 'p-2' ? 0 : 200));
  s.during = async (id) => { if (id === 'p-1') s.outbox.online(); };
  await s.outbox.flush();
  assert.deepEqual([s.sent, s.of('p-3').nextAt], [['p-1', 'p-2'], 0]);
});

// Why: a copy whose meet record was gone stayed on the device for ever, because only the record says when a meet is over.
// It now has one last day of its own, from its own dates, and a later sweep never moves it.
test('outbox: a copy with no meet record has its own last day, set once', () => {
  let now = 100 * 86400000; const keep = A.NO_END_KEEP_MS;
  const store = { m: new Map(), get(k, d) { return this.m.has(k) ? JSON.parse(this.m.get(k)) : d; }, set(k, v) { this.m.set(k, JSON.stringify(v)); return true; } };
  const o = A.createOutbox({ store, key: 'k', meetsKey: 'k.meets', fetch: async () => ({ status: 200 }), now: () => now, deviceToken: () => '', online: () => false, random: () => 0.5, setTimer: () => 0, clearTimer: () => {}, newId: () => 'cb-1' });
  const start = now, last = (...dates) => o.withLastDay({}, MEET, dates).lastDay;
  assert.equal(last(start - 50, start - 9, undefined), start - 9 + keep, 'the newest of its own dates');
  assert.equal(last(start + keep), start + keep, 'a date after now (a clock set back since) counts as now');
  assert.equal(last(undefined, 0, NaN), start + keep, 'no dates at all: from the first sweep');
  const x = o.withLastDay({}, MEET, []); now += 10 * 86400000;
  assert.equal(o.withLastDay(x, MEET, [now]), x, 'a later sweep, and newer words, do not move it');
  now = x.lastDay - 1; assert.equal(o.pastLastDay(x, MEET), false);
  now += 1; assert.equal(o.pastLastDay(x, MEET), true);
  assert.equal(o.withLastDay({ lastDay: now + keep + 1 }, MEET, [now]).lastDay, now + keep, 'a day too far away (a wrong clock) is set again');
  o.setMeetSeen(MEET);
  assert.equal(o.pastLastDay(x, MEET), false, 'the record is there again: it decides');
  assert.equal('lastDay' in o.withLastDay(x, MEET, []), false);
  store.set('k.meets', { [MEET]: { seq: 1 } });
  assert.equal(o.pastLastDay(x, MEET), true, 'a record with no date cannot decide');
});

// Why: a ballot that never went out must leave the device like every other copy, also when its meet record is gone.
test('outbox: a ballot not sent, with no meet record, goes 30 days after its last change; one with no date 30 days after the first sweep', () => {
  for (const dated of [true, false]) {
    let now = 100 * 86400000; const start = now;
    const store = { m: new Map(), get(k, d) { return this.m.has(k) ? JSON.parse(this.m.get(k)) : d; }, set(k, v) { this.m.set(k, JSON.stringify(v)); return true; } };
    const o = A.createOutbox({ store, key: 'k', meetsKey: 'k.meets', fetch: async () => ({ status: 200 }), now: () => now, deviceToken: () => '', online: () => false, random: () => 0.5, setTimer: () => 0, clearTimer: () => {}, newId: () => 'cb-1' });
    o.submit(MEET, ROUND, BALLOT);
    now += 86400000; o.submit(MEET, ROUND, { ...BALLOT, rfd: 'A fix.' }); now = start; // the fix was made a day later
    if (!dated) { const all = store.get('k', {}); delete all['cb-1'].madeAt; store.set('k', all); }
    now += 5 * 86400000; o.expire(); now += 5 * 86400000; o.expire();
    const end = start + (dated ? 1 : 5) * 86400000 + A.NO_END_KEEP_MS;
    now = end - 1; o.expire(); assert.equal(Object.keys(o.items()).length, 1);
    now = end; o.expire(); assert.deepEqual(o.items(), {}, 'dated: ' + dated);
  }
});

// Why: the app goes out before the server is ready, and shows My rounds only once the server answers for it. A page in place
// of data is no such answer, and no answer is not a "no".
test('meetsOpen: a list or a refusal of its own is open; an unknown address or a page is not; no answer is not known', () => {
  for (const [status, body, want] of [[200, { meets: [] }, true], [200, { meets: [{ id: 'meet-0001' }], signed_in: true }, true], [401, { error: 'signed_out' }, true], [403, { error: 'not_available' }, true],
    [200, null, false], [200, {}, false], [204, null, false], [404, { error: 'not_found' }, false], [405, null, false], [401, null, false], [403, null, false],
    [0, null, null], [408, null, null], [429, { error: 'slow_down' }, null], [500, null, null], [503, {}, null]]) assert.equal(A.meetsOpen(status, body), want, status + ' ' + JSON.stringify(body));
});
