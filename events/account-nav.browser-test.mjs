import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, extname } from 'node:path';
import { build } from '../build-events.mjs';
import { loadEventData } from './js/data.js';
import { createRoom } from './js/room.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const HOST = 'https://events.tabulaspeech.dev';
const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const DATA = await loadEventData(async (p) => JSON.parse(readFileSync(new URL(p, import.meta.url))));

// Test seam: accountOn serves the school-account switch as on, so the account menu tests run against the real page.
async function fixture(t, { accountOn = false, ...options } = {}) {
  const temp = mkdtempSync(join(tmpdir(), 'events-navigation-'));
  const out = build(join(temp, 'build'));
  const browser = await chromium.launch();
  const context = await browser.newContext({ serviceWorkers: 'block', ...options });
  const requests = [], errors = [];
  context.on('request', (request) => requests.push({ method: request.method(), url: request.url() }));
  context.on('page', (page) => page.on('pageerror', (e) => errors.push(e.message)));
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== HOST) {
      if (url.pathname === '/signin/') return route.fulfill({ contentType: 'text/html', body: '<a href="' + url.searchParams.get('return') + '">Return to Events</a>' });
      return route.fulfill({ contentType: 'text/html', body: '<h1>Account destination fixture</h1>' });
    }
    if (accountOn && url.pathname === '/js/account-flags.js') return route.fulfill({ contentType: 'text/javascript', body: 'export const SCHOOL_ACCOUNT_ON = true;\n' });
    const file = join(out, url.pathname === '/' ? 'index.html' : url.pathname);
    if (!existsSync(file)) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ contentType: MIME[extname(file)] || 'application/octet-stream', body: readFileSync(file) });
  });
  t.after(async () => { await browser.close(); rmSync(temp, { recursive: true, force: true }); });
  return { context, requests, errors, page: await context.newPage() };
}
async function ready(page, hash = '#/') {
  await page.goto(HOST + '/' + hash);
  await page.locator('html[data-ready="true"]').waitFor();
}
async function shot(page, name) {
  if (!process.env.EVENTS_NAV_EVIDENCE) return;
  mkdirSync(process.env.EVENTS_NAV_EVIDENCE, { recursive: true });
  await page.screenshot({ path: join(process.env.EVENTS_NAV_EVIDENCE, name + '.png') });
}

async function prepareMenu(page, id) {
  if (page.viewportSize().width > 560) return;
  const account = page.locator('#account-menu');
  if (await account.evaluate(el => el.open)) await account.locator(':scope > summary').click();
  if (id === 'apps-menu') await account.locator(':scope > summary').click();
}
async function clickMenu(page, id) { await prepareMenu(page, id); await page.locator('#' + id + ' > summary').click(); }
// Why: users on phones and keyboards need every exit to be visible, reachable and dismissible.
test('Apps and Account menus fit desktop and small phones in both themes', { timeout: 90000 }, async (t) => {
  const { page, errors } = await fixture(t, { accountOn: true });
  await ready(page);
  for (const [width, height] of [[1440, 900], [390, 740], [320, 320]]) for (const theme of ['light', 'dark']) {
    await page.setViewportSize({ width, height });
    await page.evaluate((theme) => document.documentElement.dataset.theme = theme, theme);
    for (const id of ['apps-menu', 'account-menu']) {
      await prepareMenu(page, id);
      const summary = page.locator('#' + id + ' > summary');
      await summary.focus(); await page.keyboard.press('Enter');
      await page.waitForFunction((id) => document.getElementById(id).open, id);
      assert.equal(await page.locator('.account-nav-menu[open]').count(), width <= 560 && id === 'apps-menu' ? 2 : 1);
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => document.activeElement.tagName), 'A');
      const box = await page.locator(width <= 560 && id === 'apps-menu' ? '#account-menu > nav' : '#' + id + ' > nav').boundingBox();
      assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= height, JSON.stringify({ width, height, box }));
      for (const a of await page.locator('#' + id + ' a:visible').all()) {
        await a.focus(); await a.scrollIntoViewIfNeeded();
        const target = await a.boundingBox();
        assert.ok(target.height >= 44 && target.x >= 0 && target.x + target.width <= width);
        assert.ok(target.y >= box.y && target.y + target.height <= box.y + box.height);
      }
      await shot(page, `${id}-${width}-${theme}`);
      await page.keyboard.press('Escape');
      assert.equal(await summary.evaluate((el) => el === document.activeElement), true);
      assert.equal(await page.locator('.account-nav-menu[open]').count(), width <= 560 && id === 'apps-menu' ? 1 : 0);
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  }
  await clickMenu(page, 'apps-menu');
  await page.locator('#account-menu > summary').click();
  assert.equal(await page.locator('#apps-menu').getAttribute('open'), null);
  await page.locator('#nav-history').focus();
  assert.equal(await page.locator('.account-nav-menu[open]').count(), 0);
  assert.deepEqual(errors, []);
});

