import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { build } from './build-app.mjs';
import { serve } from './events/tools/serve.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');
let browser, server, out;
before(async () => { out = mkdtempSync(join(tmpdir(), 'debate-family-')); server = await serve(build(out)); browser = await chromium.launch(); });
after(async () => { await browser?.close(); await server?.close(); rmSync(out, { recursive: true, force: true }); });
async function visit(t, state = 'out') {
  const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 740 }, colorScheme: 'light' });
  t.after(() => context.close());
  let profileState = state;
  const requests = [];
  context.on('request', r => requests.push({ url: r.url(), method: r.method() }));
  await context.addInitScript(() => {
    localStorage.setItem('policyJudge.settings.v1', JSON.stringify({ setupDone: true, recOn: false, theme: 'light' }));
    localStorage.setItem('tabula.profile.v1', JSON.stringify({ displayName: 'Cached person', paradigm: '', programs: [] }));
  });
  await context.route('**/api/**', async r => {
    const p = new URL(r.request().url()).pathname;
    if (p === '/api/v1/me/profile') {
      if (profileState === 'unknown') return r.fulfill({ status: 503, json: {} });
      if (profileState === 'out') return r.fulfill({ status: 401, json: {} });
      return r.fulfill({ json: { displayName: 'Ada Example', paradigm: '', programs: [], photo: profileState === 'photo' ? '/api/v1/users/test_user/photo' : profileState === 'unsafe' ? 'https://untrusted.example/photo' : null } });
    }
    if (p === '/api/v1/users/test_user/photo') return r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect width="24" height="24" fill="gray"/></svg>' });
    return r.fulfill({ status: 401, json: {} });
  });
  const page = await context.newPage(); const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto(server.url); await page.evaluate(() => acctBoot);
  return { page, context, requests, errors, state: v => { profileState = v; } };
}
async function shot(page, name) { if (process.env.FAMILY_HEADER_EVIDENCE) { mkdirSync(process.env.FAMILY_HEADER_EVIDENCE, { recursive: true }); await page.screenshot({ path: join(process.env.FAMILY_HEADER_EVIDENCE, name + '.png') }); } }

async function prepareMenu(page, id) {
  if (page.viewportSize().width >= 820) return;
  const account = page.locator('#family-account');
  if (await account.evaluate(el => el.open)) await account.locator(':scope > summary').click();
  if (id === 'family-apps') await account.locator(':scope > summary').click();
}
// Why: a cached profile must not imply a current session, and unsafe photo URLs must not send a user to another host.
test('Debate avatar uses only a fresh verified profile and clears on expiry or offline', { timeout: 90000 }, async t => {
  const { page, state, requests, errors } = await visit(t, 'unknown');
  assert.equal(await page.locator('#account-avatar svg').count(), 1);
  state('in'); await page.evaluate(() => refreshProfile());
  assert.equal(await page.locator('#account-avatar').textContent(), 'A');
  assert.equal(await page.locator('#family-account [data-tabula-link="signin"]').evaluate(el => el.hidden), true);
  await shot(page, 'debate-header-signed-in-390');
  state('photo'); await page.evaluate(() => refreshProfile());
  await page.waitForFunction(() => document.querySelector('#account-avatar img')?.complete);
  assert.equal(await page.locator('#account-avatar img').getAttribute('src'), '/api/v1/users/test_user/photo');
  state('unsafe'); await page.evaluate(() => refreshProfile());
  assert.equal(await page.locator('#account-avatar').textContent(), 'A');
  assert.ok(requests.every(r => !r.url.includes('untrusted.example')));
  state('out'); await page.evaluate(() => refreshProfile());
  assert.equal(await page.locator('#account-avatar svg').count(), 1);
  state('in'); await page.evaluate(() => refreshProfile());
  await page.context().setOffline(true);
  await page.waitForFunction(() => document.querySelector('#account-avatar svg'));
  assert.deepEqual(errors, []);
});

// Why: all family exits must be reachable on small phones without hiding the Debate mark or round navigation.
test('Debate family controls fit phone and desktop and retain keyboard dismissal', { timeout: 90000 }, async t => {
  const { page, errors } = await visit(t);
  for (const width of [320, 390, 820, 1440]) {
    await page.setViewportSize({ width, height: 740 });
    for (const theme of ['light', 'dark']) {
      await page.evaluate(v => document.documentElement.dataset.theme = v, theme);
      for (const id of ['family-apps', 'family-account']) {
        await prepareMenu(page, id);
        const summary = page.locator('#' + id + ' > summary');
        const b = await summary.boundingBox(); assert.ok(b.width >= 44 && b.height >= 44);
        await summary.focus(); await page.keyboard.press('Enter');
        await page.waitForFunction(id => document.getElementById(id).open, id);
        assert.equal(await page.locator('.account-nav[open]').count(), width < 820 && id === 'family-apps' ? 2 : 1);
        const panel = await page.locator('#' + id + ' > .account-nav-panel').boundingBox();
        assert.ok(panel.x >= 0 && panel.x + panel.width <= width && panel.y >= 0 && panel.y + panel.height <= 740, JSON.stringify({ width, panel }));
        await page.keyboard.press('Tab'); assert.equal(await page.evaluate(() => document.activeElement.tagName), 'A');
        await page.keyboard.press('Escape'); assert.equal(await summary.evaluate(el => el === document.activeElement), true);
      }
      const mark = await page.locator('.brand img:visible').boundingBox(); assert.ok(mark.width >= 20 && mark.x >= 0);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    }
  }
  await page.setViewportSize({ width: 390, height: 740 });
  await page.evaluate(() => document.documentElement.dataset.theme = 'light');
  await shot(page, 'debate-header-icons-390');
  assert.deepEqual(errors, []);
});

