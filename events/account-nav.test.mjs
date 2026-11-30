import test from 'node:test';
import assert from 'node:assert/strict';
import { sitesFor, signinFor, navigationHtml } from './js/account-nav.js';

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
  assert.equal((html.match(/target="_blank" rel="noopener noreferrer"/g) || []).length, 9);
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