// Why: changing apps must not lose an unsaved setup draft or send its contents to another service.
test('account and app exits retain the setup draft without session or network writes', { timeout: 60000 }, async (t) => {
  const { context, page, requests } = await fixture(t, { accountOn: true });
  for (const exit of [{ menu: 'apps-menu', label: 'Tabula home', path: '/' }, { menu: 'account-menu', label: 'Profile', path: '/profile/' }, { menu: 'account-menu', label: 'Your teams', path: '/teams/' }]) {
    await ready(page, '#/new/hi');
    await page.locator('#setup-paste').fill('A12\tExample speaker\tExample title');
    await page.locator('#setup-round').fill('Round draft');
    await clickMenu(page, exit.menu);
    const opened = context.waitForEvent('page');
    await page.getByRole('link', { name: exit.label, exact: false }).click();
    const home = await opened;
    await home.waitForLoadState();
    assert.equal(home.url(), 'https://my.tabulaspeech.dev' + exit.path);
    assert.equal(await page.locator('#setup-round').inputValue(), 'Round draft');
    assert.equal(await page.locator('#setup-paste').inputValue(), 'A12\tExample speaker\tExample title');
    assert.equal(page.url(), HOST + '/#/new/hi');
    await home.close();
  }
  await context.setOffline(true);
  await page.locator('#account-menu > summary').click();
  // Account marketing copy was removed at Connor's request; the app's offline chip remains.
  await page.locator('#offline-chip').waitFor();
  assert.equal(await page.locator('[data-account-note]').count(), 0);
  assert.equal(await page.locator('#setup-round').inputValue(), 'Round draft');
  assert.deepEqual(requests.filter((r) => r.method !== 'GET'), []);
  assert.ok(requests.every((r) => !r.url.includes('Example') && !r.url.includes('Round%20draft')));
});

// Why: returning from sign-in must keep the room stage, comments and running clock without two writers.
test('sign-in returns to the exact room and the existing single-writer guard protects it', { timeout: 60000 }, async (t) => {
  const { context, page, requests } = await fixture(t, { accountOn: true });
  let n = 0;
  const room = createRoom({ event: DATA.events.get('hi'), profile: DATA.profiles.get('nsda-district'), entries: [{ code: 'A12' }], round: 'Round 1', now: Date.now(), makeId: (prefix) => prefix + (++n) });
  await ready(page);
  await page.evaluate((room) => localStorage.setItem('tabulaEvents.rooms.v1', JSON.stringify([room])), room);
  await page.goto(HOST + '/#/round/' + room.id + '/judge');
  await page.locator('#notes').fill('Keep this comment.');
  await page.locator('[data-tact="startstop"]').first().click();
  const before = await page.evaluate(() => localStorage.getItem('tabulaEvents.rooms.v1'));
  await page.locator('#account-menu > summary').click();
  const signin = new URL(await page.locator('[data-events-signin]').getAttribute('href'));
  assert.equal(signin.searchParams.get('return'), page.url());
  const opened = context.waitForEvent('page');
  await page.locator('[data-events-signin]').click();
  const returned = await opened;
  await returned.getByRole('link', { name: 'Return to Events' }).click();
  await returned.getByRole('heading', { name: 'Events is open in another tab' }).waitFor();
  assert.equal(await page.locator('#notes').inputValue(), 'Keep this comment.');
  assert.equal(await page.evaluate(() => localStorage.getItem('tabulaEvents.rooms.v1')), before);
  await page.close();
  await returned.getByRole('button', { name: 'Retry', exact: true }).click();
  await returned.locator('#notes').waitFor();
  assert.equal(returned.url(), signin.searchParams.get('return'));
  assert.equal(await returned.locator('#notes').inputValue(), 'Keep this comment.');
  assert.deepEqual(requests.filter((r) => r.method !== 'GET'), []);
});