// Why: app changes must preserve the live clock and draft, and must not submit feedback or change round funding.
test('Debate family exits preserve round state and only open navigation requests', { timeout: 60000 }, async t => {
  const { page, context, requests } = await visit(t);
  await context.route('https://my.tabulaspeech.com/**', r => r.fulfill({ contentType: 'text/html', body: '<h1>Fixture account</h1>' }));
  await page.evaluate(() => { R.transcripts['1AC'] = 'Keep this draft'; R.programId = 'school_original'; save(); });
  await page.locator('#t-start').click();
  assert.equal(await page.evaluate(() => Boolean(R.run)), true, 'the speech clock must be running before navigation');
  const before = await page.evaluate(() => JSON.stringify({ id: R.id, programId: R.programId, transcripts: R.transcripts }));
  await page.locator('#family-account > summary').click();
  const opened = context.waitForEvent('page');
  await page.locator('#family-account [data-tabula-link="profile"]').click();
  const account = await opened; await account.waitForLoadState();
  assert.equal(new URL(account.url()).pathname, '/profile/');
  assert.equal(await page.evaluate(() => JSON.stringify({ id: R.id, programId: R.programId, transcripts: R.transcripts })), before);
  assert.equal(await page.evaluate(() => Boolean(R.run)), true, 'account navigation keeps the speech clock running');
  assert.deepEqual(requests.filter(r => !['GET', 'HEAD'].includes(r.method)), []);
});

// Why: mobile work needs the four main tabs visible while utilities stay available without taking extra header rows.
test('Debate mobile keeps one row and nests utilities without covering its footer', { timeout: 90000 }, async t => {
  const { page } = await visit(t);
  for (const [width, height] of [[320, 568], [390, 740]]) {
    await page.setViewportSize({ width, height });
    const header = await page.locator('header .hrow').boundingBox();
    assert.ok(header.height <= 56, JSON.stringify(header));
    const brand = await page.locator('.brand').boundingBox();
    const account = await page.locator('#family-account > summary').boundingBox();
    for (const tab of await page.locator('#nav > button').all()) {
      const b = await tab.boundingBox(); assert.ok(b.height >= 44 && b.y >= header.y && b.y + b.height <= header.y + header.height && b.x >= brand.x + brand.width && b.x + b.width <= account.x);
    }
    await page.locator('#family-account > summary').click();
    for (const selector of ['#family-apps > summary', '#format-chip', '#help-btn', '#settings-btn']) {
      assert.equal(await page.locator('#family-account ' + selector).isVisible(), true, selector);
    }
    assert.equal((await page.locator('#family-apps > summary').textContent()).trim(), '');
    assert.equal(await page.locator('#family-apps > summary').getAttribute('aria-label'), 'Apps');
    await page.locator('#help-btn').click(); await page.locator('#help-menu').waitFor();
    await page.getByRole('menuitem', { name: /Keyboard shortcuts/ }).waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#family-account').evaluate(el => el.open), true, 'Help closes before Account');
    await page.keyboard.press('Escape');
    // CHANGED 2026-12-08 the owner asked to remove the app footer; About is now the last row of the account menu. Old lines:
    //   await page.locator('.app-foot').scrollIntoViewIfNeeded();
    //   const foot = await page.locator('.app-foot').boundingBox(), clocks = await page.locator('.roundbar').boundingBox();
    //   assert.ok(foot.y >= header.y + header.height && foot.y + foot.height <= clocks.y, JSON.stringify({ foot, clocks }));
    assert.equal(await page.locator('.app-foot').count(), 0);
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot(page, `debate-compact-${width}`);
  }
});

// Why: moving Help into Account must not strand a tour target or return keyboard focus into a closed panel.
test('the tour reveals its existing Help target and restores visible focus', { timeout: 60000 }, async t => {
  const { page } = await visit(t);
  await page.locator('#family-account > summary').click();
  await page.locator('#help-btn').click();
  await page.getByRole('menuitem', { name: 'Take the full tour', exact: true }).click();
  for (let n = 0; n < 40; n++) {
    const stage = await page.evaluate(() => tourState ? tourState.tour.steps[tourState.i].target : null);
    if (stage === '#help-btn') break;
    assert.ok(stage, 'tour must still be open before reaching Help');
    await page.locator('#tour-next').click();
  }
  await page.waitForFunction(() => document.activeElement.id === 'tour-next');
  assert.equal(await page.evaluate(() => tourState.tour.steps[tourState.i].target), '#help-btn');
  assert.equal(await page.locator('#help-btn').isVisible(), true);
  assert.equal(await page.locator('#family-account').evaluate(el => el.open), true);
  await page.locator('#tour-skip').click();
  assert.equal(await page.locator('#family-account').evaluate(el => el.open), false);
  assert.equal(await page.locator('#family-account > summary').evaluate(el => el === document.activeElement), true);
  await page.locator('#family-account > summary').click();
  await page.evaluate(() => tourStart('main'));
  await page.waitForFunction(() => document.activeElement.id === 'tour-next');
  await page.locator('#tour-skip').click();
  assert.equal(await page.locator('#family-account').evaluate(el => el.open), true, 'a user-opened panel is not owned or closed by the guide');
});

// Why: on phones the Account menu must read as one plain list, with account rows first and app rows after a divider.
test('phone Account menu is one list: account rows, a divider, then labelled app rows', { timeout: 60000 }, async t => {
  const { page } = await visit(t);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ width: 375, height: 740 });
  await page.locator('#family-account > summary').click();
  const got = await page.evaluate(() => {
    const panel = document.querySelector('#family-account > .account-nav-panel'), tools = document.querySelector('#family-mobile-tools');
    const links = [...panel.querySelectorAll(':scope > a[data-tabula-link]')];
    const shown = el => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
    const rows = [...tools.querySelectorAll(':scope > button, :scope > .net-note, :scope > .help-wrap > button, :scope > .account-nav > summary')].filter(shown);
    const profile = panel.querySelector('[data-tabula-link=profile]'), ps = getComputedStyle(profile), pb = profile.getBoundingClientRect();
    return {
      linksFirst: links.every(a => a.compareDocumentPosition(tools) & Node.DOCUMENT_POSITION_FOLLOWING),
      order: rows.map(r => r.id || r.parentElement.id),
      rows: rows.map(r => { const b = r.getBoundingClientRect(), s = getComputedStyle(r); return { id: r.id || r.parentElement.id, h: Math.round(b.height), x: Math.round(b.x), font: s.fontFamily, weight: s.fontWeight, text: r.innerText.trim() }; }),
      profile: { x: Math.round(pb.x), font: ps.fontFamily, weight: ps.fontWeight },
      apps: getComputedStyle(document.querySelector('#family-apps > summary'), '::after').content,
      divider: parseFloat(getComputedStyle(tools).borderTopWidth),
      hidden: ['#clock-chip', '#rounds-pill'].map(s => shown(document.querySelector(s))),
    };
  });
  assert.equal(got.linksFirst, true, 'account links come before the app rows');
  assert.deepEqual(got.order, ['format-chip', 'help-btn', 'settings-btn', 'family-apps']);
  for (const row of got.rows) {
    assert.equal(row.h, 44, JSON.stringify(row));
    assert.equal(row.x, got.profile.x, JSON.stringify(row));
    assert.equal(row.font, got.profile.font, JSON.stringify(row));
    assert.equal(row.weight, got.profile.weight, JSON.stringify(row));
  }
  assert.equal(got.apps, '"Apps"');
  assert.ok(got.divider > 0, 'a divider separates the groups');
  assert.deepEqual(got.hidden, [false, false], 'hidden clock and rounds rows stay hidden');
  await aboutIsLast(page, got.profile.x);
  await shot(page, 'account-menu-375-dark');
});

