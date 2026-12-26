// Why: if the starters break, a nervous judge gets wrong or missing help.
// Tests for the comment kit (events/comment-kit/): the data files, the starters and the
// length note. Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { loadEventData } from '../js/data.js';
import { kitDataSource } from './build-data.mjs';
import {
  STARTER_KINDS, starterSetKey, startersFor, insertStarter, LONG_AT, lengthNote,
} from './kit.js';
import { starterRowHtml, sheetStartersHtml } from './kit-view.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const STARTERS = JSON.parse(read('starters.json'));
const DATA = await loadEventData(async (p) => JSON.parse(readFileSync(new URL('../' + p, import.meta.url), 'utf8')));
const view0 = read('kit-view.js');

// Why: Stale generated data would hide approved starters in the room.
test('kit-data.js is up to date with starters.json (if not: run node events/comment-kit/build-data.mjs)', () => {
  assert.equal(read('kit-data.js'), kitDataSource());
});

// ---------- Starters ----------

// Why: Long or unclear starters slow a judge who must write comments while listening.
test('starters.json: each family has 6 to 10 short, plain starters for Strength, To work on and Reason for rank', () => {
  assert.equal(STARTERS.version, 1);
  const want = ['interp', 'platform', 'limitedPrep', 'impromptu', 'twoRuns', 'congress', 'general'];
  assert.deepEqual(Object.keys(STARTERS.families).sort(), want.slice().sort());
  for (const [key, fam] of Object.entries(STARTERS.families)) {
    assert.equal(typeof fam.label, 'string', key + ' label');
    assert.deepEqual(Object.keys(fam).filter((k) => k !== 'label').sort(), STARTER_KINDS.slice().sort(), key + ' kinds');
    for (const kind of STARTER_KINDS) {
      const list = fam[kind];
      assert.ok(Array.isArray(list) && list.length >= 6 && list.length <= 10, `${key}.${kind}: 6 to 10 starters`);
      assert.equal(new Set(list).size, list.length, `${key}.${kind}: no repeats`);
      for (const s of list) {
        assert.equal(typeof s, 'string');
        assert.equal(s, s.trim(), `"${s}" has no outer spaces`);
        assert.ok(s.length >= 8 && s.length <= 48, `"${s}" is short`);
        assert.doesNotMatch(s, /[.!?…]$/, `"${s}" is a start, with no end mark`);
        assert.ok(s.split(/\s+/).every((w) => w.replace(/[^A-Za-z]/g, '').length <= 10), `"${s}" uses short words`);
      }
    }
  }
});

// Why: The wrong starter family gives a judge prompts that do not fit the event.
test('each event picks its family of starters', () => {
  const want = {
    di: 'interp', hi: 'interp', duo: 'interp', poi: 'interp', pro: 'interp', poe: 'interp', sto: 'interp',
    oo: 'platform', inf: 'platform', exp: 'platform', osw: 'platform', dec: 'platform',
    ix: 'limitedPrep', usx: 'limitedPrep', com: 'limitedPrep', mx: 'limitedPrep', imp: 'impromptu',
    pcc: 'twoRuns',
  };
  for (const [id, set] of Object.entries(want)) {
    const def = DATA.events.get(id);
    assert.ok(def, id + ' is a shipped event');
    assert.equal(starterSetKey(def), set, id);
  }
  assert.equal(starterSetKey(null), 'general', 'no event file');
  assert.equal(starterSetKey({ id: 'custom', name: 'My event' }), 'general', 'a Custom event');
  assert.equal(starterSetKey({ family: 'congress' }), 'congress');
  assert.deepEqual(startersFor(DATA.events.get('di'), 'strength'), STARTERS.families.interp.strength);
  assert.deepEqual(startersFor(DATA.events.get('oo'), 'nope'), []);
});

