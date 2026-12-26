// Both apps as built, with assigned rounds on, while the server does not have them yet: each page looks and works as the
// build with the switch off, and asks the server one light question. And the first start of a new version over the saved
// rounds of the one before. Fictional data only.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { build as buildApp } from './build-app.mjs';
import { build as buildEvents } from './build-events.mjs';
import { serve } from './events/tools/serve.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');

const OFF = { ...process.env, ASSIGNED_ROUNDS: 'off' };
const APPS = {
  debate: { build: (out, env) => buildApp(out, undefined, env), ready: (page) => page.waitForFunction(() => typeof R !== 'undefined' && document.readyState === 'complete'), entry: '#asg-pill', open: 'tabula.assignedOpen.v1',
    settings: ['policyJudge.settings.v1', { setupDone: true, tourOffered: true, d2NoteShown: true, aiToolsNote: 'shown' }], message: '#asg-body [role="alert"], #asg-body .warn, .toast' },
  events: { build: (out, env) => buildEvents(out, undefined, env), ready: (page) => page.locator('html[data-ready="true"]').waitFor(), entry: '#nav-meet', open: 'tabulaEvents.assignedOpen.v1',
    settings: null, message: '[data-asg-link-msg], .toast' },
};
let temp, browser; const sites = {};
before(async () => {
  temp = mkdtempSync(join(tmpdir(), 'not-open-')); browser = await chromium.launch();
  for (const app of Object.keys(APPS)) { sites[app] = {}; for (const [k, env] of [['on', process.env], ['off', OFF]]) { const dir = APPS[app].build(join(temp, app + '-' + k), env); sites[app][k] = { dir, ...(await serve(dir)) }; } }
});
after(async () => { await browser?.close(); for (const s of Object.values(sites)) for (const x of Object.values(s)) await x.close(); if (temp) rmSync(temp, { recursive: true, force: true }); });

// The ways a server that does not have assigned rounds answers: it does not know the address, or there is no server behind
// the address and every GET gives a page.
const json = (status, body) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
const PAGE = { status: 200, contentType: 'text/html', body: '<!doctype html><title>Page</title>' };
const PROFILE = { displayName: 'Fictional Judge', paradigm: '', programs: [], account_mark: 'acct-mark-Fictional-Judge' };
const ANSWERS = {
  'an unknown address (404)': (path, method, signedIn) => (path.startsWith('/api/v1/me/') ? (signedIn && path.endsWith('/profile') ? json(200, PROFILE) : json(401, { error: 'signed_out' })) : json(404, { error: 'not_found' })),
  'a page for every address': (path, method) => (method === 'GET' ? PAGE : { status: 405, body: '' }),
};
async function visit(t, app, which, answer, { signedIn = false, workers = 'block' } = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: workers }); t.after(() => context.close());
  const s = APPS[app].settings; if (s) await context.addInitScript(([k, v]) => { if (!localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify(v)); }, s);
  await context.clock.install({ time: new Date() });
  const calls = [], said = [], errors = []; const state = { answer };
  await context.route(/\/api\/v1\//, (route) => { const r = route.request(), path = new URL(r.url()).pathname; calls.push(r.method() + ' ' + path); return route.fulfill(state.answer(path, r.method(), signedIn)); });
  const page = await context.newPage(); page.setDefaultTimeout(10000);
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) said.push(m.text() + ' ' + new URL(m.location().url || 'http://x/').pathname); });
  page.on('pageerror', (e) => errors.push(e.message));
  return { context, page, calls, said, errors, state, url: sites[app][which].url, take: () => ({ calls: calls.splice(0), said: said.splice(0) }) };
}
const minus = (a, b) => { const rest = [...b]; return a.filter((x) => { const i = rest.indexOf(x); if (i >= 0) rest.splice(i, 1); return i < 0; }); };
const ASK = 'GET /api/v1/meets';
const text = (page) => page.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').replace(/\d+:\d\d(:\d\d)?/g, '').trim());