// The About row: the last shown row of the open account menu, 44px tall, lined up with Profile, named for a new tab.
async function aboutIsLast(page, profileX) {
  const about = await page.evaluate(() => {
    const panel = document.querySelector('#family-account > .account-nav-panel'), a = panel.querySelector('.account-about');
    const shown = [...panel.querySelectorAll('a, button, summary')].filter(el => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden' && !el.closest('[hidden]'));
    const b = a.getBoundingClientRect();
    return { last: shown.at(-1) === a, h: Math.round(b.height), x: Math.round(b.x), text: a.textContent.trim(), name: a.getAttribute('aria-label'), href: a.getAttribute('href'), target: a.target, icon: a.querySelector('svg').getBoundingClientRect().width };
  });
  assert.deepEqual({ ...about, icon: about.icon > 0 }, { last: true, h: 44, x: profileX, text: 'About', name: 'About Tabula Debate (opens a new tab)', href: 'about.html', target: '_blank', icon: true });
}

// Why: a signed-in person must not see a Sign in row.
test('signed in, the Account menu shows no Sign in row on phone or desktop', { timeout: 60000 }, async t => {
  const { page } = await visit(t, 'in');
  await page.waitForFunction(() => document.querySelector('#family-account [data-tabula-link=signin]').hidden);
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 740 });
    await page.locator('#family-account > summary').click();
    assert.equal(await page.locator('#family-account [data-tabula-link=profile]').isVisible(), true);
    assert.equal(await page.locator('#family-account [data-tabula-link=signin]').isVisible(), false, `width ${width}`);
    await page.keyboard.press('Escape');
  }
});

// Why: the phone menu rules must not change the desktop header.
test('desktop header keeps its icon buttons and hides the phone tool list', { timeout: 60000 }, async t => {
  const { page } = await visit(t);
  await page.setViewportSize({ width: 1280, height: 800 });
  assert.equal(await page.locator('#family-mobile-tools').evaluate(el => getComputedStyle(el).display), 'none');
  const settings = await page.locator('header #settings-btn').boundingBox();
  const iconSize = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--h-md')));
  assert.deepEqual([Math.round(settings.width), Math.round(settings.height)], [iconSize, iconSize], 'Settings stays a square icon button');
  assert.equal(await page.locator('header #settings-btn > svg').isVisible(), true);
  assert.equal((await page.locator('header #help-btn').textContent()).trim(), '?');
  assert.equal(await page.locator('#family-apps > summary > svg').isVisible(), true);
  await page.locator('#family-account > summary').click();
  const profile = await page.locator('#family-account [data-tabula-link=profile]').boundingBox();
  await aboutIsLast(page, Math.round(profile.x));
});

// The same pages with large text, in forced colours and for a screen reader.
async function open(t, { width = 390, height = 844, forcedColors = 'none', query = '' } = {}) {
  const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width, height }, isMobile: width < 820, hasTouch: width < 820, forcedColors, colorScheme: 'dark' });
  t.after(() => context.close());
  await context.addInitScript(() => localStorage.setItem('policyJudge.settings.v1', JSON.stringify({ setupDone: true, tourOffered: true, d2NoteShown: true, aiToolsNote: 'shown', recOn: false })));
  await context.route('**/api/**', (r) => r.fulfill({ status: 401, json: {} }));
  const page = await context.newPage();
  await page.goto(server.url + query); await page.evaluate(() => acctBoot); if (!query) await page.locator('#start-flow').click();
  return page;
}
// Only what is not large yet: a tab draws some rows again when it opens.
const doubleText = (page) => page.evaluate(() => { const all = [...document.querySelectorAll('body *')].filter((el) => !el.style.getPropertyPriority('font-size')), sizes = all.map((el) => parseFloat(getComputedStyle(el).fontSize)); all.forEach((el, i) => el.style.setProperty('font-size', sizes[i] * 2 + 'px', 'important')); });

// Why: without a name, a screen reader says only "edit text", and a judge can put a code or a debater on the wrong side.
test('every text box in Round setup has a name, with its side, in each format', async (t) => {
  const page = await open(t);
  await page.evaluate(() => showTab('setup'));
  const names = () => page.evaluate(() => [...document.querySelectorAll('#tab-setup [data-bind]')].filter((el) => el.matches('input:not([type="hidden"])') && el.checkVisibility()).map((el) => {
    const by = (el.getAttribute('aria-labelledby') || '').split(' ').filter(Boolean).map((id) => document.getElementById(id).textContent).join(' ');
    return by || (el.labels[0] ? el.labels[0].textContent : '') || el.getAttribute('aria-label') || '(no name: ' + el.dataset.bind + ')';
  }));
  const policy = await names();
  assert.deepEqual(policy.filter((n) => n.startsWith('(no name')), []);
  for (const n of ['Tournament', 'Round', 'Judge', 'Resolution', 'Affirmative Team code', 'Affirmative 1A', 'Negative Team code', 'Negative 2N']) assert.ok(policy.includes(n), n + ' in ' + policy);
  await page.evaluate(() => { R.format = 'pf'; renderFormatSetup(); });
  const pf = await names();
  for (const n of ['Pro Team code', 'Pro 1', 'Con 2']) assert.ok(pf.includes(n), n + ' in ' + pf);
  await page.evaluate(() => { R.format = 'ld'; renderFormatSetup(); });
  const ld = await names();
  for (const n of ['Affirmative Debater', 'Negative Debater']) assert.ok(ld.includes(n), n + ' in ' + ld);
  // The label is tied to its box: a tap on the word goes to the box.
  await page.locator('#setup-aff-team-label').click();
  assert.equal(await page.evaluate(() => document.activeElement.dataset.bind), 'aff.team');
});