// Why: An Impromptu judge needs starters about the prompt and in-room prep, not the extemp ones about sources.
test('an Impromptu round gets the impromptu starters; an extemp round still gets the limited prep ones', () => {
  const imp = DATA.events.get('imp');
  const ix = DATA.events.get('ix');
  assert.equal(starterSetKey(imp), 'impromptu');
  assert.equal(starterSetKey({ family: 'f3' }), 'impromptu', 'an F3 file');
  assert.equal(starterSetKey({ family: 'f2' }), 'limitedPrep', 'an F2 file');
  for (const kind of STARTER_KINDS) {
    assert.deepEqual(startersFor(imp, kind), STARTERS.families.impromptu[kind], 'imp ' + kind);
    assert.deepEqual(startersFor(ix, kind), STARTERS.families.limitedPrep[kind], 'ix ' + kind);
  }
  // The impromptu set talks about the prompt and never asks for a source.
  const all = STARTER_KINDS.flatMap((k) => STARTERS.families.impromptu[k]).join(' ').toLowerCase();
  assert.match(all, /prompt/);
  assert.match(all, /prep time/);
  assert.doesNotMatch(all, /source|citing|cite/);
});

// Why: A misplaced starter can overwrite or join existing feedback and change what the judge meant.
test('a starter goes in at the cursor as a new sentence, with one space after it for the judge to go on', () => {
  assert.deepEqual(insertStarter('', 'I believed you most when', 0), { text: 'I believed you most when ', cursor: 25 });
  assert.deepEqual(insertStarter('Great intro.', 'Try slowing down when', 12), { text: 'Great intro. Try slowing down when ', cursor: 35 });
  // In the middle or at the start: what the judge types next does not run into the text after it.
  const mid = insertStarter('Great intro. Clear end.', 'Try slowing down when', 13);
  assert.equal(mid.text.slice(0, mid.cursor), 'Great intro. Try slowing down when ');
  const typed = (r, w) => r.text.slice(0, r.cursor) + w + r.text.slice(r.cursor);
  assert.equal(typed(mid, 'X.'), 'Great intro. Try slowing down when X. Clear end.');
  assert.equal(typed(insertStarter('Great energy.', 'Your strongest moment was', 0), 'X.'), 'Your strongest moment was X. Great energy.');
  // A cursor out of range goes to the end; a space already after the cursor is used, not doubled.
  assert.equal(insertStarter('Hi.', 'X', 99).text, 'Hi. X ');
  const sp = insertStarter('A. B.', 'X', 2);
  assert.equal(sp.text, 'A. X B.');
  assert.equal(sp.cursor, 5);
  // A sentence left with no end mark gets a period first; a line break stays as it is.
  assert.equal(insertStarter('Good pace', 'Try X', 9).text, 'Good pace. Try X ');
  assert.equal(insertStarter('Good pace ', 'Try X', 10).text, 'Good pace. Try X ');
  assert.equal(insertStarter('Good pace\n', 'Try X', 10).text, 'Good pace\nTry X ');
});

// Why: Missing labels or controls stop a judge from finding and using a sentence starter.
test('the starter rows draw each starter as a button with "…", escaped, and nothing for an empty kind', () => {
  const html = starterRowHtml(DATA.events.get('oo'), 'strength', 'kit');
  assert.equal((html.match(/class="chip kit-chip"/g) || []).length, STARTERS.families.platform.strength.length);
  assert.match(html, /Your main point was clear when…/);
  assert.match(html, /role="group" aria-labelledby="kit-strength"/);
  assert.equal(starterRowHtml(null, 'nope', 'kit'), '');
  assert.match(html, />Start a strength</, 'not the same title as the sheet\'s own "Strengths" chips');
  assert.match(starterRowHtml(null, 'toWork', 'kit'), />Start a tip</, 'not the same title as the sheet\'s own "To work on" chips');
  const sheet = sheetStartersHtml(DATA.events.get('di'), true);
  assert.match(sheet, /<details class="fold kit-starters" open>/);
  assert.match(sheet, /Sentence starters/);
  assert.doesNotMatch(sheetStartersHtml(DATA.events.get('di'), false), / open>/);
});

// ---------- The length note ----------

// Why: A judge needs context for a long comment without losing feedback to a hidden length limit.
test('the length note is a quiet count from a long comment on, with no limit', () => {
  assert.equal(lengthNote(''), '');
  assert.equal(lengthNote('x'.repeat(LONG_AT - 1)), '');
  assert.equal(lengthNote('x'.repeat(LONG_AT)), LONG_AT + ' characters');
  assert.equal(lengthNote('x'.repeat(12345)), '12,345 characters');
});

// ---------- The kit never blocks ----------