for (const app of Object.keys(APPS)) {
  const A = APPS[app];
  // Why: the app goes out before the server is ready. A judge must see and wait for nothing of a part that is not there yet, and
  // a page must not ask again and again.
  test(app + ': the server has no assigned rounds yet: the page is the one with the switch off, and asks once an hour at most', { timeout: 120000 }, async (t) => {
    for (const [name, answer] of Object.entries(ANSWERS)) for (const signedIn of [false, true]) {
      const what = name + (signedIn ? ', signed in' : ', signed out'), seen = {};
      for (const which of ['off', 'on']) {
        const v = await visit(t, app, which, answer, { signedIn }), step = {}; seen[which] = step;
        const rest = async () => { await A.ready(v.page); await v.page.waitForTimeout(500); };
        await v.page.goto(v.url); await rest(); step.first = { ...v.take(), text: await text(v.page) };
        await v.page.reload(); await rest(); step.again = v.take();
        await v.page.evaluate(() => { dispatchEvent(new Event('online')); document.dispatchEvent(new Event('visibilitychange')); }); await v.page.waitForTimeout(300);
        await v.page.clock.fastForward(20 * 60 * 1000); await v.page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await v.page.waitForTimeout(300); step.events = v.take();
        await v.page.clock.fastForward(45 * 60 * 1000); await v.page.reload(); await rest(); step.later = v.take();
        assert.equal(await v.page.locator(A.entry).count(), 0, what); assert.equal((await text(v.page)).includes('My rounds'), false); assert.deepEqual(v.errors, []);
        step.kept = await v.page.evaluate(() => Object.keys(localStorage).filter((k) => /assigned/i.test(k)).sort());
      }
      const { on, off } = seen;
      assert.equal(on.first.text, off.first.text, what + ': the same words on the page');
      assert.deepEqual([minus(on.first.calls, off.first.calls), minus(off.first.calls, on.first.calls)], [[ASK], []], what + ': one more call');
      for (const k of ['again', 'events']) assert.deepEqual(minus(on[k].calls, off[k].calls), [], what + ': not asked again, ' + k);
      assert.deepEqual(minus(on.later.calls, off.later.calls), [ASK], what + ': once more after an hour');
      // The app writes nothing to the console. The browser itself notes an answer of 404 to a call: that one line, with that one call.
      const noted = name.includes('404') ? ['Failed to load resource: the server responded with a status of 404 (Not Found) /api/v1/meets'] : [];
      assert.deepEqual([minus(on.first.said, off.first.said), minus(on.again.said, off.again.said), minus(on.events.said, off.events.said)], [noted, [], []], what);
      assert.deepEqual(on.kept, [A.open], what + ': only that it asked is kept');
    }
  });

  // Why: a judge opens the app in a room with no network. It must open as before, and a missing answer is no answer.
  test(app + ': offline, nothing is asked and nothing is said; back online it asks', { timeout: 60000 }, async (t) => {
    const v = await visit(t, app, 'on', ANSWERS['an unknown address (404)']);
    await v.context.addInitScript(() => { if (!sessionStorage.getItem('test.net')) Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get: () => false }); });
    await v.page.goto(v.url); await A.ready(v.page); await v.page.waitForTimeout(500);
    assert.deepEqual([v.calls.includes(ASK), await v.page.locator(A.entry).count(), (await text(v.page)).includes('Could not reach')], [false, 0, false]);
    await v.page.evaluate(() => { Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get: () => true }); dispatchEvent(new Event('online')); }); await v.page.waitForTimeout(500);
    assert.equal(v.calls.filter((c) => c === ASK).length, 1);
    // No answer at all (a server error): not known, so nothing is kept, nothing shows, and the next start asks again.
    v.state.answer = () => json(503, {}); await v.page.evaluate((k) => localStorage.removeItem(k), A.open); await v.page.reload(); await A.ready(v.page); await v.page.waitForTimeout(500);
    assert.deepEqual([await v.page.evaluate((k) => localStorage.getItem(k), A.open), await v.page.locator(A.entry).count()], [null, 0]); assert.deepEqual(v.errors, []);
  });

  // Why: the judge should not have to load the app again on the day the server is ready.
  test(app + ': the server opens: My rounds is there at the next look, and stays', { timeout: 60000 }, async (t) => {
    for (const open of [json(401, { error: 'signed_out' }), json(200, { meets: [], signed_in: true })]) {
      const v = await visit(t, app, 'on', ANSWERS['an unknown address (404)'], { signedIn: open.status === 200 });
      await v.page.goto(v.url); await A.ready(v.page); await v.page.waitForTimeout(400); assert.equal(await v.page.locator(A.entry).count(), 0);
      const before = v.state.answer; v.state.answer = (path, method, signedIn) => (path === '/api/v1/meets' ? open : before(path, method, signedIn));
      await v.page.clock.fastForward(61 * 60 * 1000); await v.page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await v.page.locator(A.entry).waitFor(); assert.equal(await v.page.locator(A.entry).innerText(), 'My rounds');
      await v.page.reload(); await A.ready(v.page); assert.equal(await v.page.locator(A.entry).count(), 1, 'at once at the next start'); assert.deepEqual(v.errors, []);
    }
  });

  // Why: links go round in emails and stay in histories. A judge who opens one that cannot work must read why, once and calmly.
  test(app + ': an old or a wrong link gets one calm sentence, and nothing of it stays', { timeout: 90000 }, async (t) => {
    const DEAD = 'This link does not work any more.', WRONG = 'That is not a link to a meet. Paste the whole link.';
    for (const [name, answer] of Object.entries(ANSWERS)) for (const signedIn of [false, true]) for (const [hash, says] of [['#/meet/meet-0001/link/' + 'L'.repeat(40), DEAD], ['#/meet/meet-0001/link/short', WRONG], ['#/meet/meet-0001', DEAD]]) {
      const v = await visit(t, app, 'on', answer, { signedIn }), what = [name, signedIn, hash].join(', ');
      await v.page.goto(v.url + '/' + hash); await A.ready(v.page);
      if (says === DEAD && hash.includes('/link/')) await v.page.locator('[data-asg-continue], [data-asg="continue"]').click();
      const line = v.page.locator(A.message).filter({ hasText: says }); await line.first().waitFor(); await v.page.waitForTimeout(300);
      const lines = (await v.page.locator(A.message).allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').replace(/^! | ×$/g, '').trim()).filter(Boolean); // not its sign and its Close
      assert.equal(lines.length, 1, what + ': ' + lines.join(' | ')); assert.equal(lines[0], says, what);
      assert.equal((await v.page.evaluate(() => location.href)).includes('/link/'), false, what); assert.deepEqual(v.errors, []);
      await v.page.goto(v.url); await v.page.reload(); await A.ready(v.page); await v.page.waitForTimeout(300); assert.equal(await v.page.locator(A.entry).count(), 0, what);
    }
  });
}