// Why: a judge who reads with large text could not see the seconds of the clock, or read which place is open.
test('with text at 200% on a phone no menu word and no clock digit is covered, and no place scrolls sideways', async (t) => {
  for (const width of [320, 390]) {
    const page = await open(t, { width });
    await doubleText(page);
    const covered = await page.evaluate(() => {
      const text = (el) => { const g = document.createRange(); g.selectNodeContents(el); return g.getBoundingClientRect(); };
      const meet = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
      const nav = [...document.querySelectorAll('#nav button')], out = [];
      nav.forEach((a, i) => nav.slice(i + 1).forEach((b) => { if (meet(text(a), text(b))) out.push(a.textContent + ' x ' + b.textContent); }));
      for (const id of ['#t-start', '#mobile-clock', '#cur-label']) if (meet(text(document.querySelector('#clock')), document.querySelector(id).getBoundingClientRect())) out.push('clock x ' + id);
      return out;
    });
    assert.deepEqual(covered, [], width + ' px');
    // While the judge types an entry the header shows only the menu: it must not slide off the top or over the flow.
    await page.locator('#mobile-compose-toggle').click();
    await page.locator('#mobile-analytic').focus();
    await page.waitForFunction(() => document.body.classList.contains('mobile-typing'));
    const typing = await page.evaluate(() => { const b = [...document.querySelectorAll('#nav button')].map((el) => el.getBoundingClientRect()), h = document.querySelector('header').getBoundingClientRect(); return { top: Math.min(...b.map((x) => x.top)) - h.top, bottom: h.bottom - Math.max(...b.map((x) => x.bottom)) }; });
    assert.ok(typing.top >= -1 && typing.bottom >= -1, 'typing at ' + width + ' px: ' + JSON.stringify(typing));
    for (const tab of ['setup', 'flow', 'ballot', 'log', 'ai']) {
      await page.evaluate((id) => showTab(id), tab); await doubleText(page);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth) <= width, tab + ' at ' + width + ' px: ' + await page.evaluate(() => document.documentElement.scrollWidth));
    }
  }
});

// Why: "Pro Constructive" is long; with large text it pushed the last digit of the clock off the screen, so 4:00 read as 4:0.
test('with text at 200% on a phone the clock and the save words stay on the screen in every format, also with a long speech name', async (t) => {
  for (const width of [320, 360, 390]) for (const big of [false, true]) {
    for (const format of ['policy-hs', 'ld', 'pf']) {
      const page = await open(t, { width });
      await page.evaluate((f) => { R = freshRound(undefined, L.getFormat(f)); R.started = true; save(); renderFlow(); renderSpeeches(); renderClock(); renderPrep(); }, format);
      await page.locator('#mobile-compose-toggle').click();
      await page.fill('#mobile-analytic', 'Transit');
      if (big) await doubleText(page);
      const off = await page.evaluate(() => {
        const text = (el) => { const g = document.createRange(); g.selectNodeContents(el); return g.getBoundingClientRect(); }, clock = text(document.querySelector('#clock')), out = [];
        for (const id of ['#cur-label', '#clock', '.mobile-save', '#t-start', '#mobile-clock']) { const r = text(document.querySelector(id)); if (!r.width || r.left < 0 || r.right > innerWidth) out.push(id + ' ' + Math.round(r.left) + '-' + Math.round(r.right)); }
        for (const id of ['#cur-label', '#t-start', '#mobile-clock']) { const r = document.querySelector(id).getBoundingClientRect(); if (Math.min(r.right, clock.right) - Math.max(r.left, clock.left) > 1 && Math.min(r.bottom, clock.bottom) - Math.max(r.top, clock.top) > 1) out.push('clock x ' + id); }
        return out;
      });
      assert.deepEqual(off, [], format + ' at ' + width + (big ? ' large' : ''));
      await page.context().close();
    }
  }
});

// Why: at normal size the four places stay on one line, as before, or every phone page loses a row of the screen.
test('at normal size the phone menu is one row of four buttons', async (t) => {
  for (const width of [320, 390]) {
    const page = await open(t, { width });
    const v = await page.evaluate(() => { const b = [...document.querySelectorAll('#nav button')].map((el) => el.getBoundingClientRect()); return { rows: new Set(b.map((r) => Math.round(r.top))).size, widths: b.map((r) => r.width), header: document.querySelector('header').getBoundingClientRect().height }; });
    // CHANGED: each word gets the width it needs, so a wider font fits (was: Math.max(...v.widths) - Math.min(...v.widths) < 1.5).
    assert.equal(v.rows, 1); assert.ok(Math.min(...v.widths) >= 40, String(v.widths)); assert.ok(v.header <= 53, String(v.header));
  }
});