// Why: sample work is page-local, so account navigation must keep the original sample instead of reloading it.
test('sample account exit keeps the exact practice screen and edits open', { timeout: 60000 }, async (t) => {
  const { context, page } = await fixture(t, { accountOn: true });
  await page.goto(HOST + '/?demo=events');
  await page.locator('[data-chapters]').selectOption('2');
  await page.locator('[data-demo="try"]').click();
  // The guide routes to the practice room after the click; type only once that screen has rendered.
  await page.waitForFunction(() => document.querySelector('#screen').dataset.routing === 'false');
  await page.locator('#notes').fill('My sample practice comment.');
  const screen = page.url();
  await page.locator('#account-menu > summary').click();
  assert.equal(await page.locator('[data-events-signin]').count(), 0);
  await page.getByText('Sign in from Tabula home. Keep this tab open to keep your sample.').waitFor();
  const opened = context.waitForEvent('page');
  await page.locator('#account-menu').getByRole('link', { name: 'Tabula home', exact: false }).click();
  const home = await opened; await home.waitForLoadState();
  assert.equal(home.url(), 'https://my.tabulaspeech.dev/');
  assert.equal(page.url(), screen);
  assert.equal(await page.locator('#notes').inputValue(), 'My sample practice comment.');
});

// Why: judges must recognise Events and reach its home even when the phone header has both family menus.
test('the product mark remains visible beside family controls and above phone task navigation', { timeout: 60000 }, async (t) => {
  const { page } = await fixture(t, { accountOn: true });
  await ready(page);
  for (const [width, height] of [[1440, 900], [1024, 768], [820, 740], [560, 740], [390, 740], [320, 320]]) {
    await page.setViewportSize({ width, height });
    const brand = page.getByRole('link', { name: 'Tabula Speech Events', exact: true });
    const mark = await brand.locator('svg').boundingBox();
    const target = await brand.boundingBox();
    const controls = await page.locator('#account-navigation').boundingBox();
    const tasks = await page.locator('.bar-nav').boundingBox();
    assert.ok(mark.width >= 30 && mark.height >= 25 && mark.x >= 0 && mark.y >= 0);
    assert.ok(target.width >= 44 && target.height >= 44);
    assert.ok(target.x + target.width <= controls.x && controls.x + controls.width <= width);
    if (width <= 560) assert.ok(Math.abs(tasks.y - target.y) <= 4);
    else if (width <= 1000) assert.ok(tasks.y >= target.y + target.height);
    await brand.focus();
    assert.equal(await brand.evaluate((el) => el === document.activeElement), true);
    await shot(page, `family-header-${width}`);
    await page.locator('#account-menu > summary').click();
    assert.ok(await brand.isVisible());
    const panel = await page.locator('#account-menu > nav').boundingBox();
    assert.ok(mark.y + mark.height <= panel.y);
    await page.keyboard.press('Escape');
  }
});

// Why: compact family controls must still have names and usable touch targets without visible text or chevrons.
test('family icon controls expose accessible names without account marketing copy', { timeout: 60000 }, async (t) => {
  const { page } = await fixture(t, { accountOn: true });
  await ready(page);
  const accessibility = await page.context().newCDPSession(page);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 740 });
    for (const [id, name] of [['apps-menu', 'Apps'], ['account-menu', 'Account']]) {
      await prepareMenu(page, id);
      const summary = page.locator('#' + id + ' > summary');
      const label = await summary.locator('.sr-only').boundingBox();
      assert.ok(label.width <= 1 && label.height <= 1, name + ' has no visible label beside the icon');
      const box = await summary.boundingBox(); assert.ok(box.width >= 44 && box.height >= 44);
      assert.equal(await summary.locator('use[href="#i-chevron-down"]').count(), 0);
      const node = nodes => nodes.find(n => n.name?.value === name && /^DisclosureTriangle/.test(n.role?.value));
      const control = node((await accessibility.send('Accessibility.getFullAXTree')).nodes);
      assert.ok(control, name + ' has its native disclosure name');
      assert.equal(control.properties.find(p => p.name === 'focusable').value.value, true);
      assert.equal(control.properties.find(p => p.name === 'expanded').value.value, false);
      await summary.focus(); await page.keyboard.press('Enter');
      const expanded = node((await accessibility.send('Accessibility.getFullAXTree')).nodes);
      assert.equal(expanded.properties.find(p => p.name === 'expanded').value.value, true);
      await page.keyboard.press('Escape');
      assert.equal(await summary.evaluate(el => el === document.activeElement), true);
    }
  }
  assert.equal(await page.locator('symbol#i-apps-grid rect').count(), 9);
  await clickMenu(page, 'account-menu');
  assert.equal(await page.getByText(/Free tools need no account|Account pages check your session/).count(), 0);
  await shot(page, 'events-account-icons-390');
  await page.keyboard.press('Escape');
  await shot(page, 'events-header-icons-390');
});

