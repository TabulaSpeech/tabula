// Assigned rounds, from one app to the other, in the two real staging builds (assigned rounds on) with one fake server
// for both: the judge opens a link in one app, reads that the round is in the other one, and one button takes them there,
// signed in. Both ways, on a phone (390 px, touch) and a laptop (1280 px, keyboard only). Fictional data only.
// Set SHOT=<path prefix> to keep the pictures.
// CHANGED: the words on screen say "organizer" (they said "organiser"): the rest of both apps is in US spelling.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, extname } from 'node:path';
import { ALLOW as APP_ALLOW, build as buildApp } from './build-app.mjs';
import { ALLOW as EVENTS_ALLOW, build as buildEvents } from './build-events.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');

const SITE = { debate: 'https://debate.tabulaspeech.dev', speech: 'https://events.tabulaspeech.dev' };
const NAME = { debate: 'Tabula Debate', speech: 'Speech Events' };
const other = (kind) => (kind === 'debate' ? 'speech' : 'debate');
const MIME = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const MEET = 'meet-0001', LINK_TOKEN = 'L'.repeat(40);
const STATEMENT = { version: 'test-1', text: 'Placeholder statement.' };
const HOUR = 60 * 60 * 1000;
const ROUND = {
  debate: { schema_version: 2, kind: 'debate', panel_id: 'panel-d001', panel_version: 1, round: 'Round 1', start: Date.now() - HOUR / 6, event: { id: 'ld', name: 'Lincoln-Douglas' },
    rules: { points: { min: 25, max: 30, step: 0.5 } }, state: 'open', sides: { aff: { code: 'AB12' }, neg: { code: 'CD34' } }, room: 'B-114' },
  speech: { schema_version: 2, kind: 'speech', panel_id: 'panel-s001', panel_version: 1, round: 'Round 2', start: Date.now() + HOUR, event: { id: 'hi', name: 'Humorous Interpretation' },
    rules: { points: { min: 70, max: 100, step: 1 } }, state: 'open', speakers: [{ code: 'A12', order: 1 }, { code: 'B07', order: 2 }], room: 'D-12' },
};
// What a page shows of the block, in each app.
const BUTTON = { debate: '#asg-card [data-asg="other"]', speech: '[data-asg-open-other]' };
const GO = { debate: '#asg-card [data-asg="continue"]', speech: '[data-asg-continue]' };
const ACCEPT = { debate: '#asg-card [data-asg="accept"]', speech: '[data-asg-accept]' };

let temp, browser;
const dirs = {};
before(async () => {
  temp = mkdtempSync(join(tmpdir(), 'other-app-'));
  const env = { ...process.env, BUILD_MODE: 'staging' };
  dirs.debate = buildApp(join(temp, 'debate'), APP_ALLOW, env);
  dirs.speech = buildEvents(join(temp, 'speech'), EVENTS_ALLOW, env);
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); if (temp) rmSync(temp, { recursive: true, force: true }); });