// Why: forced colours remove the backgrounds, and every place, tab and argument sheet then looked the same.
test('in forced colours the open place, Decide tab and argument sheet look different from the others', async (t) => {
  const page = await open(t, { width: 1280, height: 800, forcedColors: 'active' });
  const differs = (on, off) => page.evaluate(([a, b]) => getComputedStyle(document.querySelector(a)).backgroundColor !== getComputedStyle(document.querySelector(b)).backgroundColor, [on, off]);
  assert.equal(await differs('#nav button[aria-current]', '#nav button:not([aria-current])'), true, 'place');
  assert.equal(await differs('#flow-tabs button.on', '#flow-tabs button:not(.on)'), true, 'sheet');
  // The focus ring keeps a system colour too, also when the app's own theme does not match the contrast theme.
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  await page.keyboard.press('Tab');
  for (const sel of ['#nav button[aria-current]', '#flow-tabs button.on']) {
    await page.locator(sel).focus();
    assert.equal(await page.locator(sel).evaluate((el) => { const probe = document.createElement('i'); probe.style.cssText = 'forced-color-adjust:none;color:CanvasText'; document.body.append(probe); const same = getComputedStyle(el).outlineColor === getComputedStyle(probe).color; probe.remove(); return same; }), true, 'ring on ' + sel);
  }
  // The phone's Compare and Check buttons too: pressed is filled.
  const phone = await open(t, { forcedColors: 'active' });
  await phone.locator('#mobile-compare').click();
  assert.equal(await phone.evaluate(() => getComputedStyle(document.querySelector('#mobile-compare')).backgroundColor !== getComputedStyle(document.querySelector('#mobile-check')).backgroundColor), true, 'Compare');
  await page.evaluate(() => showTab('ballot'));
  assert.equal(await differs('#subnav button[aria-current]', '#subnav button:not([aria-current])'), true, 'Decide tab');
});

// Why: a judge who types an entry by keyboard could not see the date and notes boxes: the clock bar covered them.
test('Tab through a new entry on a laptop never leaves the box behind the clock bar', async (t) => {
  for (const [height, big] of [[768, true], [560, false]]) {
    const page = await open(t, { width: 1366, height });
    if (big) await doubleText(page);
    await page.locator('#flow textarea').first().focus();
    for (let i = 0; i < 5; i++) {
      await page.keyboard.press('Tab');
      const v = await page.evaluate(() => { const r = document.activeElement.getBoundingClientRect(); return { in: Boolean(document.activeElement.closest('#flow')), name: document.activeElement.name || document.activeElement.textContent, bottom: r.bottom, bar: document.querySelector('.roundbar').getBoundingClientRect().top }; });
      if (v.in) assert.ok(v.bottom <= v.bar, JSON.stringify(v) + ' at ' + height);
    }
  }
});

// Why: words under their checkbox read as a label for the next line, so a judge may print the wrong parts.
test('on a phone each print choice has its words beside the checkbox', async (t) => {
  const page = await open(t);
  await page.evaluate(() => { showTab('ballot'); document.querySelector('#print-btn').click(); });
  const beside = await page.locator('#print-ai').evaluate((box) => { const g = document.createRange(); g.selectNodeContents(box.parentElement.lastChild); return g.getBoundingClientRect().left >= box.getBoundingClientRect().right; });
  assert.equal(beside, true);
});

// Why: a judge with large text could not reach Settings or About: the end of the menu was under the clock bar.
test('with text at 200% on a phone the last row of the account menu can be reached', async (t) => {
  for (const [width, height] of [[320, 568], [390, 664], [390, 844]]) {
    const page = await open(t, { width, height });
    await doubleText(page);
    for (const tab of ['flow', 'ballot']) {
      await page.evaluate((id) => { showTab(id); document.querySelector('#family-account').open = true; }, tab); await doubleText(page);
      await page.waitForTimeout(100); // the measured header and clock bar heights
      const v = await page.evaluate(() => { const panel = document.querySelector('#family-account > .account-nav-panel'); panel.scrollTop = panel.scrollHeight; const r = panel.querySelector('.account-about').getBoundingClientRect(), bar = document.querySelector('.roundbar'); return { bottom: r.bottom, end: bar.checkVisibility() ? bar.getBoundingClientRect().top : innerHeight, top: panel.getBoundingClientRect().top - document.querySelector('header').getBoundingClientRect().bottom }; });
      assert.ok(v.bottom <= v.end && v.top >= -2, tab + ' at ' + width + 'x' + height + ': ' + JSON.stringify(v));
      await page.evaluate(() => { document.querySelector('#family-account').open = false; });
    }
  }
});

// Why: a format button over "History" hides the word and takes the tap: the judge opens Round setup and not the saved ballots.
test('the format button and the clock never cover the menu: on a tablet, and on a laptop with text at 200%', async (t) => {
  for (const [width, big] of [[820, false], [860, false], [880, false], [912, false], [960, false], [1024, false], [1366, false], [1024, true], [1366, true]]) for (const clock of [false, true]) {
    const page = await open(t, { width, height: 768 }), at = width + (big ? ' large' : '') + (clock ? ' clock' : '');
    for (const format of ['policy-hs', 'ld', 'pf']) {
      await page.evaluate((f) => { R = freshRound(undefined, L.getFormat(f)); showTab('flow'); }, format);
      if (clock) await page.locator('#t-start').click();
      await page.evaluate(() => showTab('setup'));
      if (clock) await page.locator('#clock-chip').waitFor(); // the running clock shows in the header off Flow
      if (big) await doubleText(page);
      const v = await page.evaluate(() => {
        const row = [...document.querySelectorAll('.hrow > *:not(.spacer)')].filter((el) => el.checkVisibility()).map((el) => [el.id || el.className, el.getBoundingClientRect()]), over = [];
        row.forEach(([a, x], i) => row.slice(i + 1).forEach(([b, y]) => { if (x.right > y.left + 1 && y.right > x.left + 1 && x.bottom > y.top + 1 && y.bottom > x.top + 1) over.push(a + ' x ' + b); }));
        const nav = document.querySelector('#nav');
        return { over, seen: nav.clientWidth / nav.scrollWidth, header: document.querySelector('header').getBoundingClientRect().height, wide: document.documentElement.scrollWidth };
      });
      assert.deepEqual(v.over, [], format + ' at ' + at);
      assert.ok(v.wide <= width, at); assert.ok(v.seen > 0.4, 'the menu keeps room at ' + at + ': ' + v.seen);
      if (!big) assert.ok(v.header <= 53, 'one line at normal size: ' + v.header);
      if (!big) assert.equal(v.seen, 1, 'the whole menu shows at ' + format + ' ' + at);
      // Where the menu does scroll, the open place is in view.
      await page.evaluate(() => showTab('log'));
      const open = await page.evaluate(() => { const n = document.querySelector('#nav').getBoundingClientRect(), b = document.querySelector('#nav [aria-current]').getBoundingClientRect(); return b.left >= n.left - 1 && b.right <= n.right + 1; });
      assert.equal(open, true, 'the open place at ' + format + ' ' + at);
    }
    // A menu that opens off the left edge cannot be read.
    for (const [id, panel] of [['#family-account', '#family-account > .account-nav-panel'], ['#family-apps', '#family-apps > .account-nav-panel']]) {
      await page.evaluate((x) => { document.querySelector(x).open = true; }, id);
      const box = await page.locator(panel).boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= width, id + ' at ' + at + ': ' + JSON.stringify(box));
      await page.evaluate((x) => { document.querySelector(x).open = false; }, id);
    }
  }
});