// The rounds of the version before, made by that version itself.
const KEEPS = {
  debate: {
    // Two decisions in History, and an open round with a flow and a reason.
    make: async (page) => {
      await page.evaluate(() => { for (const n of [1, 2]) store.set(LOG, [...store.get(LOG, []), { ...L.savedBallotEntry({ ...R, id: 'old-' + n, ballot: { ...R.ballot, winner: 'aff', rfd: 'Old reason ' + n + '.' } }), savedAt: Date.now() }]); });
      await page.evaluate(() => { R.aff.team = 'AB12'; R.neg.team = 'CD34'; R.ballot.winner = 'neg'; R.ballot.rfd = 'Open reason, not finished.'; save(); });
      await page.reload();
    },
    edit: (page) => page.evaluate(() => { R.ballot.rfd = 'Open reason, longer now.'; save(); }),
    isNew: (page) => page.evaluate(() => typeof asgOn !== 'undefined' && asgOn),
    see: (page) => page.evaluate(() => ({ log: store.get(LOG, []).length, team: R.aff.team, rfd: document.querySelector('#b-rfd').value, assigned: Boolean(R.assigned) })),
    first: { log: 2, team: 'AB12', rfd: 'Open reason, not finished.', assigned: false }, last: { log: 2, team: 'AB12', rfd: 'Open reason, longer now.', assigned: false },
  },
  events: {
    make: async (page) => {
      await page.evaluate(async () => {
        const { createRoom } = await import('./js/room.js'), { loadEventData } = await import('./js/data.js');
        const data = await loadEventData(async (p) => (await fetch(p)).json());
        const mk = (round, extra) => ({ ...createRoom({ event: data.events.get('hi'), profile: data.profiles.get('nsda-district'), entries: [{ code: 'A12' }, { code: 'B07' }], tournament: 'Fictional Open', round, now: Date.now() }), ...extra });
        localStorage.setItem('tabulaEvents.rooms.v1', JSON.stringify([mk('Round 1', { state: 'submitted' }), mk('Round 2', { state: 'judging' })]));
      });
      await page.reload();
    },
    edit: (page) => page.evaluate(() => { const k = 'tabulaEvents.rooms.v1', all = JSON.parse(localStorage.getItem(k)); all[1].entries[0].notes = 'Longer note.'; localStorage.setItem(k, JSON.stringify(all)); }),
    isNew: (page) => page.evaluate(async () => (await import('./js/routes.js')).SCREENS.includes('meet')),
    see: (page) => page.evaluate(() => { const all = JSON.parse(localStorage.getItem('tabulaEvents.rooms.v1')), t = document.querySelector('#screen').innerText; return { rooms: all.map((r) => r.round), note: all[1].entries[0].notes || '', shown: ['Round 1', 'Round 2'].filter((x) => t.includes(x)) }; }),
    first: { rooms: ['Round 1', 'Round 2'], note: '', shown: ['Round 1', 'Round 2'] }, last: { rooms: ['Round 1', 'Round 2'], note: 'Longer note.', shown: ['Round 1', 'Round 2'] },
  },
};
for (const app of Object.keys(APPS)) {
  // Why: a judge has saved rounds, perhaps with a page of the version before still open. The first start of this version must
  // keep every one of them and show them, and the old page must not lose or undo anything either.
  test(app + ': the first start of this version keeps and shows every saved round, also beside an old page', { timeout: 120000 }, async (t) => {
    const A = APPS[app], K = KEEPS[app], live = join(temp, app + '-live'), answer = ANSWERS['an unknown address (404)'];
    cpSync(sites[app].off.dir, live, { recursive: true }); const site = await serve(live); t.after(() => site.close());
    const v = await visit(t, app, 'off', answer, { workers: 'allow' }), old = v.page, all = (page) => page.evaluate(() => ({ ...localStorage }));
    await old.goto(site.url); await A.ready(old); await K.make(old); await A.ready(old); await old.waitForTimeout(500);
    assert.deepEqual([await K.isNew(old), await K.see(old)], [false, K.first]);
    const had = await all(old);
    rmSync(live, { recursive: true, force: true }); cpSync(sites[app].on.dir, live, { recursive: true }); // the new version is out
    const next = await v.context.newPage(); next.setDefaultTimeout(10000); next.on('pageerror', (e) => v.errors.push(e.message));
    // Beside the old page: Debate opens; Speech Events lets one page write, and this one waits for it.
    await next.goto(site.url); await next.waitForTimeout(1500);
    const now = await all(next); assert.deepEqual(Object.keys(had).filter((k) => now[k] !== had[k] && !/theme|seen|At$/i.test(k)), [], 'nothing saved is changed');
    if (app === 'debate') assert.deepEqual(await K.see(next), K.first);
    await K.edit(old); await old.waitForTimeout(500); // the judge goes on in the old page
    await old.close(); await next.close();
    const last = await v.context.newPage(); last.setDefaultTimeout(10000); last.on('pageerror', (e) => v.errors.push(e.message));
    await last.goto(site.url); await A.ready(last);
    // Debate takes the new version at a page load; Speech Events when the judge presses Reload in the line that offers it.
    for (let i = 0; i < 8 && !(await K.isNew(last)); i++) {
      await last.waitForTimeout(1500); const offer = last.getByRole('button', { name: 'Reload', exact: true });
      if (await offer.count()) { await offer.first().click(); await last.waitForTimeout(1500); } else await last.reload();
      await A.ready(last);
    }
    assert.equal(await K.isNew(last), true, 'this version runs now'); await last.waitForTimeout(500);
    assert.deepEqual(await K.see(last), K.last); assert.equal(await last.locator(A.entry).count(), 0); assert.deepEqual(v.errors, []);
    await last.reload(); await A.ready(last); await last.waitForTimeout(500); assert.deepEqual(await K.see(last), K.last, 'and at the start after it');
  });
}