// One browser with both sites. rounds: the judge's rounds, by kind; kinds: the meet's. handoff(give): replaces the answer to
// the call for a link (give() makes the right one). signedIn: the browser has an account session (no link, no device token).
async function open(t, { width = 1280, rounds = [ROUND.debate, ROUND.speech], kinds = ['debate', 'speech'], handoff = (give) => give(), signedIn = false } = {}) {
  const mobile = width < 820;
  const context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: mobile, hasTouch: mobile, serviceWorkers: 'block', ...(mobile ? { deviceScaleFactor: 2 } : {}) });
  t.after(() => context.close());
  await context.addInitScript(() => { if (location.hostname.startsWith('debate.') && !localStorage.getItem('policyJudge.settings.v1')) localStorage.setItem('policyJudge.settings.v1', JSON.stringify({ setupDone: true, tourOffered: true, d2NoteShown: true, aiToolsNote: 'shown' })); });
  const calls = [], errors = [], logs = [], urls = [], live = new Set([LINK_TOKEN]), passes = [], devices = new Set();
  const server = { passes, offline: false };
  let accepted = false, n = 0;
  await context.route('**/*', async (route) => {
    const req = route.request(), url = new URL(req.url()), kind = Object.keys(SITE).find((k) => SITE[k] === url.origin);
    urls.push(req.url());
    if (!kind) return route.fulfill({ contentType: 'text/html', body: '<h1>Elsewhere</h1>' });
    if (url.pathname.startsWith('/api/')) {
      if (server.offline) return route.abort('internetdisconnected');
      const body = req.postDataJSON?.() ?? null, token = req.headers()['x-tabula-device'] || '', call = { app: kind, method: req.method(), path: url.pathname, body, token };
      calls.push(call);
      const end = url.pathname.split('/').pop(), known = devices.has(token) || (signedIn && !token);
      if (end === 'profile') return signedIn ? route.fulfill({ json: { displayName: 'Judge One', account_mark: 'acct-mark-one-0001' } }) : route.fulfill({ status: 401, json: {} });
      if (url.pathname === '/api/v1/meets') return route.fulfill({ json: { meets: known ? [{ id: MEET, kinds }] : [], signed_in: signedIn } });
      if (end === 'device') { // a link works once
        if (!live.delete(body.link_token)) return route.fulfill({ status: 401, json: { error: 'link_invalid' } });
        const device = ('D' + (++n)).padEnd(40, 'd'); devices.add(device);
        return route.fulfill({ json: { device_token: device, row_mark: 'row-mark-0001' } });
      }
      if (end === 'key') return route.fulfill({ status: 404, json: {} });
      if (!known) return route.fulfill({ status: 401, json: { error: 'device_invalid' } });
      if (end === 'accept') { accepted = true; return route.fulfill({ json: {} }); }
      if (end === 'my-rounds') return accepted ? route.fulfill({ json: { schema_version: 2, statement: STATEMENT, meet_ends: Date.now() + 8 * HOUR, kinds, rounds } }) : route.fulfill({ status: 403, json: { error: 'statement_required', statement: STATEMENT } });
      if (end === 'handoff') {
        const give = () => { const pass = 'P' + String(passes.length + 1).padEnd(42, 'p'); passes.push(pass); live.add(pass); return { status: 201, body: { link: SITE[body.kind] + '/#/meet/' + MEET + '/link/' + pass } }; };
        const r = await handoff(give);
        return route.fulfill({ status: r.status, headers: { 'cache-control': 'no-store' }, json: r.body });
      }
      if (end === 'ballots') return route.fulfill({ json: { state: 'submitted', ballot_id: 'b-1' } });
      return route.fulfill({ status: 204, body: '' });
    }
    const file = join(dirs[kind], url.pathname === '/' ? 'index.html' : url.pathname);
    if (!existsSync(file)) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ contentType: MIME[extname(file)] || 'application/octet-stream', body: readFileSync(file) });
  });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => logs.push(m.text()));
  page.setDefaultTimeout(10000);
  return { page, context, calls, errors, logs, urls, server };
}
const shot = async (page, name) => { if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + name + '.png' }); };
// Reach a control with the keyboard and press Enter.
async function key(page, selector) {
  await page.locator(selector).waitFor();
  for (let i = 0; i < 80; i++) {
    if (await page.evaluate((s) => Boolean(document.activeElement && document.activeElement.matches(s)), selector)) { await page.keyboard.press('Enter'); return; }
    await page.keyboard.press('Tab');
  }
  assert.fail('the keyboard never reaches ' + selector);
}
const act = (page, width) => (width < 820 ? (s) => page.locator(s).tap() : (s) => key(page, s));
// Open the first link in an app, accept the statement, and wait for the block.
async function arrive(page, kind, use) {
  await page.goto(SITE[kind] + '/#/meet/' + MEET + '/link/' + LINK_TOKEN);
  await use(GO[kind]); await use(ACCEPT[kind]);
  await page.locator('[data-asg-other]').waitFor();
}
const stored = (page) => page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, location.href, document.body.innerText]));