// Why: a judge who fills in the ballot on a phone saw no clock at all: it sat in the closed Account menu.
test('on a phone a running clock has the second line of the header off Flow, always in view, and a tap goes to Start', async (t) => {
  for (const [width, height, pill, big] of [[390, 664], [360, 640], [320, 640], [390, 664, true], [320, 640, true], [390, 664, true, true], [320, 640, true, true]]) {
    const page = await open(t, { width, height }), at = [width, pill && 'My rounds', big && 'large'].filter(Boolean).join(' ');
    // The place of the My rounds button (js/assigned.js), which shares the line.
    if (pill) await page.evaluate(() => { const b = document.createElement('button'); b.className = 'clock-chip asg-pill-btn'; b.id = 'asg-pill'; b.textContent = 'My rounds'; document.querySelector('.hrow > .family-navigation').before(b); });
    await page.evaluate(() => showTab('flow')); if (big) await doubleText(page);
    const flow = await page.evaluate(() => document.querySelector('#clock-chip').checkVisibility());
    await page.evaluate(() => { document.querySelector('#t-start').click(); });
    assert.equal(flow || await page.locator('#clock-chip').isVisible(), false, 'Flow has its own clock at ' + at);
    for (const place of ['setup', 'decide', 'log']) {
      await page.evaluate((p) => showTab(p), place); await page.locator('#clock-chip').waitFor();
      await page.evaluate(() => scrollTo(0, 400)); await page.waitForTimeout(50);
      const v = await page.evaluate(() => {
        const el = (q) => document.querySelector(q), box = (q) => el(q).getBoundingClientRect(), chip = box('#clock-chip'), nav = box('#nav'), head = box('header'), other = el('#asg-pill') && box('#asg-pill');
        const cut = ['#clock-chip', '#asg-pill'].filter((q) => el(q) && (el(q).scrollWidth > el(q).clientWidth + 1 || el(q).scrollHeight > el(q).clientHeight + 1));
        return { h: chip.height, under: chip.top >= nav.bottom - 1, inHead: chip.top >= 0 && chip.bottom <= head.bottom + 1 && head.top === 0, side: chip.left >= 0 && chip.right <= innerWidth, apart: !other || chip.right <= other.left, cut,
          wide: document.documentElement.scrollWidth <= innerWidth, menu: Boolean(el('#family-account #clock-chip')), known: Math.ceil(head.height) + 'px' === document.documentElement.style.getPropertyValue('--header-h') };
      });
      assert.ok(v.h >= 44, at); if (!big) assert.equal(v.h, 44, at);
      assert.deepEqual({ ...v, h: 0 }, { h: 0, under: true, inHead: true, side: true, apart: true, cut: [], wide: true, menu: false, known: true }, place + ' at ' + at);
    }
    await page.locator('#clock-chip').click();
    await page.waitForFunction(() => document.body.dataset.place === 'flow' && ['cv-start', 't-start'].includes(document.activeElement.id));
    assert.equal(await page.locator('#clock-chip').isVisible(), false, at);
    await page.close();
  }
});

// Why: the header is higher with the clock on. A line of text behind it is typed blind.
test('with the clock line on, the text box a judge types in clears the header, with the keyboard open too', async (t) => {
  for (const [width, height] of [[390, 664], [320, 640]]) {
    const page = await open(t, { width, height });
    await page.evaluate(() => { showTab('flow'); document.querySelector('#t-start').click(); showTab('decide'); }); await page.locator('#clock-chip').waitFor();
    await page.setViewportSize({ width, height: 380 }); // the space an open keyboard leaves
    const box = page.locator('#b-rfd'); await box.focus();
    await box.evaluate((el) => { el.value = 'One line.\n'.repeat(3); el.setSelectionRange(0, 0); scrollBy(0, el.getBoundingClientRect().top - 30); }); // its first line is now behind the header
    await page.keyboard.type('x'); await page.waitForTimeout(100);
    const v = await box.evaluate((el) => ({ top: el.getBoundingClientRect().top + parseFloat(getComputedStyle(el).paddingTop), head: document.querySelector('header').getBoundingClientRect().bottom, bar: document.querySelector('.ballot-bar').getBoundingClientRect().top }));
    assert.ok(v.top >= v.head - 1 && v.top < v.bar, width + ': ' + JSON.stringify(v));
    await page.close();
  }
});

// Why: a keyboard judge must see the word that Enter will open. A browser does not scroll a word that is half in view.
test('Tab and Shift+Tab along a menu that scrolls show each word in full, and a click opens the place under the pointer', async (t) => {
  const page = await open(t, { width: 1024, height: 768 });
  await page.locator('#t-start').click(); await page.evaluate(() => showTab('setup')); await page.locator('#clock-chip').waitFor(); await doubleText(page);
  assert.ok(await page.evaluate(() => { const n = document.querySelector('#nav'); return n.scrollWidth > n.clientWidth + 20; }), 'the menu scrolls here');
  await page.locator('.hrow .brand').focus();
  const cut = async () => page.evaluate(() => { const b = document.activeElement, n = document.querySelector('#nav').getBoundingClientRect(), r = b.getBoundingClientRect(); return b.closest('#nav') ? [b.textContent, r.left >= n.left - 1 && r.right <= n.right + 1] : null; });
  const seen = [];
  for (const key of ['Tab', 'Tab', 'Tab', 'Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab']) { await page.keyboard.press(key); seen.push(await cut()); }
  assert.deepEqual(seen, ['Flow', 'Round', 'Decide', 'History', 'Decide', 'Round', 'Flow'].map((n) => [n, true]));
  const box = await page.locator('#nav button').nth(1).boundingBox();
  await page.mouse.click(box.x + 12, box.y + box.height / 2);
  assert.equal(await page.evaluate(() => document.body.dataset.place), 'setup');
});