// Why: a signed-in judge may have practice rounds of a school in the app. While the server has no assigned rounds, these must
// look and work as with the switch off, with nothing of My rounds beside them.
const SCHOOL = { ...PROFILE, account_mark: 'a'.repeat(32), programs: [{ id: 'team-0001', name: 'Fictional High', role: 'judge', practiceSend: true, speechSend: true }] };
const side = (names) => names.map((name) => ({ id: 'id-' + name[0], name }));
const PRACTICE = {
  debate: {
    path: '/api/v1/practice/slots/open', opened: json(200, { id: 'round-0001', ballotCount: 2, debaterCount: 2, aff: side(['Avery Sample']), neg: side(['Blake Sample']) }),
    open: async (page) => {
      await page.waitForFunction(() => acctProfile && acctProfile.programs.length === 1);
      await page.evaluate(() => { R.programId = 'team-0001'; R.programKnown = true; showTab('ballot'); renderPracticeSlot(); save(); });
      await page.locator('#slot-btn').click(); await page.locator('#slot-code').fill('KQXW-MRTZ'); await page.keyboard.press('Enter'); await page.locator('#slot-send').waitFor();
    },
    shows: ['Send this ballot to the debaters', 'Avery Sample', 'Blake Sample', 'Send to both sides'],
  },
  events: {
    path: '/api/v1/practice/speech-rounds/open', opened: json(200, { id: 'round-0001', at: Date.now() - 600000, event: 'oo', ballotCount: 2, studentCount: 2, entries: [{ entry: 1, names: ['Avery Sample'] }, { entry: 2, names: ['Blake Sample'] }] }),
    open: async (page) => {
      await page.locator('#rc-fold > summary').click(); await page.locator('#rc-code').fill('KQXW-MRTZ'); await page.locator('#rc-open').click();
      await page.waitForFunction(() => /^#\/round\//.test(location.hash)); await page.evaluate(() => { location.hash = '#/'; }); await page.locator('#rc-fold').waitFor();
    },
    shows: ['Practice round'],
  },
};
for (const app of Object.keys(APPS)) test(app + ': the server has no assigned rounds yet: the practice rounds of a school show and work as before', { timeout: 90000 }, async (t) => {
  const A = APPS[app], P = PRACTICE[app], seen = {};
  const answer = (path, method, signedIn) => (path === '/api/v1/me/profile' ? json(200, SCHOOL) : path === P.path ? P.opened : ANSWERS['an unknown address (404)'](path, method, signedIn));
  for (const which of ['off', 'on']) {
    const v = await visit(t, app, which, answer, { signedIn: true }), { page } = v, step = seen[which] = {};
    await v.context.addCookies([{ name: 'tabula_si', value: '1', url: v.url }]);
    // Test seam: the practice sending of Speech Events has a switch of its own, off as shipped. Both builds get it on here.
    await v.context.route('**/js/round-code-flags.js', async (route) => { const r = await route.fetch(), src = await r.text(); assert.ok(src.includes('SPEECH_SEND_ON = false;')); await route.fulfill({ response: r, body: src.replace('SPEECH_SEND_ON = false;', 'SPEECH_SEND_ON = true;') }); });
    await page.goto(v.url); await A.ready(page); await P.open(page); await page.waitForTimeout(500);
    step.open = await text(page); for (const s of P.shows) assert.ok(step.open.includes(s), which + ': ' + s);
    step.calls = v.take().calls; assert.ok(step.calls.includes('POST ' + P.path));
    await page.reload(); await A.ready(page); await page.waitForTimeout(500); step.again = await text(page); step.callsAgain = v.take().calls;
    assert.equal(await page.locator(A.entry).count(), 0); assert.equal((step.open + step.again).includes('My rounds'), false); assert.deepEqual(v.errors, []);
  }
  assert.deepEqual([seen.on.open, seen.on.again], [seen.off.open, seen.off.again], 'the same words with the practice round open and after a reload');
  assert.deepEqual([minus(seen.on.calls, seen.off.calls), minus(seen.off.calls, seen.on.calls)], [[ASK], []]); assert.deepEqual(seen.on.callsAgain.slice().sort(), seen.off.callsAgain.slice().sort());
});

// Why: the sample round is apart from the judge's own rounds. It must not read, lock, ask or show anything of assigned rounds.
test('events: the sample round has nothing of assigned rounds, and asks nothing', { timeout: 60000 }, async (t) => {
  const v = await visit(t, 'events', 'on', () => json(200, { meets: [], signed_in: true }), { signedIn: true });
  await v.context.addInitScript(() => { window.locksAsked = []; if (!navigator.locks) return; const f = navigator.locks.request.bind(navigator.locks); navigator.locks.request = (...a) => { window.locksAsked.push(a[0]); return f(...a); }; });
  for (const hash of ['', '#/meet', '#/meet/meet-0001/link/' + 'L'.repeat(40)]) {
    await v.page.goto('about:blank'); await v.page.goto(v.url + '/?demo=events' + hash); await v.page.locator('#demo-heading').waitFor(); await v.page.waitForTimeout(300);
    assert.deepEqual([await v.page.locator('#nav-meet, [data-asg-continue]').count(), await v.page.evaluate(() => window.locksAsked), v.calls.includes(ASK), v.errors], [0, [], false, []], hash);
  }
});

// Why: what a judge does in the weeks before must not cost them their rounds after: an old link tapped, a page closed too
// soon, a full browser.
for (const app of Object.keys(APPS)) test(app + ': the server opens after an old link was tapped: a signed-in judge has My rounds and their meets', { timeout: 90000 }, async (t) => {
  const A = APPS[app];
  for (const signedInBefore of [false, true]) {
    let open = false, signedIn = signedInBefore;
    const v = await visit(t, app, 'on', (path, method) => (path === '/api/v1/me/profile' ? (signedIn ? json(200, PROFILE) : json(401, { error: 'signed_out' }))
      : open && path === '/api/v1/meets' ? (signedIn ? json(200, { meets: [{ id: 'meet-0007', kinds: [app === 'debate' ? 'debate' : 'speech'] }], signed_in: true }) : json(401, { error: 'signed_out' })) : json(404, { error: 'not_found' })), {});
    if (app === 'debate' || signedInBefore) await v.context.addCookies([{ name: 'tabula_si', value: '1', url: v.url }]);
    await v.page.goto(v.url + '/#/meet/meet-0001/link/' + 'L'.repeat(40)); await A.ready(v.page); await v.page.locator('[data-asg-continue], [data-asg="continue"]').click(); await v.page.locator(A.message).first().waitFor(); await v.page.waitForTimeout(300);
    open = signedIn = true; await v.context.addCookies([{ name: 'tabula_si', value: '1', url: v.url }]); await v.page.clock.fastForward(61 * 60 * 1000);
    await v.page.goto(v.url); await v.page.reload(); await A.ready(v.page); await v.page.locator(A.entry).waitFor(); await v.page.waitForTimeout(800);
    assert.deepEqual(await v.page.evaluate(() => Object.keys(localStorage).filter((k) => /assignedListed/.test(k)).map((k) => JSON.parse(localStorage.getItem(k)))), [['meet-0007']], 'signed in before: ' + signedInBefore); assert.deepEqual(v.errors, []);
  }
});
for (const app of Object.keys(APPS)) test(app + ': a browser that is full: one question, no word while it is not ready, and My rounds shows when the server is open', { timeout: 60000 }, async (t) => {
  const A = APPS[app];
  for (const [answer, shows] of [[ANSWERS['an unknown address (404)'], 0], [() => json(401, { error: 'signed_out' }), 1]]) {
    const v = await visit(t, app, 'on', answer);
    await v.context.addInitScript(() => { const set = Storage.prototype.setItem; Storage.prototype.setItem = function (k, x) { if (this === localStorage && /assigned/i.test(k)) throw new DOMException('full', 'QuotaExceededError'); return set.call(this, k, x); }; });
    await v.page.goto(v.url); await A.ready(v.page); await v.page.waitForTimeout(500);
    assert.equal(await v.page.locator(A.entry).count(), shows);
    if (!shows) assert.equal((await text(v.page)).includes('not saving'), false); // once it is open, the page has things to save and may say so
    for (let i = 0; i < 3; i++) { await v.page.clock.fastForward(10000); await v.page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await v.page.waitForTimeout(200); }
    assert.equal(v.calls.filter((c) => c === ASK).length, 1); assert.equal(await v.page.locator(A.entry).count(), shows); assert.deepEqual(v.errors, []);
  }
});
