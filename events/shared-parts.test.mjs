// Why: the shared menu and detail sheet must be wired once, own their class names, and keep risky actions in body colour; the density budgets must grow with the speakers a screen shows.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEventData } from './js/data.js';
import { densitySeed, BUDGETS, budgetFor } from './density-seed.mjs';
import { ROOMS_KEY } from './js/store.js';
import { CONGRESS_KEY } from './congress/store.js';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const DATA = await loadEventData(async (p) => JSON.parse(readFileSync(new URL(p, import.meta.url))));

// events/prototype/ is a separate early design page: it does not load core/sheet.css and index.html never links it.
test('no Speech Events source file gives an element class "sheet" or styles .sheet (core/sheet.css owns it)', () => {
  const walk = (dir) => readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return n === 'prototype' || n === 'node_modules' ? [] : walk(p);
    return /\.(js|mjs|css|html)$/.test(n) && !/[.-]test\.mjs$/.test(n) && n !== 'sw-files.js' ? [p] : [];
  });
  const bad = [];
  for (const file of walk(HERE)) {
    readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
      // class="sheet" (alone or with other names), className = 'sheet', classList.add('sheet'), or a .sheet selector.
      if (/class(Name)?\s*=\s*["'`]([^"'`]*\s)?sheet(\s[^"'`]*)?["'`]|classList\.(add|toggle)\(\s*["'`]sheet["'`]|(^|[\s,>+~}(])\.sheet(?![\w-])/.test(line)) bad.push(`${relative(HERE, file)}:${i + 1}: ${line.trim().slice(0, 120)}`);
    });
  }
  assert.deepEqual(bad, []);
});

test('the room comment area is class "cmt-sheet" and the old scoped override is gone', () => {
  assert.match(read('js/comment-view.js'), /<div class="cmt-sheet" id="sheet">/);
  const css = read('app.css');
  assert.doesNotMatch(css, /#sheet\.sheet/);
  assert.match(css, /\.cmt-sheet \{ display: grid; gap: var\(--s3\); margin-top: var\(--s4\); \}/);
});

test('index.html links core/menu.css and core/sheet.css once each; the offline list has both parts once', () => {
  const html = read('index.html');
  for (const f of ['menu.css', 'sheet.css']) assert.equal(html.split(`href="../core/${f}"`).length - 1, 1, f);
  const sw = read('sw-files.js');
  for (const f of ['../core/menu.css', '../core/menu.js', '../core/sheet.css', '../core/sheet.js']) assert.equal(sw.split(`"${f}"`).length - 1, 1, f);
});

test('density budgets: Room 15 + 1 per speaker chip, Review 6 + 2 per speaker, the rest as before', () => {
  assert.equal(budgetFor({ name: 'room', speakers: 6 }, 4), 21);
  assert.equal(budgetFor({ name: 'room', speakers: 2 }, 4), 17);
  assert.equal(budgetFor({ name: 'review', speakers: 6 }, 4), 18);
  assert.equal(budgetFor({ name: 'review', speakers: 3 }, 4), 12);
  assert.equal(budgetFor({ name: 'myday' }, 4), 16);
  assert.equal(budgetFor({ name: 'rate' }, 4), 12);
  assert.equal(budgetFor({ name: 'history' }, 4), null);
  assert.equal(budgetFor({ name: 'congress', speakers: 12 }, 4), null);
  // CHANGED 2026-11-30: the Congress setup screen got a budget of 9 (the back link and 8 form controls). Old line:
  //   assert.deepEqual(Object.keys(BUDGETS).sort(), ['myday', 'rate', 'review', 'room', 'settings', 'settings-about', 'settings-ai', 'settings-rounds', 'settings-timer', 'setup']);
  assert.equal(budgetFor({ name: 'congress-setup' }, 4), 9);
  // The four Settings pages (#/settings/<page>) each have a budget of 8, like the Settings root.
  // CHANGED 2026-11-30 because setup from a ballot card (#/start/<card>) has its own budget of 8, like #/new, and the
  // two-run room and the new prep room have budgets now (17 and 17, plus 1 per chip). Old line:
  //   assert.deepEqual(Object.keys(BUDGETS).sort(), ['myday', 'rate', 'review', 'room', 'settings', 'settings-about', 'settings-ai', 'settings-rounds', 'settings-timer', 'setup']);
  // CHANGED 2026-12-07 because the practice screens (events/practice/) got report-only budgets: home 6, the room 6,
  // the runs 10, the pieces 8 and one piece 8. Old line:
  //   assert.deepEqual(Object.keys(BUDGETS).sort(), ['congress-setup', 'myday', 'rate', 'review', 'room', 'room-imp', 'room-pcc', 'settings', 'settings-about', 'settings-ai', 'settings-rounds', 'settings-timer', 'setup', 'setup-card']);
  assert.deepEqual(Object.keys(BUDGETS).sort(), ['congress-setup', 'myday', 'practice', 'practice-piece', 'practice-pieces', 'practice-room', 'practice-runs', 'rate', 'review', 'room', 'room-imp', 'room-pcc', 'settings', 'settings-about', 'settings-ai', 'settings-rounds', 'settings-timer', 'setup', 'setup-card']);
  assert.equal(budgetFor({ name: 'setup-card' }, 4), 8);
  assert.equal(budgetFor({ name: 'room-pcc', speakers: 4 }, 4), 21);
  assert.equal(budgetFor({ name: 'room-imp', speakers: 4 }, 4), 21);
  // Report-only: the density test prints the budget and never asserts on it.
  const src = read('density.browser-test.mjs');
  assert.match(src, /budgetsReportOnly: true/);
  assert.doesNotMatch(src, /assert[^\n]*overBudget/);
});

test('the density seed has a two-run room (PCC, events/defs/v2) and a Congress chamber to measure', () => {
  const now = new Date(2026, 10, 30, 12).getTime();
  const seed = densitySeed(DATA, now);
  const byName = Object.fromEntries(seed.screens.map((s) => [s.name, s]));
  const pcc = seed.storage[ROOMS_KEY].find((r) => '#/round/' + r.id + '/judge' === byName['room-pcc'].hash);
  assert.ok(pcc, 'the two-run room is saved');
  assert.equal(pcc.eventId, 'pcc');
  assert.equal(pcc.eventVersion, 2);
  assert.deepEqual(DATA.events.get('pcc').runs.map((r) => r.side), ['pro', 'con']);
  assert.deepEqual(pcc.entries[0].runs.map((r) => r.side), ['pro', 'con']);
  const cg = seed.storage[CONGRESS_KEY];
  assert.equal(cg.chambers.length, 1);
  assert.equal(cg.sessions.length, 1);
  assert.equal(byName.congress.hash, '#/round/' + cg.sessions[0].id + '/log');
  assert.equal(byName.congress.speakers, cg.chambers[0].legislators.length);
  assert.equal(byName.room.speakers, 6);
  assert.equal(byName.review.speakers, 6);
  // The new rooms are dated last week, so My day keeps the same rounds (and the same budget) as before.
  assert.equal(seed.rounds, 4);
});