// Why: the demo points at the next button with a ring; a cut ring looks like a drawing fault and points at nothing.
test('the demo ring around a menu button has room on each side, on the first and the last button too', async (t) => {
  const page = await open(t, { width: 1366, height: 768, query: '?demo=policy' });
  await page.locator('#nav .demo-target').first().waitFor();
  const room = await page.evaluate(() => { const s = getComputedStyle(document.querySelector('#nav .demo-target')), need = parseFloat(s.outlineWidth) + parseFloat(s.outlineOffset), n = document.querySelector('#nav').getBoundingClientRect(), b = [...document.querySelectorAll('#nav button')], first = b[0].getBoundingClientRect(), last = b.at(-1).getBoundingClientRect(); return { need, sides: [first.top - n.top, n.bottom - first.bottom, first.left - n.left, n.right - last.right] }; });
  assert.ok(room.need > 0 && room.sides.every((x) => x >= room.need - 0.5), JSON.stringify(room));
});

// Why: a third Decide tab made the whole ballot page scroll sideways with large text.
test('with text at 200% on a phone the Decide tabs wrap and the ballot does not scroll sideways, in the demo too', async (t) => {
  const page = await open(t, { width: 320, query: '?demo=policy' });
  await page.waitForFunction(() => typeof demoOn !== 'undefined' && demoOn);
  // The "Weigh as" list on Analysis has long choices: it must not be wider than the phone.
  await page.evaluate(() => showTab('analysis')); await doubleText(page);
  assert.ok(await page.locator('#lens-pick').isVisible());
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth) <= 320, 'Analysis: ' + await page.evaluate(() => document.documentElement.scrollWidth));
  await page.evaluate(() => showTab('ballot')); await doubleText(page);
  assert.ok(await page.locator('#subnav button:visible').count() >= 3, 'the demo shows three Decide tabs');
  assert.ok(await page.evaluate(() => Math.max(...[...document.querySelectorAll('#subnav button')].map((b) => b.getBoundingClientRect().right))) <= 320);
});

// Why: a note squeezed into a narrow column beside its words is hard to read on a phone.
test('on a phone a setting with a grey note keeps its words in one full column', async (t) => {
  const page = await open(t, { width: 320 });
  await page.evaluate(() => showTab('ai'));
  const rows = await page.locator('#tab-ai .check-row:has(> .muted)').evaluateAll((els) => els.map((el) => getComputedStyle(el).flexWrap));
  assert.ok(rows.length > 0); assert.deepEqual([...new Set(rows)], ['wrap']);
});

// Why: after Open the sheet was drawn again and the focus was lost, so a keyboard judge started from the top of the page.
test('Send to students by keyboard: Enter opens the code, and the focus goes to the result or to what must be fixed', async (t) => {
  const page = await open(t, { width: 1366, height: 768 });
  const debaters = (names) => names.map((name, i) => ({ id: name[0] + i, name }));
  let answer = { status: 404, json: {} };
  await page.route('**/api/v1/practice/slots/**', (r) => r.fulfill(answer));
  await page.evaluate(() => { acctProfile = { displayName: 'Judge', paradigm: '', programs: [{ id: 'school_123456', name: 'Example Team', role: 'judge', practiceSend: true }] }; R.programId = 'school_123456'; showTab('ballot'); renderPracticeSlot(); });
  await page.locator('#slot-btn').focus(); await page.keyboard.press('Enter');
  const focus = () => page.evaluate(() => document.activeElement.id);
  assert.equal(await focus(), 'slot-code');
  await page.keyboard.type('ABC'); await page.keyboard.press('Enter');
  await page.locator('#slot-card [role="alert"]').waitFor(); assert.equal(await focus(), 'slot-code');
  await page.keyboard.press('Control+A'); await page.keyboard.type('ABCD2345'); await page.keyboard.press('Enter');
  await page.locator('#slot-card [role="alert"]', { hasText: 'No round has that code' }).waitFor(); assert.equal(await focus(), 'slot-code');
  // Enter held down asks once, and while the answer is slow the focus and the words stay in the sheet.
  let calls = 0, go;
  await page.unroute('**/api/v1/practice/slots/**');
  await page.route('**/api/v1/practice/slots/**', async (r) => { calls++; await new Promise((ok) => { go = ok; }); await r.fulfill(answer); });
  await page.keyboard.down('Enter'); await page.locator('#slot-wait').waitFor(); assert.equal(await focus(), 'slot-wait');
  // The answer for a closed sheet never shows in the next one.
  await page.keyboard.up('Enter'); await page.keyboard.press('Escape'); await page.locator('#slot-btn').focus(); await page.keyboard.press('Enter');
  const late = page.waitForResponse('**/api/v1/practice/slots/**'); go(); await late; await page.waitForTimeout(50);
  assert.equal(await page.locator('#slot-card [role="alert"]').count(), 0); assert.equal(await focus(), 'slot-code');
  await page.keyboard.type('ABCD2345');
  for (let i = 0; i < 4; i++) { const next = page.waitForResponse('**/api/v1/practice/slots/**', { timeout: 500 }).catch(() => null); await page.keyboard.down('Enter'); await page.waitForTimeout(20); go(); await next; }
  await page.keyboard.up('Enter'); assert.equal(calls, 2, 'one press asks once');
  await page.unroute('**/api/v1/practice/slots/**'); await page.route('**/api/v1/practice/slots/**', (r) => r.fulfill(answer));
  answer = { status: 200, json: { id: 'round_1234', aff: debaters(['Avery Chen', 'Kai Moss']), neg: debaters(['Sam Ortiz', 'Lee Park']), ballotCount: 2, debaterCount: 4 } };
  await page.keyboard.press('Enter');
  await page.locator('#slot-count').waitFor(); assert.equal(await focus(), 'slot-count', 'the line that says who gets the ballot');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.slotPts), 'A0', 'Tab goes on to the first points box');
  // Enter held down on Send: one send, and the result stays on the screen.
  const hold = async () => { await page.locator('#slot-send').focus(); await page.keyboard.down('Enter'); for (let i = 0; i < 12; i++) { await page.waitForTimeout(20); await page.keyboard.down('Enter'); } await page.keyboard.up('Enter'); };
  calls = 0; await page.unroute('**/api/v1/practice/slots/**'); await page.route('**/api/v1/practice/slots/**', (r) => { calls++; return r.fulfill(answer); });
  await page.evaluate(() => { R.ballot.winner = 'aff'; R.ballot.rfd = 'Aff won.'; });
  answer = { status: 500, json: {} };
  await hold(); assert.equal(calls, 1); await page.locator('#slot-card [role="alert"]').waitFor(); assert.equal(await focus(), 'slot-send');
  answer = { status: 200, json: { ok: true, sentTo: ['A0', 'S0'], sentCount: 2 } };
  await hold(); assert.equal(calls, 2); assert.equal(await focus(), 'slot-done'); assert.match(await page.locator('#slot-card [role="status"]').textContent(), /^Sent to 2 of 4/);
});