// Why: a phone header should reserve its space for My day and History while keeping account utilities reachable.
test('Events mobile keeps one row and nests its app and local settings controls', { timeout: 60000 }, async t => {
  const { page } = await fixture(t, { accountOn: true }); await ready(page);
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 740 });
    const bar = await page.locator('header.bar').boundingBox(); assert.ok(bar.height <= 60, JSON.stringify(bar));
    for (const selector of ['#nav-myday', '#nav-history']) { const b = await page.locator(selector).boundingBox(); assert.ok(b.y >= bar.y && b.y + b.height <= bar.y + bar.height); }
    await clickMenu(page, 'account-menu');
    assert.equal(await page.locator('#account-menu #nav-settings').isVisible(), true);
    assert.equal(await page.locator('#account-menu #apps-menu > summary').isVisible(), true);
    await page.locator('#apps-menu > summary').click();
    await page.locator('#apps-menu').getByRole('link', { name: /Tabula home/ }).waitFor();
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    await shot(page, `events-compact-${width}`);
  }
});

// Why: with school accounts off, a judge must still reach the Apps links by keyboard and screen reader, and the phone header must keep its utilities, with no sign-in or account page offered.
// MOVED (Help menu): the Help proof is in help-menu.browser-test.mjs; Apps now holds no Help link, so Tab reaches Learn.
test('with the switch off there is no account menu and the Apps links are reachable', { timeout: 90000 }, async t => {
  const { page, errors, requests } = await fixture(t);
  await ready(page);
  const accessibility = await page.context().newCDPSession(page);
  for (const [width, height] of [[1440, 900], [390, 740], [320, 320]]) {
    await page.setViewportSize({ width, height });
    assert.equal(await page.locator('#account-menu').count(), 0);
    assert.equal(await page.locator('#account-navigation details').count(), 1);
    for (const label of ['Sign in', 'Your teams', 'Your data', 'Profile', 'Sign-in settings']) assert.equal(await page.getByRole('link', { name: label, exact: false }).count(), 0, label);
    assert.equal(await page.getByText('Sign in from Tabula home').count(), 0);
    const summary = page.locator('#apps-menu > summary');
    await summary.focus(); await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.getElementById('apps-menu').open);
    let reached = false;
    for (let i = 0; i < 12 && !reached; i++) {
      await page.keyboard.press('Tab');
      reached = await page.evaluate(() => document.activeElement?.textContent.startsWith('Learn') && Boolean(document.activeElement.closest('nav[aria-label="Tabula apps"]')));
    }
    assert.ok(reached, 'Tab reaches Learn inside the labelled Apps navigation at ' + width);
    assert.equal(await page.locator('#apps-menu nav[aria-label="Tabula apps"] a', { hasText: 'Help' }).count(), 0, 'no Help link in Apps');
    const help = page.locator('#apps-menu nav[aria-label="Tabula apps"] a', { hasText: 'Learn' });
    assert.equal(await help.getAttribute('href'), 'https://tabulaspeech.dev/learn/');
    const box = await page.locator('#apps-menu > nav').boundingBox();
    assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= height, JSON.stringify({ width, height, box }));
    const target = await help.boundingBox();
    assert.ok(target.height >= 44 && target.x >= 0 && target.x + target.width <= width);
    const tree = (await accessibility.send('Accessibility.getFullAXTree')).nodes;
    assert.ok(tree.some(n => n.role?.value === 'link' && /^Learn/.test(n.name?.value || '')), 'Learn is a named link for a screen reader');
    if (width <= 560) assert.equal(await page.locator('#apps-menu #nav-settings').isVisible(), true, 'Settings stays reachable on a phone');
    await shot(page, `apps-only-${width}`);
    await page.keyboard.press('Escape');
    assert.equal(await summary.evaluate(el => el === document.activeElement), true);
    assert.equal(await page.locator('#apps-menu').evaluate(el => el.open), false);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  }
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 740 });
    const bar = await page.locator('header.bar').boundingBox(); assert.ok(bar.height <= 60, JSON.stringify(bar));
  }
  // CHANGED: the page asks one question at the start: does the server allow AI (AI is off without a yes). Old line:
  //   assert.deepEqual(requests.filter(r => r.url.includes('/api/')), []);
  // CHANGED: and one more: does the server have assigned rounds. Old: the first of these two alone.
  assert.deepEqual(requests.filter(r => r.url.includes('/api/')), [{ method: 'GET', url: HOST + '/api/v1/me/capabilities?v=2&product=events' }, { method: 'GET', url: HOST + '/api/v1/meets' }]);
  assert.deepEqual(errors, []);
});

