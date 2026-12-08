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
