import test from 'node:test';
import assert from 'node:assert/strict';
import { sitesFor, signinFor, navigationHtml as anyNavigationHtml } from './js/account-nav.js';
import { SCHOOL_ACCOUNT_ON } from './js/account-flags.js';
import { parseRoute } from './js/routes.js';

// The tests below this seam check the account menu as it renders with school accounts on.
const navigationHtml = (href) => anyNavigationHtml(href, { accountOn: true });

// Why: testing an account route on staging must never open a production account.
test('account and sibling destinations stay in the Events environment', () => {
  for (const suffix of ['dev', 'com']) {
    const sites = sitesFor(`https://events.tabulaspeech.${suffix}/`);
    assert.equal(sites.home, `https://my.tabulaspeech.${suffix}`);
    assert.equal(sites.debate, `https://debate.tabulaspeech.${suffix}`);
    const html = navigationHtml(`https://events.tabulaspeech.${suffix}/`);
    for (const path of ['/profile/', '/teams/', '/data/', '/settings/']) assert.ok(html.includes(sites.home + path));
    assert.ok(!html.includes(`tabulaspeech.${suffix === 'dev' ? 'com' : 'dev'}`));
  }
  for (const host of ['localhost:4000', 'preview.example', 'events.tabulaspeech.com.evil.test']) {
    assert.equal(sitesFor('http://' + host).home, 'https://my.tabulaspeech.dev');
  }
});

// Why: sign-in must return a judge to the exact room stage they were using.
test('sign-in keeps all supported Events screen hashes on the same environment', () => {
  for (const suffix of ['dev', 'com']) for (const hash of ['#/', '#/new/hi', '#/start/c1', '#/round/r1/review', '#/room/r2', '#/rank/r3', '#/review/r4', '#/chamber/r5', '#/history', '#/settings', '#/type/hi']) {
    const href = `https://events.tabulaspeech.${suffix}/${hash}`;
    const signin = new URL(signinFor(href));
    assert.equal(signin.origin + signin.pathname, `https://tabulaspeech.${suffix}/signin/`);
    assert.equal(signin.searchParams.get('return'), href);
  }
});

// Why: credentials and attacker-selected redirects must never travel through sign-in links.
test('return validation drops unrelated queries, credentials, paths and invalid hashes', () => {
  const good = 'https://events.tabulaspeech.dev/';
  const back = (href) => new URL(signinFor(href)).searchParams.get('return');
  assert.equal(back(good + '?token=fixture&return=https://evil.test/#/round/r1/review'), good + '#/round/r1/review');
  for (const href of ['https://fixture:fixture@events.tabulaspeech.dev/#/round/r1', good + 'signin/?code=fixture', good + '#https://evil.test', good + '#/round/r1/review?token=fixture', 'https://evil.test/#/round/r1']) {
    assert.equal(back(href), good);
  }
  assert.equal(signinFor('not a URL'), '');
});

// Why: navigation must keep free tools open and must not claim a paid or school entitlement.
test('basic exits delegate sessions without account marketing copy', () => {
  const html = navigationHtml('https://events.tabulaspeech.com/');
  // Connor removed this account-drawer copy on 2026-11-28.
  assert.doesNotMatch(html, /Free tools need no account|Account pages check your session|data-account-note/);
  assert.match(html, /Links open in a new tab/);
  assert.doesNotMatch(html, /Plan and billing|Send to your team|Return to assignment|mailto:|<form/);
  assert.equal((html.match(/target="_blank" rel="noopener noreferrer"/g) || []).length, 8); // CHANGED (Help menu): 9 to 8, Help left the account menu
  assert.doesNotMatch(html, /You are offline|chevron-down/);
  assert.match(html, /sr-only">Apps/);
  assert.match(html, /sr-only">Account/);
  assert.match(html, /#i-apps-grid/);
  assert.match(html, /#i-user-circle/);
});

// Why: returning a sample room as a live room loses its screen because sample rounds are separate.
test('sign-in preserves known sample and AI-off modes while dropping unrelated input', () => {
  const href = 'https://events.tabulaspeech.dev/?demo=events&ai=off#/round/demo-hi/judge';
  assert.equal(new URL(signinFor(href)).searchParams.get('return'), href);
  assert.equal(new URL(signinFor(href.replace('&ai=off', '&token=fixture&ai=off'))).searchParams.get('return'), href);
});

// Why: school accounts have no approved data policy or storage yet; shipping the switch on would offer judges sign-in and school pages that cannot keep their data safely.
test('the school account switch is off', () => {
  assert.equal(SCHOOL_ACCOUNT_ON, false);
});

// Why: with school accounts off, a judge must see no sign-in or account page that would suggest their data leaves the device, and Help must live in one place (the header's "?" menu), not twice.
test('with the switch off there is no account menu, Help is not in the apps menu, and Learn stays', () => {
  for (const href of ['https://events.tabulaspeech.com/', 'https://events.tabulaspeech.dev/?demo=events#/round/demo-hi/judge']) {
    for (const html of [anyNavigationHtml(href), anyNavigationHtml(href, { accountOn: false })]) {
      assert.doesNotMatch(html, /id="account-menu"|sr-only">Account|#i-user-circle|data-events-signin/);
      for (const label of ['Sign in', 'School access', 'Your data', 'Profile', 'Sign-in settings']) assert.equal(html.includes('>' + label + '<'), false, label);
      assert.doesNotMatch(html, /Sign in from Tabula home|\/signin\/|\/profile\/|\/teams\/|\/data\/|\/settings\//);
      assert.doesNotMatch(html, />Help<span class="sr-only"> \(opens a new tab\)<\/span><\/a>/);
      assert.match(html, /<nav class="account-nav-panel" aria-label="Tabula apps">[\s\S]*>Learn<span class="sr-only"> \(opens a new tab\)<\/span><\/a>[\s\S]*<\/nav>/);
      assert.equal((html.match(/<details/g) || []).length, 1);
    }
  }
});

// Why: an old practice link must not open a screen that calls the team service while school accounts are off.
test('with the switch off the practice address is the rooms screen', () => {
  for (const hash of ['#/practice-feedback', '#/practice-feedback?team=program_1234&student=student_1234']) {
    assert.equal(parseRoute(hash).screen, 'rooms');
    assert.equal(parseRoute(hash, { accountOn: true }).screen, 'practice-feedback');
  }
});

// Why: if the sign-in return carried an old practice link's ids, a coach signing in would hand a student's id to the sign-in page and its history.
test('sign-in return drops a hash that holds a query', () => {
  const back = new URL(signinFor('https://events.tabulaspeech.dev/#/practice-feedback?team=program_1234&student=student_1234')).searchParams.get('return');
  assert.equal(back, 'https://events.tabulaspeech.dev/');
});