for (const from of ['debate', 'speech']) for (const width of [390, 1280]) {
  const to = other(from);
  // Why: in a full test a judge with a round in the other app read "The organiser has not assigned you a round yet" and
  // had no way on. This is the whole way, by touch on a phone and by keyboard on a laptop: the block comes first, one
  // button, one call, and the round shows in the other app. The one-time key stays out of storage, logs and requests.
  test(`${from} to ${to} at ${width} px: the block comes first and its button opens the round there`, async (t) => {
    const { page, calls, errors, logs, urls, server } = await open(t, { width, rounds: [ROUND[to]] });
    const use = act(page, width);
    await arrive(page, from, use);
    assert.equal(await page.locator('[data-asg-other] strong').textContent(), 'You have a round in ' + NAME[to] + '.');
    assert.equal(await page.getByText('has not assigned you a round yet').count(), 0);
    assert.equal(await page.locator(BUTTON[from]).textContent(), 'Open ' + NAME[to]);
    const box = await page.locator(BUTTON[from]).evaluate((e) => ({ ...e.getBoundingClientRect().toJSON(), wide: document.documentElement.scrollWidth <= innerWidth }));
    assert.ok(box.wide, 'no sideways scroll'); assert.ok(box.left >= 0 && box.right <= width && box.height >= (width < 820 ? 44 : 32) && box.bottom <= 844, 'on screen, big enough to tap: ' + JSON.stringify(box));
    await shot(page, `${from}-${width}-first`);
    await use(BUTTON[from]);
    await page.waitForURL(SITE[to] + '/**');
    await use(GO[to]);
    await use(ACCEPT[to]); // each app shows the statement once on a device
    await page.locator('[data-asg-row="' + ROUND[to].panel_id + '"]').waitFor();
    await shot(page, `${to}-${width}-arrived`);
    const asks = calls.filter((c) => c.path.endsWith('/handoff'));
    assert.deepEqual(asks.map((c) => [c.app, c.method, c.path, c.body]), [[from, 'POST', '/api/v1/meets/' + MEET + '/handoff', { kind: to }]]);
    const pass = server.passes[0];
    assert.equal((await stored(page)).includes(pass), false, 'the key is gone from the page');
    assert.equal(logs.join('\n').includes(pass), false, 'nor in the log');
    assert.equal(urls.some((u) => u.split('#')[0].includes(pass)), false, 'nor in a request address');
    // Both apps stay signed in: the first one still lists the meet.
    await page.goto(SITE[from] + '/#/meet/' + MEET);
    await page.locator('[data-asg-other]').waitFor();
    assert.equal((await stored(page)).includes(pass), false);
    assert.deepEqual(errors, []);
  });
}