// Why: with school accounts off, a judge on a phone must still reach Settings and the offline notice, which now live inside the Apps menu.
// CHANGED (Mode control removed): this test also checked #mode-menu and #mode-select inside Apps. The menu is gone, so
// a device with an old saved 'coach' mode now checks that no mode menu shows anywhere.
test('with the switch off a phone keeps Settings and the offline chip in Apps, reachable by keyboard, and shows no mode menu', { timeout: 60000 }, async t => {
  const { context, page, errors } = await fixture(t);
  await ready(page);
  await page.evaluate(() => localStorage.setItem('tabulaEvents.settings.v1', JSON.stringify({ mode: 'coach' })));
  await page.reload(); await page.locator('html[data-ready="true"]').waitFor();
  await context.setOffline(true);
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 740 });
    await page.waitForFunction(() => Boolean(document.querySelector('#apps-menu > nav #offline-chip')));
    for (const selector of ['#offline-chip', '#nav-settings']) assert.equal(await page.locator('#apps-menu > nav ' + selector).count(), 1, selector + ' is inside Apps');
    assert.equal(await page.locator('#mode-menu, #mode-select').count(), 0, 'no mode menu, even for an old saved Coach mode');
    const summary = page.locator('#apps-menu > summary');
    await summary.focus(); await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.getElementById('apps-menu').open);
    for (const selector of ['#offline-chip', '#nav-settings']) assert.equal(await page.locator(selector).isVisible(), true, selector + ' shows at ' + width);
    const reached = new Set();
    for (let i = 0; i < 15; i++) {
      await page.keyboard.press('Tab');
      const id = await page.evaluate(() => document.activeElement?.id);
      if (id) reached.add(id);
    }
    for (const id of ['nav-settings']) assert.ok(reached.has(id), id + ' is reachable by Tab at ' + width + ': ' + [...reached]);
    // Tabbing past the end leaves Apps, which closes it; reopen, then Escape from inside closes it and returns focus.
    await summary.focus(); if (!(await page.locator('#apps-menu').evaluate(el => el.open))) await page.keyboard.press('Enter');
    await page.locator('#nav-settings').focus();
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#apps-menu').evaluate(el => el.open), false, 'Escape closes Apps');
    assert.equal(await summary.evaluate(el => el === document.activeElement), true, 'focus returns to Apps');
  }
  await context.setOffline(false);
  assert.deepEqual(errors, []);
});

// Why: with school accounts off by default, every phone judge would otherwise see Settings as a boxed button with a smaller target inside Apps.
// CHANGED (Help menu): the sample link left the header (it is in the "?" menu), so only Settings is checked.
test('phone utilities in Apps look the same as in the account menu', { timeout: 90000 }, async t => {
  const styles = async (accountOn) => {
    const { page } = await fixture(t, { accountOn, viewport: { width: 390, height: 740 } });
    await ready(page);
    const menu = accountOn ? '#account-menu' : '#apps-menu';
    await page.waitForFunction((menu) => Boolean(document.querySelector(menu + ' > nav #nav-settings')), menu);
    await page.locator(menu + ' > summary').click();
    return page.evaluate((menu) => ['#nav-settings'].map((selector) => {
      const a = document.querySelector(menu + ' > nav > ' + selector), css = getComputedStyle(a);
      return { selector, display: css.display, minHeight: css.minHeight, justify: css.justifyContent, border: css.borderTopWidth, background: css.backgroundColor, height: a.getBoundingClientRect().height };
    }), menu);
  };
  const on = await styles(true), off = await styles(false);
  for (const s of off) {
    assert.equal(s.display, 'flex', s.selector);
    assert.equal(s.minHeight, '44px', s.selector);
    assert.ok(s.height >= 44, s.selector);
  }
  assert.deepEqual(off, on);
});