// Why: a practice round may come without a ballot count; the sheet then has no count line, and a keyboard judge must not
// lose the place and start from the top of the page.
test('Send to students with no ballot count: the focus goes to the first side, and Tab goes on to its points', async (t) => {
  const page = await open(t, { width: 1366, height: 768 });
  const json = { id: 'round_1234', aff: [{ id: 'A0', name: 'Avery Chen' }], neg: [{ id: 'S0', name: 'Sam Ortiz' }], ballotCount: null };
  await page.route('**/api/v1/practice/slots/**', (r) => r.fulfill({ status: 200, json }));
  await page.evaluate(() => { acctProfile = { displayName: 'Judge', paradigm: '', programs: [{ id: 'school_123456', name: 'Example Team', role: 'judge', practiceSend: true }] }; R.programId = 'school_123456'; showTab('ballot'); renderPracticeSlot(); });
  await page.locator('#slot-btn').focus(); await page.keyboard.press('Enter');
  await page.keyboard.type('ABCD2345'); await page.keyboard.press('Enter');
  await page.locator('#slot-aff').waitFor();
  assert.equal(await page.locator('[data-slot-count]').count(), 0);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'slot-aff');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.slotPts), 'A0');
});

// Why: with large text the team code was cut to "(..." and a judge could not check which team wins.
test('with text at 200% on a phone the team code in the winner buttons shows in full', async (t) => {
  for (const width of [320, 390]) {
    const page = await open(t, { width });
    await page.evaluate(() => { R.aff.team = 'Lakeside AB'; R.neg.team = 'Hillview CD'; showTab('ballot'); }); await doubleText(page);
    const v = await page.locator('.win-code').evaluateAll((els) => els.map((el) => [el.textContent, el.scrollWidth <= el.clientWidth + 1]));
    await page.locator('input[name="winner"][value="neg"]').check({ force: true });
    assert.equal(await page.locator('.win-card').evaluateAll((els) => els.every((el) => el.scrollWidth <= el.clientWidth + 1)), true, 'the picked words fit at ' + width);
    assert.equal(v.length, 2); for (const [text, whole] of v) assert.equal(whole, true, text + ' at ' + width);
  }
});

// Why: one long team code without spaces made the whole ballot scroll sideways.
test('a long team code without spaces does not widen the ballot on a phone', async (t) => {
  const page = await open(t, { width: 390 });
  await page.evaluate(() => { R.aff.team = 'W'.repeat(45); showTab('ballot'); });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth) <= 390);
});

// Why: when the picked half grew, the ballot below it moved under the judge's finger.
test('picking a winner on a phone does not change the height of the winner buttons', async (t) => {
  for (const width of [320, 390]) for (const [aff, neg] of [['Lakeside AB', 'Hillview CD'], ['Lakeside Preparatory Academy ABC', 'Mt CD'], ['', '']]) {
    const page = await open(t, { width });
    await page.evaluate(([a, n]) => { R.aff.team = a; R.neg.team = n; showTab('ballot'); }, [aff, neg]);
    const height = () => page.locator('.win-seg').evaluate((el) => el.getBoundingClientRect().height);
    const before = await height();
    for (const side of ['aff', 'neg']) { await page.locator(`input[name="winner"][value="${side}"]`).check({ force: true }); assert.equal(await height(), before, `${aff || 'no code'}, ${side} at ${width}`); }
  }
});

// Why: a judge who closed the sheet during the send never learned if the students got the ballot.
test('Send to students: when the sheet is closed before the answer, the page says if the ballot was sent', async (t) => {
  const page = await open(t, { width: 390 });
  let go, answer = { status: 200, json: { ok: true, sentTo: [], sentCount: 2 } };
  await page.route('**/api/v1/practice/slots/**', async (r) => { await new Promise((ok) => { go = ok; }); await r.fulfill(answer); });
  await page.evaluate(() => { acctProfile = { displayName: 'Judge', paradigm: '', programs: [{ id: 'school_123456', name: 'Example Team', role: 'judge', practiceSend: true }] }; R.programId = 'school_123456'; R.ballot.winner = 'aff'; R.ballot.rfd = 'Aff won.'; showTab('ballot'); renderPracticeSlot(); });
  for (const [reopen, status, text] of [[false, 200, /^Ballot sent\./], [true, 500, /^Ballot not sent\./]]) {
    answer = { status, json: status === 200 ? answer.json : {} };
    await page.evaluate(() => { openSlotSheet(); slot.round = { id: 'round_1234', aff: [{ id: 'A0', name: 'Avery Chen' }], neg: [{ id: 'S0', name: 'Sam Ortiz' }] }; slot.code = 'ABCD2345'; slot.count = { n: 2, of: 2 }; drawSlotSheet(); });
    const asked = page.waitForRequest('**/api/v1/practice/slots/**');
    await page.locator('#slot-send').click(); await asked; await page.keyboard.press('Escape');
    if (reopen) await page.evaluate(() => openSlotSheet());
    go(); await page.locator('#toasts, .toasts').getByText(text).first().waitFor();
    if (reopen) assert.equal(await page.locator('#slot-card [role="alert"]').count(), 0);
  }
});