for (const from of ['debate', 'speech']) {
  const to = other(from);
  // Why: a judge with rounds of both kinds must see their own rounds first, and still learn of the other one. Before
  // the organiser assigns any round, "no round yet" is true, and the judge must know that the other app may get one.
  test(`${from}: the block with rounds of both kinds, and with none yet`, async (t) => {
    const both = await open(t, { width: 390 });
    await arrive(both.page, from, act(both.page, 390));
    assert.equal(await both.page.locator('[data-asg-other] strong').textContent(), 'You also have a round in ' + NAME[to] + '.');
    assert.equal(await both.page.evaluate(() => Boolean(document.querySelector('.asg-row').compareDocumentPosition(document.querySelector('[data-asg-other]')) & Node.DOCUMENT_POSITION_FOLLOWING)), true, 'after the judge\'s own rounds');
    await shot(both.page, `${from}-390-both`);
    const none = await open(t, { width: 390, rounds: [] });
    await arrive(none.page, from, act(none.page, 390));
    await none.page.getByText('The organizer has not assigned you a round yet.').waitFor();
    assert.equal(await none.page.locator('[data-asg-other] strong').textContent(), 'The ' + to + ' rounds of this meet show in ' + NAME[to] + '.');
    await shot(none.page, `${from}-390-none`);
    const single = await open(t, { width: 390, rounds: [ROUND[from]], kinds: [from] });
    await single.page.goto(SITE[from] + '/#/meet/' + MEET + '/link/' + LINK_TOKEN);
    await single.page.locator(GO[from]).tap(); await single.page.locator(ACCEPT[from]).tap();
    await single.page.locator('.asg-row').waitFor();
    assert.equal(await single.page.locator('[data-asg-other]').count(), 0, 'a meet of one kind has no block');
    assert.deepEqual([...both.errors, ...none.errors, ...single.errors], []);
  });

  // Why: halls have bad signal, and a server may refuse. The judge must stay on My rounds, read what to do, and be able
  // to press again; a double tap must not use two keys; a wrong link must never open.
  test(`${from}: no network, a refusal, a wrong link and a double tap`, async (t) => {
    let answer = (give) => give();
    const { page, calls, errors, server } = await open(t, { width: 390, rounds: [ROUND[to]], handoff: (give) => answer(give) });
    await arrive(page, from, act(page, 390));
    const says = async (text) => { await page.locator('[data-asg-other-msg]', { hasText: text }).waitFor(); assert.equal(await page.locator(BUTTON[from]).textContent(), 'Open ' + NAME[to]); assert.ok(page.url().startsWith(SITE[from])); };
    server.offline = true;
    await page.locator(BUTTON[from]).tap();
    await says('You need the network to open ' + NAME[to] + '.');
    await shot(page, `${from}-390-offline`);
    server.offline = false;
    answer = () => ({ status: 429, body: {} });
    await page.locator(BUTTON[from]).tap();
    await says('Wait a minute, then press it again.');
    answer = () => ({ status: 201, body: { link: 'https://elsewhere.example/#/meet/' + MEET + '/link/' + 'X'.repeat(43) } });
    await page.locator(BUTTON[from]).tap();
    await says('was not right, so it did not open');
    const before = calls.filter((c) => c.path.endsWith('/handoff')).length;
    answer = async (give) => { await new Promise((r) => setTimeout(r, 300)); return give(); };
    await page.locator(BUTTON[from]).evaluate((b) => { b.click(); document.querySelector('[data-asg-other] button').click(); });
    await page.waitForURL(SITE[to] + '/**');
    assert.equal(calls.filter((c) => c.path.endsWith('/handoff')).length, before + 1, 'two taps ask once');
    assert.deepEqual(errors, []);
  });

  // Why: the link lives for a few minutes and works once. "Ask for a new link" does nothing for it, so the page must send
  // the judge back to the button in the first app.
  test(`${from} to ${to}: a link that is dead already sends the judge back to the first app`, async (t) => {
    const { page, errors } = await open(t, { width: 390 });
    await page.goto(SITE[to] + '/#/meet/' + MEET + '/link/' + 'P'.repeat(43));
    await page.locator(GO[to]).tap();
    await page.locator('[data-asg-link-msg]', { hasText: 'This link does not work any more. If you came here from the other Tabula app, go back to it and press the button again.' }).waitFor();
    await shot(page, `${to}-390-dead`);
    assert.deepEqual(errors, []);
  });

  // Why: a judge with an account is signed in on both sites, so no key is made; but the other app has never held the
  // meet, so it must find it and list the round.
  test(`${from} to ${to}: a judge with an account needs no link`, async (t) => {
    const { page, calls, errors } = await open(t, { width: 390, rounds: [ROUND[to]], signedIn: true });
    await page.goto(SITE[from] + '/#/meet/' + MEET);
    await page.locator(ACCEPT[from]).tap();
    await page.locator(BUTTON[from]).tap();
    await page.waitForURL(SITE[to] + '/**');
    await page.locator(ACCEPT[to]).or(page.locator('.asg-row')).first().waitFor();
    if (await page.locator(ACCEPT[to]).count()) await page.locator(ACCEPT[to]).tap();
    await page.locator('[data-asg-row="' + ROUND[to].panel_id + '"]').waitFor();
    assert.equal(calls.some((c) => c.path.endsWith('/handoff')), false);
    assert.deepEqual(errors, []);
  });

  // Why: a ballot that waits is the judge's work. Leaving for the other app must not lose it, and the judge must know it
  // is still here; it goes when this app is open again.
  test(`${from}: a ballot that waits is named, kept, and sent after the judge comes back`, async (t) => {
    const { page, calls, errors, server } = await open(t, { width: 390 });
    await arrive(page, from, act(page, 390));
    assert.equal(await page.locator('[data-asg-other-waiting]').count(), 0);
    const box = { debate: 'tabula.assignedOutbox.v1', speech: 'tabulaEvents.assignedOutbox.v1' }[from];
    await page.evaluate(([k, meetId, panelId, kind]) => localStorage.setItem(k, JSON.stringify({ 'cb-1': { id: 'cb-1', meetId, panelId, panelVersion: 1, schemaVersion: 2, rev: 1, payload: { note: 'Fictional ballot.' }, status: 'waiting', tries: 1, nextAt: Date.now() + 3600000, receipt: null, error: '', owner: 'device:' + meetId + ':rrow-mark-0001', kind } })), [box, MEET, ROUND[from].panel_id, from]);
    await page.locator(from === 'debate' ? '#asg-card [data-asg="reload"]' : '[data-asg-reload]').tap();
    await page.locator('[data-asg-other-waiting]', { hasText: 'A ballot still waits to be sent here. It is safe on this device.' }).waitFor();
    await shot(page, `${from}-390-waiting`);
    await page.locator(BUTTON[from]).tap();
    await page.waitForURL(SITE[to] + '/**');
    await page.goto(SITE[from] + '/#/meet/' + MEET);
    assert.equal(await page.evaluate((k) => Object.values(JSON.parse(localStorage.getItem(k)))[0].payload.note, box), 'Fictional ballot.');
    await page.evaluate((k) => { const v = JSON.parse(localStorage.getItem(k)); v['cb-1'].nextAt = 0; localStorage.setItem(k, JSON.stringify(v)); }, box);
    await page.reload();
    for (let i = 0; i < 50 && !calls.some((c) => c.path.endsWith('/ballots')); i++) await page.waitForTimeout(100);
    assert.deepEqual(calls.filter((c) => c.path.endsWith('/ballots')).map((c) => [c.app, c.body.payload.note]), [[from, 'Fictional ballot.']]);
    assert.deepEqual(errors, []);
  });
}