// Why: the kit only helps. If it could stop an action or turn a control off, a judge could not finish the ballot.
// CHANGED: the word check is removed, so the part that compared a flagged comment with a plain one went with it.
test('the kit never stops an action, and only three screens load it', async () => {
  // The kit itself never stops an action or turns a control off, and only the hooked screens load it.
  const view = read('kit-view.js');
  assert.doesNotMatch(view, /preventDefault|stopPropagation|\.disabled\b|setAttribute\('disabled'/);
  const { readdirSync } = await import('node:fs');
  const users = readdirSync(new URL('../js/', import.meta.url)).filter((f) => f.endsWith('.js') && read('../js/' + f).includes('comment-kit/'));
  assert.deepEqual(users.sort(), ['comment-view.js', 'rank-screen.js', 'review-screen.js']);
});

// ---------- The hooks stay small ----------

// Why: Missing screen hooks leave comment boxes without help, and network calls would expose private feedback.
test('each screen hooks the kit with one import and one call per box, and the kit never calls the network', () => {
  const hooks = [
    ['../js/comment-view.js', ['mountCommentKit(', 'mountRoomReasonKit(']],
    ['../js/rank-screen.js', ['mountReasonKit(']],
    ['../js/review-screen.js', ['mountReviewKit(']],
  ];
  for (const [f, calls] of hooks) {
    const src = read(f);
    assert.equal(src.split('../comment-kit/').length - 1, 1, f + ': one import line');
    for (const call of calls) assert.equal(src.split(call).length - 1, 1, f + ': one ' + call + ' call');
  }
  // The Room reason box mounts in footMounted (it shows up on "+ Add reason for rank"); the Review edit boxes on the
  // comments stage that holds them (each shows up on Edit), so both join boxes drawn later.
  assert.match(read('../js/comment-view.js'), /footMounted\(\) \{[\s\S]*?mountRoomReasonKit\(foot,/);
  // CHANGED 2026-11-30 because the owner approved the Review simplification (compact rows, detail sheet, page "⋯" menu): the Review edit boxes live in the detail sheet. Old line:
  //   assert.match(read('../js/review-screen.js'), /mountReviewKit\(\$\('#review-comments'\), id\)/);
  assert.match(read('../js/review-screen.js'), /mountReviewKit\(sheet\.body\)/);
  const view = read('kit-view.js');
  assert.match(view, /export function mountRoomReasonKit[\s\S]*?querySelector\('#reason'\)[\s\S]*?addEventListener\('focusin'/);
  assert.match(view, /export function mountReviewKit[\s\S]*?addEventListener\('focusin'[\s\S]*?dataset\.vfield[\s\S]*?attach\(box/);
  for (const f of ['kit.js', 'kit-view.js', 'kit-data.js']) assert.doesNotMatch(read(f), /\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|localStorage|indexedDB/, f);
});

// Why: the kit's look lives in its own stylesheet so a stricter style rule cannot break it, and its chrome must stay neutral: a status tint or the brand green on it would read as a verdict.
test('the kit styles live in kit.css, linked once by the page, in neutral chrome only', () => {
  assert.doesNotMatch(read('kit-view.js'), /style=/, 'no inline styles');
  const html = read('../index.html');
  assert.equal(html.split('href="comment-kit/kit.css"').length - 1, 1);
  const css = read('kit.css');
  assert.doesNotMatch(css, /--(ok|caution|error|brand|green)\b|#[0-9a-f]{3,6}\b|rgb\(/i, 'tokens only, no status or brand colours');
  for (const cls of ['kit-rows', 'kit-count', 'kit-reason-starters']) {
    assert.ok(css.includes('.' + cls), cls + ' is styled');
    assert.ok(view0.includes(cls), cls + ' is used');
  }
});

// Why: a comment is the judge's own. No word of it may bring up a note, a question or a list of words again.
test('no word check: the kit holds no word list, and no note stands beside a comment', () => {
  for (const f of ['kit.js', 'kit-view.js', 'kit-data.js', 'kit.css', 'build-data.mjs']) assert.doesNotMatch(read(f), /words\.json|WORDS|kit-note|Words to check|Check this comment|checkComment/, f);
  assert.equal(existsSync(new URL('./words.json', import.meta.url)), false);
});
